# SmartCart Codex Rules

This repository is SmartCart, a local Windows-first proof-of-concept for a conversational Walmart cart assistant.

- The project owner is nontechnical. Codex should perform terminal, build, testing, file-location, setup, and environment-validation work itself whenever possible.
- Do not ask the owner to open a generic project terminal. When manual action is unavoidable, give exact absolute paths and click-by-click GUI steps.
- Provide exact absolute paths for Chrome extension folder selection and other manual file-selection steps.
- Never request that an API key be pasted into Codex chat. The OpenAI API key belongs only in the backend `.env` file.
- Never print, log, commit, or bundle secrets. Do not place backend secrets in the Chrome extension.
- After meaningful code changes, run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build`; prefer `pnpm check` as the final sweep.
- Do not claim live Walmart behavior was verified unless a real signed-in manual test was performed.
- Never place an order, proceed to checkout, select payment, reserve delivery, or ask for Walmart credentials.
- Require explicit user approval before any Walmart cart modification.
- Complete and verify one milestone before adding unrelated features.
- Preserve existing working behavior and avoid unnecessary rewrites.
- At task completion, clearly separate what was automated, what was verified, what requires the owner, and what remains unverified.
