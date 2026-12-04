"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.executeWMexQuery = void 0;
const boom_1 = require("@hapi/boom");
const WABinary_1 = require("../WABinary");
const { proto } = require("../../WAProto");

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
        // ✅ FIX: The server returns protobuf, not JSON. Decode it properly.
        let decoded;
        try {
            const rawBuffer = Buffer.isBuffer(child.content) 
                ? child.content 
                : Buffer.from(child.content, 'base64');
            decoded = proto.Message.decode(rawBuffer);
        } catch (e) {
            // If it's actually JSON (some endpoints), fall back to parsing it
            try {
                decoded = JSON.parse(child.content.toString());
            } catch (e2) {
                throw new boom_1.Boom(`Failed to decode WMex response: ${e.message}`, { statusCode: 500 });
            }
        }

        const data = decoded;

        // Handle GraphQL-style errors
        if (data.errors && data.errors.length > 0) {
            const errorMessages = data.errors.map((err) => err.message || 'Unknown error').join(', ');
            const firstError = data.errors[0];
            const errorCode = firstError.extensions?.error_code || 400;
            throw new boom_1.Boom(`GraphQL server error: ${errorMessages}`, { statusCode: errorCode, data: firstError });
        }

        // Extract the requested data path
        let response;
        if (dataPath) {
            if (data.data && data.data[dataPath]) {
                response = data.data[dataPath];
            } else if (data[dataPath]) {
                response = data[dataPath];
            } else if (data.data) {
                response = data.data;
            }
        } else {
            response = data.data || data;
        }

        // Sometimes the response is nested one level deeper (e.g. data.data.xwa2_newsletter_metadata)
        if (response && response.newsletter_metadata) {
            response = response.newsletter_metadata;
        }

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
