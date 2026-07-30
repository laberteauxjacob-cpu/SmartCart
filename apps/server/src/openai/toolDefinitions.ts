const openAiWalmartProductUrlSchema = {
  type: "string",
  description:
    "An absolute HTTPS Walmart product URL. The application validates the URL before use."
} as const;

export const SMARTCART_TOOL_SCHEMA_REVISION = "no-url-format-keywords-v1";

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
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "search_walmart_products",
    description:
      "Navigate the active Walmart tab to a normal visible Walmart search results page for a safely encoded query.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          minLength: 1,
          maxLength: 120
        }
      },
      required: ["query"],
      additionalProperties: false
    }
  },
  {
    type: "function",
    name: "get_visible_product_candidates",
    description:
      "Return allowlisted information for visible Walmart product candidates on the current search page.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        requestedItem: {
          type: "string",
          minLength: 1,
          maxLength: 120
        },
        maximumResults: {
          type: "integer",
          minimum: 1,
          maximum: 12
        }
      },
      required: ["requestedItem", "maximumResults"],
      additionalProperties: false
    }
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
      additionalProperties: false
    }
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
        estimatedSubtotal: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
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
              itemId: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
              title: { type: "string", minLength: 1, maxLength: 180 },
              brand: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
              sizeText: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
              productUrl: openAiWalmartProductUrlSchema,
              quantity: { type: "integer", minimum: 1, maximum: 99 },
              unitPrice: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
              estimatedLineTotal: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
              reason: { type: "string", minLength: 1, maxLength: 400 },
              confidence: { type: "string", enum: ["high", "medium", "low"] },
              availability: { anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }] },
              alternatives: {
                type: "array",
                maxItems: 8,
                items: {
                  type: "object",
                  properties: {
                    candidateId: { type: "string", minLength: 6, maxLength: 80 },
                    itemId: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
                    title: { type: "string", minLength: 1, maxLength: 180 },
                    brand: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
                    sizeText: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
                    currentPrice: { anyOf: [{ type: "number", minimum: 0 }, { type: "null" }] },
                    unitPriceText: { anyOf: [{ type: "string", maxLength: 80 }, { type: "null" }] },
                    inStock: { type: "boolean" },
                    fulfillmentText: {
                      anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }]
                    },
                    productUrl: openAiWalmartProductUrlSchema,
                    addButtonVisible: { type: "boolean" }
                  },
                  required: [
                    "candidateId",
                    "itemId",
                    "title",
                    "brand",
                    "sizeText",
                    "currentPrice",
                    "unitPriceText",
                    "inStock",
                    "fulfillmentText",
                    "productUrl",
                    "addButtonVisible"
                  ],
                  additionalProperties: false
                }
              }
            },
            required: [
              "requestId",
              "requestedItem",
              "candidateId",
              "itemId",
              "title",
              "brand",
              "sizeText",
              "productUrl",
              "quantity",
              "unitPrice",
              "estimatedLineTotal",
              "reason",
              "confidence",
              "availability",
              "alternatives"
            ],
            additionalProperties: false
          }
        },
        estimatedSavingsNotes: {
          type: "array",
          maxItems: 20,
          items: { type: "string", maxLength: 240 }
        },
        warnings: {
          type: "array",
          maxItems: 20,
          items: { type: "string", maxLength: 240 }
        }
      },
      required: [
        "summary",
        "budget",
        "estimatedSubtotal",
        "items",
        "estimatedSavingsNotes",
        "warnings"
      ],
      additionalProperties: false
    }
  }
] as const;
