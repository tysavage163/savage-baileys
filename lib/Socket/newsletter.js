"use strict";

// Query IDs and XWA Paths for WhatsApp Channels (MEX GraphQL)
const QueryIds = {
    CREATE: "8823471724422422",
    UPDATE_METADATA: "24250201037951601",
    FOLLOW: "7871414976211147",
    UNFOLLOW: "7238632346214362",
    MUTE: "2992471019117013",
    UNMUTE: "6116416256520075",
    METADATA: "6563316087068696",
    DELETE: "8316537442534289",
    ADMIN_COUNT: "7130823597031706",
    REACT: "7140862265681158",
    FETCH_MESSAGES: "6626148895385120",
    SUBSCRIBERS: "15417057856222469"
};

const XWAPaths = {
    CREATE: "xwa2_newsletter_create",
    UPDATE_METADATA: "xwa2_newsletter_update",
    FOLLOW: "xwa2_newsletter_join_v2",
    UNFOLLOW: "xwa2_newsletter_leave_v2",
    MUTE: "xwa2_newsletter_mute_v2",
    UNMUTE: "xwa2_newsletter_unmute_v2",
    METADATA: "xwa2_newsletter",
    DELETE: "xwa2_newsletter_delete_v2",
    ADMIN_COUNT: "xwa2_newsletter_admin_count",
    REACT: "xwa2_newsletter_react",
    FETCH_MESSAGES: "xwa2_newsletter_fetch_messages",
    SUBSCRIBERS: "xwa2_newsletter_subscribers"
};

class NewsletterManager {
    constructor(config, sock, mexQuery) {
        this.config = config;
        this.sock = sock;
        this.mexQuery = mexQuery; // Expects the executeWMexQuery function from mex.js
    }

    async _execute(queryId, path, variables) {
        if (!this.mexQuery) throw new Error("MEX query engine not available");
        const result = await this.mexQuery(variables, queryId, path);
        return result;
    }

    async newsletterCreate(name, description = "", picture = null) {
        const variables = { newsletter_input: { name, description, picture } };
        return await this._execute(QueryIds.CREATE, XWAPaths.CREATE, variables);
    }

    async newsletterMetadata(type = "jid", key, role = null) {
        const variables = { newsletter_id: key };
        if (role) variables.role = role;
        const result = await this._execute(QueryIds.METADATA, XWAPaths.METADATA, variables);
        
        // Normalize response based on type
        if (!result) return null;
        return type === "invite" ? result : result;
    }

    async newsletterUpdate(jid, updates) {
        const variables = { newsletter_id: jid, updates };
        return await this._execute(QueryIds.UPDATE_METADATA, XWAPaths.UPDATE_METADATA, variables);
    }

    async newsletterUpdateName(jid, name) {
        return this.newsletterUpdate(jid, { name });
    }

    async newsletterUpdateDescription(jid, description) {
        return this.newsletterUpdate(jid, { description });
    }

    async newsletterFollow(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.FOLLOW, XWAPaths.FOLLOW, variables);
    }

    async newsletterUnfollow(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.UNFOLLOW, XWAPaths.UNFOLLOW, variables);
    }

    async newsletterMute(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.MUTE, XWAPaths.MUTE, variables);
    }

    async newsletterUnmute(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.UNMUTE, XWAPaths.UNMUTE, variables);
    }

    async newsletterDelete(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.DELETE, XWAPaths.DELETE, variables);
    }

    async newsletterAdminCount(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.ADMIN_COUNT, XWAPaths.ADMIN_COUNT, variables);
    }

    async newsletterReactMessage(jid, serverId, reaction) {
        const variables = { newsletter_id: jid, server_id: serverId, reaction };
        return await this._execute(QueryIds.REACT, XWAPaths.REACT, variables);
    }

    async newsletterFetchMessages(jid, count = 20) {
        const variables = { newsletter_id: jid, count };
        return await this._execute(QueryIds.FETCH_MESSAGES, XWAPaths.FETCH_MESSAGES, variables);
    }

    async newsletterSubscribers(jid) {
        const variables = { newsletter_id: jid };
        return await this._execute(QueryIds.SUBSCRIBERS, XWAPaths.SUBSCRIBERS, variables);
    }
}

module.exports = NewsletterManager;
