import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process } from "@kalfa/program";
import { Deferred, Effect } from "effect";
import { TestClock } from "effect/testing";

import { actions, job, line } from "./Confirmation.test-support.ts";
import { admitted, crashing, type Kind } from "./EndingRestart.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

const kinds: readonly Kind[] = ["service", "flow"];
it.effect.prop(
  "F9 SQLite ends a live job owed a restart, then a healthy one, before the runner reopens",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const action = actions[draw.word % 2]!;
      for (const kind of kinds) {
        const f = yield* fixture(draw);
        const file = yield* fileOf;
        let decided = false;
        // A crash loop with no wait races the decision. A long wait leaves the restart owed.
        const waits = Array.from({ length: 30 }, () => (draw.order ? 5000 : 0));
        const c = crashing(
          { kind, waits, dies: Infinity },
          Effect.sync(() => decided),
        );
        const crashed = yield* Deferred.make<void>();
        c.seen.crashed = Effect.asVoid(Deferred.succeed(crashed, undefined));
        const options = {
          file,
          programs: [c.worker, c.other],
          versions: c.versions,
          senders: [f.guest],
          computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
        } as const;
        yield* Effect.scoped(open(options));
        yield* seed(file, f.ledger);
        const { door, sendDoor } = yield* f.bind(options.senders);
        const room = "public";
        const { to, runs, second } = yield* Effect.scoped(
          Effect.gen(function* () {
            const r = yield* open(options);
            const start = Effect.fnUntraced(function* (child: Parameters<typeof r.start>[1]) {
              const { name } = child;
              const answer = yield* r
                .start({ name, room, id: delivery("start-" + name) }, child)
                .pipe(Effect.provideService(Door, door));
              return { name, id: started(answer).id, room, computer: f.computer };
            });
            const to = yield* start(c.child);
            const second = yield* start({ name: Process.Name.make("other"), program: c.other });
            const sent = yield* r
              .submit(to, delivery("work"), "boom")
              .pipe(Effect.provideService(SendDoor, sendDoor));
            expect(sent._tag).toBe("accepted");
            yield* Deferred.await(crashed);
            for (const target of [to, second]) {
              const ask = job(target, action, "end-" + target.name);
              const answer = yield* r.control(line(ask), "prompt", ask);
              expect(answer._tag).toBe("ending");
              decided = true;
              const last = yield* Effect.repeat(
                Effect.andThen(
                  Effect.andThen(TestClock.adjust("100 millis"), Effect.yieldNow),
                  r.control(line(ask), "prompt", ask),
                ),
                { until: (a) => a._tag === "ended", times: 500 },
              );
              expect(last).toEqual({ ...answer, _tag: "ended" });
            }
            expect(c.seen.after).toBeLessThanOrEqual(1);
            return { to, second, runs: c.seen.runs };
          }),
        );
        const saved = Effect.scoped(
          Effect.gen(function* () {
            const db = yield* disk(file);
            const rows = yield* read(db, "processes/" + to.name);
            const stopping = rows.find((row) => row.type === "stopping")!;
            for (const row of rows.filter((row) => row.type === "started"))
              expect(row.position).toBeLessThan(stopping.position);
            expect(rows.filter((row) => row.type === "exited").at(-1)).toMatchObject({
              body: { reason: { _tag: "defect", class: "Error" } },
            });
            // Each step that ran belongs to a life saved before the decision.
            expect((yield* admitted(db, to.id)).length).toBeGreaterThanOrEqual(runs);
            const other = yield* read(db, "processes/" + second.name);
            for (const last of [rows.at(-1), other.at(-1)]) expect(last?.type).toBe("released");
            return { rows, other };
          }),
        );
        const before = yield* saved;
        yield* Effect.scoped(Effect.andThen(open(options), TestClock.adjust("1 minute")));
        expect(yield* saved).toEqual(before);
        expect(c.seen.runs).toBe(runs);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
