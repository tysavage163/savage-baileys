"use strict";
const { generateWAMessageFromContent, generateWAMessage, prepareWAMessageMedia } = require("../Utils/messages");

class RichMessages {
    constructor(utils, waUploadToServer, relayMessageFn, config, sock) {
        this.utils = utils;
        this.relayMessage = relayMessageFn;
        this.waUploadToServer = waUploadToServer;
        this.config = config;
        this.sock = sock;
    }

    async sendCarousel(jid, content, options = {}) {
        if (!content.cards || !Array.isArray(content.cards)) {
            throw new Error("Carousel requires an array of 'cards'");
        }

        try {
            const cards = await Promise.all(content.cards.map(async card => {
                const interactiveMessage = {
                    body: { text: card.body || "" },
                    nativeFlowMessage: {
                        buttons: (card.buttons || []).map(b => ({
                            name: b.url ? "cta_url" : b.call ? "cta_call" : "quick_reply",
                            buttonParamsJson: JSON.stringify({
                                display_text: b.text || "Open",
                                url: b.url,
                                merchant_url: b.url,
                                phone_number: b.call,
                                id: b.id
                            })
                        }))
                    }
                };

                if (card.image) {
                    const { imageMessage } = await prepareWAMessageMedia(
                        { image: card.image },
                        { upload: this.waUploadToServer, logger: this.config.logger, mediaCache: this.config.mediaCache }
                    );
                    interactiveMessage.header = {
                        title: card.title || "",
                        hasMediaAttachment: true,
                        imageMessage: imageMessage
                    };
                } else if (card.title) {
                    interactiveMessage.header = {
                        title: card.title,
                        hasMediaAttachment: false
                    };
                }
                return interactiveMessage;
            }));

            // Wrap in viewOnceMessage to force WhatsApp to render the Carousel UI
            const msg = {
                viewOnceMessage: {
                    message: {
                        interactiveMessage: {
                            body: { text: content.text || "" },
                            footer: content.footer ? { text: content.footer } : undefined,
                            carouselMessage: {
                                cards: cards,
                                messageVersion: 1
                            }
                        }
                    }
                }
            };

            return await this._send(jid, msg, options);
        } catch (err) {
            this.config.logger?.error?.({ err }, "Carousel upload failed");
            throw err;
        }
    }

    async sendAlbum(jid, items, options = {}) {
        if (!items || !Array.isArray(items) || items.length === 0) {
            throw new Error("Album requires a non-empty array of 'items'");
        }
        if (items.length > 30) {
            throw new Error("Albums can contain a maximum of 30 items");
        }

        const expectedImages = items.filter(i => i.image).length;
        const expectedVideos = items.filter(i => i.video).length;

        const albumMsg = {
            albumMessage: {
                expectedImageCount: expectedImages,
                expectedVideoCount: expectedVideos
            }
        };

        const msg = await this._send(jid, albumMsg, options);

        for (const item of items) {
            const mediaMsg = await generateWAMessage(jid, item, {
                upload: this.waUploadToServer,
                logger: this.config.logger,
                mediaCache: this.config.mediaCache,
                userJid: this.sock.authState.creds.me.id,
                ...options
            });
            await this.relayMessage(jid, mediaMsg.message, {
                messageId: mediaMsg.key.id,
                ...options
            });
        }

        return msg;
    }

    async _send(jid, messageContent, options) {
        const msg = generateWAMessageFromContent(jid, messageContent, {
            userJid: this.sock.authState.creds.me.id,
            messageId: this.utils.generateMessageID(),
            ...options
        });

        await this.relayMessage(jid, msg.message, {
            messageId: msg.key.id,
            ...options
        });

        return msg;
    }
}

module.exports = RichMessages;
