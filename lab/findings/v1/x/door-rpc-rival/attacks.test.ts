/**
 * The attacks of `../door-rpc/attacks.test.ts` on the rival. `hand` is `../../study/door/rival.ts`, `rpc` is the door
 * of this folder. Both are asked the same things.
 */
import { Effect, Layer, Schema, Scope, Tracer } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { RpcClient, RpcSerialization } from "effect/rpc";
import { describe, expect, it } from "vitest";

import * as Machine from "../../rival/Machine.ts";
import { door as hand } from "../../study/door/rival.ts";
import { reservations } from "../../study/reservations/rival/reservations.ts";
import { folder, open, said } from "../../test/kit.ts";
import { door as rpc } from "./door.ts";
import { probe, questions } from "./probe.ts";
import * as Questions from "./questions.ts";
import { contract, MessageId, serve } from "./serve.ts";
import { Typed } from "./typed.ts";

const claim = (hour: number, who = "ann") => ({ room: "oak", hour, who });
const refused = (reason: unknown) => ({
  failed: { tag: "Refused", data: [{ _tag: "Die", defect: reason }] },
});
const bare = { failed: { tag: "Refused" } };
const silent = "no answer";
/** What a promise gives, or that it gives nothing for half a second. */
const soon = <A>(work: Promise<A>): Promise<A | typeof silent> =>
  Promise.race([
    work,
    new Promise<typeof silent>((resolve) => setTimeout(() => resolve(silent), 500)),
  ]);
const rooms = async () => ({
  hand: await hand(reservations)(folder()),
  rpc: await rpc(reservations, Questions.reservations)(folder()),
});
const probes = async () => ({
  hand: await hand(probe)(folder()),
  rpc: await rpc(probe, questions)(folder()),
});

describe("what a caller is told", () => {
  it("control: a plain call, a declared failure and a question are the same on both doors", async () => {
    for (const app of Object.values(await rooms())) {
      expect(await app.send("1", "claim", claim(9))).toEqual({ ok: claim(9) });
      expect(await app.send("2", "claim", claim(9, "bob"))).toEqual({
        failed: { tag: "Taken", data: { by: "ann" } },
      });
      expect(await app.read("holder", { room: "oak", hour: 9 })).toEqual({ ok: "ann" });
    }
  });
  it("a name that is not declared, and a payload that does not fit: the reason comes with it", async () => {
    const app = await rooms();
    for (const name of ["nope", "toString", "__proto__"]) {
      expect(await app.hand.send("1", name, {})).toEqual(bare);
      expect(await app.rpc.send("1", name, {})).toEqual(refused(`Unknown request tag: ${name}`));
      expect(await app.rpc.read(name)).toEqual(refused(`Unknown request tag: read:${name}`));
    }
    expect(await app.rpc.send("2", "claim", { room: 1, hour: 9 })).toEqual(
      refused('Expected string\n  at ["room"]'),
    );
    expect(await app.rpc.events()).toEqual([]);
    expect(await app.rpc.send("2", "claim", claim(9))).toEqual({ ok: claim(9) });
  });
  it("a question whose argument does not fit: the hand-made door ANSWERS it, and the answer is false", async () => {
    const app = await rooms();
    for (const one of Object.values(app)) await one.send("1", "claim", claim(9));
    // Ann holds the oak room at 9. The hour as text finds nobody, and so does no hour at all.
    expect(await app.hand.read("holder", { room: "oak", hour: "9" })).toEqual({ ok: null });
    expect(await app.hand.read("holder", { room: "oak" })).toEqual({ ok: null });
    expect(await app.hand.read("mine")).toEqual({ ok: [] });
    expect(await app.rpc.read("holder", { room: "oak", hour: "9" })).toEqual(
      refused('Expected "Infinity" | "-Infinity" | "NaN"\n  at ["hour"]'),
    );
    expect(await app.rpc.read("holder", { room: "oak" })).toEqual(
      refused('Missing key\n  at ["hour"]'),
    );
    expect(await app.rpc.read("mine")).toEqual(refused("Expected object"));
  });
  it("an answer to a question that does not fit: the hand-made door gives it out, upstream refuses or cuts it", async () => {
    const app = await probes();
    expect(await app.hand.read("wrong")).toEqual({ ok: "a text" });
    expect(await app.rpc.read("wrong")).toEqual(
      refused('Failed to encode response for RPC "read:wrong": Expected number\n  at ["value"]'),
    );
    expect(await app.hand.read("more")).toEqual({ ok: { a: 1, secret: "s" } });
    expect(await app.rpc.read("more")).toEqual({ ok: { a: 1 } });
  });
  it("a failure whose fields are called `message`, `name`, `stack` and `cause` comes whole, after a reopen too", async () => {
    const app = await probes();
    expect(await app.hand.send("1", "odd", {})).toEqual({
      failed: { tag: "Odd", data: { plain: "p" } },
    });
    const whole = {
      failed: { tag: "Odd", data: { message: "m", name: "n", stack: "s", cause: "c", plain: "p" } },
    };
    expect(await app.rpc.send("1", "odd", {})).toEqual(whole);
    await app.rpc.reopen();
    expect(await app.rpc.send("1", "odd", {})).toEqual(whole);
  });
  it("a date as an input, in a question and in an answer: the hand-made door has none of the three as JSON", async () => {
    const app = await probes();
    const at = "2026-01-02T00:00:00.000Z";
    expect(await app.hand.send("1", "until", { at })).toMatchObject({ failed: {} });
    expect(await app.hand.read("year", { at })).toEqual(bare);
    expect(await app.hand.read("last")).toEqual({ ok: new Date(0) });
    expect(await app.rpc.send("1", "until", { at })).toEqual({ ok: at });
    expect(await app.rpc.read("year", { at })).toEqual({ ok: 2026 });
    await app.rpc.reopen();
    expect(await app.rpc.read("last")).toEqual({ ok: at });
  });
  it("what the process itself says is a declared failure too", async () => {
    for (const app of Object.values(await probes())) {
      expect(await app.send("1", "say", { text: "x".repeat(3e6) })).toEqual({
        failed: { tag: "StepRefused", data: { reason: "too big" } },
      });
      expect(await app.send("2", "die", {})).toEqual({
        failed: {
          tag: "Unanswerable",
          data: { input: "die", problem: "threw: a bug in a handler" },
        },
      });
    }
  });
  it("the text of a bug in a question goes to the caller, as on candidate 2", async () => {
    const app = await probes();
    expect(await app.hand.read("dies")).toEqual(bare);
    expect(await app.rpc.read("dies")).toEqual(
      refused({ name: "Error", message: "a bug in a question" }),
    );
  });
  it("the words of JSON: with nothing to say, an input takes only `{}` and a question only `null`", async () => {
    const app = await probes();
    expect(await app.rpc.send("1", "nothing", {})).toEqual({ ok: null });
    expect(await app.rpc.send("2", "nothing", undefined)).toEqual(
      refused("Expected object | array"),
    );
    expect(await app.rpc.read("said")).toEqual({ ok: [] });
    expect(await app.rpc.read("said", {})).toEqual(refused("Expected null"));
    expect(await app.hand.send("1", "nothing", undefined)).toEqual({ ok: undefined });
    expect(await app.hand.read("said", {})).toEqual({ ok: [] });
    expect(await app.rpc.send("3", "measure", { size: "Infinity" })).toEqual({ ok: "Infinity" });
  });
});

describe("the message id", () => {
  it("the same id with another payload or another input is refused with a reason, before and after a reopen", async () => {
    const app = await rooms();
    const again = {
      name: "Error",
      message: "the message in:1 to p was sent before with another content",
    };
    for (const one of Object.values(app)) await one.send("1", "claim", claim(9));
    for (let round = 0; round < 2; round++) {
      expect(await app.hand.send("1", "claim", claim(10))).toEqual(bare);
      expect(await app.rpc.send("1", "claim", claim(10))).toEqual(refused(again));
      expect(await app.rpc.send("1", "cancel", claim(9))).toEqual(refused(again));
      for (const one of Object.values(app)) await one.reopen();
    }
    expect(await app.rpc.events()).toHaveLength(1);
  });
  it("a reopen between a send and its resend gives the first answer, a failure too, though the state has moved on", async () => {
    for (const app of Object.values(await rooms())) {
      await app.send("1", "claim", claim(9));
      const lost = await app.send("2", "claim", claim(9, "bob"));
      await app.send("3", "cancel", claim(9));
      await app.reopen();
      expect(await app.send("1", "claim", claim(9))).toEqual({ ok: claim(9) });
      expect(await app.send("2", "claim", claim(9, "bob"))).toEqual(lost);
      expect(await app.read("holder", { room: "oak", hour: 9 })).toEqual({ ok: null });
      expect(await app.events()).toHaveLength(2);
    }
  });
  it("a kill with a call in flight, and a call after the end: the rpc door answers, and the resend is safe", async () => {
    const app = await rooms();
    const flying = {
      hand: app.hand.send("1", "claim", claim(9)),
      rpc: app.rpc.send("1", "claim", claim(9)),
    };
    await app.hand.reopen();
    await app.rpc.reopen();
    expect(await soon(flying.hand)).toBe(silent);
    const closed = { failed: { tag: "Refused", data: expect.anything() } };
    expect(await soon(flying.rpc)).toEqual(closed);
    expect(await app.rpc.send("1", "claim", claim(9))).toEqual({ ok: claim(9) });
    expect(await app.rpc.events()).toHaveLength(1);
    await app.rpc.close();
    expect(await soon(app.rpc.send("2", "claim", claim(10)))).toEqual(closed);
    expect(await soon(app.rpc.read("mine", { who: "ann" }))).toEqual(closed);
  });
});

/** One served copy of the reservations, with the wire in the open. */
const served = async () => {
  const dir = folder();
  const copy = await open(dir, reservations, reservations.layer);
  const group = contract(reservations, Questions.reservations);
  const spans: Array<string> = [];
  const tracer = Tracer.make({
    span: (options) => {
      spans.push(options.name);
      return new Tracer.NativeSpan(options);
    },
  });
  const handler = await copy.run(
    Scope.provide(Effect.withTracer(serve(reservations, group, copy.p), tracer), copy.scope),
  );
  const post = async (body: unknown, more: RequestInit = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const response = await handler(
      new Request("http://door/", { method: "POST", body: text, ...more }),
    );
    return { status: response.status, text: await response.text() };
  };
  /** Runs work with upstream's own client for a group, over this door. */
  const client = <A, E>(work: Effect.Effect<A, E, RpcClient.Protocol | Scope.Scope>) =>
    Effect.runPromise(
      work.pipe(
        Effect.scoped,
        Effect.provide(
          RpcClient.layerProtocolHttp({ url: "http://door/" }).pipe(
            Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, (url, init) =>
          handler(new Request(url, init)),
        ),
      ),
    );
  return { client, copy, dir, group, post, spans };
};
const request = (id: number, tag: string, payload: unknown, message?: string) => ({
  _tag: "Request",
  id,
  tag,
  payload,
  headers: message === undefined ? [] : [[MessageId, message]],
});

describe("the wire", () => {
  it("control: JSON text in, JSON text out, and one span for the call over the kernel's own spans", async () => {
    const { post, spans } = await served();
    expect((await post(request(0, "claim", claim(9), "a"))).text).toBe(
      '[{"_tag":"Exit","requestId":0,"exit":{"_tag":"Success","value":{"room":"oak","hour":9,"who":"ann"}}}]',
    );
    expect(spans.slice(0, 4)).toEqual(["POST", "claim", "reservations.claim", "ledger.append"]);
  });
  it("a body that is no request is answered, and the door goes on", async () => {
    const { post } = await served();
    for (const body of ["{", "5", "null", "{}"])
      expect((await post(body)).text).toContain('[{"_tag":"Defect"');
    expect((await post(request(0, "read:mine", { who: "ann" }))).text).toContain('"Success"');
  });
  it("an id in the HTTP headers and another in the body are joined to one bad id, and refused", async () => {
    const { dir, post } = await served();
    const http = await post(request(0, "claim", claim(9)), { headers: { [MessageId]: "http" } });
    expect(http.text).toContain('"Success"');
    const two = await post(request(0, "claim", claim(10), "body"), {
      headers: { [MessageId]: "other" },
    });
    expect(two.text).toContain('"Die"');
    expect(said(dir)).toHaveLength(1);
  });
  it("a caller that goes away: the same id again gives the answer, and the step ran once", async () => {
    const { dir, post } = await served();
    const stop = new AbortController();
    const gone = post(request(0, "claim", claim(9), "a"), { signal: stop.signal });
    stop.abort();
    expect([200, 499]).toContain((await gone).status);
    expect((await post(request(0, "claim", claim(9), "a"))).text).toContain('"Success"');
    expect(said(dir)).toHaveLength(1);
  });
  it("counterexample: calls in one body are not in order, a question may answer before the input ahead of it", async () => {
    const { post } = await served();
    const { text } = await post([
      request(0, "claim", claim(9), "a"),
      request(1, "read:mine", { who: "ann" }),
    ]);
    expect(text).toContain('{"_tag":"Exit","requestId":1,"exit":{"_tag":"Success","value":[]}}');
  });
  it("counterexample: two calls with one request id in one body lose the whole answer, and a step ran", async () => {
    const { dir, post } = await served();
    const { status, text } = await post([
      request(0, "claim", claim(9), "a"),
      request(0, "claim", claim(10), "b"),
    ]);
    expect([status, text]).toEqual([503, ""]);
    expect((await post(request(0, "claim", claim(11)))).text).toContain('"Success"');
    expect(said(dir)).toHaveLength(2);
  });
});

describe("upstream's own client", () => {
  it("over the group made from the machine it works, and the compiler knows nothing", async () => {
    const { client, group } = await served();
    const answers = await client(
      Effect.gen(function* () {
        const calls = yield* RpcClient.make(group);
        const good = yield* calls["claim"]!(claim(9), { headers: { [MessageId]: "a" } });
        // Neither line is an error to the compiler: a name that is not there, and a payload that does not fit.
        const name = Object.keys(calls).includes("clam") || calls["clam"] === undefined;
        const bad = yield* Effect.exit(calls["claim"]!({ rom: "oak" }));
        return [good, name, bad._tag];
        // The schemas are of any type, so what the client needs is `unknown`, and even a right call wants this cast.
      }) as Effect.Effect<unknown, unknown, RpcClient.Protocol | Scope.Scope>,
    );
    expect(answers).toEqual([claim(9), true, "Failure"]);
  });
  it("over a group written by hand it is typed, on the same door", async () => {
    const { client } = await served();
    const answers = await client(
      Effect.gen(function* () {
        const calls = yield* RpcClient.make(Typed);
        const headers = { [MessageId]: "typed" };
        const first = yield* calls.claim(claim(9), { headers });
        const again = yield* calls.claim(claim(9), { headers });
        const by: string = yield* calls.claim(claim(9, "bob")).pipe(
          Effect.as("nobody"),
          Effect.catchTag("Taken", (taken) => Effect.succeed(taken.by)),
        );
        const holder: string | null = yield* calls["read:holder"]({ room: "oak", hour: 9 });
        return [first, again, by, holder];
      }),
    );
    expect(answers).toEqual([claim(9), claim(9), "ann", "ann"]);
  });
});

describe("the contract as one group", () => {
  const M = Machine.model({ n: Schema.Int });
  const run = () => ({ answer: "input" });
  const clash = Machine.make("clash", {
    model: M.fields,
    init: () => ({ n: 1 }),
    inputs: { "read:a": M.input({ payload: {}, success: Schema.String, run }) },
    outputs: { a: M.output(Schema.Int, ({ n }) => n) },
  });
  it("a question with no argument given, a library's too, is found when the door is made", () => {
    const { nextUndo: _, ...rest } = questions;
    expect(() => contract(probe, rest)).toThrow('"probe" answers dies, last, more, nextRedo');
    expect(() => contract(reservations, {})).toThrow('"reservations" answers free, holder, mine');
    // The first maintainer's change is the same shape: a new question, and the map beside it not touched.
    expect(() => contract(reservations, Questions.changedReservations)).toThrow("waiting");
  });
  it("counterexample: an argument given with the wrong type is not found, and the door then lies", async () => {
    const slip = {
      ...Questions.reservations,
      holder: Schema.Struct({ room: Schema.String, hour: Schema.String }),
    };
    const app = await rpc(reservations, slip)(folder());
    await app.send("1", "claim", claim(9));
    expect(await app.read("holder", { room: "oak", hour: "9" })).toEqual({ ok: null });
  });
  it.fails("wanted: an input that is itself called `read:a` is not dropped in silence", () => {
    expect(contract(clash, { a: Schema.Void }).requests.size).toBe(2);
  });
});
