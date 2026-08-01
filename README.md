# SmartCart

SmartCart is a local proof-of-concept conversational shopping assistant for Walmart.com. It lets a user describe a grocery or household shopping goal in a Chrome side panel, reviews real visible Walmart product results through the user's existing browser session, presents an editable cart proposal, and defaults to read-only product-page verification. Live Add clicks require both explicit user approval and `SMARTCART_LIVE_WRITES_ENABLED=true`.

This proof-of-concept never checks out, never selects payment, never reserves delivery, and never places an order.

## What Currently Works

- Chrome Manifest V3 extension with a persistent side panel conversation.
- Local Fastify TypeScript backend using the OpenAI Responses API through the official OpenAI SDK.
- Conversation continuity for the current SmartCart conversation via `chrome.storage.local`.
- Strict schema-validated SmartCart tool calls.
- Read-only Walmart context/search/product/cart inspection through the extension.
- Batch Walmart search for weekly or multi-item shopping jobs, with at most 25 consolidated requests and default search concurrency 3.
- Sanitized visible product candidate extraction.
- AI-produced cart proposal resolved through a server-side candidate registry with deterministic server approval token.
- Editable proposal UI with remove, quantity change, alternatives, cheaper replacement request, cancellation, and one explicit approval button.
- Read-only verification mode by default; live cart writes require `SMARTCART_LIVE_WRITES_ENABLED=true`.
- Deterministic extension-side cart commit that navigates approved Walmart product URLs only after product identity is rechecked on the product page.
- Cart snapshot verification and visible success/failure report.
- Fixture-based parser, approval, and acceptance tests.

## Intentionally Out Of Scope

SmartCart does not handle checkout, payments, delivery slot selection, subscriptions, multiple retailers, coupons, nutrition tracking, pantry scanning, mobile apps, long-term memory, analytics, advertising, or production deployment.

Commercial deployment would require an approved retailer integration, appropriate retailer permission, privacy review, anti-abuse review, and production-grade security hardening.

## Architecture

```mermaid
flowchart TD
  User["User"] --> SidePanel["Chrome side panel chat"]
  SidePanel --> Server["Local SmartCart server"]
  Server --> Responses["OpenAI Responses API"]
  Responses --> Server
  Server --> ToolCalls["Strict SmartCart tool requests"]
  ToolCalls --> Background["Extension background worker"]
  Background --> Content["Walmart content script"]
  Content --> Walmart["Visible Walmart.com UI"]
  Background --> Commit["Approved deterministic cart commit"]
  Commit --> Walmart
```

The server coordinates the model conversation but never accesses Walmart.com directly. The extension uses the Walmart session already active in Chrome.

## Prerequisites

- Chrome or Chromium.
- pnpm.
- A local OpenAI API key.
- A manually signed-in Walmart.com tab with a manually selected store.

## Setup

For the project owner on Windows, start with:

```text
C:\Users\jacob\OneDrive\Documents\SmartCart\SETUP_SMARTCART.cmd
```

Then follow [docs/FIRST_RUN_WINDOWS.md](docs/FIRST_RUN_WINDOWS.md).

For developer command-line setup:

```powershell
pnpm install
Copy-Item .env.example .env
```

Use `SET_OPENAI_KEY.cmd` to store the OpenAI API key locally without showing it in the terminal. Use `SET_EXTENSION_ID.cmd` after Chrome shows the unpacked extension ID.

`OPENAI_MODEL` is configurable. If your account does not have access to the default model, set it to another Responses API model available to you.

`SMARTCART_BATCH_SEARCH_CONCURRENCY` controls the local read-only batch search runner. The default is `3`; valid values are `1` through `4`.

## Development Commands

```powershell
pnpm dev
pnpm dev:server
pnpm dev:extension
pnpm setup:local
pnpm doctor
pnpm build
pnpm test
pnpm lint
pnpm typecheck
```

`pnpm dev` starts the backend and keeps the extension bundle rebuilding. The backend listens on `127.0.0.1:4317` by default.

## Load The Chrome Extension

1. Run `pnpm build` or `pnpm dev:extension`.
2. Open `chrome://extensions`.
3. Enable Developer mode.
4. Click **Load unpacked**.
5. Select `apps/extension/dist`.
6. Open `https://www.walmart.com/`.
7. Sign in manually and select your local store manually.
8. Click the SmartCart extension action to open the side panel.

## Reload After Development Changes

Use this sequence whenever SmartCart code changes and Chrome may still be running a stale extension or backend:

1. Rebuild the extension with `pnpm build`.
2. Restart the backend with `START_SMARTCART.cmd` or `pnpm dev:server`.
3. Open `chrome://extensions`.
4. Click **Reload** on the SmartCart unpacked extension.
5. Refresh the Walmart tab.
6. Reopen the SmartCart side panel.

The side panel shows a local build label near the SmartCart header and warns when the extension build identity does not match the backend build identity.

## Selecting The Walmart Tab

SmartCart works only against `https://www.walmart.com/*`. If the active tab is not Walmart, the background worker looks for an existing Walmart tab. If none exists, it opens Walmart.com.

The extension never reads Walmart passwords, cookies, payment details, checkout data, delivery addresses, or order history.

## Approval Model

1. The model may inspect Walmart through read-only tools and may produce a proposal that references observed `candidateId` values only.
2. For weekly or multi-item requests, the model consolidates meal ingredients and calls one batch Walmart search tool instead of looping one product at a time.
3. The server resolves candidate IDs from the current conversation's candidate registry, then normalizes and signs the resulting product identities with `SMARTCART_APPROVAL_SECRET`.
4. The UI lets the user review and edit the proposal.
5. Clicking the approval button locks the reviewed plan and validates it with the backend.
6. The extension verifies it is on the exact approved Walmart product page before any Add click.
7. If the plan payload changes after signing, validation fails.

No product is added before the explicit approval button is clicked. By default, `.env` sets `SMARTCART_LIVE_WRITES_ENABLED=false`, so the approval button performs read-only product-page verification and clicks zero Add buttons. Set it to `true` only for an intentional live-cart test after reloading/restarting SmartCart.

## Manual Acceptance Request

Use:

> Build a Walmart cart for two adults for four days under $100. Include smash burgers, chicken quesadillas, chicken with rice and broccoli, breakfasts, and snacks. We already have ketchup and rice. No spaghetti.

Expected behavior:

- Ketchup and rice are not purchased.
- Spaghetti is avoided.
- Products are searched on live Walmart pages in the user's selected store context.
- A complete under-budget proposal is shown when available.
- The Walmart cart remains unchanged before approval.
- In read-only verification mode, no products are added after approval.
- In live-write mode, only approved products are added.
- Checkout is never opened.

## Tests

```powershell
pnpm test
```

The automated suite uses sanitized local fixtures and a mock Walmart connector. It does not run against live Walmart.com.

Coverage includes page-type detection, challenge detection, product extraction, product-card coherence, stable candidate IDs, price parsing, sponsored detection, out-of-stock detection, Walmart URL validation, cart-line parsing, proposal registry resolution, batch search consolidation, concurrency, cache behavior, partial failures, progress aggregation, approval-token validation, modified-plan rejection, arbitrary URL rejection, read-only zero-click behavior, product-page identity gates, scoped Add-button selection, failure reporting, cancellation-before-approval behavior, budget calculations, and the sample grocery-trip acceptance flow.

## Known Fragility

Walmart's DOM can change. The integration favors visible text, accessible names, semantic buttons, product links, and stable attributes where available, but selector drift is expected. When selectors fail, SmartCart reports the missing semantic element instead of pretending the item was added.

See [docs/SECURITY.md](docs/SECURITY.md) and [docs/MANUAL_WALMART_TEST.md](docs/MANUAL_WALMART_TEST.md).
