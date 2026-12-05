"use strict";
const { proto } = require("../../WAProto");
const REVOKE = proto.WebMessageInfo.StubType.REVOKE;

class AntiDelete {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.cache = new Map();
        this.deleted = new Map();
        this.enabled = false;
        this.ttlMs = 30 * 60 * 1000;
        this.maxEntries = 200;
        this._upsertHandler = null;
        this._updateHandler = null;
        this._cleanupTimer = null;
    }

    enable(options = {}) {
        if (this.enabled) return this;
        this.ttlMs = options.ttlMs ?? 30 * 60 * 1000;
        this.maxEntries = options.maxEntries ?? 200;

        this._upsertHandler = ({ messages, type }) => {
            if (type !== "notify") return;
            for (const msg of messages) {
                if (!msg.message || !msg.key?.id) continue;
                if (msg.key.fromMe) continue;
                this.cache.set(msg.key.id, { message: msg, ts: Date.now() });
            }
            this._trim();
        };

        this._updateHandler = (updates) => {
            for (const u of updates) {
                if (u.update?.messageStubType !== REVOKE) continue;
                const id = u.key?.id;
                const original = this.cache.get(id);
                if (!original) continue;
                const payload = {
                    key: u.key,
                    original: original.message,
                    revokedBy: u.update?.key?.participant || u.update?.key?.remoteJid,
                };
                this.deleted.set(id, { ...payload, ts: Date.now() });
                this.sock.ev.emit("messages.deleted", payload);
                this.config.logger?.debug?.({ id }, "anti-delete: recovered revoked message");
            }
        };

        this.sock.ev.on("messages.upsert", this._upsertHandler);
        this.sock.ev.on("messages.update", this._updateHandler);
        this._cleanupTimer = setInterval(() => this._cleanup(), 60_000);
        if (this._cleanupTimer.unref) this._cleanupTimer.unref();
        this.enabled = true;
        this.config.logger?.info?.(
            { ttlMs: this.ttlMs, maxEntries: this.maxEntries },
            "anti-delete enabled"
        );
        return this;
    }

    disable() {
        if (!this.enabled) return;
        if (this._upsertHandler) this.sock.ev.off("messages.upsert", this._upsertHandler);
        if (this._updateHandler) this.sock.ev.off("messages.update", this._updateHandler);
        if (this._cleanupTimer) clearInterval(this._cleanupTimer);
        this._upsertHandler = null;
        this._updateHandler = null;
        this._cleanupTimer = null;
        this.enabled = false;
    }

    _trim() {
        while (this.cache.size > this.maxEntries) {
            this.cache.delete(this.cache.keys().next().value);
        }
    }

    _cleanup() {
        const now = Date.now();
        for (const [id, e] of this.cache) {
            if (now - e.ts > this.ttlMs) this.cache.delete(id);
        }
        for (const [id, e] of this.deleted) {
            if (now - e.ts > this.ttlMs) this.deleted.delete(id);
        }
    }

    get(id) {
        const hit = this.deleted.get(id);
        return hit || null;
    }

    stats() {
        return {
            enabled: this.enabled,
            cached: this.cache.size,
            recovered: this.deleted.size,
        };
    }
}

module.exports = AntiDelete;
