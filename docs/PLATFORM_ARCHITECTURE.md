# SmartCart Platform Architecture

SmartCart is moving from a website-search-first prototype to a catalog-first shopping platform.
The old default flow:

`recipe requirement -> Walmart keyword search -> parse result cards -> repeat`

is deprecated. The platform flow is:

`recipe requirement -> SmartCart catalog resolution -> targeted freshness verification -> bounded live retailer discovery fallback -> reviewable proposal -> separately approved cart execution job`

This keeps recipe planning, product matching, and cart writing as separate phases with separate timing, safety, and user approval boundaries.

## Performance Budgets

- Recipe manifest calculation target: under 5 seconds.
- Warm SmartCart catalog proposal target: under 30 seconds.
- Cold or partially populated catalog target: under 5 minutes.
- Default live Walmart discovery budget: at most 10 requirements or 20% of the manifest, whichever is greater.
- Exceeding the live-discovery budget must produce an incomplete or estimated proposal state.
- SmartCart must never silently run one independent Walmart search for every requirement in a 60+ item recipe plan.

Benchmarks may use deterministic mocked latency to validate scheduling and budget behavior, but they must not claim real Walmart latency.

## Catalog-First Resolution

The catalog stores product identity separately from store-specific observations.

- `ProductFamily` describes what the user needs: canonical ingredient, form, compatible package dimensions, brand or dietary constraints, and substitution rules.
- `RetailerOffer` describes an exact retailer product identity: retailer, item ID, URL, title, brand, package descriptor, compatible product-family IDs, and last verified identity time.
- `StoreOfferObservation` describes freshness-sensitive store data: store, fulfillment mode, price, availability, observed package, source, schema version, and observation time.

Product identity freshness is not the same as price or availability freshness. A known item can be useful for a reviewable estimate even when current store availability needs revalidation before approval or execution.

## Provider Pipeline

Resolution runs all requirements through a prioritized provider pipeline:

1. `HouseholdHistoryProvider`
2. `StoreCatalogProvider`
3. `GlobalCatalogProvider`
4. `KnownCandidateRevalidationProvider`
5. `LiveWalmartSearchProvider`

Catalog hits do not automatically mean current availability. The resolver labels confidence and freshness so a proposal can be complete, complete with estimates, incomplete for review, or blocked.

Live search is reserved for unknown mappings, ambiguous product forms, dietary-sensitive requirements, variable-weight products, unavailable known candidates, package incompatibility, and exact-brand needs. High-confidence staples should not be rediscovered by default.

## Full-Manifest Orchestration

The orchestrator resolves the complete manifest in one operation, partitions live fallback work only when required, and returns one master proposal status:

- `complete`
- `complete_with_estimates`
- `incomplete_review_required`
- `blocked`

One partial internal batch must not stop the manifest. Completed requirements are not rerun, unresolved requirements remain explicit, and model orchestration must not manually decide to advance from batch 1 to batch 2.

## Cart Execution

Proposal generation and cart execution are separate jobs. A proposal may be reviewable with stale or estimated catalog matches, but an approval-eligible proposal must meet configured freshness requirements. Cart execution must revalidate stale identity, price, availability, package drift, and store observations before writing.

The Chrome extension remains the first implemented cart executor for Walmart web. Future mobile clients control planning and approval, then dispatch an approved `CartJob` to a capable paired executor.

## Privacy

SmartCart never synchronizes Walmart credentials, cookies, session tokens, payment information, browser profiles, raw HTML, addresses, or private account data through the catalog or platform sync contracts.
