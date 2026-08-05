# Retailer Integration Boundaries

SmartCart is a safety-first shopping assistant. Retailer integrations must use supported public surfaces, explicit user authorization, and conservative browser automation only where already approved.

## Allowed Near-Term Integrations

- Chrome extension execution on Walmart web with explicit user approval.
- Browser-based product-page, search-result, and cart verification using existing safe parsers.
- Supported retailer links for mobile handoff.
- Future official retailer APIs or partner integrations.

## Prohibited Behavior

SmartCart must not add:

- CAPTCHA bypass or challenge solving.
- Fingerprint modification.
- Proxy rotation.
- Randomized human simulation.
- Private Walmart API reverse engineering.
- Accessibility-based automation of the Walmart mobile app.
- Synchronization of Walmart credentials, cookies, browser profiles, session tokens, addresses, payment data, or account secrets.

## Walmart Mobile App

SmartCart must not automate the Walmart mobile app UI. A true one-tap Walmart-app cart requires an official supported Walmart integration. Until that exists, SmartCart may use:

- paired Chrome extension cart execution,
- reviewable retailer links,
- explicit unsupported execution states,
- future official adapters.

## Freshness and Revalidation

Known product identity can be stored in SmartCart-owned catalog storage. Store-specific price, availability, fulfillment compatibility, and package drift are freshness-sensitive and must be revalidated according to policy before approval or cart execution.

## Data Retention

Catalog and platform stores may retain sanitized product identities, package descriptors, observation timestamps, catalog source, and proposal/job state. They must not retain raw HTML, cookies, tokens, credentials, addresses, payment data, or browser profile files.
