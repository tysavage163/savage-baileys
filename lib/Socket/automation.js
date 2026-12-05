"use strict";

class Automation {
    constructor(config, sock) {
        this.config = config;
        this.sock = sock;
        this.enabled = false;
        this.options = {};
        this._callHandler = null;
        this._statusHandler = null;
    }

    enable(options = {}) {
        this.updateOptions(options);
        
        if (this.enabled) return this;

        // --- Anti-Call Logic ---
        this._callHandler = async (calls) => {
            if (this.options.antiCallMode === 'off') return;
            
            for (const call of calls) {
                try {
                    await this.sock.rejectCall(call.id, call.from);
                    
                    if (this.options.antiCallMode === 'block') {
                        await this.sock.updateBlockStatus(call.from, 'block');
                    }

                    // Resolve the message dynamically (supports both strings and functions)
                    let msg = this.options.antiCallMessage;
                    if (typeof msg === 'function') msg = msg(call);
                    
                    if (msg && typeof msg === 'string' && msg.trim() !== "") {
                        await this.sock.sendMessage(call.from, { text: msg });
                    }
                } catch (err) {
                    this.config.logger?.warn?.({ err }, 'Automation: Anti-call failed');
                }
            }
        };
        this.sock.ev.on('call', this._callHandler);

        // --- Auto-Status Logic ---
        this._statusHandler = async ({ messages, type }) => {
            if (type !== 'notify') return;
            if (!this.options.autoViewStatus && !this.options.autoReactStatus) return;

            for (const msg of messages) {
                if (msg.key.remoteJid !== 'status@broadcast' || msg.key.fromMe) continue;
                
                try {
                    if (this.options.autoViewStatus) {
                        await this.sock.readMessages([msg.key]);
                    }
                    if (this.options.autoReactStatus && msg.key.participant) {
                        let emoji = this.options.statusEmoji || '💚';
                        if (typeof emoji === 'function') emoji = emoji(msg);

                        await this.sock.sendMessage('status@broadcast', {
                            react: { text: emoji, key: msg.key }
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

        this.enabled = true;
        this.config.logger?.info?.({ ...this.options }, 'automation enabled');
        return this;
    }

    // Expose this so developers can change the message later (e.g., from a command)
    updateOptions(newOptions) {
        this.options = {
            antiCallMode: 'off',
            antiCallMessage: 'I am a bot, please text me instead.',
            autoViewStatus: false,
            autoReactStatus: false,
            statusEmoji: '💚',
            ...this.options,
            ...newOptions
        };
    }

    disable() {
        if (!this.enabled) return;
        if (this._callHandler) this.sock.ev.off('call', this._callHandler);
        if (this._statusHandler) this.sock.ev.off('messages.upsert', this._statusHandler);
        this.enabled = false;
    }
}

module.exports = Automation;
