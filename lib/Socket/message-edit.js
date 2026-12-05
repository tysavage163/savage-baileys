"use strict";
const crypto = require("crypto");
const { proto } = require("../../WAProto");

class MessageEdit {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.messageCache = new Map(); // id -> { msg, secret }
        this.timestamps = new Map();   // id -> ts (for TTL)
        this.enabled = false;
        this.ttlMs = 10 * 60 * 1000;
        this.maxEntries = 500;
        this._upsertHandler = null;
    }

    enable(options = {}) {
        if (this.enabled) return this;
        this.ttlMs = options.ttlMs ?? 10 * 60 * 1000;
        this.maxEntries = options.maxEntries ?? 500;

        this._upsertHandler = ({ messages }) => {
            for (const msg of messages) {
                if (!msg.key?.id) continue;
                const id = msg.key.id;

                const secret = msg.message?.messageContextInfo?.messageSecret;
                if (secret) {
                    this.messageCache.set(id, { msg, secret: toBuffer(secret) });
                    this.timestamps.set(id, Date.now());
                }

                // Old-style plaintext edit
                const protocolMsg = msg.message?.protocolMessage;
                const isPlaintextEdit = protocolMsg && (
                    protocolMsg.type === "MESSAGE_EDIT" ||
                    protocolMsg.type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT ||
                    protocolMsg.type === 14
                );
                if (isPlaintextEdit) {
                    const targetId = protocolMsg.key?.id;
                    const original = this.messageCache.get(targetId);
                    this.sock.ev.emit("messages.edited", {
                        key: msg.key,
                        targetId,
                        original: original?.msg || null,
                        edited: protocolMsg.editedMessage || null,
                        source: "plaintext",
                    });
                    continue;
                }

                // New-style encrypted edit
                const envelope = msg.message?.secretEncryptedMessage;
                const isEncryptedEdit = envelope && (
                    envelope.secretEncType === "MESSAGE_EDIT" ||
                    envelope.secretEncType === proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT ||
                    envelope.secretEncType === 2 ||
                    envelope.secretEncType === "2"
                );
                if (isEncryptedEdit) {
                    this._handleEncryptedEdit(msg, envelope).catch(err => {
                        this.config.logger?.warn?.({ err: err.message }, "anti-edit decrypt failed");
                    });
                }
            }
            this._trimCache();
        };

        this.sock.ev.on("messages.upsert", this._upsertHandler);
        this.enabled = true;
        this.config.logger?.info?.({ ttlMs: this.ttlMs }, "anti-edit enabled");
        return this;
    }

    disable() {
        if (!this.enabled) return;
        if (this._upsertHandler) this.sock.ev.off("messages.upsert", this._upsertHandler);
        this._upsertHandler = null;
        this.enabled = false;
    }

    async _handleEncryptedEdit(msg, envelope) {
        const targetId = envelope.targetMessageKey?.id;
        if (!targetId) return;

        const cached = this.messageCache.get(targetId);
        if (!cached) {
            this.config.logger?.debug?.({ targetId }, "anti-edit: original not cached");
            return;
        }

        const originalSenderJid = cached.msg.key.participant || cached.msg.key.remoteJid;
        const editorJid = msg.key.participant || msg.key.remoteJid;

        const edited = this._decrypt(envelope, cached.secret, targetId, originalSenderJid, editorJid);
        if (!edited) {
            this.config.logger?.warn?.({ targetId }, "anti-edit: decryption returned null");
            return;
        }

        this.sock.ev.emit("messages.edited", {
            key: msg.key,
            targetId,
            original: cached.msg,
            edited,
            source: "encrypted",
        });
    }

    _decrypt(envelope, messageSecret, originalMsgId, originalSenderJid, editorJid) {
        try {
            const info = Buffer.concat([
                Buffer.from(originalMsgId, "utf8"),
                Buffer.from(originalSenderJid || "", "utf8"),
                Buffer.from(editorJid || "", "utf8"),
                Buffer.from("Message Edit", "utf8"),
            ]);

            const salt = Buffer.alloc(32, 0);
            const key = Buffer.from(crypto.hkdfSync("sha256", messageSecret, salt, info, 32));

            const encPayload = toBuffer(envelope.encPayload);
            const encIv = toBuffer(envelope.encIv);
            if (encIv.length !== 12) return null;

            const authTag = encPayload.slice(-16);
            const ciphertext = encPayload.slice(0, -16);
            const decipher = crypto.createDecipheriv("aes-256-gcm", key, encIv);
            decipher.setAuthTag(authTag);
            decipher.setAAD(Buffer.alloc(0));

            const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
            const parsed = proto.Message.decode(decrypted);
            return parsed.protocolMessage?.editedMessage || null;
        } catch (err) {
            return null;
        }
    }

    _trimCache() {
        const now = Date.now();
        for (const [id, ts] of this.timestamps) {
            if (now - ts > this.ttlMs) {
                this.messageCache.delete(id);
                this.timestamps.delete(id);
            }
        }
        while (this.messageCache.size > this.maxEntries) {
            const first = this.messageCache.keys().next().value;
            this.messageCache.delete(first);
            this.timestamps.delete(first);
        }
    }

    stats() {
        return { enabled: this.enabled, cached: this.messageCache.size };
    }
}

function toBuffer(x) {
    if (!x) return Buffer.alloc(0);
    if (Buffer.isBuffer(x)) return x;
    if (x instanceof Uint8Array) return Buffer.from(x);
    if (typeof x === "string") return Buffer.from(x, "base64");
    return Buffer.alloc(0);
}

module.exports = MessageEdit;
