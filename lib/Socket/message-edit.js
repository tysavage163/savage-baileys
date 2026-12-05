"use strict";
const crypto = require("crypto");
const { proto } = require("../../WAProto");

const SECRET_ENC_TYPE_MESSAGE_EDIT = 2;
const PROTOCOL_TYPE_MESSAGE_EDIT = proto.Message.ProtocolMessage.Type.MESSAGE_EDIT;

class MessageEdit {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.messageCache = new Map();
        this.enabled = false;
        this.ttlMs = 10 * 60 * 1000;
        this.maxEntries = 500;
        this._upsertHandler = null;
        this._updateHandler = null;
    }

    enable(options = {}) {
        if (this.enabled) return this;
        this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
        this.maxEntries = options.maxEntries ?? 500;

        this._upsertHandler = (payload) => {
            const messages = payload.messages || [];
            for (const msg of messages) {
                if (!msg.key?.id) continue;

                // cache messages with messageSecret for later decryption
                if (msg.message?.messageContextInfo?.messageSecret) {
                    this.messageCache.set(msg.key.id, msg);
                }

                // detect NEW-style encrypted edit arriving via upsert
                const envelope = msg.message?.secretEncryptedMessage;
                if (envelope && envelope.secretEncType === SECRET_ENC_TYPE_MESSAGE_EDIT) {
                    this._logDiag("upsert secretEncryptedMessage", {
                        editMsgId: msg.key.id,
                        targetId: envelope.targetMessageKey?.id,
                        hasIv: !!envelope.encIv,
                        hasPayload: !!envelope.encPayload,
                    });
                    this._tryDecrypt(msg.key, envelope).catch(err => {
                        this.config.logger?.warn?.({ err: err.message }, "anti-edit decrypt failed (upsert)");
                    });
                }
            }
            this._trimCache();
        };

        this._updateHandler = (updates) => {
            for (const u of updates) {
                // detect OLD-style plaintext edit via update
                const editedMessage = u.update?.message?.editedMessage?.message;
                if (editedMessage) {
                    const original = this.messageCache.get(u.key?.id);
                    this.sock.ev.emit("messages.edited", {
                        key: u.key,
                        original: original || null,
                        edited: editedMessage,
                        source: "plaintext",
                    });
                    this._logDiag("plaintext edit recovered", { msgId: u.key?.id });
                    continue;
                }

                // also check for secretEncryptedMessage arriving via update (belt and suspenders)
                const envelope = u.update?.message?.secretEncryptedMessage;
                if (envelope && envelope.secretEncType === SECRET_ENC_TYPE_MESSAGE_EDIT) {
                    this._tryDecrypt(u.key, envelope).catch(err => {
                        this.config.logger?.warn?.({ err: err.message }, "anti-edit decrypt failed (update)");
                    });
                }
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

    async _tryDecrypt(editKey, envelope) {
        const targetId = envelope.targetMessageKey?.id;
        if (!targetId) {
            this._logDiag("no targetId", { editKeyId: editKey?.id });
            return;
        }
        const originalMsg = this.messageCache.get(targetId);
        if (!originalMsg) {
            this._logDiag("original not cached", {
                targetId,
                cacheSize: this.messageCache.size,
            });
            return;
        }

        const messageSecret = originalMsg.message.messageContextInfo.messageSecret;
        const attempt = (infoStr, label) => {
            try {
                const derivedKey = crypto.hkdfSync(
                    "sha256", messageSecret, Buffer.alloc(32), infoStr, 32
                );
                const ciphertext = envelope.encPayload;
                if (!ciphertext || ciphertext.length < 17) throw new Error("payload too short");
                const authTag = ciphertext.slice(-16);
                const encrypted = ciphertext.slice(0, -16);
                const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(derivedKey), envelope.encIv);
                decipher.setAuthTag(authTag);
                let out = decipher.update(encrypted);
                out = Buffer.concat([out, decipher.final()]);
                const protocolMessage = proto.Message.ProtocolMessage.decode(out);
                const newContent = protocolMessage.editedMessage;
                this.sock.ev.emit("messages.edited", {
                    key: editKey,
                    original: originalMsg,
                    edited: newContent,
                    source: "encrypted:" + label,
                });
                this._logDiag("decrypted edit", { targetId, label });
                return true;
            } catch (e) {
                return e.message;
            }
        };

        // try multiple `info` derivations — one of these should work
        const candidates = [
            [targetId, "targetId"],
            [editKey.participant || editKey.remoteJid, "editorJid"],
            [originalMsg.key.participant || originalMsg.key.remoteJid, "origSender"],
            [targetId + "Message Edit", "targetId+Label"],
            ["", "empty"],
        ];

        for (const [info, label] of candidates) {
            const result = attempt(info, label);
            if (result === true) return;
            this._logDiag("attempt failed", { label, error: String(result).slice(0, 80) });
        }
        this._logDiag("all decrypt attempts failed", { targetId });
    }

    _logDiag(tag, data) {
        this.config.logger?.info?.({ ...data }, "[ANTI-EDIT-DIAG] " + tag);
        // eslint-disable-next-line no-console
        console.log("[ANTI-EDIT-DIAG]", tag, JSON.stringify(data));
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
