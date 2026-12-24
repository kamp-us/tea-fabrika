// The histories the three real programs run: a crash in the host, restarts, late answers, and every event.
import { Program, Tool } from "@kalfa/program";
import { Effect, Layer, Result } from "effect";

import { ci, cr, rt } from "./author/shared.ts";
import { type Lives, runLives } from "./run.ts";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);
const id = (text: string) => ({ id: Program.DeliveryId.make(text), metadata: { by: "probe" } });

const bound = (declaration: unknown, implementation: unknown) =>
  Result.getOrThrow(
    Program.bind({ declaration, implementation } as never) as Result.Result<unknown>,
  );

export const ciRun = (implementation: unknown) => {
  const calls: Array<unknown> = [];
  const tokens: Record<string, unknown> = {};
  let broken = 1;
  const serve = (name: string, contract: unknown) => ({
    contract,
    call: (input: { token: unknown; id: string }) =>
      Effect.sync(() => {
        calls.push([name, input]);
        if (input.id === "crash" && broken-- > 0) throw new Error("the host fell over");
        tokens[input.id] = input.token;
      }),
  });
  const layer = Layer.merge(
    Layer.succeed(ci.Observe, serve("observe", ci.observe) as never),
    Layer.succeed(ci.Check, serve("check", ci.check) as never),
  );
  const ask = (name: "observe" | "check", key: string) => () =>
    Program.deliver({ _tag: name, data: { commit: A } }, id(key));
  const answer = (name: string, at: string, value: unknown, key: string) => () =>
    Program.deliver(
      { _tag: name, data: Tool.succeed(tokens[at] as never, value as never) },
      id(key),
    );
  const lives: Lives = [
    [ask("check", "c1"), ask("observe", "o1"), ask("observe", "o1")],
    [
      answer("@checked", "c1", { _tag: "passed", commit: A }, "a1"),
      answer("@observed", "o1", { _tag: "unchecked", commit: A }, "a2"),
    ],
    [ask("check", "crash")],
    [],
    [
      answer("@checked", "crash", { _tag: "failed", why: "lint exit 1" }, "a3"),
      ask("observe", "o2"),
    ],
    [answer("@observed", "o2", { _tag: "canceled", account: null }, "a4")],
  ];
  return runLives(bound(ci.declaration, implementation), [], layer, lives, calls);
};

export const rtRun = (implementation: unknown, last: unknown) => {
  const calls: Array<unknown> = [];
  let broken = 1;
  const layer = Layer.succeed(rt.ReadTicket, {
    contract: rt.read,
    call: (input: unknown) =>
      Effect.sync(() => {
        calls.push(input);
        if (broken-- > 0) throw new Error("the host fell over");
        return last;
      }),
  } as never);
  const wake = () => Program.deliver({ _tag: "@wake", data: {} }, id("w1"));
  return runLives(
    bound(rt.declaration, implementation),
    [{ ticket: 7 }],
    layer,
    [[wake], [], [wake]],
    calls,
  );
};

export const crRun = (implementation: unknown) => {
  const calls: Array<unknown> = [];
  const tokens: Record<string, unknown> = {};
  let broken = 1;
  const layer = Layer.mergeAll(
    Layer.succeed(cr.Publish, {
      contract: cr.publish,
      call: (input: any) =>
        Effect.sync(() => {
          calls.push(["publish", input]);
          if (input.id === "crash" && broken-- > 0) throw new Error("the host fell over");
          tokens[input.id] = input.token;
        }),
    } as never),
    Layer.succeed(cr.Outcome, {
      contract: cr.outcome,
      call: (input: unknown) => Effect.sync(() => (calls.push(["outcome", input]), null)),
    } as never),
    Layer.succeed(cr.Outside, {
      contract: cr.outside,
      call: () =>
        Effect.sync(() => {
          calls.push(["outside"]);
          return {
            repository: "r",
            change: 3,
            sets: [{ patchSet: 9, commit: D, account: "someone" }],
          };
        }),
    } as never),
  );
  const from = { job: "j", turn: "t" };
  const push = (key: string, parent: string) => () =>
    Program.deliver({ _tag: "push", data: { ...from, parent, commits: [C] } }, id(key));
  const answer = (at: string, request: string, value: unknown, key: string) => () =>
    Program.deliver(
      {
        _tag: "@published",
        data: Tool.succeed(tokens[at] as never, { request, answer: value } as never),
      },
      id(key),
    );
  const lives: Lives = [
    [
      push("early", A),
      () =>
        Program.deliver(
          { _tag: "propose", data: { ...from, base: A, title: "x", commits: [B] } },
          id("p1"),
        ),
    ],
    [
      answer(
        "p1",
        "p1",
        { _tag: "pushed", repository: "r", change: 3, patchSet: 1, commit: B, account: "bot" },
        "a1",
      ),
    ],
    [push("stale", A), push("crash", B)],
    [push("busy", B)],
    [
      answer("crash", "crash", { _tag: "moved", expected: B, found: D, head: null }, "a2"),
      () => Program.deliver({ _tag: "@wake", data: {} }, id("w1")),
    ],
  ];
  return runLives(
    bound(cr.declaration, implementation),
    [{ branch: "b", target: "main" }],
    layer,
    lives,
    calls,
  );
};
