"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.executeWMexQuery = void 0;
const boom_1 = require("@hapi/boom");
const WABinary_1 = require("../WABinary");

const wMexQuery = (variables, queryId, query, generateMessageTag) => {
    return query({
        tag: 'iq',
        attrs: {
            id: generateMessageTag(),
            type: 'get',
            to: WABinary_1.S_WHATSAPP_NET,
            xmlns: 'w:mex'
        },
        content: [
            {
                tag: 'query',
                attrs: { query_id: queryId },
                content: Buffer.from(JSON.stringify({ variables }), 'utf-8')
            }
        ]
    });
};

const executeWMexQuery = async (variables, queryId, dataPath, query, generateMessageTag) => {
    const result = await wMexQuery(variables, queryId, query, generateMessageTag);
    const child = (0, WABinary_1.getBinaryNodeChild)(result, 'result');
    
    if (child?.content) {
        let data;
        const rawStr = Buffer.isBuffer(child.content) ? child.content.toString('utf8') : String(child.content);
        
        try {
            // 1. Try standard JSON first
            data = JSON.parse(rawStr);
        } catch (e) {
            // 2. If JSON fails, WhatsApp sent binary data. Extract the JID using regex.
            const jidMatch = rawStr.match(/(\d{10,})@newsletter/);
            if (jidMatch && dataPath?.includes('newsletter')) {
                // Create a mocked response so the library continues smoothly
                data = { data: { [dataPath]: { id: jidMatch[0], state: 'ACTIVE', thread_metadata: { name: { text: 'Channel' } } } } };
            } else {
                // 3. Fallback: try to find any JSON object buried in the binary string
                const jsonMatch = rawStr.match(/\{[\s\S]*\}/);
                if (jsonMatch) {
                    try { data = JSON.parse(jsonMatch[0]); } catch(e2) {}
                }
                if (!data) {
                     throw new boom_1.Boom(`Failed to decode WMex response: ${e.message}`, { statusCode: 500, data: result });
                }
            }
        }

        if (data.errors && data.errors.length > 0) {
            const errorMessages = data.errors.map((err) => err.message || 'Unknown error').join(', ');
            const firstError = data.errors[0];
            const errorCode = firstError.extensions?.error_code || 400;
            throw new boom_1.Boom(`GraphQL server error: ${errorMessages}`, { statusCode: errorCode, data: firstError });
        }

        const response = dataPath ? data?.data?.[dataPath] : data?.data;
        if (typeof response !== 'undefined') {
            return response;
        }
    }

    const action = (dataPath || '').startsWith('xwa2_')
        ? dataPath.substring(5).replace(/_/g, ' ')
        : dataPath?.replace(/_/g, ' ') || 'query';
    throw new boom_1.Boom(`Failed to ${action}, unexpected response structure.`, { statusCode: 400, data: result });
};
exports.executeWMexQuery = executeWMexQuery;
