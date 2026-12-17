# How to bind the Ledger object in a Wrangler app

Use this to run the Ledger on Cloudflare: in a Durable Object of its own, the Ledger object, that every other object of
your Worker reaches through `stub`. You export a class from your Worker, bind it as a SQLite Durable Object, and give
each object that reads the Ledger a `Reader`.

The code here is typechecked against the package. It has not been deployed from these docs: the laws that run the same
shape on real workerd use compatibility date `2026-10-12`, so that is the date this page names.

`@kalfa/ledger/cloudflare` loads `@kalfa/transport` and reads the types of `@cloudflare/workers-types`, so install both
beside the package:

```sh
npm install @kalfa/ledger @kalfa/transport effect
npm install --save-dev @cloudflare/workers-types wrangler
```

## Bind the classes

In `wrangler.jsonc`, bind the Ledger object's class and each class that reads it, and declare them as SQLite Durable
Object classes with `exports`:

```jsonc
{
  "name": "my-app",
  "main": "src/worker.ts",
  "compatibility_date": "2026-10-12",
  "durable_objects": {
    "bindings": [
      { "name": "WORKSPACE_LEDGER", "class_name": "WorkspaceLedger" },
      { "name": "PROGRAMS", "class_name": "Program" },
    ],
  },
  "exports": {
    "WorkspaceLedger": { "type": "durable-object", "storage": "sqlite" },
    "Program": { "type": "durable-object", "storage": "sqlite" },
  },
}
```

If your Worker already uses `migrations`, declare the classes there instead, with `new_sqlite_classes`. A Worker uses
`exports` or `migrations`, never both
([Cloudflare's changelog](https://developers.cloudflare.com/changelog/post/2026-06-30-declarative-do-class-exports/)):

```jsonc
{
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["WorkspaceLedger", "Program"] }],
}
```

The Ledger object needs SQLite storage. A class bound with the older key-value storage does not fit it.

## Export the Ledger object's class

In `src/worker.ts`, extend the class `LedgerObject` gives. Its `waker` makes the app's `Waker` from the Worker's env:
how a wake reaches a reader's object by its name.

```ts
import type * as cf from "@cloudflare/workers-types";
import { defaults, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { LedgerObject, Reader, stub, Waker } from "@kalfa/ledger/cloudflare";
import { DurableObject } from "cloudflare:workers";
import { Context, Effect, Layer, Scope } from "effect";

// `wrangler types` writes this for a real app.
interface Env {
  readonly WORKSPACE_LEDGER: cf.DurableObjectNamespace<WorkspaceLedger>;
  readonly PROGRAMS: cf.DurableObjectNamespace<Program>;
}

export class WorkspaceLedger extends LedgerObject(defaults, {
  waker: (env: Env) =>
    Waker.layer((reader, call) =>
      Effect.tryPromise(() => env.PROGRAMS.getByName(reader).woken(call)),
    ),
}) {}
```

- An app with several reader classes routes by the reader's name inside `waker`, since each reader is named.
- Settings that do not hold, such as a `limits.bytes` above `ROW_LIMIT`, make the object refuse to start.

## Make each reading object a Reader

An object that calls the Ledger builds its `Reader` once, under its own name, and has a `woken` method that hands each
wake to it. It provides `stub` of the Ledger object's namespace, with that reader, to its programs:

```ts
export class Program extends DurableObject<Env> {
  readonly #reader: Context.Context<Reader.Reader>;

  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx, env);
    this.#reader = Effect.runSync(
      Layer.buildWithScope(Reader.layer(ctx.id.name ?? "program"), Scope.makeUnsafe()),
    );
  }

  // The Ledger object's Waker calls this.
  woken(call: unknown): Promise<void> {
    return Effect.runPromise(Context.get(this.#reader, Reader.Reader).woken(call));
  }

  takeOver(): Promise<string> {
    const ledger = stub(this.env.WORKSPACE_LEDGER, "app").pipe(
      Layer.provide(Layer.succeedContext(this.#reader)),
    );

    return Effect.runPromise(
      Effect.gen(function* () {
        const remote = yield* RemoteLedger;
        // Parks in the Ledger object until the journal has an entry: a wake, or the recheck.
        const head = yield* remote.wait("program/p1/journal", Revision.make(0));
        const placed = yield* remote.append(
          "program/p1/journal",
          EntryId.make("takeover-7"),
          { type: "TookOver", body: {} },
          { expectedRevision: head },
        );

        return `took over at revision ${placed.revision}`;
      }).pipe(Effect.provide(ledger)),
    );
  }
}

export default {
  async fetch(_request: Request, env: Env): Promise<Response> {
    return new Response(await env.PROGRAMS.getByName("p1").takeOver());
  },
};
```

- `ctx.id.name` is the name the object was reached by with `getByName`, which is the name the Waker calls back.
- The same Ledger object is reached by one name, here `"app"`, from every object. Each name is its own ledger.
- An append through the stub answers `Placed`, or a refusal decoded across the object call, such as `RevisionConflict`.
  A call that did not get through is `Unreachable`.

## If no object waits

Pass a Waker that reaches no one. The class still asks for one, so a forgotten Waker does not compile:

```ts
export class QuietLedger extends LedgerObject(defaults, {
  waker: () => Waker.layer(() => Effect.void),
}) {}
```

## Add admissions

Give the class its admissions as one `{ list, layer }` value. A layer that does not give every listed tag does not
compile:

```ts
import type { LedgerAdmission } from "@kalfa/ledger";
import { Result } from "effect";

class OnlyCi extends Context.Service<OnlyCi, LedgerAdmission.LedgerAdmission>()("app/OnlyCi") {}

const onlyCi = Layer.succeed(
  OnlyCi,
  OnlyCi.of({
    admit: (entry) =>
      entry.stream.startsWith("ci/") ? Result.void : Result.fail("only ci streams"),
  }),
);

export class CiLedger extends LedgerObject(defaults, {
  admissions: { list: [OnlyCi], layer: onlyCi },
  waker: () => Waker.layer(() => Effect.void),
}) {}
```

## See also

- [About parked waits](../explanation/about-parked-waits.md): why a wait holds nothing in the object, and what only a
  real deploy shows.
- [The Ledger on Cloudflare](../reference/cloudflare.md): every export of `@kalfa/ledger/cloudflare`.
