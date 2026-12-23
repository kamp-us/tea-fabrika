// The bound of ticket 3856 on the real project host: one SQLite file, and every row a real open writes.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Schedule, Schema } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { Input } from "./programs/Flow.ts";
import { progress } from "./Progress.test-support.ts";
import { depth, lab } from "./ProjectStart.test-support.ts";
import { cut, fields, keyOf, world } from "./RestartOffer.test-support.ts";
import { read } from "./Send.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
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

const cuts = ["after the approval", "after the life began", "after the work was done"] as const;

// Plant: keep the approval in memory.
it.effect.prop(
  "M14 a SQLite file closed after any saved step keeps the one approval, its one pid and the same answers",
  { ...draws, first: Arbitrary.schema(Schema.Literals([0, 1, 2])) },
  ({ first, ...draw }) =>
    Effect.gen(function* () {
      for (const at of [cuts[first]!, cuts[(first + 1) % 3]!]) {
        const state = { hang: false };
        const f = yield* world(draw, {
          file: yield* fileOf,
          work: (n) => (n === cut && state.hang ? Effect.never : Effect.void),
        });
        const failed = yield* f.exhaust;
        f.state.broken = false;
        state.hang = at === "after the life began";
        const began = f.ran.length;
        // With the runner closed, the page still takes the approval and nothing can begin.
        if (at === "after the approval") yield* f.now.at.close;
        yield* f.approve(f.people.member, "r1");
        if (at !== "after the approval")
          yield* until(Effect.sync(() => f.ran.length === began + 1));
        yield* quiet;
        const [row] = yield* f.rows;
        const next = fields(row!)["next"];
        state.hang = false;
        const offer = keyOf(f.actual.id, failed);
        const answer = { _tag: "restarted", human: f.member, next };
        yield* f.reopen();
        expect(yield* f.ask(f.people.owner, "r2", { offer }), at).toMatchObject(answer);
        const done = at === "after the life began" ? 2 : 1;
        yield* until(Effect.sync(() => f.ran.length === began + done));
        yield* quiet;
        yield* f.reopen();
        // Nothing waits any more. The old link still names its own attempt.
        expect(yield* f.ask(f.people.owner, "r3"), at).toMatchObject({ reason: "nothing" });
        expect((yield* f.now.at.project.work(f.actual, 8))._tag, at).toBe("accepted");
        yield* until(Effect.sync(() => f.ran.includes(8)));
        // The request that was cut ran to its end once, and is never run again.
        expect(f.ran.slice(began), at).toEqual(
          at === "after the life began" ? [cut, cut, 8] : [cut, 8],
        );
        expect(yield* f.rows, at).toEqual([row]);
        expect(
          (yield* f.pidsOf("started")).filter((pid) => pid === next),
          at,
        ).toHaveLength(1);
        expect(
          (yield* f.facts).filter((fact) => "approval" in fields(fact)),
          at,
        ).toHaveLength(1);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
