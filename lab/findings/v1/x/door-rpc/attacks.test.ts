/**
 * The controls and the attacks. Where both doors can be asked, both are, side by side: `hand` is
 * `../../study/door/c2.ts`, `rpc` is the door of this folder.
 */
import { Effect, Layer, Schema, Scope, Stream, Tracer } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpEffect from "effect/http/HttpEffect";
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { door as hand } from "../../study/door/c2.ts";
import { Reservations, ReservationsLive } from "../../study/reservations/c2/program.ts";
import { folder, open, said } from "../../test/kit.ts";
import { door as rpc } from "./door.ts";
import { Probe, ProbeLive } from "./probe.ts";
import { contract, MessageId, serve } from "./serve.ts";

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
const both = async (program: "rooms" | "probe") => {
  const [declared, live] =
    program === "rooms"
      ? ([Reservations, ReservationsLive] as const)
      : ([Probe, ProbeLive] as const);
  return {
    hand: await hand(declared, live)(folder()),
    rpc: await rpc(declared, live)(folder()),
  };
};

describe("what a caller is told", () => {
  it("control: a plain call, a declared failure and a question are the same on both doors", async () => {
    for (const app of Object.values(await both("rooms"))) {
      expect(await app.send("1", "claim", claim(9))).toEqual({ ok: claim(9) });
      expect(await app.send("2", "claim", claim(9, "bob"))).toEqual({
        failed: { tag: "Taken", data: { by: "ann" } },
      });
      expect(await app.read("holder", { room: "oak", hour: 9 })).toEqual({ ok: "ann" });
    }
  });
  it("a name that is not declared, and a payload that does not fit: the reason comes with it", async () => {
    const app = await both("rooms");
    for (const name of ["nope", "toString", "__proto__"]) {
      expect(await app.hand.send("1", name, {})).toEqual(bare);
      expect(await app.rpc.send("1", name, {})).toEqual(refused(`Unknown request tag: ${name}`));
    }
    expect(await app.rpc.read("claim", {})).toEqual(refused("Unknown request tag: read:claim"));
    expect(await app.hand.send("2", "claim", { room: 1, hour: 9 })).toEqual(bare);
    expect(await app.rpc.send("2", "claim", { room: 1, hour: 9 })).toEqual(
      refused('Expected string\n  at ["room"]'),
    );
    expect(await app.rpc.read("holder", { room: "oak" })).toEqual(
      refused('Missing key\n  at ["hour"]'),
    );
    // Nothing of it is on record, and the process goes on. The message id is still free.
    expect(await app.rpc.events()).toEqual([]);
    expect(await app.rpc.send("2", "claim", claim(9))).toEqual({ ok: claim(9) });
  });
  it("a failure whose fields are called `message`, `name`, `stack` and `cause` comes whole, and the hand-made door loses them", async () => {
    const app = await both("probe");
    expect(await app.hand.send("1", "odd", undefined)).toEqual({
      failed: { tag: "Odd", data: { plain: "p" } },
    });
    const whole = {
      failed: { tag: "Odd", data: { message: "m", name: "n", stack: "s", cause: "c", plain: "p" } },
    };
    expect(await app.rpc.send("1", "odd", undefined)).toEqual(whole);
    await app.rpc.reopen();
    expect(await app.rpc.send("1", "odd", undefined)).toEqual(whole);
  });
  it("a date comes off the wire as text: the hand-made door refuses it as an input and takes it as a question", async () => {
    const app = await both("probe");
    const at = "2026-01-02T00:00:00.000Z";
    expect(await app.hand.send("1", "until", { at })).toEqual(bare);
    expect(await app.hand.read("year", { at })).toEqual({ ok: 2026 });
    expect(await app.rpc.send("1", "until", { at })).toEqual({ ok: at });
    expect(await app.rpc.read("year", { at })).toEqual({ ok: 2026 });
  });
  it("what the process itself says is a declared failure too, and so is a middleware's", async () => {
    for (const app of Object.values(await both("probe"))) {
      expect(await app.send("1", "say", { text: "x".repeat(3e6) })).toEqual({
        failed: { tag: "StepRefused", data: { reason: "too big" } },
      });
      expect(await app.send("2", "die", undefined)).toEqual({
        failed: {
          tag: "Unanswerable",
          data: { input: "die", problem: "died: a bug in a handler", kept: false },
        },
      });
      expect(await app.send("3", "locked", undefined)).toEqual({
        failed: { tag: "Denied", data: { why: "shut" } },
      });
    }
  });
  it("what the rpc door does worse: it tells a stranger the text of a bug", async () => {
    const app = await both("probe");
    expect(await app.hand.read("dies")).toEqual(bare);
    expect(await app.rpc.read("dies")).toEqual(
      refused({ name: "Error", message: "a bug in a question" }),
    );
  });
  it("the words of JSON: no answer is `null`, a question with no payload takes only `null`, and infinity is a word", async () => {
    const app = await both("probe");
    expect(await app.hand.send("1", "nothing", undefined)).toEqual({ ok: undefined });
    expect(await app.rpc.send("1", "nothing", undefined)).toEqual({ ok: null });
    expect(await app.hand.read("said", {})).toEqual({ ok: [] });
    expect(await app.rpc.read("said")).toEqual({ ok: [] });
    expect(await app.rpc.read("said", {})).toEqual(refused("Expected null"));
    expect(await app.hand.send("2", "measure", { size: Infinity })).toEqual({ ok: Infinity });
    expect(await app.rpc.send("2", "measure", { size: Infinity })).toMatchObject(bare);
    expect(await app.rpc.send("2", "measure", { size: "Infinity" })).toEqual({ ok: "Infinity" });
  });
});

describe("the message id", () => {
  it("the same id with another payload or another input is refused with a reason, before and after a reopen", async () => {
    const app = await both("rooms");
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
    for (const app of Object.values(await both("rooms"))) {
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
    const app = await both("rooms");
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
  });
});

/** One served copy of the reservations, with the wire in the open. */
const served = async () => {
  const dir = folder();
  const copy = await open(dir, Reservations, ReservationsLive);
  const group = contract(Reservations.declaration);
  const spans: Array<Tracer.NativeSpan> = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const handler = await copy.run(
    Scope.provide(Effect.withTracer(serve(group, copy.p), tracer), copy.scope),
  );
  const post = async (body: unknown, more: RequestInit = {}) => {
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const response = await handler(
      new Request("http://door/", { method: "POST", body: text, ...more }),
    );
    return { status: response.status, text: await response.text() };
  };
  return { copy, dir, group, handler, post, spans };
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
    expect(spans.map(({ name }) => name).slice(0, 4)).toEqual([
      "POST",
      "claim",
      "reservations.claim",
      "ledger.append",
    ]);
  });
  it("upstream's own typed client speaks to the same door, over the same wire, with no cast in the call", async () => {
    const { group, handler } = await served();
    const work = Effect.gen(function* () {
      const client = yield* RpcClient.make(group);
      const headers = { [MessageId]: "typed" };
      const first = yield* client.claim(claim(9), { headers });
      const again = yield* client.claim(claim(9), { headers });
      const by: string = yield* client.claim(claim(9, "bob")).pipe(
        Effect.as("nobody"),
        Effect.catchTag("Taken", (taken) => Effect.succeed(taken.by)),
      );
      const holder: string | null = yield* client["read:holder"]({ room: "oak", hour: 9 });
      return [first, again, by, holder];
    }).pipe(
      Effect.scoped,
      Effect.provide(
        RpcClient.layerProtocolHttp({ url: "http://door/" }).pipe(
          Layer.provide([FetchHttpClient.layer, RpcSerialization.layerJson]),
        ),
      ),
      Effect.provideService(FetchHttpClient.Fetch, (url, init) => handler(new Request(url, init))),
    );
    expect(await Effect.runPromise(work)).toEqual([claim(9), claim(9), "ann", "ann"]);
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
    // It is the first call of all, so it shows as well that the loop of the server lives on (the `yieldNow`).
    const { copy, post } = await served();
    const { status, text } = await post([
      request(0, "claim", claim(9), "a"),
      request(0, "claim", claim(10), "b"),
    ]);
    expect([status, text]).toEqual([503, ""]);
    expect((await post(request(0, "claim", claim(11)))).text).toContain('"Success"');
    expect(await copy.run(copy.p.view("read:mine", { who: "ann" }))).toEqual([
      { room: "oak", hour: 9 },
      { room: "oak", hour: 11 },
    ]);
  });
});

describe("the contract as one group", () => {
  it("an input and a question of the same name are both served", () => {
    const same = RpcGroup.make(Rpc.make("a", { success: Schema.Int }));
    expect([...contract({ inputs: same, reads: same }).requests.keys()]).toEqual(["a", "read:a"]);
  });
  it.fails("wanted: an input that is itself called `read:a` is not dropped in silence", () => {
    const inputs = RpcGroup.make(Rpc.make("read:a", { success: Schema.String }));
    const reads = RpcGroup.make(Rpc.make("a", { success: Schema.Int }));
    expect(contract({ inputs, reads }).requests.size).toBe(2);
  });
});

describe("the announcements, which the door still reads from the record", () => {
  it("upstream can carry them as a stream, old and new, but the kernel has no `so far`: the stream has no end", async () => {
    const { copy } = await served();
    await copy.ask("claim", claim(9));
    const { claimed, freed } = Reservations.declaration.events;
    const feed = RpcGroup.make(
      Rpc.make("events", {
        success: Schema.Union([
          Schema.Struct({ _tag: Schema.tag("claimed"), ...claimed.fields }),
          Schema.Struct({ _tag: Schema.tag("freed"), ...freed.fields }),
        ]),
        stream: true,
      }),
    );
    const handler = await copy.run(
      Scope.provide(
        RpcServer.toHttpEffect(feed).pipe(
          Effect.provide(feed.toLayer({ events: () => copy.p.events as Stream.Stream<any> })),
          Effect.provideService(RpcSerialization.RpcSerialization, RpcSerialization.ndjson),
          Effect.map(HttpEffect.toWebHandler),
        ),
        copy.scope,
      ),
    );
    const seen = Effect.gen(function* () {
      const client = yield* RpcClient.make(feed);
      return yield* client.events(undefined).pipe(Stream.take(2), Stream.runCollect);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        RpcClient.layerProtocolHttp({ url: "http://door/" }).pipe(
          Layer.provide([FetchHttpClient.layer, RpcSerialization.layerNdjson]),
        ),
      ),
      Effect.provideService(FetchHttpClient.Fetch, (url, init) => handler(new Request(url, init))),
    );
    const waiting = Effect.runPromise(seen);
    expect(await soon(waiting)).toBe(silent);
    await copy.ask("cancel", claim(9));
    expect((await waiting).map((event) => event._tag)).toEqual(["claimed", "freed"]);
  });
});
