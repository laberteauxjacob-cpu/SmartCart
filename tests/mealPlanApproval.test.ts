import type {
  MealPlanDraft,
  MealPlanItem,
  ModelMealPlanDraft,
  ModelRecipeManifestInput,
} from "@smartcart/contracts";
import {
  parseBatchSearchExecutionInput,
  RevalidateWalmartCandidatesInputSchema,
  getToolInputSchema,
  MealPlanApprovalResponseSchema,
  ModelMealPlanDraftSchema,
  SmartCartToolNameSchema,
  toCanonicalBatchSearchInput,
  type BatchSearchWalmartProductsInput,
  type BatchSearchWalmartProductsOutput,
  type ProductCandidate,
  type RevalidateWalmartCandidatesInput,
  type RevalidateWalmartCandidatesOutput,
  type RetailerContext,
  type ToolCall,
  type ToolOutput,
  type WalmartStoreSnapshot,
} from "@smartcart/contracts";
import {
  InMemoryCatalogRepository,
  productionCandidateProviders,
  type CatalogResolution,
  type ProductFamily,
  type ResolveCatalogRequirementsInput,
  type ResolveCatalogRequirementsOutput,
  type RetailerOffer,
  type StoreOfferObservation,
} from "@smartcart/catalog-core";
import { createSanitizedSessionReport } from "@smartcart/platform-core";
import {
  calculateRecipeManifest,
  type RecipeManifestOutput,
} from "@smartcart/recipe-core";
import { describe, expect, it } from "vitest";
import { SMARTCART_SYSTEM_PROMPT } from "../apps/server/src/agent/smartcartSystemPrompt.v1.js";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import { normalizeModelRecipeManifestInput } from "../apps/server/src/agent/recipeManifestNormalizer.js";
import {
  canonicalRequirementsFromManifest,
  type CatalogResolutionService,
  type RecipeCatalogResolutionResult,
} from "../apps/server/src/catalog/catalogResolutionService.js";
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

const ownerThreeMealDraft: MealPlanDraft = {
  planId: "owner-three-dinner-plan",
  version: 1,
  title: "Affordable Dinners With Leftovers",
  summary: "Three easy dinners for two adults with leftovers.",
  servingContext: "Two adults, with leftovers from each dinner.",
  constraintsSummary:
    "No fish, pork, or beans. Pantry already has rice, oil, salt, pepper, and common spices.",
  status: "draft",
  meals: [
    {
      mealId: "dinner-chicken-fajita-rice-bowls",
      title: "Chicken Fajita Rice Bowls",
      shortDescription: "Chicken thighs with peppers, onion, yogurt, lime, and pantry rice.",
      mealType: "dinner",
      cuisine: "Tex-Mex",
      servings: 4,
      expectedLeftoverServings: 2,
      estimatedPrepMinutes: 15,
      estimatedCookMinutes: 25,
      difficulty: "easy",
      keyIngredients: [
        "boneless chicken thighs",
        "bell peppers",
        "yellow onion",
        "pantry rice",
        "plain Greek yogurt",
        "lime",
      ],
      dietaryTags: [],
      whyItFits: "It is affordable, easy, and uses pantry rice.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Chicken fajita rice bowls",
      visualDescription: "A bowl-style chicken dinner.",
    },
    {
      mealId: "dinner-turkey-spinach-baked-ziti",
      title: "Turkey & Spinach Baked Ziti",
      shortDescription: "Baked ziti with ground turkey, spinach, marinara, and mozzarella.",
      mealType: "dinner",
      cuisine: "Italian-American",
      servings: 4,
      expectedLeftoverServings: 2,
      estimatedPrepMinutes: 20,
      estimatedCookMinutes: 35,
      difficulty: "easy",
      keyIngredients: [
        "ziti",
        "ground turkey",
        "marinara sauce",
        "baby spinach",
        "mozzarella",
        "yellow onion",
      ],
      dietaryTags: [],
      whyItFits: "It stretches protein and creates leftovers.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Turkey spinach baked ziti",
      visualDescription: "A baked pasta dinner.",
    },
    {
      mealId: "dinner-sheet-pan-chicken-potatoes-broccoli",
      title: "Sheet-Pan Chicken, Potatoes & Broccoli",
      shortDescription: "Chicken thighs with potatoes, broccoli, onion, and lemon.",
      mealType: "dinner",
      cuisine: "American",
      servings: 4,
      expectedLeftoverServings: 2,
      estimatedPrepMinutes: 15,
      estimatedCookMinutes: 35,
      difficulty: "easy",
      keyIngredients: ["chicken thighs", "potatoes", "broccoli", "yellow onion", "lemon"],
      dietaryTags: [],
      whyItFits: "It keeps cleanup simple and uses affordable ingredients.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Sheet pan chicken potatoes broccoli",
      visualDescription: "A sheet-pan chicken dinner.",
    },
  ],
  createdAt: "2026-08-06T00:00:00.000Z",
  updatedAt: "2026-08-06T00:00:00.000Z",
};

const ownerModelMealPlanInput = modelDraftInput(ownerThreeMealDraft);

const ownerBlockedManifestInput: ModelRecipeManifestInput = {
  planningMetadata: {
    planId: "owner-three-dinner-plan",
    title: "Affordable Dinners With Leftovers",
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
  dishes: ownerThreeMealDraft.meals.map((meal) => ({
    dishId: meal.mealId,
    name: meal.title,
    recipeId: `${meal.mealId}-recipe`,
    demand: {
      mode: "fixed",
      target: { value: 4, unit: "serving" },
      roundingPolicy: "none",
    },
    required: true,
  })),
  recipes: [
    {
      mode: "generated",
      recipeId: "dinner-chicken-fajita-rice-bowls-recipe",
      name: "Chicken Fajita Rice Bowls",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 4, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:boneless-chicken-thighs",
          quantity: { value: 1.5, unit: "pound" },
          required: true,
          displayName: "Boneless chicken thighs",
          form: "boneless",
          preparation: null,
        },
        {
          ingredientId: "custom:bell-peppers",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Bell peppers",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "onions-yellow",
          quantity: { value: 0.5, unit: "pound" },
          required: true,
          displayName: "Yellow onion",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "custom:rice",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Rice",
          form: "dry",
          preparation: null,
        },
        {
          ingredientId: "custom:plain-greek-yogurt",
          quantity: { value: 8, unit: "ounce" },
          required: true,
          displayName: "Plain Greek yogurt",
          form: "plain",
          preparation: null,
        },
        {
          ingredientId: "lime-juice",
          quantity: { value: 0.125, unit: "quart" },
          required: true,
          displayName: "Lime",
          form: null,
          preparation: null,
        },
        {
          ingredientId: "kosher-salt",
          quantity: { value: 0.02, unit: "pound" },
          required: true,
          displayName: "Kosher salt",
          form: "kosher",
          preparation: null,
        },
      ],
      components: [],
      notes: "Owner failure fixture: pantry rice and salt appear as ingredients.",
    },
    {
      mode: "generated",
      recipeId: "dinner-turkey-spinach-baked-ziti-recipe",
      name: "Turkey & Spinach Baked Ziti",
      category: "casserole",
      confidence: "medium",
      baseYield: { value: 4, unit: "serving" },
      ingredients: [
        {
          ingredientId: "pasta-ziti",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Ziti pasta",
          form: "dry",
          preparation: null,
        },
        {
          ingredientId: "custom:marinara-sauce",
          quantity: { value: 1, unit: "quart" },
          required: true,
          displayName: "Marinara sauce",
          form: "jarred",
          preparation: null,
        },
        {
          ingredientId: "mozzarella-shredded",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Shredded mozzarella",
          form: "shredded",
          preparation: null,
        },
        {
          ingredientId: "parmesan-grated",
          quantity: { value: 0.25, unit: "pound" },
          required: true,
          displayName: "Grated Parmesan",
          form: "grated",
          preparation: null,
        },
        {
          ingredientId: "garlic",
          quantity: { value: 0.1, unit: "pound" },
          required: true,
          displayName: "Garlic",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "tomatoes-crushed-canned",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Crushed tomatoes",
          form: "canned",
          preparation: null,
        },
      ],
      components: [],
      notes:
        "Owner failure fixture: this intentionally omits ground turkey and baby spinach.",
    },
    {
      mode: "generated",
      recipeId: "dinner-sheet-pan-chicken-potatoes-broccoli-recipe",
      name: "Sheet-Pan Chicken, Potatoes & Broccoli",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 4, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:boneless-chicken-thighs",
          quantity: { value: 1.5, unit: "pound" },
          required: true,
          displayName: "Boneless chicken thighs",
          form: "boneless",
          preparation: null,
        },
        {
          ingredientId: "potatoes-russet",
          quantity: { value: 2, unit: "pound" },
          required: true,
          displayName: "Russet potatoes",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "custom:broccoli",
          quantity: { value: 1.25, unit: "pound" },
          required: true,
          displayName: "Broccoli",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "onions-yellow",
          quantity: { value: 0.5, unit: "pound" },
          required: true,
          displayName: "Yellow onion",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "lemon-juice",
          quantity: { value: 0.125, unit: "quart" },
          required: true,
          displayName: "Lemon",
          form: null,
          preparation: null,
        },
        {
          ingredientId: "kosher-salt",
          quantity: { value: 0.02, unit: "pound" },
          required: true,
          displayName: "Kosher salt",
          form: "kosher",
          preparation: null,
        },
        {
          ingredientId: "custom:black-pepper",
          quantity: { value: 0.5, unit: "ounce" },
          required: true,
          displayName: "Black pepper",
          form: "ground",
          preparation: null,
        },
      ],
      components: [],
      notes: "Owner failure fixture: pantry pepper appears as an ingredient.",
    },
  ],
  pantryInventory: [],
  customIngredients: [
    ownerCustomIngredient("custom:boneless-chicken-thighs", "Boneless chicken thighs", "mass", "boneless", "pound", "family pack"),
    ownerCustomIngredient("custom:bell-peppers", "Bell peppers", "mass", "fresh", "pound", "bag or each"),
    ownerCustomIngredient("custom:rice", "Rice", "mass", "dry", "pound", "bag"),
    ownerCustomIngredient("custom:plain-greek-yogurt", "Plain Greek yogurt", "mass", "plain", "ounce", "tub"),
    ownerCustomIngredient("custom:marinara-sauce", "Marinara sauce", "volume", "jarred", "quart", "jar"),
    ownerCustomIngredient("custom:broccoli", "Broccoli", "mass", "fresh", "pound", "crowns"),
    ownerCustomIngredient("custom:black-pepper", "Black pepper", "mass", "ground", "ounce", "jar"),
  ],
};

const liveSmokeMealDraft: MealPlanDraft = {
  planId: "live-smoke-three-dinner-plan",
  version: 1,
  title: "Affordable Dinners With Leftovers",
  summary: "Three easy dinners for two adults with leftovers.",
  servingContext: "Two adults, with leftovers from each dinner.",
  constraintsSummary:
    "No fish, pork, or beans. Pantry already has rice, oil, salt, pepper, and common spices.",
  status: "draft",
  meals: [
    {
      mealId: "herb-chicken-green-beans",
      title: "Herb Chicken & Green Beans",
      shortDescription: "Chicken with green beans, lemon, and pantry seasonings.",
      mealType: "dinner",
      cuisine: "American",
      servings: 4,
      expectedLeftoverServings: 2,
      estimatedPrepMinutes: 15,
      estimatedCookMinutes: 30,
      difficulty: "easy",
      keyIngredients: ["chicken thighs", "green beans", "lemon", "common spices"],
      dietaryTags: [],
      whyItFits: "It is affordable and uses pantry seasonings.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Herb chicken green beans",
      visualDescription: "A simple chicken and green bean dinner.",
    },
    {
      mealId: "turkey-baked-ziti",
      title: "Turkey Baked Ziti",
      shortDescription: "Baked ziti with ground turkey, marinara, and melted cheese.",
      mealType: "dinner",
      cuisine: "Italian-American",
      servings: 4,
      expectedLeftoverServings: 2,
      estimatedPrepMinutes: 15,
      estimatedCookMinutes: 35,
      difficulty: "easy",
      keyIngredients: ["ziti or penne", "ground turkey", "marinara sauce", "mozzarella"],
      dietaryTags: [],
      whyItFits: "It stretches protein into leftovers.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Turkey baked ziti",
      visualDescription: "A baked pasta dinner.",
    },
    {
      mealId: "chicken-veggie-fried-rice",
      title: "Chicken and Veggie Fried Rice",
      shortDescription: "Quick skillet fried rice with chicken, eggs, frozen mixed vegetables, and pantry seasonings.",
      mealType: "dinner",
      cuisine: "Asian-inspired",
      servings: 4,
      expectedLeftoverServings: 2,
      estimatedPrepMinutes: 10,
      estimatedCookMinutes: 20,
      difficulty: "easy",
      keyIngredients: [
        "rice from pantry",
        "chicken thighs",
        "eggs",
        "frozen mixed vegetables",
        "soy sauce",
        "black pepper",
      ],
      dietaryTags: [],
      whyItFits: "It uses pantry rice and seasonings, relies on economical frozen vegetables, and comes together quickly.",
      selectionStatus: "keep",
      recipeMode: "generated",
      templateId: null,
      imagePresentation: "placeholder",
      imageAssetId: null,
      imageAltText: "Chicken veggie fried rice",
      visualDescription: "A skillet fried rice dinner.",
    },
  ],
  createdAt: "2026-08-07T00:00:00.000Z",
  updatedAt: "2026-08-07T00:00:00.000Z",
};

const liveSmokeModelMealPlanInput = modelDraftInput(liveSmokeMealDraft);

const liveSmokeBlockedManifestInput: ModelRecipeManifestInput = {
  planningMetadata: {
    planId: "live-smoke-three-dinner-plan",
    title: "Affordable Dinners With Leftovers",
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
  serviceGroups: [
    {
      groupId: "unused-dinner-group",
      label: "Unused dinner group",
      audienceSegmentIds: ["adults"],
      servingsPerGuestEquivalent: 1,
      bufferPercent: 0,
    },
  ],
  dishes: liveSmokeMealDraft.meals.map((meal) => ({
    dishId: meal.mealId,
    name: meal.title,
    recipeId: `recipe-${meal.mealId}`,
    demand: {
      mode: "fixed",
      target: { value: 4, unit: "serving" },
      roundingPolicy: "none",
    },
    required: true,
  })),
  recipes: [
    {
      mode: "generated",
      recipeId: "recipe-herb-chicken-green-beans",
      name: "Herb Chicken & Green Beans",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 4, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:boneless-chicken-thighs",
          quantity: { value: 1.5, unit: "pound" },
          required: true,
          displayName: "Boneless chicken thighs",
          form: "boneless",
          preparation: null,
        },
        {
          ingredientId: "custom:green-beans",
          quantity: { value: 1.25, unit: "pound" },
          required: true,
          displayName: "Green beans",
          form: "fresh",
          preparation: null,
        },
        {
          ingredientId: "lemon-juice",
          quantity: { value: 0.125, unit: "quart" },
          required: true,
          displayName: "Lemon",
          form: null,
          preparation: null,
        },
      ],
      components: [],
      notes: "Live smoke fixture recipe.",
    },
    {
      mode: "generated",
      recipeId: "recipe-turkey-baked-ziti",
      name: "Turkey Baked Ziti",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 4, unit: "serving" },
      ingredients: [
        {
          ingredientId: "pasta-ziti",
          quantity: { value: 0.75, unit: "pound" },
          required: true,
          displayName: "Ziti pasta",
          form: "dry",
          preparation: null,
        },
        {
          ingredientId: "custom:ground-turkey",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Ground turkey",
          form: "ground",
          preparation: null,
        },
        {
          ingredientId: "custom:marinara-sauce",
          quantity: { value: 0.75, unit: "quart" },
          required: true,
          displayName: "Marinara sauce",
          form: "jarred",
          preparation: null,
        },
        {
          ingredientId: "mozzarella-shredded",
          quantity: { value: 0.5, unit: "pound" },
          required: true,
          displayName: "Shredded mozzarella",
          form: "shredded",
          preparation: null,
        },
      ],
      components: [],
      notes: "Live smoke fixture recipe.",
    },
    {
      mode: "generated",
      recipeId: "recipe-chicken-veggie-fried-rice",
      name: "Chicken and Veggie Fried Rice",
      category: "custom",
      confidence: "medium",
      baseYield: { value: 4, unit: "serving" },
      ingredients: [
        {
          ingredientId: "custom:rice",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Rice",
          form: "dry",
          preparation: null,
        },
        {
          ingredientId: "custom:boneless-chicken-thighs",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Boneless chicken thighs",
          form: "boneless",
          preparation: null,
        },
        {
          ingredientId: "eggs-whole",
          quantity: { value: 4, unit: "each" },
          required: true,
          displayName: "Whole eggs",
          form: null,
          preparation: null,
        },
        {
          ingredientId: "custom:frozen-mixed-vegetables",
          quantity: { value: 1, unit: "pound" },
          required: true,
          displayName: "Frozen mixed vegetables",
          form: "frozen",
          preparation: null,
        },
        {
          ingredientId: "custom:soy-sauce",
          quantity: { value: 0.25, unit: "cup" },
          required: true,
          displayName: "Soy sauce",
          form: null,
          preparation: null,
        },
        {
          ingredientId: "custom:black-pepper",
          quantity: { value: 0.5, unit: "teaspoon" },
          required: true,
          displayName: "Black pepper",
          form: "ground",
          preparation: null,
        },
      ],
      components: [],
      notes: "Live smoke fixture recipe intentionally includes pantry pepper as volume.",
    },
  ],
  pantryInventory: [],
  customIngredients: [
    ownerCustomIngredient("custom:boneless-chicken-thighs", "Boneless chicken thighs", "mass", "boneless", "pound", "family pack"),
    ownerCustomIngredient("custom:green-beans", "Green beans", "mass", "fresh", "pound", "bag"),
    ownerCustomIngredient("custom:ground-turkey", "Ground turkey", "mass", "ground", "pound", "1 lb package"),
    ownerCustomIngredient("custom:marinara-sauce", "Marinara sauce", "volume", "jarred", "quart", "jar"),
    ownerCustomIngredient("custom:rice", "Rice", "mass", "dry", "pound", "bag"),
    ownerCustomIngredient("custom:frozen-mixed-vegetables", "Frozen mixed vegetables", "mass", "frozen", "pound", "bag"),
    ownerCustomIngredient("custom:soy-sauce", "Soy sauce", "volume", null, "quart", "bottle"),
    ownerCustomIngredient("custom:black-pepper", "Black pepper", "mass", "ground", "ounce", "jar"),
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

class OwnerMealPlanClient {
  public readonly toolSelections: OpenAiToolSelection[] = [];

  public async runUserMessage(
    _turnId: string,
    _message: string,
    _previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.toolSelections.push(toolSelection);
    return {
      responseId: "resp-owner-meal-plan",
      outputItems: [],
      assistantText: "Review these meals first.",
      toolCalls: [],
      mealPlanDraft: ModelMealPlanDraftSchema.parse(ownerModelMealPlanInput),
      cartProposal: null,
      terminalMealPlanCallId: "call-owner-meal-plan",
      terminalMealPlanResponseId: "resp-owner-meal-plan",
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("Owner meal plan should not run tools before approval.");
  }
}

class OwnerBlockedManifestClient {
  public readonly messages: string[] = [];
  public readonly userToolSelections: OpenAiToolSelection[] = [];

  public async runUserMessage(
    turnId: string,
    message: string,
    _previousResponseId: string | null,
    toolSelection: OpenAiToolSelection = {},
  ): Promise<ResponsesStepResult> {
    this.messages.push(message);
    this.userToolSelections.push(toolSelection);
    return {
      responseId: "resp-owner-blocked-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId, ownerBlockedManifestInput)],
      cartProposal: null,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("The deterministic scheduler should take over after manifest acceptance.");
  }
}

class LiveSmokeMealPlanClient {
  public async runUserMessage(): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-live-smoke-meal-plan",
      outputItems: [],
      assistantText: "Review these meals first.",
      toolCalls: [],
      mealPlanDraft: ModelMealPlanDraftSchema.parse(liveSmokeModelMealPlanInput),
      cartProposal: null,
      terminalMealPlanCallId: "call-live-smoke-meal-plan",
      terminalMealPlanResponseId: "resp-live-smoke-meal-plan",
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("Live smoke meal plan should not run tools before approval.");
  }
}

class LiveSmokeBlockedManifestClient {
  public async runUserMessage(turnId: string): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-live-smoke-blocked-manifest",
      outputItems: [],
      assistantText: null,
      toolCalls: [manifestToolCall(turnId, liveSmokeBlockedManifestInput)],
      cartProposal: null,
    };
  }

  public async runToolOutputs(): Promise<ResponsesStepResult> {
    throw new Error("The deterministic scheduler should take over after live smoke manifest acceptance.");
  }
}

class OwnerPipelineCatalogService implements CatalogResolutionService {
  readonly repository = new InMemoryCatalogRepository();
  readonly productionProviders = productionCandidateProviders();
  readonly resolveInputs: Array<{ broadLiveSearchBudget?: number; attemptedBroad: string[] }> = [];
  readonly revalidationInputs: RevalidateWalmartCandidatesInput[] = [];
  readonly batchInputs: BatchSearchWalmartProductsInput[] = [];
  readonly revalidatedRequirementIds = new Set<string>();
  readonly searchedRequirementIds = new Set<string>();
  private targetedRequirementIds: Set<string> | null = null;

  resolveCatalogRequirements(
    _input: ResolveCatalogRequirementsInput,
  ): Promise<ResolveCatalogRequirementsOutput> {
    throw new Error("OwnerPipelineCatalogService does not resolve direct catalog requirements.");
  }

  async resolveRecipeManifest(input: {
    conversationId: string;
    manifest: RecipeManifestOutput;
    broadLiveSearchBudget?: number;
    broadLiveSearchAttemptedRequirementIds?: readonly string[];
    store: WalmartStoreSnapshot | null;
  }): Promise<RecipeCatalogResolutionResult> {
    this.resolveInputs.push({
      ...(input.broadLiveSearchBudget === undefined
        ? {}
        : { broadLiveSearchBudget: input.broadLiveSearchBudget }),
      attemptedBroad: [...(input.broadLiveSearchAttemptedRequirementIds ?? [])],
    });
    return this.makeResolutionResult(
      input.conversationId,
      input.manifest,
      input.store?.normalizedStoreKey ?? "mesa",
      input.broadLiveSearchBudget ?? 16,
    );
  }

  async ingestBatchSearchOutput(
    input: BatchSearchWalmartProductsInput,
    output: BatchSearchWalmartProductsOutput,
  ): Promise<number> {
    this.batchInputs.push(input);
    for (const result of output.results) {
      if (result.status === "complete") {
        this.searchedRequirementIds.add(result.requestId);
      }
    }
    return output.results.filter((result) => result.status === "complete").length;
  }

  async ingestRevalidationOutput(
    input: RevalidateWalmartCandidatesInput,
    output: RevalidateWalmartCandidatesOutput,
  ): Promise<number> {
    this.revalidationInputs.push(input);
    for (const result of output.results) {
      if (result.status === "complete" && result.requirementId) {
        this.revalidatedRequirementIds.add(result.requirementId);
      }
    }
    return output.results.filter((result) => result.status === "complete").length;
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

  private makeResolutionResult(
    conversationId: string,
    manifest: RecipeManifestOutput,
    storeKey: string,
    broadLiveSearchBudget = 16,
  ): RecipeCatalogResolutionResult {
    const requirements = canonicalRequirementsFromManifest(manifest);
    const targeted = this.targetedRequirementIdsFor(requirements);
    const resolutions = requirements.map((requirement) => {
      const productFamily = ownerProductFamily(requirement);
      const offer = ownerOffer(requirement, productFamily);
      const observation = ownerObservation(offer, storeKey);
      const isTargeted = targeted.has(requirement.requirementId);
      const isRevalidated = this.revalidatedRequirementIds.has(requirement.requirementId);
      const isSearched = this.searchedRequirementIds.has(requirement.requirementId);
      if (isTargeted || isSearched) {
        const fresh = isRevalidated || isSearched;
        return ownerCatalogResolution(requirement.requirementId, productFamily, offer, observation, {
          source: isSearched ? "live_walmart_search" : "known_candidate_revalidation",
          fresh,
          liveVerificationRequired: !fresh,
          liveSearchRequired: false,
        });
      }
      return ownerCatalogResolution(requirement.requirementId, productFamily, null, null, {
        source: "unresolved",
        fresh: false,
        liveVerificationRequired: false,
        liveSearchRequired: true,
      });
    });
    const browserWorkItems = resolutions
      .filter((resolution) => resolution.liveVerificationRequired || resolution.liveSearchRequired)
      .map((resolution) => {
        const requirement = requirements.find((candidate) => candidate.requirementId === resolution.requirementId)!;
        return {
          requirementId: requirement.requirementId,
          label: requirement.displayName,
          workType: resolution.liveVerificationRequired
            ? ("targeted_revalidation" as const)
            : ("live_search" as const),
          reason: resolution.liveVerificationRequired
            ? "refresh exact known product"
            : "discover unknown product",
          query: requirement.preferredSearchQuery ?? requirement.displayName,
          preferredPackageText: requirement.preferredPackageText ?? "",
          selectedCandidateId: resolution.selectedOffer?.offerId ?? null,
          itemId: resolution.selectedOffer?.retailerIdentity.itemId ?? null,
          canonicalProductUrl: resolution.selectedOffer?.retailerIdentity.canonicalProductUrl ?? null,
        };
      });
    const sourceCounts = ownerSourceCounts(resolutions);
    const unresolvedCount = browserWorkItems.length;
    return {
      manifestId: manifest.manifestId,
      catalogGeneration: this.resolveInputs.length,
      output: {
        conversationId,
        householdId: "local-household",
        manifestId: manifest.manifestId,
        status: unresolvedCount > 0 ? "complete_with_estimates" : "complete",
        resolutions,
        summary: {
          totalRequirements: requirements.length,
          catalogHits: requirements.length - unresolvedCount,
          householdHistoryHits: 0,
          storeCatalogHits: 0,
          globalCatalogHits: 0,
          revalidations: resolutions.filter(
            (resolution) => resolution.source === "known_candidate_revalidation",
          ).length,
          liveSearches: this.searchedRequirementIds.size,
          unresolved: unresolvedCount,
          liveSearchBudgetUsed: this.searchedRequirementIds.size,
          liveSearchBudget: broadLiveSearchBudget,
          proposalConfidenceDistribution: {
            verified_live: 0,
            recently_observed: requirements.length - unresolvedCount,
            known_product_price_stale: 0,
            estimated_catalog_match: 0,
            unresolved: unresolvedCount,
          },
          sourceCounts,
        },
        zeroWriteActions: true,
        checkoutInvoked: false,
        elapsedMs: 0,
      },
      canonicalRequirements: requirements,
      browserWorkItems,
      broadLiveSearchBudget,
      broadLiveSearchUsed: this.searchedRequirementIds.size,
      broadLiveSearchRemaining: Math.max(0, broadLiveSearchBudget - this.searchedRequirementIds.size),
      unresolvedRequirementIds: browserWorkItems.map((item) => item.requirementId),
      createdAt: "2026-08-06T00:00:00.000Z",
      updatedAt: "2026-08-06T00:00:00.000Z",
    };
  }

  private targetedRequirementIdsFor(
    requirements: ReturnType<typeof canonicalRequirementsFromManifest>,
  ): Set<string> {
    if (this.targetedRequirementIds) {
      return this.targetedRequirementIds;
    }
    const preferredIngredientIds = new Set([
      "custom:boneless-chicken-thighs",
      "pasta-ziti",
      "mozzarella-shredded",
    ]);
    const targeted = requirements
      .filter((requirement) => preferredIngredientIds.has(requirement.canonicalIngredientId))
      .map((requirement) => requirement.requirementId);
    for (const requirement of requirements) {
      if (targeted.length >= 3) {
        break;
      }
      if (!targeted.includes(requirement.requirementId)) {
        targeted.push(requirement.requirementId);
      }
    }
    this.targetedRequirementIds = new Set(targeted.slice(0, 3));
    return this.targetedRequirementIds;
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

    expect(final.status).toBe("requires_tools");
    expect(final.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(approvedClient.outputs).toHaveLength(0);
    expect(approvedClient.previousResponseIds).toEqual([null]);
    expect(approvedClient.userToolSelections[0]?.allowedToolNames).toEqual([
      "calculate_recipe_manifest",
    ]);
    expect(approvedClient.toolOutputSelections).toHaveLength(0);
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

    expect(response.status).toBe("requires_tools");
    expect(response.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(response.error).toBeUndefined();
    expect(mixedClient.outputs).toHaveLength(0);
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
    expect(stallingClient.messages).toHaveLength(1);
    expect(stallingClient.userToolSelections).toHaveLength(1);
    expect(report.json.manifestBuildSucceeded).toBe(true);
    expect(report.json.shoppingPhaseRecoveryAttempts).toBe(0);
    expect(report.json.shoppingPhaseRecoverySucceeded).toBe(false);
    expect(report.json.zeroWriteActions).toBe(true);
    expect(report.json.checkoutInvoked).toBe(false);
  });

  it("captures the owner three-meal manifest blockers before deterministic repair", () => {
    const rawOutput = calculateRecipeManifest(
      normalizeModelRecipeManifestInput(ownerBlockedManifestInput),
    );
    const requirementIds = rawOutput.ingredientRequirements.map((requirement) => requirement.ingredientId);
    const remainingById = new Map(
      rawOutput.ingredientRequirements.map((requirement) => [
        requirement.ingredientId,
        requirement.remainingQuantity.value,
      ]),
    );

    expect(rawOutput.dishTargets.map((dish) => dish.dishId)).toEqual([
      "dinner-chicken-fajita-rice-bowls",
      "dinner-turkey-spinach-baked-ziti",
      "dinner-sheet-pan-chicken-potatoes-broccoli",
    ]);
    expect(requirementIds).not.toContain("custom:ground-turkey");
    expect(requirementIds).not.toContain("custom:baby-spinach");
    expect(remainingById.get("custom:rice")).toBeGreaterThan(0);
    expect(remainingById.get("kosher-salt")).toBeGreaterThan(0);
    expect(remainingById.get("custom:black-pepper")).toBeGreaterThan(0);
    expect(rawOutput.zeroWriteActions).toBe(true);
    expect(rawOutput.checkoutInvoked).toBe(false);
  });

  it("normalizes live smoke pantry and empty service-group blockers before manifest readiness", async () => {
    const rawOutput = calculateRecipeManifest(
      normalizeModelRecipeManifestInput(liveSmokeBlockedManifestInput),
    );
    const rawIssueCodes = rawOutput.auditIssues
      .filter((issue) => issue.blocksShopping || issue.severity === "error")
      .map((issue) => issue.code);
    expect(rawIssueCodes).toEqual(expect.arrayContaining(["DENSITY_REQUIRED", "EMPTY_SERVICE_GROUP"]));

    const store = new ConversationStore();
    const mealPlanAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new LiveSmokeMealPlanClient(),
    });
    const mealPlanResponse = await mealPlanAgent.chat({
      message:
        "Plan three affordable dinners for two adults with leftovers. No fish, pork, or beans. I already have rice, oil, salt, pepper, and common spices. Keep the meals fairly easy and show me the meal plan before shopping.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const approval = await mealPlanAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
    });
    expect(approval.approvedMealIds).toEqual(liveSmokeMealDraft.meals.map((meal) => meal.mealId));

    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new LiveSmokeBlockedManifestClient(),
    });
    const contextResponse = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Approve meals and build the proposal.",
      toolOutputs: [],
    });
    const sessionAfterManifest = store.get(mealPlanResponse.conversationId)!;
    const reportAfterManifest = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });
    const purchaseIngredientIds = sessionAfterManifest.recipeManifest!.output.ingredientRequirements
      .filter((requirement) => requirement.required && requirement.remainingQuantity.value > 0)
      .map((requirement) => requirement.ingredientId);

    expect(contextResponse.status).toBe("requires_tools");
    expect(contextResponse.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(sessionAfterManifest.recipeManifest?.normalizedInput?.serviceGroups).toEqual([]);
    expect(reportAfterManifest.json.manifestLifecycleStatus).toBe("shopping_ready");
    expect(reportAfterManifest.json.manifestShoppingReady).toBe(true);
    expect(reportAfterManifest.json.manifestAuditPassed).toBe(true);
    expect(reportAfterManifest.json.approvedMealSemanticMatch).toBe(true);
    expect(reportAfterManifest.json.pantryReconciliationPassed).toBe(true);
    expect(reportAfterManifest.json.blockingAuditIssueCodes).not.toContain("DENSITY_REQUIRED");
    expect(reportAfterManifest.json.blockingAuditIssueCodes).not.toContain("EMPTY_SERVICE_GROUP");
    expect(purchaseIngredientIds).toContain("custom:ground-turkey");
    expect(purchaseIngredientIds).toContain("custom:frozen-mixed-vegetables");
    expect(purchaseIngredientIds).not.toContain("custom:rice");
    expect(purchaseIngredientIds).not.toContain("custom:black-pepper");
    expect(purchaseIngredientIds).not.toContain("kosher-salt");
    expect(purchaseIngredientIds).not.toContain("neutral-oil");
    expect(purchaseIngredientIds).not.toContain("olive-oil");
    expect(reportAfterManifest.json.pantryExcludedRequirementLabels).toEqual(
      expect.arrayContaining([
        "Black pepper",
        "Dried herbs",
        "Dried rosemary",
        "Dried thyme",
        "Kosher salt",
        "Neutral frying oil",
        "Olive oil",
        "Rice",
      ]),
    );
    expect(JSON.stringify(contextResponse)).not.toMatch(
      /DENSITY_REQUIRED|EMPTY_SERVICE_GROUP|RECIPE_MANIFEST_BLOCKED|OPENAI_REQUEST_FAILED/,
    );
    expect(reportAfterManifest.json.zeroWriteActions).toBe(true);
    expect(reportAfterManifest.json.checkoutInvoked).toBe(false);
  });

  it("repairs the owner approved meal manifest and deterministically schedules catalog work through Cart Preview", async () => {
    const store = new ConversationStore();
    const mealPlanAgent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => new OwnerMealPlanClient(),
    });
    const mealPlanResponse = await mealPlanAgent.chat({
      message:
        "Plan three affordable dinners for two adults with leftovers. No fish, pork, or beans. I already have rice, oil, salt, pepper, and common spices. Keep the meals fairly easy and show me the meal plan before shopping.",
      toolOutputs: [],
    });
    const draft = mealPlanResponse.mealPlanDraft!;
    const approval = await mealPlanAgent.approveMealPlan({
      conversationId: mealPlanResponse.conversationId,
      planId: draft.planId,
      version: draft.version,
      planHash: String(mealPlanResponse.diagnostics?.mealPlanHash),
    });
    expect(approval.approvedMealIds).toEqual(ownerThreeMealDraft.meals.map((meal) => meal.mealId));

    const catalogService = new OwnerPipelineCatalogService();
    const manifestClient = new OwnerBlockedManifestClient();
    const agent = new SmartCartAgent(testConfig, {
      conversationStore: store,
      responsesClientFactory: () => manifestClient,
      catalogResolutionService: catalogService,
    });
    const contextResponse = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      message: "Approve meals and build the proposal.",
      toolOutputs: [],
    });
    const sessionAfterManifest = store.get(mealPlanResponse.conversationId)!;
    const purchaseRequirements = sessionAfterManifest.recipeManifest!.output.ingredientRequirements.filter(
      (requirement) => requirement.required && requirement.remainingQuantity.value > 0,
    );
    const purchaseIngredientIds = purchaseRequirements.map((requirement) => requirement.ingredientId);
    const chickenRequirements = purchaseRequirements.filter(
      (requirement) => requirement.ingredientId === "custom:boneless-chicken-thighs",
    );
    const reportAfterManifest = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(contextResponse.status).toBe("requires_tools");
    expect(contextResponse.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(catalogService.resolveInputs).toHaveLength(0);
    expect(reportAfterManifest.json.manifestLifecycleStatus).toBe("shopping_ready");
    expect(reportAfterManifest.json.manifestShoppingReady).toBe(true);
    expect(reportAfterManifest.json.manifestRepairAttempts).toBe(1);
    expect(reportAfterManifest.json.manifestRepairSucceeded).toBe(true);
    expect(reportAfterManifest.json.approvedMealSemanticMatch).toBe(true);
    expect(reportAfterManifest.json.pantryReconciliationPassed).toBe(true);
    expect(reportAfterManifest.json.approvedMealsMatchManifest).toBe(true);
    expect(purchaseIngredientIds).toContain("custom:ground-turkey");
    expect(purchaseIngredientIds).toContain("custom:baby-spinach");
    expect(chickenRequirements).toHaveLength(1);
    expect(chickenRequirements[0]?.usedBy).toEqual([
      "Chicken Fajita Rice Bowls",
      "Sheet-Pan Chicken, Potatoes & Broccoli",
    ]);
    expect(purchaseIngredientIds).not.toContain("custom:rice");
    expect(purchaseIngredientIds).not.toContain("kosher-salt");
    expect(purchaseIngredientIds).not.toContain("neutral-oil");
    expect(purchaseIngredientIds).not.toContain("custom:black-pepper");
    expect(reportAfterManifest.json.pantryExcludedRequirementLabels).toEqual(
      expect.arrayContaining(["Black pepper", "Kosher salt", "Rice"]),
    );

    const revalidationResponse = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      toolOutputs: [makeOwnerToolOutput(contextResponse.toolCalls[0]!, makeOwnerRetailerContext())],
    });
    const revalidationCall = revalidationResponse.toolCalls[0]!;
    const revalidationInput = RevalidateWalmartCandidatesInputSchema.parse(
      revalidationCall.arguments,
    );
    expect(revalidationResponse.status).toBe("requires_tools");
    expect(revalidationCall.toolName).toBe("revalidate_walmart_candidates");
    expect(revalidationInput.requests).toHaveLength(3);
    expect(catalogService.resolveInputs[0]?.broadLiveSearchBudget).toBe(16);

    const firstBatchResponse = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      toolOutputs: [makeOwnerToolOutput(revalidationCall, makeOwnerRevalidationOutput(revalidationInput))],
    });
    const firstBatchCall = firstBatchResponse.toolCalls[0]!;
    const firstExecutionInput = parseBatchSearchExecutionInput(firstBatchCall.arguments);
    const firstBatchInput = toCanonicalBatchSearchInput(firstExecutionInput);
    expect(firstBatchResponse.status).toBe("requires_tools");
    expect(firstBatchCall.toolName).toBe("batch_search_walmart_products");
    expect(firstBatchInput.requests).toHaveLength(10);

    const secondBatchResponse = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      toolOutputs: [makeOwnerToolOutput(firstBatchCall, makeOwnerBatchOutput(firstBatchInput))],
    });
    const secondBatchCall = secondBatchResponse.toolCalls[0]!;
    const secondExecutionInput = parseBatchSearchExecutionInput(secondBatchCall.arguments);
    const secondBatchInput = toCanonicalBatchSearchInput(secondExecutionInput);
    expect(secondBatchResponse.status).toBe("requires_tools");
    expect(secondBatchCall.toolName).toBe("batch_search_walmart_products");
    expect(secondBatchInput.requests).toHaveLength(3);
    expect(
      firstBatchInput.requests.some((request) =>
        secondBatchInput.requests.some((second) => second.requestId === request.requestId),
      ),
    ).toBe(false);

    const proposalResponse = await agent.chat({
      conversationId: mealPlanResponse.conversationId,
      toolOutputs: [makeOwnerToolOutput(secondBatchCall, makeOwnerBatchOutput(secondBatchInput))],
    });
    const finalReport = agent.createSessionReport({
      conversationId: mealPlanResponse.conversationId,
      extensionBuildIdentity: buildIdentity,
      backendBuildIdentity: buildIdentity,
      zeroWriteActions: true,
      checkoutInvoked: false,
    });

    expect(proposalResponse.status).toBe("proposal_ready");
    expect(proposalResponse.cartProposal?.proposalMode).toBe("recipe_manifest");
    expect(proposalResponse.cartProposal?.items).toHaveLength(16);
    expect(JSON.stringify(proposalResponse)).not.toMatch(
      /RECIPE_MANIFEST_BLOCKED|OPENAI_REQUEST_FAILED|MODEL_CONTINUATION_FAILED/,
    );
    expect(catalogService.revalidationInputs).toHaveLength(1);
    expect(catalogService.batchInputs.map((input) => input.requests.length)).toEqual([10, 3]);
    expect(catalogService.searchedRequirementIds.size).toBe(13);
    expect(finalReport.json.proposalCreated).toBe(true);
    expect(finalReport.json.catalogResolutionStatus).toBe("complete");
    expect(finalReport.json.manifestSummary?.internalBatchSizes).toEqual([16]);
    expect(finalReport.json.broadSearchRequiredCount).toBe(13);
    expect(finalReport.json.broadSearchTrancheSizes).toEqual([10, 3]);
    expect(finalReport.json.broadSearchRemainingCount).toBe(0);
    expect(finalReport.readableSummary).toContain("1 internal batch(es) with sizes 16");
    expect(finalReport.json.zeroWriteActions).toBe(true);
    expect(finalReport.json.checkoutInvoked).toBe(false);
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

    expect(response.status).toBe("requires_tools");
    expect(response.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(mixedClient.outputs).toHaveLength(0);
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

    expect(response.status).toBe("requires_tools");
    expect(response.toolCalls[0]?.toolName).toBe("get_walmart_context");
    expect(JSON.stringify(response)).not.toContain("RECIPE_MANIFEST_REQUIREMENT_MISMATCH");
    expect(repairClient.messages[1]).toContain("Use each approved mealId");
    expect(report.json.approvedMealsMatchManifest).toBe(true);
    expect(report.json.manifestMealIds).toEqual(["chicken-rice"]);
    expect(report.json.manifestBuildAttempts).toBe(2);
    expect(report.json.manifestRepairAttempts).toBeGreaterThanOrEqual(1);
    expect(report.json.manifestRepairAttempts).toBeLessThanOrEqual(4);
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
    expect(report.json.manifestBuildSucceeded).toBe(true);
    expect(report.json.manifestObjectCreated).toBe(true);
    expect(report.json.manifestShoppingReady).toBe(false);
    expect(report.json.manifestLifecycleStatus).toBe("repair_exhausted");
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

function ownerCustomIngredient(
  ingredientId: string,
  displayName: string,
  dimension: "mass" | "volume" | "count",
  form: string | null,
  shoppingUnit: ModelRecipeManifestInput["customIngredients"][number]["shoppingUnit"],
  packagePreference: string,
): ModelRecipeManifestInput["customIngredients"][number] {
  return {
    ingredientId,
    displayName,
    aliases: [displayName],
    dimension,
    form,
    preparation: null,
    substitutionGroup: null,
    densityReference: null,
    preferredSearchQuery: displayName.toLowerCase(),
    shoppingUnit,
    packagePreference,
    ambiguousMergeOf: [],
  };
}

function makeOwnerToolOutput(toolCall: ToolCall, output: unknown): ToolOutput {
  return {
    callId: toolCall.callId,
    toolName: toolCall.toolName,
    turnId: toolCall.turnId,
    openAIResponseId: toolCall.openAIResponseId,
    output,
  };
}

function makeOwnerRetailerContext(): RetailerContext {
  const store: WalmartStoreSnapshot = {
    selectedStoreText: "Mesa Supercenter",
    selectedStoreConfirmed: true,
    detectionSource: "test",
    normalizedStoreKey: "mesa",
    visibleStoreId: "1234",
    fulfillmentMode: "pickup",
    tabId: null,
    documentNonce: "test-document",
    observedAt: "2026-08-06T00:00:00.000Z",
  };
  return {
    isWalmart: true,
    pageType: "search",
    fulfillmentMode: "pickup",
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

function makeOwnerBatchOutput(input: BatchSearchWalmartProductsInput): BatchSearchWalmartProductsOutput {
  const results = input.requests.map((request, index) => {
    const candidate: ProductCandidate & { localScore: number; localScoreExplanation: string } = {
      candidateId: `live-${request.requirementId ?? request.requestId}`,
      itemId: `88${String(index).padStart(5, "0")}`,
      title: `${request.ingredient ?? request.query} Walmart result`,
      brand: "Great Value",
      sizeText: ownerSizeTextForQuantity(request.recipeRequirement?.remainingQuantity?.unit ?? "each"),
      currentPrice: 2 + index / 10,
      unitPriceText: null,
      rating: null,
      reviewCount: null,
      sponsored: false,
      inStock: true,
      fulfillmentText: "pickup",
      productUrl: `https://www.walmart.com/ip/owner-fixture/${88_000 + index}`,
      addButtonVisible: false,
      localScore: 100,
      localScoreExplanation: "owner fixture",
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
    elapsedMs: results.length * 500,
    internalSearchCount: results.length,
    searchConcurrency: 1,
    candidateCount: results.length,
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

function makeOwnerRevalidationOutput(
  input: RevalidateWalmartCandidatesInput,
): RevalidateWalmartCandidatesOutput {
  return {
    jobId: input.jobId,
    manifestId: input.manifestId ?? null,
    status: "complete",
    results: input.requests.map((request) => ({
      requestId: request.requestId,
      manifestId: request.manifestId ?? input.manifestId ?? null,
      requirementId: request.requirementId ?? null,
      status: "complete",
      candidate: {
        ...request.candidate,
        currentPrice: request.candidate.currentPrice ?? 3.5,
        inStock: true,
        fulfillmentText: "pickup",
      },
      identityVerified: true,
      packageVerified: true,
      priceObserved: true,
      availabilityObserved: true,
      storeVerificationStatus: "CONFIRMED_SAME_STORE",
      observedStoreKey: "mesa",
      observedFulfillmentMode: "pickup",
      contextConfirmed: true,
      challengeDetected: false,
      diagnosticCode: null,
    })),
    storeKey: "mesa",
    fulfillmentMode: "pickup",
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

function ownerProductFamily(
  requirement: ReturnType<typeof canonicalRequirementsFromManifest>[number],
): ProductFamily {
  return {
    productFamilyId: `family-${requirement.requirementId}`,
    canonicalIngredientId: requirement.canonicalIngredientId,
    displayName: requirement.displayName,
    productCategory: requirement.productCategory,
    requiredForm: requirement.requiredForm,
    compatiblePackageDimensions: requirement.compatibleDimensions,
    compatibleBrandNames: [],
    substitutionGroup: null,
    dietaryTags: [],
  };
}

function ownerOffer(
  requirement: ReturnType<typeof canonicalRequirementsFromManifest>[number],
  family: ProductFamily,
): RetailerOffer {
  const itemId = String(700_000 + Math.abs(hashCode(requirement.requirementId)) % 100_000);
  const dimension = ownerKnownDimension(requirement.compatibleDimensions[0]);
  return {
    offerId: `catalog-${requirement.requirementId}`,
    retailerIdentity: {
      retailer: "walmart",
      itemId,
      productId: null,
      canonicalProductUrl: `https://www.walmart.com/ip/owner-fixture/${itemId}`,
    },
    title: `${requirement.displayName} Walmart result`,
    brand: "Great Value",
    package: {
      displayText: ownerSizeTextForDimension(dimension),
      dimension,
      amount: ownerAmountForDimension(dimension),
      unit: ownerUnitForDimension(dimension),
      unitsPerPackage: 1,
      variableWeight: false,
    },
    compatibleProductFamilyIds: [family.productFamilyId],
    lastVerifiedIdentityAt: "2026-08-06T00:00:00.000Z",
    source: "store_catalog",
    sponsored: false,
  };
}

function ownerObservation(offer: RetailerOffer, storeKey: string): StoreOfferObservation {
  return {
    observationId: `obs-${offer.offerId}-${storeKey}`,
    offerId: offer.offerId,
    store: { storeKey, visibleStoreId: "1234", label: "Mesa Supercenter" },
    fulfillmentMode: "pickup",
    price: 4.99,
    availability: "in_stock",
    observedPackage: offer.package,
    observedAt: "2026-08-06T00:00:00.000Z",
    source: "store_catalog",
    schemaVersion: "catalog-core.v1",
  };
}

function ownerCatalogResolution(
  requirementId: string,
  productFamily: ProductFamily,
  offer: RetailerOffer | null,
  observation: StoreOfferObservation | null,
  options: {
    source: CatalogResolution["source"];
    fresh: boolean;
    liveVerificationRequired: boolean;
    liveSearchRequired: boolean;
  },
): CatalogResolution {
  return {
    requirementId,
    status: offer ? "resolved" : "unresolved",
    proposalState: offer && options.fresh ? "recently_observed" : "unresolved",
    productFamily,
    selectedOffer: offer,
    alternatives: offer
      ? [
          {
            requirementId,
            productFamily,
            offer,
            storeObservation: observation,
            source: options.source,
            confidence: "high",
            verificationRequired: options.liveVerificationRequired ? ["price", "availability", "store"] : [],
            diagnostics: [],
            elapsedMs: 0,
          },
        ]
      : [],
    source: options.source,
    confidence: offer ? "high" : "low",
    freshness: {
      identity: offer ? "fresh" : "missing",
      price: options.fresh ? "fresh" : offer ? "stale" : "missing",
      availability: options.fresh ? "fresh" : offer ? "stale" : "missing",
      store: options.fresh ? "fresh" : offer ? "stale" : "missing",
      package: offer ? "fresh" : "missing",
    },
    liveVerificationRequired: options.liveVerificationRequired,
    liveSearchRequired: options.liveSearchRequired,
    unresolvedReason: offer ? null : "live_search_required",
    diagnostics: [],
    elapsedMs: 0,
  };
}

function ownerSourceCounts(resolutions: CatalogResolution[]) {
  return {
    household_history: 0,
    store_catalog: 0,
    global_catalog: 0,
    known_candidate_revalidation: resolutions.filter(
      (resolution) => resolution.source === "known_candidate_revalidation",
    ).length,
    live_walmart_search: resolutions.filter((resolution) => resolution.source === "live_walmart_search")
      .length,
    estimated: 0,
    unresolved: resolutions.filter((resolution) => resolution.source === "unresolved").length,
  };
}

function ownerSizeTextForQuantity(unit: string): string {
  if (["milliliter", "liter", "teaspoon", "tablespoon", "fluid_ounce", "cup", "pint", "quart", "gallon"].includes(unit)) {
    return "5 gallon";
  }
  if (["each", "dozen"].includes(unit)) {
    return "200 count";
  }
  return "20 lb";
}

function ownerSizeTextForDimension(dimension: "mass" | "volume" | "count"): string {
  if (dimension === "volume") {
    return "5 gallon";
  }
  if (dimension === "count") {
    return "200 count";
  }
  return "20 lb";
}

function ownerAmountForDimension(dimension: "mass" | "volume" | "count"): number {
  if (dimension === "volume") {
    return 5;
  }
  if (dimension === "count") {
    return 200;
  }
  return 20;
}

function ownerUnitForDimension(dimension: "mass" | "volume" | "count"): string {
  if (dimension === "volume") {
    return "gallon";
  }
  if (dimension === "count") {
    return "each";
  }
  return "pound";
}

function ownerKnownDimension(
  dimension: "mass" | "volume" | "count" | "unknown" | undefined,
): "mass" | "volume" | "count" {
  return dimension === "mass" || dimension === "volume" || dimension === "count"
    ? dimension
    : "count";
}

function hashCode(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return hash;
}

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
