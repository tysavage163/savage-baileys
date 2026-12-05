"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const Defaults_1 = require("../Defaults");
const business_1 = require("./business");
const MessageStore = require("../Utils/msg-store");
// export the last socket layer
const makeWASocket = (config) => {
    const msgStore = new MessageStore(2000);
    return (0, business_1.makeBusinessSocket)({
        ...Defaults_1.DEFAULT_CONNECTION_CONFIG,
        ...config,
        msgStore,
        getMessage: async (key) => {
            if (config.getMessage && typeof config.getMessage === 'function') {
                const custom = await config.getMessage(key);
                if (custom) return custom;
            }
            return msgStore.get(key.id);
        }
    });
};
exports.default = makeWASocket;
