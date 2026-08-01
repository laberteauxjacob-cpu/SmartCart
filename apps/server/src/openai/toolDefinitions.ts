export const SMARTCART_TOOL_SCHEMA_REVISION = "batch-shopping-v1";

export const smartCartToolDefinitions = [
  {
    type: "function",
    name: "get_walmart_context",
    description:
      "Inspect the current Walmart tab context without returning credentials, account details, cookies, or raw HTML.",
    strict: true,
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "search_walmart_products",
    description:
      "Diagnostics or single-item fallback only. Navigate the active Walmart tab to a normal visible Walmart search results page for a safely encoded query. For weekly or multi-item shopping, use batch_search_walmart_products instead.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 120,
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "get_visible_product_candidates",
    description:
      "Diagnostics or single-item fallback only. Return allowlisted information for visible Walmart product candidates on the current search page. For weekly or multi-item shopping, use batch_search_walmart_products instead.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        requestedItem: {
          type: "string",
          minLength: 1,
          maxLength: 120,
        },
        maximumResults: {
          type: "integer",
          minimum: 1,
          maximum: 12,
        },
      },
      required: ["requestedItem", "maximumResults"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "batch_search_walmart_products",
    description:
      "Search Walmart for up to 25 consolidated grocery or household requests in one controlled read-only batch. Use this once for weekly, meal-planning, or multi-item shopping after reading context. Do not call get_current_cart_snapshot first; this batch tool owns one read-only baseline cart read.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        jobId: {
          type: "string",
          minLength: 1,
          maxLength: 80,
        },
        requests: {
          type: "array",
          minItems: 1,
          maxItems: 25,
          items: {
            type: "object",
            properties: {
              requestId: {
                type: "string",
                minLength: 1,
                maxLength: 80,
              },
              query: {
                type: "string",
                minLength: 1,
                maxLength: 120,
              },
              ingredient: {
                type: "string",
                minLength: 1,
                maxLength: 120,
              },
              quantityNeededText: {
                type: "string",
                maxLength: 160,
              },
              preferredPackageText: {
                type: "string",
                maxLength: 160,
              },
              maximumCandidates: {
                type: "integer",
                minimum: 1,
                maximum: 5,
              },
              required: {
                type: "boolean",
              },
              mealUses: {
                type: "array",
                maxItems: 12,
                items: {
                  type: "string",
                  maxLength: 120,
                },
              },
            },
            required: [
              "requestId",
              "query",
              "ingredient",
              "quantityNeededText",
              "preferredPackageText",
              "maximumCandidates",
              "required",
              "mealUses",
            ],
            additionalProperties: false,
          },
        },
        refresh: {
          type: "boolean",
        },
      },
      required: ["jobId", "requests", "refresh"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "get_current_cart_snapshot",
    description:
      "Read a sanitized snapshot of the current Walmart cart without checkout, address, account, or payment details.",
    strict: true,
    parameters: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "present_cart_proposal",
    description:
      "Create the cart proposal the user must review before any deterministic cart commit is possible.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", minLength: 1, maxLength: 240 },
        budget: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
        items: {
          type: "array",
          minItems: 1,
          maxItems: 80,
          items: {
            type: "object",
            properties: {
              requestId: { type: "string", minLength: 1, maxLength: 80 },
              requestedItem: { type: "string", minLength: 1, maxLength: 120 },
              candidateId: { type: "string", minLength: 6, maxLength: 80 },
              quantity: { type: "integer", minimum: 1, maximum: 99 },
              reason: { type: "string", minLength: 1, maxLength: 400 },
              confidence: { type: "string", enum: ["high", "medium", "low"] },
              alternativeCandidateIds: {
                type: "array",
                maxItems: 8,
                items: { type: "string", minLength: 6, maxLength: 80 },
              },
            },
            required: [
              "requestId",
              "requestedItem",
              "candidateId",
              "quantity",
              "reason",
              "confidence",
              "alternativeCandidateIds",
            ],
            additionalProperties: false,
          },
        },
        estimatedSavingsNotes: {
          type: "array",
          maxItems: 20,
          items: { type: "string", maxLength: 240 },
        },
        warnings: {
          type: "array",
          maxItems: 20,
          items: { type: "string", maxLength: 240 },
        },
      },
      required: ["summary", "budget", "items", "estimatedSavingsNotes", "warnings"],
      additionalProperties: false,
    },
  },
] as const;
