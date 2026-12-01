# DataForSEO buyer-question checks

## What Picshaw uses this for

An owner can submit a public business question from **AI evidence** in the authenticated portal. Picshaw captures one ChatGPT response through DataForSEO, saves its answer and source links, and checks whether those source links include the workspace's domain. The answer, collection time, model, geography and sources stay together so the observation can be reviewed later.

This is useful for selecting content improvements and preparing evidence for a prospect conversation. A missing citation is one observation, not proof that a business is absent from every answer. Reported brand names are labelled as brands, not automatically classified as competitors.

The existing Google AI Overview and ChatGPT **database research** remains separate. It searches previously collected domain citations, whereas a buyer-question check requests a new response for a chosen question.

## Operation

1. Sign in to `https://app.picshaw.com/platform/ai-visibility` with the approved workspace account.
2. Enter a 20–500-character public buyer question, ideally naming the service and market.
3. Review the question and consent to the DataForSEO request, then select **Run buyer-question check**.
4. Inspect the answer, cited URLs, recorded model and collection date. Compare relevant source pages with the business's own service pages.
5. **Load saved check** and **Refresh check** read stored records only. An identical question for the same domain reuses its job within 24 hours. Another question requires an explicit new submission.

No recurring scans, outbound messages, credit purchases or auto-recharge are created by this release. Customer expansion remains subject to the existing pilot account, workspace and approved-domain configuration.

## Provider contract and costs

- Endpoint: `POST https://api.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced`.
- One task per request: the question, United States (`2840`), English (`en`) and `force_web_search: true`.
- Published Live price verified 30 November 2026: **$0.004 per returned result**. Published turnaround is up to 120 seconds on average; it can vary.
- The application reserves 4,000 microdollars before the external request and records the actual response cost. The existing account and workspace budgets are shared with database research.
- Literal `%` and `+` are escaped for the provider's documented keyword decoding. The requested and returned question are verified.
- Only returned `sources` are citations. `search_results`, brand URLs and links appearing only in answer text do not count as cited sources.
- Stored answers are capped at 20,000 characters, source links at 100 and reported brands at 50. The interface renders answers as plain text.

Sources: [endpoint documentation](https://docs.dataforseo.com/v3/ai_optimization/chat_gpt/llm_scraper/live/advanced/), [LLM Scraper pricing](https://dataforseo.com/pricing/ai-optimization/llm-scraper), [LLM Mentions pricing](https://dataforseo.com/pricing/ai-optimization/llm-mentions).

## Privacy, reliability and recovery

Credentials stay in the existing server environment. The server derives the domain and organisation from the authenticated workspace rather than accepting them from the browser. Jobs are stored through dedicated private-schema functions; browser roles and the runtime role cannot directly read or write the tables. Reads verify the current session and membership and return only the originating user's evidence.

The job is persisted before dispatch. Repeated clicks cannot dispatch it twice, and the shared budget row serializes reservations. Unknown outcomes retain their reservation and stop further spending until reconciled. Neither status refresh nor page load sends a provider request. Public responses omit provider identifiers and private billing fields.

The request has a 180-second server budget and a bounded provider timeout. This is a durable synchronous request, not a distributed background worker. If the browser loses the response, use the saved job to check status. If a provider charge or response is uncertain, investigate the saved job and provider account before any new request; do not replay the paid POST.

## Verification

`npm run check:buyer-questions` checks provider normalization, request/authentication boundaries, UI lifecycle and recovery, database access and accounting, and the runtime against the actual SQL migrations using synthetic responses. The database tests use an isolated PostgreSQL WASM instance, not the hosted database. Existing DataForSEO and tenant tests remain applicable.

A production build and authenticated real-provider run are separate checks. Do not describe a synthetic response or an unauthenticated page check as proof of live billing or a completed owner workflow.

## Next useful integrations

1. Google organic results and AI Overview sources for the same chosen questions.
2. Labs keyword rankings and search competitors, with a service/location-query fallback for domains with little database coverage.
3. A fixed set of buyer questions with comparable historical observations and an explicit observation count.
4. Search Console and analytics to connect visibility changes to actual visits and enquiries.

These additions are not implemented by this release. DataForSEO search-volume and traffic estimates should not be described as measured customer visits, leads or revenue.
