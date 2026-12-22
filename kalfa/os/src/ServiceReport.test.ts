import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";

import { version } from "./Pack.test-support.ts";
import { read } from "./Send.test-support.ts";
import { build, drive, type Job } from "./ServiceBinding.test-support.ts";
import { file, key, lab, line, name, stop } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Act = "switch" | "stop" | "start";
/** Every order of up to three acts that a running service allows. A new start follows only a stop, and takes a new id. */
const orders = (length: number, up = true): Act[][] =>
  length === 0
    ? [[]]
    : (up ? (["switch", "stop"] as const) : (["start"] as const)).flatMap((act) =>
        orders(length - 1, act !== "stop").map((rest) => [act, ...rest]),
      );
const every = [1, 2, 3].flatMap((length) => orders(length));

// Plants: look the start up by who holds its name now, or publish the report as the line first read it.
it.effect.prop(
  "R1 property: whatever a service does between its line and the report, the report names that start's own last version, and every later use and reopen works",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const builds = [yield* build(2, true), yield* build(3, true)];
      const f = yield* lab(id, 0, "", false, { builds });
      const w = yield* drive(f);
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      f.state.init = Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      const lines = [
        ...every.map((acts) => ({ acts, early: true })),
        ...orders(3).map((acts) => ({ acts, early: false })),
      ];
      const boards = (order ? lines : lines.toReversed()).map((line, index) => ({
        ...line,
        name: name("board" + index),
      }));
      const summon = (early: boolean) =>
        boards.filter((b) => b.early === early).map((b) => "summon config as " + b.name);
      const deployed = file(
        "deployed",
        [
          "from . use config",
          "from /packs/fabrika use listener",
          ...summon(true),
          line("slow"),
          ...summon(false),
        ].join("\n"),
      );
      const deploy = yield* Effect.forkChild(w.project().deploy(deployed), {
        startImmediately: true,
      });
      // The slow line holds the deploy: the early lines are read, the late ones are not.
      yield* Deferred.await(entered);
      let uses = 0;
      const use = Effect.fnUntraced(function* (board: Job["name"]) {
        const answer = yield* w.project().use(key("use" + uses++), [board]);
        if (answer._tag !== "ready") return yield* Effect.die(answer);
        return answer.starts[0]!;
      });
      const last = new Map<string, string>();
      const reported = new Map<string, string>();
      for (const board of boards) {
        let current = yield* use(board.name);
        reported.set(board.name, current.id);
        let n = 1;
        for (const act of board.acts) {
          if (act === "stop") yield* stop(w.project(), f.root, current);
          else if (act === "start") {
            current = yield* use(board.name);
            n = 1;
            if (!board.early) reported.set(board.name, current.id);
          } else {
            yield* w.change(current, n, (n % 3) + 1);
            n = (n % 3) + 1;
          }
          last.set(current.id, version(n));
        }
      }
      yield* Deferred.succeed(release, undefined);
      const reports = yield* Fiber.join(deploy);
      yield* use(boards[0]!.name);
      for (const { acts, early, name } of boards) {
        const { actual } = reports.find((report) => report.name === name)!;
        const label = [early ? "early" : "late", ...acts].join(" ");
        expect(actual?.id, label).toBe(reported.get(name));
        expect(actual?.version, label).toBe(last.get(actual!.id));
      }
      yield* w.reopen;
      for (const board of boards) expect((yield* use(board.name)).name).toBe(board.name);
      expect(yield* w.project().deploy(deployed)).toEqual(reports);
      const saved = yield* read(f.ledger, "os/startup/deploy");
      expect(saved.map((row) => row.body)).toEqual(reports);
    }).pipe(Effect.scoped),
  depth,
);
