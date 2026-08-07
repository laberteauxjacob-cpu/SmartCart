import type { ModelRecipeManifestInput, ProductCandidate, ToolCall, ToolOutput } from "@smartcart/contracts";
import {
  BatchSearchWalmartProductsInputSchema,
  ModelRecipeManifestInputSchema,
  ModelCartProposalSchema,
} from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import { normalizeModelRecipeManifestInput } from "../apps/server/src/agent/recipeManifestNormalizer.js";
import { resolveEditableCartProposal, resolveModelCartProposal } from "../apps/server/src/agent/proposalResolver.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import {
  OpenAiResponsesClient,
  type ResponsesStepResult,
  type ValidatedToolOutputForOpenAI,
} from "../apps/server/src/openai/openaiResponsesClient.js";
import {
  ConversationStore,
  type ConversationSession,
  expandRecipeManifestBatchSearchInput,
  getFreshRecipeCandidateObservation,
  recordRecipeCandidateObservation,
  recordRecipeManifestBatchSearch,
  recordRecipeManifestOutput,
  registerCandidate,
} from "../apps/server/src/sessions/conversationStore.js";
import {
  badWeddingRecipeManifestInput,
  calculateRecipeManifest,
  calibratedWeddingRecipeManifestInput,
  normalizeRecipeManifestInput,
  RecipeManifestOutputSchema,
  validWeddingRecipeManifestInput,
  type RecipeManifestInput,
  type RecipeManifestOutput,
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

function modelPlanningMetadata(input: RecipeManifestInput): ModelRecipeManifestInput["planningMetadata"] {
  return {
    planId: input.planningMetadata.planId ?? "model-plan",
    title: input.planningMetadata.title ?? "Model plan",
    eventType: input.planningMetadata.eventType ?? "test",
  };
}

function modelCustomIngredients(input: RecipeManifestInput): ModelRecipeManifestInput["customIngredients"] {
  return input.customIngredients.map((definition) => ({
    ingredientId: definition.ingredientId,
    displayName: definition.displayName,
    aliases: definition.aliases ?? [],
    dimension: definition.dimension,
    form: definition.form ?? null,
    preparation: definition.preparation ?? null,
    substitutionGroup: definition.substitutionGroup ?? null,
    densityReference: definition.densityReference ?? null,
    preferredSearchQuery: definition.preferredSearchQuery,
    shoppingUnit:
      definition.shoppingUnit ??
      (definition.dimension === "mass"
        ? "pound"
        : definition.dimension === "volume"
          ? "fluid_ounce"
          : "each"),
    packagePreference: definition.packagePreference ?? "",
    ambiguousMergeOf: definition.ambiguousMergeOf ?? [],
  }));
}

function modelGeneratedManifestInput(input: RecipeManifestInput): ModelRecipeManifestInput {
  return ModelRecipeManifestInputSchema.parse({
    planningMetadata: modelPlanningMetadata(input),
    audienceSegments: input.audienceSegments,
    serviceGroups: input.serviceGroups,
    dishes: input.dishes,
    recipes: input.recipes.map((recipe) => ({
      mode: "generated",
      recipeId: recipe.recipeId,
      name: recipe.name,
      category: recipe.category,
      confidence: recipe.confidence === "low" ? "low" : "medium",
      baseYield: recipe.baseYield,
      ingredients: recipe.ingredients.map((line) => ({
        ingredientId: line.ingredientId,
        quantity: line.quantity,
        required: line.required,
        displayName: line.displayName ?? line.ingredientId,
        form: line.form ?? null,
        preparation: line.preparation ?? null,
      })),
      components: recipe.components,
      notes: recipe.notes ?? "",
    })),
    pantryInventory: input.pantryInventory,
    customIngredients: modelCustomIngredients(input),
  });
}

function modelTemplateManifestInput(input: RecipeManifestInput): ModelRecipeManifestInput {
  return ModelRecipeManifestInputSchema.parse({
    planningMetadata: modelPlanningMetadata(input),
    audienceSegments: input.audienceSegments,
    serviceGroups: input.serviceGroups,
    dishes: input.dishes,
    recipes: input.recipes.map((recipe) => ({
      mode: "template",
      recipeId: recipe.recipeId,
      name: recipe.name,
      templateId: recipe.templateId ?? recipe.recipeId,
    })),
    pantryInventory: input.pantryInventory,
    customIngredients: modelCustomIngredients(input),
  });
}

const validWeddingModelInput = modelGeneratedManifestInput(validWeddingRecipeManifestInput);
const badWeddingModelInput = modelGeneratedManifestInput(badWeddingRecipeManifestInput);
const calibratedWeddingModelInput = modelTemplateManifestInput(calibratedWeddingRecipeManifestInput);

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

class SpoofedAuthorityManifestClient extends FakeRecipeManifestClient {
  public async runUserMessage(
    turnId: string,
    _message: string,
    _previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-spoofed-authority",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-spoofed-authority",
          toolName: "calculate_recipe_manifest",
          arguments: {
            ...validWeddingModelInput,
            densityRegistry: [
              {
                ingredientId: "custom:model-density",
                gramsPerMilliliter: 9.99,
                reference: "model claimed user-provided density",
                source: "user_provided",
              },
            ],
            recipes: validWeddingModelInput.recipes.map((recipe, index) => ({
              ...recipe,
              provenance:
                index % 2 === 0
                  ? { type: "curated", label: "model claimed curated" }
                  : { type: "user_provided", label: "model claimed user recipe" },
            })),
          } as unknown as Record<string, unknown>,
          turnId,
          openAIResponseId: "resp-spoofed-authority",
        },
      ],
      cartProposal: null,
    };
  }
}

class RepeatedBlockedManifestClient {
  public calls = 0;

  public async runUserMessage(
    turnId: string,
    _message: string,
    _previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    return this.makeToolResult(turnId, "resp-repeat-0");
  }

  public async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    _outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    this.calls += 1;
    return this.makeToolResult(turnId, `resp-repeat-${this.calls}`);
  }

  private makeToolResult(turnId: string, responseId: string): ResponsesStepResult {
    return {
      responseId,
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: `call-${responseId}`,
          toolName: "calculate_recipe_manifest",
          arguments: badWeddingModelInput as unknown as Record<string, unknown>,
          turnId,
          openAIResponseId: responseId,
        },
      ],
      cartProposal: null,
    };
  }
}

class RevisionLimitManifestClient {
  public calls = 0;

  public async runUserMessage(
    turnId: string,
    _message: string,
    _previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    return this.makeToolResult(turnId, "resp-limit-0", 0);
  }

  public async runToolOutputs(
    turnId: string,
    _previousResponseId: string,
    _outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    this.calls += 1;
    return this.makeToolResult(turnId, `resp-limit-${this.calls}`, this.calls);
  }

  private makeToolResult(turnId: string, responseId: string, revision: number): ResponsesStepResult {
    return {
      responseId,
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: `call-${responseId}`,
          toolName: "calculate_recipe_manifest",
          arguments: {
            ...badWeddingModelInput,
            planningMetadata: {
              ...badWeddingModelInput.planningMetadata,
              planId: `bad-wedding-${revision}`,
            },
          } as unknown as Record<string, unknown>,
          turnId,
          openAIResponseId: responseId,
        },
      ],
      cartProposal: null,
    };
  }
}

function manifestToolCall(turnId: string): ToolCall {
  return {
    callId: "call-recipe-manifest",
    toolName: "calculate_recipe_manifest",
    arguments: validWeddingModelInput as unknown as Record<string, unknown>,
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

function rawFunctionCallResponse(
  responseId: string,
  callId: string,
  toolName: string,
  args: unknown,
) {
  return {
    id: responseId,
    output: [
      {
        id: `fc-${callId}`,
        type: "function_call",
        call_id: callId,
        name: toolName,
        arguments: JSON.stringify(args),
        status: "completed",
      },
    ],
    output_text: "",
  };
}

function rawAssistantResponse(responseId: string, text: string) {
  return {
    id: responseId,
    output: [
      {
        id: `msg-${responseId}`,
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    ],
    output_text: text,
  };
}

function walmartContextOutput() {
  return {
    isWalmart: true,
    pageType: "home",
    fulfillmentMode: "pickup",
    selectedStoreText: "Mesa Supercenter",
    signedInHint: true,
    challengeDetected: false,
    currentUrl: "https://www.walmart.com/",
  };
}

function toolOutputFor(toolCall: ToolCall, output: unknown): ToolOutput {
  return {
    callId: toolCall.callId,
    toolName: toolCall.toolName,
    turnId: toolCall.turnId,
    openAIResponseId: toolCall.openAIResponseId,
    output,
  };
}

function registerRecipeCandidate(
  session: ConversationSession,
  manifest: RecipeManifestOutput,
  requirementId: string,
  product: ProductCandidate,
): void {
  const existing = session.recipeManifest?.candidateCoverageState[requirementId];
  session.recipeManifest!.candidateCoverageState[requirementId] = {
    manifestId: manifest.manifestId,
    manifestGeneration: session.recipeManifest!.manifestGeneration,
    requirementId,
    batchId: "batch-test",
    requestId: requirementId,
    candidateIds: [...new Set([...(existing?.candidateIds ?? []), product.candidateId])],
    observedAt: new Date().toISOString(),
    resultStatus: "complete",
    selectedCandidateId: existing?.selectedCandidateId ?? null,
    manifestCartCoverage: existing?.manifestCartCoverage ?? null,
  };
  registerCandidate(session, product, product.title, new Date(), {
    manifestId: manifest.manifestId,
    requirementId,
    originatingRequestId: requirementId,
  });
}

describe("recipe manifest tool and registry", () => {
  it("executes calculate_recipe_manifest internally with no Walmart operation", async () => {
    const fakeClient = new FakeRecipeManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => fakeClient,
    });

    const response = await agent.chat({
      message: "Use exactly this wedding buffet, skip meal review.",
      toolOutputs: [],
    });

    expect(response.status).toBe("completed");
    expect(fakeClient.outputs).toHaveLength(1);
    const output = RecipeManifestOutputSchema.parse(fakeClient.outputs[0]?.[0]?.output);
    expect(output.zeroWriteActions).toBe(true);
    expect(output.checkoutInvoked).toBe(false);
    expect(output.auditStatus).toBe("review_required");
    expect(output.normalizedRecipePlan.every((recipe) => recipe.provenance.type !== "curated")).toBe(
      true,
    );
  });

  it("normalizes compact template references into authoritative recipe-core input", () => {
    expect(calibratedWeddingModelInput.recipes).toHaveLength(23);
    expect(calibratedWeddingModelInput.recipes.every((recipe) => recipe.mode === "template")).toBe(
      true,
    );

    const normalizedInput = normalizeRecipeManifestInput(
      normalizeModelRecipeManifestInput(calibratedWeddingModelInput),
    );

    expect(normalizedInput.densityRegistry).toEqual([]);
    expect(normalizedInput.recipes).toHaveLength(23);
    expect(normalizedInput.recipes.every((recipe) => recipe.provenance.type === "curated")).toBe(
      true,
    );
    expect(
      normalizedInput.recipes.find((recipe) => recipe.recipeId === "barbecue-meatballs")
        ?.components,
    ).toEqual([{ recipeId: "barbecue-sauce", batchesPerBaseYield: 1 }]);
    expect(
      normalizedInput.recipes.find((recipe) => recipe.recipeId === "mini-cupcakes")?.components,
    ).toEqual([{ recipeId: "buttercream", batchesPerBaseYield: 1 }]);
  });

  it("accepts compact recipe templates through the real mocked OpenAI Responses flow", async () => {
    const createRequests: Record<string, unknown>[] = [];
    const rawResponses = [
      rawFunctionCallResponse(
        "resp-manifest-template",
        "call-manifest-template",
        "calculate_recipe_manifest",
        calibratedWeddingModelInput,
      ),
      rawFunctionCallResponse("resp-context", "call-context", "get_walmart_context", {}),
      rawAssistantResponse("resp-final", "Recipe quantities are calculated."),
    ];
    const responsesClient = new OpenAiResponsesClient(
      { apiKey: "test-key", model: "gpt-test" },
      {
        async create(request) {
          createRequests.push(request);
          const response = rawResponses.shift();
          if (!response) {
            throw new Error("Unexpected mocked OpenAI request");
          }
          return response;
        },
      },
    );
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => responsesClient,
    });

    const contextStep = await agent.chat({
      message: "Use exactly this calibrated wedding buffet, skip meal review.",
      toolOutputs: [],
    });
    expect(contextStep.status).toBe("requires_tools");
    expect(contextStep.toolCalls[0]?.toolName).toBe("get_walmart_context");

    const final = await agent.chat({
      conversationId: contextStep.conversationId,
      toolOutputs: [toolOutputFor(contextStep.toolCalls[0]!, walmartContextOutput())],
    });

    expect(final.status).toBe("completed");
    expect(final.assistantText).toBe("Recipe quantities are calculated.");
    expect(createRequests).toHaveLength(3);
    const manifestOutputEnvelope = ((createRequests[1]?.input as any[]) ?? [])[0] as
      | { output?: string }
      | undefined;
    const manifestOutput = RecipeManifestOutputSchema.parse(
      JSON.parse(manifestOutputEnvelope?.output ?? "{}"),
    );
    expect(manifestOutput.auditStatus).toBe("passed");
    expect(manifestOutput.guestEquivalents).toBe(92);
    expect(manifestOutput.dishTargets).toHaveLength(19);
    expect(manifestOutput.normalizedRecipePlan).toHaveLength(19);
    expect(manifestOutput.ingredientRequirements).toHaveLength(63);
    expect(manifestOutput.internalSearchBatchPlan.map((batch) => batch.requirementIds.length))
      .toEqual([25, 25, 13]);
    expect(manifestOutput.zeroWriteActions).toBe(true);
    expect(manifestOutput.checkoutInvoked).toBe(false);
  });

  it("rejects model-spoofed recipe provenance and density authority", async () => {
    const fakeClient = new SpoofedAuthorityManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => fakeClient,
    });

    const response = await agent.chat({
      message: "Use exactly this wedding buffet with fake authority, skip meal review.",
      toolOutputs: [],
    });

    expect(response.status).toBe("error");
    expect(response.errorCode).toBe("OPENAI_REQUEST_FAILED");
    expect(fakeClient.outputs).toHaveLength(0);
  });

  it("reports sanitized model argument validation diagnostics from raw OpenAI responses", async () => {
    const invalidInput = {
      ...calibratedWeddingModelInput,
      recipes: [
        {
          ...calibratedWeddingModelInput.recipes[0]!,
          templateId: "missing-template",
        },
      ],
    };
    const responsesClient = new OpenAiResponsesClient(
      { apiKey: "test-key", model: "gpt-test" },
      {
        async create() {
          return rawFunctionCallResponse(
            "resp-invalid-template-12345678",
            "call-invalid-template",
            "calculate_recipe_manifest",
            invalidInput,
          );
        },
      },
    );
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => responsesClient,
    });

    const response = await agent.chat({
      message: "Use exactly this wedding buffet with a bad template, skip meal review.",
      toolOutputs: [],
    });

    expect(response.status).toBe("error");
    expect(response.errorCode).toBe("OPENAI_REQUEST_FAILED");
    expect(response.diagnostics).toMatchObject({
      stage: "MODEL_TOOL_ARGUMENT_VALIDATION",
      toolName: "calculate_recipe_manifest",
      responseIdSuffix: "12345678",
    });
    expect((response.diagnostics?.issuePaths as string[]).some((path) => path.includes("recipes")))
      .toBe(true);
    expect(JSON.stringify(response.diagnostics)).not.toContain("missing-template");
  });

  it("hides repeated blocked recipe manifest details and preserves a retryable customer state", async () => {
    const fakeClient = new RepeatedBlockedManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => fakeClient,
    });

    const response = await agent.chat({
      message: "Use exactly this broken wedding buffet, skip meal review.",
      toolOutputs: [],
    });

    expect(response.status).toBe("completed");
    expect(response.assistantText).toBe(
      "Your meal plan is saved, but SmartCart couldn't finish the ingredient quantities. Retry.",
    );
    expect(response.errorCode).toBeUndefined();
    expect(response.diagnostics).toMatchObject({
      manifestShoppingReady: false,
    });
    expect(fakeClient.calls).toBe(0);
  });

  it("stops blocked recipe manifest repair without leaking internal revision errors", async () => {
    const fakeClient = new RevisionLimitManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => fakeClient,
    });

    const response = await agent.chat({
      message: "Keep revising this broken wedding buffet, skip meal review.",
      toolOutputs: [],
    });

    expect(response.status).toBe("completed");
    expect(response.assistantText).toBe(
      "Your meal plan is saved, but SmartCart couldn't finish the ingredient quantities. Retry.",
    );
    expect(response.errorCode).toBeUndefined();
    expect(response.diagnostics).toMatchObject({
      manifestShoppingReady: false,
    });
    expect(fakeClient.calls).toBe(0);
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

  it("populates requirement candidate allowlists from manifest-backed batch results", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    const requirementId = manifest.internalSearchBatchPlan[0]!.requirementIds[0]!;
    const product = candidate("cand-allowed", "Allowed product, 16 oz", "16 oz");

    recordRecipeManifestBatchSearch(
      session,
      BatchSearchWalmartProductsInputSchema.parse({
        mode: "recipe_manifest",
        jobId: "recipe-job",
        manifestId: manifest.manifestId,
        requirementIds: [requirementId],
        requests: [
          {
            requestId: requirementId,
            query: "allowed product",
            quantityNeededText: "1 pound",
            preferredPackageText: "16 oz",
            maximumCandidates: 5,
            required: true,
            mealUses: [],
            manifestId: manifest.manifestId,
            requirementId,
          },
        ],
        refresh: false,
      }),
      {
        ...completeBatchOutput([requirementId]),
        storeKey: "store-a",
        fulfillmentMode: "pickup",
        extensionSchemaVersion: "extension-a",
        results: [
          {
            ...completeBatchOutput([requirementId]).results[0]!,
            candidates: [
              {
                ...product,
                localScore: 10,
                localScoreExplanation: "test candidate",
              },
            ],
          },
        ],
        candidateCount: 1,
      },
    );

    expect(session.recipeManifest?.candidateCoverageState[requirementId]).toMatchObject({
      manifestId: manifest.manifestId,
      requirementId,
      candidateIds: ["cand-allowed"],
      resultStatus: "complete",
    });
    expect(
      getFreshRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: session.recipeManifest!.manifestGeneration,
        requirementId,
        candidateId: "cand-allowed",
        storeKey: "store-a",
        fulfillmentMode: "pickup",
        extensionBuild: "extension-a",
      }),
    ).toMatchObject({
      storeKey: "store-a",
      fulfillmentMode: "pickup",
      extensionBuild: "extension-a",
    });
  });

  it("keeps same-product recipe candidate observations separate by requirement and freshness context", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    const shared = candidate("cand-shared", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz");

    registerRecipeCandidate(session, manifest, "req-butter-unsalted", shared);
    registerRecipeCandidate(session, manifest, "req-sugar-granulated", shared);
    recordRecipeCandidateObservation(session, {
      manifestId: manifest.manifestId,
      manifestGeneration: session.recipeManifest!.manifestGeneration,
      requirementId: "req-butter-unsalted",
      candidateId: "cand-shared",
      requestId: "req-butter-unsalted",
      batchId: "batch-test",
      storeKey: "store-a",
      fulfillmentMode: "pickup",
      extensionBuild: "extension-a",
      observedAt: new Date().toISOString(),
      resultStatus: "complete",
    });

    expect(
      getFreshRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: session.recipeManifest!.manifestGeneration,
        requirementId: "req-butter-unsalted",
        candidateId: "cand-shared",
      }).requirementId,
    ).toBe("req-butter-unsalted");
    expect(
      getFreshRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: session.recipeManifest!.manifestGeneration,
        requirementId: "req-sugar-granulated",
        candidateId: "cand-shared",
      }).requirementId,
    ).toBe("req-sugar-granulated");

    expect(() =>
      getFreshRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: session.recipeManifest!.manifestGeneration,
        requirementId: "req-butter-unsalted",
        candidateId: "cand-shared",
        storeKey: "different-store",
      }),
    ).toThrow(/RECIPE_CANDIDATE_STALE/);

    recordRecipeManifestOutput(session, manifest, "turn-b");
    expect(session.recipeManifest?.manifestGeneration).toBe(2);
    expect(() =>
      getFreshRecipeCandidateObservation(session, {
        manifestId: manifest.manifestId,
        manifestGeneration: session.recipeManifest!.manifestGeneration,
        requirementId: "req-butter-unsalted",
        candidateId: "cand-shared",
      }),
    ).toThrow(/RECIPE_CANDIDATE_NOT_ALLOWED/);
  });
});

describe("recipe-backed proposal quantities", () => {
  it("ignores model-supplied package quantity and blocks unsupported multi-quantity cart writes", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerRecipeCandidate(
      session,
      manifest,
      "req-butter-unsalted",
      candidate("cand-butter16", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
    );

    const modelProposal = ModelCartProposalSchema.parse({
      proposalMode: "recipe_manifest",
      manifestId: manifest.manifestId,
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

  it("rejects recipe-backed candidates that are not bound to the exact requirement", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerRecipeCandidate(
      session,
      manifest,
      "req-butter-unsalted",
      candidate("cand-butter16", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
    );
    registerRecipeCandidate(
      session,
      manifest,
      "req-sugar-granulated",
      candidate("cand-sugar4lb", "Great Value Granulated Sugar, 4 lb", "4 lb"),
    );
    registerCandidate(
      session,
      candidate("cand-direct", "Direct candidate, 16 oz", "16 oz"),
      "direct search",
    );
    registerCandidate(
      session,
      candidate("cand-othermanifest", "Other manifest candidate, 16 oz", "16 oz"),
      "other search",
      new Date(),
      {
        manifestId: "manifest-other",
        requirementId: "req-butter-unsalted",
        originatingRequestId: "req-butter-unsalted",
      },
    );
    session.recipeManifest!.candidateCoverageState["req-butter-unsalted"]!.candidateIds.push(
      "cand-othermanifest",
    );

    const base = {
      proposalMode: "recipe_manifest" as const,
      manifestId: manifest.manifestId,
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
          confidence: "high" as const,
          alternativeCandidateIds: [],
        },
      ],
      estimatedSavingsNotes: [],
      warnings: [],
    };

    expect(() =>
      resolveModelCartProposal(
        session,
        ModelCartProposalSchema.parse({
          ...base,
          items: [{ ...base.items[0]!, candidateId: "cand-sugar4lb" }],
        }),
      ),
    ).toThrow(/RECIPE_CANDIDATE_NOT_ALLOWED/);
    expect(() =>
      resolveModelCartProposal(
        session,
        ModelCartProposalSchema.parse({
          ...base,
          items: [{ ...base.items[0]!, candidateId: "cand-direct" }],
        }),
      ),
    ).toThrow(/RECIPE_CANDIDATE_NOT_ALLOWED/);
    expect(() =>
      resolveModelCartProposal(
        session,
        ModelCartProposalSchema.parse({
          ...base,
          items: [{ ...base.items[0]!, candidateId: "cand-othermanifest" }],
        }),
      ),
    ).toThrow(/RECIPE_CANDIDATE_MANIFEST_MISMATCH/);
    expect(() =>
      resolveModelCartProposal(
        session,
        ModelCartProposalSchema.parse({
          ...base,
          items: [{ ...base.items[0]!, alternativeCandidateIds: ["cand-sugar4lb"] }],
        }),
      ),
    ).toThrow(/RECIPE_ALTERNATIVE_NOT_ALLOWED/);
    expect(() =>
      resolveModelCartProposal(
        session,
        ModelCartProposalSchema.parse({
          ...base,
          items: [
            {
              ...base.items[0]!,
              manifestId: null,
              requirementId: null,
            },
          ],
        }),
      ),
    ).toThrow(/RECIPE_MANIFEST_REQUIREMENT_MISMATCH|RECIPE_CANDIDATE_MANIFEST_MISMATCH/);
  });

  it("recalculates coverage when a recipe-backed selected candidate changes", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerRecipeCandidate(
      session,
      manifest,
      "req-butter-unsalted",
      candidate("cand-butter16", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
    );
    registerRecipeCandidate(
      session,
      manifest,
      "req-butter-unsalted",
      candidate("cand-butter4lb", "Great Value Unsalted Butter, 4 lb", "4 lb"),
    );

    const proposal = resolveModelCartProposal(
      session,
      ModelCartProposalSchema.parse({
        proposalMode: "recipe_manifest",
        manifestId: manifest.manifestId,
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

  it("blocks approval for form-incompatible recipe candidates even when they are allowlisted", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerRecipeCandidate(
      session,
      manifest,
      "req-butter-unsalted",
      candidate("cand-salted", "Great Value Salted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
    );

    const proposal = resolveModelCartProposal(
      session,
      ModelCartProposalSchema.parse({
        proposalMode: "recipe_manifest",
        manifestId: manifest.manifestId,
        summary: "Recipe-backed butter proposal.",
        budget: null,
        items: [
          {
            requestId: "req-butter-unsalted",
            requestedItem: "Unsalted butter",
            manifestId: manifest.manifestId,
            requirementId: "req-butter-unsalted",
            candidateId: "cand-salted",
            quantity: null,
            reason: "Returned in search but wrong form.",
            confidence: "medium",
            alternativeCandidateIds: [],
          },
        ],
        estimatedSavingsNotes: [],
        warnings: [],
      }),
    );

    expect(proposal.approvalEligible).toBe(false);
    expect(proposal.items[0]?.approvalBlockingIssues?.join("\n")).toMatch(
      /RECIPE_CANDIDATE_FORM_MISMATCH/,
    );
  });

  it("re-audits edited recipe proposals and ignores client-supplied eligibility fields", () => {
    const store = new ConversationStore();
    const session = store.create();
    const manifest = calculateRecipeManifest(validWeddingRecipeManifestInput);
    recordRecipeManifestOutput(session, manifest, "turn-a");
    registerRecipeCandidate(
      session,
      manifest,
      "req-butter-unsalted",
      candidate("cand-butter16", "Great Value Unsalted Butter, 16 oz Box, 4 Sticks", "16 oz Box, 4 Sticks"),
    );

    const proposal = resolveModelCartProposal(
      session,
      ModelCartProposalSchema.parse({
        proposalMode: "recipe_manifest",
        manifestId: manifest.manifestId,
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
            alternativeCandidateIds: [],
          },
        ],
        estimatedSavingsNotes: [],
        warnings: [],
      }),
    );
    const tampered = resolveEditableCartProposal(session, {
      ...proposal,
      approvalEligible: true,
      quantityAwareWriteRequired: false,
      approvalBlockingIssues: [],
      items: [
        {
          ...proposal.items[0]!,
          quantity: 1,
          calculatedPackageCount: 1,
          minimumPackageCount: 1,
          mathematicallyCovered: true,
          approvalEligible: true,
          currentWriterSupported: true,
          quantityAwareWriteRequired: false,
          approvalBlockingIssues: [],
        },
      ],
    });

    expect(tampered.items[0]?.quantity).toBe(54);
    expect(tampered.items[0]?.calculatedPackageCount).toBe(54);
    expect(tampered.approvalEligible).toBe(false);
    expect(tampered.quantityAwareWriteRequired).toBe(true);
    expect(tampered.approvalBlockingIssues?.join("\n")).toMatch(/not been searched|missing|Quantity-aware/);

    const duplicated = resolveEditableCartProposal(session, {
      ...proposal,
      items: [proposal.items[0]!, proposal.items[0]!],
    });
    expect(duplicated.approvalEligible).toBe(false);
    expect(duplicated.approvalBlockingIssues?.join("\n")).toMatch(/covered more than once/);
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
