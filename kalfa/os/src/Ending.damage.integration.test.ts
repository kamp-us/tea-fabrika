import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process } from "@kalfa/program";
import { Effect, ErrorReporter, Exit } from "effect";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { acquire } from "./Computer.ts";
import { actions, job, line } from "./Confirmation.test-support.ts";
import { crashing, type Kind } from "./EndingRestart.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

// A runner locks its file, so the laws use its own connection. The calls pass through unchanged.
const calls = vi.spyOn(DatabaseSync.prototype, "exec");
const connection = () => {
  const db: unknown = calls.mock.contexts.at(-1);
  if (!(db instanceof DatabaseSync)) throw new Error("no open file");
  return db;
};

type Runner = Effect.Success<ReturnType<typeof open>>;
const kinds: readonly Kind[] = ["service", "flow"];

/** One project file with a job and a healthy neighbor. A trigger in the file fails one kind of write. */
const world = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  kind: Kind,
  dies: number,
) {
  const f = yield* fixture(draw);
  const file = yield* fileOf;
  const c = crashing({ kind, waits: [0], dies }, Effect.succeed(false));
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
  const start = Effect.fnUntraced(function* (r: Runner, child: Parameters<Runner["start"]>[1]) {
    const target = { name: child.name, room: "public", id: delivery("start-" + child.name) };
    const answer = yield* r.start(target, child).pipe(Effect.provideService(Door, door));
    return { name: child.name, id: started(answer).id, room: "public", computer: f.computer };
  });
  return {
    c,
    open: open(options),
    connect: Effect.asVoid(acquire(file)),
    job: (r: Runner) => start(r, c.child),
    neighbor: (r: Runner) => start(r, { name: Process.Name.make("other"), program: c.other }),
    send: Effect.fnUntraced(function* (
      r: Runner,
      to: Parameters<Runner["submit"]>[0],
      key: string,
    ) {
      const sent = yield* r
        .submit(to, delivery(key), "boom")
        .pipe(Effect.provideService(SendDoor, sendDoor));
      expect(sent._tag).toBe("accepted");
    }),
    fail: (stream: string, type: string) =>
      connection().exec(
        `CREATE TRIGGER outage BEFORE INSERT ON ledger_entries
         WHEN NEW.stream = '${stream}' AND NEW.type = '${type}'
         BEGIN SELECT RAISE(ABORT, 'outage'); END`,
      ),
    mend: () => connection().exec("DROP TRIGGER outage"),
    body: (stream: string, type: string) =>
      String(
        connection()
          .prepare("SELECT body FROM ledger_entries WHERE stream = ? AND type = ?")
          .get(stream, type)?.["body"],
      ),
    write: (stream: string, type: string, body: string) =>
      connection()
        .prepare("UPDATE ledger_entries SET body = ? WHERE stream = ? AND type = ?")
        .run(body, stream, type),
    types: (stream: string) =>
      connection()
        .prepare("SELECT type FROM ledger_entries WHERE stream = ? ORDER BY position")
        .all(stream)
        .map((row) => row["type"]),
  };
});
const until = (done: () => boolean) =>
  Effect.gen(function* () {
    // Sends hash on the real thread pool here, so each step takes a little real time too. The job
    // has 50 seconds of its own clock, then only real time goes on, for a hash that is late.
    const end = performance.now() + 20_000;
    for (let i = 0; !done() && performance.now() < end; i++) {
      yield* Effect.promise(() => setTimeout(1));
      if (i < 500) yield* TestClock.adjust("100 millis");
    }
    expect(done()).toBe(true);
  });

it.effect.prop(
  "F9 SQLite: an outage as a new life is written fails the open, and never leaves a dead job in an open runner",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const kind of kinds)
        for (const [stream, type] of [
          ["os/lives", "admitted"],
          ["processes/svc", "started"],
        ] as const) {
          const w = yield* world(draw, kind, 1);
          const to = yield* Effect.scoped(
            Effect.gen(function* () {
              const to = yield* Effect.flatMap(w.open, w.job);
              w.fail(stream, type);
              return to;
            }),
          );
          expect(Exit.isFailure(yield* Effect.exit(Effect.scoped(w.open)))).toBe(true);
          yield* Effect.scoped(Effect.map(w.connect, w.mend));
          yield* Effect.scoped(
            Effect.gen(function* () {
              const r = yield* w.open;
              w.c.seen.crashed = Effect.sync(() => w.fail(stream, type));
              yield* w.send(r, to, "work");
              yield* until(() => w.c.seen.runs > 0);
              yield* TestClock.adjust("1 minute");
              w.mend();
              yield* until(() => w.c.seen.runs === 2);
              yield* w.send(r, to, "again");
              yield* until(() => w.c.seen.runs === 3);
            }),
          );
        }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "F9 SQLite: a damaged row holds back only the stop of its own job, and is reported",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const action = actions[draw.word % 2]!;
      for (const kind of kinds)
        for (const damage of ["{}", "no json"]) {
          const w = yield* world(draw, kind, 0);
          const heard: string[] = [];
          yield* Effect.scoped(
            Effect.gen(function* () {
              const r = yield* w.open;
              const to = yield* w.job(r);
              const second = yield* w.neighbor(r);
              const stream = "processes/" + to.name;
              const stop = Effect.fnUntraced(function* (target: typeof to) {
                const ask = job(target, action, "end-" + target.name);
                expect((yield* r.control(line(ask), "prompt", ask))._tag).toBe("ending");
              });
              // Hold the first stop open, so that its row is damaged while work is left.
              w.fail(stream, "released");
              yield* stop(to);
              yield* until(() => w.types(stream).includes("stopping"));
              const kept = w.body(stream, "started");
              w.write(stream, "started", damage);
              w.mend();
              yield* stop(second);
              yield* until(() => w.types("processes/other").at(-1) === "released");
              expect(w.types(stream)).not.toContain("released");
              expect(
                heard.some((text) => text.includes(to.id) && text.includes("os/endings")),
              ).toBe(true);
              w.write(stream, "started", kept);
              yield* until(() => w.types(stream).at(-1) === "released");
            }),
          ).pipe(
            Effect.provide(
              ErrorReporter.layer([
                ErrorReporter.make(({ error }) => {
                  heard.push(error.message);
                }),
              ]),
            ),
          );
        }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
