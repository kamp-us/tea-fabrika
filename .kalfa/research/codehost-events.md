---
summary: How a GitHub App hears a repository's events (one webhook per App, signed, no automatic retry, out of order, redeliverable for 3 days), how Probot and Octokit structure the listener, what polling can and cannot fill in, how installation tokens and rate limits work, and how a Cloudflare Durable Object could hold it all. Leans for one process per repository and for events through the process but calls straight to the library. Every outside claim cited.
---

# How do GitHub Apps receive a code host's events, and how would a long-running process on Cloudflare hold them?

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3467, a child of the map
https://github.com/kamp-us/tea-fabrika/issues/3464.

Method: GitHub's docs (docs.github.com), Probot's docs (probot.github.io) and the README files of the Octokit libraries
Probot is built on, and Cloudflare's docs (developers.cloudflare.com). Pages were read on 2026-12-06. Where a source
did not say something, this file says so and marks the claim as a guess. Nothing here was run against GitHub or
Cloudflare. For what the package does today, I read `kalfa/codehost/GLOSSARY.md`, `kalfa/codehost/README.md` and
`kalfa/codehost/src/github/CodeHostGitHub.ts`, and the decision
[0116](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0116-kalfa-has-six-core-pieces.md).

## Answer

A GitHub App gets events as webhooks: GitHub sends an HTTP POST to one URL that you set for the whole App. Each post
carries the event name, a unique delivery id, a signature, and the installation it came from. Three things shape any
listener:

- **GitHub does not retry.** A delivery that gets no 2xx in 10 seconds is marked failed and is not sent again. You
  list failed deliveries and ask for a redelivery yourself, and only for the past 3 days.
- **Order is not promised.** GitHub says it may deliver events in a different order than they happened.
- **A redelivery keeps its delivery id**, so the delivery id is the key that makes a handler safe to run twice.

So the listener must (1) check the signature, (2) save the event durably, (3) answer 2xx fast, (4) work from the saved
event later, and (5) recover gaps by listing deliveries and by reading the host. Probot does only the first and the
dispatch part. It has no queue, no dedupe and no ordering, as far as its docs say.

On Cloudflare, this fits a Worker (checks the signature, picks the object) in front of a Durable Object (saves the
event, dedupes, works through it, keeps the token fresh, sets an alarm for catch-up). A Durable Object runs one thing
at a time and has its own storage and alarms, which is what a listener needs. It does not give ordering of GitHub's
own deliveries; that has to come from reading the host.

Leans (details at the end):

- **One process per repository**, not per installation. 70% sure. The event stream and its saved state belong to a
  repository. The rate-limit budget belongs to an installation, so that part may need one shared object later.
- **Events through the process, calls straight to the library.** 65% sure. Treat a webhook as "something changed
  here, go read it", and read through `@kalfa/codehost` as today.

## What the package does today

`@kalfa/codehost` is request and response. A `Read` or `Write` is a value, run by a `CodeHost` service. The GitHub
host asks for an access grant per ask: `GET /repos/{owner}/{repo}/installation`, then
`POST /app/installations/{id}/access_tokens` narrowed to one repository, and later `DELETE /installation/token` when
it must revoke ([CodeHostGitHub.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/codehost/src/github/CodeHostGitHub.ts)).
Its `watch` exists only on the in-memory host, to test (see
[3183's research](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/research/codehost-watch-and-issue-catch-up.md)).
Nothing in the package hears a webhook, so everything below is new ground.

## 1. How a GitHub App receives events

- **One webhook per App.** The App has one webhook URL and one secret. The REST API for it is `GET /app/hook/config`
  (and its pair), not one per repository
  ([REST: GitHub App webhooks](https://docs.github.com/en/rest/apps/webhooks)). The docs say "you must enable webhooks
  for your GitHub App registration and specify a webhook URL"
  ([Using webhooks with GitHub Apps](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/using-webhooks-with-github-apps)).
  I did not find a sentence that says "events of every installation come to this one URL". The shape of the config
  endpoint and the `installation` field below point that way. Treat it as likely, not quoted.
- **Which events you get follows the App's permissions.** For example, `pull_request` and `pull_request_review` need
  read access to "Pull requests", `check_run` and `check_suite` need "Checks", `status` needs "Commit statuses",
  `workflow_run` needs "Actions", and `merge_group` needs "Merge queues"
  ([Webhook events and payloads](https://docs.github.com/en/webhooks/webhook-events-and-payloads)). `installation`
  and `installation_repositories` come to every App by default: "All GitHub Apps receive this event by default. You
  cannot manually subscribe to this event."
- **The payload names the installation.** "Webhook payloads contain the installation property when the event is
  configured for and sent to a GitHub App" (same page). That is how a router tells which installation an event is for.
- **Some events go only to one App.** For `check_run`, "Only the GitHub App that someone requests to re-run the check
  will receive the rerequested payload." An App that wants every check result of CI that is not its own still uses the
  plain `completed` action, which carries no such limit in the docs.
- **Headers.** `X-GitHub-Event` (event name), `X-GitHub-Delivery` ("A globally unique identifier (GUID) to identify the
  event"), `X-Hub-Signature-256`, `X-GitHub-Hook-ID`, `X-GitHub-Hook-Installation-Target-ID` and `-Type`; the
  `User-Agent` always starts with `GitHub-Hookshot/` (same page).
- **Size.** Payloads are capped at 25 MB; for a larger one "GitHub will not deliver a payload for that webhook event"
  (same page).

## 2. Signatures

- The signature comes in `X-Hub-Signature-256`, as `sha256=` and an HMAC hex digest of the request body, made with your
  webhook secret ([Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)).
- Compare in constant time: "Never use a plain `==` operator." Handle the body as UTF-8 (same page).
- The docs' examples compute the HMAC over the unparsed body, so a listener must keep the raw bytes before it parses
  JSON.
- The secret "should be a random string of text with high entropy"
  ([Best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)).
- On Workers, `crypto.subtle` supports HMAC for sign and verify, and the runtime has `crypto.subtle.timingSafeEqual`,
  "a non-standard extension" that compares "in a way that is resistant to timing attacks"
  ([Workers Web Crypto](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)). The page does not say
  whether `verify()` is constant time, so use sign, then `timingSafeEqual` (a guess that this is the safest reading).

## 3. Delivery, redelivery and ordering

- **10 seconds.** "Your server should respond with a 2XX response within 10 seconds of receiving a webhook delivery."
  A slower answer is a failed delivery, and so is a 4xx or 5xx
  ([Handling webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/handling-webhook-deliveries),
  [Troubleshooting](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/troubleshooting-webhooks)).
- **Queue the work.** "you may want to set up a queue to process webhook payloads asynchronously"
  ([Best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)).
- **No automatic retry.** "GitHub does not automatically redeliver failed webhook deliveries"
  ([Handling failed webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries)).
  The advice is to run a script on a schedule that lists deliveries since its last run, finds those whose `status` is
  not "OK", and redelivers them. "If your server goes down, you should redeliver missed webhooks once your server is
  back up."
- **3 days.** "You can redeliver webhook deliveries that occurred in the past 3 days"
  ([Redelivering webhooks](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks)).
  A gap longer than that cannot be replayed by GitHub.
- **API for an App.** `GET /app/hook/deliveries` (`per_page` up to 100, a `cursor`), `GET /app/hook/deliveries/{id}`,
  and `POST /app/hook/deliveries/{id}/attempts` (answers 202). All need a JWT, not an installation token
  ([REST: GitHub App webhooks](https://docs.github.com/en/rest/apps/webhooks)).
- **Same id on redelivery.** "If you request a redelivery, the `X-GitHub-Delivery` header will be the same as in the
  original delivery" ([Best practices](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)).
  So a saved delivery id is a safe dedupe key.
- **Out of order.** "GitHub may deliver webhooks in a different order than the order in which the events took place"
  ([Troubleshooting](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/troubleshooting-webhooks)).
  The docs I read give no way to restore order. Using each payload's own timestamps is a guess; the safer way is to
  re-read the thing the event is about.
- **Throttling.** "GitHub may temporarily throttle the rate of deliveries to your account" (same page).
- **Not found:** whether GitHub ever delivers the same event twice by itself. The docs I read say nothing, so assume
  yes and dedupe.

## 4. Polling fallbacks

- **The Events API is the wrong tool.** "This API is not built to serve real-time use cases", "event latency can be
  anywhere from 30s to 6h", the timeline holds "up to 300 events" from "the past 30 days", and it is "optimized for
  polling with the ETag header" with an `X-Poll-Interval` header
  ([Events](https://docs.github.com/en/rest/activity/events)). Its event types include pull request, review, issue
  and issue comment events, but not check runs, check suites, statuses or workflow runs
  ([Event types](https://docs.github.com/en/rest/using-the-rest-api/github-event-types)). That page lists what it
  documents and does not say the others are excluded, so this is a reading, not a quote. The events a failed-check
  watcher wants are the ones it lacks.
- **Catch-up is a read, not a stream.** The same shape [3183's note](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/research/codehost-watch-and-issue-catch-up.md)
  found: issues have `since` ("Only show results that were last updated after the given time") and
  `sort=updated`; the issues list also returns pull requests, which carry a `pull_request` key
  ([List repository issues](https://docs.github.com/en/rest/issues/issues#list-repository-issues)). The pull request
  list has `sort=updated` but no `since` ([List pull requests](https://docs.github.com/en/rest/pulls/pulls#list-pull-requests)).
  Reviews and checks are read per pull request and commit, which is what codehost's `Snapshot` already does.
- **Conditional requests are the cheap poll.** Send the saved `etag` as `if-none-match`: "Making a conditional request
  does not count against your primary rate limit" when it answers 304 to an authenticated request
  ([Best practices for the REST API](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)).
- **GitHub itself says to prefer webhooks:** "You should subscribe to webhook events instead of polling the API for
  data" (same page).
- **Fit:** poll only to fill gaps (a restart, a failed delivery older than 3 days, a missed event), on an alarm, with
  conditional requests. Never as the main path.

## 5. Installation tokens and the App's key

- **JWT.** The App proves itself to GitHub with a JWT signed with `RS256`; `exp` "must be no more than 10 minutes
  into the future"; set `iat` "60 seconds in the past" against clock drift
  ([Generating a JWT](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app)).
- **Installation token.** "The installation access token will expire after 1 hour." You make one with
  `POST /app/installations/{id}/access_tokens` and the JWT. The `repositories`, `repository_ids` and `permissions`
  body fields narrow it; without them "the token inherits the app's full access"
  ([Generating an installation access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)).
  This is what codehost's access grant already wraps.
- **Refresh.** GitHub's best practice is "You should cache tokens that you create"
  ([Best practices for creating a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)).
  Octokit's `auth-app` does it this way: tokens live 60 minutes, "This library invalidates them after 59 minutes to
  account for request delays", the default cache holds 15,000, and `refresh: true` bypasses the cache
  ([auth-app.js README](https://github.com/octokit/auth-app.js/blob/main/README.md)). It refreshes when needed, not on a
  timer. A Durable Object can do the same: keep the token and its expiry in storage and make a new one when the
  expiry is near. No alarm is needed for this (a guess about what is simplest).
- **The key.** The App's private key signs the JWT. Where to keep it on Workers (a secret binding) is the usual way
  but I did not read Cloudflare's page for it, so that is a guess.

## 6. Rate limits

- **Primary, REST.** An installation gets "the installation's minimum rate limit of 5,000 requests per hour", 15,000
  on a GitHub Enterprise Cloud organization. It grows by 50 per repository past 20 repositories and "cannot increase
  beyond 12,500 requests per hour"
  ([Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)).
  So the limit belongs to the installation, not the repository.
- **Primary, GraphQL.** "5,000 points per hour per installation", with the same growth and cap
  ([GraphQL limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)).
- **Secondary.** "No more than 100 concurrent requests", "No more than 900 points per minute" for REST endpoints,
  "No more than 90 seconds of CPU time per 60 seconds", and about 80 content-generating requests per minute and 500
  per hour (REST page above). GraphQL has 2,000 points per minute. GitHub "may change these limits without notice".
  I did not find whether a secondary limit counts per installation, per token or per App. That is a guess to settle by
  trying.
- **When limited.** Wait for `retry-after` if it is there; else, if `x-ratelimit-remaining` is `0`, wait until
  `x-ratelimit-reset`; else wait at least a minute, then back off exponentially (REST page above).
- **Be gentle.** "send requests one at a time" (a queue helps), and "wait at least one second between each request"
  when making many writes ([REST best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)).
- **Webhooks cost nothing (my reading).** The docs I read count requests you make, and say nothing of requests GitHub
  makes to you, so receiving an event should spend none of the budget; reading to confirm it does. The cheap path is to
  read only what an event names.
- **Today:** `@kalfa/github` already reads these replies into a typed rate-limit value
  ([limit.ts](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/github/src/internal/limit.ts)), so the library is
  limit-aware per call but has no shared view of the budget.

## 7. How Probot and the Octokit libraries structure the listener

- **Probot** is "a Node.js framework for building GitHub Apps" that takes on "receiving and validating webhooks, and
  doing authentication handstands" ([Probot](https://probot.github.io/docs/)). You write `app.on(eventName,
  callback)`, and `context.payload` holds the event ([Webhooks](https://probot.github.io/docs/webhooks/)). `app.onAny()`
  logs all events.
- **Where it runs.** Either as a Node.js server started with the `probot` binary, or on a serverless platform that
  "takes care of" the HTTP part (AWS Lambda, Azure Functions, Google Cloud Functions, GitHub Actions, Vercel,
  Netlify Functions). It needs `APP_ID`, `WEBHOOK_SECRET` and `PRIVATE_KEY`
  ([Deployment](https://probot.github.io/docs/deployment/)). Cloudflare Workers are not on that page.
- **What it does not say.** Its docs I read say nothing about ordering, redelivery, dedupe or a queue. So a Probot
  app is the thin part: verify, dispatch, authenticate. The rest is the app's job. That matches what we need to add.
- **Octokit's `@octokit/webhooks`** is what does the verify and dispatch. `verifyAndReceive` verifies and then runs
  every handler "in parallel" and rejects with an `.errors` list if any fail. It needs a JSON body, and it documents
  `createWebMiddleware` for "serverless environments like AWS Lambda, Cloudflare Workers, and Vercel"
  ([webhooks.js README](https://github.com/octokit/webhooks.js/blob/main/README.md)). The README does not say what
  request type that middleware takes; check the types before relying on it.
- **Octokit's `@octokit/auth-app`** handles the JWT and installation tokens, with the cache above.
- **Takeaway:** the long-running part (a loop that holds state) is not in Probot. Probot is a request handler. A
  durable listener is the shape we add around it.

## 8. How a Cloudflare Worker and Durable Object hold it

What the docs give us:

- **One object per entity.** "Create one Durable Object per logical unit that needs coordination", and "Do not create a
  single "global" Durable Object that handles all requests." Name them with `getByName()` for "consistent routing"
  ([Rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)).
- **One thing at a time.** "Durable Objects are single-threaded and cooperatively multi-tasked", each with "durable,
  transactional, and strongly consistent storage" private to it
  ([What are Durable Objects](https://developers.cloudflare.com/durable-objects/concepts/what-are-durable-objects/)).
  This serializes handling of one repository's events, but does not reorder what GitHub sent.
- **Memory is not durable.** "In-memory state is reset when the Durable Object hibernates after being idle", so
  "Always persist important state to SQLite storage" (same page and rules page). An idle object can go after 10
  seconds, or 70 to 140 seconds when it cannot hibernate; a code deploy or a runtime update can also reset it
  ([Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)). So a "long-running
  process" is a promise kept in storage and alarms, not in memory.
- **Alarms.** One alarm per object at a time; "Alarms have guaranteed at-least-once execution and are retried
  automatically when the `alarm()` handler throws", with backoff "starting at a 2 second delay" and "up to 6 retries";
  "Alarms do not repeat automatically", so set the next one; and "Your `alarm()` handler should be safe to run
  multiple times" ([Alarms API](https://developers.cloudflare.com/durable-objects/api/alarms/),
  [Rules](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/)). An alarm
  handler has a "maximum wall time of 15 minutes" ([Limits](https://developers.cloudflare.com/durable-objects/platform/limits/)).
- **Throughput.** A "soft limit of 1,000 requests per second" per object (Limits). One repository's webhooks are far
  below that.
- **Worker side.** A Worker can answer and keep working after: "ctx.waitUntil() can extend execution for up to 30
  seconds after the response is sent" ([Context](https://developers.cloudflare.com/workers/runtime-apis/context/)).
  Better to finish the durable write before answering, since the 10-second rule is about the answer.
- **Row size.** A SQLite-backed object's "string, BLOB or table row size" tops out at 8 MB (Limits), and GitHub may send
  25 MB. Save the parts the process needs (event, action, ids, times), not the whole payload.

A shape that follows (this is my design, not a quoted source):

1. **Worker**: reads the raw body, checks `X-Hub-Signature-256`, reads the `installation` and repository from the
   payload, and calls the object named for that repository.
2. **Repository object**: in one storage step, saves the delivery id, event name, action and the facts it needs, and
   ignores a delivery id it has seen. Then answers, so the Worker can answer GitHub with 2xx.
3. **Same object, later**: turns each saved event into a message for a program (a review came in, a check failed, a
   change request closed), and marks it done. Since order is not promised, the message says "this change request
   changed" and the program reads the current state (a `Snapshot`) instead of trusting the event's order.
4. **Alarm**: every so often, list `GET /app/hook/deliveries` since the last run and redeliver failures; and run the
   catch-up reads with ETags. This closes the gaps from section 3 and 4. It must finish within 3 days of the gap.
5. **Events with no repository** (`installation`, `installation_repositories`) go to a small object per installation or
   one per App, since they say which repositories exist and when the App is suspended or removed.

In kalfa's words (0116): the object is a process on the brain node. Its saved events are the process's inbox and
journal on the node's ledger; each event becomes a message; the signature is how GitHub's identity proves itself.
Asking GitHub to redeliver is a task whose doer is GitHub.

## Lean: one process per repository, or per installation

**Lean: per repository.** About 70% sure.

Why:

- Everything an event is about, and everything the process must keep (cursor, seen delivery ids, saved events), is
  about one repository. One object per repository is "the atom of coordination" the Cloudflare docs name, and it
  matches the map's own words, "a long-running process per connected repo"
  ([3464](https://github.com/kamp-us/tea-fabrika/issues/3464)).
- A bad repository (a flood of events, a stuck handler) cannot slow another.
- The map's first run is one repository, so the two choices are the same today. The cheaper one to start is the one
  that matches what we already hold.

What it costs:

- **The rate-limit budget is per installation**, 5,000 an hour shared by every repository of that installation. Many
  repository objects would each spend it without seeing the others. This is the strongest argument for the other
  side.
- **Installation-wide events** need their own home anyway (step 5 above).
- Many small objects mean many alarms to run, but the docs give no limit on object count ("Unlimited").

Per installation would be right if one installation holds many busy repositories and the budget gets tight. Then one
object per installation can hand out the token and the budget while repository objects keep the events. That can be
added later without changing what a repository object holds, which is why I lean per repository first.

## Lean: calls through the process, or straight to the library

**Lean: events through the process, calls straight to the library.** About 65% sure.

Why:

- Reads and writes already work as a library: `CodeHost` mints a narrow grant per ask and handles a rate limit as a
  typed `HostUnavailable`. Nothing about hearing events needs that to move.
- An event is only a hint (order is not promised, a payload can be missing). The right reaction is "read the current
  state", which is a normal `Read`. That keeps one way to read the host.
- Routing calls through the object adds a hop and makes every program depend on that object being up. Reads should
  work while the listener is down.
- "Smallest first", as the map asks.

What it costs:

- **No shared view of rate limits or tokens.** Each ask mints its own grant (three requests) and the library knows
  only its own replies. GitHub asks to send requests "one at a time" and to space writes by a second. A single object
  is the natural queue for that. If the first run hits a secondary limit, put writes (not reads) through the process.
- A cached installation token held by the process could save the extra requests per ask. The docs say to cache tokens.
  Whether the three requests per ask matter against any limit I did not find; the JWT-authenticated calls' own limit is
  not in the pages I read.

So the first run can go straight to the library. If limits bite, the move is to make the process the one holder of the
token and the one door for writes, without changing the `CodeHost` contract.

## What this cannot tell us

- Nothing was run. No webhook was sent to a Worker, no Durable Object was started, no limit was hit.
- GitHub's docs are silent on several points I needed: whether events from all installations arrive at the App's one
  URL (likely, not quoted), whether GitHub ever sends a duplicate by itself, how to restore order, and whether a
  secondary limit counts per installation, per token or per App.
- The 3-day redelivery window is from a GitHub page that describes the UI; I did not confirm the API enforces the same
  window.
- The Events API's "30 days" and the missing check events come from the docs as read; GitHub may change them.
- Probot's docs do not mention ordering or retries, so "Probot does not handle them" means "its docs say nothing", not
  proof.
- Cloudflare's docs do not say that an alarm stops an object from being evicted or that `verify()` is constant time.
- Costs on Cloudflare (requests, duration, storage) were not worked out; for one repository they are likely small, but
  that is a guess.
- The web pages were read through a summarizing reader, so quotes are the reader's copy of the page. Check a quote
  against the page before a decision rests on it.
- Open design points this note does not settle: where the App's private key lives, how to handle a payload over 8 MB,
  how the process learns a repository was added or removed, and whether first-run events are worth building at all
  against polling reads on an alarm (3465 to 3469 may know).
