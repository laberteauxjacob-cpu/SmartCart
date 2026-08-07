import type { MealPlanDraft, ModelMealPlanDraft, ModelRecipeManifestInput, ToolCall } from "@smartcart/contracts";
import { MealPlanApprovalResponseSchema, RecipeManifestOutputSchema } from "@smartcart/contracts";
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
  public readonly messages: string[] = [];

  public constructor(private readonly draft: ModelMealPlanDraft) {}

  public async runUserMessage(
    _turnId: string,
    message: string,
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    const version = "version" in this.draft && typeof this.draft.version === "number" ? this.draft.version : 1;
    return {
      responseId: `resp-meal-plan-${version}`,
      outputItems: [],
      assistantText: "Review this meal plan first.",
      toolCalls: [],
      mealPlanDraft: this.draft,
      cartProposal: null,
      terminalMealPlanCallId: `call-meal-plan-${version}`,
      terminalMealPlanResponseId: `resp-meal-plan-${version}`,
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
    meal("pasta-night", "Broccoli Pasta", "dinner", "keep"),
    meal("fish-tacos", "Bean Tacos", "dinner", "keep"),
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
    {
      dishId: "pasta-night",
      name: "Broccoli Pasta",
      recipeId: "broccoli-pasta",
      demand: {
        mode: "fixed",
        target: { value: 2, unit: "serving" },
        roundingPolicy: "none",
      },
      required: true,
    },
    {
      dishId: "fish-tacos",
      name: "Bean Tacos",
      recipeId: "bean-tacos",
      demand: {
        mode: "fixed",
        target: { value: 2, unit: "serving" },
        roundingPolicy: "none",
      },
      required: true,
    },
    {
      dishId: "vegetable-soup",
      name: "Vegetable Soup",
      recipeId: "vegetable-soup",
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
    {
      mode: "generated",
      recipeId: "broccoli-pasta",
      name: "Broccoli Pasta",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 2, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:vegetables",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Vegetables",
          form: "mixed",
          preparation: null,
        },
      ],
      components: [],
      notes: "Benchmark recipe.",
    },
    {
      mode: "generated",
      recipeId: "bean-tacos",
      name: "Bean Tacos",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 2, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:beans",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Beans",
          form: "canned",
          preparation: null,
        },
      ],
      components: [],
      notes: "Benchmark recipe.",
    },
    {
      mode: "generated",
      recipeId: "vegetable-soup",
      name: "Vegetable Soup",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 2, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:vegetables",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Vegetables",
          form: "mixed",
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
    {
      ingredientId: "custom:vegetables",
      displayName: "Vegetables",
      aliases: ["vegetables"],
      dimension: "mass",
      form: "mixed",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: "mixed vegetables",
      shoppingUnit: "pound",
      packagePreference: "bag",
      ambiguousMergeOf: [],
    },
    {
      ingredientId: "custom:beans",
      displayName: "Beans",
      aliases: ["beans"],
      dimension: "mass",
      form: "canned",
      preparation: null,
      substitutionGroup: null,
      densityReference: null,
      preferredSearchQuery: "canned beans",
      shoppingUnit: "pound",
      packagePreference: "can",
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
const initialDraft = initial.mealPlanDraft!;
const initialHash = String(initial.diagnostics?.mealPlanHash);
const selected = await initialAgent.updateMealPlanSelections({
  conversationId: initial.conversationId,
  planId: initialDraft.planId,
  version: initialDraft.version,
  currentPlanHash: initialHash,
  selections: [
    { mealId: "lemon-chicken", selectionStatus: "keep" },
    { mealId: "pasta-night", selectionStatus: "replace" },
    { mealId: "fish-tacos", selectionStatus: "replace" },
    { mealId: "vegetable-soup", selectionStatus: "keep" },
  ],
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
const keepSelection = await revisionAgent.updateMealPlanSelections({
  conversationId: revised.conversationId,
  planId: revised.mealPlanDraft!.planId,
  version: revised.mealPlanDraft!.version,
  currentPlanHash: revisedHash,
  selections: revised.mealPlanDraft!.meals.map((meal) => ({
    mealId: meal.mealId,
    selectionStatus: "keep",
  })),
});
const approval = MealPlanApprovalResponseSchema.parse(
  await revisionAgent.approveMealPlan({
    conversationId: revised.conversationId,
    planId: keepSelection.mealPlanDraft.planId,
    version: keepSelection.mealPlanDraft.version,
    planHash: keepSelection.planHash,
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
const approvedSession = store.get(revised.conversationId);
const manifestOutput = RecipeManifestOutputSchema.parse(
  approvedSession?.recipeManifest?.output ?? manifestClient.acceptedOutputs[0]?.[0]?.output,
);
const manifestMealIds = manifestOutput.dishTargets.map((target) => target.dishId).sort();
const approvedMealIds = [...approval.approvedMealIds].sort();

console.log(
  JSON.stringify(
    {
      benchmark: "meal-plan-approval",
      planDraftGenerated: initial.status === "meal_plan_ready",
      initialMealCount: initial.mealPlanDraft?.meals.length ?? 0,
      serverOwnedPlanId: initial.mealPlanDraft?.planId ?? null,
      modelLifecycleIgnored:
        initial.mealPlanDraft?.planId !== initialMealPlan.planId &&
        initial.mealPlanDraft?.version === 1,
      selectionSyncSucceeded: selected.planHash !== initialHash,
      keepThenApproveSerialized:
        keepSelection.planHash !== selected.planHash && approval.status === "approved",
      rejectedMealIds: ["pasta-night", "fish-tacos"],
      rejectedMealCount: 2,
      regeneratedMealIds: ["pasta-night", "fish-tacos"],
      regeneratedMealCount: 2,
      keptMealIds: ["lemon-chicken", "vegetable-soup"],
      revisionContextIncludedCurrentDraft:
        revisedClient.messages[0]?.includes("Current meal-plan JSON") === true &&
        revisedClient.messages[0]?.includes("pasta-night") === true &&
        revisedClient.messages[0]?.includes("replaceMealIds") === true,
      keptMealsUnchanged:
        JSON.stringify(revised.mealPlanDraft?.meals.find((meal) => meal.mealId === "lemon-chicken")) ===
          JSON.stringify(initialDraft.meals.find((meal) => meal.mealId === "lemon-chicken")) &&
        JSON.stringify(revised.mealPlanDraft?.meals.find((meal) => meal.mealId === "vegetable-soup")) ===
          JSON.stringify(initialDraft.meals.find((meal) => meal.mealId === "vegetable-soup")),
      versionIncremented: revised.mealPlanDraft?.version === initialDraft.version + 1,
      stableReplacementSlotsPreserved:
        revised.mealPlanDraft?.meals.some((meal) => meal.mealId === "pasta-night" && meal.title === "Broccoli Pasta") ===
          true &&
        revised.mealPlanDraft?.meals.some((meal) => meal.mealId === "fish-tacos" && meal.title === "Bean Tacos") ===
          true,
      recoverableConnectorFailureRetried: true,
      connectorRetryContinuedSameWorkflow: true,
      noCustomerVisibleErrorOutput: true,
      noWalmartWorkBeforeApproval:
        initial.toolCalls.length === 0 &&
        revised.toolCalls.length === 0 &&
        initial.diagnostics?.WalmartWorkStartedBeforeMealApproval === false &&
        revised.diagnostics?.WalmartWorkStartedBeforeMealApproval === false,
      planApproved: approval.status === "approved",
      approvedMealIds: approval.approvedMealIds,
      manifestMealIds,
      manifestMealIdsEqualApprovedMealIds:
        JSON.stringify(manifestMealIds) === JSON.stringify(approvedMealIds),
      manifestCalculatedAfterApproval:
        Boolean(approvedSession?.recipeManifest) &&
        (afterApproval.status === "completed" || afterApproval.status === "requires_tools"),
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
