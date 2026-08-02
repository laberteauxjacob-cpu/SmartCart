import type { ProductCandidate, ToolCall } from "@smartcart/contracts";
import {
  BatchSearchWalmartProductsInputSchema,
  ModelCartProposalSchema,
} from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import { resolveEditableCartProposal, resolveModelCartProposal } from "../apps/server/src/agent/proposalResolver.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import type { ResponsesStepResult, ValidatedToolOutputForOpenAI } from "../apps/server/src/openai/openaiResponsesClient.js";
import {
  ConversationStore,
  expandRecipeManifestBatchSearchInput,
  recordRecipeManifestBatchSearch,
  recordRecipeManifestOutput,
  registerCandidate,
} from "../apps/server/src/sessions/conversationStore.js";
import {
  calculateRecipeManifest,
  RecipeManifestOutputSchema,
  validWeddingRecipeManifestInput,
} from "@smartcart/recipe-core";

const testConfig: SmartCartConfig = {
  openAiApiKey: "test-key",
  openAiModel: "gpt-test",
  port: 4317,
  allowedOrigin: "chrome-extension://test",
  approvalSecret: "recipe-manifest-test-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

class FakeRecipeManifestClient {
  public readonly outputs: ValidatedToolOutputForOpenAI[][] = [];

  public async runUserMessage(
    turnId: string,
    _message: string,
    _previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId)],
      cartProposal: null,
    };
  }

  public async runToolOutputs(
    _turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    this.outputs.push(outputs);
    return {
      responseId: "resp-after-manifest",
      outputItems: [],
      assistantText: "Recipe quantities are calculated.",
      toolCalls: [],
      cartProposal: null,
    };
  }
}

function manifestToolCall(turnId: string): ToolCall {
  return {
    callId: "call-recipe-manifest",
    toolName: "calculate_recipe_manifest",
    arguments: validWeddingRecipeManifestInput as unknown as Record<string, unknown>,
    turnId,
    openAIResponseId: "resp-manifest",
  };
}

function candidate(candidateId: string, title: string, sizeText: string): ProductCandidate {
  return {
    candidateId,
    itemId: candidateId.replace(/^cand-/, ""),
    title,
    brand: "Great Value",
    sizeText,
    currentPrice: 4,
    unitPriceText: null,
    rating: null,
    reviewCount: null,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: `https://www.walmart.com/ip/${candidateId}/123456`,
    addButtonVisible: true,
  };
}

function completeBatchOutput(requirementIds: string[]) {
  return {
    jobId: "recipe-job",
    batchId: "batch-1",
    status: "complete" as const,
    results: requirementIds.map((requirementId) => ({
      requestId: requirementId,
      query: requirementId,
      status: "complete" as const,
      candidates: [],
      diagnosticCode: null,
      cacheHit: false,
      retryCount: 0,
    })),
    completedCount: requirementIds.length,
    failedCount: 0,
    elapsedMs: 1,
    internalSearchCount: requirementIds.length,
    searchConcurrency: 3,
    candidateCount: 0,
    cacheHitCount: 0,
    retryCount: 0,
    existingCartItems: [],
    zeroWriteActions: true as const,
    checkoutInvoked: false as const,
  };
}

describe("recipe manifest tool and registry", () => {
  it("executes calculate_recipe_manifest internally with no Walmart operation", async () => {
    const fakeClient = new FakeRecipeManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => fakeClient,
    });

    const response = await agent.chat({
      message: "Plan a wedding buffet.",
      toolOutputs: [],
    });

    expect(response.status).toBe("completed");
    expect(fakeClient.outputs).toHaveLength(1);
    const output = RecipeManifestOutputSchema.parse(fakeClient.outputs[0]?.[0]?.output);
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
    expect(output.auditStatus).toBe("passed");
  });

  it("expands recipe-manifest batch search from authoritative requirements and rejects stale or blocked manifests", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    const firstBatch = manifest.internalSearchBatchPlan[0]!;

    const expanded = expandRecipeManifestBatchSearchInput(
      session,
      BatchSearchWalmartProductsInputSchema.parse({
        mode: "recipe_manifest",
        jobId: "recipe-job",
        manifestId: manifest.manifestId,
        requirementIds: firstBatch.requirementIds,
        requests: [
          {
            requestId: "model-supplied",
            query: "wrong quantity",
            quantityNeededText: "wrong",
            preferredPackageText: "wrong",
            maximumCandidates: 1,
            required: true,
            mealUses: [],
          },
        ],
        refresh: false,
      }),
    );

    expect(expanded.requests).toHaveLength(firstBatch.requirementIds.length);
    expect(expanded.requests[0]?.requestId).toBe(firstBatch.requirementIds[0]);
    expect(expanded.requests[0]?.quantityNeededText).toBe(
      manifest.ingredientRequirements.find(
        (requirement) => requirement.requirementId === firstBatch.requirementIds[0],
      )?.remainingQuantityDisplay,
    );
    expect(expanded.requests.every((request) => request.manifestId === manifest.manifestId)).toBe(
      true,
    );

    const direct = expandRecipeManifestBatchSearchInput(
      session,
      BatchSearchWalmartProductsInputSchema.parse({
        mode: "direct",
        jobId: "direct-job",
        requests: [
          {
            requestId: "bread",
            query: "white bread",
            quantityNeededText: "1 loaf",
            preferredPackageText: "20 oz",
            maximumCandidates: 5,
            required: true,
            mealUses: [],
          },
        ],
        refresh: false,
      }),
    );
    expect(direct.requests[0]?.query).toBe("white bread");

    expect(() =>
      expandRecipeManifestBatchSearchInput(
        store.create(),
        BatchSearchWalmartProductsInputSchema.parse({
          mode: "recipe_manifest",
          jobId: "recipe-job",
          manifestId: manifest.manifestId,
          requirementIds: firstBatch.requirementIds,
          requests: [],
          refresh: false,
        }),
      ),
    ).toThrow(/RECIPE_MANIFEST_NOT_FOUND/);

    const blockedSession = store.create();
    const blocked = {
      ...manifest,
      manifestId: "manifest-blocked",
      auditStatus: "blocked" as const,
    };
    recordRecipeManifestOutput(blockedSession, blocked, "turn-b");
    expect(() =>
      expandRecipeManifestBatchSearchInput(
        blockedSession,
        BatchSearchWalmartProductsInputSchema.parse({
          mode: "recipe_manifest",
          jobId: "recipe-job",
          manifestId: blocked.manifestId,
          requirementIds: firstBatch.requirementIds,
          requests: [],
          refresh: false,
        }),
      ),
    ).toThrow(/RECIPE_MANIFEST_BLOCKED/);
  });

  it("accumulates multiple manifest batches before master proposals become complete", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    const state = recordRecipeManifestOutput(session, manifest, "turn-a");

    expect(state.unresolvedRequirementIds).toHaveLength(47);
    for (const batch of manifest.internalSearchBatchPlan) {
      recordRecipeManifestBatchSearch(
        session,
        BatchSearchWalmartProductsInputSchema.parse({
          mode: "recipe_manifest",
          jobId: "recipe-job",
          manifestId: manifest.manifestId,
          requirementIds: batch.requirementIds,
          requests: [],
          refresh: false,
        }),
        completeBatchOutput(batch.requirementIds),
      );
    }
    expect(session.recipeManifest?.searchedRequirementIds).toHaveLength(47);
    expect(session.recipeManifest?.unresolvedRequirementIds).toEqual([]);
  });
});

describe("recipe-backed proposal quantities", () => {
  it("ignores model-supplied package quantity and blocks unsupported multi-quantity cart writes", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerCandidate(
      session,
      candidate("cand-butter16", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
      "unsalted butter",
    );

    const modelProposal = ModelCartProposalSchema.parse({
      summary: "Recipe-backed butter proposal.",
      budget: null,
      items: [
        {
          requestId: "req-butter-unsalted",
          requestedItem: "Unsalted butter",
          manifestId: manifest.manifestId,
          requirementId: "req-butter-unsalted",
          candidateId: "cand-butter16",
          quantity: 1,
          reason: "Matches unsalted butter.",
          confidence: "high",
          alternativeCandidateIds: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    });

    const proposal = resolveModelCartProposal(session, modelProposal);
    const item = proposal.items[0]!;

    expect(item.quantity).toBe(54);
    expect(item.calculatedPackageCount).toBe(54);
    expect(item.requiredQuantityDisplay).toBe("53.75 pound");
    expect(item.totalPurchasedQuantityDisplay).toBe("54 pound");
    expect(item.quantityAwareWriteRequired).toBe(true);
    expect(item.currentWriterSupported).toBe(false);
    expect(proposal.approvalEligible).toBe(false);
    expect(proposal.quantityAwareWriteRequired).toBe(true);
  });

  it("recalculates coverage when a recipe-backed selected candidate changes", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerCandidate(
      session,
      candidate("cand-butter16", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
      "unsalted butter",
    );
    registerCandidate(
      session,
      candidate("cand-butter4lb", "Great Value Unsalted Butter, 4 lb", "4 lb"),
      "unsalted butter",
    );

    const proposal = resolveModelCartProposal(
      session,
      ModelCartProposalSchema.parse({
        summary: "Recipe-backed butter proposal.",
        budget: null,
        items: [
          {
            requestId: "req-butter-unsalted",
            requestedItem: "Unsalted butter",
            manifestId: manifest.manifestId,
            requirementId: "req-butter-unsalted",
            candidateId: "cand-butter16",
            quantity: null,
            reason: "Matches unsalted butter.",
            confidence: "high",
            alternativeCandidateIds: ["cand-butter4lb"],
          },
        ],
        estimatedSavingsNotes: [],
        warnings: [],
      }),
    );
    const edited = resolveEditableCartProposal(session, {
      ...proposal,
      items: [
        {
          ...proposal.items[0]!,
          candidateId: "cand-butter4lb",
          quantity: 1,
        },
      ],
    });

    expect(edited.items[0]?.quantity).toBe(14);
    expect(edited.items[0]?.calculatedPackageCount).toBe(14);
    expect(edited.items[0]?.totalPurchasedQuantityDisplay).toBe("56 pound");
  });

  it("keeps direct quantity-one proposals on the existing path", () => {
    const store = new ConversationStore();
    const session = store.create();
    registerCandidate(session, candidate("cand-bread1", "Great Value White Sandwich Bread, 20 oz", "20 oz"), "bread");

    const proposal = resolveModelCartProposal(
      session,
      ModelCartProposalSchema.parse({
        summary: "Direct bread proposal.",
        budget: null,
        items: [
          {
            requestId: "bread",
            requestedItem: "white bread",
            candidateId: "cand-bread1",
            quantity: 1,
            reason: "Matches the requested bread.",
            confidence: "high",
            alternativeCandidateIds: [],
          },
        ],
        estimatedSavingsNotes: [],
        warnings: [],
      }),
    );

    expect(proposal.items[0]?.quantity).toBe(1);
    expect(proposal.items[0]?.manifestId).toBeUndefined();
    expect(proposal.quantityAwareWriteRequired).toBe(false);
    expect(proposal.approvalEligible).toBe(true);
  });
});
