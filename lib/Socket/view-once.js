"use strict";
const fs = require("fs");
const path = require("path");
const {
    downloadMediaMessage,
    getContentType,
    normalizeMessageContent,
} = require("../Utils/messages");
const { proto } = require("../../WAProto");

const VIEW_ONCE_TYPES = [
    "imageMessage",
    "videoMessage",
    "audioMessage",
    "ptvMessage",
];
const CIPHERTEXT = proto.WebMessageInfo.StubType.CIPHERTEXT;

class ViewOnceCache {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.cache = new Map();
        this.stubs = new Map();
        this.fails = new Map();
        this.inflight = new Set();
        this.enabled = false;
        this.ttlMs = 30 * 60 * 1000;
        this.maxEntries = 100;
        this.cacheDir = null;
        this._upsertHandler = null;
        this._cleanupTimer = null;
    }

    enable(options = {}) {
        if (this.enabled) return this;
        this.ttlMs = options.ttlMs ?? 30 * 60 * 1000;
        this.maxEntries = options.maxEntries ?? 100;
        this.cacheDir = options.cacheDir || null;
        if (this.cacheDir) {
            fs.mkdirSync(this.cacheDir, { recursive: true });
        }
        this._upsertHandler = ({ messages, type }) => {
            if (type !== "notify") return;
            for (const msg of messages) this._handle(msg);
        };
        this.sock.ev.on("messages.upsert", this._upsertHandler);
        this._cleanupTimer = setInterval(() => this._cleanup(), 60_000);
        if (this._cleanupTimer.unref) this._cleanupTimer.unref();
        this.enabled = true;
        this.config.logger?.info?.(
            { ttlMs: this.ttlMs, maxEntries: this.maxEntries, disk: !!this.cacheDir },
            "view-once cache enabled"
        );
        return this;
    }

    disable() {
        if (!this.enabled) return;
        if (this._upsertHandler) {
            this.sock.ev.off("messages.upsert", this._upsertHandler);
        }
        if (this._cleanupTimer) clearInterval(this._cleanupTimer);
        this._upsertHandler = null;
        this._cleanupTimer = null;
        this.enabled = false;
    }

    async _handle(msg) {
        const id = msg.key?.id;
        if (!id) return;

        if (!msg.message) {
            if (msg.messageStubType === CIPHERTEXT) {
                if (!this.stubs.has(id) && !this.cache.has(id)) {
                    this.stubs.set(id, { ts: Date.now() });
                }
            }
            return;
        }

        const normalized = normalizeMessageContent(msg.message);
        const contentType = getContentType(normalized);
        if (!contentType || !VIEW_ONCE_TYPES.includes(contentType)) return;
        const inner = normalized[contentType];
        if (!inner || !inner.viewOnce) return;
        if (this.cache.has(id) || this.inflight.has(id)) return;

        this.inflight.add(id);
        try {
            const buffer = await downloadMediaMessage(
                { ...msg, message: normalized },
                "buffer",
                {},
                {
                    logger: this.config.logger,
                    reuploadRequest: this.sock.updateMediaMessage,
                }
            );
            if (!buffer || buffer.length === 0) {
                throw new Error("empty buffer");
            }

            const entry = {
                type: contentType.replace("Message", ""),
                mimetype: inner.mimetype || null,
                caption: inner.caption || null,
                ts: Date.now(),
            };

            if (this.cacheDir) {
                const ext = mimeToExt(entry.mimetype);
                const file = path.join(this.cacheDir, `${id}${ext}`);
                await fs.promises.writeFile(file, buffer);
                entry.path = file;
            } else {
                entry.buffer = buffer;
            }

            this.cache.set(id, entry);
            this.stubs.delete(id);
            this.fails.delete(id);

            this.sock.ev.emit("messages.view-once", {
                key: msg.key,
                type: entry.type,
                mimetype: entry.mimetype,
                caption: entry.caption,
                buffer: entry.buffer,
                path: entry.path,
            });
        } catch (err) {
            this.fails.set(id, {
                ts: Date.now(),
                error: (err && err.message) || "download failed",
            });
            this.config.logger?.warn?.({ err, id }, "view-once download failed");
        } finally {
            this.inflight.delete(id);
        }
    }

    _cleanup() {
        const now = Date.now();
        for (const [id, e] of this.cache) {
            if (now - e.ts > this.ttlMs) {
                this._dropCacheEntry(id, e);
            }
        }
        while (this.cache.size > this.maxEntries) {
            const oldestId = this.cache.keys().next().value;
            this._dropCacheEntry(oldestId, this.cache.get(oldestId));
        }
        for (const [id, e] of this.stubs) {
            if (now - e.ts > this.ttlMs) this.stubs.delete(id);
        }
        for (const [id, e] of this.fails) {
            if (now - e.ts > this.ttlMs) this.fails.delete(id);
        }
    }

    _dropCacheEntry(id, e) {
        this.cache.delete(id);
        if (e && e.path) fs.promises.unlink(e.path).catch(() => {});
    }

    get(id) {
        const hit = this.cache.get(id);
        if (hit) {
            if (hit.path && !hit.buffer) {
                try {
                    return {
                        state: "cached",
                        ...hit,
                        buffer: fs.readFileSync(hit.path),
                    };
                } catch (err) {
                    this.cache.delete(id);
                }
            } else {
                return { state: "cached", ...hit };
            }
        }
        const stub = this.stubs.get(id);
        if (stub) return { state: "stub", ...stub };
        const fail = this.fails.get(id);
        if (fail) return { state: "fail", ...fail };
        return { state: "missing" };
    }

    stats() {
        return {
            enabled: this.enabled,
            cache: this.cache.size,
            stubs: this.stubs.size,
            fails: this.fails.size,
            inflight: this.inflight.size,
        };
    }
}

function mimeToExt(mimetype) {
    if (!mimetype) return ".bin";
    if (mimetype.includes("jpeg")) return ".jpg";
    if (mimetype.includes("png")) return ".png";
    if (mimetype.includes("webp")) return ".webp";
    if (mimetype.includes("mp4")) return ".mp4";
    if (mimetype.includes("ogg")) return ".ogg";
    if (mimetype.includes("mpeg")) return ".mp3";
    if (mimetype.includes("pdf")) return ".pdf";
    return ".bin";
}

module.exports = ViewOnceCache;
