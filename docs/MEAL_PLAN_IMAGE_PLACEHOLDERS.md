# Meal Plan Image Placeholders

SmartCart meal-plan cards currently use local CSS placeholders only. This keeps meal approval fast,
offline-friendly, and free of external image-generation cost while preserving image-ready metadata in
the approved plan contract.

## Current Contract

Each `MealPlanItem` includes:

- `imagePresentation`: `placeholder`, `ready`, or `unavailable`
- `imageAssetId`: `null` in the current implementation
- `imageAltText`: safe customer-facing alt text
- `visualDescription`: a short description that can guide a future image pass

Placeholder rendering must never affect plan identity, plan approval, recipe quantity calculation, or
Walmart/catalog work.

## Future Optional Image Generation

A later image layer may replace placeholders if it follows these boundaries:

- Generate lazily after the structured meal plan exists.
- Cache by `planId`, `version`, and `mealId`.
- Preserve plan hash and approval state when an image is added or fails.
- Show loading, ready, unavailable, and retry states without blocking approval.
- Use `imageAltText` for accessibility and keep generated-image disclosure visible.
- Enforce per-plan and per-household cost limits.
- Store only SmartCart-owned generated assets or references, never retailer session data.
- Avoid remote image URLs in the plan contract unless the asset is owned by SmartCart storage.

The image layer should be a presentation enhancement. The authoritative meal plan remains the
structured text contract.
