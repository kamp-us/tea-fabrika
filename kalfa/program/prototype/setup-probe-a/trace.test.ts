// V1: the three real programs in every form, on the same history, with restarts. Compared with the pack's own implementation.
import { writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Program, Tool } from "@kalfa/program";
import { Effect, Layer, Result, Schema } from "effect";

import * as each from "./author/each.ts";
import * as given from "./author/given.ts";
import * as names from "./author/names.ts";
import * as of from "./author/of.ts";
import { ci, cr, rt } from "./author/shared.ts";
import * as table from "./author/table.ts";
import * as today from "./author/today.ts";
import * as yielded from "./author/yield.ts";
import { type Lives, runLives } from "./run.ts";

const forms = {
  pack: { ci: ci.implementation, read_ticket: rt.implementation, changerequest: cr.implementation },
  "pack again": {
    ci: ci.implementation,
    read_ticket: rt.implementation,
    changerequest: cr.implementation,
  },
  today,
  of,
  names,
  table,
  given,
  each,
  yield: yielded,
} as const;
const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);
const id = (text: string) => ({ id: Program.DeliveryId.make(text), metadata: { by: "probe" } });

const bound = (declaration: unknown, implementation: unknown) =>
  Result.getOrThrow(
    Program.bind({ declaration, implementation } as never) as Result.Result<unknown>,
  );

const ciRun = (implementation: unknown) => {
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

const rtRun = (implementation: unknown, last: unknown) => {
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

const crRun = (implementation: unknown) => {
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

it.effect("V1 the three programs give the pack's own trace in every form", () =>
  Effect.gen(function* () {
    const found = {
      _tag: "found",
      brief: Schema.decodeUnknownSync(rt.brief)({
        ticket: 7,
        revision: 1,
        author: { _tag: "human", id: "u" },
        title: "t",
        titleVersion: 1,
        body: "",
        bodyVersion: 1,
        criteria: [],
        status: "triage",
        assignmentVersion: 1,
        links: [],
      }),
    };
    const kept: Record<string, unknown> = {};
    const want: Record<string, string> = {};
    for (const [form, made] of Object.entries(forms)) {
      const runs = {
        ci: yield* ciRun(made.ci),
        "read_ticket found": yield* rtRun(made.read_ticket, found),
        "read_ticket missing": yield* rtRun(made.read_ticket, {
          _tag: "missing",
          why: "No local ticket",
        }),
        "read_ticket failed": yield* rtRun(made.read_ticket, { _tag: "failed", reason: "denied" }),
        changerequest: yield* crRun(made.changerequest),
      };
      for (const [name, run] of Object.entries(runs)) {
        if (form === "pack") {
          want[name] = run.text;
          kept[name] = { ...run, text: undefined };
        }
        if (run.text !== want[name]) {
          let at = 0;
          while (run.text[at] === want[name]![at]) at++;
          console.log(
            "DIFF",
            form,
            name,
            want[name]!.slice(at - 90, at + 60),
            "<<>>",
            run.text.slice(at - 20, at + 60),
          );
        }
        expect.soft(run.text === want[name], `${form} ${name}`).toBe(true);
        if (form === "pack")
          console.log(
            name,
            "| exits",
            run.exits.join(" / "),
            "| shown",
            run.shown.length,
            "| calls",
            run.calls.length,
            "| records",
            run.saved.length,
            "| reported",
            run.reported.join(" / "),
          );
      }
    }
    writeFileSync(new URL("./trace.json", import.meta.url), JSON.stringify(kept, null, 1) + "\n");
  }),
);
