<div align="center">
  <img src="https://raw.githubusercontent.com/tysavage163/savage-baileys/main/assets/logo.jpg" alt="Savage Baileys Logo" width="250" />
  <h1>Savage Baileys</h1>
  <p>A JavaScript WebSocket library for building WhatsApp Web clients and integrations.</p>

  <a href="https://github.com/tysavage163/savage-baileys"><img src="https://readme-typing-svg.demolab.com?font=Fira+Code&weight=500&size=16&duration=2800&pause=900&color=67E8F9&center=true&vCenter=true&repeat=true&width=680&lines=Multi-device+WhatsApp+Web+connectivity;LID-aware+messaging+and+chat+tools;Media%2C+groups%2C+and+interactive+messages;A+JavaScript+library+by+Savage+Tech" alt="Multi-device WhatsApp Web connectivity · LID-aware messaging and chat tools · Media, groups, and interactive messages · A JavaScript library by Savage Tech" /></a>


  [![npm version](https://img.shields.io/npm/v/savage-baileys.svg)](https://www.npmjs.com/package/savage-baileys)
  [![npm downloads](https://img.shields.io/npm/dm/savage-baileys.svg)](https://www.npmjs.com/package/savage-baileys)
  [![License](https://img.shields.io/npm/l/savage-baileys.svg)](https://github.com/tysavage163/savage-baileys/blob/main/LICENSE)
</div>

---

## Maintainer

Maintained by **Spencer** under **Savage Tech**. Third-party libraries retain their original copyright and license notices.

---

## Disclaimer

This project is not affiliated, associated, authorized, endorsed by, or in any way officially
connected with WhatsApp or any of its subsidiaries or affiliates. Use at your own discretion.
Do not spam people with this. We discourage any stalkerware, bulk or automated messaging usage.

---

## What this package does — and does not do

**Does:**

- Full WhatsApp Web API support
- Multi-device support with QR code and pairing code authentication
- LID (Link ID) addressing for personal chats and groups
- Phone-number lookup on LID chats: message keys carry `remoteJidAlt` (DMs) and `participantAlt` (groups) with the sender's real number when known
- Group status / story sending
- View-once: send view-once text/media (V1, V2, V2Extension), detect and unwrap incoming view-once, recover blank view-once stubs, and download the media
- Session management and restoration
- Message sending, receiving, and manipulation
- Group management (invite, add, promote, demote — admin required as usual in WhatsApp)
- Privacy settings
- Profile management
- And much more

**Does NOT:**

- ❌ No telemetry, analytics, or usage reporting
- ❌ No automatic remote calls — `fetchLatestBaileysVersion()` only runs if you call it, and it reads one JSON file from this repo
- ❌ No automatic joining of groups or following of channels
- ❌ No background timers that act on your account
- ❌ No obfuscated code — every file in `lib/` is plain readable JavaScript
- ❌ No hidden behavior — you can `grep` the entire package and see exactly what it does

If you want auto-follow, auto-join, or any other custom behavior, add it in **your bot code**
using the public API this library exposes:

```javascript
await sock.groupAcceptInvite(inviteCode)
await sock.newsletterFollow(channelJid)
```

---


## Cross-device copy-button compatibility

Savage Baileys includes the per-recipient copy-code compatibility work from
[WhiskeySockets/Baileys PR #3254](https://github.com/WhiskeySockets/Baileys/pull/3254).

For one-to-one messages containing a text-only `cta_copy` button, Savage Baileys
adapts the encrypted payload for each recipient device:

- Primary phones receive WhatsApp's native `limited_time_offer` copy card.
- Linked devices receive a compatible native `cta_copy` button.
- Messages with media headers use the wrapped interactive format where required.
- Group messages retain the existing shared group format.

Existing callers can keep sending `cta_copy` buttons through `sendMessage()`;
no special wrapper is required. An offer card can also be created directly:

```js
await sock.sendMessage(jid, {
  interactive: {
    body: 'Your code is ready.',
    nativeFlow: {
      buttons: [],
      limitedTimeOffer: {
        text: 'Copy your code',
        copyCode: 'SAVAGE123'
      }
    }
  }
});
```

WhatsApp client behavior can still vary by platform and version. Test important
flows on the recipient clients you support.

## Native-flow and carousel messages (2.0.8)

Savage Baileys 2.0.8 adds native-flow interactive messages and carousel cards. It also updates audio metadata parsing to use `music-metadata` v11 through dynamic import, while preserving support for Buffer, file path, and stream inputs.

### Native-flow quick reply

```js
await sock.sendMessage(jid, {
  interactive: {
    body: 'Choose an action',
    footer: 'Savage Tech',
    nativeFlow: {
      buttons: [
        { type: 'quick_reply', text: 'Ping', id: 'ping' },
        { type: 'quick_reply', text: 'Menu', id: 'menu' }
      ]
    }
  }
});
```

### Carousel

```js
await sock.sendMessage(jid, {
  interactive: {
    body: 'Featured items',
    carousel: {
      cards: [
        {
          header: { image: imageBuffer },
          body: 'First item',
          buttons: [{ type: 'quick_reply', text: 'Select', id: 'item_1' }]
        },
        {
          header: { image: anotherImageBuffer },
          body: 'Second item',
          buttons: [{ type: 'quick_reply', text: 'Select', id: 'item_2' }]
        }
      ]
    }
  }
});
```

Supported native-flow button types: `quick_reply`, `cta_url`, `cta_call`, `cta_copy`, `single_select`, and `send_location`. Carousel cards require an image or video header and between 2 and 10 cards are accepted by the builder. WhatsApp client compatibility and rendering remain controlled by WhatsApp and may vary by device/version; unit tests do not guarantee recipient-side rendering.

---

## WhatsApp call links

The socket exposes `createCallLink(type, event?, timeoutMs?)` to request a real WhatsApp call link. It returns the token returned by WhatsApp; combine it with the exported media-specific prefix:

```js
const {
  CALL_AUDIO_PREFIX,
  CALL_VIDEO_PREFIX
} = require('savage-baileys');

const audioToken = await sock.createCallLink('audio');
if (!audioToken) throw new Error('WhatsApp did not return an audio call-link token');
const audioUrl = CALL_AUDIO_PREFIX + audioToken;

const videoToken = await sock.createCallLink('video');
if (!videoToken) throw new Error('WhatsApp did not return a video call-link token');
const videoUrl = CALL_VIDEO_PREFIX + videoToken;
```

To schedule a call, pass `{ startTime }` where `startTime` is a Unix timestamp in seconds:

```js
const token = await sock.createCallLink('audio', {
  startTime: Math.floor(Date.now() / 1000) + 3600
});
```

This API creates a shareable call link only. It does not join, answer, or manage the call. Link creation is performed by WhatsApp through the authenticated socket, and a missing token should be treated as a failed request.
