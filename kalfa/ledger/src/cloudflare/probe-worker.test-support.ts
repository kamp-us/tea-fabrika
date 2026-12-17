// The Worker the probes R1 to R4 (ticket 2088, slice 2) run against on real workerd, before any law: it measures the platform the Ledger
// object stands on, not the Ledger object. It is a plain module Worker of three plain classes on `cloudflare:workers`, bound in `env` by
// `Probe.integration.test.ts` (ticket 3221). `ProbeLedgers` runs the SQLite ledger on the object's own SQLite through a two-line adapter of
// its own, over the platform's storage, and answers each call as plain data. `ProbeCallers` is a program's object that relays each call to a
// `ProbeLedgers` object by name, so every probe crosses a real object call. `ProbeSpinner` holds its thread for as long as it is told. It
// imports packages and the Ledger's own files only.
//
// The routes, each a POST whose body is a JSON record:
//   /facts?ledger=L               what the platform answers about its SQLite and the object's name (R2)
//   /append?ledger=L&via=C        { stream, id, type, body } through caller C, body as JSON text (R1, R3, R4)
//   /wait?ledger=L&via=C          { stream, after } through caller C (R1)
//   /read?ledger=L&via=C          { stream, after } through caller C: the revisions and the byte length of each body (R1, R3)
//   /spin?name=S                  { loops, rounds } on spinner S: a busy loop, then how many loops it made (R4)
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";
import { Cause, Context, Effect, Exit, Layer, Option, Result, Schema, Scope, Stream } from "effect";

import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { RemoteLedger } from "../Ledger.ts";
import * as SqliteLedger from "../SqliteLedger.ts";

/** A JSON value: what every probe call takes and answers. */
type Json = typeof Schema.Json.Type;

const AppendCall = Schema.Struct({
  stream: Schema.String,
  id: Schema.String,
  type: Schema.String,
  body: Schema.String,
});
const WaitCall = Schema.Struct({ stream: Schema.String, after: Schema.Int });
const SpinCall = Schema.Struct({ loops: Schema.Int, rounds: Schema.Int });

/** What a thrown value says, as text a probe prints: its name and message, never more. */
const said = (thrown: unknown): string =>
  thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : `thrown: ${String(thrown)}`;

/** What one statement answered: its rows, or what it threw. */
const tried = (run: () => ReadonlyArray<unknown>): Json => {
  const answer = Result.try(run);

  return Result.isSuccess(answer)
    ? { rows: JSON.parse(JSON.stringify(answer.success)) }
    : { threw: said(answer.failure) };
};

/** An answer of the ledger as plain data: the value, or the tag of the error. */
const answerOf = <A extends Json>(exit: Exit.Exit<A, { readonly _tag: string }>): Json =>
  Exit.isSuccess(exit)
    ? { ok: exit.value }
    : Option.match(Cause.findErrorOption(exit.cause), {
        onNone: () => ({ defect: Cause.pretty(exit.cause).split("\n")[0] ?? "" }),
        onSome: (error) => ({ error: error._tag }),
      });

/** A probe's Effect run to its end in the object, as a promise of its answer. */
const answered = (effect: Effect.Effect<Json>): Promise<Json> =>
  // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: a plain class's call answers a promise
  Effect.runPromise(effect);

/** The Ledger object the probes measure: the SQLite ledger on the platform's storage, through the probe's own two-line adapter. */
export class ProbeLedgers extends DurableObject<unknown> {
  readonly #facts: Readonly<Record<string, Json>>;
  readonly #ledger: Result.Result<RemoteLedger["Service"], { readonly built: string }>;

  constructor(ctx: cf.DurableObjectState, env: unknown) {
    super(ctx, env);

    const { storage } = ctx;
    // The probe's own adapter: each call runs at once, as /sqlite needs. A throw comes back as itself.
    const database: SqliteLedger.Database = {
      run: (query, params) => storage.sql.exec(query, ...params).toArray(),
      transaction: (body) => storage.transactionSync(body),
    };
    const raw = (query: string) => () => storage.sql.exec(query).toArray();

    // The facts of R2, taken before the ledger makes its table.
    this.#facts = {
      encoding: tried(raw("PRAGMA encoding")),
      strict: tried(raw("CREATE TABLE IF NOT EXISTS probe_strict (n INTEGER NOT NULL) STRICT")),
      begin: tried(raw("BEGIN")),
      bytes: tried(raw("SELECT length(CAST('a' AS BLOB)) AS bytes")),
      name: ctx.id.name ?? null,
    };

    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and the ledger's build is too
    const built = Effect.runSyncExit(
      Layer.buildWithScope(SqliteLedger.layer(database), Scope.makeUnsafe()).pipe(
        Effect.map((made) => Context.get(made, RemoteLedger)),
      ),
    );

    // A ledger that would not build is a fact too: every call answers it.
    this.#ledger = Exit.isSuccess(built)
      ? Result.succeed(built.value)
      : Result.fail({ built: Cause.pretty(built.cause).split("\n")[0] ?? "" });
  }

  facts(): Json {
    return Result.isSuccess(this.#ledger)
      ? this.#facts
      : { ...this.#facts, ...this.#ledger.failure };
  }

  append(call: typeof AppendCall.Encoded): Promise<Json> {
    return this.#run((ledger) =>
      Effect.exit(
        ledger.append(call.stream, EntryId.make(call.id), {
          type: call.type,
          body: JSON.parse(call.body),
        }),
      ).pipe(
        Effect.map((exit) =>
          answerOf(
            Exit.map(exit, (placed) => ({ revision: placed.revision, position: placed.position })),
          ),
        ),
      ),
    );
  }

  wait(call: typeof WaitCall.Encoded): Promise<Json> {
    return this.#run((ledger) =>
      Effect.exit(ledger.wait(call.stream, Revision.make(call.after))).pipe(Effect.map(answerOf)),
    );
  }

  read(call: typeof WaitCall.Encoded): Promise<Json> {
    return this.#run((ledger) =>
      Effect.exit(Stream.runCollect(ledger.read(call.stream, Revision.make(call.after)))).pipe(
        Effect.map((exit) =>
          answerOf(
            Exit.map(exit, (entries) =>
              entries.map((entry) => ({
                revision: entry.revision,
                bytes: JSON.stringify(entry.body).length,
              })),
            ),
          ),
        ),
      ),
    );
  }

  #run(call: (ledger: RemoteLedger["Service"]) => Effect.Effect<Json>): Promise<Json> {
    return answered(
      Result.isSuccess(this.#ledger)
        ? call(this.#ledger.success)
        : Effect.succeed(this.#ledger.failure),
    );
  }
}

/** The Worker's env: one namespace per class, as `Probe.integration.test.ts` binds them. */
interface Env {
  readonly LEDGERS: cf.DurableObjectNamespace<ProbeLedgers>;
  readonly CALLERS: cf.DurableObjectNamespace<ProbeCallers>;
  readonly SPINNERS: cf.DurableObjectNamespace<ProbeSpinner>;
}

/** One call a caller relays: the method and its record. */
type Relayed =
  | { readonly method: "append"; readonly call: typeof AppendCall.Encoded }
  | { readonly method: "wait" | "read"; readonly call: typeof WaitCall.Encoded };

/** A program's object: it relays each call to a ProbeLedgers object by name. A call that never reached it is a fact the probe prints. */
export class ProbeCallers extends DurableObject<Env> {
  async relay(ledger: string, relayed: Relayed): Promise<Json> {
    const target = this.env.LEDGERS.getByName(ledger);

    try {
      const answer: unknown =
        relayed.method === "append"
          ? await target.append(relayed.call)
          : relayed.method === "wait"
            ? await target.wait(relayed.call)
            : await target.read(relayed.call);

      return JSON.parse(JSON.stringify(answer ?? null));
    } catch (thrown) {
      return { unreachable: said(thrown) };
    }
  }
}

/** A class that holds its thread for as many loops as it is told. Time does not move inside a Worker while it runs, so the spin counts loops. */
export class ProbeSpinner extends DurableObject<unknown> {
  spin(call: typeof SpinCall.Encoded): Json {
    let sum = 0;

    // Rounds of a loop under 2^31, so the counter stays a small integer and each round takes the same time.
    for (let round = 0; round < call.rounds; round += 1) {
      for (let at = 0; at < call.loops; at += 1) {
        sum = (sum + at) % 1_000_003;
      }
    }

    return { loops: call.loops, rounds: call.rounds, sum };
  }
}

// oxlint-disable-next-line import/no-default-export -- edge: workerd loads a module Worker by its default export (0058)
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const ledger = url.searchParams.get("ledger") ?? "probe";
    const via = env.CALLERS.getByName(url.searchParams.get("via") ?? "caller");

    try {
      const answer: unknown = await (async () => {
        switch (url.pathname) {
          case "/facts":
            return env.LEDGERS.getByName(ledger).facts();
          case "/append":
            return via.relay(ledger, {
              method: "append",
              call: Schema.decodeUnknownSync(AppendCall)(await request.json()),
            });
          case "/wait":
            return via.relay(ledger, {
              method: "wait",
              call: Schema.decodeUnknownSync(WaitCall)(await request.json()),
            });
          case "/read":
            return via.relay(ledger, {
              method: "read",
              call: Schema.decodeUnknownSync(WaitCall)(await request.json()),
            });
          case "/spin":
            return env.SPINNERS.getByName(url.searchParams.get("name") ?? "spinner").spin(
              Schema.decodeUnknownSync(SpinCall)(await request.json()),
            );
          default:
            return { route: "none" };
        }
      })();

      return Response.json(answer);
    } catch (thrown) {
      return new Response(String(thrown), { status: 500 });
    }
  },
};
