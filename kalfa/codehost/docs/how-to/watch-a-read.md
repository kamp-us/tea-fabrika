# How to watch a read

Keep a read open and act on each new answer: a check that turns green, a review that comes in, a change request that is
merged. Use `CodeHost.watch` over any host.

## Watch until a check passes

```ts
import { Check, CodeHost, Read } from "@kalfa/codehost";
import { Effect, Stream } from "effect";

const build = Check.CheckName.make("build");

const passed = (repository: RepositoryPath, commit: CommitId) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    return yield* host.watch(Read.Read.checks(repository, commit)).pipe(
      Stream.filter((checks) => checks.tally([build]).passed.length === 1),
      Stream.runHead,
    );
  });
```

- The first answer comes at once: it is what `get` would answer now.
- After that, an answer comes only when it differs from the last one given.
- Stop when you have what you need: `Stream.runHead`, `Stream.take` or interrupting the fiber ends the watch.

## Handle a failed read

A read that fails ends the watch with the same error `get` gives. The watch does not retry. To keep watching past a
failure, start a new watch, for example with `Stream.retry` and a schedule of your own:

```ts
host.watch(read).pipe(Stream.retry(Schedule.spaced("1 minute")));
```

A retried watch starts over, so its first answer comes again even if it did not change.

## What a polled host can miss

The memory host gives every change. GitHub and the local host read again after each interval: `github.poll-interval`
for GitHub, `codehost.local.poll-interval` for the local host. So:

- Two changes inside one interval give only the later one.
- A change and its undo inside one interval give nothing.
- A host is read only while you pull. If your code is slow to pull, the next answer is the one now, not the ones it
  missed.

If your code must see every step, read the host's own history instead, such as a change request's patch sets.

## Wake GitHub watches with webhook deliveries

An app that receives GitHub's webhook deliveries can hand them to the layer, so a watch reads at once when something it
reads changes. Check each delivery with `Webhook.verify` and Code hosting's `events`, keep the ones that pass, and pass
the stream as `deliveries`:

```ts
import * as CodeHostGitHub from "@kalfa/codehost/github";
import * as Webhook from "@kalfa/github/Webhook";
import { Effect, Layer, Option, PubSub, Stream } from "effect";
import { Mac, SecureRandom } from "effect/crypto";

const checked = received.pipe(
  Stream.mapEffect((delivery) =>
    Effect.option(Webhook.verify(secret, delivery, CodeHostGitHub.events)),
  ),
  Stream.filter(Option.isSome),
  Stream.map((each) => each.value),
  // `verify` needs a Mac; `deliveries` takes a stream that needs nothing.
  Stream.provide(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
);

const hosting = CodeHostGitHub.granted(grant, settings, { deliveries: checked });
```

- Callers of `watch` change nothing: they get the same answers, sooner.
- The poll stays underneath at `github.poll-interval`. GitHub does not send a failed delivery again, so the poll
  catches what a delivery missed. With fewer misses, set the interval longer.
- A delivery only wakes a read. The answer is always read from GitHub, through the grant's check.
- Your app checks for replays and keeps its own record of deliveries; the layer keeps none.

Each layer runs the `deliveries` stream itself, and every watch of that layer gets each delivery. If you build more than
one layer, such as one for each grant, do not give them the same queue-backed stream: they would split the deliveries,
and each layer would miss what the other took until its next poll. Publish the checked deliveries to one `PubSub` and
give each layer its own subscription:

```ts
const program = Effect.gen(function* () {
  const hub = yield* PubSub.unbounded<CodeHostGitHub.Delivery>();
  const first = CodeHostGitHub.granted(grantA, settings, { deliveries: Stream.fromPubSub(hub) });
  const second = CodeHostGitHub.granted(grantB, settings, { deliveries: Stream.fromPubSub(hub) });
  // Build both layers and start their watches, then run this beside them.
  yield* Stream.runForEach(checked, (delivery) => PubSub.publish(hub, delivery));
});
```

A layer gets only the deliveries published after it is built. It misses nothing by that: each watch starts with a read.

## Watch in a test

Over the memory host, a change through its controls reaches a watcher at once. Over GitHub's layer with a fake
`GitHub` service, move the test clock one `GitHub.poll` with `TestClock.adjust` before you expect the next answer.
