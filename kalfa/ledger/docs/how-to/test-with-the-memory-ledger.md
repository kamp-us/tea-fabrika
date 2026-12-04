# How to test with the memory ledger

Use this to test code that calls the Ledger without a database or a Worker. The memory ledger keeps the same rules as
every other provider, since they share one core and one set of laws, and each build of its layer starts empty.

## Give each test a fresh ledger

Provide `MemoryLedger.layer()` to each test's Effect. Code that asks for the `RemoteLedger` gets the same ledger:

```ts
import { describe, expect, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";

// The code under test: it asks for the RemoteLedger, as read code does.
const request = (commit: string) =>
  Effect.gen(function* () {
    const ledger = yield* RemoteLedger;

    return yield* ledger.append("ci/requests", EntryId.make(`req-${commit}`), { type: "Requested", body: { commit } });
  });

describe("request", () => {
  it.effect("keeps one entry per commit, however often it is sent", () =>
    Effect.gen(function* () {
      const ledger = yield* RemoteLedger;

      yield* request("abc");
      yield* request("abc");

      const kept = yield* Stream.runCollect(ledger.read("ci/requests", Revision.make(0)));
      expect(kept.map((entry) => entry.id)).toEqual(["req-abc"]);
    }).pipe(Effect.provide(MemoryLedger.layer())),
  );
});
```

Provide the layer inside each test, not once for the file, so no test sees another's entries.

## Test a limit or an admission

Give the layer the settings and admissions your app uses, so a test meets the same refusals:

```ts
import { defaults } from "@kalfa/ledger";

const tight = MemoryLedger.layer({ limits: { bytes: 200 } });
const plain = MemoryLedger.layer(defaults, []);
```

See [How to add an admission](./add-an-admission.md) for a list that is not empty.

## Test a stamp

Wrap the memory ledger as the app wraps its own, and provide the stamps' layers. See
[How to stamp every entry](./stamp-every-entry.md).

## Know what the memory ledger never does

It raises no `Failure`: nothing in memory can fail to answer. To test how your code handles `StorageFailed` or
`Unreachable`, fail the call yourself with a stand-in `RemoteLedger`, or use the SQLite ledger over a database that
throws.

## See also

- [The memory ledger](../reference/memory.md).
- [The laws](../reference/laws.md): what every provider, the memory ledger included, is held to.
