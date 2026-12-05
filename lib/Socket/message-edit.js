"use strict";
const crypto = require("crypto");
const { proto } = require("../../WAProto");

// Protobuf enum for SecretEncType
const SECRET_ENC_TYPE_MESSAGE_EDIT = 2;

class MessageEdit {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.messageCache = new Map(); // Key: messageId, Value: original WAMessage
        this.enabled = false;
        this.ttlMs = 10 * 60 * 1000; // 10 minutes
        this.maxEntries = 500;
        this._upsertHandler = null;
        this._updateHandler = null;
    }

    enable(options = {}) {
        if (this.enabled) return this;
        this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
        this.maxEntries = options.maxEntries ?? 500;

        // 1. Cache incoming messages to get their messageSecret later
        this._upsertHandler = ({ messages }) => {
            for (const msg of messages) {
                if (msg.message?.messageContextInfo?.messageSecret && msg.key?.id) {
                    this.messageCache.set(msg.key.id, msg);
                }
            }
            this._trimCache();
        };

        // 2. Listen for edits
        this._updateHandler = (updates) => {
            for (const u of updates) {
                const editEnvelope = u.update?.message?.secretEncryptedMessage;
                if (!editEnvelope || editEnvelope.secretEncType !== SECRET_ENC_TYPE_MESSAGE_EDIT) continue;

                const targetId = editEnvelope.targetMessageKey?.id;
                if (!targetId) continue;

                const originalMsg = this.messageCache.get(targetId);
                if (!originalMsg) {
                    this.config.logger?.debug?.({ targetId }, "anti-edit: original message not in cache, cannot decrypt");
                    continue;
                }

                const messageSecret = originalMsg.message.messageContextInfo.messageSecret;
                this._decryptAndEmit(u.key, originalMsg, editEnvelope, messageSecret).catch(err => {
                    this.config.logger?.warn?.({ err, targetId }, "anti-edit: decryption failed");
                });
            }
        };

        this.sock.ev.on("messages.upsert", this._upsertHandler);
        this.sock.ev.on("messages.update", this._updateHandler);
        this.enabled = true;
        this.config.logger?.info?.({ ttlMs: this.ttlMs }, "anti-edit enabled");
        return this;
    }

    disable() {
        if (!this.enabled) return;
        if (this._upsertHandler) this.sock.ev.off("messages.upsert", this._upsertHandler);
        if (this._updateHandler) this.sock.ev.off("messages.update", this._updateHandler);
        this._upsertHandler = null;
        this._updateHandler = null;
        this.enabled = false;
    }

    async _decryptAndEmit(editKey, originalMsg, envelope, messageSecret) {
        try {
            // HKDF key derivation (from community PRs)
            const msgId = envelope.targetMessageKey.id;
            const origSenderJid = originalMsg.key.participant || originalMsg.key.remoteJid;
            const editorJid = editKey.participant || editKey.remoteJid;
            const info = msgId || origSenderJid || editorJid || "Message Edit";
            
            // HKDF-SHA256 with zero salt
            const derivedKey = crypto.hkdfSync('sha256', messageSecret, Buffer.alloc(32), info, 32);
            
            // AES-GCM Decrypt (no AAD for edits)
            const iv = envelope.encIv;
            const ciphertext = envelope.encPayload;
            // The last 16 bytes are the GCM auth tag
            const authTag = ciphertext.slice(-16);
            const encrypted = ciphertext.slice(0, -16);
            
            const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
            decipher.setAuthTag(authTag);
            
            let decrypted = decipher.update(encrypted);
            decrypted = Buffer.concat([decrypted, decipher.final()]);
            
            const protocolMessage = proto.Message.ProtocolMessage.decode(decrypted);
            const newContent = protocolMessage.editedMessage;
            
            // Emit the final, useful event
            this.sock.ev.emit("messages.edited", {
                key: editKey,
                original: originalMsg,
                edited: newContent,
            });
            
            this.config.logger?.debug?.({ msgId }, "anti-edit: successfully decrypted and emitted edit");

        } catch (err) {
            throw err; // Propagate to the caller's catch
        }
    }

    _trimCache() {
        while (this.messageCache.size > this.maxEntries) {
            this.messageCache.delete(this.messageCache.keys().next().value);
        }
    }

    stats() {
        return { enabled: this.enabled, cached: this.messageCache.size };
    }
}

module.exports = MessageEdit;
