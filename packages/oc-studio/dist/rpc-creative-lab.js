export const creativeLabDecisionSchema = {
    type: "object",
    properties: {
        projectId: { type: "string" },
        path: { type: "string", maxLength: 1024 },
        title: { type: "string", maxLength: 160 },
        updatedAt: { type: "string" },
        excerpt: { type: "string", maxLength: 4000 },
        hasRecommendation: { type: "boolean" },
        truncated: { type: "boolean" },
        mediaPaths: { type: "array", maxItems: 6, items: { type: "string" } },
    },
    required: ["path", "updatedAt", "excerpt", "hasRecommendation"],
    additionalProperties: false,
};
export const creativeLabMeetingsSchema = {
    type: "array",
    maxItems: 3,
    items: {
        type: "object",
        properties: {
            id: { type: "string" },
            projectId: { type: "string" },
            startedAt: { type: "string" },
            updatedAt: { type: "string" },
            decision: creativeLabDecisionSchema,
            documentReplaced: { type: "boolean" },
            seatIds: { type: "array", maxItems: 24, items: { type: "string" } },
        },
        required: ["id", "seatIds"],
        additionalProperties: false,
    },
};
//# sourceMappingURL=rpc-creative-lab.js.map