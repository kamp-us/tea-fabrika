# Can a library own its counter and let the caller choose persistence?

**25 December 2026. Design sketch.** One ID generator should keep giving distinct numbers to two notebooks after reopen.
Give each notebook its own generator and they may both give out 7. The application chooses which one it means.
All TypeScript on this page is illustrative. The [tested callers](./REPORT.md) use explicit snapshots.

```ts
const handles = Effect.gen(function* () {
  const Ids = yield* Sequence.schema.pipe(Persist.as("ids"));
  const nextId = Ids.use((ids) => ids.next);
  const notebook = Notes.schema({ nextId });
  const Personal = yield* notebook.pipe(Persist.as("personal"));
  const Work = yield* notebook.pipe(Persist.as("work"));
  return { Ids, Personal, Work };
});
```

`Persist.as` is a proposal. The bindings are handles. A notebook borrows the action that takes the next number.
Each notebook stores its own contents and history. Neither stores the counter. The same construction on reopen
makes the two notebooks share again. Saving a copy of the number inside each notebook would lose that relationship.

## What the library could supply

This sketch uses Effect 4.2.2. A [private history](./probes/private-history.mts) already survived a trip through
JSON in a separate process using this kind of codec. The sequence below adds a constructor default.

```ts
import { Effect, Schema, SchemaGetter, TxRef } from "effect";

class Sequence {
  readonly #counter: TxRef.TxRef<number>;

  constructor(counter: TxRef.TxRef<number>) {
    this.#counter = counter;
  }

  get next() {
    return TxRef.modify(this.#counter, (n) => [n, n + 1]);
  }

  static make = (initial = 1) => Effect.map(TxRef.make(initial), (ref) => new Sequence(ref));

  static schema = Schema.Int.pipe(
    Schema.decodeTo(Schema.instanceOf(Sequence), {
      decode: SchemaGetter.transformEffect((n) => Sequence.make(n)),
      encode: SchemaGetter.transformEffect((ids) => TxRef.get(ids.#counter)),
    }),
    Schema.withConstructorDefault(Sequence.make()),
  );
}
```

Here the constructor default belongs to a field. A new owner can use
`Schema.Struct({ ids: Sequence.schema }).makeEffect({})`. An existing owner must decode saved data.
[Using a decoding default for a missing counter](https://github.com/kamp-us/tea-fabrika/blob/d77013a0531ca3cb691cd2072f0f1491adf1ba1a/lab/findings/construction/examples/3-fresh-or-saved.test.ts#L16-L29)
can reissue an ID. In these examples the numbers stay small. An actual counter also needs a bound and an answer at exhaustion.

## What the host can know

The [Effect journal](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/Effect.ts#L16255-L16283)
says which reference was written in this attempt. It has no saved name or link to the codec that owns it.
[Two tests of the commit order](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/upstream/tx/REPORT.md#L84-L117)
found that a write before validation can survive a failed attempt and a write after commit can fail after others see the change.
[Atom.serializable](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/reactivity/Atom.ts#L2698-L2745)
pairs a key with a schema. Its [hydration code](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/reactivity/Hydration.ts#L77-L112)
can skip a value that fails to encode. A failed encoding here must stop the entire Save.

In the [joined prototype](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/candidates/joined/kalfa/Process.ts#L213-L221)
reads can reuse a frozen decoded object. A private reference inside it can still change. The
[commit collects saved changes](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/candidates/joined/kalfa/Process.ts#L342-L347)
from the fresh and draft maps. **Prediction.** If the prototype accepts this codec and only the private reference
changes, the next allocation in memory could return 8 while the next one after reopen returns 7.
[Independent comparison requested](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8052305199).

## Try one instance per name per attempt

Borrow the shape of [Effect's service access](https://github.com/Effect-TS/effect/blob/41ae3ce37fa43400c9ec758dfaaaa07ee7708e82/packages/effect/src/Context.ts#L104-L109).
`CurrentStep` stands for the write authority of a step. A read-only output must have no route to a mutable instance.
The host rejects the attempt on a storage failure. The callback keeps its own errors and requirements.
In this excerpt, `Draft` is a separate handle for the scratchpad. Both operations run inside a single step when called.

```ts
interface Handle<A> {
  use<B, E, R>(run: (a: A) => Effect.Effect<B, E, R>): Effect.Effect<B, E, R | CurrentStep>;
}

const copyFromScratchpad = Effect.gen(function* () {
  const text = yield* Draft.use((draft) => draft.text);
  return yield* Personal.use((notes) => notes.save({ text }));
});

const saveFromScratchpad = Effect.gen(function* () {
  const note = yield* copyFromScratchpad;
  yield* Draft.use((draft) => draft.clear());
  return note;
});
```

1. On first use in one attempt, restore a private working instance from that attempt's starting revision.
   Give every later use of that name in this attempt the same instance. Two calls to the shared counter get 7 and 8.
2. Encode every used instance after the handler. Compare with the starting data. A read of the draft by Copy
   may cost an encoding. It gives Copy no claim to undo subsequent typing.
3. Commit the changes, history, answer and events in one fenced append. Publish success only once the append
   is confirmed. Reconcile an unknown outcome by request ID before retrying. Discard working instances on every exit.
   A retry starts from committed data. No outside work runs in the attempt.

The cost is decoding and encoding every used instance, including a large notebook searched only to read it.
A submitted Save that fails before committing leaves 7 available. Undo of a committed Save restores the draft,
removes the note and its pin and keeps 8 as the next ID. The [two-history rule](./REPORT.md) is still library policy.
A list of changed values alone cannot tell which part of a value an Undo may restore.

## What breaks the sketch

```ts
const leak = Ids.use((ids) => Effect.succeed(ids.next));
```

Running `leak` requires the current step. The action it returns has type `Effect.Effect<number, never, never>`.
If retained across steps it can issue a number
from a discarded instance. A schema on a public reply can reject a function but cannot prevent a private closure from
retaining it. A callback alone gives no lifetime guarantee. The same risk applies to a task that outlives the attempt.

Keep a simpler control. Make the library supply an immutable transition and let the store apply it at the point of use.

```ts
const take = (n: number): [number, number] => [n, n + 1];
const local = TxRef.modify(localCounter, take);
const saved = State.modify(savedCounter, take);
```

In the [joined candidate](https://github.com/kamp-us/tea-fabrika/blob/08c7efff979687744a771934f53e04de768ecc43/lab/candidates/joined/kalfa/State.ts#L122-L132)
`saved` still requires the current step whenever it runs. The host supplies that step.
The library gives up hiding an arbitrary mutable reference behind a schema. The notebook can still receive
`nextId` as an ordinary Effect with its requirement intact.

**Recommendation.** Prefer the transition for the counter until the private instance survives the escape case.
The shared and independent counter traces, failed Save and reopened Undo are checks to run. This page establishes
no timing, crash result, compiler result or general solution for third-party libraries.
