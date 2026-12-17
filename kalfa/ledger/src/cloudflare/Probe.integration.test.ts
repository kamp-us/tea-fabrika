// R1 to R4, slice 2 of ticket 2088: probes of real workerd, through Alchemy's local dev, with the probe Worker of
// `probe-worker.test-support.ts`. They run before any law of the Ledger object and measure what its design leans on. Each prints what it saw
// as `R FACT` lines, which go into the pull request.
//
//   R1  a wait parked by one caller is answered when a second caller appends, within one turn (20 seconds), and a caller that drops its
//       wait call leaves the object answering. This one is a law as well as a probe: if it is red, the wait's design changes (the plan's
//       D1), and the work stops for the lead and the owner.
//   R2  what the platform answers to `PRAGMA encoding`, a `STRICT` table, `BEGIN` sent through `exec`, and the object's name.
//   R3  whether an entry of exactly 2,000,000 counted bytes, in a stream and an id of one character, is kept and reads back (D4).
//   R4  how long an append waits while another object spins about 10 seconds, and whether workerd stops a spin of about a minute (D2).
//
// It is an integration test: it starts workerd and binds a port on 127.0.0.1, so it never runs on the laptop. R2 to R4 are not plantable:
// they measure the platform.
import { join } from "node:path";

import { expect, layer } from "@effect/vitest";
import { Clock, Console, Duration, Effect, Fiber, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import { countBytes } from "../Ledger.test-support.ts";
import { Deployed, deployed } from "./deploy.test-support.ts";

/** The platform's row limit, as the plan names it. */
const ROW_LIMIT = 2_000_000;

/** The longest one wait turn may take: the plan's TURN. */
const TURN = Duration.seconds(20);

const Answer = Schema.Json;

/** A POST of `body` to the probe Worker's `path`, and the JSON it answered. */
const post = (path: string, body: typeof Schema.Json.Type) =>
  Effect.gen(function* () {
    const { origin } = yield* Deployed;
    const client = yield* HttpClient.HttpClient;
    const response = yield* client.execute(
      HttpClientRequest.post(`${origin}${path}`).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
    );
    const text = yield* response.text;

    if (response.status !== 200) {
      return yield* Effect.die(
        new Error(`${path} answered ${response.status}: ${text.slice(0, 400)}`),
      );
    }

    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Answer))(text);
  }).pipe(Effect.orDie);

/** One fact, printed as the pull request quotes it. */
const fact = (id: string, text: string) => Console.log(`R FACT ${id}: ${text}`);

/** How long `effect` took, in milliseconds, with its answer. */
const timed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const start = yield* Clock.currentTimeMillis;
    const answer = yield* effect;

    return { answer, ms: (yield* Clock.currentTimeMillis) - start };
  });

const show = (value: unknown): string => JSON.stringify(value);

layer(
  Layer.merge(
    deployed("ledger-probe", async ({ Alchemy, Cloudflare, port }) =>
      Alchemy.Stack(
        "ledger-probe",
        { providers: Cloudflare.providers(), state: Alchemy.localState() },
        // A plain module Worker: Alchemy bundles `main` as it is, keeping its classes, and binds each as a SQLite Durable Object (ticket 3221).
        Cloudflare.Worker("LedgerProbeHost", {
          main: join(import.meta.dirname, "probe-worker.test-support.ts"),
          dev: { host: "127.0.0.1", port, strictPort: true },
          compatibility: { date: "2026-10-12" },
          env: {
            LEDGERS: Cloudflare.DurableObject("ProbeLedgers"),
            CALLERS: Cloudflare.DurableObject("ProbeCallers"),
            SPINNERS: Cloudflare.DurableObject("ProbeSpinner"),
          },
        }).pipe(Effect.asVoid),
      ),
    ),
    FetchHttpClient.layer,
  ),
  {
    excludeTestServices: true,
    timeout: "120 seconds",
  },
)("the Ledger object's platform, on real workerd", (it) => {
  it.effect(
    "R1 a wait parked by one caller is answered when a second caller appends, within one turn, and a dropped wait leaves the object answering",
    () =>
      Effect.gen(function* () {
        const ledger = "r1";
        const first = yield* post(`/append?ledger=${ledger}&via=c1`, {
          stream: "s",
          id: "a",
          type: "T",
          body: "{}",
        });

        expect(first, "the first append").toEqual({ ok: { revision: 1, position: 1 } });

        const waiting = yield* Effect.forkChild(
          timed(post(`/wait?ledger=${ledger}&via=c2`, { stream: "s", after: 1 })),
        );

        yield* Effect.sleep("1 second");
        expect(waiting.pollUnsafe(), "the wait is still parked after a second").toBeUndefined();

        const appended = yield* timed(
          post(`/append?ledger=${ledger}&via=c3`, { stream: "s", id: "b", type: "T", body: "{}" }),
        );
        const woke = yield* Fiber.join(waiting).pipe(Effect.timeout(TURN));

        yield* fact(
          "R1",
          `second caller's append answered ${show(appended.answer)} in ${appended.ms} ms`,
        );
        yield* fact(
          "R1",
          `parked wait answered ${show(woke.answer)} after ${woke.ms} ms in all (it was parked 1 s before the append)`,
        );
        expect(woke.answer, "the parked wait is woken by the other call's append").toEqual({
          ok: 2,
        });

        // A caller that drops its wait call: the HTTP request is cut, and the object still answers the next calls.
        const dropped = yield* Effect.forkChild(
          post(`/wait?ledger=${ledger}&via=c4`, { stream: "s", after: 2 }),
        );

        yield* Effect.sleep("500 millis");
        yield* Fiber.interrupt(dropped);

        const after = yield* timed(
          post(`/append?ledger=${ledger}&via=c5`, { stream: "s", id: "c", type: "T", body: "{}" }),
        );
        const read = yield* timed(post(`/read?ledger=${ledger}&via=c6`, { stream: "s", after: 0 }));

        yield* fact(
          "R1",
          `after a dropped wait: append ${show(after.answer)} in ${after.ms} ms, read ${show(read.answer)} in ${read.ms} ms`,
        );
        expect(after.answer, "an append after the dropped wait").toEqual({
          ok: { revision: 3, position: 3 },
        });
        expect(read.answer, "a read after the dropped wait").toEqual({
          ok: [
            { revision: 1, bytes: 2 },
            { revision: 2, bytes: 2 },
            { revision: 3, bytes: 2 },
          ],
        });
      }),
  );

  it.effect(
    "R2 the platform's SQLite: PRAGMA encoding, STRICT, BEGIN through exec, the byte length of 'a', and the object's name",
    () =>
      Effect.gen(function* () {
        const facts = yield* post("/facts?ledger=r2-named", {});

        yield* fact("R2", show(facts));
      }),
  );

  it.effect(
    "R3 an entry of exactly ROW_LIMIT counted bytes, in a stream and id of one character, at the default limit",
    () =>
      Effect.gen(function* () {
        const body = "x".repeat(ROW_LIMIT - 7);
        const counted = countBytes("r", "i", "T", body, undefined);

        expect(counted, "the entry counts the row limit exactly").toBe(ROW_LIMIT);

        const appended = yield* timed(
          post("/append?ledger=r3&via=c1", {
            stream: "r",
            id: "i",
            type: "T",
            body: JSON.stringify(body),
          }),
        );
        const read = yield* post("/read?ledger=r3&via=c1", { stream: "r", after: 0 });

        yield* fact(
          "R3",
          `an entry of ${counted} counted bytes: append ${show(appended.answer)} in ${appended.ms} ms; read ${show(read)}`,
        );
      }),
  );

  it.effect(
    "R4 an append while another object spins about 10 seconds, and a spin of about a minute",
    () =>
      Effect.gen(function* () {
        // Warm the ledger object and the caller first, so the time below is the spin's alone.
        yield* post("/append?ledger=r4&via=c1", { stream: "s", id: "warm", type: "T", body: "{}" });

        const sample = 200_000_000;
        const calibrated = yield* timed(post("/spin?name=calibrate", { loops: sample, rounds: 1 }));
        const tenRounds = Math.max(1, Math.round(10_000 / Math.max(1, calibrated.ms)));

        yield* fact("R4", `calibration: ${sample} loops in ${calibrated.ms} ms`);

        const spinning = yield* Effect.forkChild(
          timed(post("/spin?name=ten", { loops: sample, rounds: tenRounds })),
        );

        yield* Effect.sleep("300 millis");

        const during = yield* timed(
          post("/append?ledger=r4&via=c1", { stream: "s", id: "during", type: "T", body: "{}" }),
        );
        const spun = yield* Fiber.join(spinning);

        yield* fact(
          "R4",
          `spin of ~10 s took ${spun.ms} ms; an append sent 300 ms into it answered ${show(during.answer)} in ${during.ms} ms`,
        );

        const long = yield* timed(
          Effect.exit(post("/spin?name=minute", { loops: sample, rounds: tenRounds * 6 })),
        );

        yield* fact(
          "R4",
          `spin of ~60 s ended after ${long.ms} ms with ${long.answer._tag === "Success" ? show(long.answer.value) : "a failure"}`,
        );

        const afterwards = yield* timed(
          post("/append?ledger=r4&via=c1", { stream: "s", id: "after", type: "T", body: "{}" }),
        );

        yield* fact(
          "R4",
          `an append after the long spin answered ${show(afterwards.answer)} in ${afterwards.ms} ms`,
        );
      }),
    { timeout: 300_000 },
  );
});
