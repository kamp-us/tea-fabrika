// P19 fabrika/. The real reducer is walked from init; driver laws also hold each native reply.
import { applyCell } from "@demlik/tea";
import {
  arbGuidedSequence,
  propertyInvariant,
  propertyTrace,
  stubCtxThrowingProxy,
} from "@demlik/tea/pbt";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import * as Id from "../Id.ts";
import { syncTest } from "../Testing.ts";
import * as Outside from "./BrainControl.test-support.ts";
import * as BrainLife from "./BrainLife.ts";
import { Readiness, Children } from "./BrainProbe.ts";
import * as ServiceTest from "./BrainServiceTest.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
const Tag = Schema.TaggedUnion({
  tick: {},
  stop: {},
  up: {},
});

/** The key of an answer named from its Cmd, such as `${cmd._tag}_ok`. */
const keyed = (name: string) => Schema.TaggedStruct(name, {}).make({});

const options = { seed: 119120, numRuns: 150 };

const ctx = stubCtxThrowingProxy<unknown>();

const Failure = Schema.TaggedUnion({ Operation: {} });

const oldId = Schema.decodeSync(Id.Cmd)("cmd_01m6v5270hf3c8x2q7w9z4k5mn");

const walks = (machine: ReturnType<typeof BrainLife.machine>) => {
  const settled = <A>(value: fc.Arbitrary<A>) =>
    fc.record({ value, failed: fc.integer({ min: 0, max: 9 }) });

  const reply = <T extends BrainLife.Command["_tag"], A>(
    cmd: Extract<BrainLife.Command, { _tag: T }>,
    answer: { value: A; failed: number },
  ): BrainLife.Msg =>
    (answer.failed === 0
      ? { ...keyed(`${cmd._tag}_err`), cmd, error: Failure.cases.Operation.make({}), at: 0 }
      : { ...keyed(`${cmd._tag}_ok`), cmd, value: answer.value, at: 0 }) as BrainLife.Msg;

  const guided = arbGuidedSequence(
    machine,
    ctx,
    {
      outside: {
        up: fc.constant({ ...Tag.cases.up.make({}), at: 0 }),
        stop: fc.constant({ ...Tag.cases.stop.make({}), at: 0 }),
        tick: fc.integer({ min: 0, max: 30 }).map((at) => ({ ...Tag.cases.tick.make({}), at })),
      },
      answers: {
        inspect: {
          draw: settled(
            fc.constantFrom(
              Outside.absent,
              Outside.loaded(),
              Outside.loaded(Outside.spec, null),
              Outside.foreign,
            ),
          ),
          make: reply,
        },
        install: { draw: settled(fc.constant(null)), make: reply },
        start: { draw: settled(fc.constant(null)), make: reply },
        stop: { draw: settled(fc.constant(null)), make: reply },
        ready: {
          draw: settled(
            fc.constantFrom(Readiness.cases.waiting.make({}), Readiness.cases.ready.make({})),
          ),
          make: reply,
        },
        cleanup: {
          draw: settled(
            fc.constantFrom(Children.cases.waiting.make({}), Children.cases.gone.make({})),
          ),
          make: reply,
        },
        remove: { draw: settled(fc.constant(null)), make: reply },
      },
    },
    { maxLength: 240, size: "max" },
  );

  return guided.map((msgs) => {
    let [state] = machine.init(null, ctx);
    const history: Array<Extract<BrainLife.Msg, { cmd: unknown }>> = [];
    const walk: Array<BrainLife.Msg> = [];

    for (const msg of msgs) {
      const id = "pending" in state ? state.pending?.id : undefined;

      const stale =
        id === undefined
          ? undefined
          : Option.getOrUndefined(Arr.findLast(history, (old) => old.cmd.id !== id));

      if (stale !== undefined) {
        walk.push(stale);
        [state] = applyCell(machine, state, stale);
      }

      walk.push(msg);
      [state] = applyCell(machine, state, msg);

      if ("cmd" in msg) {
        history.push(msg);
      }
    }

    return walk;
  });
};

describe("P19 lifecycle", () => {
  it.effect("L8 every reached save/load cut preserves later Model and Cmd decisions", () =>
    Effect.gen(function* () {
      const machine = BrainLife.machine({
        spec: Outside.spec,
        settings: yield* ServiceTest.timing(),
      });
      const reached = new Set<string>();
      propertyTrace(
        machine,
        ctx,
        walks(machine),
        (steps) => {
          for (const step of steps) {
            reached.add(step.next._tag);
          }

          syncTest(machine, ctx, {
            msgs: Arr.map(steps, (step) => step.msg),
            encode: Schema.encodeSync(BrainLife.Model),
            decode: Schema.decodeUnknownSync(BrainLife.Model),
            equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
            seed: 119120,
          });

          return true;
        },
        options,
      );

      for (const state of [
        "confirming_absence",
        "checking_children",
        "removing",
        "stopped",
        "waiting_ready",
        "online",
        "failed_up",
        "failed_stop",
      ]) {
        expect(reached.has(state), `walks reach ${state}`).toBe(true);
      }
    }),
  );

  it.effect("L4 old replies cannot settle a newer pending command, including during stop", () =>
    Effect.gen(function* () {
      const machine = BrainLife.machine({
        spec: Outside.spec,
        settings: yield* ServiceTest.timing(),
      });
      let checked = 0;
      let replayed = 0;
      const staleStates = new Set<string>();
      propertyTrace(
        machine,
        ctx,
        walks(machine),
        (steps) => {
          const earlier: Array<Extract<BrainLife.Msg, { cmd: unknown }>> = [];

          for (const { prev, msg } of steps) {
            const id = "pending" in prev ? prev.pending?.id : undefined;
            const stale = id === undefined ? [] : Arr.filter(earlier, (old) => old.cmd.id !== id);

            if (id !== undefined && "cmd" in msg) {
              stale.push({ ...msg, cmd: { ...msg.cmd, id: oldId } } as (typeof stale)[number]);
            }

            for (const old of stale) {
              checked++;
              const pending = "pending" in prev ? prev.pending : null;
              replayed += Number(
                pending !== null && old.cmd._tag === pending._tag && old.cmd.id !== oldId,
              );
              staleStates.add(prev._tag);
              const [after, cmds] = applyCell(machine, prev, old);
              expect(after).toEqual(prev);
              expect(cmds).toEqual([]);
            }

            if ("cmd" in msg) {
              earlier.push(msg);
            }
          }

          return true;
        },
        options,
      );
      expect(checked).toBeGreaterThan(0);
      expect(replayed).toBeGreaterThan(0);
      expect(staleStates.has("confirming_absence")).toBe(true);
    }),
  );

  it.effect("L5 every pending command rejects replies at or after its deadline", () =>
    Effect.gen(function* () {
      const machine = BrainLife.machine({
        spec: Outside.spec,
        settings: yield* ServiceTest.timing(),
      });
      const reached = new Set<BrainLife.Command["_tag"]>();
      const acceptedExpired = new Set<string>();
      propertyTrace(
        machine,
        ctx,
        walks(machine),
        (steps) => {
          for (const { prev, msg } of steps) {
            if (!("pending" in prev) || prev.pending === null || !("cmd" in msg)) {
              continue;
            }

            if (msg.cmd.id !== prev.pending.id || msg.cmd._tag !== prev.pending._tag) {
              continue;
            }

            reached.add(prev.pending._tag);

            const replies: ReadonlyArray<BrainLife.Msg> = [
              msg,
              {
                ...keyed(`${prev.pending._tag}_err`),
                cmd: prev.pending,
                error: Failure.cases.Operation.make({}),
                at: msg.at,
              } as BrainLife.Msg,
            ];

            for (const reply of replies) {
              const [before] = applyCell(machine, prev, { ...reply, at: prev.deadline - 1 });
              expect("reason" in before && before.reason === "Timeout").toBe(false);

              for (const at of [prev.deadline, prev.deadline + 1]) {
                const [after, cmds] = applyCell<
                  typeof BrainLife.Model.Type,
                  BrainLife.Msg,
                  BrainLife.Command
                >(machine, prev, { ...reply, at });

                const expected = prev.action === "up" ? "failed_up" : "failed_stop";

                if (
                  after._tag !== expected ||
                  !("reason" in after) ||
                  after.reason !== "Timeout" ||
                  after.command !== prev.pending._tag ||
                  cmds.length !== 0
                ) {
                  acceptedExpired.add(
                    `${prev._tag}:${reply._tag}:${at === prev.deadline ? "at" : "after"}`,
                  );
                }

                const [stale, staleCmds] = applyCell(machine, prev, {
                  ...reply,
                  cmd: { ...msg.cmd, id: oldId },
                  at,
                } as BrainLife.Msg);

                expect(stale).toEqual(prev);
                expect(staleCmds).toEqual([]);
              }
            }
          }

          return true;
        },
        { ...options, numRuns: 100 },
      );
      expect([...reached].sort()).toEqual([
        "cleanup",
        "inspect",
        "install",
        "ready",
        "remove",
        "start",
        "stop",
      ]);
      expect(
        [...acceptedExpired].sort(),
        "expired replies must fail without issuing another command",
      ).toEqual([]);
    }),
  );

  it.effect("L2 stop requires confirmed absence, gone children and successful removal", () =>
    Effect.gen(function* () {
      const machine = BrainLife.machine({
        spec: Outside.spec,
        settings: yield* ServiceTest.timing(),
      });
      let removals = 0;
      propertyInvariant(
        machine,
        ctx,
        walks(machine),
        ({ prev, next, msg, cmds }) => {
          const removes = Arr.some(cmds, (cmd) => cmd._tag === "remove");
          const checksChildren = Arr.some(cmds, (cmd) => cmd._tag === "cleanup");
          removals += Number(removes);
          expect(
            !removes ||
              (prev._tag === "checking_children" &&
                msg._tag === "cleanup_ok" &&
                msg.value._tag === "gone"),
          ).toBe(true);
          expect(
            !checksChildren ||
              prev._tag === "checking_children" ||
              ((prev._tag === "inspecting" || prev._tag === "confirming_absence") &&
                msg._tag === "inspect_ok" &&
                msg.value._tag === "absent"),
          ).toBe(true);
          expect(
            next._tag !== "stopped" ||
              prev._tag === "stopped" ||
              (prev._tag === "removing" && msg._tag === "remove_ok"),
          ).toBe(true);

          return true;
        },
        { ...options, numRuns: 200 },
      );
      expect(removals).toBeGreaterThan(0);
    }),
  );
});

it.effect.prop(
  "L10 [secrets] reached Model and saved bytes never copy output-bearing reply fields",
  [Schema.NonEmptyString, Schema.Int],
  ([word, seed]) =>
    Effect.gen(function* () {
      const secret = `sentinel-${word}/+&`;
      // The compiler's ES2023 library has no type for toWellFormed; the pinned Node runs it.
      const encoded = encodeURIComponent(
        (secret as string & { toWellFormed(): string }).toWellFormed(),
      );
      const machine = BrainLife.machine({
        spec: Outside.spec,
        settings: yield* ServiceTest.timing(),
      });
      propertyInvariant(
        machine,
        ctx,
        walks(machine),
        ({ prev, msg }) => {
          const poisoned = {
            ...msg,
            cause: secret,
            stderr: secret,
            url: `${Outside.spec.url}?secret=${encoded}`,
          };
          const [next] = applyCell(machine, prev, poisoned);
          const outputs = [
            JSON.stringify(next),
            JSON.stringify(Schema.encodeSync(BrainLife.Model)(next)),
          ];

          return Arr.every(outputs, (output) =>
            Arr.every(
              [secret, encoded, Str.slice(1, -1)(JSON.stringify(secret))],
              (form) => !Str.includes(form)(output),
            ),
          );
        },
        { seed, numRuns: 1 },
      );
    }),
  { arbitrary: { seed: 119120, runs: 100 } },
);
