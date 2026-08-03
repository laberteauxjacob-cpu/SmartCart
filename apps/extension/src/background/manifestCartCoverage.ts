import type {
  BatchSearchWalmartRequest,
  CartLine,
  ManifestCartCoverage,
} from "@smartcart/contracts";
import {
  convertQuantity,
  formatRecipeQuantity,
  parsePackageDescriptor,
  type PackageDescriptor,
  type Quantity,
} from "@smartcart/recipe-core";

type RecipeRequirementContext = NonNullable<BatchSearchWalmartRequest["recipeRequirement"]>;

export function evaluateManifestCartCoverage(
  cartLines: CartLine[],
  request: BatchSearchWalmartRequest,
): ManifestCartCoverage | null {
  const requirement = request.recipeRequirement ?? null;
  if (!requirement) {
    return null;
  }

  const matchedCartLines: CartLine[] = [];
  const parsedExistingPackageContents: PackageDescriptor[] = [];
  const diagnosticCodes = new Set<string>();
  let coveredValue = 0;

  for (const line of cartLines) {
    const compatibility = cartLineMatchesRequirement(line, requirement);
    if (compatibility === "incompatible") {
      continue;
    }
    if (compatibility === "review_required") {
      diagnosticCodes.add("RECIPE_CART_LINE_REVIEW_REQUIRED");
      continue;
    }
    matchedCartLines.push(line);
    const parsed = parsePackageDescriptor({
      packageId: line.itemId ?? `cart-${request.requestId}-${matchedCartLines.length}`,
      title: line.title,
      sizeText: null,
    });
    if (!parsed.ok || !parsed.descriptor) {
      diagnosticCodes.add("PACKAGE_CONTENT_UNRESOLVED");
      continue;
    }
    const converted = convertQuantity(parsed.descriptor.totalContents, requirement.remainingQuantity.unit, {
      ingredientId: requirement.ingredientId,
      densityRegistry: requirement.densityRegistry,
    });
    if (!converted.ok) {
      diagnosticCodes.add(converted.issue.code);
      continue;
    }
    parsedExistingPackageContents.push(parsed.descriptor);
    coveredValue += converted.quantity.value * Math.max(0, line.quantity);
  }

  const requiredValue = Math.max(0, requirement.remainingQuantity.value);
  const cappedCoveredValue = Math.min(requiredValue, Math.max(0, coveredValue));
  const remainingValue = Math.max(0, requiredValue - cappedCoveredValue);
  const coveredQuantity: Quantity = {
    value: stableNumber(cappedCoveredValue),
    unit: requirement.remainingQuantity.unit,
  };
  const remainingQuantity: Quantity = {
    value: stableNumber(remainingValue),
    unit: requirement.remainingQuantity.unit,
  };
  const status =
    matchedCartLines.length === 0
      ? "not_present"
      : parsedExistingPackageContents.length === 0
        ? "unresolved"
        : remainingValue <= 0
          ? "fully_covered"
          : "partially_covered";

  return {
    requirementId: requirement.requirementId,
    status,
    matchedCartLines,
    parsedExistingPackageContents,
    existingPackageCount: matchedCartLines.reduce((sum, line) => sum + Math.max(0, line.quantity), 0),
    existingCoveredQuantity: coveredQuantity,
    remainingQuantity,
    existingCoveredQuantityDisplay: formatRecipeQuantity(coveredQuantity),
    remainingQuantityDisplay: formatRecipeQuantity(remainingQuantity),
    diagnosticCodes: [...diagnosticCodes].sort((left, right) => left.localeCompare(right)),
  };
}

export function requestWithManifestCartCoverage(
  request: BatchSearchWalmartRequest,
  coverage: ManifestCartCoverage | null,
): BatchSearchWalmartRequest {
  if (!coverage || coverage.status === "not_present" || coverage.status === "unresolved") {
    return request;
  }
  return {
    ...request,
    quantityNeededText: coverage.remainingQuantityDisplay,
    recipeRequirement: request.recipeRequirement
      ? {
          ...request.recipeRequirement,
          remainingQuantity: coverage.remainingQuantity,
          remainingQuantityDisplay: coverage.remainingQuantityDisplay,
        }
      : request.recipeRequirement,
  };
}

function cartLineMatchesRequirement(
  line: CartLine,
  requirement: RecipeRequirementContext,
): "compatible" | "review_required" | "incompatible" {
  const title = normalize(line.title);
  const ingredientId = requirement.ingredientId;
  if (!title) {
    return "incompatible";
  }

  const profile = INGREDIENT_PROFILES[ingredientId];
  if (profile) {
    if (profile.negative.some((pattern) => pattern.test(title))) {
      return "incompatible";
    }
    return profile.positive.some((pattern) => pattern.test(title)) ? "compatible" : "incompatible";
  }

  const terms = importantTerms(`${requirement.displayName} ${ingredientId.replace(/-/g, " ")}`);
  if (terms.length === 0) {
    return "review_required";
  }
  const overlap = terms.filter((term) => title.includes(term)).length;
  return overlap >= Math.min(2, terms.length) ? "compatible" : "incompatible";
}

const INGREDIENT_PROFILES: Record<string, { positive: RegExp[]; negative: RegExp[] }> = {
  "butter-unsalted": {
    positive: [/\bunsalted\b/, /\bsweet cream\b/],
    negative: [/\bsalted\b/, /\bmargarine\b/, /\bspread\b/],
  },
  "butter-salted": {
    positive: [/\bsalted\b/],
    negative: [/\bunsalted\b/, /\bmargarine\b/, /\bspread\b/],
  },
  "mozzarella-shredded": {
    positive: [/\bshredded\b.*\bmozzarella\b/, /\bmozzarella\b.*\bshredded\b/],
    negative: [/\bfresh\b/, /\bpearls?\b/, /\blog\b/],
  },
  "mozzarella-fresh": {
    positive: [/\bfresh\b.*\bmozzarella\b/, /\bmozzarella\b.*\bfresh\b/, /\bmozzarella pearls?\b/],
    negative: [/\bshredded\b/],
  },
  "olive-oil": {
    positive: [/\bolive oil\b/],
    negative: [/\bvegetable oil\b/, /\bcanola\b/, /\bfrying oil\b/, /\bneutral oil\b/],
  },
  "neutral-oil": {
    positive: [/\bvegetable oil\b/, /\bcanola\b/, /\bfrying oil\b/, /\bneutral oil\b/],
    negative: [/\bolive oil\b/],
  },
  "tomatoes-fresh": {
    positive: [/\bfresh\b.*\btomatoes?\b/, /\btomatoes?\b/],
    negative: [/\bcanned\b/, /\bcrushed\b/, /\bpaste\b/, /\bsauce\b/],
  },
  "tomatoes-roma-fresh": {
    positive: [/\broma\b.*\btomatoes?\b/, /\btomatoes?\b.*\broma\b/],
    negative: [/\bcanned\b/, /\bcrushed\b/, /\bpaste\b/, /\bsauce\b/],
  },
  "tomatoes-crushed-canned": {
    positive: [/\bcrushed\b.*\btomatoes?\b/, /\btomatoes?\b.*\bcrushed\b/, /\bcanned\b.*\btomatoes?\b/],
    negative: [/\bfresh\b/, /\broma\b/],
  },
  "milk-whole": {
    positive: [/\bwhole\b.*\bmilk\b/, /\bvitamin d\b.*\bmilk\b/],
    negative: [/\balmond\b/, /\boat\b/, /\bsoy\b/, /\bcoconut\b/, /\bskim\b/, /\b2%\b/, /\b1%\b/],
  },
  "eggs-whole": {
    positive: [/\beggs?\b/, /\blarge eggs?\b/],
    negative: [/\begg whites?\b/, /\bsubstitute\b/, /\bvegan\b/],
  },
};

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function importantTerms(value: string): string[] {
  return [
    ...new Set(
      normalize(value)
        .split(" ")
        .filter((term) => term.length > 3 && !["fresh", "whole", "food", "great", "value"].includes(term)),
    ),
  ];
}

function stableNumber(value: number): number {
  return Number(value.toFixed(6));
}
