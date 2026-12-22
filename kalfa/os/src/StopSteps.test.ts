import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Exit, Scope } from "effect";

import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { read } from "./Send.test-support.ts";
import { file, key, lab, name } from "./Startup.test-support.ts";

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
