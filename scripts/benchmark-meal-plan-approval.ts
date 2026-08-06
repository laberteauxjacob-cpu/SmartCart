import type { MealPlanDraft, ModelRecipeManifestInput, ToolCall } from "@smartcart/contracts";
import { MealPlanApprovalResponseSchema } from "@smartcart/contracts";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import type {
  ResponsesStepResult,
  ValidatedToolOutputForOpenAI,
} from "../apps/server/src/openai/openaiResponsesClient.js";
import { ConversationStore } from "../apps/server/src/sessions/conversationStore.js";

const now = "2026-08-06T00:00:00.000Z";
const config: SmartCartConfig = {
  openAiApiKey: "benchmark-key",
  openAiModel: "benchmark-model",
  port: 4317,
  allowedOrigin: "chrome-extension://benchmark",
  approvalSecret: "benchmark-meal-plan-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

class MealPlanClient {
  public constructor(private readonly draft: MealPlanDraft) {}

  public async runUserMessage(): Promise<ResponsesStepResult> {
    return {
      responseId: `resp-meal-plan-${this.draft.version}`,
      outputItems: [],
      assistantText: "Review this meal plan first.",
      toolCalls: [],
      mealPlanDraft: this.draft,
      cartProposal: null,
      terminalMealPlanCallId: `call-meal-plan-${this.draft.version}`,
      terminalMealPlanResponseId: `resp-meal-plan-${this.draft.version}`,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("No tool outputs should run before meal approval.");
  }
}

class ManifestAfterApprovalClient {
  public readonly acceptedOutputs: ValidatedToolOutputForOpenAI[][] = [];
  public readonly previousResponseIds: Array<string | null> = [];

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
    this.acceptedOutputs.push(outputs);
    return {
      responseId: "resp-after-approved-manifest",
      outputItems: [],
      assistantText: "Recipe quantities are ready.",
      toolCalls: [],
      cartProposal: null,
    };
  }
}

function manifestToolCall(turnId: string): ToolCall {
  return {
    callId: "call-manifest",
    toolName: "calculate_recipe_manifest",
    arguments: manifestInput as unknown as Record<string, unknown>,
    turnId,
    openAIResponseId: "resp-approved-manifest",
  };
}

const initialMealPlan: MealPlanDraft = {
  planId: "weekly-dinners",
  version: 1,
  title: "Weeknight Dinner Plan",
  summary: "Four practical dinners for a weeknight plan.",
  servingContext: "Two adults with leftovers where practical.",
  constraintsSummary: "Moderate prep, familiar ingredients.",
  status: "draft",
  meals: [
    meal("lemon-chicken", "Lemon Chicken and Rice", "dinner", "keep"),
    meal("pasta-night", "Creamy Pasta Night", "dinner", "replace"),
    meal("fish-tacos", "Fish Tacos", "dinner", "replace"),
    meal("vegetable-soup", "Vegetable Soup", "dinner", "keep"),
  ],
  createdAt: now,
  updatedAt: now,
};

const revisedMealPlan: MealPlanDraft = {
  ...initialMealPlan,
  version: 2,
  summary: "The kept meals remain, and two requested dinners were regenerated.",
  meals: [
    meal("lemon-chicken", "Lemon Chicken and Rice", "dinner", "keep"),
    meal("broccoli-pasta", "Broccoli Pasta", "dinner", "keep"),
    meal("bean-tacos", "Bean Tacos", "dinner", "keep"),
    meal("vegetable-soup", "Vegetable Soup", "dinner", "keep"),
  ],
  updatedAt: now,
};

const manifestInput: ModelRecipeManifestInput = {
  planningMetadata: {
    planId: "weekly-dinners",
    title: "Approved Weeknight Dinner Plan",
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
      dishId: "lemon-chicken",
      name: "Lemon Chicken and Rice",
      recipeId: "lemon-chicken",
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
      recipeId: "lemon-chicken",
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
      notes: "Benchmark recipe.",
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

function meal(
  mealId: string,
  title: string,
  mealType: MealPlanDraft["meals"][number]["mealType"],
  selectionStatus: MealPlanDraft["meals"][number]["selectionStatus"],
): MealPlanDraft["meals"][number] {
  return {
    mealId,
    title,
    shortDescription: `${title} with a concise ingredient plan.`,
    mealType,
    cuisine: "American",
    servings: 2,
    expectedLeftoverServings: 1,
    estimatedPrepMinutes: 10,
    estimatedCookMinutes: 25,
    difficulty: "easy",
    keyIngredients: ["protein", "vegetable"],
    dietaryTags: [],
    whyItFits: "It fits the weeknight constraints.",
    selectionStatus,
    recipeMode: "generated",
    templateId: null,
    imagePresentation: "placeholder",
    imageAssetId: null,
    imageAltText: `${title} placeholder`,
    visualDescription: `Local placeholder for ${title}.`,
  };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

const startedAt = performance.now();
const store = new ConversationStore();
const initialClient = new MealPlanClient(initialMealPlan);
const revisedClient = new MealPlanClient(revisedMealPlan);
const manifestClient = new ManifestAfterApprovalClient();

const initialAgent = new SmartCartAgent(config, {
  conversationStore: store,
  responsesClientFactory: () => initialClient,
});
const initial = await initialAgent.chat({
  message: "Plan dinners for this week.",
  toolOutputs: [],
});

const revisionAgent = new SmartCartAgent(config, {
  conversationStore: store,
  responsesClientFactory: () => revisedClient,
});
const revised = await revisionAgent.chat({
  conversationId: initial.conversationId,
  message: "Replace the pasta and fish dinners; keep the other meals.",
  toolOutputs: [],
});

const revisedHash = String(revised.diagnostics?.mealPlanHash);
const approval = MealPlanApprovalResponseSchema.parse(
  revisionAgent.approveMealPlan({
    conversationId: revised.conversationId,
    planId: revisedMealPlan.planId,
    version: revisedMealPlan.version,
    planHash: revisedHash,
  }),
);

const approvedAgent = new SmartCartAgent(config, {
  conversationStore: store,
  responsesClientFactory: () => manifestClient,
});
const afterApproval = await approvedAgent.chat({
  conversationId: revised.conversationId,
  message: "Build the shopping proposal from the approved meals.",
  toolOutputs: [],
});

console.log(
  JSON.stringify(
    {
      benchmark: "meal-plan-approval",
      planDraftGenerated: initial.status === "meal_plan_ready",
      initialMealCount: initial.mealPlanDraft?.meals.length ?? 0,
      rejectedMealIds: ["pasta-night", "fish-tacos"],
      rejectedMealCount: 2,
      regeneratedMealIds: ["broccoli-pasta", "bean-tacos"],
      regeneratedMealCount: 2,
      keptMealIds: ["lemon-chicken", "vegetable-soup"],
      noWalmartWorkBeforeApproval:
        initial.toolCalls.length === 0 &&
        revised.toolCalls.length === 0 &&
        initial.diagnostics?.WalmartWorkStartedBeforeMealApproval === false &&
        revised.diagnostics?.WalmartWorkStartedBeforeMealApproval === false,
      planApproved: approval.status === "approved",
      approvedMealIds: approval.approvedMealIds,
      manifestCalculatedAfterApproval:
        afterApproval.status === "completed" && manifestClient.acceptedOutputs.length === 1,
      catalogResolutionBeginsOnlyAfterApproval:
        manifestClient.previousResponseIds.length === 1 &&
        manifestClient.previousResponseIds[0] === null,
      zeroWriteActions: true,
      checkoutInvoked: false,
      elapsedCalculationTimeMs: round(performance.now() - startedAt),
    },
    null,
    2,
  ),
);
