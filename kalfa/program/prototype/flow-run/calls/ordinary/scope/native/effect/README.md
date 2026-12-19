# Can Effect show what a native step needs?

Run `watch_request` twice. The trial asks the sandbox to watch 41. The ordinary run asks
the project's listener to watch 42. The person running either flow writes no TypeScript.

[The declaration](./declaration.ts) names one operation. [The handler](./handlers.ts)
uses it. This is a research adapter around the existing `Program.inputs`.

```ts
const watchReviews = actor("changes", ReviewUpdates);
const watchRequest = native("watch_request", Ready, watchReviews);

const watcher = watchRequest.handle(({ request }) => watchReviews({ request }));
```

- `changes` names the slot the caller fills for this child. `ReviewUpdates` says what the
  listener must accept and which events the child expects to keep receiving.
- The return type of `watchReviews({ request })` carries
  `Actor<"changes", "watch_reviews", "review-updates.v1">` in Effect's required services.
  A helper contributes its own requirements. The handler can use any subset of the declared
  operations. Adding an undeclared one fails type checking.
- [The adapter](./native.ts) makes the same information available to a checker as plain data
  before it loads the handler. Its per-message Layer can make a request with no destination.
  [The host](./connect.ts) checks the supplied listener's contract before starting the child.
  The host sends the request through the ordinary journaled tool.

## Try both ways to get the list

With Node 26.13.0 and the repository's pinned pnpm, run from the repository root

```sh
pnpm install --frozen-lockfile
d=kalfa/program/prototype/flow-run/calls/ordinary/scope/native/effect
pnpm exec tsc -p "$d"
pnpm exec tsc -p "$d/infer"
node --input-type=module -e "import { watchRequest } from './$d/declaration.ts'; console.log(JSON.stringify(watchRequest.manifest, null, 2))"
node "$d/infer/read.mjs" onReady
node "$d/infer/read.mjs" program
pnpm exec vitest run "$d"
node --test "$d/lifetime.cases.ts" "$d/infer/check.mjs"
```

The first two lists agree. The [compiler experiment](./infer/read.mjs) uses TypeScript's
unstable checker API to read the handler's inferred requirements. It looks up the schemas
in an operation catalog. The third list includes both branches of a separate program.
Try `helper`, `none`, `optional` and `broadWatch` in place of `program`. A broad service
leaves the operation unknown and the command refuses it. An optional lookup has no required
service, even when it can use a service the host supplied.

To see the editor error, temporarily remove the final `, watchReviews` argument from
`native(...)` in the declaration. Run `pnpm exec tsc -p "$d"` and look for the missing
`Actor` at `watchRequest.handle(onReady)`. Restore the argument before running the tests.

## What the examples establish

| Try                                                                 | Outcome                                                                                                                 |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [Give one child its listener](./native.test.ts)                     | Its sibling still needs one. A union alone loses the number of uses.                                                    |
| [Pass the general process service through](./services.test.ts)      | An optional lookup can send extra mail with no change in the inferred needs.                                            |
| [Reuse a listener or a Layer that captured it](./lifetime.cases.ts) | Both runs can use the first listener. A service acquired only around start can also be released before the first input. |
| [Keep a request or its maker across calls](./native.test.ts)        | The adapter refuses it. Reusing the Effect that looks up the current maker works.                                       |
| [Widen the catalog to Program.Plain](./catalog.test.ts)             | A missing service can go unnoticed until initialization.                                                                |
| [Use a custom schema check](./infer/check.mjs)                      | The generated JSON can lose a constraint. The sample compares exact documents for simple fields only.                   |

This models one outgoing request per input. Listeners are memory processes with stable names.
The host supplies their example contracts. The tests exercise requests and check event declarations.
They do not implement the return stream, discover live contracts, pin actor identities, persist bindings
or isolate arbitrary JavaScript. Authorization, retries, replacement, and evidence that a review
actually happened still need checks at delivery and on receipt. No cloud deployment or GitHub call ran.
