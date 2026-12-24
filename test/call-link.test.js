'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

function makeSocketHarness(response) {
    const requests = [];
    const ev = new EventEmitter();
    ev.createBufferedFunction = fn => fn;
    const ws = new EventEmitter();
    const fakeSock = {
        ev,
        ws,
        authState: {
            creds: { me: { id: '254700000000@s.whatsapp.net' } },
            keys: { get: async () => ({}) }
        },
        generateMessageTag: () => 'CALL-LINK-TEST',
        sendNode: async () => {},
        query: async (node, timeoutMs) => {
            requests.push({ node, timeoutMs });
            return response;
        },
        onUnexpectedError: () => {}
    };
    return { fakeSock, requests };
}

function loadChatsSocketWith(fakeSock) {
    const usyncPath = require.resolve('../lib/Socket/usync');
    const chatsPath = require.resolve('../lib/Socket/chats');
    const originalUsync = require.cache[usyncPath];
    delete require.cache[chatsPath];
    require.cache[usyncPath] = {
        id: usyncPath,
        filename: usyncPath,
        loaded: true,
        exports: { makeUSyncSocket: () => fakeSock }
    };
    try {
        return require(chatsPath).makeChatsSocket({
            logger: { info() {}, warn() {}, error() {}, debug() {} },
            markOnlineOnConnect: false,
            fireInitQueries: false,
            appStateMacVerification: { patch: false, snapshot: false },
            shouldIgnoreJid: () => false,
            shouldSyncHistoryMessage: () => false,
            emitOwnEvents: false,
            options: {}
        });
    } finally {
        delete require.cache[chatsPath];
        if (originalUsync) require.cache[usyncPath] = originalUsync;
        else delete require.cache[usyncPath];
    }
}

test('createCallLink sends the WhatsApp link_create call stanza and returns its token', async () => {
    const response = {
        tag: 'call',
        attrs: {},
        content: [{ tag: 'link_create', attrs: { token: 'sample-token' } }]
    };
    const { fakeSock, requests } = makeSocketHarness(response);
    const socket = loadChatsSocketWith(fakeSock);

    const token = await socket.createCallLink('video', { startTime: 1900000000 }, 5000);

    assert.equal(token, 'sample-token');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].timeoutMs, 5000);
    assert.equal(requests[0].node.tag, 'call');
    assert.equal(requests[0].node.attrs.to, '@call');
    assert.equal(requests[0].node.content[0].tag, 'link_create');
    assert.equal(requests[0].node.content[0].attrs.media, 'video');
    assert.equal(requests[0].node.content[0].content[0].attrs.start_time, '1900000000');
});

test('createCallLink rejects unsupported media types before sending a request', async () => {
    const { fakeSock, requests } = makeSocketHarness({ tag: 'call', attrs: {}, content: [] });
    const socket = loadChatsSocketWith(fakeSock);

    await assert.rejects(() => socket.createCallLink('screen'), /audio.*video/);
    assert.equal(requests.length, 0);
});

test('exports the official audio and video call-link prefixes', () => {
    const defaults = require('../lib/Defaults');
    assert.equal(defaults.CALL_AUDIO_PREFIX, 'https://call.whatsapp.com/voice/');
    assert.equal(defaults.CALL_VIDEO_PREFIX, 'https://call.whatsapp.com/video/');
});
