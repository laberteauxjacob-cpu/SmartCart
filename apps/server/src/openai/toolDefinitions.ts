import {
  MODEL_INGREDIENT_UNITS,
  MODEL_RECIPE_CATEGORIES,
  MODEL_RECIPE_TEMPLATE_IDS,
} from "@smartcart/contracts";

export const SMARTCART_TOOL_SCHEMA_REVISION = "catalog-revalidation-v1";

const curatedTemplateIdEnum = MODEL_RECIPE_TEMPLATE_IDS;
const recipeCategoryEnum = MODEL_RECIPE_CATEGORIES;
const ingredientUnitEnum = MODEL_INGREDIENT_UNITS;

const quantitySchema = {
  type: "object",
  properties: {
    value: { type: "number" },
    unit: { type: "string", enum: ingredientUnitEnum },
  },
  required: ["value", "unit"],
  additionalProperties: false,
} as const;

const yieldQuantitySchema = {
  type: "object",
  properties: {
    value: { type: "number" },
    unit: { type: "string", enum: ["serving", "piece", "batch", "each", "dozen"] },
  },
  required: ["value", "unit"],
  additionalProperties: false,
} as const;

const recipeDemandSchema = {
  anyOf: [
    {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["shared_service_group"] },
        groupId: { type: "string", minLength: 1, maxLength: 80 },
        shareWithinGroup: { type: "number", minimum: 0, maximum: 1 },
        roundingPolicy: { type: "string", enum: ["none", "ceil", "nearest"] },
      },
      required: ["mode", "groupId", "shareWithinGroup", "roundingPolicy"],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["independent"] },
        audienceSegmentIds: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: { type: "string", minLength: 1, maxLength: 80 },
        },
        participationRate: { type: "number", minimum: 0, maximum: 1 },
        servingsPerParticipatingGuest: { type: "number", minimum: 0 },
        bufferPercent: { type: "number", minimum: 0, maximum: 200 },
        roundingPolicy: { type: "string", enum: ["none", "ceil", "nearest"] },
      },
      required: [
        "mode",
        "audienceSegmentIds",
        "participationRate",
        "servingsPerParticipatingGuest",
        "bufferPercent",
        "roundingPolicy",
      ],
      additionalProperties: false,
    },
    {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["fixed"] },
        target: yieldQuantitySchema,
        roundingPolicy: { type: "string", enum: ["none", "ceil", "nearest"] },
      },
      required: ["mode", "target", "roundingPolicy"],
      additionalProperties: false,
    },
  ],
} as const;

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
    name: "calculate_recipe_manifest",
    description:
      "Calculate deterministic recipe quantities, serving targets, ingredient consolidation, pantry deductions, audit issues, and internal search batches. Performs no Walmart actions.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        planningMetadata: {
          type: "object",
          properties: {
            planId: { type: "string", maxLength: 120 },
            title: { type: "string", maxLength: 180 },
            eventType: { type: "string", maxLength: 120 },
          },
          required: ["planId", "title", "eventType"],
          additionalProperties: false,
        },
        audienceSegments: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            properties: {
              segmentId: { type: "string", minLength: 1, maxLength: 80 },
              label: { type: "string", minLength: 1, maxLength: 120 },
              count: { type: "integer", minimum: 0 },
              servingMultiplier: { type: "number", minimum: 0, maximum: 5 },
            },
            required: ["segmentId", "label", "count", "servingMultiplier"],
            additionalProperties: false,
          },
        },
        serviceGroups: {
          type: "array",
          maxItems: 40,
          items: {
            type: "object",
            properties: {
              groupId: { type: "string", minLength: 1, maxLength: 80 },
              label: { type: "string", minLength: 1, maxLength: 120 },
              audienceSegmentIds: {
                type: "array",
                minItems: 1,
                maxItems: 20,
                items: { type: "string", minLength: 1, maxLength: 80 },
              },
              servingsPerGuestEquivalent: { type: "number", minimum: 0 },
              bufferPercent: { type: "number", minimum: 0, maximum: 200 },
            },
            required: [
              "groupId",
              "label",
              "audienceSegmentIds",
              "servingsPerGuestEquivalent",
              "bufferPercent",
            ],
            additionalProperties: false,
          },
        },
        dishes: {
          type: "array",
          minItems: 1,
          maxItems: 120,
          items: {
            type: "object",
            properties: {
              dishId: { type: "string", minLength: 1, maxLength: 100 },
              name: { type: "string", minLength: 1, maxLength: 160 },
              recipeId: { type: "string", minLength: 1, maxLength: 120 },
              demand: recipeDemandSchema,
              required: { type: "boolean" },
            },
            required: ["dishId", "name", "recipeId", "demand", "required"],
            additionalProperties: false,
          },
        },
        recipes: {
          type: "array",
          minItems: 1,
          maxItems: 160,
          items: {
            anyOf: [
              {
                type: "object",
                properties: {
                  mode: { type: "string", enum: ["template"] },
                  recipeId: { type: "string", minLength: 1, maxLength: 120 },
                  name: { type: "string", minLength: 1, maxLength: 180 },
                  templateId: { type: "string", enum: curatedTemplateIdEnum },
                },
                required: ["mode", "recipeId", "name", "templateId"],
                additionalProperties: false,
              },
              {
                type: "object",
                properties: {
                  mode: { type: "string", enum: ["generated"] },
                  recipeId: { type: "string", minLength: 1, maxLength: 120 },
                  name: { type: "string", minLength: 1, maxLength: 180 },
                  category: { type: "string", enum: recipeCategoryEnum },
                  confidence: { type: "string", enum: ["medium", "low"] },
                  baseYield: yieldQuantitySchema,
                  ingredients: {
                    type: "array",
                    maxItems: 80,
                    items: {
                      type: "object",
                      properties: {
                        ingredientId: { type: "string", minLength: 1, maxLength: 120 },
                        quantity: quantitySchema,
                        required: { type: "boolean" },
                        displayName: { type: "string", maxLength: 160 },
                        form: { anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }] },
                        preparation: { anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }] },
                      },
                      required: [
                        "ingredientId",
                        "quantity",
                        "required",
                        "displayName",
                        "form",
                        "preparation",
                      ],
                      additionalProperties: false,
                    },
                  },
                  components: {
                    type: "array",
                    maxItems: 40,
                    items: {
                      type: "object",
                      properties: {
                        recipeId: { type: "string", minLength: 1, maxLength: 120 },
                        batchesPerBaseYield: { type: "number", exclusiveMinimum: 0 },
                      },
                      required: ["recipeId", "batchesPerBaseYield"],
                      additionalProperties: false,
                    },
                  },
                  notes: { type: "string", maxLength: 600 },
                },
                required: [
                  "mode",
                  "recipeId",
                  "name",
                  "category",
                  "confidence",
                  "baseYield",
                  "ingredients",
                  "components",
                  "notes",
                ],
                additionalProperties: false,
              },
            ],
          },
        },
        pantryInventory: {
          type: "array",
          maxItems: 120,
          items: {
            anyOf: [
              {
                type: "object",
                properties: {
                  ingredientId: { type: "string", minLength: 1, maxLength: 120 },
                  status: { type: "string", enum: ["known_quantity"] },
                  quantity: quantitySchema,
                },
                required: ["ingredientId", "status", "quantity"],
                additionalProperties: false,
              },
              {
                type: "object",
                properties: {
                  ingredientId: { type: "string", minLength: 1, maxLength: 120 },
                  status: { type: "string", enum: ["available_unspecified"] },
                },
                required: ["ingredientId", "status"],
                additionalProperties: false,
              },
            ],
          },
        },
        customIngredients: {
          type: "array",
          maxItems: 120,
          items: {
            type: "object",
            properties: {
              ingredientId: { type: "string", minLength: 1, maxLength: 120 },
              displayName: { type: "string", minLength: 1, maxLength: 160 },
              aliases: {
                type: "array",
                maxItems: 20,
                items: { type: "string", minLength: 1, maxLength: 120 },
              },
              dimension: { type: "string", enum: ["mass", "volume", "count"] },
              form: { anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }] },
              preparation: { anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }] },
              substitutionGroup: {
                anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }],
              },
              densityReference: {
                anyOf: [{ type: "string", maxLength: 120 }, { type: "null" }],
              },
              preferredSearchQuery: { type: "string", minLength: 1, maxLength: 160 },
              shoppingUnit: { type: "string", enum: ingredientUnitEnum },
              packagePreference: { type: "string", maxLength: 160 },
              ambiguousMergeOf: {
                type: "array",
                maxItems: 20,
                items: { type: "string", maxLength: 120 },
              },
            },
            required: [
              "ingredientId",
              "displayName",
              "aliases",
              "dimension",
              "form",
              "preparation",
              "substitutionGroup",
              "densityReference",
              "preferredSearchQuery",
              "shoppingUnit",
              "packagePreference",
              "ambiguousMergeOf",
            ],
            additionalProperties: false,
          },
        },
      },
      required: [
        "planningMetadata",
        "audienceSegments",
        "serviceGroups",
        "dishes",
        "recipes",
        "pantryInventory",
        "customIngredients",
      ],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "present_meal_plan",
    description:
      "Present a structured meal-plan draft for explicit user approval before recipe quantity calculation, catalog resolution, Walmart search, or cart proposal creation. Performs no Walmart actions.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        planId: { type: "string", minLength: 1, maxLength: 120 },
        version: { type: "integer", minimum: 1, maximum: 1000 },
        title: { type: "string", minLength: 1, maxLength: 180 },
        summary: { type: "string", minLength: 1, maxLength: 600 },
        servingContext: { type: "string", minLength: 1, maxLength: 600 },
        constraintsSummary: { type: "string", minLength: 1, maxLength: 600 },
        status: { type: "string", enum: ["draft", "revising", "approved", "superseded"] },
        meals: {
          type: "array",
          minItems: 1,
          maxItems: 40,
          items: {
            type: "object",
            properties: {
              mealId: { type: "string", minLength: 1, maxLength: 100 },
              title: { type: "string", minLength: 1, maxLength: 180 },
              shortDescription: { type: "string", minLength: 1, maxLength: 360 },
              mealType: {
                type: "string",
                enum: [
                  "breakfast",
                  "lunch",
                  "dinner",
                  "appetizer",
                  "snack",
                  "entree",
                  "side",
                  "dessert",
                  "late_night",
                ],
              },
              cuisine: { type: "string", maxLength: 240 },
              servings: { type: "integer", minimum: 1, maximum: 1000 },
              expectedLeftoverServings: { type: "integer", minimum: 0, maximum: 1000 },
              estimatedPrepMinutes: { type: "integer", minimum: 0, maximum: 1440 },
              estimatedCookMinutes: { type: "integer", minimum: 0, maximum: 1440 },
              difficulty: { type: "string", enum: ["easy", "moderate", "involved"] },
              keyIngredients: {
                type: "array",
                minItems: 1,
                maxItems: 12,
                items: { type: "string", minLength: 1, maxLength: 180 },
              },
              dietaryTags: {
                type: "array",
                maxItems: 12,
                items: { type: "string", minLength: 1, maxLength: 40 },
              },
              whyItFits: { type: "string", minLength: 1, maxLength: 360 },
              selectionStatus: { type: "string", enum: ["keep", "replace", "remove"] },
              recipeMode: { type: "string", enum: ["curated_template", "generated"] },
              templateId: {
                anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
              },
              imagePresentation: { type: "string", enum: ["placeholder", "ready", "unavailable"] },
              imageAssetId: {
                anyOf: [{ type: "string", minLength: 1, maxLength: 160 }, { type: "null" }],
              },
              imageAltText: { type: "string", maxLength: 240 },
              visualDescription: { type: "string", maxLength: 240 },
            },
            required: [
              "mealId",
              "title",
              "shortDescription",
              "mealType",
              "cuisine",
              "servings",
              "expectedLeftoverServings",
              "estimatedPrepMinutes",
              "estimatedCookMinutes",
              "difficulty",
              "keyIngredients",
              "dietaryTags",
              "whyItFits",
              "selectionStatus",
              "recipeMode",
              "templateId",
              "imagePresentation",
              "imageAssetId",
              "imageAltText",
              "visualDescription",
            ],
            additionalProperties: false,
          },
        },
        createdAt: { type: "string", minLength: 1, maxLength: 80 },
        updatedAt: { type: "string", minLength: 1, maxLength: 80 },
      },
      required: [
        "planId",
        "version",
        "title",
        "summary",
        "servingContext",
        "constraintsSummary",
        "status",
        "meals",
        "createdAt",
        "updatedAt",
      ],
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
        mode: {
          type: "string",
          enum: ["direct", "recipe_manifest"],
        },
        jobId: {
          type: "string",
          minLength: 1,
          maxLength: 80,
        },
        manifestId: {
          anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
        },
        requirementIds: {
          type: "array",
          maxItems: 25,
          items: {
            type: "string",
            minLength: 1,
            maxLength: 120,
          },
        },
        requests: {
          type: "array",
          minItems: 0,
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
              manifestId: {
                anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
              },
              requirementId: {
                anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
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
              "manifestId",
              "requirementId",
            ],
            additionalProperties: false,
          },
        },
        refresh: {
          type: "boolean",
        },
      },
      required: ["mode", "jobId", "manifestId", "requirementIds", "requests", "refresh"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "revalidate_walmart_candidates",
    description:
      "Refresh exact known Walmart catalog candidates for recipe requirements. Provide only manifest and requirement IDs; SmartCart expands trusted product identities server-side. Performs no cart writes.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        jobId: {
          type: "string",
          minLength: 1,
          maxLength: 80,
        },
        manifestId: {
          type: "string",
          minLength: 1,
          maxLength: 120,
        },
        requirementIds: {
          type: "array",
          minItems: 1,
          maxItems: 25,
          items: {
            type: "string",
            minLength: 1,
            maxLength: 120,
          },
        },
      },
      required: ["jobId", "manifestId", "requirementIds"],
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
        proposalMode: { type: "string", enum: ["direct", "recipe_manifest"] },
        manifestId: {
          anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
        },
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
              manifestId: {
                anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
              },
              requirementId: {
                anyOf: [{ type: "string", minLength: 1, maxLength: 120 }, { type: "null" }],
              },
              candidateId: { type: "string", minLength: 6, maxLength: 80 },
              quantity: {
                anyOf: [{ type: "integer", minimum: 1, maximum: 99 }, { type: "null" }],
              },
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
              "manifestId",
              "requirementId",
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
      required: [
        "proposalMode",
        "manifestId",
        "summary",
        "budget",
        "items",
        "estimatedSavingsNotes",
        "warnings",
      ],
      additionalProperties: false,
    },
  },
] as const;
