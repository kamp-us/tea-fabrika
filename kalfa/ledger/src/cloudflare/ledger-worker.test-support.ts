// The Worker the Ledger object's laws C2 to C18 run against on real workerd (tickets 2088, 2089 and 3221): plain classes on `cloudflare:workers`, in a
// plain module Worker that Alchemy bundles as it is and binds in `env` (`Laws.integration.test.ts`). An Effect-style Alchemy Worker cannot host a plain
// class: its bundle entry exports only the bridge classes it generates. It imports packages and the Ledger's own files only.
//
//   LedgerLaws          the app's class as an app may write it from `layer` and `serve`, with two fixture methods (`step`, a transaction run in the
//                       object, and `walk`, a step that reads a stream page by page) no app's class has. Its limit and admission come from its name: `limit-<n>/...` sets limits.bytes to n, and
//                       `limit-<n>/admit-...` adds an admission that charges every entry into `quota/<stream>`, then refuses it when its stream is under
//                       `refused/`. A limit above the row limit makes the object refuse to start. Its Waker reaches a reader by its name's prefix
//                       (`thrower`, `hanger`, `spinner`, else a caller object), as `wakerOf` routes it.
//   LedgerFactoryLaws   the class `LedgerObject` gives, as an app writes it: `LedgerObject(defaults, { admissions, waker })` (C10).
//   LedgerOverLimit     the class `LedgerObject` gives with a limit above the row limit: it refuses to start (C10).
//   LedgerConnections   the class `LedgerObject` gives with a test sign-in: it takes WebSockets (C11 to C14, ticket 2091). Its limit and admission come
//                       from its name, as LedgerLaws's do. Its sign-in lets in a hello whose proof echoes the challenge, and answers the client's name.
//   LedgerLawCallers    a program's object and a reader: its `call` answers the wire over `stub` of a namespace, so each call the Node side makes crosses a
//                       real object call. A wait runs whole inside it, parked as this object's `Reader` with a recheck of 1 hour, so only a wake ends it;
//                       its `woken` hands a wake to that reader. Each answer carries its place (the `x-answered-at` header), so the Node side keeps the
//                       order it was given in.
//   LedgerLawJunk       a class with the `Calls` shape whose every answer is junk.
//   LedgerLawThrower    a class with the `Calls` shape whose constructor throws (issue 1876's first failing class).
//   LedgerLawHanger     a class whose `hang` and `woken` never answer (the second).
//   LedgerLawSpinner    a class that holds its thread for as many loops as it is told, and about a second when woken (the third).
//
// The routes: `/call/<caller>/<target>/<object>/<method>` (a POST of the wire's call; target is ledgers, factory, overlimit, junk or thrower; method is a
// call of `Calls`, or `park`, a parked wait for the reader the call names), `/step/<object>` (a POST of a step's spec), `/walk/<object>` (a POST of `{ stream }`), `/hang/<name>`, `/spin/<name>` (a
// POST of `{ loops, rounds }`), `/connect/<object>` (a WebSocket upgrade, handed to that LedgerConnections object's `fetch`), and anything else 404.
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";
import {
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Random,
  Result,
  Scheduler,
  Schema,
  Scope,
} from "effect";

import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import { Ledger, RemoteLedger } from "../Ledger.ts";
import type { LedgerAdmission } from "../LedgerAdmission.ts";
import { defaults } from "../Settings.ts";
import type { SignIn } from "../transport/SignIn.ts";
import {
  type Calls,
  layer,
  LedgerObject,
  ParkedWaits,
  Reader,
  ROW_LIMIT,
  type Sockets,
  serve,
  stub,
  Waker,
} from "./index.ts";
import { Waited } from "./internal/wire.ts";

/** The platform's Response, which a Worker's `fetch` answers and a Ledger object's `fetch` gives. */
declare const Response: typeof cf.Response;

/** A step a law runs in a LedgerLaws object: appends to `stream` under `ids`, and a throw after them when told. */
const StepSpec = Schema.Struct({
  stream: Schema.String,
  ids: Schema.Array(Schema.String),
  throws: Schema.Boolean,
});

/** A walk a law runs in a LedgerLaws object: a step reads `stream` page by page from its start, along each page's `next`. */
const WalkSpec = Schema.Struct({ stream: Schema.String });

/** The most pages the fixture's walk takes: past it, `next` never ends, and the walk answers that it threw. */
const MOST_PAGES = 10_000;

const SpinSpec = Schema.Struct({ loops: Schema.Int, rounds: Schema.Int });

/** A wait as the Node side's stub sends it: the caller object runs it whole, as its own reader. */
const WholeWait = Schema.Struct({ stream: Schema.String, after: Schema.Int });

/** A parked wait for the reader the call names: the caller object asks it for that reader. */
const ParkCall = Schema.Struct({ stream: Schema.String, after: Schema.Int, reader: Schema.String });

/** The spin a Spinner makes when woken: one round, about a second locally (R4). */
const WOKEN_SPIN = { loops: 200_000_000, rounds: 1 };

/** The recheck of a caller object's stub: an hour, so in a law only a wake ends a wait. */
const NO_RECHECK = "1 hour";

/** The app's admission: charges every entry but a charge into `quota/<stream>`, then refuses one of a stream under `refused/`. */
class Quota extends Context.Service<Quota, LedgerAdmission>()(
  "@kalfa/ledger/cloudflare/ledger-worker/Quota",
) {}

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
      return entry.stream.startsWith("refused/")
        ? Result.fail("this stream takes no entry")
        : Result.void;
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

/**
 * The app's Waker: a reader is reached by its name, and an app with several reader classes routes by the name, as this one does by its prefix. A wake is
 * the reader's `woken`, one object call; a class that throws, hangs or spins there is the Waker's to bound, never the write's.
 */
const wakerOf = (env: Env): Layer.Layer<Waker.Waker> =>
  Waker.layer((reader, call) =>
    Effect.tryPromise(async () => {
      if (reader.startsWith("thrower")) {
        await env.THROWER.getByName(reader).woken(call);
      } else if (reader.startsWith("hanger")) {
        await env.HANGERS.getByName(reader).woken(call);
      } else if (reader.startsWith("spinner")) {
        await env.SPINNERS.getByName(reader).woken(call);
      } else {
        await env.CALLERS.getByName(reader).woken(call);
      }
    }),
  );

/** What a LedgerLaws object builds once, for its life: the calls it answers, and the Ledger its fixture step runs on. */
const builtFor = (ctx: cf.DurableObjectState, env: Env) =>
  Effect.gen(function* () {
    const name = ctx.id.name;
    const settings = { limits: { bytes: limitOf(name) } };
    const ledgerLayer = (
      admitted(name)
        ? layer(ctx, settings, [Quota]).pipe(Layer.provide(quota))
        : layer(ctx, settings)
    ).pipe(Layer.provide(wakerOf(env)));
    const built = yield* Layer.buildWithScope(ledgerLayer, Scope.makeUnsafe());

    return {
      calls: yield* serve.pipe(Effect.provideContext(built)),
      ledger: Context.get(built, Ledger),
    };
  });

/** The app's class from `layer` and `serve`, built in its constructor: a build that fails throws, so the object refuses to start. */
export class LedgerLaws extends DurableObject<Env> {
  readonly #built: Effect.Success<ReturnType<typeof builtFor>>;

  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx, env);

    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and the Ledger's build is too
    const exit = Effect.runSyncExit(builtFor(ctx, env));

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

  walk(spec: typeof WalkSpec.Encoded) {
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the fixture's step is the platform's call, and a transaction is synchronous
    const exit = Effect.runSyncExit(
      this.#built.ledger.transaction((tx) => {
        const pages: Array<ReadonlyArray<number>> = [];
        let from = Option.some(Revision.make(0));

        while (Option.isSome(from)) {
          if (pages.length >= MOST_PAGES) {
            throw new Error(`a walk of ${spec.stream} took more than ${MOST_PAGES} pages`);
          }

          const page = tx.read(spec.stream, from.value);

          pages.push(page.entries.map((entry) => entry.revision));
          from = page.next;
        }

        return pages;
      }),
    );

    return Exit.isSuccess(exit) ? { pages: exit.value } : { threw: true };
  }
}

/** The class `LedgerObject` gives, as an app writes it (C10). */
export class LedgerFactoryLaws extends LedgerObject(defaults, {
  admissions: { list: [Quota], layer: quota },
  waker: wakerOf,
}) {}

/** The class `LedgerObject` gives with a limit above the row limit: every object of it refuses to start (C10). */
export class LedgerOverLimit extends LedgerObject(
  { limits: { bytes: ROW_LIMIT + 1 } },
  { waker: wakerOf },
) {}

/** What a test client proves: its name, and the challenge it echoes. */
const Proof = Schema.Struct({ name: Schema.String, echo: Schema.String });

/** What a test client reads after its hello: in under its name, or out. */
const Said = Schema.Union([
  Schema.TaggedStruct("In", { name: Schema.String }),
  Schema.TaggedStruct("Out", {}),
]);

/** The test sign-in: a new random challenge for each connection, and a proof is let in when it echoes it. */
const echoSignIn: SignIn<typeof Schema.String, typeof Proof, typeof Said> = {
  challenge: Schema.String,
  proof: Proof,
  answer: Said,
  // A test's challenge: new for each connection, and no secret, so Effect's random numbers do.
  issue: Effect.map(Random.nextInt, (drawn) => `c-${drawn}`),
  check: (proof, challenge) =>
    Effect.succeed(
      proof.echo === challenge
        ? { _tag: "SignedIn", answer: { _tag: "In", name: proof.name } }
        : { _tag: "Refused", answer: { _tag: "Out" } },
    ),
};

/** The class `LedgerObject` gives with a sign-in, as an app writes it, for one limit, with the admission or none: the Waker and the test sign-in. */
const connectionsClass = (limit: number, admits: boolean) =>
  admits
    ? LedgerObject(
        { limits: { bytes: limit } },
        { admissions: { list: [Quota], layer: quota }, waker: wakerOf, signIn: echoSignIn },
      )
    : LedgerObject({ limits: { bytes: limit } }, { waker: wakerOf, signIn: echoSignIn });

/** One class for each limit and admission an object's name asks for, made once for the isolate. */
const connectionsClasses = new Map<string, ReturnType<typeof connectionsClass>>();

/**
 * The class `LedgerObject` gives with a sign-in, for the limit and the admission the object's name asks for (`limit-<n>/...`, as the suites draw one, and
 * `limit-<n>/admit-...`, as LedgerLaws reads them): the platform binds one class, and an app's class has one limit and one list of admissions, so this one
 * makes the app's class for them and hands it every slot (C11 to C14). The shared laws run with no admission, since a charge is an entry of the log.
 */
export class LedgerConnections extends DurableObject<Env> {
  readonly #object: Sockets;

  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx, env);

    const limit = limitOf(ctx.id.name);
    const admits = admitted(ctx.id.name);
    const key = `${limit}/${admits}`;
    const Class = connectionsClasses.get(key) ?? connectionsClass(limit, admits);

    connectionsClasses.set(key, Class);
    this.#object = new Class(ctx, env);
  }

  override fetch(request: cf.Request) {
    return this.#object.fetch(request);
  }

  override webSocketMessage(ws: cf.WebSocket, message: string | ArrayBuffer) {
    return this.#object.webSocketMessage(ws, message);
  }

  override webSocketClose(ws: cf.WebSocket, code: number, reason: string, wasClean: boolean) {
    return this.#object.webSocketClose(ws, code, reason, wasClean);
  }

  override webSocketError(ws: cf.WebSocket, error: unknown) {
    return this.#object.webSocketError(ws, error);
  }
}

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

  /** A wake: the class threw in its constructor, so it never gets here. */
  woken(_call: unknown) {
    return undefined;
  }
}

/** A call the platform holds open forever, which only a promise that never settles gives. */
// oxlint-disable-next-line fabrika/no-promises -- edge: a call that never answers is what the Hanger is
const never = (): Promise<never> => new Promise<never>(() => undefined);

/** A class whose `hang` and `woken` never answer. */
export class LedgerLawHanger extends DurableObject<unknown> {
  hang() {
    return never();
  }

  woken(_call: unknown) {
    return never();
  }
}

/** Holds the thread for `rounds` rounds of `loops` loops. Time does not move inside a Worker while it runs, so the spin counts loops. */
const spun = (spec: typeof SpinSpec.Encoded) => {
  let sum = 0;

  for (let round = 0; round < spec.rounds; round += 1) {
    for (let at = 0; at < spec.loops; at += 1) {
      sum = (sum + at) % 1_000_003;
    }
  }

  return { sum };
};

/** A class that holds its thread for as many loops as it is told, and about a second when woken. */
export class LedgerLawSpinner extends DurableObject<unknown> {
  spin(spec: typeof SpinSpec.Encoded) {
    return spun(spec);
  }

  woken(_call: unknown) {
    return spun(WOKEN_SPIN);
  }
}

/** The Worker's env: one namespace per class, as `Laws.integration.test.ts` binds them. */
interface Env {
  readonly LEDGERS: cf.DurableObjectNamespace<LedgerLaws>;
  readonly FACTORY: cf.DurableObjectNamespace<LedgerFactoryLaws>;
  readonly OVERLIMIT: cf.DurableObjectNamespace<LedgerOverLimit>;
  readonly CONNECTIONS: cf.DurableObjectNamespace<LedgerConnections>;
  readonly CALLERS: cf.DurableObjectNamespace<LedgerLawCallers>;
  readonly JUNK: cf.DurableObjectNamespace<LedgerLawJunk>;
  readonly THROWER: cf.DurableObjectNamespace<LedgerLawThrower>;
  readonly HANGERS: cf.DurableObjectNamespace<LedgerLawHanger>;
  readonly SPINNERS: cf.DurableObjectNamespace<LedgerLawSpinner>;
}

/**
 * One answer of a caller object, with its place among every answer the object has given on the call's line, when it came on one: the Node side hands a
 * line's answers on in that order, since each call crosses on an HTTP request of its own and two answers may reach Node in either order. A call that threw
 * is an answer too, so no place is ever skipped. A call on no line is given no place, so it leaves no gap in any line's count.
 */
interface Placed {
  readonly at: number | undefined;
  readonly answer: { readonly gave: unknown } | { readonly threw: string };
}

const encodeWaited = Schema.encodeEffect(Waited);

/** A program's object and a reader: it answers the wire over its own stub of the target object, as another object reaches a Ledger object. */
export class LedgerLawCallers extends DurableObject<Env> {
  /** How many answers this object has given on each line. */
  readonly #given = new Map<string, number>();

  /** This object's Reader, built once for its life under its own name, as `index.ts` tells a program's class to build one. */
  readonly #reader: Reader.Reader["Service"];

  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx, env);

    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and a Reader's build is too
    this.#reader = Effect.runSync(
      Effect.map(
        Layer.buildWithScope(Reader.layer(ctx.id.name ?? "caller"), Scope.makeUnsafe()),
        (built) => Context.get(built, Reader.Reader),
      ),
    );
  }

  /** A wake from a Ledger object, handed to this object's reader. */
  woken(call: unknown): Promise<void> {
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's call; the reader takes it at once
    return Effect.runPromise(this.#reader.woken(call));
  }

  /** One wire call, answered as `answer` answers it, with its place on `line`, when it came on one. */
  async call(
    target: string,
    object: string,
    method: string,
    body: unknown,
    line: string | null,
  ): Promise<Placed> {
    const answer = await this.#answer(target, object, method, body).then(
      (gave) => ({ gave }),
      (thrown: unknown) => ({ threw: String(thrown) }),
    );

    if (line === null) {
      return { at: undefined, answer };
    }

    const at = (this.#given.get(line) ?? 0) + 1;

    this.#given.set(line, at);

    return { at, answer };
  }

  /**
   * One wire call, answered by `serve` over the stub of `object` in the namespace `target`: JSON for an append or a wait, a byte body for the rest. A wait
   * runs whole here, parked as this object's reader, so only a wake ends it; `park` is one parked wait for the reader its call names. The calls run as the
   * law's own caller runs: once an answer reaches this object, its fiber runs on to the answer with no turn given to another, so answers leave here in the
   * order they came.
   */
  async #answer(target: string, object: string, method: string, body: unknown): Promise<unknown> {
    const namespaces: Readonly<Record<string, Parameters<typeof stub>[0]>> = {
      ledgers: this.env.LEDGERS,
      factory: this.env.FACTORY,
      overlimit: this.env.OVERLIMIT,
      junk: this.env.JUNK,
      thrower: this.env.THROWER,
    };
    const remote = stub(namespaces[target] ?? this.env.LEDGERS, object, {
      recheck: NO_RECHECK,
    }).pipe(Layer.provide(Layer.succeed(Reader.Reader, this.#reader)));
    /** An Effect over the stub, run as the calls run. */
    const answer = <A>(effect: Effect.Effect<A, never, RemoteLedger | ParkedWaits>): Promise<A> =>
      // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: a plain class's call
      Effect.runPromise(
        effect.pipe(
          Effect.provide(remote),
          Effect.provideService(Scheduler.PreventSchedulerYield, true),
        ),
      );
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: a plain class's call; `serve` over a stub is built at once
    const calls = Effect.runSync(
      serve.pipe(
        Effect.provide(remote),
        Effect.provideService(Scheduler.PreventSchedulerYield, true),
      ),
    );
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's call as the Node side sent it; serve decodes it
    const call = body as never;

    switch (method) {
      case "append":
        return calls.append(call);
      case "wait":
        // The wait runs whole here, parked as this object's reader: only a wake ends it, with the recheck an hour away.
        return answer(
          Effect.gen(function* () {
            const read = yield* Schema.decodeUnknownEffect(WholeWait)(body).pipe(Effect.orDie);
            const ledger = yield* RemoteLedger;
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's number as the Node side's stub checked it
            const waited = yield* Effect.exit(ledger.wait(read.stream, read.after as Revision));

            return yield* encodeWaited(
              Exit.map(waited, (revision) => ({ _tag: "Ready" as const, revision })),
            ).pipe(Effect.orDie);
          }),
        );
      case "park":
        return answer(
          Effect.gen(function* () {
            const read = yield* Schema.decodeUnknownEffect(ParkCall)(body).pipe(Effect.orDie);
            const waits = yield* ParkedWaits;
            // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's number handed on, for the stub's own check
            const parked = yield* Effect.exit(
              waits.wait(read.reader, read.stream, read.after as Revision),
            );

            return yield* encodeWaited(parked).pipe(Effect.orDie);
          }),
        );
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
const respond = (answer: unknown): cf.Response =>
  answer instanceof ReadableStream
    ? new Response(answer, { headers: { "content-type": "application/x-ndjson" } })
    : Response.json(answer);

/** The header that carries a caller object's answer's place on its line (`Placed`). */
const AT = "x-answered-at";

/** The header that names the line a call came on. */
const LINE = "x-line";

/** A caller object's answer as an HTTP response, its place in `AT`: what it gave as `respond` writes it, or a 500 when the call threw. */
const respondPlaced = ({ at, answer }: Placed): cf.Response => {
  const response =
    "gave" in answer ? respond(answer.gave) : new Response(answer.threw, { status: 500 });

  if (at !== undefined) {
    response.headers.set(AT, String(at));
  }

  return response;
};

// oxlint-disable-next-line import/no-default-export -- edge: workerd loads a module Worker by its default export (0058)
export default {
  async fetch(request: cf.Request, env: Env): Promise<cf.Response> {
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
              request.headers.get(LINE),
            ),
          );
        case "step": {
          const spec = Schema.decodeUnknownSync(StepSpec)(await request.json());

          return respond(await env.LEDGERS.getByName(decodeURIComponent(name ?? "")).step(spec));
        }
        case "walk": {
          const spec = Schema.decodeUnknownSync(WalkSpec)(await request.json());

          return respond(await env.LEDGERS.getByName(decodeURIComponent(name ?? "")).walk(spec));
        }
        case "connect":
          return await env.CONNECTIONS.getByName(decodeURIComponent(name ?? "")).fetch(request);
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
