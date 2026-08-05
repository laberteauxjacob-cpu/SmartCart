import { describe, expect, it } from "vitest";
import {
  SMARTCART_TOOL_SCHEMA_REVISION,
  smartCartToolDefinitions,
} from "../apps/server/src/openai/toolDefinitions.js";
import {
  getToolInputSchema,
  ModelRevalidateWalmartCandidatesInputSchema,
  MODEL_RECIPE_CATEGORIES,
  MODEL_RECIPE_TEMPLATE_IDS,
  ModelRecipeManifestInputSchema,
  RecipeManifestInputSchema,
} from "@smartcart/contracts";
import {
  createApprovedCartPlan,
  validateApprovedCartPlan,
} from "../apps/server/src/security/approval.js";
import {
  buildSampleAcceptanceProposal,
  mockCandidates,
  MockWalmartConnector,
} from "../packages/test-fixtures/src/index.js";
import { validateWalmartUrl } from "../packages/retailer-core/src/index.js";

const secret = "tool-definition-test-secret-with-more-than-thirty-two-characters";

function walkSchema(
  schema: unknown,
  visit: (node: Record<string, unknown>, path: string) => void,
  path = "parameters",
) {
  if (!schema || typeof schema !== "object") {
    return;
  }
  if (Array.isArray(schema)) {
    schema.forEach((item, index) => walkSchema(item, visit, `${path}[${index}]`));
    return;
  }
  const node = schema as Record<string, unknown>;
  visit(node, path);
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === "object") {
      walkSchema(value, visit, `${path}.${key}`);
    }
  }
}

function getPresentCartProposalItemProperties(): Record<string, unknown> {
  const tool = smartCartToolDefinitions.find(
    (definition) => definition.name === "present_cart_proposal",
  );
  if (!tool) {
    throw new Error("present_cart_proposal tool definition missing");
  }
  return ((tool.parameters.properties.items as any).items.properties ?? {}) as Record<
    string,
    unknown
  >;
}

function getCalculateRecipeManifestTool() {
  const tool = smartCartToolDefinitions.find(
    (definition) => definition.name === "calculate_recipe_manifest",
  );
  if (!tool) {
    throw new Error("calculate_recipe_manifest tool definition missing");
  }
  return tool;
}

function modelTemplateManifestInput(): Record<string, unknown> {
  return {
    planningMetadata: {
      planId: "model-template-fixture",
      title: "Template fixture",
      eventType: "test",
    },
    audienceSegments: [
      { segmentId: "guests", label: "Guests", count: 12, servingMultiplier: 1 },
    ],
    serviceGroups: [],
    dishes: [
      {
        dishId: "hummus",
        name: "Hummus",
        recipeId: "hummus",
        demand: {
          mode: "fixed",
          target: { value: 12, unit: "serving" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ],
    recipes: [
      { mode: "template", recipeId: "hummus", name: "Hummus", templateId: "hummus" },
    ],
    pantryInventory: [],
    customIngredients: [],
  };
}

function modelGeneratedManifestInput(): Record<string, unknown> {
  return {
    planningMetadata: {
      planId: "model-generated-fixture",
      title: "Generated fixture",
      eventType: "test",
    },
    audienceSegments: [
      { segmentId: "guests", label: "Guests", count: 12, servingMultiplier: 1 },
    ],
    serviceGroups: [],
    dishes: [
      {
        dishId: "brownies",
        name: "Brownies",
        recipeId: "brownies",
        demand: {
          mode: "fixed",
          target: { value: 12, unit: "piece" },
          roundingPolicy: "none",
        },
        required: true,
      },
    ],
    recipes: [
      {
        mode: "generated",
        recipeId: "brownies",
        name: "Brownies",
        category: "brownies",
        confidence: "medium",
        baseYield: { value: 12, unit: "piece" },
        ingredients: [
          {
            ingredientId: "eggs",
            quantity: { value: 2, unit: "each" },
            required: true,
            displayName: "Eggs",
            form: null,
            preparation: null,
          },
        ],
        components: [],
        notes: "Minimal generated fixture for schema parity.",
      },
    ],
    pantryInventory: [],
    customIngredients: [],
  };
}

describe("OpenAI tool definition compatibility", () => {
  it("declares the schema revision that live health checks use to detect stale servers", () => {
    expect(SMARTCART_TOOL_SCHEMA_REVISION).toBe("catalog-revalidation-v1");
  });

  it("exposes the deterministic recipe manifest tool", () => {
    const tool = getCalculateRecipeManifestTool();

    expect(tool).toBeTruthy();
    expect(tool?.description).toContain("Performs no Walmart actions");
    expect(tool?.parameters.properties).toHaveProperty("audienceSegments");
    expect(tool?.parameters.properties).toHaveProperty("recipes");
  });

  it("uses the compact model-facing recipe manifest schema at runtime", () => {
    const templateInput = modelTemplateManifestInput();
    const generatedInput = modelGeneratedManifestInput();
    const runtimeSchema = getToolInputSchema("calculate_recipe_manifest");

    expect(ModelRecipeManifestInputSchema.safeParse(templateInput).success).toBe(true);
    expect(ModelRecipeManifestInputSchema.safeParse(generatedInput).success).toBe(true);
    expect(runtimeSchema.safeParse(templateInput).success).toBe(true);
    expect(runtimeSchema.safeParse(generatedInput).success).toBe(true);
    expect(RecipeManifestInputSchema.safeParse(templateInput).success).toBe(false);
    expect(runtimeSchema.safeParse({ ...templateInput, densityRegistry: [] }).success).toBe(false);
    expect(
      runtimeSchema.safeParse({
        ...templateInput,
        recipes: [
          {
            ...(templateInput.recipes as Record<string, unknown>[])[0],
            provenance: { type: "curated", label: "model spoof" },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      runtimeSchema.safeParse({
        ...templateInput,
        recipes: [
          {
            ...(templateInput.recipes as Record<string, unknown>[])[0],
            templateId: "missing-template",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("keeps calculate_recipe_manifest OpenAI schema aligned with runtime model schema", () => {
    const tool = getCalculateRecipeManifestTool();
    const properties = tool.parameters.properties as Record<string, any>;
    const recipeBranches = properties.recipes.items.anyOf as Array<Record<string, any>>;
    const templateBranch = recipeBranches.find(
      (branch) => branch.properties.mode.enum[0] === "template",
    );
    const generatedBranch = recipeBranches.find(
      (branch) => branch.properties.mode.enum[0] === "generated",
    );

    expect(Object.keys(properties).sort()).toEqual([
      "audienceSegments",
      "customIngredients",
      "dishes",
      "pantryInventory",
      "planningMetadata",
      "recipes",
      "serviceGroups",
    ]);
    expect(tool.parameters.required).toEqual([
      "planningMetadata",
      "audienceSegments",
      "serviceGroups",
      "dishes",
      "recipes",
      "pantryInventory",
      "customIngredients",
    ]);
    expect(templateBranch?.required).toEqual(["mode", "recipeId", "name", "templateId"]);
    expect(templateBranch?.properties.templateId.enum).toEqual(MODEL_RECIPE_TEMPLATE_IDS);
    expect(templateBranch?.properties).not.toHaveProperty("provenance");
    expect(generatedBranch?.properties.category.enum).toEqual(MODEL_RECIPE_CATEGORIES);
    expect(generatedBranch?.required).toEqual([
      "mode",
      "recipeId",
      "name",
      "category",
      "confidence",
      "baseYield",
      "ingredients",
      "components",
      "notes",
    ]);
    expect(properties).not.toHaveProperty("densityRegistry");
  });

  it("exposes the controlled batch Walmart search tool for multi-item shopping", () => {
    const tool = smartCartToolDefinitions.find(
      (definition) => definition.name === "batch_search_walmart_products",
    );
    const properties = (tool?.parameters.properties ?? {}) as Record<string, unknown>;

    expect(tool).toBeTruthy();
    expect(properties.requests).toMatchObject({
      type: "array",
      minItems: 0,
      maxItems: 25,
    });
    expect(tool?.parameters.required).toEqual([
      "mode",
      "jobId",
      "manifestId",
      "requirementIds",
      "requests",
      "refresh",
    ]);
  });

  it("exposes model-facing targeted revalidation without product identity fields", () => {
    const tool = smartCartToolDefinitions.find(
      (definition) => definition.name === "revalidate_walmart_candidates",
    );
    const properties = (tool?.parameters.properties ?? {}) as Record<string, unknown>;
    const modelInput = {
      jobId: "revalidate-job",
      manifestId: "manifest-1",
      requirementIds: ["req-butter"],
    };

    expect(tool).toBeTruthy();
    expect(Object.keys(properties).sort()).toEqual([
      "jobId",
      "manifestId",
      "requirementIds",
    ]);
    expect(tool?.parameters.required).toEqual(["jobId", "manifestId", "requirementIds"]);
    expect(ModelRevalidateWalmartCandidatesInputSchema.safeParse(modelInput).success).toBe(true);
    expect(getToolInputSchema("revalidate_walmart_candidates").safeParse(modelInput).success).toBe(true);
    expect(
      getToolInputSchema("revalidate_walmart_candidates").safeParse({
        ...modelInput,
        requests: [],
        candidate: {
          productUrl: "https://www.walmart.com/ip/example/123",
          itemId: "123",
          title: "Model supplied product",
        },
      }).success,
    ).toBe(false);
    expect(properties).not.toHaveProperty("requests");
    expect(properties).not.toHaveProperty("candidate");
    expect(properties).not.toHaveProperty("productUrl");
    expect(properties).not.toHaveProperty("itemId");
  });

  it("contains no unsupported format keywords in any SmartCart tool schema", () => {
    const formatPaths: string[] = [];

    for (const tool of smartCartToolDefinitions) {
      walkSchema(tool.parameters, (node, path) => {
        if ("format" in node) {
          formatPaths.push(`${tool.name}.${path}.format`);
        }
      });
    }

    expect(formatPaths).toEqual([]);
  });

  it("keeps strict object schemas compatible with strict function calling", () => {
    const failures: string[] = [];
    const unsupportedKeywords = [
      "patternProperties",
      "oneOf",
      "allOf",
      "not",
      "if",
      "then",
      "else",
      "$ref",
    ];

    for (const tool of smartCartToolDefinitions) {
      expect(tool.strict).toBe(true);
      walkSchema(tool.parameters, (node, path) => {
        for (const keyword of unsupportedKeywords) {
          if (keyword in node) {
            failures.push(`${tool.name}.${path}.${keyword}`);
          }
        }
        if (node.type === "object") {
          if (node.additionalProperties !== false) {
            failures.push(`${tool.name}.${path}.additionalProperties`);
          }
          const propertyNames = Object.keys(
            (node.properties ?? {}) as Record<string, unknown>,
          ).sort();
          const required = [...((node.required ?? []) as string[])].sort();
          if (JSON.stringify(propertyNames) !== JSON.stringify(required)) {
            failures.push(`${tool.name}.${path}.required`);
          }
        }
      });
    }

    expect(failures).toEqual([]);
  });

  it("keeps model-facing proposal items limited to candidate references", () => {
    const tool = smartCartToolDefinitions.find(
      (definition) => definition.name === "present_cart_proposal",
    );
    const properties = getPresentCartProposalItemProperties();

    expect(tool?.parameters.properties).toHaveProperty("proposalMode");
    expect(tool?.parameters.properties).toHaveProperty("manifestId");
    expect(Object.keys(properties).sort()).toEqual([
      "alternativeCandidateIds",
      "candidateId",
      "confidence",
      "manifestId",
      "quantity",
      "reason",
      "requestId",
      "requestedItem",
      "requirementId",
    ].sort());
    expect(properties).not.toHaveProperty("productUrl");
    expect(properties).not.toHaveProperty("itemId");
    expect(properties).not.toHaveProperty("title");
    expect(properties).not.toHaveProperty("unitPrice");
    expect(properties).not.toHaveProperty("estimatedLineTotal");
  });

  it("keeps runtime Walmart URL validation strict after model-facing schema simplification", () => {
    expect(validateWalmartUrl("https://www.walmart.com/ip/Great-Value-Bread/12345")).toBe(
      "https://www.walmart.com/ip/Great-Value-Bread/12345",
    );
    expect(validateWalmartUrl("javascript:alert(1)")).toBeNull();
    expect(validateWalmartUrl("https://example.com/ip/Great-Value-Bread/12345")).toBeNull();
    expect(validateWalmartUrl("not a url")).toBeNull();
  });

  it("continues to normalize and validate approval tokens without cart writes", async () => {
    const connector = new MockWalmartConnector();
    const before = await connector.getCart();
    const proposal = buildSampleAcceptanceProposal(mockCandidates);
    const plan = createApprovedCartPlan(proposal, secret);
    const validated = validateApprovedCartPlan(plan, secret);
    const after = await connector.getCart();

    expect(validated.planId).toBe(plan.planId);
    expect(before.items).toHaveLength(0);
    expect(after.items).toHaveLength(0);
    expect(connector.checkoutInvoked).toBe(false);
  });
});
