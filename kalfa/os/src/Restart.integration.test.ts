// The bound of ticket 3856 on the real project host: one SQLite file, and every row a real open writes.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, Effect, Schedule } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { Input } from "./programs/Flow.ts";
import { progress } from "./Progress.test-support.ts";
import { lab } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

// Live: the real host reads its own clock. Plant: take each open's rows on `os/code` for a changed build.
// The two orders run apart, half of the cases each, because most of each case is the pause after the third life.
for (const order of [false, true]) {
  const { at, watch } = progress("M13", 60_000, 2_000);
  it.live.prop(
    `M13 on a real project file, the same build gives a flow that stays broken three lives, however often it opens, order ${order}`,
    { id: draws.id, word: draws.word },
    (drawn) =>
      Effect.gen(function* () {
        const f = yield* lab({ ...drawn, order }, { names: ["ci"] });
        const file = yield* fileOf;
        const { sendDoor } = yield* f.bind([f.guest]);
        let ledger: Ledger["Service"];
        const flow = {
          version: version(7),
          program: Program.supervise(
            Program.make("/bin/flow").pipe(
              Program.inputs(Input, () => Effect.die("receiver failed")),
            ),
            { restart: Schedule.recurs(1) },
          ),
        };
        const open = openWith(
          {
            file,
            flow,
            recover: [20, 20, 20],
            computer: { _tag: "project", project: f.project, place: f.computer },
            senders: [f.guest],
            programs: [],
            startup: { installation: f.installation, grants: () => true },
          },
          (host) => {
            ledger = host.ledger;
            return Effect.succeed(Context.empty());
          },
        );
        at("fill the project");
        yield* Effect.scoped(open);
        yield* seed(file, f.ledger);
        for (const n of [1, 2, 3])
          yield* Effect.gen(function* () {
            at("open " + n);
            const p = yield* open;
            expect(p.startup, "the start file writes a row of its own").toBeDefined();
            const rows = Effect.map(read(ledger!, "os/restarts"), (all) => all.length);
            if (n === 1) {
              at("the three lives");
              const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
              status(yield* prompt.line("from /packs/sample use ci"), "local");
              status(yield* prompt.line("ci as job"), "accepted");
              for (let left = 600; left > 0 && (yield* rows) < 3; left--) yield* Effect.sleep(10);
            }
            at("the pause after open " + n);
            // Longer than all three waits, so a fourth life would have come.
            yield* Effect.sleep(500);
            expect(yield* rows).toBe(3);
            const loads = (yield* read(ledger!, "os/code")).filter(
              (row) => row.type === "code.loaded",
            );
            const versions = loads
              .map(({ body }) => body as { registration: string; version: string })
              .flatMap((row) => (row.registration === "/bin/runner" ? [row.version] : []));
            expect(new Set(versions).size, "each open writes two builds").toBe(2);
          }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), watch),
    { arbitrary: { runs: runsFor({ fast: 3, full: 15 }) }, timeout: 60_000 },
  );
}
