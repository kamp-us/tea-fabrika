# What does fabsh need to know about Build?

**Throwaway experiment.** [Open the walkthrough](./try.html) and choose **Swap builders**.
Three builders fit the same declaration. One accepts a fix and says nothing.

In [land.fab](../replies/land.fab), this line listens for every push, including the first one.

```fab
@builder: pushed -> @ci.check
```

## What can change behind that line?

[Build.ts](./Build.ts) declares the arguments, public inputs, events and outputs once. It has one public
input, `fix`. It can report `pushed` and `stuck` many times. Neither event ends the builder.

- [A direct Effect handler](./direct.ts) runs the work when the builder starts and on each fix.
- [An Elm-style Tea machine](./elm.ts) sends a command to do the work and handles its result in private.
  It subscribes before startup can report the first push. It remembers the latest head.
- [A silent handler](./silent.ts) reports the first push and returns from every fix without a result.

[The driver](./run.ts) started each builder on ticket 7, then sent `rename`, `needs key` and `rename`.
The first two reported `pushed A`, `pushed B`, `stuck`, `pushed B`. A change to the latest head alone would
miss the second push of B. The third reported only `pushed A`. The same caller could send none of
`attempt_ok`, `AttemptFinished`, `finished` or `pushed`. The input check also refused a `head` added to `fix`.

The direct handler needed less code here. The machine's extra state never affected the next decision.
A program whose next action depends on its history can use a machine behind the same declaration.

## When does the caller need a reply?

[The reader](../endings/read_ticket.fab) names one request to a shared Tracker.

```fab
@tracker read --ticket $ticket as request

@request: found   -> found!
@request: missing -> missing!
```

A caller needs to know which answers belong to `read`. Omitting `missing` fails the check. Tracker also
announces `closed`, which this reader has no reason to handle. The [optional reply rule](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7854653205)
also allows [a stronger fix](../replies/Build.ts) that names its possible replies. Both sample callers
listen for events. Their checked data stays the same with or without that promise on `fix`.

## What survived JSON?

[The publisher](./publish.ts) writes descriptions. [A second process](./check.ts) gets the JSON and reads
the scripts. It checks their connections without loading a builder. No script becomes TypeScript.

- Effect 4.2.1 exported a commit, a branch and text as strings. The publisher keeps the public name
  from the field's brand alongside its JSON Schema. It also keeps any reply names on an input.
- A stronger commit rule requiring 40 hex characters also exported as a string. The publisher now
  refuses that rule before it is lost. [The reader](./read.ts) checks both the name and the schema
  against six known pairs. A changed schema under the same name fails too.
- [The nested builder](../replies/build.fab) used to reject two copies of the same ticket type after
  transport. [The checker](../../declare.ts) now compares checked type names and their declared parents.
  Unpublished local rules still need the same local definition. Reversing the five steps or naming
  the ticket type explicitly leaves the ten arrows intact. A real conflict fails in either order.
- Substituting the script's visible declaration for either TypeScript builder preserves the 12 arrows
  and one question in `land.fab` and the five arrows in [try_once.fab](../replies/try_once.fab).
  Either caller rejects a branch in place of a commit on either side of the CI connection.

## Run from the repo root

Use the workspace dependencies and a Node version that runs TypeScript directly.

```sh
pnpm --dir kalfa/program exec tsc -p prototype/flow-run/calls/portable
cd kalfa/program/prototype/flow-run/calls/portable
node run.ts
node publish.ts | node check.ts
```

## What this cannot tell us

The browser simulates the examples, including duplicate delivery. The driver runs the TypeScript handlers
with [scripted work](./turn.ts). The other stages use trusted declarations. There is no real commit,
remote agent, GitHub request, crash recovery or second language runtime in this experiment.
The publisher accepts a small subset of Effect schemas. It does not cover every possible local rule.
The trial leaves the public file format and the meaning of nonempty TypeScript outputs open.

Checking the connections cannot prove that work happened, an answer will arrive or a particular push
belongs to a given fix. The [earlier trial](../replies/README.md) shows why a matching request alone
cannot prove that the reported commit is fresh.
