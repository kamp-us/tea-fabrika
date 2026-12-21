---
summary: "What GitHub and Cloudflare can tell us about a lost close reply while the bot hands over its writes, and how other systems handle unfinished work."
---

# An old bot write during handover

Sources checked on 2026-12-20 for [Who finishes an old bot write when a program takes over?](https://github.com/kamp-us/tea-fabrika/issues/3789).

## GitHub

- The [REST pull request update](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request) sets `state` to
  `closed` or `open`. It returns 200 on success. The request has no documented attempt ID or expected revision.
  GitHub's [conditional request rules](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests)
  explicitly exclude PATCH and other writes unless the endpoint says otherwise. This one does not. An ETag can save
  reads, but cannot give the close a condition.
- The [REST timeout documentation](https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#timeouts)
  says GitHub ends requests that take more than 10 seconds to process and can change that limit. It promises no
  rollback of effects. A client timeout starts from a different clock and can lose a successful reply.
  [HTTP semantics, section 9.2.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2) explains why a lost
  response leaves the outcome in doubt and why safe retries need known repeat behavior or proof of nonapplication.
- [GraphQL close](https://docs.github.com/en/graphql/reference/pulls#closepullrequestinput) takes a PR ID and an
  optional `clientMutationId`, also returned in its reply. The schema promises no duplicate suppression, result lookup
  by that ID or rejection of old requests. [Enqueue](https://docs.github.com/en/graphql/reference/pulls#enqueuepullrequestinput)
  also accepts `expectedHeadOid`. [Dequeue](https://docs.github.com/en/graphql/reference/pulls#dequeuepullrequestinput)
  accepts a PR ID and the client ID. A head check concerns the commit, so even a matching head says nothing about a
  change of writer on an unchanged commit.
- A [PR read](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request) returns the observed state.
  The [timeline](https://docs.github.com/en/rest/issues/timeline#list-timeline-events-for-an-issue) can show
  [close events](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types#closed) with an event ID, actor
  and time. These identify a change that occurred. They carry no documented original request identity linking one
  close to one saved bot attempt.
- GitHub warns that [reusing the name of a renamed repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/renaming-a-repository)
  breaks its redirects. A path and a display number alone cannot establish a lasting link across a move.
  Resolve the host identity behind an old address before narrowing the possible targets.
- [Revoking an installation token](https://docs.github.com/en/rest/apps/installations#revoke-an-installation-access-token)
  makes the token unusable. This does not establish whether an earlier authenticated call can still take effect.
- [Webhook deliveries](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/troubleshooting-webhooks)
  can take minutes and arrive out of order. GitHub does not automatically retry failed deliveries, but they can be
  [redelivered](https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks) for
  three days. Receiving a close is evidence of a past change. Missing one is weak evidence about a request still on
  the way.

## Cloudflare

- A Worker [version and deployment](https://developers.cloudflare.com/workers/versions-and-deployments/) capture code
  and choose traffic routing. Stored data changes have their own lifetime.
  [Version skew](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/#version-skew)
  can occur while an update spreads through the network, even beyond deliberate split traffic.
- [HTTP invocation limits](https://developers.cloudflare.com/workers/platform/limits/#duration) have no fixed wall
  time while the client stays connected. After the reply or disconnect, `waitUntil` can extend work by up to 30
  seconds. The separate 20-minute grace period concerns routine Cloudflare runtime updates. It is not an application
  deployment completion guarantee.
- [Durable Object code updates](https://developers.cloudflare.com/durable-objects/deployments/durable-objects-code-updates/)
  default to deferring for up to five minutes while the old object is active. The wait can end in a reset without
  finishing an operation. Immediate mode resets the object instead. Neither mode documents canceling or rolling back
  a request already sent to GitHub.
- Cloudflare checks [which object is current](https://developers.cloudflare.com/durable-objects/platform/known-issues/#global-uniqueness)
  when it receives an event or accesses storage. An earlier event can run on without accessing storage and never
  notice a replacement. A new Worker can even reach a previous version of its object. A durable decision before
  each outside call leaves something the next version can check. Serving one response on new code proves less.

## What the evidence establishes

Consider a close sent before activation that has no saved reply. The new writer reads an open PR on the same head.
That observation matches both a close still in transit and a close that never reached GitHub. A new enqueue can
succeed before a delayed close arrives. If the PR is closed, reopened, then hit by a repeat close, the final state
changes again. Repeating a state assignment without any intervening change is a much narrower case.

A correlated successful reply proves that GitHub accepted that call. A recorded close or closed PR can establish a
desired state was reached, even if someone else reached it. If several callers can produce the same event, attribution
to the lost attempt requires stronger evidence. A known unsent attempt, a definitive rejection before mutation, or
a correlated completion can resolve the question of that particular call. Any other already sent attempts still need
their own evidence.

A local authority check can stop future dispatches through that check. It does not reach into an already sent
request. The published APIs give no way to drain GitHub's pending PR closes, deduplicate a close by attempt ID, or
reject it because a newer project writer has taken over. A quiet interval, a successful deploy, a second open read,
and a missing webhook do not establish that condition under the documented contracts.

## Other systems

- Unix separates naming from lifetime. [Linux unlink](https://man7.org/linux/man-pages/man2/unlink.2.html) removes a
  name while open handles keep the underlying file alive. [flock](https://man7.org/linux/man-pages/man2/flock.2.html)
  holds the lock on the open file description until explicit unlock or the last associated handle closes. The
  lesson is that switching a name does not retire all existing rights to act.
- OTP's [gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html#receive_response/2) distinguishes abandoning
  a reply from continuing to wait by request ID. A timeout ends a wait and may discard a later reply. It does not
  promise to undo the server's work. The request and its wait have different lifetimes.
- Elm gives its runtime [commands and subscriptions](https://guide.elm-lang.org/effects/) to carry out effects and
  receive messages. A new model value alone does not cancel previously dispatched HTTP commands. The lesson is to
  retain the context needed to interpret an answer even as the current model changes.
- Discord's [Create Message](https://docs.discord.com/developers/resources/message#create-message) accepts a nonce
  (a caller's unique value) with `enforce_nonce`. In a recent window, a repeat by the same author returns the prior
  message without a second creation. This is an explicit server-side duplicate rule with a limited lifetime.
  GitHub's close contract has no equivalent documented promise.

These are contract limits, not measurements of GitHub's internal processing. They cannot establish a maximum delay
from our last send to its final possible effect, that GitHub implements no hidden deduplication, or that a specific
lost reply caused a specific event. The handover test needs to exercise the delayed-write case independently of live
GitHub timing.
