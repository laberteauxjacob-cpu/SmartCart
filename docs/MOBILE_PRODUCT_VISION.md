# SmartCart Mobile Product Vision

SmartCart should become a multi-client planner and shopping controller. The near-term mobile foundation is an `apps/mobile` React Native/Expo app that uses the shared TypeScript contracts from the platform packages instead of duplicating recipe, catalog, proposal, or cart-job logic locally.

## Recommended Mobile Stack

- React Native with Expo for iOS and Android.
- Shared contracts from `@smartcart/platform-core` and `@smartcart/catalog-core`.
- Backend-authoritative recipe, catalog, proposal, and cart-job state.
- Local UI state only for presentation, drafts, and offline-safe caches.

## First Mobile Milestones

1. Account, household profile, and settings.
2. SmartCart conversation.
3. Recipe and proposal review.
4. Paired Chrome extension status.
5. Remote `CartJob` launch.
6. Live execution progress.
7. Retailer handoff for final review.
8. Official retailer adapter support when available.

## Paired Extension Flow

The near-term mobile flow is:

`Phone app -> approved CartJob -> backend assigns paired Chrome extension -> extension requests user permission -> extension executes Walmart web -> progress events stream back -> phone displays progress -> phone opens Walmart for final review`

The phone does not need Walmart credentials. It does not receive Walmart cookies or session tokens. The extension executes only after explicit user approval and within the current safety rules.

## Walmart Mobile App Boundary

SmartCart must not automate the Walmart mobile app UI. A true one-tap Walmart-app cart requires an official supported Walmart integration. Until then, a mobile `CartJob` can be executed by a paired Chrome extension or handed off through supported retailer links. A mobile retailer handoff may open Walmart for review, but it must not claim to populate a full cart unless the retailer provides a supported integration.

## App Store Roadmap

- Phase 1: planner/controller with paired desktop extension execution.
- Phase 2: account and household settings sync.
- Phase 3: richer proposal review, recipe scaling, and pantry settings.
- Phase 4: official retailer integration adapters where available.
- Phase 5: production authentication, push notifications, and device management.
