// SCRATCH for ticket 3344, never committed.
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { afterAll, expect, it } from "@effect/vitest";
import { EntryId, type Entry, RemoteLedger, Revision } from "@kalfa/ledger";
import { Reader, stub } from "@kalfa/ledger/cloudflare";
import { Effect, Layer, ManagedRuntime, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { vi } from "vitest";

import { Deployed, deployed } from "./deploy.test-support.ts";
import { httpNamespace } from "./http-calls.test-support.ts";

const world = ManagedRuntime.make(
  Layer.merge(
    deployed("scratch-registered", async ({ Alchemy, Cloudflare, port }) =>
      Alchemy.Stack(
        "scratch-registered",
        { providers: Cloudflare.providers(), state: Alchemy.localState() },
        Cloudflare.Worker("ScratchRegisteredHost", {
          main: join(import.meta.dirname, "scratch-registered-worker.test-support.ts"),
          dev: { host: "127.0.0.1", port, strictPort: true },
          compatibility: { date: "2026-10-12", flags: ["nodejs_compat"] },
          env: {
            LEDGERS: Cloudflare.DurableObject("LedgerHost"),
            HOSTED: Cloudflare.DurableObject("Hosted"),
            CALLERS: Cloudflare.DurableObject("Callers"),
          },
        }).pipe(Effect.asVoid),
      ),
    ),
    FetchHttpClient.layer,
  ),
);
afterAll(() => world.dispose(), 60_000);
const inWorld = <A, E>(program: Effect.Effect<A, E, Deployed | HttpClient.HttpClient>) =>
  Effect.flatMap(world.contextEffect, (context) => Effect.provide(program, context));
const remote = Effect.provide(
  Effect.service(RemoteLedger),
  Layer.unwrap(
    inWorld(
      Effect.gen(function* () {
        const { origin } = yield* Deployed;
        return stub(httpNamespace(origin, "s1", "ledgers"), "project").pipe(Layer.provide(Reader.layer("node-s1")));
      }),
    ).pipe(Effect.orDie),
  ),
);
const post = (path: string, body: unknown) =>
  inWorld(
    Effect.gen(function* () {
      const { origin } = yield* Deployed;
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.execute(HttpClientRequest.post(`${origin}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)));
      return { status: response.status, body: response.status === 200 ? yield* response.json : yield* response.text };
    }),
  ).pipe(Effect.orDie);
const entriesOf = (ledger: RemoteLedger["Service"], stream: string) =>
  Effect.map(Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie), (all): ReadonlyArray<Entry> => Array.from(all));
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean, seconds: number) =>
  Effect.gen(function* () {
    let last = yield* read;
    for (let tick = 0; tick < seconds * 4 && !done(last); tick += 1) {
      yield* Effect.sleep("250 millis");
      last = yield* read;
    }
    return last;
  });
const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
vi.setConfig({ testTimeout: 180_000 });

for (const mode of ["woken", "quiet"] as const)
  it.live(
    "W scratch " + mode + ": a registered parent starts a child, stops it and finishes with no later request",
    () =>
      Effect.gen(function* () {
        const ledger = yield* remote;
        const tag = randomUUID().slice(0, 8);
        const name = "parent-" + tag;
        const child = mode + "-kid-" + tag;
        const launched = yield* post("/launch/" + name, {});
        log("W", mode, "launch", launched.status, JSON.stringify(launched.body).slice(0, 300));
        expect(launched.status).toBe(200);
        const facts = (n: string) => Effect.map(entriesOf(ledger, "processes/" + n), (all) => all);
        const up = yield* until(facts(name), (all) => all.some((e) => e.type === "started"), 20);
        log("W", mode, "parent facts", up.map((e) => e.type).join(" "));
        const t0 = Date.now();
        yield* ledger.append("inbox/" + name, EntryId.make("go-" + tag), { type: "message", body: { _tag: "go", child } }).pipe(Effect.orDie);
        const t1 = Date.now();
        // nothing is sent from here on: only reads
        const done = yield* until(facts(name), (all) => all.some((e) => e.type === "released"), 40);
        const t2 = Date.now();
        const kid = yield* facts(child);
        const stopping = kid.find((e) => e.type === "stopping");
        log("W", mode, "parent facts", done.map((e) => e.type).join(" "), "after ms", t2 - t1);
        log("W", mode, "child facts", kid.map((e) => e.type + "@" + e.position).join(" "));
        log("W", mode, "stopping arrivedAt", String(stopping?.arrivedAt), "typeof", typeof stopping?.arrivedAt, "node window", t0, t2, "offset from append ms", Number(stopping?.arrivedAt) - t0);
        expect(kid.map((e) => e.type)).toEqual(["starting", "started", "stopping", "exited", "released"]);
        expect(done.map((e) => e.type)).toContain("released");
        expect(Number(stopping?.arrivedAt)).toBeGreaterThanOrEqual(t0 - 50);
        expect(Number(stopping?.arrivedAt)).toBeLessThanOrEqual(t2 + 50);
      }),
    180_000,
  );
