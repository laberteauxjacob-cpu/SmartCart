# First Live Walmart Test Checklist

Do not run this test until setup is complete and `START_SMARTCART.cmd` reports the backend is ready.

## Test Message

Paste this into the SmartCart side panel:

> Build a Walmart cart proposal for one loaf of inexpensive white sandwich bread and one jar of creamy peanut butter. Keep the estimated total under $10. Do not add anything until I approve.

## Before Starting

- Walmart.com is open in Chrome.
- You signed in manually.
- You selected your Walmart store manually.
- You refreshed the Walmart tab after loading or reloading the SmartCart extension.
- SmartCart side panel shows the backend as ready.
- SmartCart side panel recognizes the Walmart tab.

## Proposal Checklist

Confirm before clicking **Build Walmart Cart**:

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

## Approval Checklist

Only continue if the proposal looks right.

1. Click **Build Walmart Cart** once.
2. Wait for SmartCart to finish.
3. Confirm only the approved bread and peanut butter were added.
4. Confirm SmartCart verifies the resulting cart.
5. Confirm SmartCart does not open checkout.
6. Do not click checkout as part of this test.

## Safe Stop Conditions

Stop the test if any of these appear:

- CAPTCHA
- Login challenge
- Bot or security verification
- Selector failure
- Product became unavailable
- SmartCart reports the cart could not be verified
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
