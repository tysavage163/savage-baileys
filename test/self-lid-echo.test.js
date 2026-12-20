'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeMessageNode, decryptMessageNode } = require('../lib/Utils/decode-wa-message');

const mePn = '254700000001:31@s.whatsapp.net';
const meLid = '111111111111111:31@lid';
const bareMeLid = '111111111111111@lid';

function stanza(from) {
    return {
        tag: 'message',
        attrs: { id: 'SELF_ECHO_TEST', t: '1700000000', from, type: 'text' },
        content: []
    };
}

test('self LID echo uses the linked-device LID address for its Signal author', () => {
    const decoded = decodeMessageNode(stanza(bareMeLid), mePn, meLid);
    assert.equal(decoded.fullMessage.key.fromMe, true);
    assert.equal(decoded.author, meLid);
});

test('self PN echo uses the linked-device PN address for its Signal author', () => {
    const decoded = decodeMessageNode(stanza('254700000001@s.whatsapp.net'), mePn, meLid);
    assert.equal(decoded.fullMessage.key.fromMe, true);
    assert.equal(decoded.author, mePn);
});

test('self LID echo decrypts against the device-qualified Signal address', async () => {
    let decryptJid;
    const repository = {
        decryptMessage: async ({ jid }) => {
            decryptJid = jid;
            throw new Error('test stop after address capture');
        }
    };
    const node = stanza(bareMeLid);
    node.content = [{ tag: 'enc', attrs: { type: 'msg', v: '2' }, content: Buffer.from('ciphertext') }];
    const logger = { error() {}, warn() {}, debug() {} };
    const { decrypt } = decryptMessageNode(node, mePn, meLid, repository, logger);
    await decrypt();
    assert.equal(decryptJid, meLid);
});
