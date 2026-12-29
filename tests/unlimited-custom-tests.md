# Unlimited custom test regression checks

The question bank is never mutated by these tests. Do not run the browser test against production or point this fixture at a real Supabase project.

## Unit and handler integration tests (Node 22+)
```sh
node --test tests/unlimited-custom-tests.test.mjs
```

The actual create/start/resume handlers run against a synthetic 3,275-question bank with a deliberately small API row cap. Coverage includes 1, 100, 150, 1,001, 3,275 and 5,000 requested questions; filtering, unique IDs, full-pool selection, capped responses, bookmark/content loading, entitlements, failure cleanup, autosave and complete analytics.

## Browser smoke test (optional)
Install Python Playwright and Chromium in your development environment. With local-only fixture credentials, build the application:
```sh
npm ci
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_test_only SUPABASE_SERVICE_ROLE_KEY=sb_secret_local_test_only npm run build
```
Run these in two separate terminals on the same localhost:
```sh
python tests/fixtures/unlimited-postgrest.py
```
```sh
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_test_only SUPABASE_SERVICE_ROLE_KEY=sb_secret_local_test_only npm run start -- -H 127.0.0.1 -p 3000
```
Run the browser check (use CHROMIUM_EXECUTABLE only if using a separately installed Chromium binary):
```sh
python tests/unlimited-browser-smoke.py
```

It signs in to the fake auth service, selects all 3,275 synthetic questions, starts an attempt, answers the last question, refreshes, checks autosave, submits, and verifies the last question in the review and opens performance analytics. The fake HTTP service intentionally limits reads to 137 rows per request and is bound to localhost. Restart the fixture before each smoke test.

The browser fixture simulates Supabase auth, REST, and scoring; it is not an authenticated production Supabase integration test. Separately, the live version of the existing `finalize_attempt` SQL was run in an isolated PGlite PostgreSQL fixture with 3,275 synthetic rows, verifying score/counts, dropped-question treatment, automatic submission, ownership and duplicate-submission checks. No schema migration is needed.
