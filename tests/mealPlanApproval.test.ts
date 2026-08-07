import type {
  MealPlanDraft,
  MealPlanItem,
  ModelMealPlanDraft,
  ModelRecipeManifestInput,
} from "@smartcart/contracts";
import {
  getToolInputSchema,
  MealPlanApprovalResponseSchema,
  ModelMealPlanDraftSchema,
  SmartCartToolNameSchema,
  type ToolCall,
} from "@smartcart/contracts";
import { createSanitizedSessionReport } from "@smartcart/platform-core";
import { describe, expect, it } from "vitest";
import { SMARTCART_SYSTEM_PROMPT } from "../apps/server/src/agent/smartcartSystemPrompt.v1.js";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import { smartCartToolDefinitions } from "../apps/server/src/openai/toolDefinitions.js";
import {
  OpenAiResponsesClient,
  type OpenAiToolSelection,
  type ResponsesStepResult,
  type ValidatedToolOutputForOpenAI,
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

function modelMealInput(
  meal: MealPlanItem,
  replacesMealId: string | null = null,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    mealId: meal.mealId,
    title: meal.title,
    shortDescription: meal.shortDescription,
    mealType: meal.mealType,
    cuisine: meal.cuisine,
    servings: meal.servings,
    expectedLeftoverServings: meal.expectedLeftoverServings,
    estimatedPrepMinutes: meal.estimatedPrepMinutes,
    estimatedCookMinutes: meal.estimatedCookMinutes,
    difficulty: meal.difficulty,
    keyIngredients: meal.keyIngredients,
    dietaryTags: meal.dietaryTags,
    whyItFits: meal.whyItFits,
    recipeMode: meal.recipeMode,
    templateId: meal.templateId,
    replacesMealId,
    imageAltText: meal.imageAltText,
    visualDescription: meal.visualDescription,
    ...overrides,
  };
}

function modelDraftInput(
  draft: MealPlanDraft,
  meals?: Record<string, unknown>[],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    title: draft.title,
    summary: draft.summary,
    servingContext: draft.servingContext,
    constraintsSummary: draft.constraintsSummary,
    meals: meals ?? draft.meals.map((meal) => modelMealInput(meal, null)),
    ...overrides,
  };
}

const initialModelMealPlanInput = modelDraftInput(mealPlanDraft);

const revisedMealPlanDraft: MealPlanDraft = {
  ...mealPlanDraft,
  planId: "model-reused-plan-id",
  version: 99,
  title: "Weeknight Dinner Plan",
  summary: "A compact plan with the kept chicken dinner and a new vegetarian bowl.",
  servingContext: mealPlanDraft.servingContext,
  constraintsSummary: mealPlanDraft.constraintsSummary,
  status: "approved",
  meals: [
    mealPlanDraft.meals[0]!,
    {
      ...mealPlanDraft.meals[1]!,
      mealId: "vegetarian-rice-bowl",
      title: "Vegetarian Rice Bowl",
      shortDescription: "A vegetable-forward rice bowl with beans and quick toppings.",
      keyIngredients: ["rice", "beans", "vegetables"],
      whyItFits: "It keeps the lighter vegetarian slot while changing the flavor profile.",
      selectionStatus: "keep",
      imageAltText: "Placeholder for vegetarian rice bowl",
      visualDescription: "A colorful rice bowl placeholder.",
    },
  ],
  createdAt: "2099-01-01T00:00:00.000Z",
  updatedAt: "2099-01-01T00:00:00.000Z",
};

const revisedModelMealPlanDraft: ModelMealPlanDraft = ModelMealPlanDraftSchema.parse(
  modelDraftInput(revisedMealPlanDraft, [
    modelMealInput(mealPlanDraft.meals[0]!, null),
    modelMealInput(mealPlanDraft.meals[1]!, "vegetarian-pasta", {
      mealId: "vegetarian-rice-bowl",
      title: "Vegetarian Rice Bowl",
      shortDescription: "A vegetable-forward rice bowl with beans and quick toppings.",
      keyIngredients: ["rice", "beans", "vegetables"],
      whyItFits: "It keeps the lighter vegetarian slot while changing the flavor profile.",
      imageAltText: "Placeholder for vegetarian rice bowl",
      visualDescription: "A colorful rice bowl placeholder.",
    }),
  ]),
);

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

const mismatchedManifestInput: ModelRecipeManifestInput = {
  ...simpleManifestInput,
  planningMetadata: {
    ...simpleManifestInput.planningMetadata,
    planId: "mismatched-plan",
  },
  dishes: [
    {
      ...simpleManifestInput.dishes[0]!,
      dishId: "unapproved-dinner",
      name: "Unapproved Dinner",
    },
  ],
};

class MealPlanOnlyClient {
  public readonly messages: string[] = [];
  public readonly toolSelections: OpenAiToolSelection[] = [];

  public async runUserMessage(
    _turnId: string,
    _message: string,
    _previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.toolSelections.push(toolSelection);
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
  public readonly messages: string[] = [];
  public readonly userToolSelections: OpenAiToolSelection[] = [];
  public readonly toolOutputSelections: OpenAiToolSelection[] = [];

  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    this.previousResponseIds.push(previousResponseId);
    this.userToolSelections.push(toolSelection);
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
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.outputs.push(outputs);
    this.toolOutputSelections.push(toolSelection);
    return {
      responseId: "resp-after-approved-manifest",
      outputItems: [],
      assistantText: "Recipe quantities are calculated after approval.",
      toolCalls: [],
      cartProposal: null,
    };
  }
}

class SilentManifestThenShoppingToolClient extends ApprovedManifestClient {
  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    this.previousResponseIds.push(previousResponseId);
    this.userToolSelections.push(toolSelection);
    if (this.messages.length === 1) {
      return {
        responseId: "resp-approved-manifest",
        outputItems: [],
        assistantText: null,
        toolCalls: [manifestToolCall(turnId)],
        cartProposal: null,
      };
    }
    return {
      responseId: "resp-shopping-recovery",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-context-after-stall",
          toolName: "get_walmart_context",
          arguments: {},
          turnId,
          openAIResponseId: "resp-shopping-recovery",
        },
      ],
      cartProposal: null,
    };
  }

  public async runToolOutputs(
    _turnId: string,
    _previousResponseId: string,
    outputs: ValidatedToolOutputForOpenAI[],
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.outputs.push(outputs);
    this.toolOutputSelections.push(toolSelection);
    return {
      responseId: "resp-after-silent-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [],
      cartProposal: null,
    };
  }
}

class MealPlanRevisionClient {
  public readonly messages: string[] = [];

  public constructor(private readonly draft: ModelMealPlanDraft = revisedModelMealPlanDraft) {}

  public async runUserMessage(
    _turnId: string,
    message: string,
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    return {
      responseId: "resp-revised-meal-plan",
      outputItems: [],
      assistantText: "I regenerated the selected meals.",
      toolCalls: [],
      mealPlanDraft: this.draft,
      cartProposal: null,
      terminalMealPlanCallId: "call-revised-meal-plan",
      terminalMealPlanResponseId: "resp-revised-meal-plan",
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("No tools should run during meal-plan regeneration.");
  }
}

class SequenceMealPlanRevisionClient {
  public readonly messages: string[] = [];
  private index = 0;

  public constructor(private readonly drafts: ModelMealPlanDraft[]) {}

  public async runUserMessage(
    _turnId: string,
    message: string,
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    const draft = this.drafts[Math.min(this.index, this.drafts.length - 1)];
    if (!draft) {
      throw new Error("SequenceMealPlanRevisionClient requires at least one draft.");
    }
    this.index += 1;
    return {
      responseId: `resp-revised-meal-plan-${this.index}`,
      outputItems: [],
      assistantText: "I regenerated the selected meals.",
      toolCalls: [],
      mealPlanDraft: draft,
      cartProposal: null,
      terminalMealPlanCallId: `call-revised-meal-plan-${this.index}`,
      terminalMealPlanResponseId: `resp-revised-meal-plan-${this.index}`,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("No tools should run during meal-plan regeneration.");
  }
}

class MixedThenValidManifestClient extends ApprovedManifestClient {
  public constructor(private readonly deferredToolName: ToolCall["toolName"]) {
    super();
  }

  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    this.previousResponseIds.push(previousResponseId);
    this.userToolSelections.push(toolSelection);
    if (this.messages.length === 1) {
      return {
        responseId: "resp-mixed-manifest",
        outputItems: [],
        assistantText: null,
        toolCalls: [
          manifestToolCall(turnId),
          disallowedToolCall(turnId, this.deferredToolName, "resp-mixed-manifest"),
        ],
        cartProposal: null,
      };
    }
    return {
      responseId: "resp-recovered-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId)],
      cartProposal: null,
    };
  }
}

class MismatchedThenValidManifestClient extends ApprovedManifestClient {
  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    this.previousResponseIds.push(previousResponseId);
    this.userToolSelections.push(toolSelection);
    const input = this.messages.length === 1 ? mismatchedManifestInput : simpleManifestInput;
    return {
      responseId: `resp-manifest-attempt-${this.messages.length}`,
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId, input)],
      cartProposal: null,
    };
  }
}

class AlwaysMismatchedManifestClient extends ApprovedManifestClient {
  public async runUserMessage(
    turnId: string,
    message: string,
    previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    this.previousResponseIds.push(previousResponseId);
    this.userToolSelections.push(toolSelection);
    return {
      responseId: `resp-mismatched-manifest-${this.messages.length}`,
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId, mismatchedManifestInput)],
      cartProposal: null,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("Mismatched manifests should not be accepted.");
  }
}

function presentMealPlanFunctionCallResponse(argumentsValue: Record<string, unknown>) {
  return {
    id: "resp-present-meal-plan-live-shape",
    output: [
      {
        type: "function_call",
        name: "present_meal_plan",
        call_id: "call-present-meal-plan-live-shape",
        arguments: JSON.stringify(argumentsValue),
      },
    ],
  };
}

class ParsedFunctionCallMealPlanClient {
  public readonly parsed: ResponsesStepResult;

  public constructor(argumentsValue: Record<string, unknown> = initialModelMealPlanInput) {
    this.parsed = new OpenAiResponsesClient({
      apiKey: "test-key",
      model: "gpt-test",
    }).parseResponse(presentMealPlanFunctionCallResponse(argumentsValue), "turn-live-shape");
  }

  public async runUserMessage(): Promise<ResponsesStepResult> {
    return this.parsed;
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("No tools should run before meal approval.");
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
    const parsed = getToolInputSchema("present_meal_plan").parse(
      initialModelMealPlanInput,
    ) as ModelMealPlanDraft;
    expect(parsed).not.toHaveProperty("planId");
    expect(parsed.meals[0]?.selectionStatus).toBe("keep");
    const tool = smartCartToolDefinitions.find((definition) => definition.name === "present_meal_plan");
    expect(tool).toBeTruthy();
    expect(tool?.parameters.properties).not.toHaveProperty("planId");
    expect(tool?.parameters.properties).not.toHaveProperty("version");
    expect(tool?.parameters.properties).not.toHaveProperty("status");
    expect(SMARTCART_SYSTEM_PROMPT).toContain("call present_meal_plan");
  });

  it("keeps the present_meal_plan model boundary strict and aligned with the OpenAI fields", () => {
    const tool = smartCartToolDefinitions.find((definition) => definition.name === "present_meal_plan");
    expect(tool).toBeTruthy();
    const draftProperties = Object.keys((tool!.parameters.properties ?? {}) as Record<string, unknown>).sort();
    const mealProperties = Object.keys(
      (((tool!.parameters.properties.meals as any).items.properties ?? {}) as Record<string, unknown>),
    ).sort();

    expect(draftProperties).toEqual([
      "constraintsSummary",
      "meals",
      "servingContext",
      "summary",
      "title",
    ]);
    expect(mealProperties).toEqual([
      "cuisine",
      "dietaryTags",
      "difficulty",
      "estimatedCookMinutes",
      "estimatedPrepMinutes",
      "expectedLeftoverServings",
      "imageAltText",
      "keyIngredients",
      "mealId",
      "mealType",
      "recipeMode",
      "replacesMealId",
      "servings",
      "shortDescription",
      "templateId",
      "title",
      "visualDescription",
      "whyItFits",
    ]);
    expect(ModelMealPlanDraftSchema.safeParse(initialModelMealPlanInput).success).toBe(true);
    expect(getToolInputSchema("present_meal_plan").safeParse(initialModelMealPlanInput).success).toBe(
      true,
    );
  });

  it("accepts null, same-slot, and new-ID replacement meal shapes without leaking model-only fields", () => {
    const runtimeSchema = getToolInputSchema("present_meal_plan");
    const initial = runtimeSchema.parse(initialModelMealPlanInput) as ModelMealPlanDraft;
    expect(initial.meals[0]?.replacesMealId).toBeNull();
    expect(initial.meals[0]).toMatchObject({
      selectionStatus: "keep",
      imagePresentation: "placeholder",
      imageAssetId: null,
    });

    const sameSlot = runtimeSchema.parse(
      modelDraftInput(mealPlanDraft, [
        modelMealInput(mealPlanDraft.meals[0]!, null),
        modelMealInput(mealPlanDraft.meals[1]!, null, {
          title: "Vegetarian Rice Bowl",
          shortDescription: "A changed rice bowl with beans and vegetables.",
          keyIngredients: ["rice", "beans", "vegetables"],
          whyItFits: "It changes the selected replacement slot while keeping the plan practical.",
        }),
      ]),
    ) as ModelMealPlanDraft;
    expect(sameSlot.meals[1]?.mealId).toBe("vegetarian-pasta");
    expect(sameSlot.meals[1]?.replacesMealId).toBeNull();

    const newSlot = runtimeSchema.parse(
      modelDraftInput(mealPlanDraft, [
        modelMealInput(mealPlanDraft.meals[0]!, null),
        modelMealInput(mealPlanDraft.meals[1]!, "vegetarian-pasta", {
          mealId: "black-bean-tacos",
          title: "Black Bean Tacos",
          shortDescription: "A changed taco dinner with black beans and salsa.",
          keyIngredients: ["tortillas", "black beans", "salsa"],
          whyItFits: "It clearly replaces the vegetarian pasta slot.",
        }),
      ]),
    ) as ModelMealPlanDraft;
    expect(newSlot.meals[1]?.mealId).toBe("black-bean-tacos");
    expect(newSlot.meals[1]?.replacesMealId).toBe("vegetarian-pasta");
  });

  it("rejects server-owned and unknown fields at the present_meal_plan model boundary", () => {
    const draftFields = [
      "planId",
      "version",
      "status",
      "createdAt",
      "updatedAt",
      "planHash",
      "unexpectedDraftField",
    ];
    for (const field of draftFields) {
      expect(
        ModelMealPlanDraftSchema.safeParse(modelDraftInput(mealPlanDraft, undefined, { [field]: "x" }))
          .success,
      ).toBe(false);
    }

    const mealFields = [
      "selectionStatus",
      "imagePresentation",
      "imageAssetId",
      "planId",
      "version",
      "status",
      "createdAt",
      "updatedAt",
      "planHash",
      "unexpectedMealField",
    ];
    for (const field of mealFields) {
      expect(
        ModelMealPlanDraftSchema.safeParse(
          modelDraftInput(mealPlanDraft, [
            modelMealInput(mealPlanDraft.meals[0]!, null, { [field]: "x" }),
          ]),
        ).success,
      ).toBe(false);
    }
  });

  it("parses a live-shaped Responses API present_meal_plan function_call", () => {
    const client = new OpenAiResponsesClient({ apiKey: "test-key", model: "gpt-test" });
    const result = client.parseResponse(
      presentMealPlanFunctionCallResponse(initialModelMealPlanInput),
      "turn-live-shape",
    );

    expect(result.terminalMealPlanCallId).toBe("call-present-meal-plan-live-shape");
    expect(result.terminalMealPlanResponseId).toBe("resp-present-meal-plan-live-shape");
    expect(result.toolCalls).toHaveLength(0);
    expect(result.cartProposal).toBeNull();
    expect(result.mealPlanDraft?.meals).toHaveLength(2);
    expect(result.mealPlanDraft?.meals[0]?.replacesMealId).toBeNull();
  });

  it("accepts the live-shaped terminal meal-plan fixture without Walmart work", async () => {
    const fixtureClient = new ParsedFunctionCallMealPlanClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => fixtureClient,
    });

    const response = await agent.chat({
      message: "Plan two simple dinners.",
      toolOutputs: [],
    });

    expect(response.status).toBe("meal_plan_ready");
    expect(response.mealPlanDraft?.meals).toHaveLength(2);
    expect(response.toolCalls).toHaveLength(0);
    expect(response.cartProposal).toBeNull();
    expect(response.diagnostics?.WalmartWorkStartedBeforeMealApproval).toBe(false);
    expect(response.diagnostics?.terminalMealPlanLineageDetached).toBe(true);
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

  it("synchronizes Keep/Replace/Remove selections server-side and makes the old hash stale", async () => {
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const response = await agent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = response.mealPlanDraft!;
    const originalHash = String(response.diagnostics?.mealPlanHash);

    const updated = await agent.updateMealPlanSelections({
      conversationId: response.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: originalHash,
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });

    expect(updated.status).toBe("revising");
    expect(updated.planHash).not.toBe(originalHash);
    expect(updated.mealPlanDraft.meals.map((meal) => meal.selectionStatus)).toEqual([
      "keep",
      "replace",
    ]);
    await expect(
      agent.approveMealPlan({
        conversationId: response.conversationId,
        planId: draft.planId,
        version: draft.version,
        planHash: originalHash,
      }),
    ).rejects.toThrow(/stale/i);
    await expect(
      agent.updateMealPlanSelections({
        conversationId: response.conversationId,
        planId: draft.planId,
        version: draft.version,
        currentPlanHash: updated.planHash,
        selections: [
          { mealId: "chicken-rice", selectionStatus: "keep" },
          { mealId: "unknown-meal", selectionStatus: "remove" },
        ],
      }),
    ).rejects.toThrow(/unknown/i);
    await expect(
      agent.approveMealPlan({
        conversationId: response.conversationId,
        planId: draft.planId,
        version: draft.version,
        planHash: updated.planHash,
      }),
    ).rejects.toThrow(/Replace/i);
  });

  it("excludes removed meals from approval and rejects all-removed plans", async () => {
    const store = new ConversationStore();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const response = await agent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = response.mealPlanDraft!;
    const originalHash = String(response.diagnostics?.mealPlanHash);
    const oneKept = await agent.updateMealPlanSelections({
      conversationId: response.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: originalHash,
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "remove" },
      ],
    });

    const approval = MealPlanApprovalResponseSchema.parse(
      await agent.approveMealPlan({
        conversationId: response.conversationId,
        planId: draft.planId,
        version: draft.version,
        planHash: oneKept.planHash,
      }),
    );
    expect(approval.approvedMealIds).toEqual(["chicken-rice"]);

    const secondAgent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const secondResponse = await secondAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const secondDraft = secondResponse.mealPlanDraft!;
    const allRemoved = await secondAgent.updateMealPlanSelections({
      conversationId: secondResponse.conversationId,
      planId: secondDraft.planId,
      version: secondDraft.version,
      currentPlanHash: String(secondResponse.diagnostics?.mealPlanHash),
      selections: secondDraft.meals.map((meal) => ({
        mealId: meal.mealId,
        selectionStatus: "remove",
      })),
    });
    await expect(
      secondAgent.approveMealPlan({
        conversationId: secondResponse.conversationId,
        planId: secondDraft.planId,
        version: secondDraft.version,
        planHash: allRemoved.planHash,
      }),
    ).rejects.toThrow(/at least one meal|Keep/i);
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
    const draft = mealPlanResponse.mealPlanDraft!;
    const edited = await firstAgent.updateMealPlanSelections({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: planHash,
      selections: draft.meals.map((meal) => ({
        mealId: meal.mealId,
        selectionStatus: meal.mealId === "vegetarian-pasta" ? "remove" : "keep",
      })),
    });

    const approval = MealPlanApprovalResponseSchema.parse(
      await firstAgent.approveMealPlan({
        conversationId: mealPlanResponse.conversationId,
        planId: edited.mealPlanDraft.planId,
        version: edited.mealPlanDraft.version,
        planHash: edited.planHash,
      }),
    );
    expect(approval.status).toBe("approved");
    expect(approval.approvedMealIds).toEqual(["chicken-rice"]);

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
    expect(approvedClient.userToolSelections[0]?.allowedToolNames).toEqual([
      "calculate_recipe_manifest",
    ]);
    expect(approvedClient.toolOutputSelections[0]?.allowedToolNames).toEqual(
      expect.arrayContaining([
        "get_walmart_context",
        "batch_search_walmart_products",
        "revalidate_walmart_candidates",
        "present_cart_proposal",
      ]),
    );
    expect(approvedClient.toolOutputSelections[0]?.allowedToolNames).not.toContain(
      "calculate_recipe_manifest",
    );
  });

  it("marks an all-Keep approval as selection-synchronized by approval confirmation", async () => {
    const store = new ConversationStore();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await agent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;

    await agent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
    });
    const report = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.json.mealPlanApproved).toBe(true);
    expect(report.json.selectedKeepMealIds).toEqual(["chicken-rice", "vegetarian-pasta"]);
    expect(report.json.approvedMealIds).toEqual(["chicken-rice", "vegetarian-pasta"]);
    expect(report.json.mealSelectionSyncSucceeded).toBe(true);
    expect(report.json.selectionSyncSource).toBe("approval_confirmation");
    expect(report.readableSummary).toContain("selections synced: true via approval_confirmation");
  });

  it("regenerates selected meals transactionally with authoritative draft context", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const initial = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = initial.mealPlanDraft!;
    const selected = await firstAgent.updateMealPlanSelections({
      conversationId: initial.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(initial.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });
    const revisionClient = new MealPlanRevisionClient();
    const revisionAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => revisionClient,
    });

    const revised = await revisionAgent.chat({
      conversationId: initial.conversationId,
      message: "Regenerate the selected meals.",
      toolOutputs: [],
    });

    expect(revised.status).toBe("meal_plan_ready");
    expect(revisionClient.messages[0]).toContain("Current meal-plan JSON");
    expect(revisionClient.messages[0]).toContain("vegetarian-pasta");
    expect(revisionClient.messages[0]).toContain("replaceMealIds");
    expect(revised.mealPlanDraft?.version).toBe(draft.version + 1);
    expect(revised.mealPlanDraft?.planId).toBe(draft.planId);
    expect(revised.mealPlanDraft?.createdAt).not.toBe("2099-01-01T00:00:00.000Z");
    expect(revised.mealPlanDraft?.meals.map((meal) => meal.mealId)).toEqual([
      "chicken-rice",
      "vegetarian-pasta",
    ]);
    expect(revised.mealPlanDraft?.meals[0]).toMatchObject(draft.meals[0]!);
    expect(revised.diagnostics?.mealPlanHash).not.toBe(selected.planHash);
  });

  it("accepts a Replace meal returned with the same stable mealId when content changes", async () => {
    const store = new ConversationStore();
    const initialAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const initial = await initialAgent.chat({ message: "Plan dinners.", toolOutputs: [] });
    const selected = await initialAgent.updateMealPlanSelections({
      conversationId: initial.conversationId,
      planId: initial.mealPlanDraft!.planId,
      version: initial.mealPlanDraft!.version,
      currentPlanHash: String(initial.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });
    const sameSlotChanged: ModelMealPlanDraft = {
      title: mealPlanDraft.title,
      summary: "A compact plan with a changed vegetarian dinner.",
      servingContext: mealPlanDraft.servingContext,
      constraintsSummary: mealPlanDraft.constraintsSummary,
      meals: [
        mealPlanDraft.meals[0]!,
        {
          ...mealPlanDraft.meals[1]!,
          title: "Vegetarian Rice Bowl",
          shortDescription: "A changed rice bowl with beans and vegetables.",
          keyIngredients: ["rice", "beans", "vegetables"],
          whyItFits: "It changes the selected replacement slot while keeping the plan practical.",
        },
      ],
    };
    const revisionClient = new SequenceMealPlanRevisionClient([sameSlotChanged]);
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => revisionClient,
    });

    const response = await agent.regenerateMealPlan({
      conversationId: initial.conversationId,
      planId: selected.mealPlanDraft.planId,
      version: selected.mealPlanDraft.version,
      planHash: selected.planHash,
      replaceMealIds: ["vegetarian-pasta"],
      removeMealIds: [],
      operationId: "same-slot-changed",
    });

    expect(response.status).toBe("replacement_ready");
    expect(response.mealPlanDraft.version).toBe(2);
    expect(response.mealPlanDraft.meals.map((meal) => meal.mealId)).toEqual([
      "chicken-rice",
      "vegetarian-pasta",
    ]);
    expect(response.mealPlanDraft.meals[1]?.title).toBe("Vegetarian Rice Bowl");
    expect(response.planHash).not.toBe(selected.planHash);
  });

  it("repairs an unchanged same-ID replacement without exposing validator codes", async () => {
    const store = new ConversationStore();
    const initialAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const initial = await initialAgent.chat({ message: "Plan dinners.", toolOutputs: [] });
    const selected = await initialAgent.updateMealPlanSelections({
      conversationId: initial.conversationId,
      planId: initial.mealPlanDraft!.planId,
      version: initial.mealPlanDraft!.version,
      currentPlanHash: String(initial.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });
    const unchanged: ModelMealPlanDraft = {
      title: mealPlanDraft.title,
      summary: mealPlanDraft.summary,
      servingContext: mealPlanDraft.servingContext,
      constraintsSummary: mealPlanDraft.constraintsSummary,
      meals: mealPlanDraft.meals,
    };
    const repaired: ModelMealPlanDraft = {
      ...unchanged,
      summary: "A repaired plan with a changed vegetarian dinner.",
      meals: [
        mealPlanDraft.meals[0]!,
        {
          ...mealPlanDraft.meals[1]!,
          title: "Bean and Vegetable Tacos",
          shortDescription: "A changed taco dinner with beans and vegetables.",
          keyIngredients: ["tortillas", "beans", "vegetables"],
          whyItFits: "It replaces the selected slot with a distinct vegetarian dinner.",
        },
      ],
    };
    const revisionClient = new SequenceMealPlanRevisionClient([unchanged, repaired]);
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => revisionClient,
    });

    const response = await agent.regenerateMealPlan({
      conversationId: initial.conversationId,
      planId: selected.mealPlanDraft.planId,
      version: selected.mealPlanDraft.version,
      planHash: selected.planHash,
      replaceMealIds: ["vegetarian-pasta"],
      removeMealIds: [],
      operationId: "repair-unchanged",
    });

    expect(response.status).toBe("replacement_ready");
    expect(response.repaired).toBe(true);
    expect(revisionClient.messages).toHaveLength(2);
    expect(revisionClient.messages[1]).toContain("MEAL_PLAN_REPLACEMENT_UNCHANGED");
    expect(JSON.stringify(response)).not.toContain("MEAL_PLAN_REPLACEMENT_UNCHANGED");
  });

  it("accepts new ID plus replacesMealId and normalizes to the stable slot", async () => {
    const store = new ConversationStore();
    const initialAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const initial = await initialAgent.chat({ message: "Plan dinners.", toolOutputs: [] });
    const selected = await initialAgent.updateMealPlanSelections({
      conversationId: initial.conversationId,
      planId: initial.mealPlanDraft!.planId,
      version: initial.mealPlanDraft!.version,
      currentPlanHash: String(initial.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });
    const newIdReplacement: ModelMealPlanDraft = {
      title: mealPlanDraft.title,
      summary: "A compact plan with a replacement linked to the prior slot.",
      servingContext: mealPlanDraft.servingContext,
      constraintsSummary: mealPlanDraft.constraintsSummary,
      meals: [
        mealPlanDraft.meals[0]!,
        {
          ...mealPlanDraft.meals[1]!,
          mealId: "black-bean-tacos",
          replacesMealId: "vegetarian-pasta",
          title: "Black Bean Tacos",
          shortDescription: "A changed taco dinner with black beans and salsa.",
          keyIngredients: ["tortillas", "black beans", "salsa"],
          whyItFits: "It clearly replaces the vegetarian pasta slot.",
        },
      ],
    };
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new SequenceMealPlanRevisionClient([newIdReplacement]),
    });

    const response = await agent.regenerateMealPlan({
      conversationId: initial.conversationId,
      planId: selected.mealPlanDraft.planId,
      version: selected.mealPlanDraft.version,
      planHash: selected.planHash,
      replaceMealIds: ["vegetarian-pasta"],
      removeMealIds: [],
      operationId: "new-id-replaces",
    });

    expect(response.status).toBe("replacement_ready");
    expect(response.mealPlanDraft.meals.map((meal) => meal.mealId)).toEqual([
      "chicken-rice",
      "vegetarian-pasta",
    ]);
    expect(response.mealPlanDraft.meals[1]?.title).toBe("Black Bean Tacos");
  });

  it("keeps the previous plan after a failed repair and reports the latest operation separately", async () => {
    const store = new ConversationStore();
    const initialAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const initial = await initialAgent.chat({ message: "Plan dinners.", toolOutputs: [] });
    const selected = await initialAgent.updateMealPlanSelections({
      conversationId: initial.conversationId,
      planId: initial.mealPlanDraft!.planId,
      version: initial.mealPlanDraft!.version,
      currentPlanHash: String(initial.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });
    const invalid: ModelMealPlanDraft = {
      title: mealPlanDraft.title,
      summary: mealPlanDraft.summary,
      servingContext: mealPlanDraft.servingContext,
      constraintsSummary: mealPlanDraft.constraintsSummary,
      meals: mealPlanDraft.meals,
    };
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new SequenceMealPlanRevisionClient([invalid, invalid]),
    });

    const response = await agent.regenerateMealPlan({
      conversationId: initial.conversationId,
      planId: selected.mealPlanDraft.planId,
      version: selected.mealPlanDraft.version,
      planHash: selected.planHash,
      replaceMealIds: ["vegetarian-pasta"],
      removeMealIds: [],
      operationId: "failed-repair",
    });
    const report = agent.createSessionReport({
      conversationId: initial.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("kept_previous");
    expect(response.retryable).toBe(true);
    expect(response.message).toBe("Your current meal plan was kept. Choose another replacement or retry.");
    expect(response.message).not.toMatch(/[A-Z0-9_]{8,}/);
    expect(response.planHash).toBe(selected.planHash);
    expect(report.json.mealPlanRevisionStatus).toBe("update_failed");
    expect(report.json.currentMealPlanVersion).toBe(1);
    expect(report.json.mealPlanCanceled).toBe(false);
  });

  it("rejects invalid model revisions and preserves the previous meal plan", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const initial = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = initial.mealPlanDraft!;
    const selected = await firstAgent.updateMealPlanSelections({
      conversationId: initial.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(initial.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "replace" },
      ],
    });
    const invalidDraft: MealPlanDraft = {
      ...revisedMealPlanDraft,
      meals: [
        {
          ...revisedMealPlanDraft.meals[0]!,
          title: "Changed Kept Chicken",
        },
        revisedMealPlanDraft.meals[1]!,
      ],
    };
    const revisionAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanRevisionClient(invalidDraft),
    });

    const response = await revisionAgent.chat({
      conversationId: initial.conversationId,
      message: "Regenerate the selected meals.",
      toolOutputs: [],
    });
    const report = revisionAgent.createSessionReport({
      conversationId: initial.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("error");
    expect(response.error).toContain("previous meal plan was kept");
    expect(report.json.activeMealPlanHashSuffix).toBe(selected.planHash.slice(-8));
    expect(report.json.mealPlanRevisionStatus).toBe("update_failed");
    expect(report.json.currentMealPlanVersion).toBe(draft.version);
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
    expect(report.json.approvedMealIds).toEqual(["user-supplied-meals"]);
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

  it("blocks calculate_recipe_manifest without approval even when wording misses intent classification", async () => {
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => new PrematureManifestClient(),
    });

    const response = await agent.chat({
      message: "Food ideas please.",
      toolOutputs: [],
    });

    expect(response.status).toBe("error");
    expect(response.errorCode).toBe("INVALID_REQUEST");
    expect(response.diagnostics?.blockedToolName).toBe("calculate_recipe_manifest");
  });

  it("exposes only meal-plan drafting tools before approval", async () => {
    const client = new MealPlanOnlyClient();
    const agent = new SmartCartAgent(testConfig, {
      responsesClientFactory: () => client,
    });

    const response = await agent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });

    expect(response.status).toBe("meal_plan_ready");
    expect(client.toolSelections[0]?.allowedToolNames).toEqual(["present_meal_plan"]);
  });

  it("recovers when the model mixes calculate_recipe_manifest with get_walmart_context", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const edited = await firstAgent.updateMealPlanSelections({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "remove" },
      ],
    });
    await firstAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: edited.planHash,
    });

    const mixedClient = new MixedThenValidManifestClient("get_walmart_context");
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => mixedClient,
    });
    const response = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Build the proposal from the approved meals.",
      toolOutputs: [],
    });
    const report = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("completed");
    expect(response.error).toBeUndefined();
    expect(mixedClient.outputs).toHaveLength(1);
    expect(mixedClient.previousResponseIds).toEqual([null, null]);
    expect(mixedClient.messages[1]).toContain("Return exactly one calculate_recipe_manifest");
    expect(report.json.mixedPhaseStepDetected).toBe(true);
    expect(report.json.mixedPhaseRecoverySucceeded).toBe(true);
    expect(report.json.deferredToolNames).toEqual(["get_walmart_context"]);
    expect(report.json.manifestBuildAttempts).toBe(1);
    expect(report.json.WalmartWorkStartedBeforeMealApproval).toBe(false);
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
  });

  it("continues shopping resolution when the model silently stops after manifest acceptance", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const edited = await firstAgent.updateMealPlanSelections({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "remove" },
      ],
    });
    await firstAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: edited.planHash,
    });

    const stallingClient = new SilentManifestThenShoppingToolClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => stallingClient,
    });
    const response = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Build the proposal from the approved meals.",
      toolOutputs: [],
    });
    const report = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("requires_tools");
    expect(response.toolCalls).toHaveLength(1);
    expect(response.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(stallingClient.messages[1]).toContain("hidden shopping-phase continuation");
    expect(stallingClient.userToolSelections[1]?.allowedToolNames).toContain("get_walmart_context");
    expect(stallingClient.userToolSelections[1]?.allowedToolNames).not.toContain("calculate_recipe_manifest");
    expect(report.json.manifestBuildSucceeded).toBe(true);
    expect(report.json.shoppingPhaseRecoveryAttempts).toBe(1);
    expect(report.json.shoppingPhaseRecoverySucceeded).toBe(true);
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
  });

  it("recovers when the model mixes calculate_recipe_manifest with batch_search_walmart_products", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const edited = await firstAgent.updateMealPlanSelections({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "remove" },
      ],
    });
    await firstAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: edited.planHash,
    });

    const mixedClient = new MixedThenValidManifestClient("batch_search_walmart_products");
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => mixedClient,
    });
    const response = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Build the proposal from the approved meals.",
      toolOutputs: [],
    });
    const report = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("completed");
    expect(mixedClient.outputs).toHaveLength(1);
    expect(report.json.mixedPhaseStepDetected).toBe(true);
    expect(report.json.mixedPhaseRecoverySucceeded).toBe(true);
    expect(report.json.deferredToolNames).toEqual(["batch_search_walmart_products"]);
  });

  it("repairs a first manifest that renamed approved meal IDs without leaking the mismatch", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const edited = await firstAgent.updateMealPlanSelections({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "remove" },
      ],
    });
    await firstAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: edited.planHash,
    });

    const repairClient = new MismatchedThenValidManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => repairClient,
    });
    const response = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Build the proposal from the approved meals.",
      toolOutputs: [],
    });
    const report = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("completed");
    expect(JSON.stringify(response)).not.toContain("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
    expect(repairClient.messages[1]).toContain("Use each approved mealId");
    expect(report.json.approvedMealsMatchManifest).toBe(true);
    expect(report.json.manifestMealIds).toEqual(["chicken-rice"]);
    expect(report.json.manifestBuildAttempts).toBe(2);
    expect(report.json.manifestRepairAttempts).toBe(1);
    expect(report.json.manifestBuildSucceeded).toBe(true);
  });

  it("preserves the approved meal plan and returns a safe retry message after repair budget exhaustion", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const edited = await firstAgent.updateMealPlanSelections({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      currentPlanHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
      selections: [
        { mealId: "chicken-rice", selectionStatus: "keep" },
        { mealId: "vegetarian-pasta", selectionStatus: "remove" },
      ],
    });
    await firstAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: edited.planHash,
    });

    const failingClient = new AlwaysMismatchedManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => failingClient,
    });
    const response = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Build the proposal from the approved meals.",
      toolOutputs: [],
    });
    const report = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(response.status).toBe("completed");
    expect(response.assistantText).toContain("SmartCart saved your approved meal plan");
    expect(JSON.stringify(response)).not.toMatch(/RECIPE_MANIFEST_REQUIREMENT_MISMATCH|MODEL_TOOL|INVALID_REQUEST/);
    expect(failingClient.outputs).toHaveLength(0);
    expect(report.json.mealPlanApproved).toBe(true);
    expect(report.json.approvedMealIds).toEqual(["chicken-rice"]);
    expect(report.json.manifestId).toBeNull();
    expect(report.json.manifestBuildSucceeded).toBe(false);
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
  });

  it("canceling a meal plan clears the gate and permits later direct shopping", async () => {
    const store = new ConversationStore();
    const firstAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new MealPlanOnlyClient(),
    });
    const mealPlanResponse = await firstAgent.chat({
      message: "Plan dinners for this week.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const canceled = await firstAgent.cancelMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
    });
    expect(canceled.status).toBe("superseded");

    const directAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new DirectShoppingClient(),
    });
    const response = await directAgent.chat({
      conversationId: mealPlanResponse.conversationId,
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
      activeMealPlanHashSuffix: "def456",
      mealPlanRevisionStatus: "replacement_ready",
      priorMealPlanVersion: 1,
      currentMealPlanVersion: 2,
      selectedKeepMealIds: ["chicken-rice"],
      selectedReplaceMealIds: ["vegetarian-pasta"],
      selectedRemoveMealIds: ["fish-tacos"],
      mealSelectionSyncSucceeded: true,
      mealPlanRevisionAttempted: true,
      mealPlanRevisionSucceeded: true,
      preservedMealCount: 1,
      replacedMealCount: 1,
      removedMealCount: 1,
      mealPlanCanceled: false,
      approvalBlockedReason: null,
      approvedMealIds: ["chicken-rice", "vegetarian-rice-bowl"],
      manifestMealIds: ["chicken-rice", "vegetarian-rice-bowl"],
      approvedMealsMatchManifest: true,
      WalmartWorkStartedBeforeMealApproval: false,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(report.json.manifestRevisionAttempted).toBe(true);
    expect(report.json.manifestRevisionSucceeded).toBe(true);
    expect(report.json.reusedRequirementCount).toBe(5);
    expect(report.json.addedRequirementLabels).toEqual(["Fresh broccoli"]);
    expect(report.json.removedRequirementLabels).toEqual(["Fresh green beans"]);
    expect(report.json.mealPlanRevisionStatus).toBe("replacement_ready");
    expect(report.json.replacedMealCount).toBe(1);
    expect(report.json.removedMealCount).toBe(1);
    expect(report.json.approvedMealsMatchManifest).toBe(true);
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

function manifestToolCall(
  turnId: string,
  input: ModelRecipeManifestInput = simpleManifestInput,
): ToolCall {
  return {
    callId: "call-manifest",
    toolName: "calculate_recipe_manifest",
    arguments: input as unknown as Record<string, unknown>,
    turnId,
    openAIResponseId: "resp-manifest",
  };
}

function disallowedToolCall(
  turnId: string,
  toolName: ToolCall["toolName"],
  responseId: string,
): ToolCall {
  return {
    callId: `call-${toolName}`,
    toolName,
    arguments: {},
    turnId,
    openAIResponseId: responseId,
  };
}
