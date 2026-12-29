# Unlimited custom test regression checks

The question bank is never mutated by these tests. Do not run the browser test against production or point this fixture at a real Supabase project.

## Unit and handler integration tests (Node 22+)
```sh
node --test tests/unlimited-custom-tests.test.mjs
```

The actual create/start/resume handlers run against a synthetic 3,275-question bank with a deliberately small API row cap. Coverage includes 1, 100, 150, 1,001, 3,275 and 5,000 requested questions; filtering, unique IDs, full-pool selection, capped responses, bounded content loading, missing-data rejection, deduplicated prefetch, retries, wall-clock deadline, entitlements, failure cleanup, autosave and complete analytics.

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

It signs in to the fake auth service, selects all 3,275 synthetic questions, starts an attempt, answers the last question, injects a question-content timeout before first render and a manifest timeout on refresh, checks that the attempt stays in progress and its saved answer survives retries, submits, verifies that the score is visible despite a review timeout, retries and paginates the review, and opens performance analytics. A second ten-question fixture with a genuinely expired persisted deadline is automatically submitted. The fake HTTP service intentionally limits reads to 137 rows per request and is bound to localhost. Restart the fixture before each smoke test.

The browser fixture simulates Supabase auth, REST, and scoring; it is not an authenticated production Supabase integration test. Separately, the live version of the existing `finalize_attempt` SQL was run in an isolated PGlite PostgreSQL fixture with 3,275 synthetic rows, verifying score/counts, dropped-question treatment, automatic submission, ownership and duplicate-submission checks. The existing scoring function is unchanged.

## Actual Supabase verification (2026-12-29)

The production question bank contained 3,375 published questions. Database testing used newly inserted, transaction-local custom tests, memberships, attempts and response rows, with an explicit rollback for every size. No existing rows were edited. The database role was switched to `authenticated` with the test owner's claims for the read and finalize operations, retaining RLS. Separate flat queries were used for the question body, options, statements, matching items, passage and review-only fields; the existing scoring RPC finalized each temporary test with all responses accounted for.

| Questions | Manifest + response count (ms) | Final 10-question page (ms) | Final 20-question review (ms) | Scored |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 57 | 73 | 158 | 100 |
| 500 | 252 | 64 | 142 | 500 |
| 950 | 499 | 70 | 137 | 950 |
| 1,000 | 504 | 85 | 152 | 1,000 |
| 3,375 | 1,864 | 66 | 169 | 3,375 |

The full-bank test also verified every 500-row manifest and response page. Times are observed database execution times for the tested samples, not guarantees of browser/network latency. Before the index migration, a nested query timed out at 500 questions and a passage lookup timed out at 1,000. The additive migration `20261229132716_add_question_access_lookup_indexes.sql` adds only indexes, leaving the eight-second timeout and RLS policies unchanged. A small local fixture confirmed the migration preserved row fingerprints before application. After the live tests, before/after count and ordered row digests matched for questions, tests, test_questions, test_attempts, attempt_responses, passages and answers. An unrelated authenticated principal saw zero rows for the owner's attempt and responses.

The actual database tests exercise the real SQL/RLS/scoring engine; the automated Chromium browser tests independently exercise the application with the isolated localhost fixture. They do not manufacture a user's production JWT or modify existing attempts to simulate an authenticated browser session.
