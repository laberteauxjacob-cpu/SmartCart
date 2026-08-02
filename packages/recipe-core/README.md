# @smartcart/recipe-core

SmartCart recipe-core is a pure TypeScript package for deterministic recipe scaling, ingredient consolidation, pantry subtraction, package parsing, and package coverage auditing.

It intentionally has no Chrome, DOM, Walmart, React, server route, or OpenAI client dependency.

Numeric calculations use `decimal.js` so repeated runs serialize stable quantities and avoid binary floating-point accumulation drift. Rounding is routed through named helpers such as `roundDecimal` and `ceilDecimal`, with package counts rounded only at the package-coverage boundary.

Recipe categories are normalized to a canonical enum before audit-sensitive validation runs. Ingredient aliases are resolved to canonical built-in IDs before manifest hashing, consolidation, pantry subtraction, ratio checks, and requirement ID creation. Custom ingredients must use `custom:` IDs and cannot replace built-in identities.

Density conversions are provenance-aware. Built-in density entries may be used automatically, user-provided densities produce review warnings, and generated densities are not authoritative for shopping coverage.

The curated template registry contains SmartCart baseline ratios for common event-menu dishes. Templates are normalized formulas and factual ratios only, not copied recipe prose, and are labeled as requiring owner review before final event execution.
