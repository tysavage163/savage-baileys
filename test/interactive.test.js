'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateWAMessageContent } = require('../lib/Utils/messages');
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
    const message = await generateWAMessageContent({
        interactive: {
            body: 'Browse',
            carousel: {
                cards: [
                    { header: { imageMessage: {} }, body: 'One', buttons: [{ type: 'quick_reply', text: 'Select', id: 'one' }] },
                    { header: { videoMessage: {} }, body: 'Two', buttons: [{ type: 'quick_reply', text: 'Select', id: 'two' }] }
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
});
