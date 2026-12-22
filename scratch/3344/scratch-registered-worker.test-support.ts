// SCRATCH for ticket 3344, never committed: the smallest registered runner on workerd.
import type * as cf from "@cloudflare/workers-types";
import { defaults as ledgerDefaults, RemoteLedger } from "@kalfa/ledger";
import { type Calls, LedgerObject, Reader, serve, stub, Waker } from "@kalfa/ledger/cloudflare";
import { DurableObject } from "cloudflare:workers";
import { Context, Effect, Layer, Schema, Scope } from "effect";

import { Process, Program } from "../index.ts";
import { InboxLedger } from "../ledger.ts";
import { RegisteredRunnerObject, startHosted } from "./index.ts";

const VERSION = "1".padStart(64, "0");
const LEDGER = "project";
const PLACE = Process.Place.make("scratch-place");

const kid = Program.make("kid").pipe(Program.inputs(Schema.String, function* () {}));
const Go = Schema.TaggedStruct("go", { child: Schema.String });
const parent = Program.make("parent").pipe(
  Program.inputs(Go, function* (message) {
    const name = Process.Name.make(message.child);
    const answer = yield* Process.startChild({ name, program: kid });
    if (answer._tag !== "started" || !answer.id) return;
    yield* Process.terminateChild({ name, id: answer.id }).pipe(Effect.orDie);
    yield* Process.finish;
  }),
);

interface Env {
  readonly LEDGERS: cf.DurableObjectNamespace<LedgerHost>;
  readonly HOSTED: cf.DurableObjectNamespace;
  readonly CALLERS: cf.DurableObjectNamespace<Callers>;
}

// A wake about a `processes/` stream whose name holds `quiet` is dropped, so only the object's own alarm can resume its reader.
const wakerOf = (env: Env): Layer.Layer<Waker.Waker> =>
  Waker.layer((reader, call) =>
    Effect.tryPromise(async () => {
      const stream = String((call as { stream?: unknown }).stream ?? "");
      if (reader.startsWith("node-") || (stream.startsWith("processes/") && stream.includes("quiet"))) return;
      await (env.HOSTED.getByName(reader) as never as { woken: (c: unknown) => Promise<void> }).woken(call);
    }),
  );

export class LedgerHost extends LedgerObject(ledgerDefaults, {
  admissions: { list: [InboxLedger.LiveNameAdmission], layer: InboxLedger.admission },
  waker: wakerOf,
}) {}

export class Hosted extends RegisteredRunnerObject({
  programs: [
    { program: parent, version: VERSION },
    { program: kid, version: VERSION },
  ],
  place: PLACE,
  runners: (env: Env) => env.HOSTED as never,
  ledger: (env: Env) => ({ namespace: env.LEDGERS, name: LEDGER }) as never,
  settings: { recheck: "20 seconds", retry: "1 second" },
}) {}

interface Placed {
  readonly at: number | null;
  readonly answer: { readonly gave: unknown } | { readonly threw: string };
}

export class Callers extends DurableObject<Env> {
  readonly #given = new Map<string, number>();
  readonly #reader: Reader.Reader["Service"];
  constructor(ctx: cf.DurableObjectState, env: Env) {
    super(ctx as never, env);
    this.#reader = Effect.runSync(
      Effect.map(
        Layer.buildWithScope(Reader.layer(`node-${ctx.id.name ?? "caller"}`), Scope.makeUnsafe()),
        (built) => Context.get(built, Reader.Reader),
      ),
    );
  }
  async call(object: string, method: string, body: unknown, line: string | null): Promise<Placed> {
    const remote = stub(this.env.LEDGERS as never, object).pipe(
      Layer.provide(Layer.succeed(Reader.Reader, this.#reader)),
    );
    const calls: Calls = Effect.runSync(serve.pipe(Effect.provide(remote)));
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
    if (line === null) return { at: null, answer };
    const at = (this.#given.get(line) ?? 0) + 1;
    this.#given.set(line, at);
    return { at, answer };
  }
}

const respond = (answer: unknown): Response =>
  answer instanceof ReadableStream
    ? new Response(answer, { headers: { "content-type": "application/x-ndjson" } })
    : Response.json(answer ?? null);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const [, route, first, , third, fourth] = new URL(request.url).pathname.split("/").map(decodeURIComponent);
    try {
      switch (route) {
        case "ready":
          return respond("ready");
        case "call": {
          const placed: Placed = await env.CALLERS.getByName(first ?? "caller").call(
            third ?? "",
            fourth ?? "",
            await request.json(),
            request.headers.get("x-line"),
          );
          const response =
            "gave" in placed.answer ? respond(placed.answer.gave) : new Response(placed.answer.threw, { status: 500 });
          if (placed.at !== null) response.headers.set("x-answered-at", String(placed.at));
          return response;
        }
        case "launch": {
          const remote = stub(env.LEDGERS as never, LEDGER).pipe(Layer.provide(Reader.layer("node-launch")));
          const answer = await Effect.runPromise(
            startHosted({ place: PLACE, runners: env.HOSTED as never }, {
              program: parent,
              version: VERSION,
              name: Process.Name.make(first ?? ""),
              room: "room1",
              request: "run-" + first,
            } as never).pipe(Effect.provide(remote)) as never,
          );
          return respond(answer);
        }
        case "alarm":
          return respond(await (env.HOSTED.getByName(first ?? "") as never as { peek: () => Promise<unknown> }).peek?.());
        default:
          return new Response("no such route", { status: 404 });
      }
    } catch (thrown) {
      return new Response(String(thrown instanceof Error ? thrown.stack : thrown), { status: 500 });
    }
  },
};
