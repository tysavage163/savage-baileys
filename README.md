<div align="center">
  <img src="https://raw.githubusercontent.com/tysavage163/savage-baileys/main/assets/logo.jpg" alt="Savage Baileys Logo" width="250" />
  <h1>Savage Baileys</h1>
  <p>A WebSocket-based JavaScript library for interacting with the WhatsApp Web API</p>
  <p>Created and maintained by <strong>Spencer (Savage Tech)</strong></p>

  [![npm version](https://img.shields.io/npm/v/savage-baileys.svg)](https://www.npmjs.com/package/savage-baileys)
  [![npm downloads](https://img.shields.io/npm/dm/savage-baileys.svg)](https://www.npmjs.com/package/savage-baileys)
  [![License](https://img.shields.io/npm/l/savage-baileys.svg)](https://github.com/tysavage163/savage-baileys/blob/main/LICENSE)
</div>

---

## Author & Credits

Created with 💻 and ☕ by **Spencer (Savage Tech)**.
Check out the repository at [github.com/tysavage163/savage-baileys](https://github.com/tysavage163/savage-baileys).

---

## Disclaimer

This project is not affiliated, associated, authorized, endorsed by, or in any way officially
connected with WhatsApp or any of its subsidiaries or affiliates. Use at your own discretion.
Do not spam people with this. We discourage any stalkerware, bulk or automated messaging usage.

---


## Native-flow buttons and carousel messages

Savage Baileys 2.0.8 supports the native interactive payload used by Savage Btns.
It builds the WhatsApp protobuf message, prepares image/video headers, and adds
the business relay metadata required for native-flow messages.

\`\`\`javascript
await sock.sendMessage(jid, {
  interactive: {
    body: 'Choose an option',
    footer: 'Savage Tech',
    nativeFlow: {
      buttons: [
        { type: 'quick_reply', text: 'Open menu', id: 'menu' },
        { type: 'cta_url', text: 'Website', url: 'https://example.com' }
      ]
    }
  }
})
\`\`\`

Carousel cards use their own image/video header and buttons:

\`\`\`javascript
await sock.sendMessage(jid, {
  interactive: {
    body: 'Explore',
    carousel: {
      cards: [
        {
          header: { image: { url: './media/one.jpg' } },
          body: 'First card',
          buttons: [{ type: 'quick_reply', text: 'Choose', id: 'one' }]
        },
        {
          header: { video: { url: './media/two.mp4' } },
          body: 'Second card',
          buttons: [{ type: 'quick_reply', text: 'Choose', id: 'two' }]
        }
      ]
    }
  }
})
\`\`\`

These are WhatsApp Web native interactive messages, not Meta-hosted WhatsApp
Flows. WhatsApp client rendering can vary by app version and account; verify on
the recipient devices before production use. Audio metadata parsing remains on the 2.0.3-compatible implementation and `music-metadata` 7.x dependency.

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
