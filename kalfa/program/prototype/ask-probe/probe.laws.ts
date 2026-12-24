// The same laws and the same failure schedules on every form, for the two real programs. Each law also writes what it saw to a file, and
// `compare.laws.ts` holds the forms against each other: the provider's calls to the millisecond, and every saved message but its times.
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Process, Program } from "../../src/index.ts";
import { live } from "../../src/laws/support.test-support.ts";
import {
  cutAt,
  delivery,
  drive,
  ended,
  memoryText,
  type Memory,
  type Name,
  NAMES,
  open,
  type Options,
  type Reply,
  run,
  saved,
  type Schedule,
  textOf,
  world,
  write,
} from "./desk.ts";

const bare = { _tag: "ended", reason: { _tag: "defect", class: "Refused" } };
const refused = (reason: string, waited?: number) => ({
  writes: {},
  finish: true,
  events: [bare],
  refused: { reason, ...(waited ? { waited } : {}) },
});
/** The reply `final` from `seconds` on, and `busy` before. */
const until =
  (seconds: number, busy: Reply, final: Reply): Schedule =>
  (_n, now) =>
    now >= seconds * 1000 ? final : busy;
const from = (at: readonly { readonly at: number }[]) => at.map((call) => call.at - at[0]!.at);
const facts = (rows: readonly string[]) =>
  saved(rows).map((msg) =>
    JSON.parse(JSON.stringify(msg, (key, value) => (key === "at" ? 0 : value))),
  );
const kept: Record<string, unknown> = {};
const note = (law: string, value: unknown) => {
  kept[law] = value;
  write("seen", kept);
};
const fresh = (name: Name, schedule: Schedule, options?: Options) =>
  Effect.gen(function* () {
    const memory = memoryText();
    const seen = world();
    const life = yield* run(name, yield* open(memory), seen, schedule, ["one", "two"], options);
    return { memory, seen, life, rows: yield* textOf(memory) };
  });

for (const name of NAMES) {
  it.effect("S1 " + name + ": fixed schedules, both unavailable forms, each ending", () =>
    Effect.gen(function* () {
      for (const busy of ["busy", "failed"] as const)
        for (const final of ["ok", "denied", "invalid"] as const)
          for (const seconds of [0, 1, 20, 59.9, 60, 61, 500]) {
            const { seen, life, rows } = yield* fresh(name, until(seconds, busy, final));
            const law = ["S1", name, busy, final, seconds].join(" ");
            const last = from(seen.calls).at(-1)!;
            expect(life, law).toBeDefined();
            const answers = ended(rows);
            // One end, and the second message is never taken.
            expect(answers, law).toHaveLength(1);
            expect(answers[0].finish, law).toBe(true);
            // `now` counts from the clock's zero, and the first try comes within the first half second.
            if (seconds <= 60 && final !== "ok") expect(answers[0], law).toEqual(refused(final));
            if (seconds <= 60 && final === "ok") {
              expect(answers[0].refused, law).toBeUndefined();
              expect(life!.outputs, law).toHaveLength(1);
            }
            if (seconds > 61) {
              expect(answers[0], law).toEqual(refused("unavailable", 60_000));
              expect(last, law).toBe(60_000);
              expect(life!.outputs, law).toEqual([]);
            }
            expect(last, law).toBeLessThanOrEqual(60_000);
            // The same delivery and the same input at every try.
            expect(new Set(seen.calls.map((call) => call.id)), law).toEqual(new Set(["one"]));
            expect(new Set(seen.calls.map((call) => call.input)).size, law).toBe(1);
            note(law, { calls: from(seen.calls), rows: facts(rows) });
          }
    }),
  );

  it.effect(
    "S2 " + name + ": access lost between two tries is `denied`, and nothing more is asked",
    () =>
      Effect.gen(function* () {
        for (const at of [1, 2, 5, 12]) {
          let checks = 0;
          const { seen, rows } = yield* fresh(name, () => "busy", {
            retry: () => Effect.sync(() => ++checks < at),
          });
          expect(ended(rows)).toEqual([refused("denied")]);
          expect(seen.calls).toHaveLength(at);
          note("S2 " + name + at, { calls: from(seen.calls), rows: facts(rows) });
        }
      }),
  );

  it.effect(
    "S3 " +
      name +
      ": a paused job waits at the next try, and that try still comes after a pause longer than the limit",
    () =>
      Effect.gen(function* () {
        for (const final of ["ok", "busy"] as const) {
          let pauses = 0;
          const { seen, rows } = yield* fresh(name, (n) => (n > 1 ? final : "busy"), {
            retry: () =>
              pauses++ ? Effect.succeed(true) : Effect.as(Effect.sleep("5 minutes"), true),
          });
          expect(seen.calls).toHaveLength(2);
          expect(from(seen.calls)[1]).toBeGreaterThan(300_000);
          expect(ended(rows)[0].refused).toEqual(
            final === "ok" ? undefined : { reason: "unavailable", waited: 60_000 },
          );
          note("S3 " + name + final, { calls: from(seen.calls), rows: facts(rows) });
        }
      }),
  );

  it.effect(
    "S4 " +
      name +
      ": a cut before and after each journal write leaves one end, one effect, one saved answer and one key",
    () =>
      Effect.gen(function* () {
        const out: Record<
          string,
          { rows: readonly string[]; schedule: Reply; k: number; after: boolean }
        > = {};
        const seenAt: Record<string, unknown> = {};
        for (const final of ["ok", "denied", "invalid", "busy"] as const)
          for (const after of [false, true])
            for (let k = 1; ; k++) {
              const law = ["S4", name, final, after ? "after" : "before", k].join(" ");
              const memory: Memory = memoryText();
              const seen = world();
              const schedule: Schedule = (n) => (n < 3 ? "busy" : final);
              const { place, state } = cutAt(yield* open(memory), k, after);
              const keys = new Set<string>();
              const handoff = (work: { readonly key: string }) =>
                Effect.sync(() => (keys.add(work.key), true));
              yield* run(name, place, seen, schedule, ["one"], { handoff });
              const left = yield* textOf(memory);
              const early = seen.calls.length;
              // The next life: the sender sends again only what was never admitted.
              const admitted = left.some((row) => row.includes('"id":"one"'));
              const next = yield* run(
                name,
                yield* open(memory),
                seen,
                () => final,
                admitted ? [] : ["one"],
                { handoff },
              );
              expect(next, law).toBeDefined();
              const rows = yield* textOf(memory);
              const answers = ended(rows);
              expect(answers, law).toHaveLength(1);
              if (final === "ok") {
                expect(answers[0].refused, law).toBeUndefined();
                expect([...seen.done.keys()], law).toEqual(["one"]);
              } else
                expect(answers[0], law).toEqual(
                  final === "busy" ? refused("unavailable", 60_000) : refused(final),
                );
              expect(new Set(seen.calls.map((call) => call.input)).size, law).toBe(1);
              expect([...keys], law).toEqual(name === "assign_ticket" ? ["tool-1:one"] : []);
              // A tool answers at most once, so no replay can count its uses another way.
              const uses = saved(rows).filter((msg) => msg._tag === "answered");
              expect(uses.length, law).toBe(name === "assign_ticket" ? 1 : 0);
              seenAt[law] = { early, late: seen.calls.length - early, rows: facts(rows) };
              if (admitted) out[law] = { rows: left, schedule: final, k, after };
              if (!state.cut) break;
            }
        note("S4 " + name, seenAt);
        write("journals-" + name, out);
      }),
  );

  it.effect("S5 " + name + ": the provider acted, and its reply was lost with the process", () =>
    Effect.gen(function* () {
      const memory = memoryText();
      const seen = world();
      expect(
        yield* run(name, yield* open(memory), seen, (n) => (n < 3 ? "busy" : "hang"), ["one"], {
          stopAt: 5000,
        }),
      ).toBeUndefined();
      expect(seen.done.size).toBe(1);
      write("acted-" + name, yield* textOf(memory));
      yield* run(name, yield* open(memory), seen, () => "ok", []);
      const rows = yield* textOf(memory);
      expect(ended(rows)).toHaveLength(1);
      expect(ended(rows)[0].refused).toBeUndefined();
      expect([...seen.done]).toEqual([["one", 3]]);
      expect(seen.calls).toHaveLength(4);
      note("S5 " + name, { rows: facts(rows) });
    }),
  );

  it.effect("S6 " + name + ": a reopening gives the whole minute again", () =>
    Effect.gen(function* () {
      const memory = memoryText();
      const seen = world();
      yield* run(name, yield* open(memory), seen, () => "busy", ["one"], { stopAt: 40_000 });
      const first = seen.calls.length;
      yield* TestClock.adjust("1 hour");
      yield* run(name, yield* open(memory), seen, () => "busy", []);
      const again = from(seen.calls.slice(first));
      expect(again.at(-1)).toBe(60_000);
      expect(ended(yield* textOf(memory))).toEqual([refused("unavailable", 60_000)]);
      note("S6 " + name, { first, again });
    }),
  );

  // A gap of today: `unavailable` may hide work that was done.
  it.effect("S7 " + name + ": work done behind a last `unavailable` is told as `unavailable`", () =>
    Effect.gen(function* () {
      const { seen, rows } = yield* fresh(name, () => "act-busy");
      expect(seen.done.size).toBe(1);
      expect(ended(rows)).toEqual([refused("unavailable", 60_000)]);
      note("S7 " + name, { rows: facts(rows) });
    }),
  );

  // What a tool adds: a first hand-off the host refuses drops the step, and the job stays open with no end and no reason.
  it.effect("S8 " + name + ": access lost before the first try", () =>
    Effect.gen(function* () {
      const { seen, rows, life } = yield* fresh(name, () => "ok", {
        handoff: () => Effect.succeed(false),
      });
      const open = ended(rows).length === 0;
      expect(open).toBe(name === "assign_ticket");
      expect(seen.calls).toHaveLength(open ? 0 : 1);
      note("S8 " + name, { open, exit: life?.exit._tag, rows: facts(rows) });
    }),
  );

  // Where the forms differ: with the policy in the host, a host that leaves it out ends the job at the first short outage. No type sees it.
  it.effect("S9 " + name + ": a host that forgot the wrapper", () =>
    Effect.gen(function* () {
      const { seen, rows } = yield* fresh(name, (n) => (n > 2 ? "ok" : "busy"), { raw: true });
      note("S9 " + name, { calls: seen.calls.length, end: ended(rows)[0].refused ?? "answered" });
    }),
  );

  it.effect("S10 " + name + ": with no wait it is asked once, and no time is told", () =>
    Effect.gen(function* () {
      const { seen, rows } = yield* fresh(name, () => "busy", { limit: Duration.zero });
      expect(seen.calls).toHaveLength(1);
      expect(ended(rows)).toEqual([refused("unavailable")]);
      expect(delivery(name, "one").id).toBe("one");
    }),
  );
}

/** The error a program ends itself with: the runner's own class, or in the general form any class marked final. */
class Marked extends Schema.TaggedError<Marked>()(
  "Refused",
  { reason: Schema.String },
  { final: true },
) {}
it.effect("S11 a timer started in a step that is refused is not kept, and never fires", () =>
  Effect.gen(function* () {
    const Refused = ((Program as unknown as Record<string, unknown>).Refused ??
      Marked) as typeof Marked;
    const declaration = Program.make("asker", {
      args: {},
      outputs: { n: Schema.Int },
      startup: { actions: [] },
      needs: [],
      inputs: {
        go: Schema.Boolean.annotate({ actions: [] }),
        timeout: Schema.Null.annotate({ actions: [] }),
      },
      events: { done: Schema.Struct({ n: Schema.Int }).annotate({ final: true }) },
    });
    const fired: string[] = [];
    const implementation = Program.implement(declaration, {
      inputs: {
        go: (refuse) =>
          Effect.gen(function* () {
            yield* Process.startTimer("1 second");
            if (refuse) return yield* new Refused({ reason: "denied" });
          }) as Effect.Effect<void>,
        timeout: () => Effect.sync(() => void fired.push("timeout")),
      },
      outputs: () => Effect.succeed({ n: 0 }),
    } as never);
    const program = Result.getOrThrow(
      Program.bind({ declaration, implementation } as never) as Result.Result<any, never>,
    )();
    for (const refuse of [true, false]) {
      const memory = memoryText();
      yield* drive(
        live(program, yield* open(memory), [{ _tag: "go", data: refuse } as never]),
        5000,
      );
      const rows = yield* textOf(memory);
      expect(
        rows.some((row) => row.includes('"timers":[{')),
        String(refuse),
      ).toBe(!refuse);
      if (refuse) expect(ended(rows)).toEqual([refused("denied")]);
    }
  }),
);
