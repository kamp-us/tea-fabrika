// The Worker the probes R1 to R4 (ticket 2088, slice 2) run against on real workerd, before any law: it measures the platform the Ledger
// object stands on, not the Ledger object. It holds three classes. `ProbeLedgers` runs the SQLite ledger on the object's own SQLite through
// a small adapter of its own (the product's adapter is built after the laws), and answers each call as plain data. `ProbeCallers` is a
// program's object that relays each call to a `ProbeLedgers` object by name, so every probe crosses a real object call. `ProbeSpinner` holds
// its thread for as long as it is told. It is bundled by Alchemy and run by workerd, so it imports packages and the Ledger's own files only.
//
// The routes, each a POST whose body is a JSON record:
//   /facts?ledger=L               what the platform answers about its SQLite and the object's name (R2)
//   /append?ledger=L&via=C        { stream, id, type, body } through caller C, body as JSON text (R1, R3, R4)
//   /wait?ledger=L&via=C          { stream, after } through caller C (R1)
//   /read?ledger=L&via=C          { stream, after } through caller C: the revisions and the byte length of each body (R1, R3)
//   /spin?name=S                  { loops, rounds } on spinner S: a busy loop, then how many loops it made (R4)
import * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Cause, Context, Effect, Exit, Layer, Option, Predicate, Result, Schema, Scope, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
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

interface LedgerShape {
  readonly facts: () => Effect.Effect<Json>;
  readonly append: (call: typeof AppendCall.Encoded) => Effect.Effect<Json>;
  readonly wait: (call: typeof WaitCall.Encoded) => Effect.Effect<Json>;
  readonly read: (call: typeof WaitCall.Encoded) => Effect.Effect<Json>;
}

interface CallerShape {
  readonly append: (ledger: string, call: typeof AppendCall.Encoded) => Effect.Effect<Json>;
  readonly wait: (ledger: string, call: typeof WaitCall.Encoded) => Effect.Effect<Json>;
  readonly read: (ledger: string, call: typeof WaitCall.Encoded) => Effect.Effect<Json>;
}

interface SpinnerShape {
  readonly spin: (call: typeof SpinCall.Encoded) => Effect.Effect<Json>;
}

class ProbeLedgers extends Cloudflare.DurableObject<ProbeLedgers, LedgerShape>()("ProbeLedgers") {}

class ProbeCallers extends Cloudflare.DurableObject<ProbeCallers, CallerShape>()("ProbeCallers") {}

class ProbeSpinner extends Cloudflare.DurableObject<ProbeSpinner, SpinnerShape>()("ProbeSpinner") {}

export class Host extends Cloudflare.Worker<Host, Record<never, never>, ProbeLedgers | ProbeCallers | ProbeSpinner>()(
  "LedgerProbeHost",
) {}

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

const LedgersLive = ProbeLedgers.make(
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;

    return Effect.gen(function* () {
      const context = yield* Effect.context<RuntimeContext>();
      const { storage } = state;
      // The probe's own adapter: each call runs at once, as /sqlite needs. A throw comes back as itself.
      const now = <A>(effect: Effect.Effect<A, never, RuntimeContext>): A => {
        // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: /sqlite's Database is synchronous, and Alchemy types the platform's synchronous SQL as an Effect
        const exit = Effect.runSyncExitWith(context)(effect);

        if (Exit.isSuccess(exit)) {
          return exit.value;
        }

        throw Option.getOrElse(Cause.findDefect(exit.cause).pipe(Result.getSuccess), () => Cause.squash(exit.cause));
      };
      const exec = (query: string, params: ReadonlyArray<SqliteLedger.Value>) =>
        now(Effect.flatMap(storage.sql.exec(query, ...params), (cursor) => cursor.toArray()));
      // The platform refuses PRAGMA encoding (R2), so the probe answers it from the byte length of 'a': 1 in UTF-8. The product's check
      // changes to that length in slice 3; this stand-in lets R1 and R3 build a ledger before it does.
      const database: SqliteLedger.Database = {
        run: (query, params) =>
          query === "PRAGMA encoding"
            ? [
                {
                  encoding:
                    exec("SELECT length(CAST('a' AS BLOB)) AS bytes", [])[0]?.["bytes"] === 1 ? "UTF-8" : "UTF-16",
                },
              ]
            : exec(query, params),
        transaction: (body) => now(storage.transactionSync(body)),
      };
      const raw = (query: string) => () => now(Effect.flatMap(storage.sql.exec(query), (cursor) => cursor.toArray()));

      // The facts of R2, taken before the ledger makes its table.
      const facts: Json = {
        encoding: tried(raw("PRAGMA encoding")),
        strict: tried(raw("CREATE TABLE IF NOT EXISTS probe_strict (n INTEGER NOT NULL) STRICT")),
        begin: tried(raw("BEGIN")),
        bytes: tried(raw("SELECT length(CAST('a' AS BLOB)) AS bytes")),
        name: state.id.name ?? null,
      };

      const built = yield* Effect.exit(
        Layer.buildWithScope(SqliteLedger.layer(database), yield* Scope.make()).pipe(
          Effect.map((made) => Context.get(made, RemoteLedger)),
        ),
      );

      if (Exit.isFailure(built)) {
        // A ledger that would not build is a fact too: every call answers it.
        const refused: Json = { built: Cause.pretty(built.cause).split("\n")[0] ?? "" };

        return {
          facts: () => Effect.succeed({ ...facts, ...refused }),
          append: () => Effect.succeed(refused),
          wait: () => Effect.succeed(refused),
          read: () => Effect.succeed(refused),
        };
      }

      const ledger = built.value;
      const shape: LedgerShape = {
        facts: () => Effect.succeed(facts),
        append: (call) =>
          Effect.exit(
            ledger.append(call.stream, EntryId.make(call.id), { type: call.type, body: JSON.parse(call.body) }),
          ).pipe(
            Effect.map((exit) =>
              answerOf(Exit.map(exit, (placed) => ({ revision: placed.revision, position: placed.position }))),
            ),
          ),
        wait: (call) => Effect.exit(ledger.wait(call.stream, Revision.make(call.after))).pipe(Effect.map(answerOf)),
        read: (call) =>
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
      };

      return shape;
    });
  }),
);

const CallersLive = ProbeCallers.make(
  Effect.gen(function* () {
    const ledgers = yield* ProbeLedgers.from(Host);
    // A call that never reached the ledger object is a fact the probe prints, not a failed test step.
    const relayed = (call: Effect.Effect<unknown, unknown>) =>
      Effect.match(call, {
        onSuccess: (value): Json => (Predicate.isObject(value) ? JSON.parse(JSON.stringify(value)) : null),
        onFailure: (error): Json => ({ unreachable: said(error) }),
      });

    return Effect.succeed({
      append: (ledger: string, call: typeof AppendCall.Encoded) => relayed(ledgers.getByName(ledger).append(call)),
      wait: (ledger: string, call: typeof WaitCall.Encoded) => relayed(ledgers.getByName(ledger).wait(call)),
      read: (ledger: string, call: typeof WaitCall.Encoded) => relayed(ledgers.getByName(ledger).read(call)),
    });
  }),
);

const SpinnerLive = ProbeSpinner.make(
  Effect.succeed(
    Effect.succeed({
      // Time does not move inside a Worker while it runs, so the spin counts loops, not milliseconds.
      spin: (call: typeof SpinCall.Encoded) =>
        Effect.sync((): Json => {
          let sum = 0;

          // Rounds of a loop under 2^31, so the counter stays a small integer and each round takes the same time.
          for (let round = 0; round < call.rounds; round += 1) {
            for (let at = 0; at < call.loops; at += 1) {
              sum = (sum + at) % 1_000_003;
            }
          }

          return { loops: call.loops, rounds: call.rounds, sum };
        }),
    }),
  ),
);

/** The JSON body of a request, or a defect: the Node side sends only records. */
const body = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;

  return yield* request.json;
}).pipe(Effect.orDie);

const decoded = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Effect.flatMap(body, (value) => Schema.decodeUnknownEffect(schema)(value)).pipe(Effect.orDie);

// oxlint-disable-next-line import/no-default-export -- edge: Alchemy runs this Worker from main: import.meta.url, and workerd loads a Worker by its default export (0058)
export default Host.make(
  {
    main: import.meta.url,
    dev: { host: "127.0.0.1", port: Number(process.env.LEDGER_WORKER_PORT), strictPort: true },
    compatibility: { date: "2026-10-12" },
  },
  Effect.gen(function* () {
    const ledgers = yield* ProbeLedgers.from(Host);
    const callers = yield* ProbeCallers.from(Host);
    const spinners = yield* ProbeSpinner.from(Host);

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const url = new URL(request.url, "http://probe");
        const ledger = url.searchParams.get("ledger") ?? "probe";
        const via = callers.getByName(url.searchParams.get("via") ?? "caller");

        const answer: Json = yield* (() => {
          switch (url.pathname) {
            case "/facts":
              return ledgers.getByName(ledger).facts();
            case "/append":
              return Effect.flatMap(decoded(AppendCall), (call) => via.append(ledger, call));
            case "/wait":
              return Effect.flatMap(decoded(WaitCall), (call) => via.wait(ledger, call));
            case "/read":
              return Effect.flatMap(decoded(WaitCall), (call) => via.read(ledger, call));
            case "/spin":
              return Effect.flatMap(decoded(SpinCall), (call) =>
                spinners.getByName(url.searchParams.get("name") ?? "spinner").spin(call),
              );
            default:
              return Effect.succeed<Json>({ route: "none" });
          }
        })();

        return HttpServerResponse.text(JSON.stringify(answer), { contentType: "application/json" });
      }).pipe(
        Effect.catchCause((cause) => Effect.succeed(HttpServerResponse.text(Cause.pretty(cause), { status: 500 }))),
      ),
    };
  }).pipe(Effect.provide(Layer.mergeAll(LedgersLive, CallersLive, SpinnerLive))),
);
