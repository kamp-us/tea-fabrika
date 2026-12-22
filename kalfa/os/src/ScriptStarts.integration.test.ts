import { createRequire } from "node:module";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";

import os from "../package.json" with { type: "json" };
import { SendDoor, Tree } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { known, startLines, startsPack, unknown } from "./ScriptStarts.test-support.ts";
import { read } from "./Send.test-support.ts";
import { enter, screen, type } from "./Terminal.test-support.ts";
import type { inTerminal } from "./Terminal.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Shell = Parameters<typeof inTerminal>[0];
type Starts = { readonly read: (closing: boolean) => Effect.Effect<readonly unknown[]> };
/** The installed shell, with its start read closed until the test opens it. */
const gated = (shell: Shell, open: () => boolean): Shell => ({
  prompt: (path) =>
    Effect.map(shell.prompt(path), (prompt) => ({
      ...prompt,
      display: Effect.map(prompt.display, (display) => {
        const { starts } = display as { readonly starts?: Starts };
        if (!starts) return display;
        const gate = (closing: boolean) =>
          Effect.suspend(() => (open() ? starts.read(closing) : Effect.succeed([])));
        return Object.assign({}, display, { starts: { ...starts, read: gate } });
      }),
    })),
});

const limit = 180_000;
/** Where the time goes, over all draws. A run that is out of time fails with it, so a hang does not look like a slow machine. */
const progress = (() => {
  const seconds = (ms: number) => (ms / 1000).toFixed(1) + " s";
  const steps: { readonly draw: number; readonly name: string; readonly at: number }[] = [];
  let draw = 0;
  let report: string | undefined;
  const at = (name: string) => {
    steps.push({ draw, name, at: performance.now() });
  };
  const told = () => {
    const now = performance.now();
    const took = steps.map((step, i) => ({ ...step, ms: (steps[i + 1]?.at ?? now) - step.at }));
    const last = took.at(-1)!;
    const before = Array.from({ length: draw - 1 }, (_, i) =>
      seconds(took.reduce((sum, step) => sum + (step.draw === i + 1 ? step.ms : 0), 0)),
    );
    return [
      `F13 ran out of time in draw ${draw}, ${seconds(last.ms)} into: ${last.name}.`,
      `Draws before it: ${before.join(", ") || "none"}.`,
      "This draw: " +
        took
          .filter((step) => step.draw === draw)
          .map((step) => step.name + " " + seconds(step.ms))
          .join(", "),
    ].join("\n");
  };
  /** Runs one draw. The report comes just before Vitest's own limit, which says nothing. */
  const watch = Effect.fnUntraced(function* <A, E, R>(work: Effect.Effect<A, E, R>) {
    draw++;
    at("load the build");
    const left = limit - 10_000 - (performance.now() - steps[0]!.at);
    // On its own, so work that cannot be stopped cannot hold the report back.
    const running = yield* Effect.forkDetach(work);
    const late = Effect.gen(function* () {
      yield* TestClock.withLive(Effect.sleep(left));
      yield* Effect.forkDetach(Fiber.interrupt(running));
      // Smaller draws of a failed one run after this. They keep the first report.
      return yield* Effect.die(new Error((report ??= told())));
    });
    return yield* Effect.raceFirst(Fiber.join(running), late);
  });
  return { at, watch };
})();

it.effect.prop(
  "F13 the installed terminal prints each saved start with its original limit on SQLite",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const load = createRequire(import.meta.url);
      const built = (name: "." | "./build" | "./node") =>
        load(join(import.meta.dirname, "..", os.publishConfig.exports[name].default));
      const { openWith, terminal }: typeof import("@kalfa/os/node") = built("./node");
      const { Script }: typeof import("@kalfa/os") = built(".");
      const { assemble }: typeof import("@kalfa/os/build") = built("./build");
      // Node and Vitest each have their own program registry. Bind in the host's graph.
      const { Program }: typeof import("@kalfa/program") = load("@kalfa/program");
      progress.at("assemble the pack");
      // The cap itself is drawn from two to six in the laws of ScriptStarts.test.ts. Each use of it here reads
      // the whole saved history again, so two or three show the same: the line has the limit, not what is left.
      const count = 2 + (draw.word % 2);
      const f = yield* setup(draw);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const runtime = { prepare: Script.prepare, assemble, Program };
      const { plan, options, calls, use } = yield* startsPack(
        draw,
        runtime,
        { change: f.change, browser: () => Effect.succeed(tree) },
        count,
      );
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = openWith(
        {
          computer: f.installed.computer,
          senders: f.chain,
          file,
          programs: plan.programs,
          versions: plan.versions,
        },
        (active) => {
          ledger = active.ledger;
          return Effect.context<Tree>();
        },
      );
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      progress.at("open the host");
      yield* session(host);
      yield* seed(file, f.ledger);
      const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
      const rows = (stream: string) => read(ledger!, stream);
      const until = Effect.fnUntraced(function* (done: () => Effect.Effect<boolean, unknown>) {
        for (let turn = 0; turn < 25; turn++) {
          if (yield* done()) return;
          yield* TestClock.adjust(recheck);
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
        }
        return yield* Effect.die("the installed host never got there");
      });
      const saved = (total: number) =>
        until(() => rows("os/steps").pipe(Effect.map((all) => all.length === total)));

      // Spend the whole cap before the prompt may read its starts.
      yield* session(
        Effect.gen(function* () {
          const p = yield* host;
          let open = false;
          const shell = gated(p.fabsh(options), () => open);
          const run = { run: Effect.provideService(SendDoor, sendDoor) };
          const tab = yield* screen(run, shell, f.path, draw.order, {}, undefined, terminal);
          progress.at("start job");
          yield* tab.send(type(use), enter, type("task as job"), enter);
          yield* saved(1);
          progress.at("start next");
          yield* tab.send(type("unlimited as next"), enter);
          yield* saved(2);
          for (let spent = 1; spent <= count; spent++) {
            progress.at(`spend ${spent} of ${count}`);
            yield* tab.send(type("@job fail"), enter);
            yield* until(() => Effect.succeed(calls.length === spent));
          }
          progress.at("print the starts");
          yield* tab.send(type("draft"));
          yield* tab.wake();
          yield* tab.latest;
          expect(startLines(tab.log)).toEqual([]);
          open = true;
          yield* tab.wake();
          yield* until(() => Effect.succeed(!draw.order || startLines(tab.log).length === 2));
          expect(!draw.order || (yield* tab.latest).includes("> draft")).toBe(true);
          yield* tab.end;
          yield* Fiber.join(tab.fiber);
          expect(startLines(tab.log)).toEqual([known("job", count), unknown("next")]);
        }),
      );
      expect(calls).toHaveLength(count);

      // A reopened host keeps the spent cap. A new prompt prints only its own new start.
      progress.at("reopen the host");
      yield* session(
        Effect.gen(function* () {
          const p = yield* host;
          const run = { run: Effect.provideService(SendDoor, sendDoor) };
          const tab = yield* screen(run, p.fabsh(options), f.path, true, {}, undefined, terminal);
          progress.at("start last");
          yield* tab.send(type(use), enter, type("@job fail"), enter);
          yield* tab.send(type("once as last"), enter);
          yield* saved(3);
          progress.at("print the new start");
          yield* tab.wake();
          yield* until(() => Effect.succeed(startLines(tab.log).length === 1));
          yield* tab.end;
          yield* Fiber.join(tab.fiber);
          expect(startLines(tab.log)).toEqual([known("last", 1)]);
          expect(calls).toHaveLength(count);
          const starts = (yield* rows("os/steps")).map((row) => row.body);
          expect(starts).toMatchObject(Array(3).fill({ result: { _tag: "started" } }));
          expect(new Set(starts.map((body) => JSON.stringify(body))).size).toBe(3);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), progress.watch),
  { ...depth, timeout: limit },
);
