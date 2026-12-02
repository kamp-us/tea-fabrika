# #1975: Line anchors from GitHub review comments

**Hold for the Conversation producer. Not a build plan.** The documented GitHub REST review-comment response cannot supply the host's `outdated` flag, even for a `RIGHT` comment with a complete current range. It also does not bind the line coordinates to the exact commit on the selected side. The [provider evidence and synthetic examples](../research/github-review-comment-line-anchors.md) show why the other published shapes do not close that gap. Keep [#1975](https://github.com/kamp-us/tea-fabrika/issues/1975) open. Do not start laws and build, ship a wrapper or split out an unused core value.

## The boundary on this base

- **Code hosting** owns the eventual line anchor and pure GitHub translation. A line anchor is one file, an inclusive line range and one exact commit. The commit identifies the side; `Outdated` is what the host reported. See the [Code hosting glossary](../../kalfa/codehost/GLOSSARY.md#reviews), [0048](../decisions/0048-each-adapter-is-an-entry-point.md), [0050](../decisions/0050-a-vendor-client-is-its-own-package.md) and [0060](../decisions/0060-delivery-lands-with-git.md).
- **Conversation** owns review-comment reads and the closed data it keeps for a thread's [Anchor](../../kalfa/chat/GLOSSARY.md). The cached [#2181 body](https://github.com/kamp-us/tea-fabrika/issues/2181) calls for two REST lists, including repository review comments, and an anchor on a review-comment thread. The cached [#2184 body](https://github.com/kamp-us/tea-fabrika/issues/2184) calls for a pure reader using Code hosting's translation and the host's flag. The other REST list is issue comments, not a source for the missing review-comment facts. Those bodies do not specify a producer for the missing facts. Do not quietly weaken #2181's requirement or choose what Conversation stores in its place.
- **Local base `8fa82554b`:** [`src/index.ts`](../../kalfa/codehost/src/index.ts) exports core model namespaces; [`src/github/CodeHostGitHub.ts`](../../kalfa/codehost/src/github/CodeHostGitHub.ts) is the adapter entry point. [`Review.ts`](../../kalfa/codehost/src/Review.ts) and [`github/ReviewChecks.ts`](../../kalfa/codehost/src/github/ReviewChecks.ts) model review answers, not review comments. [`Comment.ts`](../../kalfa/codehost/src/Comment.ts) models an ordinary posted comment. Neither [`Read.ts`](../../kalfa/codehost/src/Read.ts) nor [`github/Routes.ts`](../../kalfa/codehost/src/github/Routes.ts) declares a review-comment read. The local `kalfa/chat/` contains the glossary, not a producer to verify. [`GitHub.ts`](../../kalfa/github/src/GitHub.ts) declares REST routes with API version `2022-11-28`; the GraphQL client work is separately held, not a dependency to build here.

## Hold and what lifts it

1. **Conversation names the producer.** Bring back a documented host shape, or documented correlation between host shapes, available to Conversation. Show how it ties the host's comment flag, the selected start and end lines, their side and path in that revision, and the exact commit to the **same comment and comparison**. Explain which coordinate set the producer means for a current comment and an outdated one. A matching ID alone does not prove matching coordinates. A historical deletion after a base change or rename is the strongest case to check.
2. **Review what that source can actually support.** A partial pure translator is an option only if it translates real provider fields into a line anchor for a documented class of comments. Name the supported class, show a provider-shaped positive example and an unavailable example for missing evidence, and reconcile those limits with #2181 and #2184 before writing laws. Missing evidence means unavailable, not a default flag or guessed geometry. If the caller must supply finished geometry, or no documented link ties the missing facts to the same comment, revision and side, stop at evidence. Do not introduce a companion caller protocol, a wrapper that always returns unavailable, or a speculative export.
3. **Until then, leave the surfaces alone.** No core or `/github` exports, errors, settings, routes, service spans, shared laws or Conversation changes. [#1961](https://github.com/kamp-us/tea-fabrika/issues/1961) and [#1966](https://github.com/kamp-us/tea-fabrika/issues/1966) own Code hosting settings and rules; this hold changes neither. No new review-comment reads, comparison or git inference, GraphQL client work, credentials, or publication.

Confidence is high about the gap in the documented REST contract. The open dependency is the Conversation producer, not another choice between mapper signatures. No product laws, generators, integration tests, settings or glossary terms are proposed in this hold.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `.kalfa/quests/codehost-line-anchor-1975-PLAN.md` | Ticket hold and the conditions for resuming #1975 | 0 |
| `.kalfa/research/github-review-comment-line-anchors.md` | Published provider shapes and synthetic examples | 0 |

## Size

1. One local evidence and hold slice: two Markdown records, zero product lines, under one agent hour. No product implementation is sized before the producer is known.

## Findings

No unrelated fix proposed.
