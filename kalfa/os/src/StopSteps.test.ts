import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";

import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { read, wrap } from "./Send.test-support.ts";
import { lab as startLab, until as eventually } from "./StartActs.test-support.ts";
import { file, key, lab, name } from "./Startup.test-support.ts";
import { openStartup, StartupHost } from "./startup.ts";
import { depth, draws } from "./Tree.test-support.ts";

const source = [
  "from /packs/fabrika/tickets/providers use local",
  "from /packs/fabrika use sync_tickets",
  "summon local as board",
  "summon sync_tickets with { provider: @board } as mine",
].join("\n");

// Plants: take os/children from the project's own streams, and no step starts. Open the project without its saved stops, and it does not
// open again.
for (const action of actions)
  for (const running of [true, false])
    it.live(
      `F20 a start file line: ${action} ${running ? "while it runs" : "while the project is closed"} ends the steps of its script, and the service it uses stays up`,
      () =>
        Effect.gen(function* () {
          const f = yield* lab(21, 0, "script");
          const outer = yield* Effect.scope;
          const open = Effect.gen(function* () {
            const scope = yield* Scope.fork(outer);
            const project = yield* f.open.pipe(Scope.provide(scope));
            return { project, close: Scope.close(scope, Exit.void) };
          });
          const first = yield* open;
          const reports = yield* first.project.deploy(file("start", source));
          const job = reports.find((report) => report.name === "mine")!.actual!;
          const { runner, submit } = yield* f.controller;
          const types = (process: string) =>
            Effect.map(read(f.ledger, ProcessLedger.streamOf(name(process))), (rows) =>
              rows.map((row) => row.type),
            );
          const until = Effect.fnUntraced(function* (process: string, type: string) {
            for (let i = 0; i < 200 && !(yield* types(process)).includes(type); i++)
              yield* Effect.sleep(20);
            expect(yield* types(process)).toContain(type);
          });
          const step = "flow/" + job.id + "/0";
          yield* runner.append("inbox/mine", key("wake"), {
            type: "message",
            body: { _tag: "@wake" },
          });
          yield* until(step, "started");
          const to = {
            name: name("mine"),
            id: job.id,
            room: job.room,
            computer: f.host.computer.place,
          };
          const ask = jobOf(to, action, "end");
          if (!running) yield* first.close;
          expect((yield* submit(line(ask), "prompt", ask))._tag).toBe("ending");
          if (running) {
            yield* until("mine", "released");
            yield* first.close;
          }
          yield* open;
          yield* until("mine", "released");
          for (const process of ["mine", step]) {
            const rows = yield* types(process);
            expect(rows.at(-1)).toBe("released");
            expect(rows.filter((type) => type === "started")).toHaveLength(1);
          }
          expect((yield* types("board")).at(-1)).toBe("started");
        }).pipe(Effect.scoped),
    );

// Plant: do not index the saved steps when the project opens, and the question names no step.
for (const action of actions)
  it.live(
    `F20 ${action} names and ends a step that an earlier version of a start file project started`,
    () =>
      Effect.gen(function* () {
        const f = yield* lab(21, 0, "script");
        const outer = yield* Effect.scope;
        const scope = yield* Scope.fork(outer);
        // An earlier version saved the steps and no index of them.
        const earlier = StartupHost.of({
          ...f.host,
          ledger: wrap(f.ledger, (tx) => ({
            ...tx,
            append: (stream, entry, value) =>
              stream === "os/children"
                ? tx.append("test/dropped", entry, value)
                : tx.append(stream, entry, value),
          })),
        });
        const first = yield* openStartup.pipe(
          Effect.provideService(StartupHost, earlier),
          Scope.provide(scope),
        );
        const reports = yield* first.deploy(file("start", source));
        const job = reports.find((report) => report.name === "mine")!.actual!;
        const { runner, submit } = yield* f.controller;
        const step = "flow/" + job.id + "/0";
        const rows = (process: string) => read(f.ledger, ProcessLedger.streamOf(name(process)));
        const has = (process: string, type: string) =>
          eventually(Effect.map(rows(process), (all) => all.some((row) => row.type === type)));
        yield* runner.append("inbox/mine", key("wake"), {
          type: "message",
          body: { _tag: "@wake" },
        });
        yield* has(step, "started");
        expect(yield* read(f.ledger, "os/children")).toEqual([]);
        yield* Scope.close(scope, Exit.void);
        yield* f.open;
        const { place } = f.host.computer;
        const to = { name: name("mine"), id: job.id, room: job.room, computer: place };
        const ask = jobOf(to, action, "ask", { _tag: "ask" });
        expect(yield* submit(line(ask), "prompt", ask)).toMatchObject({
          question: { details: expect.arrayContaining(["Step " + step]) },
        });
        const yes = jobOf(to, action, "yes");
        expect((yield* submit(line(yes), "prompt", yes))._tag).toBe("ending");
        const [ending] = yield* read(f.ledger, "os/endings");
        expect(ending).toMatchObject({ body: { choice: { owned: [{ name: step }] } } });
        for (const process of ["mine", step]) {
          yield* has(process, "released");
          const types = (yield* rows(process)).map((row) => row.type);
          expect(types).toContain("stopping");
          expect(types.at(-1)).toBe("released");
        }
      }).pipe(Effect.scoped),
  );

// Plant: open the project without its saved stops, and the closed one does not open again.
for (const action of actions)
  it.effect.prop(
    `F9 a start file job owed a restart starts no life after ${action}, saved while the project is open or closed`,
    draws,
    (draw) =>
      Effect.forEach(
        [true, false],
        (running) =>
          Effect.gen(function* () {
            // Its timer's step dies after a second, and the next life waits for a minute.
            const f = yield* startLab(draw, [60]);
            const outer = yield* Effect.scope;
            const scope = yield* Scope.fork(outer);
            const project = yield* f.open.pipe(Scope.provide(scope));
            const start = (yield* f.deploy(project, "first", { crasher: "crash" })).get(
              name("crasher"),
            )!;
            const rows = f.rows(ProcessLedger.streamOf(name("crasher")));
            const has = (type: string) =>
              eventually(Effect.map(rows, (all) => all.some((row) => row.type === type)));
            yield* TestClock.adjust("1 second");
            yield* has("owed");
            expect((yield* rows).at(-1)?.type).toBe("owed");
            if (!running) yield* Scope.close(scope, Exit.void);
            const { place } = f.computer;
            const bound = yield* controls(f.computer, [f.host], approvals().authority);
            const to = { name: name("crasher"), id: start.id, room: start.room, computer: place };
            const ask = jobOf(to, action, "end");
            const answer = yield* bound.forRunner(f.owner.runner, f.root)(line(ask), "prompt", ask);
            expect(answer._tag).toBe("ending");
            if (running) {
              yield* has("released");
              yield* Scope.close(scope, Exit.void);
            }
            yield* f.open;
            yield* has("released");
            yield* TestClock.adjust("2 minutes");
            yield* Effect.repeat(Effect.yieldNow, { times: 200 });
            const all = (yield* rows).map((row) => row.type);
            expect(all.at(-1)).toBe("released");
            expect(all.filter((type) => type === "started")).toHaveLength(1);
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    depth,
  );
