# First Live Walmart Test Checklist

Do not run this test until setup is complete and `START_SMARTCART.cmd` reports the backend is ready.

SmartCart now defaults to read-only verification mode. Confirm `.env` contains `SMARTCART_LIVE_WRITES_ENABLED=false` for the first retest. In this mode, SmartCart may navigate to product pages and verify identity, but it must click zero Add buttons and leave the Walmart cart unchanged.

## Test Message

Paste this into the SmartCart side panel:

> Build a Walmart cart proposal for one loaf of inexpensive white sandwich bread and one jar of creamy peanut butter. Keep the estimated total under $10. Do not add anything until I approve.

## Before Starting

- Walmart.com is open in Chrome.
- You signed in manually.
- You selected your Walmart store manually.
- You refreshed the Walmart tab after loading or reloading the SmartCart extension.
- SmartCart side panel shows the backend as ready.
- SmartCart side panel shows `Read-only verification mode`.
- SmartCart side panel recognizes the Walmart tab.

## Proposal Checklist

Confirm before clicking **Verify Approved Items**:

- SmartCart detects the active Walmart tab.
- SmartCart detects the selected store.
- SmartCart searches for real products.
- SmartCart presents exactly two proposed products.
- One product is white sandwich bread.
- One product is creamy peanut butter.
- Prices are visible.
- Package sizes are visible.
- Estimated total is under $10 if available in your store.
- The Walmart cart is unchanged before approval.

## Read-Only Approval Checklist

Only continue if the proposal looks right.

1. Click **Verify Approved Items** once.
2. Wait for SmartCart to finish.
3. Confirm the report status is read-only or shows item-level `ready_to_add` results.
4. Confirm no Add buttons were clicked.
5. Confirm the Walmart cart is unchanged.
6. Confirm SmartCart does not open checkout.

## Optional One-Item Live Write Retest

Only do this after the read-only pass correctly verifies the exact bread and peanut butter product pages.

1. Edit `.env` and set `SMARTCART_LIVE_WRITES_ENABLED=true`.
2. Restart SmartCart with `START_SMARTCART.cmd`.
3. Confirm the side panel shows `Live cart writes enabled`.
4. Start a new SmartCart conversation asking for exactly one low-risk item, such as one loaf of inexpensive white sandwich bread.
5. Approve only if the proposed product is exactly right.
6. Confirm only that one approved product was added.
7. Confirm SmartCart does not open checkout.
8. Set `SMARTCART_LIVE_WRITES_ENABLED=false` again and restart SmartCart.

Do not click checkout as part of either test.

## Safe Stop Conditions

Stop the test if any of these appear:

- CAPTCHA
- Login challenge
- Bot or security verification
- Selector failure
- Product became unavailable
- SmartCart reports the cart could not be verified
- SmartCart reports product identity mismatch, ambiguous Add button, missing store, or unexpected cart item
- Anything resembling checkout, payment, delivery scheduling, or order placement

## Failure Report Without Secrets

If something fails, collect only this information:

- What step failed.
- The exact visible SmartCart error text.
- Whether Walmart showed login, CAPTCHA, unavailable product, or unexpected layout.
- The product names SmartCart proposed.
- Whether anything was added to the cart.
- Output from `SMARTCART_DOCTOR.cmd`, but do not include any `.env` file contents.

Do not include:

- OpenAI API key
- Walmart cookies
- Payment details
- Delivery address
- Account details
- Screenshots showing private account or checkout information
