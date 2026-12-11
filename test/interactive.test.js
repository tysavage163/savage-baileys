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
