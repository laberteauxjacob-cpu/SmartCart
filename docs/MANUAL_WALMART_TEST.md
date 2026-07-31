# Manual Walmart Test

Automated tests use local fixtures only. Do not claim live Walmart behavior is verified until this manual test is completed.

## Steps

1. Install dependencies:

   ```powershell
   pnpm install
   ```

2. Create `.env` from `.env.example` and set `OPENAI_API_KEY`.

3. Start the backend:

   ```powershell
   pnpm dev:server
   ```

4. Build the extension:

   ```powershell
   pnpm build
   ```

5. Open Chrome and go to `chrome://extensions`.

6. Enable Developer mode.

7. Click **Load unpacked** and select `apps/extension/dist`.

8. Open `https://www.walmart.com/`.

9. Sign in manually.

10. Select a local store manually.

11. Open the SmartCart side panel.

12. Submit:

    > Build a Walmart cart for two adults for four days under $100. Include smash burgers, chicken quesadillas, chicken with rice and broccoli, breakfasts, and snacks. We already have ketchup and rice. No spaghetti.

13. Review the proposal and confirm the Walmart cart has not changed yet.

14. Confirm the SmartCart side panel shows `Read-only verification mode`.

15. Click **Verify Approved Items**.

16. Confirm the item-level report says the approved items are ready to add.

17. Confirm the Walmart cart is still unchanged.

18. Confirm SmartCart does not proceed to checkout.

For an intentional live-cart test, set `SMARTCART_LIVE_WRITES_ENABLED=true` in `.env`, restart SmartCart, reload the extension, and test only one low-risk item first. Set it back to `false` after the test.

## Troubleshooting

### No Selected Store

Open Walmart.com directly, choose the store manually, then refresh the SmartCart side panel status.

### User Is Logged Out

Sign in manually in the Walmart tab. SmartCart must not ask for or handle the password.

### Search Layout Changed

If SmartCart reports that product candidates cannot be found, Walmart may have changed visible markup. Inspect `apps/extension/src/content/walmart/walmartSearchParser.ts` and update semantic selectors.

### Add Button Cannot Be Found

SmartCart looks for a single visible Add button scoped to the main product purchase area and avoids checkout, buy-now, recommendation, sponsored, and related-product areas. If Walmart changes button text or placement, update `walmartProductPage.ts`.

### Product Became Unavailable

SmartCart reports the item failure and continues unless a serious challenge appears. Ask the assistant to find a replacement.

### Cart Quantity Cannot Be Verified

The first version verifies quantities from visible cart lines. If Walmart hides or changes quantity controls, SmartCart reports the mismatch rather than pretending success.

### CAPTCHA Or Challenge Appeared

Complete the challenge manually. SmartCart stops automation when verification is detected.

### Local Backend Unavailable

Run:

```powershell
pnpm dev:server
```

Then reopen or refresh the side panel.

### OpenAI API Key Missing

Set `OPENAI_API_KEY` in `.env` and restart the backend.
