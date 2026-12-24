"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.assertMediaContent = exports.downloadMediaMessage = exports.aggregateMessageKeysNotFromMe = exports.updateMessageWithPollUpdate = exports.updateMessageWithReaction = exports.updateMessageWithReceipt = exports.getDevice = exports.extractMessageContent = exports.normalizeMessageContent = exports.getContentType = exports.generateWAMessage = exports.generateWAMessageFromContent = exports.generateWAMessageContent = exports.generateForwardMessageContent = exports.prepareDisappearingMessageSettingContent = exports.prepareWAMessageMedia = exports.generateLinkPreviewIfRequired = exports.extractUrlFromText = void 0;
exports.getAggregateVotesInPollMessage = getAggregateVotesInPollMessage;
const boom_1 = require("@hapi/boom");
const axios_1 = __importDefault(require("axios"));
const crypto_1 = require("crypto");
const fs_1 = require("fs");
const WAProto_1 = require("../../WAProto");
const Defaults_1 = require("../Defaults");
const Types_1 = require("../Types");
const WABinary_1 = require("../WABinary");
const crypto_2 = require("./crypto");
const generics_1 = require("./generics");
const messages_media_1 = require("./messages-media");
const MIMETYPE_MAP = {
    image: 'image/jpeg',
    video: 'video/mp4',
    document: 'application/pdf',
    audio: 'audio/ogg; codecs=opus',
    sticker: 'image/webp',
    'product-catalog-image': 'image/jpeg'
};
const MessageTypeProto = {
    image: Types_1.WAProto.Message.ImageMessage,
    video: Types_1.WAProto.Message.VideoMessage,
    audio: Types_1.WAProto.Message.AudioMessage,
    sticker: Types_1.WAProto.Message.StickerMessage,
    document: Types_1.WAProto.Message.DocumentMessage
};
/**
 * Uses a regex to test whether the string contains a URL, and returns the URL if it does.
 * @param text eg. hello https://google.com
 * @returns the URL, eg. https://google.com
 */
const extractUrlFromText = (text) => { var _a; return (_a = text.match(Defaults_1.URL_REGEX)) === null || _a === void 0 ? void 0 : _a[0]; };
exports.extractUrlFromText = extractUrlFromText;
const generateLinkPreviewIfRequired = async (text, getUrlInfo, logger) => {
    const url = (0, exports.extractUrlFromText)(text);
    if (!!getUrlInfo && url) {
        try {
            const urlInfo = await getUrlInfo(url);
            return urlInfo;
        }
        catch (error) {
            // ignore if fails
            logger === null || logger === void 0 ? void 0 : logger.warn({ trace: error.stack }, 'url generation failed');
        }
    }
};
exports.generateLinkPreviewIfRequired = generateLinkPreviewIfRequired;
const assertColor = async (color) => {
    let assertedColor;
    if (typeof color === 'number') {
        assertedColor = color > 0 ? color : 0xffffffff + Number(color) + 1;
    }
    else {
        let hex = color.trim().replace('#', '');
        if (hex.length <= 6) {
            hex = 'FF' + hex.padStart(6, '0');
        }
        assertedColor = parseInt(hex, 16);
        return assertedColor;
    }
};
const prepareWAMessageMedia = async (message, options) => {
    const logger = options.logger;
    let mediaType;
    for (const key of Defaults_1.MEDIA_KEYS) {
        if (key in message) {
            mediaType = key;
        }
    }
    if (!mediaType) {
        throw new boom_1.Boom('Invalid media type', { statusCode: 400 });
    }
    const uploadData = {
        ...message,
        media: message[mediaType]
    };
    delete uploadData[mediaType];
    const cacheableKey = typeof uploadData.media === 'object' &&
        'url' in uploadData.media &&
        !!uploadData.media.url &&
        !!options.mediaCache &&
        mediaType + ':' + uploadData.media.url.toString();
    if (mediaType === 'document' && !uploadData.fileName) {
        uploadData.fileName = 'file';
    }
    if (!uploadData.mimetype) {
        uploadData.mimetype = MIMETYPE_MAP[mediaType];
    }
    if (cacheableKey) {
        const mediaBuff = options.mediaCache.get(cacheableKey);
        if (mediaBuff) {
            logger === null || logger === void 0 ? void 0 : logger.debug({ cacheableKey }, 'got media cache hit');
            const obj = Types_1.WAProto.Message.decode(mediaBuff);
            const key = `${mediaType}Message`;
            Object.assign(obj[key], { ...uploadData, media: undefined });
            return obj;
        }
    }
    const isNewsletter = !!options.jid && (0, WABinary_1.isJidNewsletter)(options.jid);
    if (isNewsletter) {
        logger === null || logger === void 0 ? void 0 : logger.info({ key: cacheableKey }, 'Preparing raw media for newsletter');
        const { filePath, fileSha256, fileLength } = await (0, messages_media_1.getRawMediaUploadData)(uploadData.media, options.mediaTypeOverride || mediaType, logger);
        const fileSha256B64 = fileSha256.toString('base64');
        const { mediaUrl, directPath } = await options.upload(filePath, {
            fileEncSha256B64: fileSha256B64,
            mediaType: mediaType,
            timeoutMs: options.mediaUploadTimeoutMs
        });
        await fs_1.promises.unlink(filePath);
        const obj = Types_1.WAProto.Message.fromObject({
            [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject({
                url: mediaUrl,
                directPath,
                fileSha256,
                fileLength,
                ...uploadData,
                media: undefined
            })
        });
        if (uploadData.ptv) {
            obj.ptvMessage = obj.videoMessage;
            delete obj.videoMessage;
        }
        if (cacheableKey) {
            logger === null || logger === void 0 ? void 0 : logger.debug({ cacheableKey }, 'set cache');
            options.mediaCache.set(cacheableKey, Types_1.WAProto.Message.encode(obj).finish());
        }
        return obj;
    }
    const requiresDurationComputation = mediaType === 'audio' && typeof uploadData.seconds === 'undefined';
    const requiresThumbnailComputation = (mediaType === 'image' || mediaType === 'video') && typeof uploadData['jpegThumbnail'] === 'undefined';
    const requiresWaveformProcessing = mediaType === 'audio' && uploadData.ptt === true;
    const requiresAudioBackground = options.backgroundColor && mediaType === 'audio' && uploadData.ptt === true;
    const requiresOriginalForSomeProcessing = requiresDurationComputation || requiresThumbnailComputation;
    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength } = await (0, messages_media_1.encryptedStream)(uploadData.media, options.mediaTypeOverride || mediaType, {
        logger,
        saveOriginalFileIfRequired: requiresOriginalForSomeProcessing,
        opts: options.options
    });
    const fileEncSha256B64 = fileEncSha256.toString('base64');
    const [{ mediaUrl, directPath }] = await Promise.all([
        (async () => {
            const result = await options.upload(encFilePath, {
                fileEncSha256B64,
                mediaType,
                timeoutMs: options.mediaUploadTimeoutMs
            });
            logger === null || logger === void 0 ? void 0 : logger.debug({ mediaType, cacheableKey }, 'uploaded media');
            return result;
        })(),
        (async () => {
            try {
                if (requiresThumbnailComputation) {
                    const { thumbnail, originalImageDimensions } = await (0, messages_media_1.generateThumbnail)(originalFilePath, mediaType, options);
                    uploadData.jpegThumbnail = thumbnail;
                    if (!uploadData.width && originalImageDimensions) {
                        uploadData.width = originalImageDimensions.width;
                        uploadData.height = originalImageDimensions.height;
                        logger === null || logger === void 0 ? void 0 : logger.debug('set dimensions');
                    }
                    logger === null || logger === void 0 ? void 0 : logger.debug('generated thumbnail');
                }
                if (requiresDurationComputation) {
                    uploadData.seconds = await (0, messages_media_1.getAudioDuration)(originalFilePath);
                    logger === null || logger === void 0 ? void 0 : logger.debug('computed audio duration');
                }
                if (requiresWaveformProcessing) {
                    uploadData.waveform = await (0, messages_media_1.getAudioWaveform)(originalFilePath, logger);
                    logger === null || logger === void 0 ? void 0 : logger.debug('processed waveform');
                }
                if (requiresAudioBackground) {
                    uploadData.backgroundArgb = await assertColor(options.backgroundColor);
                    logger === null || logger === void 0 ? void 0 : logger.debug('computed backgroundColor audio status');
                }
            }
            catch (error) {
                logger === null || logger === void 0 ? void 0 : logger.warn({ trace: error.stack }, 'failed to obtain extra info');
            }
        })()
    ]).finally(async () => {
        try {
            await fs_1.promises.unlink(encFilePath);
            if (originalFilePath) {
                await fs_1.promises.unlink(originalFilePath);
            }
            logger === null || logger === void 0 ? void 0 : logger.debug('removed tmp files');
        }
        catch (error) {
            logger === null || logger === void 0 ? void 0 : logger.warn('failed to remove tmp file');
        }
    });
    const obj = Types_1.WAProto.Message.fromObject({
        [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject({
            url: mediaUrl,
            directPath,
            mediaKey,
            fileEncSha256,
            fileSha256,
            fileLength,
            mediaKeyTimestamp: (0, generics_1.unixTimestampSeconds)(),
            ...uploadData,
            media: undefined
        })
    });
    if (uploadData.ptv) {
        obj.ptvMessage = obj.videoMessage;
        delete obj.videoMessage;
    }
    if (cacheableKey) {
        logger === null || logger === void 0 ? void 0 : logger.debug({ cacheableKey }, 'set cache');
        options.mediaCache.set(cacheableKey, Types_1.WAProto.Message.encode(obj).finish());
    }
    return obj;
};
exports.prepareWAMessageMedia = prepareWAMessageMedia;
const prepareDisappearingMessageSettingContent = (ephemeralExpiration) => {
    ephemeralExpiration = ephemeralExpiration || 0;
    const content = {
        ephemeralMessage: {
            message: {
                protocolMessage: {
                    type: Types_1.WAProto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
                    ephemeralExpiration
                }
            }
        }
    };
    return Types_1.WAProto.Message.fromObject(content);
};
exports.prepareDisappearingMessageSettingContent = prepareDisappearingMessageSettingContent;
/**
 * Generate forwarded message content like WA does
 * @param message the message to forward
 * @param options.forceForward will show the message as forwarded even if it is from you
 */
const generateForwardMessageContent = (message, forceForward) => {
    var _a;
    let content = message.message;
    if (!content) {
        throw new boom_1.Boom('no content in message', { statusCode: 400 });
    }
    // hacky copy
    content = (0, exports.normalizeMessageContent)(content);
    content = WAProto_1.proto.Message.decode(WAProto_1.proto.Message.encode(content).finish());
    let key = Object.keys(content)[0];
    let score = ((_a = content[key].contextInfo) === null || _a === void 0 ? void 0 : _a.forwardingScore) || 0;
    score += message.key.fromMe && !forceForward ? 0 : 1;
    if (key === 'conversation') {
        content.extendedTextMessage = { text: content[key] };
        delete content.conversation;
        key = 'extendedTextMessage';
    }
    if (score > 0) {
        content[key].contextInfo = { forwardingScore: score, isForwarded: true };
    }
    else {
        content[key].contextInfo = {};
    }
    return content;
};
exports.generateForwardMessageContent = generateForwardMessageContent;
const requireInteractiveString = (value, label) => {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new boom_1.Boom(label + ' must be a non-empty string', { statusCode: 400 });
    }
    return value;
};

const buildInteractiveButtons = (buttons) => {
    if (!Array.isArray(buttons) || buttons.length === 0) {
        throw new boom_1.Boom('Interactive messages require at least one button', { statusCode: 400 });
    }
    const quickReplies = buttons.filter(button => button && button.type === 'quick_reply').length;
    if (quickReplies && quickReplies !== buttons.length) {
        throw new boom_1.Boom('Quick replies cannot be mixed with CTA or selection buttons', { statusCode: 400 });
    }
    if ((quickReplies && buttons.length > 10) || (!quickReplies && buttons.length > 3)) {
        throw new boom_1.Boom('Interactive button count exceeds the supported limit', { statusCode: 400 });
    }
    return buttons.map((button, index) => {
        if (!button || typeof button !== 'object' || typeof button.type !== 'string') {
            throw new boom_1.Boom('Invalid interactive button at index ' + index, { statusCode: 400 });
        }
        const params = {};
        switch (button.type) {
            case 'quick_reply':
                params.display_text = requireInteractiveString(button.text, 'buttons[' + index + '].text');
                params.id = requireInteractiveString(button.id, 'buttons[' + index + '].id');
                break;
            case 'cta_url': {
                params.display_text = requireInteractiveString(button.text, 'buttons[' + index + '].text');
                const url = requireInteractiveString(button.url, 'buttons[' + index + '].url');
                let parsed;
                try { parsed = new URL(url); } catch { throw new boom_1.Boom('Invalid CTA URL', { statusCode: 400 }); }
                if (!['http:', 'https:'].includes(parsed.protocol)) {
                    throw new boom_1.Boom('CTA URL must use http or https', { statusCode: 400 });
                }
                params.url = url;
                if (button.merchantUrl !== undefined) {
                    const merchantUrl = requireInteractiveString(button.merchantUrl, 'buttons[' + index + '].merchantUrl');
                    let merchant;
                    try { merchant = new URL(merchantUrl); } catch { throw new boom_1.Boom('Invalid merchant URL', { statusCode: 400 }); }
                    if (!['http:', 'https:'].includes(merchant.protocol)) {
                        throw new boom_1.Boom('Merchant URL must use http or https', { statusCode: 400 });
                    }
                    params.merchant_url = merchantUrl;
                }
                break;
            }
            case 'cta_call':
                params.display_text = requireInteractiveString(button.text, 'buttons[' + index + '].text');
                params.phone_number = requireInteractiveString(button.phoneNumber, 'buttons[' + index + '].phoneNumber');
                if (!/^\+?[0-9().\s-]+$/.test(params.phone_number) || params.phone_number.replace(/\D/g, '').length < 5 || params.phone_number.replace(/\D/g, '').length > 15) throw new boom_1.Boom('Invalid CTA phone number', { statusCode: 400 });
                break;
            case 'cta_copy':
                params.display_text = requireInteractiveString(button.text, 'buttons[' + index + '].text');
                params.copy_code = requireInteractiveString(button.code, 'buttons[' + index + '].code');
                if (params.copy_code.length > 1024) throw new boom_1.Boom('CTA copy code is too long', { statusCode: 400 });
                break;
            case 'single_select':
                params.title = requireInteractiveString(button.title, 'buttons[' + index + '].title');
                if (!Array.isArray(button.sections) || button.sections.length === 0) {
                    throw new boom_1.Boom('single_select requires at least one section', { statusCode: 400 });
                }
                params.sections = button.sections.map((section, sectionIndex) => {
                    if (!section || !Array.isArray(section.rows) || section.rows.length === 0) {
                        throw new boom_1.Boom('single_select sections require at least one row', { statusCode: 400 });
                    }
                    return {
                        ...(section.title !== undefined ? { title: section.title } : {}),
                        rows: section.rows.map((row, rowIndex) => ({
                            id: requireInteractiveString(row && row.id, 'sections[' + sectionIndex + '].rows[' + rowIndex + '].id'),
                            title: requireInteractiveString(row && row.title, 'sections[' + sectionIndex + '].rows[' + rowIndex + '].title'),
                            ...(row.description !== undefined ? { description: row.description } : {}),
                            ...(row.header !== undefined ? { header: row.header } : {})
                        }))
                    };
                });
                break;
            case 'send_location':
                if (button.text !== undefined) params.display_text = requireInteractiveString(button.text, 'buttons[' + index + '].text');
                break;
            default:
                throw new boom_1.Boom('Unsupported interactive button type: ' + button.type, { statusCode: 400 });
        }
        return {
            name: button.type,
            buttonParamsJson: JSON.stringify(params)
        };
    });
};

const buildInteractiveHeader = async (header, options) => {
    if (!header) return undefined;
    if (typeof header !== 'object' || Array.isArray(header)) throw new boom_1.Boom('Interactive header must be an object', { statusCode: 400 });
    const mediaKeys = ['image', 'video', 'document', 'location'].filter(key => header[key] !== undefined);
    if (mediaKeys.length > 1) {
        throw new boom_1.Boom('Interactive header supports only one media type', { statusCode: 400 });
    }
    const result = {};
    if (header.title !== undefined) result.title = requireInteractiveString(header.title, 'header.title');
    if (header.subtitle !== undefined) result.subtitle = requireInteractiveString(header.subtitle, 'header.subtitle');
    if (header.image !== undefined) {
        const prepared = await exports.prepareWAMessageMedia({ image: header.image }, options);
        result.imageMessage = prepared.imageMessage;
        result.hasMediaAttachment = true;
    } else if (header.video !== undefined) {
        const prepared = await exports.prepareWAMessageMedia({ video: header.video }, options);
        result.videoMessage = prepared.videoMessage;
        result.hasMediaAttachment = true;
    } else if (header.document !== undefined) {
        const prepared = await exports.prepareWAMessageMedia({
            document: header.document,
            mimetype: header.mimetype,
            fileName: header.fileName
        }, options);
        result.documentMessage = prepared.documentMessage;
        result.hasMediaAttachment = true;
    } else if (header.location !== undefined) {
        result.locationMessage = Types_1.WAProto.Message.LocationMessage.fromObject(header.location);
        result.hasMediaAttachment = true;
    }
    return result;
};


const COPY_NATIVE_FLOW = 'cta_copy';
const MAX_CTA_BUTTONS = 3;
const hasCopyButton = (interactive) =>
    !!interactive?.nativeFlowMessage?.buttons?.some(button => button.name === COPY_NATIVE_FLOW);
const hasHeaderMedia = (header) =>
    !!(header?.imageMessage || header?.videoMessage || header?.documentMessage || header?.locationMessage);
const parseCopyButtonParams = (paramsJson) => {
    try {
        const parsed = JSON.parse(paramsJson || '');
        if (typeof parsed?.copy_code !== 'string' || !parsed.copy_code) return undefined;
        return {
            displayText: typeof parsed.display_text === 'string' ? parsed.display_text : undefined,
            copyCode: parsed.copy_code
        };
    } catch {
        return undefined;
    }
};
const toCopyOfferMessage = (interactive) => {
    const nativeFlow = interactive.nativeFlowMessage;
    const buttons = nativeFlow?.buttons || [];
    if (hasHeaderMedia(interactive.header) || nativeFlow?.messageParamsJson) return undefined;
    const copyIndex = buttons.findIndex(button => button.name === COPY_NATIVE_FLOW);
    if (copyIndex < 0) return undefined;
    const parsed = parseCopyButtonParams(buttons[copyIndex]?.buttonParamsJson);
    if (!parsed) return undefined;
    const title = interactive.header?.title || parsed.displayText || 'Copy code';
    const remainingButtons = buttons.filter((_, index) => index !== copyIndex);
    return {
        ...interactive,
        ...(interactive.header ? { header: { ...interactive.header, title: undefined } } : {}),
        nativeFlowMessage: {
            ...nativeFlow,
            buttons: remainingButtons,
            messageParamsJson: JSON.stringify({
                limited_time_offer: { text: title, url: '', copy_code: parsed.copyCode }
            })
        }
    };
};
const stripLimitedTimeOfferParams = (paramsJson) => {
    try {
        const parsed = JSON.parse(paramsJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
        const rest = {};
        for (const [key, value] of Object.entries(parsed)) {
            if (key !== 'limited_time_offer') rest[key] = value;
        }
        return Object.keys(rest).length ? JSON.stringify(rest) : undefined;
    } catch {
        return undefined;
    }
};
const escapeOfferRegExp = value => Array.from(value, character => '.*+?^()|[]{}'.includes(character) || character.charCodeAt(0) === 36 || character.charCodeAt(0) === 92 ? String.fromCharCode(92) + character : character).join('');
const appendCtaUrlFallback = (message) => {
    const buttons = message?.nativeFlowMessage?.buttons || [];
    const existingBody = message?.body?.text || '';
    const fallbackLines = [];
    for (const button of buttons) {
        if (button?.name !== 'cta_url' || typeof button.buttonParamsJson !== 'string') continue;
        try {
            const params = JSON.parse(button.buttonParamsJson);
            const url = typeof params?.url === 'string' ? params.url : '';
            if (!(url.startsWith('https://') || url.startsWith('http://'))) continue;
            if (existingBody.includes(url) || fallbackLines.some(line => line.endsWith(url))) continue;
            const label = typeof params.display_text === 'string' && params.display_text.trim()
                ? params.display_text.trim()
                : 'Open link';
            fallbackLines.push(label + ': ' + url);
        } catch {}
    }
    if (!fallbackLines.length) return message;
    const fallbackText = fallbackLines.join('\n');
    return {
        ...message,
        body: {
            ...(message.body || {}),
            text: existingBody ? existingBody + '\n\n' + fallbackText : fallbackText
        }
    };
};

const containsWholeCode = (text, code) =>
    new RegExp('(?<![A-Za-z0-9_-])' + escapeOfferRegExp(code) + '(?![A-Za-z0-9_-])').test(text);
const containsWholeUrl = (text, url) =>
    new RegExp('(?<![A-Za-z0-9_/:.?#&=%~+-])' + escapeOfferRegExp(url) + '(?![A-Za-z0-9_/:.?#&=%~+-])').test(text);
const buildWithoutOfferCard = (interactive, buttons, paramsJson, bodyText) => {
    const remainingParams = stripLimitedTimeOfferParams(paramsJson);
    const nativeFlowMessage = { ...interactive.nativeFlowMessage, buttons };
    if (remainingParams !== undefined) nativeFlowMessage.messageParamsJson = remainingParams;
    else delete nativeFlowMessage.messageParamsJson;
    return {
        ...interactive,
        ...(bodyText !== undefined ? { body: { ...interactive.body, text: bodyText } } : {}),
        nativeFlowMessage
    };
};
const toLinkedDeviceOfferMessage = (interactive) => {
    const paramsJson = interactive.nativeFlowMessage?.messageParamsJson;
    if (!paramsJson) return undefined;
    let offer;
    try {
        const parsed = JSON.parse(paramsJson);
        if (parsed?.limited_time_offer && typeof parsed.limited_time_offer === 'object') {
            offer = parsed.limited_time_offer;
        }
    } catch {
        return undefined;
    }
    if (!offer) return undefined;
    const buttons = interactive.nativeFlowMessage?.buttons || [];
    const hasQuickReply = buttons.some(button => button.name === 'quick_reply');
    const hasAnyCopyButton = buttons.some(button => button.name === COPY_NATIVE_FLOW);
    const canAddCtaButton = buttons.length < MAX_CTA_BUTTONS && !hasQuickReply;
    const displayText = typeof offer.text === 'string' && offer.text ? offer.text : 'Copy code';
    const copyCode = typeof offer.copy_code === 'string' && offer.copy_code ? offer.copy_code : undefined;
    const offerUrl = typeof offer.url === 'string' && offer.url ? offer.url : undefined;
    if (copyCode) {
        const hasSameCopyCode = buttons.some(button => {
            if (button.name !== COPY_NATIVE_FLOW || !button.buttonParamsJson) return false;
            try { return JSON.parse(button.buttonParamsJson)?.copy_code === copyCode; }
            catch { return false; }
        });
        if (hasSameCopyCode) return buildWithoutOfferCard(interactive, buttons, paramsJson);
        const buttonLabel = displayText.includes(copyCode) ? displayText : displayText + ': ' + copyCode;
        if (canAddCtaButton) {
            return buildWithoutOfferCard(interactive, [
                ...buttons,
                { name: COPY_NATIVE_FLOW, buttonParamsJson: JSON.stringify({ display_text: buttonLabel, copy_code: copyCode }) }
            ], paramsJson);
        }
        const existingBody = interactive.body?.text || '';
        const nextBody = containsWholeCode(existingBody, copyCode)
            ? undefined
            : existingBody ? existingBody + '\n\n' + buttonLabel : buttonLabel;
        if (hasAnyCopyButton) return buildWithoutOfferCard(interactive, buttons, paramsJson, nextBody);
        if (nextBody === undefined) return undefined;
        return { ...interactive, body: { ...interactive.body, text: nextBody } };
    }
    if (offerUrl) {
        const hasSameUrl = buttons.some(button => {
            if (button.name !== 'cta_url' || !button.buttonParamsJson) return false;
            try { return JSON.parse(button.buttonParamsJson)?.url === offerUrl; }
            catch { return false; }
        });
        if (hasSameUrl) return undefined;
        if (canAddCtaButton) {
            return {
                ...interactive,
                nativeFlowMessage: {
                    ...interactive.nativeFlowMessage,
                    buttons: [...buttons, {
                        name: 'cta_url',
                        buttonParamsJson: JSON.stringify({ display_text: displayText, url: offerUrl, merchant_url: offerUrl })
                    }]
                }
            };
        }
        const existingBody = interactive.body?.text || '';
        if (containsWholeUrl(existingBody, offerUrl)) return undefined;
        const line = displayText + ': ' + offerUrl;
        return { ...interactive, body: { ...interactive.body, text: existingBody ? existingBody + '\n\n' + line : line } };
    }
    return undefined;
};
const patchInteractiveMessageForDevice = (message, recipientJid) => {
    if (message?.deviceSentMessage?.message) {
        const patchedInner = patchInteractiveMessageForDevice(message.deviceSentMessage.message, recipientJid);
        if (patchedInner === message.deviceSentMessage.message) return message;
        return { ...message, deviceSentMessage: { ...message.deviceSentMessage, message: patchedInner } };
    }
    const interactive = message?.interactiveMessage;
    if (!interactive) return message;
    const decoded = WABinary_1.jidDecode(recipientJid);
    if ((decoded?.device || 0) > 0) {
        const linked = toLinkedDeviceOfferMessage(interactive);
        return linked ? { ...message, interactiveMessage: linked } : message;
    }
    if (!hasCopyButton(interactive)) return message;
    const asOffer = toCopyOfferMessage(interactive);
    if (asOffer) return { ...message, interactiveMessage: asOffer };
    const { messageContextInfo, ...inner } = message;
    return {
        documentWithCaptionMessage: { message: inner },
        ...(messageContextInfo ? { messageContextInfo } : {})
    };
};
const mergeLimitedTimeOfferParams = (offer, existingParamsJson) => {
    if (!offer) return existingParamsJson;
    const expirationMs = offer.expirationTime instanceof Date ? offer.expirationTime.getTime() : offer.expirationTime;
    const payload = {
        text: offer.text,
        url: offer.url ?? '',
        ...(offer.copyCode !== undefined ? { copy_code: offer.copyCode } : {}),
        ...(expirationMs !== undefined ? { expiration_time: expirationMs } : {})
    };
    let base = {};
    if (existingParamsJson) {
        try {
            const parsed = JSON.parse(existingParamsJson);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) base = parsed;
        } catch {}
    }
    return JSON.stringify({ ...base, limited_time_offer: payload });
};

const buildInteractiveMessage = async (interactive, options) => {
    if (!interactive || typeof interactive !== 'object' || Array.isArray(interactive)) {
        throw new boom_1.Boom('interactive must be an object', { statusCode: 400 });
    }
    if (interactive.nativeFlow !== undefined && interactive.carousel !== undefined) throw new boom_1.Boom('interactive cannot contain both nativeFlow and carousel', { statusCode: 400 });
    if (interactive.body !== undefined) requireInteractiveString(interactive.body, 'interactive.body');
    if (interactive.footer !== undefined) requireInteractiveString(interactive.footer, 'interactive.footer');
    const result = {};
    if (interactive.body !== undefined) result.body = { text: interactive.body };
    if (interactive.footer !== undefined) result.footer = { text: interactive.footer };

    if (interactive.nativeFlow !== undefined) {
        const flow = interactive.nativeFlow;
        if (!flow || typeof flow !== 'object' || Array.isArray(flow)) throw new boom_1.Boom('interactive.nativeFlow must be an object', { statusCode: 400 });
        result.nativeFlowMessage = {
            buttons: Array.isArray(flow.buttons) && flow.buttons.length === 0 && flow.limitedTimeOffer
                ? []
                : buildInteractiveButtons(flow.buttons),
            messageParamsJson: mergeLimitedTimeOfferParams(flow.limitedTimeOffer, flow.messageParamsJson),
            messageVersion: flow.messageVersion || 1
        };
        if (flow.messageParamsJson !== undefined) {
            if (typeof flow.messageParamsJson !== 'string') throw new boom_1.Boom('messageParamsJson must be a JSON string', { statusCode: 400 });
            try { const parsed = JSON.parse(flow.messageParamsJson); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected object'); }
            catch (_error) { throw new boom_1.Boom('messageParamsJson must contain a valid JSON object', { statusCode: 400 }); }
            result.nativeFlowMessage.messageParamsJson = flow.messageParamsJson;
        }
        result.header = await buildInteractiveHeader(interactive.header, options);
    } else if (interactive.carousel !== undefined) {
        const carousel = interactive.carousel;
        if (!carousel || typeof carousel !== 'object' || Array.isArray(carousel)) throw new boom_1.Boom('interactive.carousel must be an object', { statusCode: 400 });
        if (!Array.isArray(carousel.cards) || carousel.cards.length < 2 || carousel.cards.length > 10) {
            throw new boom_1.Boom('Carousel requires between 2 and 10 cards', { statusCode: 400 });
        }
        const cards = [];
        for (const [index, card] of carousel.cards.entries()) {
            if (!card || typeof card !== 'object') {
                throw new boom_1.Boom('Invalid carousel card at index ' + index, { statusCode: 400 });
            }
            const cardMessage = {};
            if (card.body !== undefined) requireInteractiveString(card.body, 'carousel.cards[' + index + '].body');
            if (card.footer !== undefined) requireInteractiveString(card.footer, 'carousel.cards[' + index + '].footer');
            const header = await buildInteractiveHeader(card.header, options);
            if (!header || (!header.imageMessage && !header.videoMessage)) {
                throw new boom_1.Boom('Carousel card ' + index + ' requires an image or video header', { statusCode: 400 });
            }
            cardMessage.header = header;
            if (card.body !== undefined) cardMessage.body = { text: card.body };
            if (card.footer !== undefined) cardMessage.footer = { text: card.footer };
            cardMessage.nativeFlowMessage = {
                buttons: buildInteractiveButtons(card.buttons),
                messageVersion: 1
            };
            cards.push(appendCtaUrlFallback(cardMessage));
        }
        result.carouselMessage = {
            cards,
            messageVersion: carousel.messageVersion || 1
        };
    } else {
        throw new boom_1.Boom('interactive must contain nativeFlow or carousel', { statusCode: 400 });
    }
    return appendCtaUrlFallback(result);
};

const generateWAMessageContent = async (message, options) => {
    var _a;
    var _b, _c;
    let m = {};
    if ('interactive' in message) {
        m.interactiveMessage = await buildInteractiveMessage(message.interactive, options);
    }
    else if ('text' in message) {
        const extContent = { text: message.text };
        let urlInfo = message.linkPreview;
        if (typeof urlInfo === 'undefined') {
            urlInfo = await (0, exports.generateLinkPreviewIfRequired)(message.text, options.getUrlInfo, options.logger);
        }
        if (urlInfo) {
            extContent.matchedText = urlInfo['matched-text'];
            extContent.jpegThumbnail = urlInfo.jpegThumbnail;
            extContent.description = urlInfo.description;
            extContent.title = urlInfo.title;
            extContent.previewType = 0;
            const img = urlInfo.highQualityThumbnail;
            if (img) {
                extContent.thumbnailDirectPath = img.directPath;
                extContent.mediaKey = img.mediaKey;
                extContent.mediaKeyTimestamp = img.mediaKeyTimestamp;
                extContent.thumbnailWidth = img.width;
                extContent.thumbnailHeight = img.height;
                extContent.thumbnailSha256 = img.fileSha256;
                extContent.thumbnailEncSha256 = img.fileEncSha256;
            }
        }
        if (options.backgroundColor) {
            extContent.backgroundArgb = await assertColor(options.backgroundColor);
        }
        if (options.font) {
            extContent.font = options.font;
        }
        m.extendedTextMessage = extContent;
    }
    else if ('contacts' in message) {
        const contactLen = message.contacts.contacts.length;
        if (!contactLen) {
            throw new boom_1.Boom('require atleast 1 contact', { statusCode: 400 });
        }
        if (contactLen === 1) {
            m.contactMessage = Types_1.WAProto.Message.ContactMessage.fromObject(message.contacts.contacts[0]);
        }
        else {
            m.contactsArrayMessage = Types_1.WAProto.Message.ContactsArrayMessage.fromObject(message.contacts);
        }
    }
    else if ('location' in message) {
        m.locationMessage = Types_1.WAProto.Message.LocationMessage.fromObject(message.location);
    }
    else if ('react' in message) {
        if (!message.react.senderTimestampMs) {
            message.react.senderTimestampMs = Date.now();
        }
        m.reactionMessage = Types_1.WAProto.Message.ReactionMessage.fromObject(message.react);
    }
    else if ('delete' in message) {
        m.protocolMessage = {
            key: message.delete,
            type: Types_1.WAProto.Message.ProtocolMessage.Type.REVOKE
        };
    }
    else if ('forward' in message) {
        m = (0, exports.generateForwardMessageContent)(message.forward, message.force);
    }
    else if ('disappearingMessagesInChat' in message) {
        const exp = typeof message.disappearingMessagesInChat === 'boolean'
            ? message.disappearingMessagesInChat
                ? Defaults_1.WA_DEFAULT_EPHEMERAL
                : 0
            : message.disappearingMessagesInChat;
        m = (0, exports.prepareDisappearingMessageSettingContent)(exp);
    }
    else if ('groupInvite' in message) {
        m.groupInviteMessage = {};
        m.groupInviteMessage.inviteCode = message.groupInvite.inviteCode;
        m.groupInviteMessage.inviteExpiration = message.groupInvite.inviteExpiration;
        m.groupInviteMessage.caption = message.groupInvite.text;
        m.groupInviteMessage.groupJid = message.groupInvite.jid;
        m.groupInviteMessage.groupName = message.groupInvite.subject;
        //TODO: use built-in interface and get disappearing mode info etc.
        //TODO: cache / use store!?
        if (options.getProfilePicUrl) {
            const pfpUrl = await options.getProfilePicUrl(message.groupInvite.jid, 'preview');
            if (pfpUrl) {
                const resp = await axios_1.default.get(pfpUrl, { responseType: 'arraybuffer' });
                if (resp.status === 200) {
                    m.groupInviteMessage.jpegThumbnail = resp.data;
                }
            }
        }
    }
    else if ('pin' in message) {
        m.pinInChatMessage = {};
        m.messageContextInfo = {};
        m.pinInChatMessage.key = message.pin;
        m.pinInChatMessage.type = message.type;
        m.pinInChatMessage.senderTimestampMs = Date.now();
        m.messageContextInfo.messageAddOnDurationInSecs = message.type === 1 ? message.time || 86400 : 0;
    }
    else if ('buttonReply' in message) {
        switch (message.type) {
            case 'template':
                m.templateButtonReplyMessage = {
                    selectedDisplayText: message.buttonReply.displayText,
                    selectedId: message.buttonReply.id,
                    selectedIndex: message.buttonReply.index
                };
                break;
            case 'plain':
                m.buttonsResponseMessage = {
                    selectedButtonId: message.buttonReply.id,
                    selectedDisplayText: message.buttonReply.displayText,
                    type: WAProto_1.proto.Message.ButtonsResponseMessage.Type.DISPLAY_TEXT
                };
                break;
        }
    }
    else if ('ptv' in message && message.ptv) {
        const { videoMessage } = await (0, exports.prepareWAMessageMedia)({ video: message.video }, options);
        m.ptvMessage = videoMessage;
    }
    else if ('product' in message) {
        const { imageMessage } = await (0, exports.prepareWAMessageMedia)({ image: message.product.productImage }, options);
        m.productMessage = Types_1.WAProto.Message.ProductMessage.fromObject({
            ...message,
            product: {
                ...message.product,
                productImage: imageMessage
            }
        });
    }
    else if ('listReply' in message) {
        m.listResponseMessage = { ...message.listReply };
    }
    else if ('poll' in message) {
        (_b = message.poll).selectableCount || (_b.selectableCount = 0);
        (_c = message.poll).toAnnouncementGroup || (_c.toAnnouncementGroup = false);
        if (!Array.isArray(message.poll.values)) {
            throw new boom_1.Boom('Invalid poll values', { statusCode: 400 });
        }
        if (message.poll.selectableCount < 0 || message.poll.selectableCount > message.poll.values.length) {
            throw new boom_1.Boom(`poll.selectableCount in poll should be >= 0 and <= ${message.poll.values.length}`, {
                statusCode: 400
            });
        }
        m.messageContextInfo = {
            // encKey
            messageSecret: message.poll.messageSecret || (0, crypto_1.randomBytes)(32)
        };
        const pollCreationMessage = {
            name: message.poll.name,
            selectableOptionsCount: message.poll.selectableCount,
            options: message.poll.values.map(optionName => ({ optionName }))
        };
        if (message.poll.toAnnouncementGroup) {
            // poll v2 is for community announcement groups (single select and multiple)
            m.pollCreationMessageV2 = pollCreationMessage;
        }
        else {
            if (message.poll.selectableCount === 1) {
                //poll v3 is for single select polls
                m.pollCreationMessageV3 = pollCreationMessage;
            }
            else {
                // poll for multiple choice polls
                m.pollCreationMessage = pollCreationMessage;
            }
        }
    }
    else if ('sharePhoneNumber' in message) {
        m.protocolMessage = {
            type: WAProto_1.proto.Message.ProtocolMessage.Type.SHARE_PHONE_NUMBER
        };
    }
    else if ('requestPhoneNumber' in message) {
        m.requestPhoneNumberMessage = {};
    }
    else {
        m = await (0, exports.prepareWAMessageMedia)(message, options);
    }
    // View-once in the V2 envelope (needed for view-once text). The inner message
    // carries the viewOnce flag itself; plain `viewOnce` keeps the old V1 wrapper.
    if (('viewOnceV2' in message && !!message.viewOnceV2) ||
        ('viewOnceV2Extension' in message && !!message.viewOnceV2Extension)) {
        if (m.extendedTextMessage) {
            m.extendedTextMessage.viewOnce = true;
        }
        else if (m.imageMessage) {
            m.imageMessage.viewOnce = true;
        }
        else if (m.videoMessage) {
            m.videoMessage.viewOnce = true;
        }
        else if (m.ptvMessage) {
            m.ptvMessage.viewOnce = true;
        }
        else if (m.audioMessage) {
            m.audioMessage.viewOnce = true;
        }
        if ('viewOnceV2' in message && !!message.viewOnceV2) {
            m = { viewOnceMessageV2: { message: m } };
        }
        else {
            m = { viewOnceMessageV2Extension: { message: m } };
        }
    }
    else if ('viewOnce' in message && !!message.viewOnce) {
        m = { viewOnceMessage: { message: m } };
    }
    if ('mentions' in message && ((_a = message.mentions) === null || _a === void 0 ? void 0 : _a.length)) {
        const [messageType] = Object.keys(m);
        m[messageType].contextInfo = m[messageType] || {};
        m[messageType].contextInfo.mentionedJid = message.mentions;
    }
    if ('edit' in message) {
        m = {
            protocolMessage: {
                key: message.edit,
                editedMessage: m,
                timestampMs: Date.now(),
                type: Types_1.WAProto.Message.ProtocolMessage.Type.MESSAGE_EDIT
            }
        };
    }
    if ('contextInfo' in message && !!message.contextInfo) {
        const [messageType] = Object.keys(m);
        m[messageType] = m[messageType] || {};
        m[messageType].contextInfo = message.contextInfo;
    }
    return Types_1.WAProto.Message.fromObject(m);
};
exports.generateWAMessageContent = generateWAMessageContent;
const generateWAMessageFromContent = (jid, message, options) => {
    // set timestamp to now
    // if not specified
    if (!options.timestamp) {
        options.timestamp = new Date();
    }
    const innerMessage = (0, exports.normalizeMessageContent)(message);
    const key = (0, exports.getContentType)(innerMessage);
    const timestamp = (0, generics_1.unixTimestampSeconds)(options.timestamp);
    const { quoted, userJid } = options;
    if (quoted && !(0, WABinary_1.isJidNewsletter)(jid)) {
        const participant = quoted.key.fromMe
            ? userJid
            : quoted.participant || quoted.key.participant || quoted.key.remoteJid;
        let quotedMsg = (0, exports.normalizeMessageContent)(quoted.message);
        const msgType = (0, exports.getContentType)(quotedMsg);
        // strip any redundant properties
        quotedMsg = WAProto_1.proto.Message.fromObject({ [msgType]: quotedMsg[msgType] });
        const quotedContent = quotedMsg[msgType];
        if (typeof quotedContent === 'object' && quotedContent && 'contextInfo' in quotedContent) {
            delete quotedContent.contextInfo;
        }
        const contextInfo = innerMessage[key].contextInfo || {};
        contextInfo.participant = (0, WABinary_1.jidNormalizedUser)(participant);
        contextInfo.stanzaId = quoted.key.id;
        contextInfo.quotedMessage = quotedMsg;
        // if a participant is quoted, then it must be a group
        // hence, remoteJid of group must also be entered
        if (jid !== quoted.key.remoteJid) {
            contextInfo.remoteJid = quoted.key.remoteJid;
        }
        innerMessage[key].contextInfo = contextInfo;
    }
    if (
    // if we want to send a disappearing message
    !!(options === null || options === void 0 ? void 0 : options.ephemeralExpiration) &&
        // and it's not a protocol message -- delete, toggle disappear message
        key !== 'protocolMessage' &&
        // already not converted to disappearing message
        key !== 'ephemeralMessage' &&
        // newsletters don't support ephemeral messages
        !(0, WABinary_1.isJidNewsletter)(jid)) {
        innerMessage[key].contextInfo = {
            ...(innerMessage[key].contextInfo || {}),
            expiration: options.ephemeralExpiration || Defaults_1.WA_DEFAULT_EPHEMERAL
            //ephemeralSettingTimestamp: options.ephemeralOptions.eph_setting_ts?.toString()
        };
    }
    message = Types_1.WAProto.Message.fromObject(message);
    const messageJSON = {
        key: {
            remoteJid: jid,
            fromMe: true,
            id: (options === null || options === void 0 ? void 0 : options.messageId) || (0, generics_1.generateMessageIDV2)()
        },
        message: message,
        messageTimestamp: timestamp,
        messageStubParameters: [],
        participant: (0, WABinary_1.isJidGroup)(jid) || (0, WABinary_1.isJidStatusBroadcast)(jid) ? userJid : undefined,
        status: Types_1.WAMessageStatus.PENDING
    };
    return Types_1.WAProto.WebMessageInfo.fromObject(messageJSON);
};
exports.generateWAMessageFromContent = generateWAMessageFromContent;
const generateWAMessage = async (jid, content, options) => {
    var _a;
    // ensure msg ID is with every log
    options.logger = (_a = options === null || options === void 0 ? void 0 : options.logger) === null || _a === void 0 ? void 0 : _a.child({ msgId: options.messageId });
    // Pass jid in the options to generateWAMessageContent
    return (0, exports.generateWAMessageFromContent)(jid, await (0, exports.generateWAMessageContent)(content, { ...options, jid }), options);
};
exports.generateWAMessage = generateWAMessage;
/** Get the key to access the true type of content */
const getContentType = (content) => {
    if (content) {
        const keys = Object.keys(content);
        const key = keys.find(k => (k === 'conversation' || k.includes('Message')) && k !== 'senderKeyDistributionMessage');
        return key;
    }
};
exports.getContentType = getContentType;
/**
 * Normalizes ephemeral, view once messages to regular message content
 * Eg. image messages in ephemeral messages, in view once messages etc.
 * @param content
 * @returns
 */
const normalizeMessageContent = (content) => {
    if (!content) {
        return undefined;
    }
    // set max iterations to prevent an infinite loop
    for (let i = 0; i < 5; i++) {
        const inner = getFutureProofMessage(content);
        if (!inner) {
            break;
        }
        content = inner.message;
    }
    return content;
    function getFutureProofMessage(message) {
        return ((message === null || message === void 0 ? void 0 : message.ephemeralMessage) ||
            (message === null || message === void 0 ? void 0 : message.viewOnceMessage) ||
            (message === null || message === void 0 ? void 0 : message.documentWithCaptionMessage) ||
            (message === null || message === void 0 ? void 0 : message.viewOnceMessageV2) ||
            (message === null || message === void 0 ? void 0 : message.viewOnceMessageV2Extension) ||
            (message === null || message === void 0 ? void 0 : message.editedMessage));
    }
};
exports.normalizeMessageContent = normalizeMessageContent;
/**
 * Whether the outgoing content is view once media (image, video, round video or audio).
 * WA Web tags these sends with a `<meta view_once="true"/>` stanza node.
 */
const isViewOnceMessage = (content) => {
    var _a;
    const inner = ((_a = content === null || content === void 0 ? void 0 : content.ephemeralMessage) === null || _a === void 0 ? void 0 : _a.message) || content;
    const wrapper = inner && (inner.viewOnceMessage || inner.viewOnceMessageV2 || inner.viewOnceMessageV2Extension);
    const wrapped = wrapper && wrapper.message;
    return !!(wrapped && (wrapped.imageMessage || wrapped.videoMessage || wrapped.ptvMessage || wrapped.audioMessage));
};
exports.isViewOnceMessage = isViewOnceMessage;
const VIEW_ONCE_MEDIA = {
    imageMessage: 'image',
    videoMessage: 'video',
    audioMessage: 'audio',
    documentMessage: 'document',
    ptvMessage: 'ptv'
};
/**
 * Unwrap a message down to view once media, if it carries any.
 * Peels disappearing + view once wrappers (V1, V2, V2Extension) and returns
 * { media, mediaType, isViewOnce }, or undefined if there is no media.
 */
const extractViewOnceMedia = (content) => {
    if (!content) {
        return undefined;
    }
    const seenWrapper = (node, depth = 0) => {
        if (!node || depth > 5) {
            return false;
        }
        if ((node.viewOnceMessage && node.viewOnceMessage.message) ||
            (node.viewOnceMessageV2 && node.viewOnceMessageV2.message) ||
            (node.viewOnceMessageV2Extension && node.viewOnceMessageV2Extension.message)) {
            return true;
        }
        return seenWrapper(node.ephemeralMessage && node.ephemeralMessage.message, depth + 1);
    };
    const wrapped = seenWrapper(content);
    const inner = (0, exports.normalizeMessageContent)(content);
    if (!inner) {
        return undefined;
    }
    const innerType = (0, exports.getContentType)(inner);
    const mediaType = innerType && VIEW_ONCE_MEDIA[innerType];
    if (!mediaType) {
        return undefined;
    }
    const media = inner[innerType];
    const isViewOnce = wrapped || (media && media.viewOnce === true);
    return { media, mediaType, isViewOnce };
};
exports.extractViewOnceMedia = extractViewOnceMedia;
/**
 * Extract the true message content from a message
 * Eg. extracts the inner message from a disappearing message/view once message
 */
const extractMessageContent = (content) => {
    var _a, _b, _c, _d, _e, _f;
    const extractFromTemplateMessage = (msg) => {
        if (msg.imageMessage) {
            return { imageMessage: msg.imageMessage };
        }
        else if (msg.documentMessage) {
            return { documentMessage: msg.documentMessage };
        }
        else if (msg.videoMessage) {
            return { videoMessage: msg.videoMessage };
        }
        else if (msg.locationMessage) {
            return { locationMessage: msg.locationMessage };
        }
        else {
            return {
                conversation: 'contentText' in msg ? msg.contentText : 'hydratedContentText' in msg ? msg.hydratedContentText : ''
            };
        }
    };
    content = (0, exports.normalizeMessageContent)(content);
    if (content === null || content === void 0 ? void 0 : content.buttonsMessage) {
        return extractFromTemplateMessage(content.buttonsMessage);
    }
    if ((_a = content === null || content === void 0 ? void 0 : content.templateMessage) === null || _a === void 0 ? void 0 : _a.hydratedFourRowTemplate) {
        return extractFromTemplateMessage((_b = content === null || content === void 0 ? void 0 : content.templateMessage) === null || _b === void 0 ? void 0 : _b.hydratedFourRowTemplate);
    }
    if ((_c = content === null || content === void 0 ? void 0 : content.templateMessage) === null || _c === void 0 ? void 0 : _c.hydratedTemplate) {
        return extractFromTemplateMessage((_d = content === null || content === void 0 ? void 0 : content.templateMessage) === null || _d === void 0 ? void 0 : _d.hydratedTemplate);
    }
    if ((_e = content === null || content === void 0 ? void 0 : content.templateMessage) === null || _e === void 0 ? void 0 : _e.fourRowTemplate) {
        return extractFromTemplateMessage((_f = content === null || content === void 0 ? void 0 : content.templateMessage) === null || _f === void 0 ? void 0 : _f.fourRowTemplate);
    }
    return content;
};
exports.extractMessageContent = extractMessageContent;
/**
 * Returns the device predicted by message ID
 */
const getDevice = (id) => /^3A.{18}$/.test(id)
    ? 'ios'
    : /^3E.{20}$/.test(id)
        ? 'web'
        : /^(.{21}|.{32})$/.test(id)
            ? 'android'
            : /^(3F|.{18}$)/.test(id)
                ? 'desktop'
                : 'unknown';
exports.getDevice = getDevice;
/** Upserts a receipt in the message */
const updateMessageWithReceipt = (msg, receipt) => {
    msg.userReceipt = msg.userReceipt || [];
    const recp = msg.userReceipt.find(m => m.userJid === receipt.userJid);
    if (recp) {
        Object.assign(recp, receipt);
    }
    else {
        msg.userReceipt.push(receipt);
    }
};
exports.updateMessageWithReceipt = updateMessageWithReceipt;
/** Update the message with a new reaction */
const updateMessageWithReaction = (msg, reaction) => {
    const authorID = (0, generics_1.getKeyAuthor)(reaction.key);
    const reactions = (msg.reactions || []).filter(r => (0, generics_1.getKeyAuthor)(r.key) !== authorID);
    reaction.text = reaction.text || '';
    reactions.push(reaction);
    msg.reactions = reactions;
};
exports.updateMessageWithReaction = updateMessageWithReaction;
/** Update the message with a new poll update */
const updateMessageWithPollUpdate = (msg, update) => {
    var _a, _b;
    const authorID = (0, generics_1.getKeyAuthor)(update.pollUpdateMessageKey);
    const reactions = (msg.pollUpdates || []).filter(r => (0, generics_1.getKeyAuthor)(r.pollUpdateMessageKey) !== authorID);
    if ((_b = (_a = update.vote) === null || _a === void 0 ? void 0 : _a.selectedOptions) === null || _b === void 0 ? void 0 : _b.length) {
        reactions.push(update);
    }
    msg.pollUpdates = reactions;
};
exports.updateMessageWithPollUpdate = updateMessageWithPollUpdate;
/**
 * Aggregates all poll updates in a poll.
 * @param msg the poll creation message
 * @param meId your jid
 * @returns A list of options & their voters
 */
function getAggregateVotesInPollMessage({ message, pollUpdates }, meId) {
    var _a, _b, _c;
    const opts = ((_a = message === null || message === void 0 ? void 0 : message.pollCreationMessage) === null || _a === void 0 ? void 0 : _a.options) ||
        ((_b = message === null || message === void 0 ? void 0 : message.pollCreationMessageV2) === null || _b === void 0 ? void 0 : _b.options) ||
        ((_c = message === null || message === void 0 ? void 0 : message.pollCreationMessageV3) === null || _c === void 0 ? void 0 : _c.options) ||
        [];
    const voteHashMap = opts.reduce((acc, opt) => {
        const hash = (0, crypto_2.sha256)(Buffer.from(opt.optionName || '')).toString();
        acc[hash] = {
            name: opt.optionName || '',
            voters: []
        };
        return acc;
    }, {});
    for (const update of pollUpdates || []) {
        const { vote } = update;
        if (!vote) {
            continue;
        }
        for (const option of vote.selectedOptions || []) {
            const hash = option.toString();
            let data = voteHashMap[hash];
            if (!data) {
                voteHashMap[hash] = {
                    name: 'Unknown',
                    voters: []
                };
                data = voteHashMap[hash];
            }
            voteHashMap[hash].voters.push((0, generics_1.getKeyAuthor)(update.pollUpdateMessageKey, meId));
        }
    }
    return Object.values(voteHashMap);
}
/** Given a list of message keys, aggregates them by chat & sender. Useful for sending read receipts in bulk */
const aggregateMessageKeysNotFromMe = (keys) => {
    const keyMap = {};
    for (const { remoteJid, id, participant, fromMe } of keys) {
        if (!fromMe) {
            const uqKey = `${remoteJid}:${participant || ''}`;
            if (!keyMap[uqKey]) {
                keyMap[uqKey] = {
                    jid: remoteJid,
                    participant: participant,
                    messageIds: []
                };
            }
            keyMap[uqKey].messageIds.push(id);
        }
    }
    return Object.values(keyMap);
};
exports.aggregateMessageKeysNotFromMe = aggregateMessageKeysNotFromMe;
const REUPLOAD_REQUIRED_STATUS = [410, 404];
/**
 * Downloads the given message. Throws an error if it's not a media message
 */
const downloadMediaMessage = async (message, type, options, ctx) => {
    const result = await downloadMsg().catch(async (error) => {
        var _a;
        if (ctx &&
            axios_1.default.isAxiosError(error) && // check if the message requires a reupload
            REUPLOAD_REQUIRED_STATUS.includes((_a = error.response) === null || _a === void 0 ? void 0 : _a.status)) {
            ctx.logger.info({ key: message.key }, 'sending reupload media request...');
            // request reupload
            message = await ctx.reuploadRequest(message);
            const result = await downloadMsg();
            return result;
        }
        throw error;
    });
    return result;
    async function downloadMsg() {
        const mContent = (0, exports.extractMessageContent)(message.message);
        if (!mContent) {
            throw new boom_1.Boom('No message present', { statusCode: 400, data: message });
        }
        const contentType = (0, exports.getContentType)(mContent);
        let mediaType = contentType === null || contentType === void 0 ? void 0 : contentType.replace('Message', '');
        const media = mContent[contentType];
        if (!media || typeof media !== 'object' || (!('url' in media) && !('thumbnailDirectPath' in media))) {
            throw new boom_1.Boom(`"${contentType}" message is not a media message`);
        }
        let download;
        if ('thumbnailDirectPath' in media && !('url' in media)) {
            download = {
                directPath: media.thumbnailDirectPath,
                mediaKey: media.mediaKey
            };
            mediaType = 'thumbnail-link';
        }
        else {
            download = media;
        }
        const stream = await (0, messages_media_1.downloadContentFromMessage)(download, mediaType, options);
        if (type === 'buffer') {
            const bufferArray = [];
            for await (const chunk of stream) {
                bufferArray.push(chunk);
            }
            return Buffer.concat(bufferArray);
        }
        return stream;
    }
};
exports.downloadMediaMessage = downloadMediaMessage;
/**
 * Download a view once photo/video/voice note/document/round video.
 * Unwraps, checks it is really view once media, and downloads it. If the media
 * arrived with a key but no URL, it is re-requested first via ctx.reuploadRequest.
 * Throws a Boom (400) if the message is not view once media.
 */
const downloadViewOnceMessage = async (message, type, options, ctx) => {
    const extracted = (0, exports.extractViewOnceMedia)(message.message);
    if (!extracted || !extracted.isViewOnce) {
        throw new boom_1.Boom('message is not a view once media message', { statusCode: 400, data: message });
    }
    const { media } = extracted;
    if (!media.url && !media.directPath) {
        if (!media.mediaKey || !ctx || !ctx.reuploadRequest) {
            throw new boom_1.Boom('view once media has no download URL; pass reuploadRequest (sock.updateMediaMessage) to ask the sender to re-serve it', { statusCode: 400, data: message });
        }
        ctx.logger.info({ key: message.key }, 'view once media has no URL, requesting re-upload...');
        message = await ctx.reuploadRequest(message);
    }
    return (0, exports.downloadMediaMessage)(message, type, options, ctx);
};
exports.downloadViewOnceMessage = downloadViewOnceMessage;
/** Checks whether the given message is a media message; if it is returns the inner content */
const assertMediaContent = (content) => {
    content = (0, exports.extractMessageContent)(content);
    const mediaContent = (content === null || content === void 0 ? void 0 : content.documentMessage) ||
        (content === null || content === void 0 ? void 0 : content.imageMessage) ||
        (content === null || content === void 0 ? void 0 : content.videoMessage) ||
        (content === null || content === void 0 ? void 0 : content.audioMessage) ||
        (content === null || content === void 0 ? void 0 : content.stickerMessage);
    if (!mediaContent) {
        throw new boom_1.Boom('given message is not a media message', { statusCode: 400, data: content });
    }
    return mediaContent;
};
exports.patchInteractiveMessageForDevice = patchInteractiveMessageForDevice;
exports.assertMediaContent = assertMediaContent;
