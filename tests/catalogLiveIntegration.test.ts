import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  InMemoryCatalogRepository,
  defaultCandidateProviders,
  productionCandidateProviders,
  seedCatalogForRequirements,
  type CatalogResolution,
  type ProductFamily,
  type ResolveCatalogRequirementsInput,
  type ResolveCatalogRequirementsOutput,
  type RetailerOffer,
  type StoreOfferObservation,
} from "@smartcart/catalog-core";
import type {
  BatchSearchWalmartProductsInput,
  BatchSearchWalmartProductsOutput,
  CartExecutionReport,
  CartProposal,
  ModelRecipeManifestInput,
  ModelCartProposal,
  ProductCandidate,
  RevalidateWalmartCandidatesInput,
  RevalidateWalmartCandidatesOutput,
  ToolCall,
  ToolOutput,
} from "@smartcart/contracts";
import {
  BatchSearchWalmartProductsExecutionInputSchema,
  BatchSearchWalmartProductsInputSchema,
  ModelRecipeManifestInputSchema,
  parseBatchSearchExecutionInput,
  RevalidateWalmartCandidatesInputSchema,
  toCanonicalBatchSearchInput,
} from "@smartcart/contracts";
import {
  calculateRecipeManifest,
  RecipeManifestOutputSchema,
  type RecipeManifestOutput,
} from "@smartcart/recipe-core";
import { sessionReportContainsProhibitedData } from "@smartcart/platform-core";
import { storeVerificationStatusForRevalidation } from "../apps/extension/src/content/walmart/revalidationContext.js";
import { toolProgressText } from "../apps/extension/src/sidepanel/conversationLoop.js";
import { SmartCartAgent, type SmartCartResponsesClient } from "../apps/server/src/agent/smartCartAgent.js";
import { normalizeModelRecipeManifestInput } from "../apps/server/src/agent/recipeManifestNormalizer.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import {
  FileBackedCatalogRepository,
  canonicalRequirementsFromManifest,
  createCatalogResolutionService,
  type CatalogResolutionService,
  type RecipeCatalogResolutionResult,
} from "../apps/server/src/catalog/catalogResolutionService.js";
import {
  ConversationStore,
  expandRecipeManifestBatchSearchInput,
  expandRecipeManifestRevalidationInput,
  recordCatalogResolutionState,
  recordRecipeManifestBatchSearch,
  recordRecipeManifestOutput,
  recordRecipeManifestRevalidation,
  type ConversationSession,
} from "../apps/server/src/sessions/conversationStore.js";
import type { ResponsesStepResult, ValidatedToolOutputForOpenAI } from "../apps/server/src/openai/openaiResponsesClient.js";
import { createApprovedCartPlan } from "../apps/server/src/security/approval.js";

const now = "2026-08-05T00:00:00.000Z";
const testConfig: SmartCartConfig = {
  openAiApiKey: "test-key",
  openAiModel: "gpt-test",
  port: 4317,
  allowedOrigin: "chrome-extension://test",
  approvalSecret: "catalog-live-integration-test-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

describe("catalog live workflow integration", () => {
  it("requires exact known fulfillment before targeted revalidation can confirm context", () => {
    const base = {
      expectedStoreKey: "mesa",
      observedStoreKey: "mesa",
      selectedStoreConfirmed: true,
    };
    expect(
      storeVerificationStatusForRevalidation({
        ...base,
        expectedFulfillmentMode: "pickup",
        observedFulfillmentMode: "unknown",
      }),
    ).toBe("STORE_CONTEXT_UNCONFIRMED");
    expect(
      storeVerificationStatusForRevalidation({
        ...base,
        expectedFulfillmentMode: "pickup",
        observedFulfillmentMode: "delivery",
      }),
    ).toBe("FULFILLMENT_CHANGED");
    expect(
      storeVerificationStatusForRevalidation({
        ...base,
        expectedFulfillmentMode: "pickup",
        observedFulfillmentMode: "pickup",
      }),
    ).toBe("CONFIRMED_SAME_STORE");
    expect(
      storeVerificationStatusForRevalidation({
        ...base,
        expectedFulfillmentMode: null,
        observedFulfillmentMode: "pickup",
      }),
    ).toBe("STORE_CONTEXT_UNCONFIRMED");
    expect(
      storeVerificationStatusForRevalidation({
        ...base,
        expectedFulfillmentMode: "pickup",
        observedFulfillmentMode: "pickup",
        selectedStoreConfirmed: false,
      }),
    ).toBe("STORE_CONTEXT_UNCONFIRMED");
  });

  it("SmartCartAgent calls catalog resolution after recipe manifest creation and can propose from catalog candidates", async () => {
    const catalogService = new FreshManifestCatalogService();
    const client = new CatalogAwareRecipeClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: new ConversationStore(),
      responsesClientFactory: () => client,
      catalogResolutionService: catalogService,
    });

    const response = await agent.chat({
      message: "Use exactly this hummus plan for a small party, skip meal review, and build a Walmart proposal.",
      toolOutputs: [],
    });

    expect(catalogService.resolveRecipeManifestCalls).toBe(1);
    expect(client.catalogCandidateCount).toBeGreaterThan(0);
    expect(response.status).toBe("proposal_ready");
    expect(response.cartProposal?.proposalMode).toBe("recipe_manifest");
    expect(response.cartProposal?.items.length).toBe(client.catalogCandidateCount);
    expect(response.cartProposal?.items.every((item) => item.candidateId.startsWith("catalog-"))).toBe(true);
    expect(response.approvedPlan).toBeNull();
  });

  it("separates public batch input from internal execution progress metadata", () => {
    const canonical = makeBatchInput(makeManifest(1));
    const executionInput = {
      ...canonical,
      internalProgress: {
        overallTotalRequirements: 5,
        overallCompletedRequirements: 0,
        totalBatchCount: 1,
        currentBatchIndex: 1,
        currentBatchSize: 1,
        currentBatchCompleted: 0,
      },
    };

    expect(() => BatchSearchWalmartProductsInputSchema.parse(executionInput)).toThrow();
    const parsed = BatchSearchWalmartProductsExecutionInputSchema.parse(executionInput);
    expect(parsed.internalProgress?.overallTotalRequirements).toBe(5);
    const publicInput = toCanonicalBatchSearchInput(parsed);
    expect(publicInput).not.toHaveProperty("internalProgress");
    expect(publicInput.requests).toHaveLength(1);
  });

  it("accepts an expanded recipe batch terminal output, ingests catalog observations, and reruns catalog resolution before proposal", async () => {
    const store = new ConversationStore();
    const client = new TerminalBatchLifecycleClient();
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => client,
      catalogResolutionService: service,
    });

    const response = await agent.chat({
      message: "Use exactly this five-ingredient recipe plan, skip meal review, and make a proposal.",
      toolOutputs: [],
    });

    expect(response.status).toBe("requires_tools");
    expect(response.toolCalls).toHaveLength(1);
    const batchCall = response.toolCalls[0]!;
    expect(batchCall.toolName).toBe("batch_search_walmart_products");
    expect(() => BatchSearchWalmartProductsInputSchema.parse(batchCall.arguments)).toThrow();
    const executionInput = parseBatchSearchExecutionInput(batchCall.arguments);
    expect(executionInput.internalProgress).toMatchObject({
      overallTotalRequirements: 5,
      overallCompletedRequirements: 0,
      totalBatchCount: 1,
      currentBatchIndex: 1,
      currentBatchSize: 5,
      currentBatchCompleted: 0,
    });
    const batchInput = toCanonicalBatchSearchInput(executionInput);
    const terminalOutput = makeBatchOutputForRequests(batchInput);

    const proposalResponse = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [makeToolOutput(batchCall, terminalOutput)],
    });
    const session = store.get(response.conversationId)!;

    expect(proposalResponse.status).toBe("proposal_ready");
    expect(client.receivedAcceptedBatchOutput).toBe(true);
    expect(session.terminalOutputAcceptance).toMatchObject({
      ingestionAttempted: true,
      ingestionCompleted: true,
      ingestedObservationCount: 5,
      catalogResolutionReran: true,
      terminalOutputRetryable: false,
      terminalOutputDelivered: true,
    });
    expect(session.catalogLiveSearchBudget?.catalogResolutionRerunCount).toBeGreaterThanOrEqual(2);
    expect(session.catalogResolution?.summary.totalRequirements).toBe(5);
    expect(session.recipeManifest?.unresolvedRequirementIds).toEqual([]);
    expect(session.processedToolOutputs.has(batchCall.callId)).toBe(true);
    expect(proposalResponse.cartProposal?.items).toHaveLength(5);
    expect(proposalResponse.approvedPlan?.items).toHaveLength(5);
  });

  it("keeps a completed terminal batch output retryable when acceptance ingestion fails", async () => {
    const store = new ConversationStore();
    const client = new TerminalBatchLifecycleClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => client,
      catalogResolutionService: failingBatchIngestCatalogService(),
    });

    const response = await agent.chat({
      message: "Use exactly this five-ingredient recipe plan, skip meal review, and make a proposal.",
      toolOutputs: [],
    });
    const batchCall = response.toolCalls[0]!;
    const terminalOutput = makeBatchOutputForRequests(
      toCanonicalBatchSearchInput(parseBatchSearchExecutionInput(batchCall.arguments)),
    );

    const rejected = await agent.chat({
      conversationId: response.conversationId,
      toolOutputs: [makeToolOutput(batchCall, terminalOutput)],
    });
    const session = store.get(response.conversationId)!;

    expect(rejected.status).toBe("error");
    expect(rejected.diagnostics).toMatchObject({
      stage: "BATCH_TERMINAL_OUTPUT_ACCEPTANCE",
      ingestionAttempted: true,
      ingestionCompleted: false,
      terminalOutputRetryable: true,
      terminalOutputDelivered: false,
    });
    expect(client.receivedAcceptedBatchOutput).toBe(false);
    expect(session.terminalOutputAcceptance).toMatchObject({
      ingestionAttempted: true,
      ingestionCompleted: false,
      terminalOutputRetryable: true,
      terminalOutputDelivered: false,
    });
    expect(
      session.pendingToolCalls.find((toolCall) => toolCall.callId === batchCall.callId)?.status,
    ).toBe("pending");
    expect(session.processedToolOutputs.has(batchCall.callId)).toBe(false);
  });

  it("persists exact repeated recipe observations across a file-backed catalog restart", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "smartcart-catalog-restart-"));
    const catalogPath = join(tempDir, "catalog-v1.json");
    const exactManifest = makeNamedManifest([
      ["req-custom-boneless-skinless-chicken-breast", "Boneless skinless chicken breast"],
      ["req-custom-flour-tortillas", "Flour tortillas"],
      ["req-custom-chunky-salsa", "Chunky salsa"],
      ["req-custom-shredded-mexican-style-cheese", "Shredded Mexican-style cheese"],
      ["req-custom-bell-peppers", "Bell peppers"],
      ["req-custom-yellow-onion", "Yellow onion"],
    ]);
    const service1 = createCatalogResolutionService({
      repository: new FileBackedCatalogRepository(catalogPath),
    });
    const exactInput = makeBatchInputForRequirements(exactManifest);

    expect(await service1.ingestBatchSearchOutput(exactInput, makeBatchOutputForRequests(exactInput))).toBe(6);

    const service2 = createCatalogResolutionService({
      repository: new FileBackedCatalogRepository(catalogPath),
    });
    const rerun = await service2.resolveRecipeManifest({
      conversationId: "conversation-after-restart",
      manifest: exactManifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(),
    });

    expect(rerun.output.summary.catalogHits).toBeGreaterThanOrEqual(6);
    expect(rerun.browserWorkItems.filter((item) => item.workType === "live_search")).toHaveLength(0);
    expect(rerun.output.resolutions.every((resolution) => resolution.selectedOffer)).toBe(true);
    expect(
      rerun.output.resolutions.find(
        (resolution) => resolution.requirementId === "req-custom-boneless-skinless-chicken-breast",
      )?.selectedOffer?.retailerIdentity.itemId,
    ).toBeTruthy();
    expect(
      rerun.output.resolutions.find(
        (resolution) => resolution.requirementId === "req-custom-flour-tortillas",
      )?.selectedOffer?.package.displayText,
    ).toBeTruthy();

    const variedManifest = makeNamedManifest([
      ["req-custom-boneless-skinless-chicken-breast", "Boneless skinless chicken breast"],
      ["req-custom-flour-tortillas", "Flour tortillas"],
      ["req-custom-jarred-salsa", "Jarred salsa"],
      ["req-custom-shredded-cheddar-jack-cheese", "Shredded cheddar-jack cheese"],
    ]);
    const varied = await service2.resolveRecipeManifest({
      conversationId: "conversation-varied-manifest",
      manifest: variedManifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(),
    });

    expect(
      varied.output.resolutions.find(
        (resolution) => resolution.requirementId === "req-custom-boneless-skinless-chicken-breast",
      )?.source,
    ).toBe("household_history");
    expect(
      varied.output.resolutions.find(
        (resolution) => resolution.requirementId === "req-custom-flour-tortillas",
      )?.source,
    ).toBe("household_history");
    expect(
      varied.output.resolutions.find(
        (resolution) => resolution.requirementId === "req-custom-jarred-salsa",
      )?.source,
    ).not.toBe("store_catalog");
    expect(
      varied.output.resolutions.find(
        (resolution) => resolution.requirementId === "req-custom-shredded-cheddar-jack-cheese",
      )?.source,
    ).not.toBe("store_catalog");
  });

  it("rejects broad Walmart search requests for fresh catalog hits", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(3);
    recordRecipeManifestOutput(session, manifest, "turn-catalog-fresh");
    recordCatalogResolutionState(session, makeFreshResolutionResult(session.id, manifest));

    expect(() =>
      expandRecipeManifestBatchSearchInput(session, {
        mode: "recipe_manifest",
        jobId: "job-1",
        manifestId: manifest.manifestId,
        requirementIds: manifest.ingredientRequirements.map((requirement) => requirement.requirementId),
        requests: [],
        refresh: false,
      }),
    ).toThrow("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
  });

  it("creates targeted revalidation work for stale known candidates", async () => {
    const manifest = makeManifest(1);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, {
        warmPercent: 1,
        now,
        stalePriceRequirementIds: new Set(["req-00"]),
      }),
    );
    const service = createCatalogResolutionService({ repository });

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-stale",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.browserWorkItems).toEqual([
      expect.objectContaining({
        requirementId: "req-00",
        workType: "targeted_revalidation",
      }),
    ]);
  });

  it("expands targeted revalidation from conversation state using trusted catalog identity", async () => {
    const { session, manifest, result } = await makeStaleCatalogSession();
    const selectedOffer = result.output.resolutions[0]!.selectedOffer!;

    const expanded = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-stale-candidate",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });

    expect(expanded.requests).toHaveLength(1);
    expect(expanded.requests[0]).toMatchObject({
      requestId: "req-00",
      manifestId: manifest.manifestId,
      requirementId: "req-00",
      candidate: {
        candidateId: selectedOffer.offerId,
        itemId: selectedOffer.retailerIdentity.itemId,
        title: selectedOffer.title,
        brand: selectedOffer.brand,
        sizeText: selectedOffer.package.displayText,
        productUrl: selectedOffer.retailerIdentity.canonicalProductUrl,
      },
    });
    expect(session.catalogLiveSearchBudget?.targetedRevalidationAttemptedRequirementIds).toEqual([
      "req-00",
    ]);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
  });

  it("rejects targeted revalidation for non-stale catalog candidates", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(1);
    recordRecipeManifestOutput(session, manifest, "turn-fresh");
    recordCatalogResolutionState(session, makeFreshResolutionResult(session.id, manifest));

    expect(() =>
      expandRecipeManifestRevalidationInput(session, {
        jobId: "revalidate-fresh-candidate",
        manifestId: manifest.manifestId,
        requirementIds: ["req-00"],
      }),
    ).toThrow("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
  });

  it("removes browser work after successful targeted revalidation", async () => {
    const { session, manifest, service } = await makeStaleCatalogSession();
    session.latestConfirmedStore = walmartStore("mesa", "pickup");
    const expanded = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-success",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });
    const output = makeRevalidationOutput(expanded, "complete");

    recordRecipeManifestRevalidation(session, expanded, output);
    expect(await service.ingestRevalidationOutput(expanded, output)).toBe(1);
    const rerun = await resolveAndRecordCatalog(service, session, manifest);

    expect(rerun.browserWorkItems).toHaveLength(0);
    expect(rerun.output.resolutions[0]?.freshness).toMatchObject({
      identity: "fresh",
      price: "fresh",
      availability: "fresh",
    });
    expect(session.catalogLiveSearchBudget?.targetedRevalidationSucceededRequirementIds).toEqual([
      "req-00",
    ]);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
  });

  it("deterministically finalizes a six-item warm targeted-revalidation proposal without a model continuation", async () => {
    const store = new ConversationStore();
    const manifestInput = sixRequirementModelManifestInput();
    const warmManifest = RecipeManifestOutputSchema.parse(
      calculateRecipeManifest(normalizeModelRecipeManifestInput(manifestInput)),
    );
    const requirements = canonicalRequirementsFromManifest(warmManifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, {
        warmPercent: 1,
        now,
        stalePriceRequirementIds: new Set(requirements.map((requirement) => requirement.requirementId)),
      }),
    );
    const service = createCatalogResolutionService({ repository });
    const client = new TargetedRevalidationFinalizationClient(manifestInput);
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => client,
      catalogResolutionService: service,
    });

    const contextResponse = await agent.chat({
      message: "Use exactly this six-item warm catalog recipe plan, skip meal review, and make a proposal.",
      toolOutputs: [],
    });
    expect(contextResponse.status).toBe("requires_tools");
    expect(contextResponse.toolCalls[0]?.toolName).toBe("get_walmart_context");

    const revalidationResponse = await agent.chat({
      conversationId: contextResponse.conversationId,
      toolOutputs: [makeToolOutput(contextResponse.toolCalls[0]!, makeRetailerContext("mesa", "pickup"))],
    });
    expect(revalidationResponse.status).toBe("requires_tools");
    const revalidationCall = revalidationResponse.toolCalls[0]!;
    expect(revalidationCall.toolName).toBe("revalidate_walmart_candidates");
    const revalidationInput = RevalidateWalmartCandidatesInputSchema.parse(revalidationCall.arguments);
    expect(revalidationInput.requests).toHaveLength(6);
    expect(revalidationInput.requests.every((request) => request.expectedStoreKey === "mesa")).toBe(true);
    expect(revalidationInput.requests.every((request) => request.expectedFulfillmentMode === "pickup")).toBe(true);

    const proposalResponse = await agent.chat({
      conversationId: revalidationResponse.conversationId,
      toolOutputs: [makeToolOutput(revalidationCall, makeRevalidationOutput(revalidationInput, "complete"))],
    });
    const session = store.get(revalidationResponse.conversationId)!;

    expect(proposalResponse.status).toBe("proposal_ready");
    expect(proposalResponse.cartProposal?.proposalMode).toBe("recipe_manifest");
    expect(proposalResponse.cartProposal?.items).toHaveLength(6);
    expect(proposalResponse.cartProposal?.items.map((item) => item.requirementId)).toEqual(
      requirements.map((requirement) => requirement.requirementId),
    );
    expect(client.revalidationContinuationCalls).toBe(0);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationAttemptedRequirementIds).toHaveLength(6);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationSucceededRequirementIds).toHaveLength(6);
    expect(session.catalogResolution?.browserWorkItems).toEqual([]);
    expect(session.catalogResolution?.summary.catalogHits).toBe(6);
    expect(
      session.catalogResolution?.records.every(
        (record) =>
          record.freshness.identity === "fresh" &&
          record.freshness.price === "fresh" &&
          record.freshness.availability === "fresh" &&
          record.freshness.store === "fresh" &&
          record.freshness.package === "fresh" &&
          !record.liveVerificationRequired &&
          record.verificationRequirements.length === 0,
      ),
    ).toBe(true);
    expect(session.recipeManifest?.unresolvedRequirementIds).toEqual([]);
    expect(session.recipeProposalFinalization).toMatchObject({
      status: "proposal_response_returned",
      attemptCount: 1,
      revalidationOutputAccepted: true,
      revalidationIngestedCount: 6,
      storeContextConfirmedCount: 6,
      contextUnconfirmedCount: 0,
      manifestCandidatesLinkedCount: 6,
      deterministicFinalizationAttempted: true,
      deterministicFinalizationSucceeded: true,
      proposalCreated: true,
      proposalResponseReturned: true,
      proposalUiAcknowledged: false,
      proposalDelivered: false,
      modelLineageStatus: "detached_after_deterministic_finalization",
      continuationContextCreated: true,
    });
    expect(session.lastOpenAIResponseId).toBeNull();
    expect(session.modelLineageStatus).toBe("detached_after_deterministic_finalization");
    expect(session.authoritativeContinuationContext?.proposalSummary).toContain("Review");
    for (const item of proposalResponse.cartProposal?.items ?? []) {
      expect(
        session.recipeManifest?.candidateCoverageState[item.requirementId!]?.candidateIds,
      ).toContain(item.candidateId);
    }
    expect(proposalResponse.cartProposal?.items.every((item) => item.quantity === 1)).toBe(true);
    expect(proposalResponse.approvedPlan?.items).toHaveLength(6);

    const proposalHash = proposalResponse.diagnostics?.proposalHash;
    expect(typeof proposalHash).toBe("string");
    expect(
      agent.acknowledgeProposalDelivery({
        conversationId: proposalResponse.conversationId,
        manifestId: proposalResponse.cartProposal!.manifestId!,
        proposalHash: String(proposalHash),
      }),
    ).toMatchObject({ ok: true, proposalLifecycleStatus: "proposal_ui_acknowledged" });
    expect(
      agent.acknowledgeProposalDelivery({
        conversationId: proposalResponse.conversationId,
        manifestId: proposalResponse.cartProposal!.manifestId!,
        proposalHash: String(proposalHash),
      }),
    ).toMatchObject({ ok: true, proposalLifecycleStatus: "proposal_ui_acknowledged" });
    expect(() =>
      agent.acknowledgeProposalDelivery({
        conversationId: proposalResponse.conversationId,
        manifestId: proposalResponse.cartProposal!.manifestId!,
        proposalHash: "0".repeat(64),
      }),
    ).toThrow(/hash mismatch/i);
    expect(session.recipeProposalFinalization).toMatchObject({
      status: "proposal_ui_acknowledged",
      proposalUiAcknowledged: true,
      proposalDelivered: true,
    });
  });

  it("detaches model lineage after deterministic proposal and preserves context for follow-up", async () => {
    const manifestInput = sixRequirementModelManifestInput();
    const manifest = calculateRecipeManifest(normalizeModelRecipeManifestInput(manifestInput));
    const requirements = canonicalRequirementsFromManifest(manifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, {
        warmPercent: 1,
        now,
        stalePriceRequirementIds: new Set(requirements.map((requirement) => requirement.requirementId)),
      }),
    );
    const service = createCatalogResolutionService({ repository });
    const store = new ConversationStore();
    const client = new FollowUpAfterDeterministicFinalizationClient(manifestInput);
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => client,
      catalogResolutionService: service,
    });

    const contextResponse = await agent.chat({
      message: "Use exactly this six-item warm catalog recipe plan, skip meal review, and make a proposal.",
      toolOutputs: [],
    });
    const revalidationResponse = await agent.chat({
      conversationId: contextResponse.conversationId,
      toolOutputs: [makeToolOutput(contextResponse.toolCalls[0]!, makeRetailerContext("mesa", "pickup"))],
    });
    const revalidationCall = revalidationResponse.toolCalls[0]!;
    const revalidationInput = RevalidateWalmartCandidatesInputSchema.parse(revalidationCall.arguments);
    const proposalResponse = await agent.chat({
      conversationId: revalidationResponse.conversationId,
      toolOutputs: [makeToolOutput(revalidationCall, makeRevalidationOutput(revalidationInput, "complete"))],
    });
    const proposalHash = String(proposalResponse.diagnostics?.proposalHash);
    agent.acknowledgeProposalDelivery({
      conversationId: proposalResponse.conversationId,
      manifestId: proposalResponse.cartProposal!.manifestId!,
      proposalHash,
    });

    const session = store.get(proposalResponse.conversationId)!;
    expect(session.lastOpenAIResponseId).toBeNull();
    expect(session.modelLineageStatus).toBe("detached_after_deterministic_finalization");

    const followUp = await agent.chat({
      conversationId: proposalResponse.conversationId,
      message: "Replace the green beans with broccoli.",
      toolOutputs: [],
    });

    expect(followUp.status).toBe("completed");
    expect(client.userMessageCalls.at(-1)?.previousResponseId).toBeNull();
    expect(client.userMessageCalls.at(-1)?.message).toContain(
      "User follow-up: Replace the green beans with broccoli.",
    );
    expect(client.userMessageCalls.at(-1)?.message).toContain("Prior proposal:");
    expect(client.userMessageCalls.at(-1)?.message).not.toContain("resp-targeted-revalidation");
    expect(client.revalidationContinuationCalls).toBe(0);
    expect(store.get(proposalResponse.conversationId)?.modelLineageStatus).toBe("attached");
    expect(store.get(proposalResponse.conversationId)?.lastOpenAIResponseId).toBe("resp-follow-up");
  });

  it("revises green beans to broccoli while preserving unchanged proposal context and catalog evidence", async () => {
    const originalInput = sixRequirementModelManifestInput();
    const originalManifest = calculateRecipeManifest(
      normalizeModelRecipeManifestInput(originalInput),
    );
    const requirements = canonicalRequirementsFromManifest(originalManifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, {
        warmPercent: 1,
        now,
        stalePriceRequirementIds: new Set(requirements.map((requirement) => requirement.requirementId)),
      }),
    );
    const service = createCatalogResolutionService({ repository });
    const store = new ConversationStore();
    const client = new GreenBeansToBroccoliRevisionClient(
      originalInput,
      broccoliRevisionModelManifestInput(),
    );
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => client,
      catalogResolutionService: service,
    });

    const contextResponse = await agent.chat({
      message: "Use exactly this six-item warm catalog recipe plan, skip meal review, and make a proposal.",
      toolOutputs: [],
    });
    const revalidationResponse = await agent.chat({
      conversationId: contextResponse.conversationId,
      toolOutputs: [makeToolOutput(contextResponse.toolCalls[0]!, makeRetailerContext("mesa", "pickup"))],
    });
    const revalidationCall = revalidationResponse.toolCalls[0]!;
    const revalidationInput = RevalidateWalmartCandidatesInputSchema.parse(revalidationCall.arguments);
    const proposalResponse = await agent.chat({
      conversationId: revalidationResponse.conversationId,
      toolOutputs: [makeToolOutput(revalidationCall, makeRevalidationOutput(revalidationInput, "complete"))],
    });
    const proposalHash = String(proposalResponse.diagnostics?.proposalHash);
    agent.acknowledgeProposalDelivery({
      conversationId: proposalResponse.conversationId,
      manifestId: proposalResponse.cartProposal!.manifestId!,
      proposalHash,
    });

    const followUp = await agent.chat({
      conversationId: proposalResponse.conversationId,
      message: "Replace the green beans with broccoli.",
      toolOutputs: [],
    });
    const session = store.get(proposalResponse.conversationId)!;
    const batchInput = parseBatchSearchExecutionInput(followUp.toolCalls[0]!.arguments);

    expect(followUp.status).toBe("requires_tools");
    expect(client.userMessageCalls.at(-1)?.previousResponseId).toBeNull();
    expect(client.userMessageCalls.at(-1)?.message).toContain(
      "User follow-up: Replace the green beans with broccoli.",
    );
    expect(batchInput.requirementIds).toEqual(["req-custom-broccoli"]);
    expect(batchInput.requests.map((request) => request.ingredient)).toEqual(["Broccoli"]);
    expect(session.activeProposalHash).toBe(proposalHash);
    expect(session.activeProposalLifecycle).toBe("finalizing");
    expect(session.recipeManifest?.manifestGeneration).toBe(2);
    expect(session.recipeManifest?.unresolvedRequirementIds).toEqual(["req-custom-broccoli"]);
    expect(session.recipeManifest?.searchedRequirementIds).toEqual([
      "req-custom-bell-pepper",
      "req-custom-boneless-skinless-chicken-breast",
      "req-custom-large-eggs",
      "req-custom-lemon",
      "req-custom-yellow-onion",
    ]);
    expect(session.manifestReconciliation).toMatchObject({
      reusedRequirementIds: [
        "req-custom-bell-pepper",
        "req-custom-boneless-skinless-chicken-breast",
        "req-custom-large-eggs",
        "req-custom-lemon",
        "req-custom-yellow-onion",
      ],
      addedRequirementIds: ["req-custom-broccoli"],
      removedRequirementIds: ["req-custom-fresh-green-beans"],
      addedRequirementLabels: ["Broccoli"],
      removedRequirementLabels: ["Fresh green beans"],
    });
    expect(session.recipeProposalFinalization).toMatchObject({
      proposalRevisionStatus: "updating",
      priorProposalPreserved: true,
      manifestRevisionAttempted: true,
      manifestRevisionSucceeded: true,
      reusedRequirementCount: 5,
      addedRequirementLabels: ["Broccoli"],
      removedRequirementLabels: ["Fresh green beans"],
      catalogWorkRequirementLabels: ["Broccoli"],
    });
    const report = agent.createSessionReport({
      conversationId: session.id,
      extensionBuildIdentity: {
        commit: "4b15e29",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      backendBuildIdentity: {
        commit: "4b15e29",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      proposalStatus: "incomplete_review_required",
      executionStatus: null,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });
    expect(report.json).toMatchObject({
      activeProposalOrigin: "deterministic_catalog_backed",
      proposalRevisionStatus: "updating",
      priorProposalPreserved: true,
      manifestRevisionAttempted: true,
      manifestRevisionSucceeded: true,
      reusedRequirementCount: 5,
      addedRequirementLabels: ["Broccoli"],
      removedRequirementLabels: ["Fresh green beans"],
      followUpPreviousResponseIdUsed: false,
    });
    expect(report.readableSummary).toContain("proposal revision: updating");
    expect(report.readableSummary).toContain("manifest revision");
  });

  it("does not treat identity-only targeted revalidation as verified live", async () => {
    const { session, manifest, service, repository } = await makeStaleCatalogSession();
    session.latestConfirmedStore = walmartStore("mesa", "pickup");
    const before = (await repository.exportDiagnostics()).storeObservations.length;
    const expanded = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-context-unconfirmed",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });
    const output = makeRevalidationOutput(expanded, "identity_verified_context_unconfirmed");

    recordRecipeManifestRevalidation(session, expanded, output);
    expect(await service.ingestRevalidationOutput(expanded, output)).toBe(1);
    const rerun = await resolveAndRecordCatalog(service, session, manifest);
    const after = (await repository.exportDiagnostics()).storeObservations.length;

    expect(after).toBe(before);
    expect(rerun.output.resolutions[0]?.proposalState).not.toBe("verified_live");
    expect(rerun.browserWorkItems[0]).toMatchObject({
      requirementId: "req-00",
      workType: "targeted_revalidation",
    });
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationContextUnconfirmedRequirementIds).toEqual([
      "req-00",
    ]);

    const retryInput = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-context-unconfirmed-retry",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });
    expect(session.catalogLiveSearchBudget?.targetedRevalidationContextRetryRequirementIds).toEqual([
      "req-00",
    ]);
    const retryOutput = makeRevalidationOutput(
      retryInput,
      "identity_verified_context_unconfirmed",
    );
    recordRecipeManifestRevalidation(session, retryInput, retryOutput);
    expect(await service.ingestRevalidationOutput(retryInput, retryOutput)).toBe(1);
    const retryRerun = await resolveAndRecordCatalog(service, session, manifest);

    expect(retryRerun.browserWorkItems).toEqual([]);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationContextBlockedRequirementIds).toEqual([
      "req-00",
    ]);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
    expect(session.recipeManifest?.unresolvedRequirementIds).toEqual(["req-00"]);
  });

  it("does not write current-store observations for mismatched revalidation context", async () => {
    const { session, manifest, service, repository } = await makeStaleCatalogSession();
    session.latestConfirmedStore = walmartStore("mesa", "pickup");
    const before = (await repository.exportDiagnostics()).storeObservations.length;
    const expanded = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-store-mismatch",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });
    const output = makeRevalidationOutput(expanded, "identity_verified_context_unconfirmed");
    output.results[0] = {
      ...output.results[0]!,
      storeVerificationStatus: "CONFIRMED_DIFFERENT_STORE",
      observedStoreKey: "tempe",
      observedFulfillmentMode: "pickup",
      contextConfirmed: false,
      diagnosticCode: "TARGETED_REVALIDATION_STORE_MISMATCH",
    };

    recordRecipeManifestRevalidation(session, expanded, output);
    expect(await service.ingestRevalidationOutput(expanded, output)).toBe(1);
    const rerun = await resolveAndRecordCatalog(service, session, manifest);
    const after = (await repository.exportDiagnostics()).storeObservations.length;

    expect(after).toBe(before);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationSucceededRequirementIds).toEqual([]);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationFailedRequirementIds).toEqual([]);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationContextBlockedRequirementIds).toEqual([
      "req-00",
    ]);
    expect(rerun.browserWorkItems).toEqual([]);
  });

  it("allows one bounded broad-search fallback after unavailable targeted revalidation", async () => {
    const { session, manifest, service } = await makeStaleCatalogSession();
    session.latestConfirmedStore = walmartStore("mesa", "pickup");
    const expanded = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-unavailable",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });
    const output = makeRevalidationOutput(expanded, "unavailable");

    recordRecipeManifestRevalidation(session, expanded, output);
    expect(await service.ingestRevalidationOutput(expanded, output)).toBe(1);
    const rerun = await resolveAndRecordCatalog(service, session, manifest);

    expect(rerun.browserWorkItems).toEqual([
      expect.objectContaining({
        requirementId: "req-00",
        workType: "live_search",
        selectedCandidateId: null,
      }),
    ]);
    expect(session.catalogLiveSearchBudget?.targetedRevalidationFailedRequirementIds).toEqual([
      "req-00",
    ]);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
  });

  it("bounds cold live-search work for a 61-requirement manifest", async () => {
    const manifest = makeManifest(61);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-cold",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.browserWorkItems.filter((item) => item.workType === "live_search")).toHaveLength(13);
    expect(result.browserWorkItems).toHaveLength(13);
    expect(result.unresolvedRequirementIds).toHaveLength(48);
    expect(result.output.summary.liveSearches).toBe(0);
  });

  it("enforces a cumulative broad-search budget across catalog reruns for one manifest generation", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(61);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    recordRecipeManifestOutput(session, manifest, "turn-cold");

    const first = await resolveAndRecordCatalog(service, session, manifest);
    const firstLiveIds = first.browserWorkItems
      .filter((item) => item.workType === "live_search")
      .map((item) => item.requirementId);
    const expanded = expandRecipeManifestBatchSearchInput(session, {
      mode: "recipe_manifest",
      jobId: "job-cumulative-budget",
      manifestId: manifest.manifestId,
      requirementIds: firstLiveIds,
      requests: [],
      refresh: false,
    });
    const output = makeBatchOutputForRequests(expanded);

    expect(firstLiveIds).toHaveLength(13);
    expect(expanded.requests).toHaveLength(13);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toHaveLength(13);

    expect(await service.ingestBatchSearchOutput(expanded, output)).toBe(13);
    recordRecipeManifestBatchSearch(session, expanded, output);

    const reruns: RecipeCatalogResolutionResult[] = [];
    for (let index = 0; index < 4; index += 1) {
      reruns.push(await resolveAndRecordCatalog(service, session, manifest));
    }

    expect(reruns.map((rerun) => rerun.broadLiveSearchUsed)).toEqual([13, 13, 13, 13]);
    expect(
      reruns.every(
        (rerun) => rerun.browserWorkItems.filter((item) => item.workType === "live_search").length === 0,
      ),
    ).toBe(true);
    expect(reruns[0]!.unresolvedRequirementIds).toHaveLength(48);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toHaveLength(13);
    expect(session.catalogLiveSearchBudget?.catalogResolutionRerunCount).toBeGreaterThanOrEqual(5);
    expect(session.catalogLiveSearchBudget?.lastResolutionDidNotResetBudget).toBe(true);
  });

  it("does not reset exhausted broad-search budget on store changes", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(61);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    recordRecipeManifestOutput(session, manifest, "turn-store-budget");

    const first = await resolveAndRecordCatalog(service, session, manifest);
    const expanded = expandRecipeManifestBatchSearchInput(session, {
      mode: "recipe_manifest",
      jobId: "job-store-budget",
      manifestId: manifest.manifestId,
      requirementIds: first.browserWorkItems.map((item) => item.requirementId),
      requests: [],
      refresh: false,
    });
    const output = makeBatchOutputForRequests(expanded);
    await service.ingestBatchSearchOutput(expanded, output);
    recordRecipeManifestBatchSearch(session, expanded, output);

    const storeChanged = await resolveAndRecordCatalog(
      service,
      session,
      manifest,
      walmartStore("tempe", "pickup"),
    );

    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toHaveLength(13);
    expect(storeChanged.browserWorkItems.filter((item) => item.workType === "live_search")).toHaveLength(0);
    expect(storeChanged.browserWorkItems.filter((item) => item.workType === "targeted_revalidation")).toHaveLength(13);
  });

  it("reuses fresh catalog evidence for unchanged manifest revisions and searches only additions", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeNamedManifest([
      ["req-custom-boneless-skinless-chicken-breast", "Boneless skinless chicken breast"],
      ["req-custom-flour-tortillas", "Flour tortillas"],
      ["req-custom-fresh-green-beans", "Fresh green beans"],
      ["req-custom-large-eggs", "Large eggs"],
      ["req-custom-lemon", "Lemon"],
      ["req-custom-yellow-onion", "Yellow onion"],
    ]);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    recordRecipeManifestOutput(session, manifest, "turn-original");

    const first = await resolveAndRecordCatalog(service, session, manifest);
    const expanded = expandRecipeManifestBatchSearchInput(session, {
      mode: "recipe_manifest",
      jobId: "job-original-budget",
      manifestId: manifest.manifestId,
      requirementIds: first.browserWorkItems.map((item) => item.requirementId),
      requests: [],
      refresh: false,
    });
    const output = makeBatchOutputForRequests(expanded);
    await service.ingestBatchSearchOutput(expanded, output);
    recordRecipeManifestBatchSearch(session, expanded, output);
    await resolveAndRecordCatalog(service, session, manifest);
    const originalObservedAt = new Map(
      [...(session.recipeCandidateObservations?.values() ?? [])].map((observation) => [
        observation.requirementId,
        observation.observedAt,
      ]),
    );

    const nextManifest = RecipeManifestOutputSchema.parse({
      ...makeNamedManifest([
        ["req-custom-boneless-skinless-chicken-breast", "Boneless skinless chicken breast"],
        ["req-custom-flour-tortillas", "Flour tortillas"],
        ["req-custom-broccoli", "Broccoli"],
        ["req-custom-large-eggs", "Large eggs"],
        ["req-custom-lemon", "Lemon"],
        ["req-custom-yellow-onion", "Yellow onion"],
      ]),
      manifestId: "manifest-green-beans-to-broccoli",
      sourceHash: "2".repeat(64),
      normalizedInputHash: "3".repeat(64),
    });
    recordRecipeManifestOutput(session, nextManifest, "turn-next");
    const next = await resolveAndRecordCatalog(service, session, nextManifest);

    expect(session.recipeManifest?.manifestGeneration).toBe(2);
    expect(session.manifestReconciliation).toMatchObject({
      priorManifestId: manifest.manifestId,
      revisedManifestId: nextManifest.manifestId,
      addedRequirementIds: ["req-custom-broccoli"],
      removedRequirementIds: ["req-custom-fresh-green-beans"],
      addedRequirementLabels: ["Broccoli"],
      removedRequirementLabels: ["Fresh green beans"],
    });
    expect(session.manifestReconciliation?.reusedRequirementIds).toEqual([
      "req-custom-boneless-skinless-chicken-breast",
      "req-custom-flour-tortillas",
      "req-custom-large-eggs",
      "req-custom-lemon",
      "req-custom-yellow-onion",
    ]);
    expect(next.browserWorkItems.filter((item) => item.workType === "live_search")).toEqual([
      expect.objectContaining({ requirementId: "req-custom-broccoli" }),
    ]);
    expect(session.recipeManifest?.searchedRequirementIds).toEqual([
      "req-custom-boneless-skinless-chicken-breast",
      "req-custom-flour-tortillas",
      "req-custom-large-eggs",
      "req-custom-lemon",
      "req-custom-yellow-onion",
    ]);
    const revisedObservations = [...(session.recipeCandidateObservations?.values() ?? [])].filter(
      (observation) =>
        observation.manifestId === nextManifest.manifestId &&
        observation.manifestGeneration === 2,
    );
    expect(revisedObservations.map((observation) => observation.requirementId).sort()).toEqual([
      "req-custom-boneless-skinless-chicken-breast",
      "req-custom-flour-tortillas",
      "req-custom-large-eggs",
      "req-custom-lemon",
      "req-custom-yellow-onion",
    ]);
    expect(
      revisedObservations.every(
        (observation) => observation.observedAt === originalObservedAt.get(observation.requirementId),
      ),
    ).toBe(true);
    expect(session.catalogLiveSearchBudget?.manifestId).toBe(nextManifest.manifestId);
    expect(session.catalogLiveSearchBudget?.broadLiveSearchAttemptedRequirementIds).toEqual([]);
  });

  it("uses 30-minute price and availability freshness while retaining 30-day identity evidence", async () => {
    const manifest = makeManifest(1);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const staleObservationAt = new Date(Date.parse(now) - 31 * 60 * 1000).toISOString();
    const seed = seedCatalogForRequirements(requirements, { warmPercent: 1, now });
    seed.storeObservations = seed.storeObservations.map((observation) => ({
      ...observation,
      observedAt: staleObservationAt,
    }));
    const staleService = createCatalogResolutionService({
      repository: new InMemoryCatalogRepository(seed),
    });
    const stale = await staleService.resolveRecipeManifest({
      conversationId: "conversation-thirty-minute-stale",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(stale.output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(stale.output.resolutions[0]?.freshness.price).toBe("stale");
    expect(stale.output.resolutions[0]?.freshness.availability).toBe("stale");
    expect(stale.browserWorkItems).toEqual([
      expect.objectContaining({
        requirementId: "req-00",
        workType: "targeted_revalidation",
      }),
    ]);

    const freshObservationAt = new Date(Date.parse(now) - 29 * 60 * 1000).toISOString();
    const freshSeed = seedCatalogForRequirements(requirements, { warmPercent: 1, now });
    freshSeed.storeObservations = freshSeed.storeObservations.map((observation) => ({
      ...observation,
      observedAt: freshObservationAt,
    }));
    const freshService = createCatalogResolutionService({
      repository: new InMemoryCatalogRepository(freshSeed),
    });
    const fresh = await freshService.resolveRecipeManifest({
      conversationId: "conversation-thirty-minute-fresh",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(fresh.output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(fresh.output.resolutions[0]?.freshness.price).toBe("fresh");
    expect(fresh.output.resolutions[0]?.freshness.availability).toBe("fresh");
    expect(fresh.browserWorkItems).toHaveLength(0);
  });

  it("persists verified live-search observations and reuses them after repository reconstruction", async () => {
    const dir = await mkdtemp(join(tmpdir(), "smartcart-catalog-"));
    const catalogPath = join(dir, "catalog-v1.json");
    const manifest = makeManifest(1);
    const input = makeBatchInput(manifest);
    const output = makeBatchOutput(input);
    const first = createCatalogResolutionService({
      repository: new FileBackedCatalogRepository(catalogPath),
    });

    expect(await first.ingestBatchSearchOutput(input, output)).toBe(1);

    const second = createCatalogResolutionService({
      repository: new FileBackedCatalogRepository(catalogPath),
    });
    const result = await second.resolveRecipeManifest({
      conversationId: "conversation-second-run",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.catalogHits).toBe(1);
    expect(result.browserWorkItems).toHaveLength(0);
    expect(result.unresolvedRequirementIds).toHaveLength(0);
  });

  it("ingests already-satisfied existing-cart lines when exact package evidence is present", async () => {
    const manifest = makeManifest(1);
    const input = makeBatchInput(manifest);
    const output = makeAlreadySatisfiedBatchOutput(input);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });

    expect(await service.ingestBatchSearchOutput(input, output)).toBe(1);

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-existing-cart",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.householdHistoryHits).toBe(1);
    expect(result.browserWorkItems).toHaveLength(0);
  });

  it("ingests server-approved recipe proposal selections as household history", async () => {
    const manifest = makeManifest(1);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    const proposal = makeApprovedSelectionProposal(manifest);

    expect(
      await service.ingestApprovedProposalSelections(proposal, manifest, walmartStore("mesa", "pickup")),
    ).toBe(1);

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-approved-selection",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.householdHistoryHits).toBe(1);
    expect(result.output.resolutions[0]?.selectedOffer?.offerId).toBe("selected-alt-req-00");
  });

  it("ingests successful post-add cart verification through the signed execution-report boundary", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(1);
    recordRecipeManifestOutput(session, manifest, "turn-cart-report");
    const repository = new InMemoryCatalogRepository();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new CatalogAwareRecipeClient(),
      catalogResolutionService: createCatalogResolutionService({ repository }),
    });
    const proposal = makeApprovedSelectionProposal(manifest);
    const approvedPlan = createApprovedCartPlan(proposal, testConfig.approvalSecret, walmartStore("mesa", "pickup"));
    const report = makeSuccessfulCartExecutionReport(approvedPlan);

    const result = await agent.ingestCartExecutionReport({
      conversationId: session.id,
      approvedPlan,
      report,
    });

    expect(result.ingestedCount).toBe(1);
    const diagnostics = await repository.exportDiagnostics();
    expect(diagnostics.retailerOffers.map((offer) => offer.offerId)).toContain("selected-alt-req-00");
    expect(diagnostics.storeObservations).toHaveLength(1);
  });

  it("invalidates store and fulfillment observations without losing product identity", async () => {
    const manifest = makeManifest(1);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const repository = new InMemoryCatalogRepository(
      seedCatalogForRequirements(requirements, { warmPercent: 1, now }),
    );
    const service = createCatalogResolutionService({ repository });

    const storeChanged = await service.resolveRecipeManifest({
      conversationId: "conversation-store-change",
      manifest,
      store: walmartStore("tempe", "pickup"),
      now: new Date(now),
    });
    const fulfillmentChanged = await service.resolveRecipeManifest({
      conversationId: "conversation-fulfillment-change",
      manifest,
      store: walmartStore("mesa", "delivery"),
      now: new Date(now),
    });

    expect(storeChanged.output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(storeChanged.output.resolutions[0]?.freshness.store).toBe("missing");
    expect(storeChanged.browserWorkItems[0]?.workType).toBe("targeted_revalidation");
    expect(fulfillmentChanged.output.resolutions[0]?.freshness.identity).toBe("fresh");
    expect(fulfillmentChanged.output.resolutions[0]?.freshness.availability).toBe("missing");
    expect(fulfillmentChanged.browserWorkItems[0]?.workType).toBe("targeted_revalidation");
  });

  it("keeps synthetic live providers out of production provider paths", () => {
    expect(productionCandidateProviders().map((provider) => provider.name)).not.toContain(
      "SyntheticLiveWalmartSearchProvider",
    );
    expect(defaultCandidateProviders().map((provider) => provider.name)).toContain(
      "SyntheticLiveWalmartSearchProvider",
    );
  });

  it("keeps warm 61-requirement integration work within the documented live-search budget", async () => {
    const manifest = makeManifest(61);
    const requirements = canonicalRequirementsFromManifest(manifest);
    const service = createCatalogResolutionService({
      repository: new InMemoryCatalogRepository(
        seedCatalogForRequirements(requirements, { warmPercent: 0.9, now }),
      ),
    });

    const result = await service.resolveRecipeManifest({
      conversationId: "conversation-warm",
      manifest,
      store: walmartStore("mesa", "pickup"),
      now: new Date(now),
    });

    expect(result.output.summary.catalogHits).toBe(54);
    expect(result.browserWorkItems.filter((item) => item.workType === "live_search")).toHaveLength(7);
    expect(result.browserWorkItems.filter((item) => item.workType === "live_search").length).toBeLessThanOrEqual(7);
  });

  it("session report includes the 61-item diagnostic fixture without prohibited fields", () => {
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: new ConversationStore(),
      responsesClientFactory: () => new CatalogAwareRecipeClient(),
      catalogResolutionService: new FreshManifestCatalogService(),
    });

    const report = agent.createSessionReport({
      conversationId: null,
      extensionBuildIdentity: {
        commit: "1814eee",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      backendBuildIdentity: {
        commit: "1814eee",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      batchJob: makeOwnerDiagnosticBatchSnapshot(),
      proposalStatus: "incomplete_review_required",
      executionStatus: null,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.readableSummary).toContain("22/61");
    expect(report.readableSummary).toContain("31 browser broad-search attempts");
    expect(report.json.browserTelemetry?.totalAttempts).toBe(31);
    expect(report.json.browserBroadSearchAttempts).toBe(31);
    expect(report.json.browserTelemetry?.poisonedAttempts).toBe(9);
    expect(report.json.browserTelemetry?.retryCount).toBe(6);
    expect(report.json.browserTelemetry?.failedRequirements.map((entry) => entry.label)).toEqual([
      "Fresh basil",
      "Vegetarian gravy",
      "Mini dessert cups",
    ]);
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
    expect(sessionReportContainsProhibitedData(report)).toBe(false);
    expect(JSON.stringify(report)).not.toMatch(/cookie|token|secret|address|payment|raw html|<html/i);
  });

  it("session report separates browser searches, estimated catalog state, and outstanding manifest requirements", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = makeManifest(6);
    const service = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
    recordRecipeManifestOutput(session, manifest, "turn-report-consistency");
    await resolveAndRecordCatalog(service, session, manifest);
    const expanded = expandRecipeManifestBatchSearchInput(session, {
      mode: "recipe_manifest",
      jobId: "job-report-consistency",
      manifestId: manifest.manifestId,
      requirementIds: manifest.ingredientRequirements.map((requirement) => requirement.requirementId),
      requests: [],
      refresh: false,
    });
    const batchOutput = makeBatchOutputForRequests(toCanonicalBatchSearchInput(expanded));
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new CatalogAwareRecipeClient(),
      catalogResolutionService: service,
    });

    const report = agent.createSessionReport({
      conversationId: session.id,
      extensionBuildIdentity: {
        commit: "875ea2f",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      backendBuildIdentity: {
        commit: "875ea2f",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      batchJob: makeBatchSnapshotForReport(expanded, batchOutput),
      proposalStatus: "incomplete_review_required",
      executionStatus: null,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.json.browserBroadSearchAttempts).toBe(6);
    expect(report.json.liveSearches).toBe(0);
    expect(report.json.catalogBackedRequirements).toBe(0);
    expect(report.json.estimatedRequirements).toBe(6);
    expect(report.json.manifestOutstandingRequirements).toBe(6);
    expect(report.json.catalogUnresolvedRequirements).toBe(0);
    expect(report.json.catalogResolutionRerunCount).toBe(1);
    expect(report.json.terminalOutputDelivered).toBe(false);
    expect(report.readableSummary).toContain("6 browser broad-search attempts");
    expect(report.readableSummary).toContain("0 catalog-backed");
    expect(report.readableSummary).not.toContain("0 live searches");
  });

  it("session report includes cumulative broad-search budget and targeted revalidation evidence", async () => {
    const store = new ConversationStore();
    const session = store.create();
    const { manifest, service } = await makeStaleCatalogSession(store, session);
    const expandedRevalidation = expandRecipeManifestRevalidationInput(session, {
      jobId: "revalidate-for-report",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
    });
    const revalidationOutput = makeRevalidationOutput(expandedRevalidation, "unavailable");
    recordRecipeManifestRevalidation(session, expandedRevalidation, revalidationOutput);
    await service.ingestRevalidationOutput(expandedRevalidation, revalidationOutput);
    await resolveAndRecordCatalog(service, session, manifest);
    expandRecipeManifestBatchSearchInput(session, {
      mode: "recipe_manifest",
      jobId: "job-report-live-search",
      manifestId: manifest.manifestId,
      requirementIds: ["req-00"],
      requests: [],
      refresh: false,
    });
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new CatalogAwareRecipeClient(),
      catalogResolutionService: service,
    });

    const report = agent.createSessionReport({
      conversationId: session.id,
      extensionBuildIdentity: {
        commit: "3dc1c91",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      backendBuildIdentity: {
        commit: "3dc1c91",
        buildTime: now,
        extensionVersion: "0.1.1",
        buildMode: "production",
      },
      proposalStatus: "incomplete_review_required",
      executionStatus: null,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.json.catalogBudget).toMatchObject({
      manifestGeneration: 1,
      totalBroadSearchBudget: 10,
      cumulativeBroadSearchAttempted: 1,
      remainingBroadSearchBudget: 9,
      attemptedBroadSearchRequirementLabels: ["Ingredient 0"],
      targetedRevalidationRequirementLabels: ["Ingredient 0"],
      revalidationSuccessLabels: [],
      revalidationFailureLabels: ["Ingredient 0"],
      repeatedResolutionDidNotResetBudget: true,
    });
    expect(report.readableSummary).toContain("broad-search budget 1/10");
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
    expect(sessionReportContainsProhibitedData(report)).toBe(false);
  });

  it("uses distinct customer-safe progress labels for store context, revalidation, and finalization", () => {
    expect(
      toolProgressText({
        callId: "call-context",
        toolName: "get_walmart_context",
        arguments: {},
        turnId: "00000000-0000-4000-8000-000000000001",
        openAIResponseId: "resp-context",
      }),
    ).toBe("Checking your Walmart store...");
    expect(
      toolProgressText({
        callId: "call-revalidate",
        toolName: "revalidate_walmart_candidates",
        arguments: { requirementIds: ["req-a", "req-b", "req-c", "req-d", "req-e", "req-f"] },
        turnId: "00000000-0000-4000-8000-000000000002",
        openAIResponseId: "resp-revalidate",
      }),
    ).toBe("Refreshing 6 known Walmart products...");
  });
});

class CatalogAwareRecipeClient implements SmartCartResponsesClient {
  public catalogCandidateCount = 0;

  async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-manifest",
          toolName: "calculate_recipe_manifest",
          arguments: hummusModelManifestInput(),
          turnId,
          openAIResponseId: "resp-manifest",
        },
      ],
      cartProposal: null,
    };
  }

  async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    const manifest = RecipeManifestOutputSchema.parse(outputs[0]!.output);
    const candidates = manifest.catalogResolution?.catalogCandidates ?? [];
    this.catalogCandidateCount = candidates.length;
    const cartProposal: ModelCartProposal = {
      proposalMode: "recipe_manifest",
      manifestId: manifest.manifestId,
      summary: "Catalog-first recipe proposal.",
      budget: null,
      items: candidates.map((candidate) => ({
        requestId: candidate.requirementId.slice(0, 80),
        requestedItem:
          manifest.ingredientRequirements.find((requirement) => requirement.requirementId === candidate.requirementId)
            ?.displayName ?? candidate.requirementId,
        manifestId: manifest.manifestId,
        requirementId: candidate.requirementId,
        candidateId: candidate.candidateId,
        quantity: null,
        reason: "Catalog match.",
        confidence: "high",
        alternativeCandidateIds: [],
      })),
      estimatedSavingsNotes: [],
      warnings: [],
    };
    return {
      responseId: "resp-proposal",
      outputItems: [],
      assistantText: "I found catalog-backed products for review.",
      toolCalls: [],
      cartProposal,
    };
  }
}

class TerminalBatchLifecycleClient implements SmartCartResponsesClient {
  public receivedAcceptedBatchOutput = false;
  private manifestId: string | null = null;

  async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-terminal-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-terminal-manifest",
          toolName: "calculate_recipe_manifest",
          arguments: fiveRequirementModelManifestInput(),
          turnId,
          openAIResponseId: "resp-terminal-manifest",
        },
      ],
      cartProposal: null,
    };
  }

  async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    const output = outputs[0]?.output;
    if (isRecipeManifestOutput(output)) {
      this.manifestId = output.manifestId;
      return {
        responseId: "resp-terminal-batch",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-terminal-batch",
            toolName: "batch_search_walmart_products",
            arguments: {
              mode: "recipe_manifest",
              jobId: "job-terminal-acceptance",
              manifestId: output.manifestId,
              requirementIds: output.catalogResolution?.liveSearchRequirementIds ?? [],
              requests: [],
              refresh: false,
            },
            turnId,
            openAIResponseId: "resp-terminal-batch",
          },
        ],
        cartProposal: null,
      };
    }

    const batchOutput = output as BatchSearchWalmartProductsOutput;
    this.receivedAcceptedBatchOutput = true;
    const manifestId = this.manifestId ?? "";
    const cartProposal: ModelCartProposal = {
      proposalMode: "recipe_manifest",
      manifestId,
      summary: "Review these catalog-ingested products.",
      budget: null,
      items: batchOutput.results.map((result) => {
        const candidate = result.candidates[0]!;
        return {
          requestId: result.requestId,
          requestedItem: result.query,
          manifestId,
          requirementId: result.requestId,
          candidateId: candidate.candidateId,
          quantity: null,
          reason: "Accepted terminal batch candidate.",
          confidence: "high",
          alternativeCandidateIds: [],
        };
      }),
      estimatedSavingsNotes: [],
      warnings: [],
    };
    return {
      responseId: "resp-terminal-proposal",
      outputItems: [],
      assistantText: "I found five products for review.",
      toolCalls: [],
      cartProposal,
    };
  }
}

class TargetedRevalidationFinalizationClient implements SmartCartResponsesClient {
  public revalidationContinuationCalls = 0;
  private manifestAccepted = false;
  private latestManifestOutput: RecipeManifestOutput | null = null;

  public constructor(private readonly manifestInput: ModelRecipeManifestInput) {}

  async runUserMessage(
    turnId: string,
    _message = "",
    _previousResponseId: string | null = null,
  ): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-targeted-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-targeted-manifest",
          toolName: "calculate_recipe_manifest",
          arguments: this.manifestInput,
          turnId,
          openAIResponseId: "resp-targeted-manifest",
        },
      ],
      cartProposal: null,
    };
  }

  async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    const output = outputs[0]?.output;
    if (isRecipeManifestOutput(output) && !this.manifestAccepted) {
      this.manifestAccepted = true;
      this.latestManifestOutput = output;
      return {
        responseId: "resp-targeted-context",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-targeted-context",
            toolName: "get_walmart_context",
            arguments: {},
            turnId,
            openAIResponseId: "resp-targeted-context",
          },
        ],
        cartProposal: null,
      };
    }
    if (isRetailerContextOutput(output)) {
      return {
        responseId: "resp-targeted-revalidation",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-targeted-revalidation",
            toolName: "revalidate_walmart_candidates",
            arguments: {
              jobId: "job-targeted-revalidation",
              manifestId: this.latestManifestOutput?.manifestId,
              requirementIds:
                this.latestManifestOutput?.catalogResolution?.targetedRevalidationRequirementIds ?? [],
            },
            turnId,
            openAIResponseId: "resp-targeted-revalidation",
          },
        ],
        cartProposal: null,
      };
    }
    this.revalidationContinuationCalls += 1;
    throw new Error("model continuation should not be required after targeted revalidation");
  }
}

class FollowUpAfterDeterministicFinalizationClient extends TargetedRevalidationFinalizationClient {
  public userMessageCalls: Array<{ message: string; previousResponseId: string | null }> = [];
  private firstUserMessage = true;

  async runUserMessage(
    turnId: string,
    message = "",
    previousResponseId: string | null = null,
  ): Promise<ResponsesStepResult> {
    this.userMessageCalls.push({ message, previousResponseId });
    if (this.firstUserMessage) {
      this.firstUserMessage = false;
      return super.runUserMessage(turnId, message, previousResponseId);
    }
    return {
      responseId: "resp-follow-up",
      outputItems: [],
      assistantText: "I can update the prior plan with broccoli while preserving the rest.",
      toolCalls: [],
      cartProposal: null,
    };
  }
}

class GreenBeansToBroccoliRevisionClient implements SmartCartResponsesClient {
  public userMessageCalls: Array<{ message: string; previousResponseId: string | null }> = [];
  private initialManifestDelivered = false;
  private revisionStarted = false;
  private latestInitialManifestOutput: RecipeManifestOutput | null = null;

  public constructor(
    private readonly initialManifestInput: ModelRecipeManifestInput,
    private readonly revisedManifestInput: ModelRecipeManifestInput,
  ) {}

  async runUserMessage(
    turnId: string,
    message = "",
    previousResponseId: string | null = null,
  ): Promise<ResponsesStepResult> {
    this.userMessageCalls.push({ message, previousResponseId });
    if (!this.initialManifestDelivered) {
      return {
        responseId: "resp-revision-initial-manifest",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-revision-initial-manifest",
            toolName: "calculate_recipe_manifest",
            arguments: this.initialManifestInput,
            turnId,
            openAIResponseId: "resp-revision-initial-manifest",
          },
        ],
        cartProposal: null,
      };
    }
    this.revisionStarted = true;
    return {
      responseId: "resp-revision-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-revision-manifest",
          toolName: "calculate_recipe_manifest",
          arguments: this.revisedManifestInput,
          turnId,
          openAIResponseId: "resp-revision-manifest",
        },
      ],
      cartProposal: null,
    };
  }

  async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    const output = outputs[0]?.output;
    if (isRecipeManifestOutput(output) && !this.initialManifestDelivered) {
      this.initialManifestDelivered = true;
      this.latestInitialManifestOutput = output;
      return {
        responseId: "resp-revision-context",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-revision-context",
            toolName: "get_walmart_context",
            arguments: {},
            turnId,
            openAIResponseId: "resp-revision-context",
          },
        ],
        cartProposal: null,
      };
    }
    if (isRetailerContextOutput(output)) {
      return {
        responseId: "resp-revision-initial-revalidation",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-revision-initial-revalidation",
            toolName: "revalidate_walmart_candidates",
            arguments: {
              jobId: "job-revision-initial-revalidation",
              manifestId: this.latestInitialManifestOutput?.manifestId,
              requirementIds:
                this.latestInitialManifestOutput?.catalogResolution?.targetedRevalidationRequirementIds ?? [],
            },
            turnId,
            openAIResponseId: "resp-revision-initial-revalidation",
          },
        ],
        cartProposal: null,
      };
    }
    if (isRecipeManifestOutput(output) && this.revisionStarted) {
      return {
        responseId: "resp-revision-broccoli-batch",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          {
            callId: "call-revision-broccoli-batch",
            toolName: "batch_search_walmart_products",
            arguments: {
              mode: "recipe_manifest",
              jobId: "job-revision-broccoli",
              manifestId: output.manifestId,
              requirementIds: output.catalogResolution?.liveSearchRequirementIds ?? [],
              requests: [],
              refresh: false,
            },
            turnId,
            openAIResponseId: "resp-revision-broccoli-batch",
          },
        ],
        cartProposal: null,
      };
    }
    throw new Error("Unexpected revision client continuation.");
  }
}

class FreshManifestCatalogService implements CatalogResolutionService {
  readonly repository = new InMemoryCatalogRepository();
  readonly productionProviders = productionCandidateProviders();
  public resolveRecipeManifestCalls = 0;

  resolveCatalogRequirements(
    input: ResolveCatalogRequirementsInput,
  ): Promise<ResolveCatalogRequirementsOutput> {
    const manifest = makeManifest(input.requirements.length || 1);
    return Promise.resolve(makeFreshResolutionResult(input.conversationId, manifest).output);
  }

  async resolveRecipeManifest(input: {
    conversationId: string;
    manifest: RecipeManifestOutput;
  }): Promise<RecipeCatalogResolutionResult> {
    this.resolveRecipeManifestCalls += 1;
    return makeFreshResolutionResult(input.conversationId, input.manifest);
  }

  async ingestBatchSearchOutput(): Promise<number> {
    return 0;
  }

  async ingestRevalidationOutput(): Promise<number> {
    return 0;
  }

  async ingestApprovedProposalSelections(): Promise<number> {
    return 0;
  }

  async ingestCartExecutionReport(): Promise<number> {
    return 0;
  }

  exportSanitizedCatalog() {
    return this.repository.exportDiagnostics();
  }

  async clearCatalog(): Promise<void> {
    await this.repository.importDiagnostics({
      schemaVersion: "catalog-core.v1",
      productFamilies: [],
      retailerOffers: [],
      storeObservations: [],
      exportedAt: new Date(0).toISOString(),
    });
  }
}

function failingBatchIngestCatalogService(): CatalogResolutionService {
  const delegate = createCatalogResolutionService({ repository: new InMemoryCatalogRepository() });
  return {
    ...delegate,
    ingestBatchSearchOutput: async () => {
      throw new Error("catalog ingestion failed");
    },
  };
}

function hummusModelManifestInput() {
  return {
    planningMetadata: {
      planId: "catalog-live-hummus",
      title: "Catalog live hummus",
      eventType: "party",
    },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 12, servingMultiplier: 1 }],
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
    recipes: [{ mode: "template", recipeId: "hummus", name: "Hummus", templateId: "hummus" }],
    pantryInventory: [],
    customIngredients: [],
  };
}

function fiveRequirementModelManifestInput(): ModelRecipeManifestInput {
  const ids = Array.from({ length: 5 }, (_entry, index) => `custom:terminal-item-${index}`);
  return ModelRecipeManifestInputSchema.parse({
    planningMetadata: {
      planId: "terminal-output-acceptance",
      title: "Terminal output acceptance",
      eventType: "test",
    },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 5, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: ids.map((ingredientId, index) => ({
      dishId: `dish-${index}`,
      name: `Dish ${index}`,
      recipeId: `recipe-${index}`,
      demand: {
        mode: "fixed",
        target: { value: 1, unit: "serving" },
        roundingPolicy: "none",
      },
      required: true,
    })),
    recipes: ids.map((ingredientId, index) => ({
      mode: "generated",
      recipeId: `recipe-${index}`,
      name: `Recipe ${index}`,
      category: "custom",
      confidence: "medium",
      baseYield: { value: 1, unit: "serving" },
      ingredients: [
        {
          ingredientId,
          displayName: `Terminal Ingredient ${index}`,
          quantity: { value: 1, unit: "each" },
          required: true,
          form: "standard",
          preparation: null,
        },
      ],
      components: [],
      notes: "",
    })),
    pantryInventory: [],
    customIngredients: ids.map((ingredientId, index) => ({
      ingredientId,
      displayName: `Terminal Ingredient ${index}`,
      aliases: [],
      dimension: "count",
      form: "standard",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: `Terminal Ingredient ${index}`,
      shoppingUnit: "each",
      packagePreference: "1 count",
      ambiguousMergeOf: [],
    })),
  });
}

function sixRequirementModelManifestInput(): ModelRecipeManifestInput {
  const entries = [
    ["custom:boneless-skinless-chicken-breast", "Boneless skinless chicken breast"],
    ["custom:bell-pepper", "Bell pepper"],
    ["custom:fresh-green-beans", "Fresh green beans"],
    ["custom:large-eggs", "Large eggs"],
    ["custom:lemon", "Lemon"],
    ["custom:yellow-onion", "Yellow onion"],
  ] as const;
  return ModelRecipeManifestInputSchema.parse({
    planningMetadata: {
      planId: "targeted-revalidation-finalization",
      title: "Targeted revalidation finalization",
      eventType: "test",
    },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 6, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: entries.map(([_ingredientId, displayName], index) => ({
      dishId: `targeted-dish-${index}`,
      name: `${displayName} dish`,
      recipeId: `targeted-recipe-${index}`,
      demand: {
        mode: "fixed",
        target: { value: 1, unit: "serving" },
        roundingPolicy: "none",
      },
      required: true,
    })),
    recipes: entries.map(([ingredientId, displayName], index) => ({
      mode: "generated",
      recipeId: `targeted-recipe-${index}`,
      name: `${displayName} recipe`,
      category: "custom",
      confidence: "medium",
      baseYield: { value: 1, unit: "serving" },
      ingredients: [
        {
          ingredientId,
          displayName,
          quantity: { value: 1, unit: "each" },
          required: true,
          form: "standard",
          preparation: null,
        },
      ],
      components: [],
      notes: "",
    })),
    pantryInventory: [],
    customIngredients: entries.map(([ingredientId, displayName]) => ({
      ingredientId,
      displayName,
      aliases: [],
      dimension: "count",
      form: "standard",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: displayName,
      shoppingUnit: "each",
      packagePreference: "1 count",
      ambiguousMergeOf: [],
    })),
  });
}

function broccoliRevisionModelManifestInput(): ModelRecipeManifestInput {
  const entries = [
    ["custom:boneless-skinless-chicken-breast", "Boneless skinless chicken breast"],
    ["custom:bell-pepper", "Bell pepper"],
    ["custom:broccoli", "Broccoli"],
    ["custom:large-eggs", "Large eggs"],
    ["custom:lemon", "Lemon"],
    ["custom:yellow-onion", "Yellow onion"],
  ] as const;
  return ModelRecipeManifestInputSchema.parse({
    planningMetadata: {
      planId: "targeted-revalidation-finalization",
      title: "Targeted revalidation finalization",
      eventType: "test",
    },
    audienceSegments: [{ segmentId: "guests", label: "Guests", count: 6, servingMultiplier: 1 }],
    serviceGroups: [],
    dishes: entries.map(([_ingredientId, displayName], index) => ({
      dishId: `targeted-dish-${index}`,
      name: `${displayName} dish`,
      recipeId: `targeted-recipe-${index}`,
      demand: {
        mode: "fixed",
        target: { value: 1, unit: "serving" },
        roundingPolicy: "none",
      },
      required: true,
    })),
    recipes: entries.map(([ingredientId, displayName], index) => ({
      mode: "generated",
      recipeId: `targeted-recipe-${index}`,
      name: `${displayName} recipe`,
      category: "custom",
      confidence: "medium",
      baseYield: { value: 1, unit: "serving" },
      ingredients: [
        {
          ingredientId,
          displayName,
          quantity: { value: 1, unit: "each" },
          required: true,
          form: "standard",
          preparation: null,
        },
      ],
      components: [],
      notes: "",
    })),
    pantryInventory: [],
    customIngredients: entries.map(([ingredientId, displayName]) => ({
      ingredientId,
      displayName,
      aliases: [],
      dimension: "count",
      form: "standard",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: displayName,
      shoppingUnit: "each",
      packagePreference: "1 count",
      ambiguousMergeOf: [],
    })),
  });
}

function isRecipeManifestOutput(value: unknown): value is RecipeManifestOutput {
  return RecipeManifestOutputSchema.safeParse(value).success;
}

function isRetailerContextOutput(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && "isWalmart" in value && "storeContext" in value);
}

function makeToolOutput(toolCall: ToolCall, output: unknown): ToolOutput {
  return {
    callId: toolCall.callId,
    toolName: toolCall.toolName,
    turnId: toolCall.turnId,
    openAIResponseId: toolCall.openAIResponseId,
    output,
  };
}

function makeRetailerContext(storeKey: string, fulfillmentMode: "pickup" | "delivery") {
  const store = walmartStore(storeKey, fulfillmentMode);
  return {
    isWalmart: true,
    pageType: "search",
    fulfillmentMode,
    selectedStoreText: store.selectedStoreText,
    selectedStoreConfirmed: true,
    storeDetectionSource: "test",
    normalizedStoreKey: store.normalizedStoreKey,
    visibleStoreId: store.visibleStoreId,
    storeContext: store,
    documentNonce: "test-document",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/search?q=test",
  };
}

async function makeStaleCatalogSession(
  store = new ConversationStore(),
  session = store.create(),
) {
  const manifest = makeManifest(1);
  const requirements = canonicalRequirementsFromManifest(manifest);
  const repository = new InMemoryCatalogRepository(
    seedCatalogForRequirements(requirements, {
      warmPercent: 1,
      now,
      stalePriceRequirementIds: new Set(["req-00"]),
    }),
  );
  const service = createCatalogResolutionService({ repository });
  recordRecipeManifestOutput(session, manifest, "turn-stale");
  const result = await resolveAndRecordCatalog(service, session, manifest);
  return { store, session, manifest, repository, service, result };
}

async function resolveAndRecordCatalog(
  service: CatalogResolutionService,
  session: ConversationSession,
  manifest: RecipeManifestOutput,
  store = walmartStore("mesa", "pickup"),
): Promise<RecipeCatalogResolutionResult> {
  const budget =
    session.catalogLiveSearchBudget?.manifestId === manifest.manifestId &&
    session.catalogLiveSearchBudget.manifestGeneration === session.recipeManifest?.manifestGeneration
      ? session.catalogLiveSearchBudget
      : null;
  const result = await service.resolveRecipeManifest({
    conversationId: session.id,
    manifest,
    store,
    now: new Date(now),
    ...(budget
      ? {
          broadLiveSearchBudget: budget.broadLiveSearchBudget,
          broadLiveSearchAttemptedRequirementIds: budget.broadLiveSearchAttemptedRequirementIds,
          targetedRevalidationAttemptedRequirementIds:
            budget.targetedRevalidationAttemptedRequirementIds,
          targetedRevalidationFailedRequirementIds:
            budget.targetedRevalidationFailedRequirementIds,
          targetedRevalidationContextUnconfirmedRequirementIds:
            budget.targetedRevalidationContextUnconfirmedRequirementIds,
          targetedRevalidationContextBlockedRequirementIds:
            budget.targetedRevalidationContextBlockedRequirementIds,
        }
      : {}),
  });
  recordCatalogResolutionState(session, result, new Date(now));
  return result;
}

function makeManifest(count: number): RecipeManifestOutput {
  const requirementIds = Array.from({ length: count }, (_entry, index) => `req-${String(index).padStart(2, "0")}`);
  return RecipeManifestOutputSchema.parse({
    manifestId: `manifest-${count}`,
    sourceHash: "0".repeat(64),
    normalizedInputHash: "1".repeat(64),
    auditStatus: "passed",
    guestEquivalents: count,
    dishTargets: [],
    dishScaleFactors: {},
    recipeUsages: [],
    recipeScaleFactors: {},
    normalizedRecipePlan: [],
    perServingPlausibility: [],
    densityRegistry: [],
    ingredientRequirements: requirementIds.map((requirementId, index) => ({
      requirementId,
      ingredientId: `ingredient-${String(index).padStart(2, "0")}`,
      displayName: `Ingredient ${index}`,
      form: "standard",
      dimension: "count",
      requiredQuantity: { value: 1, unit: "each" },
      requiredQuantityDisplay: "1 each",
      pantryQuantityApplied: null,
      remainingQuantity: { value: 1, unit: "each" },
      remainingQuantityDisplay: "1 each",
      required: true,
      usedBy: ["Test dish"],
      contributingRecipes: ["Test recipe"],
      contributions: [],
      preferredSearchQuery: `Ingredient ${index}`,
      preferredPackageText: "1 count",
      confidence: "high",
      auditStatus: "passed",
      traceabilityPaths: [`Test dish -> Ingredient ${index}`],
    })),
    auditIssues: [],
    internalSearchBatchPlan: Array.from({ length: Math.ceil(count / 25) }, (_entry, index) => ({
      batchIndex: index,
      requirementIds: requirementIds.slice(index * 25, index * 25 + 25),
    })),
    zeroWriteActions: true,
    checkoutInvoked: false,
  });
}

function makeNamedManifest(entries: Array<[string, string]>): RecipeManifestOutput {
  return RecipeManifestOutputSchema.parse({
    ...makeManifest(entries.length),
    manifestId: `manifest-${entries.map(([requirementId]) => requirementId).join("-").slice(0, 80)}`,
    ingredientRequirements: entries.map(([requirementId, displayName]) => ({
      requirementId,
      ingredientId: requirementId.replace(/^req-/, ""),
      displayName,
      form: "standard",
      dimension: "count",
      requiredQuantity: { value: 1, unit: "each" },
      requiredQuantityDisplay: "1 each",
      pantryQuantityApplied: null,
      remainingQuantity: { value: 1, unit: "each" },
      remainingQuantityDisplay: "1 each",
      required: true,
      usedBy: ["Restart test"],
      contributingRecipes: ["Restart recipe"],
      contributions: [],
      preferredSearchQuery: displayName,
      preferredPackageText: "1 count",
      confidence: "high",
      auditStatus: "passed",
      traceabilityPaths: [`Restart test -> ${displayName}`],
    })),
    internalSearchBatchPlan: [
      {
        batchIndex: 0,
        requirementIds: entries.map(([requirementId]) => requirementId),
      },
    ],
  });
}

function makeFreshResolutionResult(
  conversationId: string,
  manifest: RecipeManifestOutput,
): RecipeCatalogResolutionResult {
  const requirements = canonicalRequirementsFromManifest(manifest);
  const resolutions = requirements.map((requirement) => {
    const productFamily = productFamilyFor(requirement.requirementId, requirement.displayName);
    const offer = offerFor(requirement.requirementId, requirement.displayName, productFamily);
    const observation = observationFor(offer, "mesa", "pickup");
    return {
      requirementId: requirement.requirementId,
      status: "resolved",
      proposalState: "recently_observed",
      productFamily,
      selectedOffer: offer,
      alternatives: [
        {
          requirementId: requirement.requirementId,
          productFamily,
          offer,
          storeObservation: observation,
          source: "store_catalog",
          confidence: "high",
          verificationRequired: [],
          diagnostics: [],
          elapsedMs: 0,
        },
      ],
      source: "store_catalog",
      confidence: "high",
      freshness: {
        identity: "fresh",
        price: "fresh",
        availability: "fresh",
        store: "fresh",
        package: "fresh",
      },
      liveVerificationRequired: false,
      liveSearchRequired: false,
      unresolvedReason: null,
      diagnostics: [],
      elapsedMs: 0,
    } satisfies CatalogResolution;
  });
  return {
    manifestId: manifest.manifestId,
    catalogGeneration: 1,
    output: {
      conversationId,
      householdId: "local-household",
      manifestId: manifest.manifestId,
      status: "complete",
      resolutions,
      summary: {
        totalRequirements: requirements.length,
        catalogHits: requirements.length,
        householdHistoryHits: 0,
        storeCatalogHits: requirements.length,
        globalCatalogHits: 0,
        revalidations: 0,
        liveSearches: 0,
        unresolved: 0,
        liveSearchBudgetUsed: 0,
        liveSearchBudget: Math.max(10, Math.ceil(requirements.length * 0.2)),
        proposalConfidenceDistribution: {
          verified_live: 0,
          recently_observed: requirements.length,
          known_product_price_stale: 0,
          estimated_catalog_match: 0,
          unresolved: 0,
        },
        sourceCounts: {
          household_history: 0,
          store_catalog: requirements.length,
          global_catalog: 0,
          known_candidate_revalidation: 0,
          live_walmart_search: 0,
          estimated: 0,
          unresolved: 0,
        },
      },
      zeroWriteActions: true,
      checkoutInvoked: false,
      elapsedMs: 0,
    },
    canonicalRequirements: requirements,
    browserWorkItems: [],
    broadLiveSearchBudget: Math.max(10, Math.ceil(requirements.length * 0.2)),
    broadLiveSearchUsed: 0,
    broadLiveSearchRemaining: Math.max(10, Math.ceil(requirements.length * 0.2)),
    unresolvedRequirementIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

function productFamilyFor(requirementId: string, displayName: string): ProductFamily {
  return {
    productFamilyId: `family-${requirementId}`,
    canonicalIngredientId: requirementId,
    displayName,
    productCategory: "count",
    requiredForm: "standard",
    compatiblePackageDimensions: ["count"],
    compatibleBrandNames: [],
    substitutionGroup: null,
    dietaryTags: [],
  };
}

function offerFor(
  requirementId: string,
  displayName: string,
  productFamily: ProductFamily,
): RetailerOffer {
  const itemId = `10${requirementId.replace(/\D/g, "").padStart(5, "0")}`;
  return {
    offerId: `catalog-${requirementId}`,
    retailerIdentity: {
      retailer: "walmart",
      itemId,
      productId: itemId,
      canonicalProductUrl: `https://www.walmart.com/ip/smartcart/${itemId}`,
    },
    title: `${displayName} catalog item`,
    brand: "Great Value",
    package: {
      displayText: "999 count",
      dimension: "count",
      amount: 999,
      unit: "each",
      unitsPerPackage: 1,
      variableWeight: false,
    },
    compatibleProductFamilyIds: [productFamily.productFamilyId],
    lastVerifiedIdentityAt: now,
    source: "store_catalog",
    sponsored: false,
  };
}

function observationFor(
  offer: RetailerOffer,
  storeKey: string,
  fulfillmentMode: "pickup" | "delivery",
): StoreOfferObservation {
  return {
    observationId: `obs-${offer.offerId}-${storeKey}-${fulfillmentMode}`,
    offerId: offer.offerId,
    store: { storeKey, visibleStoreId: "1234", label: "Mesa Supercenter" },
    fulfillmentMode,
    price: 4.99,
    availability: "in_stock",
    observedPackage: offer.package,
    observedAt: now,
    source: "store_catalog",
    schemaVersion: "catalog-core.v1",
  };
}

function makeBatchOutputForRequests(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const results = input.requests.map((request, index) => {
    const candidate: ProductCandidate & { localScore: number; localScoreExplanation: string } = {
      candidateId: `live-${request.requirementId ?? request.requestId}`,
      itemId: `20${String(index).padStart(5, "0")}`,
      title: `${request.ingredient ?? request.query} live result`,
      brand: "Great Value",
      sizeText: request.preferredPackageText || "1 count",
      currentPrice: 1 + index / 100,
      unitPriceText: null,
      rating: null,
      reviewCount: null,
      sponsored: false,
      inStock: true,
      fulfillmentText: "pickup",
      productUrl: `https://www.walmart.com/ip/live/${20_000 + index}`,
      addButtonVisible: false,
      localScore: 100,
      localScoreExplanation: "fixture",
    };
    return {
      requestId: request.requestId,
      query: request.query,
      status: "complete" as const,
      candidates: [candidate],
      diagnosticCode: null,
      cacheHit: false,
      retryCount: 0,
    };
  });
  return {
    jobId: input.jobId,
    batchId: `batch-${input.jobId}`,
    status: "complete",
    results,
    completedCount: results.length,
    failedCount: 0,
    candidateCount: results.length,
    elapsedMs: results.length * 100,
    internalSearchCount: results.length,
    searchConcurrency: 1,
    cacheHitCount: 0,
    retryCount: 0,
    storeKey: "mesa",
    fulfillmentMode: "pickup",
    extensionSchemaVersion: "test",
    existingCartItems: [],
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function makeRevalidationOutput(
  input: RevalidateWalmartCandidatesInput,
  status:
    | "complete"
    | "identity_verified_context_unconfirmed"
    | "unavailable"
    | "failed"
    | "challenge",
): RevalidateWalmartCandidatesOutput {
  return {
    jobId: input.jobId,
    manifestId: input.manifestId ?? null,
    status: status === "complete" ? "complete" : status === "challenge" ? "challenge" : "partial",
    results: input.requests.map((request) => ({
      requestId: request.requestId,
      manifestId: request.manifestId ?? input.manifestId ?? null,
      requirementId: request.requirementId ?? null,
      status,
      candidate:
        status === "failed" || status === "challenge"
          ? null
          : {
              ...request.candidate,
              currentPrice: request.candidate.currentPrice ?? 2.99,
              inStock: status === "complete",
              fulfillmentText: status === "complete" ? "pickup" : "out_of_stock",
            },
      identityVerified: status !== "failed" && status !== "challenge",
      packageVerified: status !== "failed" && status !== "challenge",
      priceObserved: status !== "failed" && status !== "challenge",
      availabilityObserved: status !== "failed" && status !== "challenge",
      storeVerificationStatus:
        status === "identity_verified_context_unconfirmed"
          ? "STORE_CONTEXT_UNCONFIRMED"
          : status === "failed" || status === "challenge"
            ? null
            : "CONFIRMED_SAME_STORE",
      observedStoreKey:
        status === "identity_verified_context_unconfirmed" || status === "failed" || status === "challenge"
          ? null
          : "mesa",
      observedFulfillmentMode:
        status === "identity_verified_context_unconfirmed" || status === "failed" || status === "challenge"
          ? "unknown"
          : "pickup",
      contextConfirmed:
        status !== "identity_verified_context_unconfirmed" &&
        status !== "failed" &&
        status !== "challenge",
      challengeDetected: status === "challenge",
      diagnosticCode: status === "complete" ? null : `REVALIDATION_${status.toUpperCase()}`,
    })),
    storeKey: "mesa",
    fulfillmentMode: "pickup",
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function makeBatchInput(manifest: RecipeManifestOutput): BatchSearchWalmartProductsInput {
  const requirement = manifest.ingredientRequirements[0]!;
  return {
    mode: "recipe_manifest",
    jobId: "job-ingest",
    manifestId: manifest.manifestId,
    requirementIds: [requirement.requirementId],
    requests: [
      {
        requestId: requirement.requirementId,
        query: requirement.preferredSearchQuery,
        ingredient: requirement.displayName,
        quantityNeededText: requirement.remainingQuantityDisplay,
        preferredPackageText: requirement.preferredPackageText,
        maximumCandidates: 5,
        required: true,
        mealUses: requirement.usedBy,
        manifestId: manifest.manifestId,
        requirementId: requirement.requirementId,
        recipeRequirement: {
          manifestId: manifest.manifestId,
          requirementId: requirement.requirementId,
          ingredientId: requirement.ingredientId,
          displayName: requirement.displayName,
          form: requirement.form,
          requiredQuantity: requirement.requiredQuantity,
          remainingQuantity: requirement.remainingQuantity,
          requiredQuantityDisplay: requirement.requiredQuantityDisplay,
          remainingQuantityDisplay: requirement.remainingQuantityDisplay,
          densityRegistry: [],
        },
      },
    ],
    refresh: false,
  };
}

function makeBatchInputForRequirements(manifest: RecipeManifestOutput): BatchSearchWalmartProductsInput {
  return {
    mode: "recipe_manifest",
    jobId: "job-ingest-all",
    manifestId: manifest.manifestId,
    requirementIds: manifest.ingredientRequirements.map((requirement) => requirement.requirementId),
    requests: manifest.ingredientRequirements.map((requirement) => ({
      requestId: requirement.requirementId,
      query: requirement.preferredSearchQuery,
      ingredient: requirement.displayName,
      quantityNeededText: requirement.remainingQuantityDisplay,
      preferredPackageText: requirement.preferredPackageText,
      maximumCandidates: 5,
      required: requirement.required,
      mealUses: requirement.usedBy,
      manifestId: manifest.manifestId,
      requirementId: requirement.requirementId,
      recipeRequirement: {
        manifestId: manifest.manifestId,
        requirementId: requirement.requirementId,
        ingredientId: requirement.ingredientId,
        displayName: requirement.displayName,
        form: requirement.form,
        requiredQuantity: requirement.requiredQuantity,
        remainingQuantity: requirement.remainingQuantity,
        requiredQuantityDisplay: requirement.requiredQuantityDisplay,
        remainingQuantityDisplay: requirement.remainingQuantityDisplay,
        densityRegistry: [],
      },
    })),
    refresh: false,
  };
}

function makeBatchOutput(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const request = input.requests[0]!;
  const candidate: ProductCandidate & { localScore: number; localScoreExplanation: string } = {
    candidateId: "live-req-00",
    itemId: "100000",
    title: "Ingredient 0 live result",
    brand: "Great Value",
    sizeText: "1 count",
    currentPrice: 1.23,
    unitPriceText: null,
    rating: null,
    reviewCount: null,
    sponsored: false,
    inStock: true,
    fulfillmentText: "pickup",
    productUrl: "https://www.walmart.com/ip/live/100000",
    addButtonVisible: false,
    localScore: 100,
    localScoreExplanation: "fixture",
  };
  return {
    jobId: input.jobId,
    batchId: "batch-ingest",
    status: "complete",
    results: [
      {
        requestId: request.requestId,
        query: request.query,
        status: "complete",
        candidates: [candidate],
        diagnosticCode: null,
        cacheHit: false,
        retryCount: 0,
      },
    ],
    completedCount: 1,
    failedCount: 0,
    candidateCount: 1,
    elapsedMs: 1000,
    internalSearchCount: 1,
    searchConcurrency: 1,
    cacheHitCount: 0,
    retryCount: 0,
    storeKey: "mesa",
    fulfillmentMode: "pickup",
    extensionSchemaVersion: "test",
    existingCartItems: [],
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function makeAlreadySatisfiedBatchOutput(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const request = input.requests[0]!;
  const line = {
    itemId: "100000",
    title: "Ingredient 0 live result, 1 count",
    quantity: 1,
    unitPrice: 1.23,
    lineTotal: 1.23,
    productUrl: "https://www.walmart.com/ip/live/100000",
  };
  return {
    ...makeBatchOutput(input),
    results: [
      {
        requestId: request.requestId,
        query: request.query,
        status: "already_satisfied",
        candidates: [],
        diagnosticCode: null,
        alreadySatisfiedBy: line,
        manifestCartCoverage: {
          requirementId: request.requirementId!,
          status: "fully_covered",
          matchedCartLines: [line],
          parsedExistingPackageContents: [packageDescriptor("cart-line-package")],
          existingPackageCount: 1,
          existingCoveredQuantity: { value: 1, unit: "each" },
          remainingQuantity: { value: 0, unit: "each" },
          existingCoveredQuantityDisplay: "1 each",
          remainingQuantityDisplay: "0 each",
          diagnosticCodes: [],
        },
        cacheHit: false,
        retryCount: 0,
      },
    ],
    existingCartItems: [line],
  };
}

function makeApprovedSelectionProposal(manifest: RecipeManifestOutput): CartProposal {
  const requirement = manifest.ingredientRequirements[0]!;
  return {
    proposalMode: "recipe_manifest",
    summary: "Approved catalog alternative.",
    budget: null,
    estimatedSubtotal: 2.5,
    manifestId: manifest.manifestId,
    recipePlanSummary: null,
    approvalEligible: true,
    quantityAwareWriteRequired: false,
    approvalBlockingIssues: [],
    expectedStore: walmartStore("mesa", "pickup"),
    items: [
      {
        requestId: requirement.requirementId,
        requestedItem: requirement.displayName,
        manifestId: manifest.manifestId,
        requirementId: requirement.requirementId,
        candidateId: "selected-alt-req-00",
        itemId: "100000",
        title: "Ingredient 0 selected alternative",
        brand: "Great Value",
        sizeText: "1 count",
        productUrl: "https://www.walmart.com/ip/live/100000",
        quantity: 1,
        unitPrice: 2.5,
        estimatedLineTotal: 2.5,
        reason: "Selected by the user from returned Walmart alternatives.",
        confidence: "high",
        availability: "pickup",
        alternatives: [],
        requiredQuantityDisplay: requirement.requiredQuantityDisplay,
        packageContents: packageDescriptor("selected-alt-req-00"),
        coverageStatus: "covered",
        approvalBlockingIssues: [],
        mathematicallyCovered: true,
        approvalEligible: true,
        currentWriterSupported: true,
        quantityAwareWriteRequired: false,
      },
    ],
    estimatedSavingsNotes: [],
    warnings: [],
  };
}

function makeSuccessfulCartExecutionReport(
  approvedPlan: ReturnType<typeof createApprovedCartPlan>,
): CartExecutionReport {
  const item = approvedPlan.items[0]!;
  return {
    planId: approvedPlan.planId,
    status: "completed",
    checkoutInvoked: false,
    results: [
      {
        requestId: item.requestId,
        itemId: item.itemId,
        title: item.title,
        requestedQuantity: 1,
        verifiedQuantity: 1,
        status: "added",
        message: "Verified cart delta. No repeat Add click or checkout.",
      },
    ],
    finalCart: {
      items: [
        {
          itemId: item.itemId,
          title: item.title,
          quantity: 1,
          unitPrice: item.unitPrice,
          lineTotal: item.unitPrice,
          productUrl: item.canonicalProductUrl,
        },
      ],
      subtotal: item.unitPrice,
      itemCount: 1,
      challengeDetected: false,
    },
    subtotalVerified: true,
    warnings: [],
  };
}

function packageDescriptor(packageId: string) {
  return {
    packageId,
    dimension: "count" as const,
    amountPerUnit: { value: 1, unit: "each" as const },
    unitsPerPackage: 1,
    totalContents: { value: 1, unit: "each" as const },
    displayText: "1 count",
    variableWeight: false,
    minimumContents: null,
    maximumContents: null,
    purchaseLimit: null,
    confidence: "high" as const,
    parseSource: "manual" as const,
  };
}

function walmartStore(storeKey: string, fulfillmentMode: "pickup" | "delivery") {
  return {
    fulfillmentMode,
    selectedStoreText: `${storeKey} Supercenter`,
    normalizedStoreKey: storeKey,
    visibleStoreId: "1234",
    selectedStoreConfirmed: true as const,
    detectionSource: "test",
    tabId: null,
    documentNonce: null,
    observedAt: now,
  };
}

function makeOwnerDiagnosticBatchSnapshot() {
  const requests = Array.from({ length: 25 }, (_entry, index) => ({
    requestId: `req-${String(index).padStart(2, "0")}`,
    query: `Ingredient ${index}`,
    ingredient:
      index === 22
        ? "Fresh basil"
        : index === 23
          ? "Vegetarian gravy"
          : index === 24
            ? "Mini dessert cups"
            : `Ingredient ${index}`,
  }));
  const requestAttempts = Object.fromEntries(
    requests.map((request, index) => [
      request.requestId,
      {
        totalAttempts: index >= 22 ? 3 : 1,
        lastDiagnosticCode: index >= 22 ? "SEARCH_NAVIGATION_FAILED" : null,
        terminal: index >= 22,
      },
    ]),
  );
  return {
    ok: true,
    status: "partial",
    elapsedMs: 28 * 60 * 1000,
    startedAt: now,
    updatedAt: now,
    overallTotalRequirements: 61,
    overallCompletedRequirements: 22,
    total: 25,
    completed: 22,
    failed: 3,
    internalSearchCount: 31,
    poisonedWorkerTabCount: 9,
    retryCount: 6,
    challengedRequestCount: 0,
    automaticCooldownCount: 0,
    manualResumeCount: 0,
    customerMessage: "No challenge detected. Three ingredients failed after retries.",
    diagnosticCode: "PARTIAL_TERMINAL_FAILURES",
    toolCall: {
      arguments: { requests },
    },
    terminalOutput: {
      results: requests.slice(22).map((request) => ({
        requestId: request.requestId,
        status: "failed",
        diagnosticCode: "SEARCH_NAVIGATION_FAILED",
      })),
    },
    requestAttempts,
    attemptTimings: requests.map((request) => ({
      requestId: request.requestId,
      totalMs: request.requestId >= "req-22" ? 45000 : 12000,
    })),
  };
}

function makeBatchSnapshotForReport(
  input: ReturnType<typeof expandRecipeManifestBatchSearchInput>,
  output: BatchSearchWalmartProductsOutput,
) {
  const attempts = Object.fromEntries(
    input.requests.map((request) => [
      request.requestId,
      {
        totalAttempts: 1,
        lastDiagnosticCode: null,
        terminal: false,
      },
    ]),
  );
  return {
    ok: true,
    status: output.status,
    elapsedMs: output.elapsedMs,
    startedAt: now,
    updatedAt: now,
    overallTotalRequirements: input.internalProgress?.overallTotalRequirements ?? input.requests.length,
    overallCompletedRequirements: input.internalProgress?.overallCompletedRequirements ?? 0,
    total: input.requests.length,
    completed: output.completedCount,
    failed: output.failedCount,
    internalSearchCount: output.internalSearchCount,
    poisonedWorkerTabCount: 0,
    retryCount: 0,
    challengedRequestCount: 0,
    automaticCooldownCount: 0,
    manualResumeCount: 0,
    customerMessage: "Browser searches completed.",
    diagnosticCode: null,
    outputDelivered: false,
    toolCall: {
      arguments: input,
    },
    terminalOutput: output,
    requestAttempts: attempts,
    attemptTimings: input.requests.map((request) => ({
      requestId: request.requestId,
      totalMs: 1000,
    })),
  };
}
