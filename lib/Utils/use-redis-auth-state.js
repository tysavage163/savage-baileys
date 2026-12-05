"use strict";
const { initAuthCreds } = require("./auth-utils");
const { BufferJSON } = require("./generics");
const { proto } = require("../../WAProto");

const useRedisAuthState = async (redisClient, prefix = "baileys") => {
    const credsKey = `${prefix}:creds`;
    
    const credsRaw = await redisClient.get(credsKey);
    const creds = credsRaw ? JSON.parse(credsRaw, BufferJSON.reviver) : initAuthCreds();

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    if (!ids.length) return {};
                    const data = {};
                    const hashKey = `${prefix}:${type}`;
                    const values = await redisClient.hmGet(hashKey, ids);
                    
                    ids.forEach((id, index) => {
                        if (values[index]) {
                            let value = JSON.parse(values[index], BufferJSON.reviver);
                            if (type === "app-state-sync-key") value = proto.Message.AppStateSyncKeyData.fromObject(value);
                            data[id] = value;
                        }
                    });
                    return data;
                },
                set: async (data) => {
                    const pipeline = redisClient.multi();
                    for (const category in data) {
                        const hashKey = `${prefix}:${category}`;
                        for (const id in data[category]) {
                            const value = data[category][id];
                            if (value) {
                                pipeline.hSet(hashKey, id, JSON.stringify(value, BufferJSON.replacer));
                            } else {
                                pipeline.hDel(hashKey, id);
                            }
                        }
                    }
                    await pipeline.exec();
                },
            },
        },
        saveCreds: async () => {
            await redisClient.set(credsKey, JSON.stringify(creds, BufferJSON.replacer));
        },
    };
};

module.exports = { useRedisAuthState };
