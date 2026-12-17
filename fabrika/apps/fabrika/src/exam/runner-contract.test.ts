// P8, fabrika/. Real P11/P12 regressions: p22's refusals, where a fresh input the runner or program
// refuses changes nothing. The runner contract laws run in four files by law group (ticket 2814):
// refusals (this file), replay, crash and delivery. All four share runner-contract.test-support.ts.
// Source: fabrika/packages/libfabrika/src/app/runner.test.ts at 9b48d622b5d4.
import { expect, it } from "@effect/vitest";
import { stepper, type Incoming, type ProgramRunner, type Refusal } from "@kampus/libfabrika";
import { Writer } from "@kampus/libfabrika/access/SessionManager";
import { Arbitrary, Array as Arr, Cause, Effect, Exit, Result } from "effect";

import {
  BAD,
  BadMsgCases,
  badInput,
  empty,
  failedAs,
  fresh,
  id,
  incoming,
  makeProgram,
  opts,
  patches,
  RefusalCases,
  Tag,
  text,
  unchanged,
  world,
  type World,
  writer,
} from "./runner-contract.test-support.ts";

const refusal = (actual: unknown, want: Refusal) =>
  expect(actual).toEqual({ _tag: "refused", ...want });

it.effect.prop(
  "p22: program refusal keeps reason/now/most without append, view, patch or Cmd",
  { c: RefusalCases },
  ({ c }) =>
    Effect.gen(function* () {
      const { body, ...want } = c;
      const w = yield* world(makeProgram(() => want));
      const runner = yield* w.runner();
      const before = yield* runner.open("watcher-1");
      yield* runner.open("watcher-2");
      w.updates.length = 0;
      refusal(yield* runner.msg(incoming(1, body, 0, true)), want);
      unchanged(before, yield* runner.open("watcher-1"));
      expect(yield* w.rows()).toEqual([]);
      expect(Arr.filter(w.updates, (u) => u.type === "patch")).toEqual([]);
      expect(w.calls).toEqual([]);
    }),
  opts,
);

it.prop(
  "p22: malformed fresh shapes are bad_msg; plants cannot replace program refusal",
  { c: RefusalCases },
  ({ c }) => {
    const { body, ...want } = c;
    const pure = Result.getOrThrow(stepper(makeProgram(() => want)));
    refusal(pure.step(empty, { ...Tag.cases.save.make({}), body: 17 }), { reason: "bad_msg" });
    refusal(pure.step(empty, { ...Tag.cases.save.make({}), body, base: 0, work: false }), want);
    expect(() => refusal({ _tag: "refused", reason: `${want.reason}!` }, want)).toThrow();
  },
  opts,
);

type Runner = typeof ProgramRunner.Service;

// p22: a bad fresh shape returns bad_msg, writes no accepted input, changes no view, publishes no patch, runs no Cmd.
const freshBadMsg = Effect.fnUntraced(function* (
  w: World,
  runner: Runner,
  send: (i: Incoming) => Effect.Effect<unknown, unknown>,
  i: Incoming,
  // The view just before this input, read by the caller.
  before: unknown,
) {
  refusal(yield* send(i), { reason: "bad_msg" });
  expect(yield* w.rows()).toEqual([]);
  expect(patches(w)).toEqual([]);
  expect(w.calls).toEqual([]);
  expect(w.receipts()).toEqual([]);
  const after = (yield* runner.open("watcher-1")).view;
  unchanged(before, after);

  // The next input's "before": nothing runs between this read and that input.
  return after;
});

it.effect.prop(
  "p22: every malformed or disallowed fresh input through runner.msg is bad_msg and changes nothing",
  { c: BadMsgCases },
  ({ c }) =>
    Effect.gen(function* () {
      const w = yield* world(makeProgram(() => null));
      const runner = yield* w.runner();
      let view: unknown = (yield* runner.open("watcher-1")).view;
      w.updates.length = 0;

      for (const [n, kind] of BAD.entries()) {
        view = yield* freshBadMsg(
          w,
          runner,
          (i) => runner.msg(i),
          fresh(n + 1, badInput(c, kind)),
          view,
        );
      }

      // Clean control: the person-only port is real; a person's own guard input is accepted, appended and run.
      const person = Writer.cases.person.make({ key: "SHA256:exam-person", for: writer.for });
      expect(
        yield* runner.msg(fresh(BAD.length + 1, badInput(c, "person_only"), person)),
      ).toMatchObject({
        _tag: "accepted",
      });
      expect((yield* w.rows())[0]).toMatchObject({ id: id("letter", BAD.length + 1) });
      expect(w.calls).toEqual(["append", "cmd"]);
    }),
  opts,
);

it.effect.prop(
  "checker plants: a runner that appends, publishes or runs a Cmd on a bad fresh input fails the p22 law",
  { c: BadMsgCases },
  ({ c }) =>
    Effect.gen(function* () {
      const w = yield* world(makeProgram(() => null));
      const runner = yield* w.runner();
      const view = (yield* runner.open("watcher-1")).view;
      w.updates.length = 0;

      const planted = (i: Incoming) =>
        c.plant === "append"
          ? w.append(i).pipe(Effect.andThen(runner.msg(i)))
          : Effect.sync(() => {
              if (c.plant === "publish") {
                w.updates.push({ type: "patch", base: 0, rev: 1, patch: [] });
              } else {
                w.calls.push("cmd");
              }
            }).pipe(Effect.andThen(runner.msg(i)));

      const exit = yield* Effect.exit(
        freshBadMsg(w, runner, planted, fresh(1, badInput(c, c.on)), view),
      );
      expect(Exit.isFailure(exit)).toBe(true);

      if (Exit.isFailure(exit)) {
        // The refusal still reads bad_msg; the law fails on the planted row, patch or Cmd.
        expect(Cause.pretty(exit.cause)).toContain("to deeply equal []");
      }
    }),
  opts,
);

it.effect.prop(
  "p22: a successful fresh step cannot install or run before append succeeds",
  { body: Arbitrary.schema(text(4096)) },
  ({ body }) =>
    Effect.gen(function* () {
      const w = yield* world(makeProgram(() => null));

      const runner = yield* w.runner(),
        before = yield* runner.open("watcher");

      w.updates.length = 0;
      w.block();
      refusal(yield* runner.msg(incoming(1, body, 0, true)), { reason: "seen_ahead" });
      unchanged(before, yield* runner.open("watcher"));
      expect(yield* w.rows()).toEqual([]);
      expect(Arr.filter(w.updates, (u) => u.type === "patch")).toEqual([]);
      expect(w.calls).toEqual(["append"]);
    }),
  opts,
);

it.prop(
  "checker controls: append-first, patch, Cmd, changed refusal and swallowed throw plants fail",
  { c: RefusalCases },
  ({ c }) => {
    const { body, ...want } = c;
    refusal({ _tag: "refused", ...want }, want);
    unchanged(
      { log: [], model: empty, patches: [], cmds: [] },
      { log: [], model: empty, patches: [], cmds: [] },
    );

    for (const part of ["log", "patches", "cmds"] as const) {
      expect(() => unchanged({ [part]: [] }, { [part]: ["planted"] })).toThrow();
    }

    expect(() => refusal({ _tag: "refused", reason: "bad_msg", now: 4097 }, want)).toThrow();
    expect(() => failedAs(Exit.succeed({ _tag: "refused", reason: "step" }), "step")).toThrow();
    expect(() => unchanged({ body, version: 1 }, empty)).toThrow();
  },
  opts,
);
