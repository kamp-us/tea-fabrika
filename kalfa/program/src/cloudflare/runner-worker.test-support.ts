// The Worker the runner's laws C0 to C8 run against on real workerd (ticket 2146): plain classes on `cloudflare:workers`, in a plain module Worker that
// Alchemy bundles as it is and binds in `env` (`Runner.integration.test.ts`). It imports packages and this package's own files only.
//
//   LedgerHost      the app's Ledger object, as an app writes it: `LedgerObject(defaults, { admissions, waker })`, with Program's live-name
//                   admission. Its Waker reaches a runner by the reader's name, which is the runner's place: a place whose label starts `drop`
//                   is never woken (C6), one whose label starts `throw` is an object of ThrowingRunner (C7), and any other is a TestRunner.
//   TestRunner      the app's runner, as an app writes it: `RunnerObject({ programs, ledger, settings })`, hosting the counter and the shower,
//                   a program with outputs whose steps' ends the runner writes to its output stream (C9, ticket 3226), with the fixture's own methods beside
//                   the three calls: `probe`, which reads and writes the object's storage and alarm and resets the object (C0, C3, C4), `state`,
//                   a hosted process's Model read through its row's own open, which appends nothing, and `timers`, the count of timer handles
//                   alive in the object's isolate (C5).
//   ThrowingRunner  a TestRunner whose `woken` throws (C7).
//   Callers         a program's object: its `call` answers the wire over `stub` of a Ledger object, so each call the Node side makes crosses a
//                   real object call (C1, C2, and the Node side's own appends and reads).
//
// A place is `<ledger>:<label>`: the Ledger object it keeps its processes on is named by the part before the colon, so each law's run has a
// Ledger of its own, and its places share it.
//
// The routes: `/call/<caller>/<target>/<object>/<method>` (a POST of the wire's call), `/start/<place>` (a POST of a start call),
// `/probe/<place>` (a POST of a probe), `/state/<place>/<name>`, `/timers/<place>`, and `/ready`; anything else 404.
import type * as cf from "@cloudflare/workers-types";
import { defaults as ledgerDefaults, RemoteLedger } from "@kalfa/ledger";
import { type Calls, LedgerObject, Reader, serve, stub, Waker } from "@kalfa/ledger/cloudflare";
import { DurableObject } from "cloudflare:workers";
import { Context, Effect, Layer, Schema, Scope } from "effect";

import { Process, Program, State } from "../index.ts";
import { storeFor } from "../internal/journal.ts";
import { openLedgerJournal } from "../internal/ledger.ts";
import { ProgramUnavailable } from "../JournalLedger.ts";
import { InboxLedger } from "../ledger.ts";
import { Row } from "./internal/hosted.ts";
import { RunnerObject } from "./RunnerObject.ts";

// ---- the timer handles alive in this isolate (C5)

/** Every timer handle set and not yet fired or cleared, in this isolate. */
const alive = new Set<unknown>();

const realSetTimeout = globalThis.setTimeout;

const realClearTimeout = globalThis.clearTimeout;

const realSetInterval = globalThis.setInterval;

const realClearInterval = globalThis.clearInterval;

// The platform's timer calls, wrapped at module load so each handle is counted while it is alive: a timeout until it fires or is cleared, an
// interval until it is cleared.
// oxlint-disable-next-line fabrika/no-type-assertions -- test: the wrapper keeps the platform's own signature
globalThis.setTimeout = ((
  handler: (...args: Array<unknown>) => void,
  delay?: number,
  ...args: Array<unknown>
) => {
  const handle: unknown = realSetTimeout(() => {
    alive.delete(handle);
    handler(...args);
  }, delay);

  alive.add(handle);

  return handle;
}) as typeof setTimeout;

// oxlint-disable-next-line fabrika/no-type-assertions -- test: the wrapper keeps the platform's own signature
globalThis.clearTimeout = ((handle: Parameters<typeof clearTimeout>[0]) => {
  alive.delete(handle);
  realClearTimeout(handle);
}) as typeof clearTimeout;

// oxlint-disable-next-line fabrika/no-type-assertions -- test: the wrapper keeps the platform's own signature
globalThis.setInterval = ((
  handler: (...args: Array<unknown>) => void,
  delay?: number,
  ...args: Array<unknown>
) => {
  const handle: unknown = realSetInterval(handler, delay, ...args);

  alive.add(handle);

  return handle;
}) as typeof setInterval;

// oxlint-disable-next-line fabrika/no-type-assertions -- test: the wrapper keeps the platform's own signature
globalThis.clearInterval = ((handle: Parameters<typeof clearInterval>[0]) => {
  alive.delete(handle);
  realClearInterval(handle);
}) as typeof clearInterval;

// ---- the programs

const Add = Schema.TaggedStruct("add", { n: Schema.Int });

const Arm = Schema.TaggedStruct("arm", { after: Schema.Int });

const SendTo = Schema.TaggedStruct("sendTo", { to: Schema.String, n: Schema.Int });

const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });

const Fired = State.make("fired", { schema: Schema.Int, defaultValue: () => 0 });

const Missed = State.make("missed", { schema: Schema.Int, defaultValue: () => 0 });

/** The counter: it adds, sets timers, counts its timeouts, and sends, counting the sends to no process. */
const counter = Program.make("counter").pipe(
  Program.inputs(Schema.Union([Add, Arm, SendTo, Process.Timeout]), function* (message) {
    switch (message._tag) {
      case "add":
        yield* Total.update((total) => total + message.n);

        return;
      case "arm":
        yield* Process.startTimer(`${message.after} millis`);

        return;
      case "timeout":
        yield* Fired.update((fired) => fired + 1);

        return;
      case "sendTo":
        yield* Process.send(Process.Name.make(message.to), { _tag: "add", n: message.n }).pipe(
          Effect.catchTag("NoProcess", () => Missed.update((missed) => missed + 1)),
        );
    }
  }),
);

/** A typed error of the shower: the step folds nothing, and the runner writes a `refused` entry. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

const Fail = Schema.TaggedStruct("fail", {});

/** The shower (C9): it adds or fails, and shows its total. `Runner.integration.test.ts` reads its entries with the same output schema. */
const shower = Program.make("shower").pipe(
  Program.inputs(Schema.Union([Add, Fail]), function* (message) {
    if (message._tag === "fail") {
      return yield* new Refused();
    }

    yield* Total.update((total) => total + message.n);
  }),
  Program.outputs(Schema.Struct({ total: Schema.Int }), function* () {
    return { total: yield* Total };
  }),
);

// ---- the Worker's env and its places

/** The Worker's env: one namespace per class, as `Runner.integration.test.ts` binds them. */
interface Env {
  readonly LEDGERS: cf.DurableObjectNamespace<LedgerHost>;
  readonly RUNNERS: cf.DurableObjectNamespace<TestRunner>;
  readonly THROWING: cf.DurableObjectNamespace<ThrowingRunner>;
  readonly CALLERS: cf.DurableObjectNamespace<Callers>;
}

/** A place's Ledger object name and its label: `<ledger>:<label>`. */
const partsOfPlace = (place: string) => {
  const at = place.indexOf(":");

  return { ledger: at < 0 ? place : place.slice(0, at), label: at < 0 ? "" : place.slice(at + 1) };
};

/** The runner object of a place: a ThrowingRunner for a `throw` label, else a TestRunner. */
const runnerOf = (env: Env, place: string) =>
  partsOfPlace(place).label.startsWith("throw")
    ? env.THROWING.getByName(place)
    : env.RUNNERS.getByName(place);

/** The app's Waker: a reader is a runner, reached by its place; a `drop` place is never woken. */
const wakerOf = (env: Env): Layer.Layer<Waker.Waker> =>
  Waker.layer((reader, call) =>
    Effect.tryPromise(async () => {
      if (partsOfPlace(reader).label.startsWith("drop") || reader.startsWith("node-")) {
        return;
      }

      await runnerOf(env, reader).woken(call);
    }),
  );

/** The app's Ledger object, with Program's live-name admission. */
export class LedgerHost extends LedgerObject(ledgerDefaults, {
  admissions: { list: [InboxLedger.LiveNameAdmission], layer: InboxLedger.admission },
  waker: wakerOf,
}) {}

/** The app's runner: the counter, on the Ledger its place names, with a recheck short enough for a law to wait out. */
const Base = RunnerObject({
  programs: [counter, shower],
  ledger: (env: Env, place) => ({ namespace: env.LEDGERS, name: partsOfPlace(place).ledger }),
  settings: { recheck: "2 seconds", retry: "1 second" },
});

/** A probe of the object's storage: a row put and read back, the alarm set and read, and the object reset. */
const Probe = Schema.Union([
  Schema.TaggedStruct("put", { key: Schema.String, value: Schema.Json }),
  Schema.TaggedStruct("get", { key: Schema.String }),
  Schema.TaggedStruct("setAlarm", { at: Schema.Finite }),
  Schema.TaggedStruct("getAlarm", {}),
  Schema.TaggedStruct("clearAlarm", {}),
  Schema.TaggedStruct("rows", {}),
  Schema.TaggedStruct("abort", {}),
]);

const decodeRow = Schema.decodeUnknownSync(Schema.toCodecJson(Row));

/** The fixture's runner: the app's, with the probe, a process's Model and the timer count beside the three calls. */
export class TestRunner extends Base {
  /** The object's state, as the platform gave it to the constructor. */
  readonly #state: cf.DurableObjectState;

  readonly #env: Env;

  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx, env);
    this.#state = ctx;
    this.#env = env;
  }

  async probe(probe: typeof Probe.Encoded): Promise<unknown> {
    const read = Schema.decodeUnknownSync(Probe)(probe);
    const storage = this.#state.storage;

    switch (read._tag) {
      case "put":
        storage.kv.put(read.key, read.value);

        return null;
      case "get":
        return storage.kv.get(read.key) ?? null;
      case "setAlarm":
        await storage.setAlarm(read.at);

        return null;
      case "getAlarm":
        return await storage.getAlarm();
      case "clearAlarm":
        await storage.deleteAlarm();

        return null;
      case "rows":
        return [...storage.kv.list({ prefix: "hosted/" })].map(([, value]) => value);
      case "abort":
        this.#state.abort("the law resets the object");

        return null;
    }
  }

  /** The Model of the hosted process `name`, read through its row's own open, which appends nothing; null when it has no row. */
  state(name: string): Promise<unknown> {
    const value = this.#state.storage.kv.get(`hosted/${name}`);

    if (value === undefined) {
      return Promise.resolve(null);
    }

    const row = decodeRow(value);
    const place = this.#state.id.name ?? "";
    const remote = stub(this.#env.LEDGERS, partsOfPlace(place).ledger).pipe(
      Layer.provide(Reader.layer(`state-${place}`)),
    );

    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: a plain class's call
    return Effect.runPromise(
      Effect.gen(function* () {
        const ledger = yield* RemoteLedger;
        const opened = yield* openLedgerJournal(
          ledger,
          row.journal,
          row.open,
          5,
          (reason) => new ProgramUnavailable({ reason }),
        );
        const store = storeFor(opened);

        return store.migrate(yield* Effect.promise(() => store.load()));
      }).pipe(Effect.provide(remote)),
    );
  }

  /** How many timer handles are alive in this object's isolate. */
  timers(): number {
    return alive.size;
  }
}

/** A runner whose `woken` throws: the Ledger's append that woke it must not fail (C7). */
export class ThrowingRunner extends TestRunner {
  override woken(_call: unknown): Promise<void> {
    throw new Error("the runner threw in woken");
  }
}

/** One answer of a caller object, with its place on the call's line, when it came on one: what it gave, or what it threw. */
interface Placed {
  readonly at: number | null;
  readonly answer: { readonly gave: unknown } | { readonly threw: string };
}

/**
 * A program's object: it answers the wire over its own stub of a Ledger object, as another object reaches one. Each answer carries its place on
 * the call's line (the `x-answered-at` header), so the Node side keeps the order it was given in.
 */
export class Callers extends DurableObject<Env> {
  /** How many answers this object has given on each line. */
  readonly #given = new Map<string, number>();

  readonly #reader: Reader.Reader["Service"];

  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx, env);

    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's constructor is synchronous, and the reader builds at once
    this.#reader = Effect.runSync(
      Effect.map(
        Layer.buildWithScope(Reader.layer(`node-${ctx.id.name ?? "caller"}`), Scope.makeUnsafe()),
        (built) => Context.get(built, Reader.Reader),
      ),
    );
  }

  /** One wire call to the Ledger object `object`, with its place on `line`, when it came on one. */
  async call(object: string, method: string, body: unknown, line: string | null): Promise<Placed> {
    const remote = stub(this.env.LEDGERS, object).pipe(
      Layer.provide(Layer.succeed(Reader.Reader, this.#reader)),
    );
    // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: a plain class's call; `serve` over a stub is built at once
    const calls: Calls = Effect.runSync(serve.pipe(Effect.provide(remote)));
    // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the wire's call as the Node side sent it; serve decodes it
    const call = body as never;
    const answer = await (async (): Promise<unknown> => {
      switch (method) {
        case "append":
          return calls.append(call);
        case "read":
          return calls.read(call);
        case "streams":
          return calls.streams(call);
        case "wait":
          return calls.wait(call);
        default:
          throw new Error(`no such call: ${method}`);
      }
    })().then(
      (gave) => ({ gave }),
      (thrown: unknown) => ({ threw: String(thrown) }),
    );

    if (line === null) {
      return { at: null, answer };
    }

    const at = (this.#given.get(line) ?? 0) + 1;

    this.#given.set(line, at);

    return { at, answer };
  }
}

/** An answer as an HTTP response: a byte body as JSON lines, anything else as one JSON value. */
const respond = (answer: unknown): Response =>
  answer instanceof ReadableStream
    ? new Response(answer, { headers: { "content-type": "application/x-ndjson" } })
    : Response.json(answer ?? null);

/** The header that carries a caller object's answer's place on its line. */
const AT = "x-answered-at";

/** The header that names the line a call came on. */
const LINE = "x-line";

// oxlint-disable-next-line import/no-default-export -- edge: workerd loads a module Worker by its default export (1797)
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const [, route, first, second, third, fourth] = new URL(request.url).pathname
      .split("/")
      .map(decodeURIComponent);

    try {
      switch (route) {
        case "ready":
          return respond("ready");
        case "call": {
          // `/call/<caller>/<target>/<object>/<method>`: the target is always this Worker's Ledger class.
          // The platform types an answer of `unknown` as nothing it can send; the call sends JSON, which it can.
          const placed: Placed = await env.CALLERS.getByName(first ?? "caller").call(
            third ?? "",
            fourth ?? "",
            await request.json(),
            request.headers.get(LINE),
          );
          const response =
            "gave" in placed.answer
              ? respond(placed.answer.gave)
              : new Response(placed.answer.threw, { status: 500 });

          if (placed.at !== null) {
            response.headers.set(AT, String(placed.at));
          }

          return response;
        }
        case "start":
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the law's start call, which the object decodes
          return respond(await runnerOf(env, first ?? "").start((await request.json()) as never));
        case "probe":
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: the law's probe, which the object decodes
          return respond(await runnerOf(env, first ?? "").probe((await request.json()) as never));
        case "state":
          return respond(await runnerOf(env, first ?? "").state(second ?? ""));
        case "timers":
          return respond(await runnerOf(env, first ?? "").timers());
        default:
          return new Response("no such route", { status: 404 });
      }
    } catch (thrown) {
      return new Response(String(thrown), { status: 500 });
    }
  },
};
