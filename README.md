<div align="center">
  <h1>Savage Baileys</h1>
  <p>A WebSocket-based JavaScript library for interacting with the WhatsApp Web API</p>

  [![npm version](https://img.shields.io/npm/v/savage-baileys.svg)](https://www.npmjs.com/package/savage-baileys)
  [![npm downloads](https://img.shields.io/npm/dm/savage-baileys.svg)](https://www.npmjs.com/package/savage-baileys)
  [![License](https://img.shields.io/npm/l/savage-baileys.svg)](https://github.com/tysavage163/savage-baileys/blob/main/LICENSE)
</div>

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

---

## View-once

```javascript
const { downloadViewOnceMessage, extractViewOnceMedia, isViewOnceMessage } = require('savage-baileys')

// send view-once (V2 is required for view-once text)
await sock.sendMessage(jid, { text: 'hi', viewOnceV2: true })
await sock.sendMessage(jid, { image: { url: './pic.jpg' }, viewOnceV2: true })
// voice-note capable variant
await sock.sendMessage(jid, { audio: { url: './a.ogg' }, ptt: true, viewOnceV2Extension: true })

// receive + download
sock.ev.on('messages.upsert', async ({ messages }) => {
  for (const m of messages) {
    if (extractViewOnceMedia(m.message)?.isViewOnce) {
      const buf = await downloadViewOnceMessage(m, 'buffer', {}, {
        logger: sock.logger,
        reuploadRequest: sock.updateMediaMessage
      })
    }
  }
})
```

Notes:
- A view-once sent from a phone can first arrive as an empty stub (`key.isViewOnce === true`).
  The library asks your phone and the sender to resend it, and the real message follows
  through `messages.upsert` / `messages.update`.
- Don't open the view-once on your phone first, or it may no longer be served.
- If view-onces only ever arrive as empty stubs, link with an Android browser identity
  (`browser: Browsers.android('Chrome')`) instead of Mac/Chrome.
