"use strict";

class Automation {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.enabled = false;
        this._callHandler = null;
        this._statusHandler = null;
    }

    enable(options = {}) {
        if (this.enabled) return this;
        
        const {
            antiCallMode = 'off', // 'off', 'decline', 'block'
            antiCallMessage = 'I am a bot, please text me instead.',
            autoViewStatus = false,
            autoReactStatus = false,
            statusEmoji = '💚'
        } = options;

        // --- Anti-Call Logic ---
        if (antiCallMode !== 'off') {
            this._callHandler = async (calls) => {
                for (const call of calls) {
                    try {
                        await this.sock.rejectCall(call.id, call.from);
                        
                        if (antiCallMode === 'block') {
                            await this.sock.updateBlockStatus(call.from, 'block');
                        }
                        if (antiCallMessage) {
                            await this.sock.sendMessage(call.from, { text: antiCallMessage });
                        }
                    } catch (err) {
                        this.config.logger?.warn?.({ err }, 'Automation: Anti-call failed');
                    }
                }
            };
            this.sock.ev.on('call', this._callHandler);
        }

        // --- Auto-Status Logic ---
        if (autoViewStatus || autoReactStatus) {
            this._statusHandler = async ({ messages, type }) => {
                if (type !== 'notify') return;
                for (const msg of messages) {
                    if (msg.key.remoteJid !== 'status@broadcast' || msg.key.fromMe) continue;
                    
                    try {
                        if (autoViewStatus) {
                            await this.sock.readMessages([msg.key]);
                        }
                        if (autoReactStatus && msg.key.participant) {
                            await this.sock.sendMessage('status@broadcast', {
                                react: { text: statusEmoji, key: msg.key }
                            }, {
                                statusJidList: [msg.key.participant]
                            });
                        }
                    } catch (err) {
                        this.config.logger?.warn?.({ err }, 'Automation: Auto-status failed');
                    }
                }
            };
            this.sock.ev.on('messages.upsert', this._statusHandler);
        }

        this.enabled = true;
        this.config.logger?.info?.({ antiCallMode, autoViewStatus, autoReactStatus }, 'automation enabled');
        return this;
    }

    disable() {
        if (!this.enabled) return;
        if (this._callHandler) this.sock.ev.off('call', this._callHandler);
        if (this._statusHandler) this.sock.ev.off('messages.upsert', this._statusHandler);
        this.enabled = false;
    }
}

module.exports = Automation;
