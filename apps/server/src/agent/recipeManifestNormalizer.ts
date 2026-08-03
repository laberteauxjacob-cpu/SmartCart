import {
  ModelRecipeManifestInputSchema,
  RecipeManifestInputSchema,
  type ModelRecipeManifestInput,
  type RecipeManifestInput,
} from "@smartcart/contracts";

export function normalizeModelRecipeManifestInput(input: ModelRecipeManifestInput): RecipeManifestInput {
  const parsed = ModelRecipeManifestInputSchema.parse(input);
  const recipes = parsed.recipes.map((recipe) => {
    if (recipe.mode === "template") {
      return {
        recipeId: recipe.recipeId,
        name: recipe.name,
        templateId: recipe.templateId,
        category: "custom" as const,
        provenance: { type: "generated" as const, label: "SmartCart model template reference" },
        confidence: "medium" as const,
        baseYield: { value: 1, unit: "serving" as const },
        ingredients: [],
        components: [],
        notes: "Template reference resolved server-side.",
      };
    }

    return {
      recipeId: recipe.recipeId,
      name: recipe.name,
      templateId: null,
      category: recipe.category,
      provenance: { type: "generated" as const, label: "SmartCart generated recipe input" },
      confidence: recipe.confidence,
      baseYield: recipe.baseYield,
      ingredients: recipe.ingredients,
      components: recipe.components,
      notes: recipe.notes,
    };
  });

  return RecipeManifestInputSchema.parse({
    planningMetadata: parsed.planningMetadata,
    audienceSegments: parsed.audienceSegments,
    serviceGroups: parsed.serviceGroups,
    dishes: parsed.dishes,
    recipes,
    pantryInventory: parsed.pantryInventory,
    customIngredients: parsed.customIngredients,
    densityRegistry: [],
  });
}
