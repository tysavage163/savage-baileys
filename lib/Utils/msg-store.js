"use strict";

class MessageStore {
    constructor(maxSize = 2000) {
        this.maxSize = maxSize;
        this.cache = new Map();
    }

    set(id, message) {
        if (!id || !message) return;
        if (this.cache.has(id)) {
            this.cache.delete(id);
        }
        this.cache.set(id, message);
        if (this.cache.size > this.maxSize) {
            const first = this.cache.keys().next().value;
            this.cache.delete(first);
        }
    }

    get(id) {
        return this.cache.get(id);
    }

    clear() {
        this.cache.clear();
    }
}

module.exports = MessageStore;
