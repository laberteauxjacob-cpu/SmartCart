# @smartcart/recipe-core

SmartCart recipe-core is a pure TypeScript package for deterministic recipe scaling, ingredient consolidation, pantry subtraction, package parsing, and package coverage auditing.

It intentionally has no Chrome, DOM, Walmart, React, server route, or OpenAI client dependency.

Numeric calculations use `decimal.js` so repeated runs serialize stable quantities and avoid binary floating-point accumulation drift. Rounding is routed through named helpers such as `roundDecimal` and `ceilDecimal`, with package counts rounded only at the package-coverage boundary.

Recipe categories are normalized to a canonical enum before audit-sensitive validation runs. Ingredient aliases are resolved to canonical built-in IDs before manifest hashing, consolidation, pantry subtraction, ratio checks, and requirement ID creation. Custom ingredients must use `custom:` IDs and cannot replace built-in identities.

Density conversions are provenance-aware. Built-in density entries may be used automatically, user-provided densities produce review warnings, and generated densities are not authoritative for shopping coverage.

The curated template registry contains SmartCart baseline ratios for common event-menu dishes. Templates are normalized formulas and factual ratios only, not copied recipe prose, and are labeled as requiring owner review before final event execution.

## Template Provenance Policy

Template authority is assigned only inside recipe-core. The model-facing tool may reference a known `templateId`, but it cannot claim that its own recipe is curated or user-provided. Non-template model recipes are normalized to `generated` provenance and receive the stricter generated-recipe audit path.

Template source metadata is explicit:

| Source type | Meaning | Shopping authority |
| --- | --- | --- |
| `internally_authored` | SmartCart baseline formula authored for deterministic planning tests. | Review required for final event execution. |
| `institutional` | Formula calibrated from a named institutional or standardized source. | May be trusted only when exact source metadata is recorded. |
| `public_domain` | Formula based on public-domain standardized ratios. | May be trusted only when source metadata is recorded. |

Current registry status:

| Template set | Source type | Source title | Notes |
| --- | --- | --- | --- |
| Wedding baseline templates | `internally_authored` | SmartCart curated baseline recipes | Used for deterministic package math and plausibility tests; not presented as catering certification. |

Curated templates declare essential ingredient groups. A template missing a declared group fails audit with `TEMPLATE_INCOMPLETE`, and a missing component template fails with `TEMPLATE_COMPONENT_MISSING`.
