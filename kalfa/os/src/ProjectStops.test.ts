import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { depth, lab, nameOf } from "./ProjectStart.test-support.ts";
import { draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const recheck = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck;

// Plants: open the rooms' guard without the saved stops, and the closed project does not open again. Leave its start line check out, and
// the program never acts.
for (const action of actions)
  for (const running of [true, false])
    it.effect.prop(
      `L24 property: ${action}, asked by a person ${running ? "while it runs" : "while the project is closed"}, holds over every reopen and changed start file`,
      draws,
      Effect.fnUntraced(function* (draw) {
        const f = yield* lab(draw, {
          names: ["ci", "board"],
          limited: true,
          own: {
            what: "output",
            by: "timer",
            repeats: true,
            peer: nameOf("ci"),
            child: nameOf("leaf-child"),
          },
        });
        const ledger = yield* f.cut(f.members);
        const outer = yield* Effect.scope;
        const open = Effect.gen(function* () {
          const scope = yield* Scope.fork(outer);
          const project = yield* f.open([f.host], ledger).pipe(Scope.provide(scope));
          return { project, close: Scope.close(scope, Exit.void) };
        });
        const lines = ["summon ci as ci", "summon board as board"];
        const first = yield* open;
        const reports = yield* first.project.deploy(f.file("first", lines));
        const ci = reports.find((r) => r.name === "ci")!.actual!;
        yield* TestClock.adjust(50);
        expect(f.seen.own.length).toBeGreaterThan(0);
        const types = () => Effect.map(f.rowsOf("ci", ledger), (rows) => rows.map((r) => r.type));
        const until = (type: string) =>
          Effect.gen(function* () {
            for (let i = 0; i < 40 && !(yield* types()).includes(type); i++)
              yield* TestClock.adjust(20);
            expect(yield* types()).toContain(type);
          });
        if (!running) yield* first.close;
        const chain = [f.host] as const;
        const { runner } = yield* stamped(Context.make(Ledger, ledger), chain);
        const bound = yield* controls(
          { project: f.project, place: f.computer },
          chain,
          approvals().authority,
        );
        const ask = jobOf(
          { name: ci.name, id: ci.id, room: ci.room, computer: f.computer },
          action,
          "end",
        );
        const answer = yield* bound.forRunner(runner, f.root)(line(ask), "prompt", ask);
        expect(answer._tag).toBe("ending");
        if (running) {
          yield* until("released");
          yield* first.close;
        }
        const files = [
          f.file("first", lines),
          f.file("second", ["summon board as board"]),
          f.file("third", [...lines, "summon board as more"]),
        ];
        let acted = f.seen.own.length;
        for (const [i, file] of files.entries()) {
          const again = yield* open;
          yield* until("released");
          if (i === 0) acted = f.seen.own.length;
          const said = yield* again.project.deploy(file);
          if (i !== 1)
            expect(said.find((r) => r.name === "ci")).toMatchObject({
              actual: { id: ci.id },
              // The first file asked again gets the answer it got before.
              status: i === 0 ? "started" : "stopped",
            });
          yield* TestClock.adjust(recheck);
          yield* TestClock.adjust(recheck);
          yield* again.close;
        }
        const rows = yield* types();
        expect(rows.filter((t) => t === "starting")).toHaveLength(1);
        expect(rows.at(-1)).toBe("released");
        expect(f.seen.own).toHaveLength(acted);
        expect(f.seen.inits.filter((n) => n === "ci")).toHaveLength(1);
        const mine = (yield* f.history(ledger)).filter(
          (row) =>
            !/^os\/(?:startup|code)(?:\/|$)/u.test(row.stream) &&
            JSON.stringify(row.metadata).includes('"_tag":"project"'),
        );
        expect(mine.map((r) => r.stream + " " + r.type).toSorted()).toEqual(
          ["board", "ci", "more"].map((n) => ProcessLedger.streamOf(nameOf(n)) + " starting"),
        );
      }, Effect.scoped),
      depth,
    );
