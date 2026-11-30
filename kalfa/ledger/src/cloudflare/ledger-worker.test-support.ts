// The Worker the Ledger object's laws C2 to C7 run against on real workerd (ticket 2088): the app's Ledger class as `index.ts` tells an app to write one,
// and the program classes around it. It is bundled by Alchemy and run by workerd, so it imports packages and the Ledger's own files only.
//
//   Ledgers   the app's class: `layer` and `serve`, and one fixture method (`step`, a transaction run in the object) that no program's class has. Its
//             limit and admission come from its name: `limit-<n>/...` sets limits.bytes to n, and `limit-<n>/admit-...` adds an admission that charges
//             every entry into `quota/<stream>`, then refuses it when its stream is under `refused/`. A limit above the row limit makes the object refuse to start.
//   Callers   a program's object: its `fetch` answers the wire over `stub` of a namespace, so each call the Node side makes crosses a real object call.
//   Junk      a class with the `Calls` shape whose every answer is junk.
//   Thrower   a class with the `Calls` shape whose constructor dies (issue 1876's first failing class).
//   Hanger    a class whose `hang` never answers (the second).
//   Spinner   a class that holds its thread for as many loops as it is told (the third).
//
// The routes: `/call/<caller>/<target>/<object>/<method>` (a POST of the wire's call; target is ledgers, junk or thrower), `/step/<object>` (a POST of a
// step's spec), `/hang/<name>`, `/spin/<name>` (a POST of `{ loops, rounds }`), and anything else 404.
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Cause, Context, Effect, Exit, Layer, Result, Schema, Scope, Stream } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { EntryId } from "../EntryId.ts";
import { Ledger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import { defaults } from "../Settings.ts";
import { type Calls, layer, serve } from "./index.ts";
import { stub } from "./Stub.ts";

/** A step a law runs in a Ledgers object: appends to `stream` under `ids`, and a throw after them when told. */
const StepSpec = Schema.Struct({ stream: Schema.String, ids: Schema.Array(Schema.String), throws: Schema.Boolean });

const SpinSpec = Schema.Struct({ loops: Schema.Int, rounds: Schema.Int });

interface LedgerShape extends Calls {
  readonly step: (spec: typeof StepSpec.Encoded) => Effect.Effect<unknown>;
}

interface CallerShape {
  readonly fetch: NonNullable<Cloudflare.DurableObjectShape["fetch"]>;
}

interface HangerShape {
  readonly hang: () => Effect.Effect<unknown>;
}

interface SpinnerShape {
  readonly spin: (spec: typeof SpinSpec.Encoded) => Effect.Effect<unknown>;
}

class Ledgers extends Cloudflare.DurableObject<Ledgers, LedgerShape>()("LedgerLaws") {}

class Callers extends Cloudflare.DurableObject<Callers, CallerShape>()("LedgerLawCallers") {}

class Junk extends Cloudflare.DurableObject<Junk, Calls>()("LedgerLawJunk") {}

class Thrower extends Cloudflare.DurableObject<Thrower, Calls>()("LedgerLawThrower") {}

class Hanger extends Cloudflare.DurableObject<Hanger, HangerShape>()("LedgerLawHanger") {}

class Spinner extends Cloudflare.DurableObject<Spinner, SpinnerShape>()("LedgerLawSpinner") {}

export class Host extends Cloudflare.Worker<
  Host,
  Record<never, never>,
  Ledgers | Callers | Junk | Thrower | Hanger | Spinner
>()("LedgerLawHost") {}

/** The app's admission: charges every entry but a charge into `quota/<stream>`, then refuses one of a stream under `refused/`. */
class Quota extends Context.Service<Quota, LedgerAdmission>()("@kalfa/ledger/cloudflare/ledger-worker/Quota") {}

const quota = Layer.succeed(
  Quota,
  Quota.of({
    admit: (entry, tx) => {
      if (entry.stream.startsWith("quota/")) {
        return Result.void;
      }

      const into = `quota/${entry.stream}`;
      const charged = tx.append(into, EntryId.make(`charge-${tx.head(into).revision + 1}`), {
        type: "Charged",
        body: {},
      });

      if (Result.isFailure(charged)) {
        return Result.fail(`the charge was refused: ${charged.failure._tag}`);
      }

      // A refused stream is charged first, so a law sees that the refusal undoes the charge.
      return entry.stream.startsWith("refused/") ? Result.fail("this stream takes no entry") : Result.void;
    },
  }),
);

/** Whether an object's name asks for the admission: `limit-<n>/admit-...`. */
const admitted = (name: string | undefined): boolean => /^limit-\d+\/admit-/u.test(name ?? "");

/** The limit an object's name asks for: `limit-<n>/...`, or the default. */
const limitOf = (name: string | undefined): number => {
  const found = /^limit-(\d+)\//u.exec(name ?? "");

  return found?.[1] === undefined ? defaults.limits.bytes : Number(found[1]);
};

const LedgersLive = Ledgers.make(
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;

    return Effect.gen(function* () {
      // The app's class as the plan's sketch writes it: the Ledger, built once for the object's life, and the calls it hands the platform.
      const name = state.id.name;
      const settings = { limits: { bytes: limitOf(name) } };
      const ledgerLayer = admitted(name) ? layer(settings, [Quota]).pipe(Layer.provide(quota)) : layer(settings);
      const built = yield* Layer.buildWithScope(ledgerLayer, yield* Scope.make()).pipe(Effect.orDie);
      const calls = yield* serve.pipe(Effect.provide(built));
      const ledger = Context.get(built, Ledger);

      return {
        ...calls,
        step: (spec: typeof StepSpec.Encoded) =>
          Effect.exit(
            ledger.transaction((tx) => {
              for (const id of spec.ids) {
                tx.append(spec.stream, EntryId.make(id), { type: "Stepped", body: { id } });
              }

              if (spec.throws) {
                throw new Error("the step threw");
              }

              return spec.ids.length;
            }),
          ).pipe(Effect.map((exit) => (Exit.isSuccess(exit) ? { kept: exit.value } : { threw: true }))),
      };
    });
  }),
);

const JunkLive = Junk.make(
  Effect.succeed(
    Effect.succeed({
      append: () => Effect.succeed({ _tag: "Success", value: { _tag: "Placed", revision: -1, position: 1 } }),
      read: () => Stream.make({ junk: true }),
      wait: () => Effect.succeed(42),
      streams: () => Stream.make(7),
    }),
  ),
);

// It dies as an object starts, not while Alchemy plans the deploy, which runs each class's outer constructor once to find its bindings.
const ThrowerLive = Thrower.make(Effect.succeed(Effect.die(new Error("the program class threw in its constructor"))));

const HangerLive = Hanger.make(Effect.succeed(Effect.succeed({ hang: () => Effect.never })));

const SpinnerLive = Spinner.make(
  Effect.succeed(
    Effect.succeed({
      // Time does not move inside a Worker while it runs, so the spin counts loops, in rounds small enough to stay fast integers.
      spin: (spec: typeof SpinSpec.Encoded) =>
        Effect.sync(() => {
          let sum = 0;

          for (let round = 0; round < spec.rounds; round += 1) {
            for (let at = 0; at < spec.loops; at += 1) {
              sum = (sum + at) % 1_000_003;
            }
          }

          return { sum };
        }),
    }),
  ),
);

/** A wire answer as an HTTP response: one JSON value. */
const respond = (answer: unknown) =>
  HttpServerResponse.text(JSON.stringify(answer), { contentType: "application/json" });

/** A wire answer as an HTTP response: a stream of JSON lines. `serve` writes a read's end as a line, so its streams never fail. */
const respondLines = (lines: Stream.Stream<unknown, unknown>) =>
  HttpServerResponse.stream(Stream.encodeText(Stream.map(Stream.orDie(lines), (line) => `${JSON.stringify(line)}\n`)), {
    contentType: "application/x-ndjson",
  });

const CallersLive = Callers.make(
  Effect.gen(function* () {
    const namespaces = {
      ledgers: yield* Ledgers.from(Host),
      junk: yield* Junk.from(Host),
      thrower: yield* Thrower.from(Host),
    };

    return Effect.succeed({
      // `/call/<caller>/<target>/<object>/<method>`: the wire's call, answered by `serve` over the stub of that object, as another object reaches it.
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const [, , , target, object, method] = new URL(request.url, "http://callers").pathname.split("/");
        const namespace =
          target === "junk" ? namespaces.junk : target === "thrower" ? namespaces.thrower : namespaces.ledgers;
        const call = yield* request.json.pipe(Effect.orDie);
        const calls = yield* serve.pipe(Effect.provide(stub(namespace, decodeURIComponent(object ?? ""))));

        switch (method) {
          case "append":
          case "wait":
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's call as another object sent it; serve decodes it
            return respond(yield* Effect.orDie(calls[method](call as never)));
          case "read":
          case "streams":
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's call as another object sent it; serve decodes it
            return respondLines(calls[method](call as never));
          default:
            return HttpServerResponse.text("no such call", { status: 404 });
        }
      }),
    });
  }),
);

// oxlint-disable-next-line import/no-default-export -- edge: Alchemy runs this Worker from main: import.meta.url, and workerd loads a Worker by its default export (0058)
export default Host.make(
  {
    main: import.meta.url,
    dev: { host: "127.0.0.1", port: Number(process.env.LEDGER_WORKER_PORT), strictPort: true },
    compatibility: { date: "2026-10-12" },
  },
  Effect.gen(function* () {
    const ledgers = yield* Ledgers.from(Host);
    const callers = yield* Callers.from(Host);
    const hangers = yield* Hanger.from(Host);
    const spinners = yield* Spinner.from(Host);

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const parts = new URL(request.url, "http://host").pathname.split("/");
        const [, route, name] = parts;

        switch (route) {
          case "call":
            return yield* callers.getByName(name ?? "caller").fetch(request);
          case "step": {
            const spec = yield* Effect.flatMap(request.json, Schema.decodeUnknownEffect(StepSpec)).pipe(Effect.orDie);

            return respond(yield* ledgers.getByName(decodeURIComponent(name ?? "")).step(spec));
          }
          case "hang":
            return respond(yield* hangers.getByName(name ?? "hanger").hang());
          case "spin": {
            const spec = yield* Effect.flatMap(request.json, Schema.decodeUnknownEffect(SpinSpec)).pipe(Effect.orDie);

            return respond(yield* spinners.getByName(name ?? "spinner").spin(spec));
          }
          default:
            return HttpServerResponse.text("no such route", { status: 404 });
        }
      }).pipe(
        Effect.catchCause((cause) => Effect.succeed(HttpServerResponse.text(Cause.pretty(cause), { status: 500 }))),
      ),
    };
  }).pipe(Effect.provide(Layer.mergeAll(LedgersLive, CallersLive, JunkLive, ThrowerLive, HangerLive, SpinnerLive))),
);
