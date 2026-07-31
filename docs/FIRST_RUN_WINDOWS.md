# First Run On Windows

This guide is written for the project owner. You do not need to manually find a terminal or edit configuration files by hand.

SmartCart project folder:

`C:\Users\jacob\OneDrive\Documents\SmartCart`

Chrome unpacked extension folder:

`C:\Users\jacob\OneDrive\Documents\SmartCart\apps\extension\dist`

## A. What SmartCart Currently Is

SmartCart is a local proof-of-concept conversational Walmart cart assistant. You describe what you want, SmartCart searches visible Walmart pages through your own Chrome session, proposes products, and waits for your approval before adding anything.

SmartCart does not check out, does not place orders, does not handle payment, and does not ask for Walmart credentials.

## B. What The Backend Does

The backend is a local server running on your computer at:

`http://127.0.0.1:4317`

It talks to OpenAI using the API key stored in your local `.env` file. The key stays on your computer and is never bundled into the Chrome extension.

## C. Why The Chrome Extension Is Needed

The backend is not allowed to access Walmart directly. The Chrome extension uses the Walmart.com tab you opened yourself, with the store and sign-in session you selected manually.

## D. What Remains Local

These stay on your computer:

- `.env`
- OpenAI API key
- SmartCart approval secret
- Chrome extension ID setting
- Local server process
- Built extension files

SmartCart never stores Walmart passwords, cookies, payment details, delivery addresses, or checkout information.

## E. What The Helper Files Do

- `SETUP_SMARTCART.cmd`: installs dependencies, creates safe local config, builds, and runs checks.
- `SET_OPENAI_KEY.cmd`: safely saves your OpenAI API key locally without showing it.
- `SET_EXTENSION_ID.cmd`: saves the exact Chrome extension origin after Chrome shows the extension ID.
- `START_SMARTCART.cmd`: starts the local backend when configuration is ready.
- `SMARTCART_DOCTOR.cmd`: shows safe diagnostics without printing secrets.
- `OPEN_EXTENSION_FOLDER.cmd`: opens the exact `dist` folder Chrome needs and copies the path to the clipboard.

## F. Exact First-Run Order

1. Double-click `C:\Users\jacob\OneDrive\Documents\SmartCart\SETUP_SMARTCART.cmd`.
2. Double-click `C:\Users\jacob\OneDrive\Documents\SmartCart\SET_OPENAI_KEY.cmd`.
3. Double-click `C:\Users\jacob\OneDrive\Documents\SmartCart\OPEN_EXTENSION_FOLDER.cmd`.
4. Load the unpacked extension in Chrome using the steps below.
5. Copy the extension ID shown by Chrome.
6. Double-click `C:\Users\jacob\OneDrive\Documents\SmartCart\SET_EXTENSION_ID.cmd`.
7. Double-click `C:\Users\jacob\OneDrive\Documents\SmartCart\START_SMARTCART.cmd`.

## G. Exact Chrome Clicks

1. Run `OPEN_EXTENSION_FOLDER.cmd`.
2. Keep that Explorer window open.
3. Open Google Chrome.
4. Click the address bar.
5. Enter `chrome://extensions`.
6. Turn on **Developer mode**.
7. Click **Load unpacked**.
8. Select the exact `dist` folder opened by the helper.
9. Confirm **SmartCart** appears in the extensions list.
10. Copy the extension ID displayed by Chrome.
11. Run `SET_EXTENSION_ID.cmd`.
12. Paste only the extension ID into the helper.
13. Restart SmartCart using `START_SMARTCART.cmd`.
14. Open Walmart manually.
15. Sign in manually.
16. Select a Walmart store manually.
17. Refresh the Walmart tab after installing or rebuilding the extension.
18. Open the SmartCart extension side panel.

To reload after rebuilding:

1. Open `chrome://extensions`.
2. Find SmartCart.
3. Click the circular reload button on the SmartCart extension card.
4. Refresh the Walmart tab.
5. Open the SmartCart side panel again.

## H. Exact First Test

Use this message:

> Build a Walmart cart proposal for one loaf of inexpensive white sandwich bread and one jar of creamy peanut butter. Keep the estimated total under $10. Do not add anything until I approve.

Before approval, confirm the Walmart cart has not changed.

The side panel should show `Read-only verification mode`. After approval, click **Verify Approved Items** and confirm SmartCart reports the exact approved bread and peanut butter are ready to add without changing the Walmart cart.

For a later one-item live-cart retest, set `SMARTCART_LIVE_WRITES_ENABLED=true` in `.env`, restart SmartCart, reload the extension, and approve exactly one low-risk item. Set it back to `false` after the test.

Checkout is never part of this test.

## I. Troubleshooting

### SmartCart Says Backend Offline

Double-click `START_SMARTCART.cmd`.

### SmartCart Says API Key Missing

Double-click `SET_OPENAI_KEY.cmd`, then restart with `START_SMARTCART.cmd`.

### SmartCart Says Extension Origin Missing

Open `chrome://extensions`, copy the SmartCart extension ID, then double-click `SET_EXTENSION_ID.cmd`.

### Chrome Cannot Load The Extension

Double-click `OPEN_EXTENSION_FOLDER.cmd`. In Chrome, choose the folder that opened. It must be the `dist` folder, not the source folder.

### Walmart Shows A Login Or CAPTCHA

Complete it manually in Chrome. Do not paste Walmart credentials into SmartCart or Codex.

### Product Search Or Add Button Fails

Stop the test. Run `SMARTCART_DOCTOR.cmd`, then collect a failure report using `docs/FIRST_LIVE_WALMART_TEST.md`.

## J. Safety Boundaries

- SmartCart never places an order.
- SmartCart never proceeds to checkout.
- SmartCart never asks for Walmart credentials.
- SmartCart does not add anything unless `SMARTCART_LIVE_WRITES_ENABLED=true` and you explicitly approve the proposal.
- If Walmart shows a CAPTCHA or verification challenge, SmartCart should stop and report it.
