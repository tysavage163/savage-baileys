"use strict";
const QueryIds = {
    CREATE: "8823471724422422", UPDATE_METADATA: "24250201037951601",
    FOLLOW: "7871414976211147", UNFOLLOW: "7238632346214362",
    MUTE: "2992471019117013", UNMUTE: "6116416256520075",
    METADATA: "6563316087068696", DELETE: "8316537442534289",
    ADMIN_COUNT: "7130823597031706", REACT: "7140862265681158",
    FETCH_MESSAGES: "6626148895385120", SUBSCRIBERS: "15417057856222469"
};
const XWAPaths = {
    CREATE: "xwa2_newsletter_create", UPDATE_METADATA: "xwa2_newsletter_update",
    FOLLOW: "xwa2_newsletter_join_v2", UNFOLLOW: "xwa2_newsletter_leave_v2",
    MUTE: "xwa2_newsletter_mute_v2", UNMUTE: "xwa2_newsletter_unmute_v2",
    METADATA: "xwa2_newsletter", DELETE: "xwa2_newsletter_delete_v2",
    ADMIN_COUNT: "xwa2_newsletter_admin_count", REACT: "xwa2_newsletter_react",
    FETCH_MESSAGES: "xwa2_newsletter_fetch_messages", SUBSCRIBERS: "xwa2_newsletter_subscribers"
};
class NewsletterManager {
    constructor(config, sock, mexQuery) { this.config = config; this.sock = sock; this.mexQuery = mexQuery; }
    async _execute(queryId, path, variables) {
        if (!this.mexQuery) throw new Error("MEX query engine not available");
        return await this.mexQuery(variables, queryId, path, this.sock.generateMessageTag);
    }
    async newsletterCreate(name, description = "", picture = null) { return await this._execute(QueryIds.CREATE, XWAPaths.CREATE, { newsletter_input: { name, description, picture } }); }
    async newsletterMetadata(type = "jid", key, role = null) { const variables = { newsletter_id: key }; if (role) variables.role = role; return await this._execute(QueryIds.METADATA, XWAPaths.METADATA, variables); }
    async newsletterUpdate(jid, updates) { return await this._execute(QueryIds.UPDATE_METADATA, XWAPaths.UPDATE_METADATA, { newsletter_id: jid, updates }); }
    async newsletterUpdateName(jid, name) { return this.newsletterUpdate(jid, { name }); }
    async newsletterUpdateDescription(jid, description) { return this.newsletterUpdate(jid, { description }); }
    async newsletterFollow(jid) { return await this._execute(QueryIds.FOLLOW, XWAPaths.FOLLOW, { newsletter_id: jid }); }
    async newsletterUnfollow(jid) { return await this._execute(QueryIds.UNFOLLOW, XWAPaths.UNFOLLOW, { newsletter_id: jid }); }
    async newsletterMute(jid) { return await this._execute(QueryIds.MUTE, XWAPaths.MUTE, { newsletter_id: jid }); }
    async newsletterUnmute(jid) { return await this._execute(QueryIds.UNMUTE, XWAPaths.UNMUTE, { newsletter_id: jid }); }
    async newsletterDelete(jid) { return await this._execute(QueryIds.DELETE, XWAPaths.DELETE, { newsletter_id: jid }); }
    async newsletterAdminCount(jid) { return await this._execute(QueryIds.ADMIN_COUNT, XWAPaths.ADMIN_COUNT, { newsletter_id: jid }); }
    async newsletterReactMessage(jid, serverId, reaction) { return await this._execute(QueryIds.REACT, XWAPaths.REACT, { newsletter_id: jid, server_id: serverId, reaction }); }
    async newsletterFetchMessages(jid, count = 20) { return await this._execute(QueryIds.FETCH_MESSAGES, XWAPaths.FETCH_MESSAGES, { newsletter_id: jid, count }); }
    async newsletterSubscribers(jid) { return await this._execute(QueryIds.SUBSCRIBERS, XWAPaths.SUBSCRIBERS, { newsletter_id: jid }); }
}
module.exports = NewsletterManager;
