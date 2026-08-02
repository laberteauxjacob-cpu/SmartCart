# @smartcart/recipe-core

SmartCart recipe-core is a pure TypeScript package for deterministic recipe scaling, ingredient consolidation, pantry subtraction, package parsing, and package coverage auditing.

It intentionally has no Chrome, DOM, Walmart, React, server route, or OpenAI client dependency.

Numeric calculations use `decimal.js` so repeated runs serialize stable quantities and avoid binary floating-point accumulation drift. Rounding is routed through named helpers such as `roundDecimal` and `ceilDecimal`, with package counts rounded only at the package-coverage boundary.
