import { describe, expect, it } from "vitest";
import {
  SMARTCART_TOOL_SCHEMA_REVISION,
  smartCartToolDefinitions,
} from "../apps/server/src/openai/toolDefinitions.js";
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

describe("OpenAI tool definition compatibility", () => {
  it("declares the schema revision that live health checks use to detect stale servers", () => {
    expect(SMARTCART_TOOL_SCHEMA_REVISION).toBe("recipe-acceptance-readiness-v1");
  });

  it("exposes the deterministic recipe manifest tool", () => {
    const tool = smartCartToolDefinitions.find(
      (definition) => definition.name === "calculate_recipe_manifest",
    );

    expect(tool).toBeTruthy();
    expect(tool?.description).toContain("Performs no Walmart actions");
    expect(tool?.parameters.properties).toHaveProperty("audienceSegments");
    expect(tool?.parameters.properties).toHaveProperty("recipes");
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
