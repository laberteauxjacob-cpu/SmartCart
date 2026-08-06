import type { MealPlanDraft, ModelRecipeManifestInput } from "@smartcart/contracts";
import {
  getToolInputSchema,
  MealPlanApprovalResponseSchema,
  SmartCartToolNameSchema,
  type ToolCall,
} from "@smartcart/contracts";
import { createSanitizedSessionReport } from "@smartcart/platform-core";
import { describe, expect, it } from "vitest";
import { SMARTCART_SYSTEM_PROMPT } from "../apps/server/src/agent/smartcartSystemPrompt.v1.js";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import { smartCartToolDefinitions } from "../apps/server/src/openai/toolDefinitions.js";
import type {
  ResponsesStepResult,
  ValidatedToolOutputForOpenAI,
} from "../apps/server/src/openai/openaiResponsesClient.js";
import { ConversationStore } from "../apps/server/src/sessions/conversationStore.js";

const testConfig: SmartCartConfig = {
  openAiApiKey: "test-key",
  openAiModel: "gpt-test",
  port: 4317,
  allowedOrigin: "chrome-extension://test",
  approvalSecret: "meal-plan-test-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

const mealPlanDraft: MealPlanDraft = {
  planId: "weeknight-plan",
  version: 1,
  title: "Weeknight Dinner Plan",
  summary: "A compact plan with one quick chicken dinner and one vegetarian pasta.",
  servingContext: "Four dinners for two adults.",
  constraintsSummary: "Keep prep moderate and reuse ingredients.",
  status: "draft",
  meals: [
    {
      mealId: "chicken-rice",
      title: "Lemon Chicken and Rice",
      shortDescription: "A simple skillet dinner with lemon, rice, and green vegetables.",
      mealType: "dinner",
      cuisine: "American",
      servings: 2,
      expectedLeftoverServings: 1,
      estimatedPrepMinutes: 15,
      estimatedCookMinutes: 30,
      difficulty: "easy",
      keyIngredients: ["chicken breast", "rice", "lemon"],
      dietaryTags: [],
      whyItFits: "It is quick, familiar, and uses flexible staple ingredients.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Placeholder for lemon chicken and rice",
      visualDescription: "A bright skillet-style dinner placeholder.",
    },
    {
      mealId: "vegetarian-pasta",
      title: "Broccoli Pasta",
      shortDescription: "A vegetable-forward pasta dinner with broccoli and Parmesan.",
      mealType: "dinner",
      cuisine: "Italian",
      servings: 2,
      expectedLeftoverServings: 0,
      estimatedPrepMinutes: 10,
      estimatedCookMinutes: 20,
      difficulty: "easy",
      keyIngredients: ["pasta", "broccoli", "Parmesan"],
      dietaryTags: ["vegetarian"],
      whyItFits: "It gives the plan one lighter vegetarian dinner.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Placeholder for broccoli pasta",
      visualDescription: "A green vegetable pasta placeholder.",
    },
  ],
  createdAt: "2026-08-06T00:00:00.000Z",
  updatedAt: "2026-08-06T00:00:00.000Z",
};

const simpleManifestInput: ModelRecipeManifestInput = {
  planningMetadata: {
    planId: "weeknight-plan",
    title: "Weeknight Dinner Plan",
    eventType: "weekly_dinners",
  },
  audienceSegments: [
    {
      segmentId: "adults",
      label: "Adults",
      count: 2,
      servingMultiplier: 1,
    },
  ],
  serviceGroups: [],
  dishes: [
    {
      dishId: "chicken-rice",
      name: "Lemon Chicken and Rice",
      recipeId: "lemon-chicken-rice",
      demand: {
        mode: "fixed",
        target: { value: 2, unit: "serving" },
        roundingPolicy: "none",
      },
      required: true,
    },
  ],
  recipes: [
    {
      mode: "generated",
      recipeId: "lemon-chicken-rice",
      name: "Lemon Chicken and Rice",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 2, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:chicken-breast",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Chicken breast",
          form: "boneless skinless",
          preparation: null,
        },
      ],
      components: [],
      notes: "Minimal deterministic test recipe.",
    },
  ],
  pantryInventory: [],
  customIngredients: [
    {
      ingredientId: "custom:chicken-breast",
      displayName: "Chicken breast",
      aliases: ["chicken breast"],
      dimension: "mass",
      form: "boneless skinless",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: "boneless skinless chicken breast",
      shoppingUnit: "pound",
      packagePreference: "family pack",
      ambiguousMergeOf: [],
    },
  ],
};

class MealPlanOnlyClient {
  public async runUserMessage(): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-meal-plan",
      outputItems: [],
      assistantText: "Review this meal plan first.",
      toolCalls: [],
      mealPlanDraft,
      cartProposal: null,
      terminalMealPlanCallId: "call-meal-plan",
      terminalMealPlanResponseId: "resp-meal-plan",
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("No tools should run before meal approval.");
  }
}

class PrematureManifestClient {
  public async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-premature-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId)],
      cartProposal: null,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("Premature manifest output should not be requested.");
  }
}

class ApprovedManifestClient {
  public readonly outputs: ValidatedToolOutputForOpenAI[][] = [];
  public previousResponseIds: Array<string | null> = [];

  public async runUserMessage(
    turnId: string,
    _message: string,
    previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    this.previousResponseIds.push(previousResponseId);
    return {
      responseId: "resp-approved-manifest",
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
      responseId: "resp-after-approved-manifest",
      outputItems: [],
      assistantText: "Recipe quantities are calculated after approval.",
      toolCalls: [],
      cartProposal: null,
    };
  }
}

class DirectShoppingClient {
  public async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-direct",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-context",
          toolName: "get_walmart_context",
          arguments: {},
          turnId,
          openAIResponseId: "resp-direct",
        },
      ],
      cartProposal: null,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-direct-final",
      outputItems: [],
      assistantText: "Direct shopping can continue.",
      toolCalls: [],
      cartProposal: null,
    };
  }
}

describe("meal-plan approval workflow", () => {
  it("exposes present_meal_plan in contracts and OpenAI tool definitions", () => {
    expect(SmartCartToolNameSchema.parse("present_meal_plan")).toBe("present_meal_plan");
    expect((getToolInputSchema("present_meal_plan").parse(mealPlanDraft) as MealPlanDraft).planId).toBe(
      "weeknight-plan",
    );
    expect(smartCartToolDefinitions.some((tool) => tool.name === "present_meal_plan")).toBe(true);
    expect(SMARTCART_SYSTEM_PROMPT).toContain("call present_meal_plan");
  });

  it("returns meal_plan_ready and performs no Walmart work before approval", async () => {
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });

    const response = await agent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });

    expect(response.status).toBe("meal_plan_ready");
    expect(response.mealPlanDraft?.meals).toHaveLength(2);
    expect(response.toolCalls).toHaveLength(0);
    expect(response.cartProposal).toBeNull();
    expect(response.diagnostics?.WalmartWorkStartedBeforeMealApproval).toBe(false);
  });

  it("blocks recipe manifest calculation until the meal plan is approved", async () => {
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => new PrematureManifestClient(),
    });

    const response = await agent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });

    expect(response.status).toBe("error");
    expect(response.errorCode).toBe("INVALID_REQUEST");
    expect(response.diagnostics?.blockedToolName).toBe("calculate_recipe_manifest");
    expect(response.diagnostics?.WalmartWorkStartedBeforeMealApproval).toBe(false);
  });

  it("approves a meal plan by hash and then permits calculate_recipe_manifest", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const planHash = String(mealPlanResponse.diagnostics?.mealPlanHash);

    const approval = MealPlanApprovalResponseSchema.parse(
      firstAgent.approveMealPlan({
        conversationId: mealPlanResponse.conversationId,
        planId: mealPlanDraft.planId,
        version: mealPlanDraft.version,
        planHash,
      }),
    );
    expect(approval.status).toBe("approved");

    const approvedClient = new ApprovedManifestClient();
    const agentWithApprovedClient = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => approvedClient,
    });
    const final = await agentWithApprovedClient.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Build the proposal from the approved meals.",
      toolOutputs: [],
    });

    expect(final.status).toBe("completed");
    expect(approvedClient.outputs).toHaveLength(1);
    expect(approvedClient.previousResponseIds).toEqual([null]);
  });

  it("creates an internally approved plan when exact meals explicitly skip review", async () => {
    const approvedClient = new ApprovedManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => approvedClient,
    });

    const response = await agent.chat({
      message: "Use exactly these meals: lemon chicken and rice. Skip meal review and begin shopping now.",
      toolOutputs: [],
    });
    const report = agent.createSessionReport({
      conversationId: response.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("completed");
    expect(report.json.mealPlanApproved).toBe(true);
    expect(report.json.proposedMealCount).toBe(1);
    expect(report.json.WalmartWorkStartedBeforeMealApproval).toBe(false);
  });

  it("does not force meal-plan review for direct grocery requests", async () => {
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => new DirectShoppingClient(),
    });

    const response = await agent.chat({
      message: "Add bread and eggs to my cart.",
      toolOutputs: [],
    });

    expect(response.status).toBe("requires_tools");
    expect(response.toolCalls[0]?.toolName).toBe("get_walmart_context");
  });

  it("reports durable manifest revision and meal-plan fields consistently", () => {
    const report = createSanitizedSessionReport({
      buildIdentity,
      backendBuildIdentity: buildIdentity,
      mode: "test",
      generatedAt: "2026-08-06T00:00:00.000Z",
      manifestSummary: {
        title: "Broccoli revision",
        requirementCount: 6,
        dishCount: 2,
        recipeCount: 2,
        internalBatchSizes: [6],
        unresolvedRequirementIds: [],
      },
      browserTelemetry: {
        overallRequirements: 1,
        completedRequirements: 1,
        terminalFailures: 0,
        totalAttempts: 1,
        poisonedAttempts: 0,
        retryCount: 0,
        challengeCount: 0,
        cooldownCount: 0,
        pauseCount: 0,
        attemptedRequirements: [
          {
            requestId: "req-broccoli",
            label: "Fresh broccoli",
            status: "complete",
            attemptCount: 1,
            diagnostic: null,
            timingMs: 1200,
          },
        ],
        failedRequirements: [],
        progressTimeline: [],
      },
      proposalRevisionStatus: "replacement_ready",
      priorProposalPreserved: true,
      priorManifestId: "manifest-before",
      revisedManifestId: "manifest-after",
      manifestRevisionAttempted: true,
      manifestRevisionSucceeded: true,
      reusedRequirementCount: 5,
      addedRequirementLabels: ["Fresh broccoli"],
      removedRequirementLabels: ["Fresh green beans"],
      proposalCreated: true,
      proposalResponseReturned: true,
      proposalUiAcknowledged: true,
      proposalDelivered: true,
      mealPlanStatus: "approved",
      mealPlanVersion: 2,
      proposedMealCount: 6,
      keptMealCount: 5,
      regeneratedMealCount: 1,
      mealPlanApproved: true,
      approvalHashSuffix: "abc123",
      WalmartWorkStartedBeforeMealApproval: false,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.json.manifestRevisionAttempted).toBe(true);
    expect(report.json.manifestRevisionSucceeded).toBe(true);
    expect(report.json.reusedRequirementCount).toBe(5);
    expect(report.json.addedRequirementLabels).toEqual(["Fresh broccoli"]);
    expect(report.json.removedRequirementLabels).toEqual(["Fresh green beans"]);
    expect(report.json.browserBroadSearchAttempts).toBe(1);
    expect(report.json.WalmartWorkStartedBeforeMealApproval).toBe(false);
    expect(report.readableSummary).toContain("manifest revision manifest-before -> manifest-after");
    expect(report.readableSummary).toContain("Walmart before approval: false");
  });
});

const buildIdentity = {
  commit: "baecbdc",
  buildTime: "2026-08-06T00:00:00.000Z",
  extensionVersion: "0.1.1",
  buildMode: "test",
};

function manifestToolCall(turnId: string): ToolCall {
  return {
    callId: "call-manifest",
    toolName: "calculate_recipe_manifest",
    arguments: simpleManifestInput as unknown as Record<string, unknown>,
    turnId,
    openAIResponseId: "resp-manifest",
  };
}
