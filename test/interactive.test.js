'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const messages = require('../lib/Utils/messages');
const { proto } = require('../WAProto');
const { getBizBinaryNode } = require('../lib/WABinary');

test('builds and protobuf-roundtrips native-flow quick replies', async () => {
    const message = await messages.generateWAMessageContent({
        interactive: {
            body: 'Choose one',
            footer: 'Savage Tech',
            nativeFlow: { buttons: [{ type: 'quick_reply', text: 'Open menu', id: 'menu' }] }
        }
    }, {});
    assert.equal(message.interactiveMessage.body.text, 'Choose one');
    assert.equal(message.interactiveMessage.nativeFlowMessage.buttons[0].name, 'quick_reply');
    assert.deepEqual(JSON.parse(message.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson), {
        display_text: 'Open menu', id: 'menu'
    });
    const decoded = proto.Message.decode(proto.Message.encode(message).finish());
    assert.equal(decoded.interactiveMessage.nativeFlowMessage.buttons[0].name, 'quick_reply');
});

test('validates CTA URL, call, copy and selection payloads', async () => {
    const cases = [
        [{ type: 'cta_url', text: 'Visit', url: 'https://example.com' }, { display_text: 'Visit', url: 'https://example.com' }],
        [{ type: 'cta_call', text: 'Call', phoneNumber: '+254700000000' }, { display_text: 'Call', phone_number: '+254700000000' }],
        [{ type: 'cta_copy', text: 'Copy', code: 'SAVAGE-123' }, { display_text: 'Copy', copy_code: 'SAVAGE-123' }]
    ];
    for (const [button, expected] of cases) {
        const result = await messages.generateWAMessageContent({ interactive: { nativeFlow: { buttons: [button] } } }, {});
        assert.deepEqual(JSON.parse(result.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson), expected);
    }
    const selection = await messages.generateWAMessageContent({
        interactive: { nativeFlow: { buttons: [{ type: 'single_select', title: 'Pick', sections: [{ title: 'Options', rows: [{ id: 'a', title: 'Option A', description: 'First' }] }] }] } }
    }, {});
    const params = JSON.parse(selection.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
    assert.equal(params.sections[0].rows[0].id, 'a');
    await assert.rejects(() => messages.generateWAMessageContent({
        interactive: { nativeFlow: { buttons: [{ type: 'cta_url', text: 'Bad', url: 'javascript:alert(1)' }] } }
    }, {}), /CTA URL/);
});

test('rejects malformed and ambiguous interactive payloads with client errors', async () => {
    const invalid = [
        { interactive: null },
        { interactive: { nativeFlow: null } },
        { interactive: { carousel: null } },
        { interactive: { nativeFlow: { buttons: [] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'quick_reply', text: '', id: 'x' }] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'quick_reply', text: 'A', id: 'a' }] }, carousel: { cards: [] } } },
        { interactive: { nativeFlow: { messageParamsJson: '{bad', buttons: [{ type: 'quick_reply', text: 'A', id: 'a' }] } } }
    ];
    for (const payload of invalid) {
        await assert.rejects(() => messages.generateWAMessageContent(payload, {}), error => error && error.output && error.output.statusCode === 400);
    }
});

test('builds carousel cards and emits mixed business metadata', async () => {
    const originalPrepare = messages.prepareWAMessageMedia;
    messages.prepareWAMessageMedia = async content => content.image
        ? { imageMessage: { mimetype: 'image/jpeg', url: 'https://media.example/image.jpg' } }
        : { videoMessage: { mimetype: 'video/mp4', url: 'https://media.example/video.mp4' } };
    try {
        const message = await messages.generateWAMessageContent({
            interactive: {
                body: 'Browse',
                carousel: { cards: [
                    { header: { image: Buffer.from('image') }, body: 'One', buttons: [{ type: 'quick_reply', text: 'Select', id: 'one' }] },
                    { header: { video: Buffer.from('video') }, body: 'Two', buttons: [{ type: 'quick_reply', text: 'Select', id: 'two' }] }
                ] }
            }
        }, {});
        assert.equal(message.interactiveMessage.carouselMessage.cards.length, 2);
        const decoded = proto.Message.decode(proto.Message.encode(message).finish());
        assert.equal(decoded.interactiveMessage.carouselMessage.cards[1].body.text, 'Two');
        const biz = getBizBinaryNode(message);
        assert.equal(biz.tag, 'biz');
        assert.equal(biz.content[0].content[0].attrs.name, 'mixed');
        assert.equal(biz.content[1].tag, 'quality_control');
    } finally {
        messages.prepareWAMessageMedia = originalPrepare;
    }
});

test('uses the send-location metadata only when all buttons are send_location', () => {
    const message = { interactiveMessage: { nativeFlowMessage: { buttons: [{ name: 'send_location' }, { name: 'quick_reply' }] } } };
    assert.equal(getBizBinaryNode(message).content[0].content[0].attrs.name, 'mixed');
    const location = { interactiveMessage: { nativeFlowMessage: { buttons: [{ name: 'send_location' }] } } };
    assert.equal(getBizBinaryNode(location).content[0].content[0].attrs.name, 'send_location');
});

test('adapts text-only copy buttons per recipient device like WhiskeySockets #3254', () => {
    const original = {
        interactiveMessage: {
            body: { text: 'Your pairing code is 12345678' },
            nativeFlowMessage: {
                buttons: [{
                    name: 'cta_copy',
                    buttonParamsJson: JSON.stringify({ display_text: 'Copy code', copy_code: '12345678' })
                }],
                messageVersion: 1
            }
        }
    };
    const phoneJid = '254700000000@s.whatsapp.net';
    const linkedJid = '254700000000:50@s.whatsapp.net';

    const phoneMessage = messages.patchInteractiveMessageForDevice(original, phoneJid);
    const offer = JSON.parse(phoneMessage.interactiveMessage.nativeFlowMessage.messageParamsJson);
    assert.deepEqual(offer, {
        limited_time_offer: { text: 'Copy code', url: '', copy_code: '12345678' }
    });
    assert.deepEqual(phoneMessage.interactiveMessage.nativeFlowMessage.buttons, []);

    const linkedMessage = messages.patchInteractiveMessageForDevice(phoneMessage, linkedJid);
    assert.equal(linkedMessage.interactiveMessage.nativeFlowMessage.messageParamsJson, undefined);
    assert.deepEqual(JSON.parse(linkedMessage.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson), {
        display_text: 'Copy code: 12345678',
        copy_code: '12345678'
    });

    // Patching is immutable: the stored/original message remains unchanged.
    assert.equal(original.interactiveMessage.nativeFlowMessage.buttons.length, 1);
    assert.equal(original.interactiveMessage.nativeFlowMessage.messageParamsJson, undefined);
});

test('wraps copy-button messages with media headers for primary phones', () => {
    const message = {
        interactiveMessage: {
            header: { imageMessage: { url: 'https://media.example/image.jpg' } },
            body: { text: 'Copy this code' },
            nativeFlowMessage: {
                buttons: [{
                    name: 'cta_copy',
                    buttonParamsJson: JSON.stringify({ display_text: 'Copy', copy_code: 'MEDIA123' })
                }],
                messageVersion: 1
            }
        }
    };
    const patched = messages.patchInteractiveMessageForDevice(message, '254700000000@s.whatsapp.net');
    assert.ok(patched.documentWithCaptionMessage.message.interactiveMessage.header.imageMessage);
    assert.equal(patched.interactiveMessage, undefined);
});

test('serializes explicit limitedTimeOffer options into native-flow message parameters', async () => {
    const message = await messages.generateWAMessageContent({
        interactive: {
            body: 'Your code is READY10',
            nativeFlow: {
                buttons: [],
                limitedTimeOffer: {
                    text: 'Special offer',
                    copyCode: 'READY10',
                    expirationTime: 1800000000000
                }
            }
        }
    }, {});
    assert.deepEqual(JSON.parse(message.interactiveMessage.nativeFlowMessage.messageParamsJson), {
        limited_time_offer: {
            text: 'Special offer',
            url: '',
            copy_code: 'READY10',
            expiration_time: 1800000000000
        }
    });
});
