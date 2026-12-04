// The Worker the Ledger object's laws C2 to C8 run against on real workerd (tickets 2088 and 3221): plain classes on `cloudflare:workers`, in a plain module
// Worker that Alchemy bundles as it is and binds in `env` (`Laws.integration.test.ts`). An Effect-style Alchemy Worker cannot host a plain class: its bundle
// entry exports only the bridge classes it generates. It imports packages and the Ledger's own files only.
//
//   LedgerLaws          the app's class as an app may write it from `layer` and `serve`, with one fixture method (`step`, a transaction run in the
//                       object) no app's class has. Its limit and admission come from its name: `limit-<n>/...` sets limits.bytes to n, and
//                       `limit-<n>/admit-...` adds an admission that charges every entry into `quota/<stream>`, then refuses it when its stream is under
//                       `refused/`. A limit above the row limit makes the object refuse to start.
//   LedgerFactoryLaws   the class `LedgerObject` gives, as an app writes it: `LedgerObject(defaults, { list: [Quota], layer: quota })` (C8).
//   LedgerOverLimit     the class `LedgerObject` gives with a limit above the row limit: it refuses to start (C8).
//   LedgerLawCallers    a program's object: its `call` answers the wire over `stub` of a namespace, so each call the Node side makes crosses a real
//                       object call. Each answer carries its place (the `x-answered-at` header), so the Node side keeps the order it was given in.
//   LedgerLawJunk       a class with the `Calls` shape whose every answer is junk.
//   LedgerLawThrower    a class with the `Calls` shape whose constructor throws (issue 1876's first failing class).
//   LedgerLawHanger     a class whose `hang` never answers (the second).
//   LedgerLawSpinner    a class that holds its thread for as many loops as it is told (the third).
//
// The routes: `/call/<caller>/<target>/<object>/<method>` (a POST of the wire's call; target is ledgers, factory, overlimit, junk or thrower),
// `/step/<object>` (a POST of a step's spec), `/hang/<name>`, `/spin/<name>` (a POST of `{ loops, rounds }`), and anything else 404.
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";
import { Context, Effect, Exit, Layer, Result, Scheduler, Schema, Scope } from "effect";
import { EntryId } from "../EntryId.ts";
import { Ledger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import { defaults } from "../Settings.ts";
import { type Calls, layer, LedgerObject, ROW_LIMIT, serve, stub } from "./index.ts";

/** A step a law runs in a LedgerLaws object: appends to `stream` under `ids`, and a throw after them when told. */
const StepSpec = Schema.Struct({ stream: Schema.String, ids: Schema.Array(Schema.String), throws: Schema.Boolean });

const SpinSpec = Schema.Struct({ loops: Schema.Int, rounds: Schema.Int });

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

/** What a LedgerLaws object builds once, for its life: the calls it answers, and the Ledger its fixture step runs on. */
const builtFor = (ctx: cf.DurableObjectState) =>
  Effect.gen(function* () {
    const name = ctx.id.name;
    const settings = { limits: { bytes: limitOf(name) } };
    const ledgerLayer = admitted(name)
      ? layer(ctx.storage, settings, [Quota]).pipe(Layer.provide(quota))
      : layer(ctx.storage, settings);
    const built = yield* Layer.buildWithScope(ledgerLayer, Scope.makeUnsafe());

    return { calls: yield* serve.pipe(Effect.provideContext(built)), ledger: Context.get(built, Ledger) };
  });

/** The app's class from `layer` and `serve`, built in its constructor: a build that fails throws, so the object refuses to start. */
export class LedgerLaws extends DurableObject<unknown> {
  readonly #built: Effect.Success<ReturnType<typeof builtFor>>;

  constructor(ctx: cf.DurableObjectState, env: unknown) {
    super(ctx, env);

    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and the Ledger's build is too
    const exit = Effect.runSyncExit(builtFor(ctx));

    if (Exit.isFailure(exit)) {
      throw new Error("the Ledger object would not build", { cause: exit.cause });
    }

    this.#built = exit.value;
  }

  append(call: Parameters<Calls["append"]>[0]) {
    return this.#built.calls.append(call);
  }

  read(call: Parameters<Calls["read"]>[0]) {
    return this.#built.calls.read(call);
  }

  wait(call: Parameters<Calls["wait"]>[0]) {
    return this.#built.calls.wait(call);
  }

  streams(call: Parameters<Calls["streams"]>[0]) {
    return this.#built.calls.streams(call);
  }

  step(spec: typeof StepSpec.Encoded) {
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the fixture's step is the platform's call, and a transaction is synchronous
    const exit = Effect.runSyncExit(
      this.#built.ledger.transaction((tx) => {
        for (const id of spec.ids) {
          tx.append(spec.stream, EntryId.make(id), { type: "Stepped", body: { id } });
        }

        if (spec.throws) {
          throw new Error("the step threw");
        }

        return spec.ids.length;
      }),
    );

    return Exit.isSuccess(exit) ? { kept: exit.value } : { threw: true };
  }
}

/** The class `LedgerObject` gives, as an app writes it (C8). */
export class LedgerFactoryLaws extends LedgerObject(defaults, { list: [Quota], layer: quota }) {}

/** The class `LedgerObject` gives with a limit above the row limit: every object of it refuses to start (C8). */
export class LedgerOverLimit extends LedgerObject({ limits: { bytes: ROW_LIMIT + 1 } }) {}

const encoder = new TextEncoder();

/** A byte stream of these JSON lines, as a Ledger object writes a body. */
const linesOf = (lines: ReadonlyArray<unknown>) =>
  new ReadableStream({
    type: "bytes",
    start: (controller) => {
      controller.enqueue(encoder.encode(lines.map((line) => `${JSON.stringify(line)}\n`).join("")));
      controller.close();
    },
  });

/** A class with the `Calls` shape whose every answer is junk. */
export class LedgerLawJunk extends DurableObject<unknown> {
  append() {
    return { _tag: "Success", value: { _tag: "Placed", revision: -1, position: 1 } };
  }

  read() {
    return linesOf([{ junk: true }]);
  }

  wait() {
    return 42;
  }

  streams() {
    return linesOf([7]);
  }
}

/** A class with the `Calls` shape whose constructor throws, as issue 1876's first failing class. */
export class LedgerLawThrower extends DurableObject<unknown> {
  constructor(ctx: cf.DurableObjectState, env: unknown) {
    super(ctx, env);

    throw new Error("the program class threw in its constructor");
  }

  append() {
    return undefined;
  }

  read() {
    return linesOf([]);
  }

  wait() {
    return undefined;
  }

  streams() {
    return linesOf([]);
  }
}

/** A class whose `hang` never answers. */
export class LedgerLawHanger extends DurableObject<unknown> {
  hang() {
    // oxlint-disable-next-line fabrika/no-promises -- edge: a call the platform holds open forever, which only a promise that never settles gives
    return new Promise<never>(() => undefined);
  }
}

/** A class that holds its thread for as many loops as it is told. Time does not move inside a Worker while it runs, so the spin counts loops. */
export class LedgerLawSpinner extends DurableObject<unknown> {
  spin(spec: typeof SpinSpec.Encoded) {
    let sum = 0;

    for (let round = 0; round < spec.rounds; round += 1) {
      for (let at = 0; at < spec.loops; at += 1) {
        sum = (sum + at) % 1_000_003;
      }
    }

    return { sum };
  }
}

/** The Worker's env: one namespace per class, as `Laws.integration.test.ts` binds them. */
interface Env {
  readonly LEDGERS: cf.DurableObjectNamespace<LedgerLaws>;
  readonly FACTORY: cf.DurableObjectNamespace<LedgerFactoryLaws>;
  readonly OVERLIMIT: cf.DurableObjectNamespace<LedgerOverLimit>;
  readonly CALLERS: cf.DurableObjectNamespace<LedgerLawCallers>;
  readonly JUNK: cf.DurableObjectNamespace<LedgerLawJunk>;
  readonly THROWER: cf.DurableObjectNamespace<LedgerLawThrower>;
  readonly HANGERS: cf.DurableObjectNamespace<LedgerLawHanger>;
  readonly SPINNERS: cf.DurableObjectNamespace<LedgerLawSpinner>;
}

/**
 * One answer of a caller object, with its place among every answer the object has given: the Node side hands answers on in that order, since each call
 * crosses on an HTTP request of its own and two answers may reach Node in either order. A call that threw is an answer too, so no place is ever skipped.
 */
interface Placed {
  readonly at: number;
  readonly answer: { readonly gave: unknown } | { readonly threw: string };
}

/** A program's object: it answers the wire over its own stub of the target object, as another object reaches a Ledger object. */
export class LedgerLawCallers extends DurableObject<Env> {
  /** How many answers this object has given. */
  #given = 0;

  /** One wire call, answered as `answer` answers it, with its place. */
  async call(target: string, object: string, method: string, body: unknown): Promise<Placed> {
    const answer = await this.#answer(target, object, method, body).then(
      (gave) => ({ gave }),
      (thrown: unknown) => ({ threw: String(thrown) }),
    );

    this.#given += 1;

    return { at: this.#given, answer };
  }

  /**
   * One wire call, answered by `serve` over the stub of `object` in the namespace `target`: JSON for an append or a wait, a byte body for the rest. The
   * calls run as the law's own caller runs: once an answer reaches this object, its fiber runs on to the answer with no turn given to another, so answers
   * leave here in the order they came.
   */
  async #answer(target: string, object: string, method: string, body: unknown): Promise<unknown> {
    const namespaces: Readonly<Record<string, Parameters<typeof stub>[0]>> = {
      ledgers: this.env.LEDGERS,
      factory: this.env.FACTORY,
      overlimit: this.env.OVERLIMIT,
      junk: this.env.JUNK,
      thrower: this.env.THROWER,
    };
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: a plain class's call; `serve` over a stub is built at once
    const calls = Effect.runSync(
      serve.pipe(
        Effect.provide(stub(namespaces[target] ?? this.env.LEDGERS, object)),
        Effect.provideService(Scheduler.PreventSchedulerYield, true),
      ),
    );
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's call as the Node side sent it; serve decodes it
    const call = body as never;

    switch (method) {
      case "append":
        return calls.append(call);
      case "wait":
        return calls.wait(call);
      case "read":
        return calls.read(call);
      case "streams":
        return calls.streams(call);
      default:
        throw new Error(`no such call: ${method}`);
    }
  }
}

/** An answer as an HTTP response: a byte body as JSON lines, anything else as one JSON value. */
const respond = (answer: unknown): Response =>
  answer instanceof ReadableStream
    ? new Response(answer, { headers: { "content-type": "application/x-ndjson" } })
    : Response.json(answer);

/** The header that carries a caller object's answer's place (`Placed`). */
const AT = "x-answered-at";

/** A caller object's answer as an HTTP response, its place in `AT`: what it gave as `respond` writes it, or a 500 when the call threw. */
const respondPlaced = ({ at, answer }: Placed): Response => {
  const response = "gave" in answer ? respond(answer.gave) : new Response(answer.threw, { status: 500 });

  response.headers.set(AT, String(at));

  return response;
};

// oxlint-disable-next-line import/no-default-export -- edge: workerd loads a module Worker by its default export (0058)
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const [, route, name, target, object, method] = new URL(request.url).pathname.split("/");

    try {
      switch (route) {
        case "call":
          return respondPlaced(
            await env.CALLERS.getByName(name ?? "caller").call(
              target ?? "",
              decodeURIComponent(object ?? ""),
              method ?? "",
              await request.json(),
            ),
          );
        case "step": {
          const spec = Schema.decodeUnknownSync(StepSpec)(await request.json());

          return respond(await env.LEDGERS.getByName(decodeURIComponent(name ?? "")).step(spec));
        }
        case "hang":
          return respond(await env.HANGERS.getByName(name ?? "hanger").hang());
        case "spin":
          return respond(
            await env.SPINNERS.getByName(name ?? "spinner").spin(
              Schema.decodeUnknownSync(SpinSpec)(await request.json()),
            ),
          );
        default:
          return new Response("no such route", { status: 404 });
      }
    } catch (thrown) {
      return new Response(String(thrown), { status: 500 });
    }
  },
};
