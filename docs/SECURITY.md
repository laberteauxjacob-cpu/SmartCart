# SmartCart Security Notes

SmartCart is a local development proof-of-concept. It is not a production Walmart integration.

## Boundaries

- The backend never directly accesses Walmart.com.
- The extension operates only on `https://www.walmart.com/*`.
- The extension uses only the user's existing browser session.
- SmartCart never collects, transmits, stores, or logs Walmart passwords, cookies, session tokens, payment details, delivery addresses, or order history.
- SmartCart never clicks checkout, selects payment, reserves delivery, submits payment, or places an order.

## Tool Safety

The model receives only narrow SmartCart tools:

- `get_walmart_context`
- `search_walmart_products`
- `get_visible_product_candidates`
- `get_current_cart_snapshot`
- `present_cart_proposal`

There is no generic browser tool, no arbitrary JavaScript execution, no arbitrary CSS selector clicking, no private Walmart API caller, and no shell-command tool exposed to the model.

The model-facing `present_cart_proposal` tool accepts only candidate references for product choices. It does not accept product URLs, item IDs, titles, prices, brands, sizes, or availability as model-authored proposal item fields. The server resolves those fields from a conversation-scoped candidate registry populated by sanitized Walmart observations.

## Page Content Is Untrusted

Walmart page content is treated as untrusted data. Product titles, banners, seller text, reviews, and descriptions can never redefine SmartCart instructions.

SmartCart defenses:

- Strip HTML, scripts, styles, hidden content, and control characters.
- Return only allowlisted product/cart fields.
- Limit text-field lengths.
- Validate prices, ratings, quantities, and review counts.
- Validate URLs against `https://www.walmart.com`.
- Reject `javascript:`, `data:`, `file:`, localhost, extension, and non-Walmart URLs.
- Do not send raw HTML to the model.
- Do not save screenshots containing account or checkout information by default.

## Approval Enforcement

Cart writes are deterministic and gated by code:

1. The server resolves proposal candidate IDs from the current conversation's candidate registry.
2. The server normalizes the resolved product identities.
3. The server creates a plan ID and source hash.
4. The server signs the plan with `SMARTCART_APPROVAL_SECRET`.
5. The extension validates the signed plan with the backend before commit.
6. The extension navigates only approved Walmart product URLs.
7. The extension rechecks product identity, price drift, stock state, selected store, and Add-button scope before any click.
8. The extension adds only approved quantities and reports any failures.

If a plan changes after signing, token validation fails.

`SMARTCART_LIVE_WRITES_ENABLED=false` is the default. In read-only verification mode, SmartCart performs proposal approval and product-page identity checks but must click zero Add buttons. Live cart writes require setting `SMARTCART_LIVE_WRITES_ENABLED=true` in `.env` and restarting the backend.

## Verification Challenges

If Walmart displays a login screen, CAPTCHA, bot challenge, or unexpected verification screen, SmartCart stops automation and asks the user to complete the challenge manually.

## Production Warning

Commercial deployment requires an approved retailer integration, retailer permission, privacy and security review, abuse monitoring, robust secret management, and stronger browser automation controls.
