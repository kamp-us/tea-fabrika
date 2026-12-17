// P34c, fabrika/. Node and live-object fixtures supply real runners and real stores to these laws.
// The fixture may supply transport and an archive double. It must not implement quota decisions.
import { describe, expect, it } from "@effect/vitest";
import { Clock, Effect, Option, Predicate, Schema } from "effect";
import type { Scope } from "effect";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";

import { Appended } from "../coordination/index.ts";
import { Supervision } from "./internal/supervisor.ts";
import { Checkpoint } from "./ProcessStore.ts";
import type { ProgramRunner } from "./Runner.ts";

export interface Limits {
  readonly writes: number;
  readonly storage: number;
  readonly recovery: {
    readonly project: {
      readonly writes: number;
      readonly bytes: number;
      readonly message: { readonly writes: number; readonly bytes: number };
    };
    readonly process: {
      readonly writes: number;
      readonly bytes: number;
      readonly message: { readonly writes: number; readonly bytes: number };
    };
  };
}

export const defaults: Limits = {
  writes: 13_760,
  storage: 1_000_000_000,
  recovery: {
    project: { writes: 160, bytes: 74_080, message: { writes: 10, bytes: 5_469 } },
    process: { writes: 290, bytes: 207_410, message: { writes: 50, bytes: 18_790 } },
  },
};

export interface Use {
  readonly writes: number;
  readonly bytes: number;
  readonly ahead: { readonly writes: number; readonly bytes: number };
}

export interface Local {
  readonly program: { readonly writes: number; readonly bytes: number };
  readonly recovery: {
    readonly writes: number;
    readonly bytes: number;
    readonly total: { readonly writes: number; readonly bytes: number };
  };
  readonly fault: unknown;
}

export interface World {
  readonly runner: (name: string) => Effect.Effect<ProgramRunner["Service"], unknown>;
  readonly input: (name: string, id: string, m: unknown) => Effect.Effect<unknown, unknown>;
  readonly msg: (name: string, id: string, m: unknown) => Effect.Effect<unknown, unknown>;
  readonly watch: (source: string, target: string, ref: string) => Effect.Effect<void, unknown>;
  readonly alarm: (name: string) => Effect.Effect<number | null>;
  readonly program: (name: string) => Effect.Effect<Use, unknown>;
  readonly local: (name: string) => Effect.Effect<Local, unknown>;
  readonly projectRecovery: (name: string) => Effect.Effect<Local["recovery"], unknown>;
  readonly replace: (name: string, saved: Checkpoint) => Effect.Effect<void, unknown>;
  readonly checkpoint: (name: string) => Effect.Effect<unknown, unknown>;
  readonly journal: (name: string) => Effect.Effect<unknown, unknown>;
  readonly entries: Effect.Effect<ReadonlyArray<Readonly<Record<string, unknown>>>, unknown>;
  readonly snapshot: Effect.Effect<unknown, unknown>;
  readonly reopen: Effect.Effect<void>;
  readonly cut: (boundary: number | null) => void;
  readonly limits: (next: Limits) => void;
  readonly restart: (name: string, id: string, person: boolean) => Effect.Effect<unknown, unknown>;
  readonly drain: (name: string) => Effect.Effect<void, unknown>;
}

export const supervision = Supervision;

const required = <A>(value: A | undefined): A => Option.getOrThrow(Option.fromUndefinedOr(value));

const Msg = Schema.TaggedUnion({
  inc: { text: Schema.optionalKey(Schema.String) },
  work: {},
  schedule: { at: Schema.Finite },
  throw: {},
});

const Nat = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }));

const Cell = Schema.Struct({ pick: Nat, amount: Nat, reopen: Schema.Boolean });

const Tape = Schema.Array(Cell).check(Schema.isMinLength(5), Schema.isMaxLength(25));

/** The most accepted messages one history of Q18 holds: the real limit, which the pinned run below replays. */
const EDGE = 1001;

// A history is replayed message by message, about a millisecond and a half each, so a run of up to three histories drawn up to EDGE long took
// seconds, and the law 205 s in CI with a 600 s limit of its own. A drawn history stops at 60 messages and the pinned run replays EDGE.
const History = Schema.Array(
  Schema.Struct({
    ...Cell.fields,
    length: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  }),
).check(Schema.isMinLength(1), Schema.isMaxLength(3));

// Q19 runs a cell per tape entry, each with up to six attempts and a reopen, so a tape of 25 cells took 34 s in CI. A drawn tape stops at 8 cells
// and the pinned run takes 25.
// Q7 runs a cell per tape entry, each a journal read, a drain, a poison and perhaps a reopen, so a tape of 25 cells took 26 s of CI's 60 s limit in 40
// runs. A drawn tape stops at 10 cells and the pinned run takes 25.
const Fills = Schema.Array(Cell).check(Schema.isMinLength(5), Schema.isMaxLength(10));

const Timers = Schema.Array(Cell).check(Schema.isMinLength(5), Schema.isMaxLength(8));

const WIDE_TAPE = Array.from({ length: 25 }, (_, i) => ({
  pick: i,
  amount: (i * 37) % 251,
  reopen: i % 3 === 0,
}));

const options = { arbitrary: { seed: 119120, runs: 40, size: 100 } };

const names = ["alpha:1", "alpha:2", "beta:1"];

const call = Effect.fnUntraced(function* (
  w: World,
  name: string,
  use: (runner: ProgramRunner["Service"]) => Effect.Effect<unknown, unknown>,
) {
  return yield* use(yield* w.runner(name));
});

/** The law groups. Each runs in its own file, `QuotaRunner.<group>.test.ts`, so Vitest spreads them over workers. */
export const groups = ["charges", "edge", "full", "replay", "timers"] as const;

export type Group = (typeof groups)[number];

export type Open = (limits: Limits) => Effect.Effect<World, unknown, Scope.Scope>;

/** Q18's walk: replays each history of accepted messages under exhausted windows, for the `replay` and `edge` groups. */
const replayHistory = (open: Open, tape: typeof History.Type) =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000);
      const w = yield* open(defaults);
      const messages: string[] = [];

      for (const [n, c] of tape.entries()) {
        // Beyond the measured 350: generated histories include up to 1,001 accepted messages.
        const length = c.length;

        for (let j = 0; j < length; j++) {
          const id = `history:${n}:${j}`;

          const m =
            j === length - 1
              ? Msg.cases.inc.make({ text: Str.repeat(c.amount % 256)("é😀") })
              : Msg.cases.inc.make({});

          expect(yield* w.input("alpha:1", id, m)).toHaveProperty("_tag", "placed");
          messages.push(id);
        }

        yield* w.drain("alpha:1");
        const full = yield* w.program("sample/alpha");
        w.limits({
          ...defaults,
          writes: full.writes,
          recovery: {
            project: { ...defaults.recovery.project, writes: 16 },
            process: { ...defaults.recovery.process, writes: 28 },
          },
        });

        if (c.reopen) {
          yield* w.reopen;
        }

        yield* w.restart("alpha:1", `restart:${n}`, true);
        yield* w.drain("alpha:1");
        expect((yield* w.local("alpha:1")).fault).toBeNull();
        expect(yield* w.program("sample/alpha")).toEqual(full);
        expect(yield* w.checkpoint("alpha:1")).toHaveProperty("saved.model.count", messages.length);
        const before = yield* w.entries;
        yield* w.restart("alpha:1", `restart:${n}`, true);
        yield* w.drain("alpha:1");
        expect(yield* w.entries).toEqual(before);
        expect(yield* w.program("sample/alpha")).toEqual(full);
        const after = yield* w.entries;
        const stepped = new Set<unknown>();

        for (const entry of after) {
          const id = entry.id;

          if (Predicate.isTagged(entry, "stepped")) {
            stepped.add(id);
          }
        }

        for (const id of messages) {
          expect(stepped.has(`step:${id}`)).toBe(true);
        }

        w.limits(defaults);
        yield* TestClock.setTime((yield* Clock.currentTimeMillis) + 60_001);
      }
    }),
  );

// Each law sits inside exactly one group's function, so a law runs in one group and no other.
// `satisfies` refuses a missing group and an extra one.
const laws = {
  charges: (open) => {
    it.effect.prop(
      "Q5 replacements, deletion of replaceable content and unchanged saves charge exact byte deltas",
      { tape: Tape },
      ({ tape }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const w = yield* open(defaults);
            yield* w.input("alpha:1", "first", Msg.cases.inc.make({}));
            yield* w.drain("alpha:1");
            const encode = Schema.encodeEffect(Schema.fromJsonString(Checkpoint));
            let previous = yield* Schema.decodeUnknownEffect(Checkpoint)(
              yield* w.checkpoint("alpha:1"),
            );

            for (const c of tape) {
              const old = yield* w.local("alpha:1");
              const model =
                c.pick % 3 === 0
                  ? previous.saved.model
                  : { payload: Str.repeat(c.amount % 120)("😀é\n") };
              const next = { ...previous, saved: { ...previous.saved, model } };
              const nextText = yield* encode(next);
              const previousText = yield* encode(previous);
              const delta =
                new TextEncoder().encode(nextText).length -
                new TextEncoder().encode(previousText).length;
              yield* w.replace("alpha:1", next);
              const use = yield* w.local("alpha:1");
              expect(use.program.bytes - old.program.bytes).toBe(delta);
              expect(use.program.writes - old.program.writes).toBe(
                nextText === previousText ? 0 : 1,
              );
              expect(use.recovery).toEqual(old.recovery);
              yield* w.reopen;
              expect(yield* w.checkpoint("alpha:1")).toEqual(next);
              expect(yield* w.local("alpha:1")).toEqual(use);
              previous = next;
            }
          }),
        ),
      options,
    );

    it.effect.prop(
      "Q16 ordinary inputs, timers and command answers never spend recovery room",
      { tape: Tape },
      ({ tape }) =>
        Effect.scoped(
          Effect.gen(function* () {
            yield* TestClock.setTime(1_000);
            const w = yield* open(defaults);
            const baseline = new Map<
              string,
              { project: Local["recovery"]; process: Local["recovery"] }
            >();

            for (const name of names) {
              yield* call(w, name, (r) => r.open("watcher"));
              baseline.set(name, {
                project: yield* w.projectRecovery(name),
                process: (yield* w.local(name)).recovery,
              });
            }

            for (const [n, c] of tape.entries()) {
              const name = required(names[c.pick % names.length]);

              const m = required(
                [
                  Msg.cases.inc.make({}),
                  Msg.cases.work.make({}),
                  Msg.cases.schedule.make({ at: 1001 + n }),
                ][c.amount % 3],
              );

              expect(yield* w.input(name, `healthy:${n}`, m)).toHaveProperty("_tag", "placed");
              yield* w.drain(name);
              yield* call(w, name, (r) => r.due(1001 + n));

              if (c.reopen) {
                yield* w.reopen;
              }

              for (const registered of names) {
                expect(yield* w.projectRecovery(registered)).toEqual(
                  required(baseline.get(registered)).project,
                );
                expect((yield* w.local(registered)).recovery).toEqual(
                  required(baseline.get(registered)).process,
                );
              }

              const state = yield* w.local(name);
              expect(state.program.writes).toBeGreaterThan(0);
              expect(state.fault).toBeNull();
            }

            // Refusal must occur before any step or any Process-local save.
            const used = yield* w.program("sample/alpha");
            w.limits({ ...defaults, writes: used.writes });
            const before = yield* w.snapshot;
            expect(yield* w.input("alpha:1", "never-admitted", Msg.cases.inc.make({}))).toEqual(
              Appended.cases.refused.make({ reason: "quota" }),
            );
            expect(yield* w.snapshot).toEqual(before);
          }),
        ),
      options,
    );

    it.effect.prop(
      "Q8 reserve exhaustion keeps saved work, faults durably, and only checked person restart resumes",
      { tape: Tape },
      ({ tape }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const w = yield* open(defaults);
            yield* TestClock.setTime(1_000);
            expect(yield* w.msg("alpha:1", "healthy", Msg.cases.inc.make({}))).toHaveProperty(
              "_tag",
              "accepted",
            );
            const old = yield* w.program("sample/alpha");
            const location = required(tape[0]).pick % 3;
            const resource = required(tape[0]).amount % 2 === 0 ? "writes" : "storage";
            // A limit of N admits N writes, as Q17's cap of 2 admits a message that counts 2. So the room
            // left is drawn. With none, the call's first recovery write runs out. With one at the
            // Project alone, the call's recovery writes there may fit, and then a later one, on a
            // saved alarm, runs out.
            const spare = required(tape[1]).pick % 2;

            const tighten = (allowance: Limits["recovery"]["process"]) => ({
              ...allowance,
              ...(resource === "writes" ? { writes: spare } : { bytes: 1 }),
            });

            w.limits({
              ...defaults,
              recovery: {
                project:
                  location === 0 ? defaults.recovery.project : tighten(defaults.recovery.project),
                process:
                  location === 1 ? defaults.recovery.process : tighten(defaults.recovery.process),
              },
            });
            const failure = yield* Effect.result(
              w.msg("alpha:1", "pending", Msg.cases.throw.make({})),
            );
            expect(failure).toHaveProperty("_tag", "Failure");
            const fits = location === 1 && resource === "writes" && spare === 1;
            const later = fits && (yield* w.local("alpha:1")).fault === null;

            if (later) {
              // Its recovery writes fit, so this call met no exhaustion: it fails with the step's own failure.
              expect(failure).toHaveProperty("failure._tag", "ProgramDown");
              expect(failure).toHaveProperty("failure.reason", "step");
              expect(failure).toHaveProperty("failure.cause", expect.any(TypeError));

              // Only the alarms the product saved move the clock, until one meets the full window.
              for (let n = 0; n < 16 && (yield* w.local("alpha:1")).fault === null; n++) {
                const at = yield* w.alarm("alpha:1");
                expect(at).not.toBeNull();
                yield* TestClock.setTime(required(at ?? undefined));
                yield* Effect.result(call(w, "alpha:1", (r) => r.due(required(at ?? undefined))));
              }

              // The write that ran out was not charged: the window never passes its limit.
              expect((yield* w.projectRecovery("alpha:1")).writes).toBeLessThanOrEqual(spare);
            } else {
              expect(failure).toHaveProperty("failure._tag", "QuotasError");
              expect(failure).toHaveProperty("failure.reason._tag", "RecoveryReserveExhausted");
              expect(failure).toHaveProperty("failure.reason.resource", resource);
              expect(failure).toHaveProperty(
                "failure.reason.location",
                location === 1 ? "project" : "process",
              );
              expect(failure).toHaveProperty("failure.reason.cause._tag", "ProgramDown");
              expect(failure).toHaveProperty("failure.reason.cause.reason", "step");
              expect(failure).toHaveProperty("failure.reason.cause.cause", expect.any(TypeError));
            }

            const stopped = yield* w.local("alpha:1");
            expect(stopped.fault).not.toBeNull();
            expect(stopped.fault).toHaveProperty("_tag", "RecoveryReserveExhausted");
            expect(stopped.fault).toHaveProperty("resource", resource);
            expect(stopped.fault).toHaveProperty(
              "location",
              location === 1 ? "project" : "process",
            );
            const saved = yield* w.journal("alpha:1");
            const checkpoint = yield* w.checkpoint("alpha:1");
            const entries = yield* w.entries;

            for (const [n, c] of tape.entries()) {
              yield* TestClock.setTime(120_000 + n * 60_001);

              if (c.reopen) {
                yield* w.reopen;
              }

              yield* Effect.result(
                call(w, "alpha:1", (r) =>
                  c.pick % 2 === 0 ? r.due(120_000 + n * 60_001) : r.open("poll"),
                ),
              );
              expect((yield* w.local("alpha:1")).fault).toEqual(stopped.fault);
              expect(yield* w.journal("alpha:1")).toEqual(saved);
              expect(yield* w.checkpoint("alpha:1")).toEqual(checkpoint);
              expect(yield* w.entries).toEqual(entries);
              const repeated = yield* Effect.result(
                w.msg("alpha:1", "pending", Msg.cases.throw.make({})),
              );
              expect(repeated).toHaveProperty("_tag", "Failure");
              expect(repeated).toHaveProperty("failure._tag", "QuotasError");
              expect(repeated).toHaveProperty("failure.reason._tag", "RecoveryReserveExhausted");
            }

            w.limits(defaults);
            expect(
              yield* Effect.result(w.restart("alpha:1", "agent-restart", false)),
            ).toHaveProperty("_tag", "Failure");
            expect((yield* w.local("alpha:1")).fault).toEqual(stopped.fault);
            yield* w.restart("alpha:1", "person-restart", true);
            yield* w.drain("alpha:1");
            expect((yield* w.local("alpha:1")).fault).toBeNull();
            expect((yield* w.program("sample/alpha")).bytes).toBe(old.bytes);
            expect(yield* w.input("beta:1", "unaffected", Msg.cases.inc.make({}))).toHaveProperty(
              "_tag",
              "placed",
            );
          }),
        ),
      options,
    );
  },
  full: (open) => {
    it.effect.prop(
      "Q17 an admitted message settles its step once at the exact cap and after reopen",
      { tape: Tape },
      ({ tape }) =>
        Effect.scoped(
          Effect.gen(function* () {
            yield* TestClock.setTime(1_000);
            const w = yield* open({ ...defaults, writes: 2 });

            for (const [n, c] of tape.entries()) {
              yield* TestClock.setTime(1_000 + n * 60_001);
              const name = required(names[c.pick % 2]);
              const before = yield* w.program("sample/alpha");
              expect(yield* w.input(name, `pair:${n}`, Msg.cases.inc.make({}))).toHaveProperty(
                "_tag",
                "placed",
              );
              const admitted = yield* w.program("sample/alpha");
              expect(admitted.writes).toBe(2);
              expect(admitted.ahead.writes).toBe(before.ahead.writes + 1);
              yield* w.reopen;
              yield* w.drain(name);
              const settled = yield* w.program("sample/alpha");
              expect(settled.writes).toBe(2);
              expect(settled.ahead.writes).toBe(before.ahead.writes);
              expect(
                Arr.filter(
                  yield* w.entries,
                  (e) => e._tag === "stepped" && e.id === `step:pair:${n}`,
                ),
              ).toHaveLength(1);
              const saved = yield* w.snapshot;
              expect(yield* w.input(name, `refused:${n}`, Msg.cases.inc.make({}))).toEqual(
                Appended.cases.refused.make({ reason: "quota" }),
              );
              expect(yield* w.snapshot).toEqual(saved);
            }
          }),
        ),
      options,
    );

    const fills = (tape: typeof Tape.Type) =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* TestClock.setTime(1_000);
          const w = yield* open(defaults);
          const name = required(names[required(tape[0]).pick % 2]);
          yield* w.watch("beta:1", name, "inbound");
          yield* w.watch(name, "beta:1", "outbound");
          const initial = yield* w.program("sample/alpha");

          for (const [n, c] of tape.entries()) {
            expect(
              yield* w.msg(required(names[c.pick % 2]), `healthy:${n}`, Msg.cases.inc.make({})),
            ).toHaveProperty("_tag", "accepted");
          }

          const full = yield* w.program("sample/alpha");
          expect(full.writes - initial.writes).toBe(2 * tape.length);
          w.limits({ ...defaults, writes: full.writes });
          let terminal = false;

          for (const c of tape) {
            const saved = yield* Schema.decodeUnknownEffect(Schema.NullOr(supervision))(
              yield* w.journal(name),
            );

            if (saved !== null && saved.journal._tag !== "idle") {
              yield* w.drain(name);
            } else if (!terminal) {
              w.cut(c.amount % 8);
              const result = yield* Effect.result(w.msg(name, "poison", Msg.cases.throw.make({})));
              w.cut(null);
              terminal =
                result._tag === "Success" &&
                Schema.is(Schema.TaggedStruct("refused", { reason: Schema.Literal("dead") }))(
                  result.success,
                );
            }

            if (c.reopen) {
              yield* w.reopen;
            }

            expect((yield* w.program("sample/alpha")).writes).toBe(full.writes);
            expect((yield* w.local(name)).fault).toBeNull();
          }

          // Finish the saved delivery limit after the generated cuts, then replay the accepted history.
          for (let retry = 0; retry < 3 && !terminal; retry++) {
            yield* w.drain(name);
            const result = yield* Effect.result(w.msg(name, "poison", Msg.cases.throw.make({})));
            terminal =
              result._tag === "Success" &&
              Schema.is(Schema.TaggedStruct("refused", { reason: Schema.Literal("dead") }))(
                result.success,
              );
          }

          yield* w.drain(name);
          expect(terminal).toBe(true);
          yield* w.restart(name, "person", true);
          yield* w.drain(name);
          expect((yield* w.program("sample/alpha")).writes).toBe(full.writes);
          expect((yield* w.local(name)).fault).toBeNull();
          expect((yield* w.local(name)).recovery.total.writes).toBeGreaterThan(0);
          expect((yield* w.projectRecovery(name)).total.writes).toBeGreaterThan(0);
          const entries = yield* w.entries;
          expect(Arr.some(entries, (e) => e._tag === "exited")).toBe(true);
          expect(Arr.some(entries, (e) => e._tag === "restarted")).toBe(true);
          expect(
            Arr.some(
              entries,
              (e) =>
                e._tag === "send" &&
                e.stream === "beta:1/inbox" &&
                Schema.is(Schema.Struct({ m: Schema.Struct({ ref: Schema.Literal("inbound") }) }))(
                  e.body,
                ),
            ),
          ).toBe(true);
          expect(
            Arr.some(
              entries,
              (e) =>
                e._tag === "demonitored" &&
                Schema.is(Schema.Struct({ ref: Schema.Literal("outbound") }))(e.body),
            ),
          ).toBe(true);
          expect(
            Arr.some(
              entries,
              (e) => Predicate.isString(e.stream) && Str.endsWith("/dead")(e.stream),
            ),
          ).toBe(true);
          expect(yield* w.checkpoint(name)).not.toBeNull();
          expect(yield* w.input("beta:1", "other", Msg.cases.inc.make({}))).toHaveProperty(
            "_tag",
            "placed",
          );
          yield* w.drain("beta:1");
        }),
      );

    it.effect.prop(
      "Q7 a full program still records failure, dead letter, signals, cleanup and successor checkpoint",
      { tape: Fills },
      ({ tape }) => fills(tape),
      options,
    );

    it.effect("pinned: Q7 fills a program with a tape of 25 cells", () => fills(WIDE_TAPE));
  },
  replay: (open) => {
    it.effect.prop(
      "Q18 accepted history brings replay room, independent of exhausted program and recovery windows",
      { tape: History },
      ({ tape }) => replayHistory(open, tape),
      options,
    );
  },
  // Q18 at the real limit: two histories of EDGE accepted messages. Its own file, so its 1,001-letter replays
  // run beside the drawn ones instead of after them.
  edge: (open) => {
    // Plant (run once, restored): Runner.ts's replay loop records no `step:` entry from the 1,001st letter on (`if (index >= 1000) continue`): this
    // run goes red, and the drawn histories, 60 messages at most, do not reach it.
    it.effect(
      "pinned: Q18 replays two histories of EDGE accepted messages, one with a reopen, under the same windows",
      () =>
        replayHistory(open, [
          { pick: 0, amount: 255, reopen: false, length: EDGE },
          { pick: 1, amount: 3, reopen: true, length: EDGE },
        ]),
    );
  },
  timers: (open) => {
    const lands = (tape: typeof Timers.Type) =>
      Effect.scoped(
        Effect.gen(function* () {
          const w = yield* open({ ...defaults, writes: 2 });

          for (const [n, c] of tape.entries()) {
            const at = 1_000 + n * 120_002;
            yield* TestClock.setTime(at);
            const m =
              c.pick % 2 === 0 ? Msg.cases.work.make({}) : Msg.cases.schedule.make({ at: at + 1 });
            expect(yield* w.input("alpha:1", `deferred:${n}`, m)).toHaveProperty("_tag", "placed");
            yield* w.drain("alpha:1");
            const saved = yield* w.checkpoint("alpha:1");
            const journal = yield* w.journal("alpha:1");
            const usage = yield* w.local("alpha:1");
            yield* TestClock.setTime(at + 1);

            for (let attempt = 0; attempt < 2 + (c.amount % 5); attempt++) {
              yield* call(w, "alpha:1", (r) => r.due(at + 1));
              expect(yield* w.alarm("alpha:1")).toBeGreaterThan(at + 1);

              if (c.reopen) {
                yield* w.reopen;
              }

              expect(yield* w.checkpoint("alpha:1")).toEqual(saved);
              expect(yield* w.journal("alpha:1")).toEqual(journal);
              expect((yield* w.local("alpha:1")).recovery).toEqual(usage.recovery);
              expect(
                Arr.filter(yield* w.entries, (e) => e._tag === "dead" || e._tag === "exited"),
              ).toEqual([]);
            }

            yield* TestClock.setTime(at + 60_001);
            yield* call(w, "alpha:1", (r) => r.due(at + 60_001));
            yield* w.drain("alpha:1");
            const after = yield* w.checkpoint("alpha:1");
            expect(after).not.toEqual(saved);
            expect((yield* w.local("alpha:1")).fault).toBeNull();
          }
        }),
      );

    it.effect.prop(
      "Q19 quota-refused timers and command answers keep saved work and land after the window opens",
      { tape: Timers },
      ({ tape }) => lands(tape),
      options,
    );

    it.effect("pinned: Q19 holds the 25-cell tape", () => lands(WIDE_TAPE));
  },
} satisfies Record<Group, (open: Open) => void>;

export const suite = (open: Open, group: Group) =>
  describe(`P34c runner quota laws: ${group}`, () => laws[group](open));
