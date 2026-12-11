'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const messages = require('../lib/Utils/messages');
const { generateWAMessageContent } = messages;
const { proto } = require('../WAProto');
const { getBizBinaryNode } = require('../lib/WABinary');

test('builds and protobuf-roundtrips native-flow quick replies', async () => {
    const message = await generateWAMessageContent({
        interactive: {
            body: 'Choose one',
            footer: 'Savage Tech',
            nativeFlow: {
                buttons: [{ type: 'quick_reply', text: 'Open menu', id: 'menu' }]
            }
        }
    }, {});
    assert.equal(message.interactiveMessage.body.text, 'Choose one');
    assert.equal(message.interactiveMessage.nativeFlowMessage.buttons[0].name, 'quick_reply');
    const params = JSON.parse(message.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
    assert.deepEqual(params, { display_text: 'Open menu', id: 'menu' });
    const decoded = proto.Message.decode(proto.Message.encode(message).finish());
    assert.equal(decoded.interactiveMessage.nativeFlowMessage.buttons[0].name, 'quick_reply');
});

test('builds CTA button payloads without changing ordinary message paths', async () => {
    const message = await generateWAMessageContent({
        interactive: {
            nativeFlow: {
                buttons: [{ type: 'cta_url', text: 'Visit', url: 'https://example.com' }]
            }
        }
    }, {});
    assert.deepEqual(JSON.parse(message.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson), {
        display_text: 'Visit',
        url: 'https://example.com'
    });
    const ordinary = await generateWAMessageContent({ text: 'ordinary text' }, {});
    assert.equal(ordinary.extendedTextMessage.text, 'ordinary text');
});

test('builds carousel card protobufs and business relay metadata', async () => {
    const originalPrepare = messages.prepareWAMessageMedia;
    messages.prepareWAMessageMedia = async content => content.image
        ? { imageMessage: { mimetype: 'image/jpeg', url: 'https://media.example/image.jpg' } }
        : { videoMessage: { mimetype: 'video/mp4', url: 'https://media.example/video.mp4' } };
    try {
        const message = await generateWAMessageContent({
            interactive: {
                body: 'Browse',
                carousel: {
                    cards: [
                        { header: { image: Buffer.from('image') }, body: 'One', buttons: [{ type: 'quick_reply', text: 'Select', id: 'one' }] },
                        { header: { video: Buffer.from('video') }, body: 'Two', buttons: [{ type: 'quick_reply', text: 'Select', id: 'two' }] }
                    ]
                }
            }
        }, {});
        assert.equal(message.interactiveMessage.carouselMessage.cards.length, 2);
        const decoded = proto.Message.decode(proto.Message.encode(message).finish());
        assert.equal(decoded.interactiveMessage.carouselMessage.cards[1].body.text, 'Two');
        const biz = getBizBinaryNode(message);
        assert.equal(biz.tag, 'biz');
        assert.equal(biz.content[0].tag, 'interactive');
        assert.equal(biz.content[0].content[0].attrs.name, 'mixed');
    } finally {
        messages.prepareWAMessageMedia = originalPrepare;
    }
});

\ntest('validates malformed interactive payloads with HTTP 400 errors', async () => {
    const invalid = [
        { interactive: null },
        { interactive: { nativeFlow: null } },
        { interactive: { nativeFlow: { buttons: [] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'quick_reply', text: 'A', id: 'a' }, { type: 'cta_url', text: 'B', url: 'https://example.com' }] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'cta_url', text: 'Open', url: 'javascript:alert(1)' }] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'cta_call', text: 'Call', phoneNumber: 'not-a-number' }] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'quick_reply', text: 'A', id: 'a' }] }, carousel: { cards: [] } } },
        { interactive: { nativeFlow: { buttons: [{ type: 'quick_reply', text: 'A', id: 'a' }], messageParamsJson: '{bad json' } } }
    ];
    for (const payload of invalid) {
        await assert.rejects(
            () => generateWAMessageContent(payload, {}),
            error => error && error.output && error.output.statusCode === 400
        );
    }
});

test('builds call, copy, selection and location native-flow button payloads', async () => {
    const buttons = [
        { type: 'cta_call', text: 'Call', phoneNumber: '+254712345678' },
        { type: 'cta_copy', text: 'Copy', code: 'SAVAGE-123' },
        { type: 'single_select', title: 'Choose', sections: [{ title: 'Options', rows: [{ id: 'one', title: 'One', description: 'First' }] }] },
        { type: 'send_location', text: 'Share location' }
    ];
    for (const button of buttons) {
        const message = await generateWAMessageContent({ interactive: { nativeFlow: { buttons: [button] } } }, {});
        const payload = JSON.parse(message.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson);
        assert.equal(message.interactiveMessage.nativeFlowMessage.buttons[0].name, button.type);
        assert.ok(payload);
    }
    const call = await generateWAMessageContent({ interactive: { nativeFlow: { buttons: [buttons[0]] } } }, {});
    assert.equal(JSON.parse(call.interactiveMessage.nativeFlowMessage.buttons[0].buttonParamsJson).phone_number, '+254712345678');
});

test('uses location metadata only when every native-flow button is send_location', async () => {
    const location = await generateWAMessageContent({
        interactive: { nativeFlow: { buttons: [{ type: 'send_location' }] } }
    }, {});
    assert.equal(getBizBinaryNode(location).content[0].content[0].attrs.name, 'send_location');
    const mixed = await generateWAMessageContent({
        interactive: { nativeFlow: { buttons: [{ type: 'send_location' }, { type: 'cta_copy', text: 'Copy', code: 'x' }] } }
    }, {});
    assert.equal(getBizBinaryNode(mixed).content[0].content[0].attrs.name, 'mixed');
});
