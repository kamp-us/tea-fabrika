import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Context, Effect, Schedule } from "effect";

import { endpoint, type Killed, programOf } from "./killed.test-support.ts";
import { disk, fileOf, loopback, scratch, seed } from "./node.test-support.ts";
import { Computer, open, openWith, prepare } from "./node.ts";
import { setupOwner } from "./RoomFlow.test-support.ts";
import { type Line, share } from "./RoomPrompt.ts";
import { issue, place } from "./Routing.test-support.ts";
import { read } from "./Send.test-support.ts";
import { enter, screen, type } from "./Terminal.test-support.ts";
import { Installed } from "./Up.ts";

const waiting = "sent, waiting for connection · no need to type it again · ci --ticket 7 as t7";
const poll = <A, E, R>(what: string, look: Effect.Effect<A, E, R>, done: (seen: A) => boolean) =>
  look.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("20 millis") }),
    Effect.timeoutOrElse({ duration: "20 seconds", orElse: () => Effect.die("never " + what) }),
  );

// Fixed: a stand-in cannot say how the socket of a killed process closes. The cuts are drawn in `Unanswered.test.ts`.
// Plant: keep saying that an answer is on its way once the receiver lost its connection.
it.live(
  "U14 scenario: the project's process is killed after its receipt, the line says that it waits for the connection, and then its job runs once",
  () =>
    Effect.gen(function* () {
      yield* loopback;
      const f = yield* setupOwner({ id: 7, word: 9, order: false });
      const file = yield* fileOf;
      const authorityHome = yield* scratch;
      const { declaration, program } = programOf(f.registration);
      const { version, room } = f.selected;
      const { computer } = f.installed;
      const senders = [f.host] as const;
      const project = open({
        computer,
        senders,
        file,
        authorityHome,
        programs: [program],
        versions: new Map([[program, version]]),
        shell: { direct: new Map([[f.registration, { room, version, declaration }]]) },
      });
      yield* Effect.scoped(project);
      yield* seed(file, f.ledger);
      const home = yield* scratch;
      const prepared = yield* prepare(f.project, f.owner, f.device, home);
      const { binding, port } = yield* Effect.scoped(
        Effect.gen(function* () {
          const gateway = (yield* project).gateway!;
          const binding = yield* gateway.register(prepared);
          const given = yield* gateway.setup(endpoint(0));
          return { binding, port: Number(new URL(given.address).port) };
        }),
      );
      const start = (held: boolean) =>
        Effect.acquireRelease(
          Effect.promise(async () => {
            const given: Killed = {
              computer,
              senders,
              file,
              authorityHome,
              registration: f.registration,
              room,
              version,
              held,
              port,
            };
            const worker = join(import.meta.dirname, "killed.test-support.ts");
            const child = spawn(process.execPath, [worker, JSON.stringify(given)], {
              stdio: ["ignore", "pipe", "inherit"],
            });
            const closed = once(child, "close");
            const line = await createInterface({ input: child.stdout })
              [Symbol.asyncIterator]()
              .next();
            if (line.done) throw new Error("the project did not start");
            const kill = async () => {
              child.kill("SIGKILL");
              await closed;
            };
            return { input: line.value, kill: Effect.promise(kill) };
          }),
          ({ kill }) => kill,
        );
      const first = yield* start(true);

      let ledger: Ledger["Service"];
      const laptop = yield* openWith(
        {
          computer: Computer.cases.personal.make({ project: f.project, place, owner: f.owner }),
          file: join(home, "history.db"),
          programs: [],
          senders: [binding.sender],
        },
        (opened) => {
          ledger = opened.ledger;
          return Effect.succeed(Context.empty());
        },
      );
      const calls = yield* laptop.attach(binding, []);
      const live: { line: Line } = { line: { _tag: "away" } };
      yield* calls
        .run(first.input, () => Effect.void)
        .pipe(
          Effect.provideService(Installed, {
            connected: (_, link) => {
              live.line = link ? { _tag: "live", link } : { _tag: "away" };
            },
          }),
          Effect.forkScoped,
        );
      yield* poll(
        "connected",
        Effect.sync(() => live.line._tag),
        (tag) => tag === "live",
      );
      const { link } = live.line as Extract<Line, { _tag: "live" }>;
      const exchange = share(() => live.line, yield* Effect.scope);
      const shell = laptop.fabsh({ remote: calls.join({ ...link, exchange }) });
      const run = { run: <A, E, R>(effect: Effect.Effect<A, E, R>) => issue(calls, effect) };
      const shown = yield* screen(run as never, shell, f.path, true, 24);
      const last = Effect.sync(() => stripVTControlCharacters(shown.output.at(-1)!));

      yield* shown.send(type("from /bin use ci"), enter, type("ci --ticket 7 as t7"), enter);
      yield* poll("received", read(ledger!, "os/answers"), (rows) => rows.length === 1);
      yield* first.kill;
      yield* poll("said", last, (frame) => frame.includes(waiting));
      yield* Effect.sleep("2 seconds");
      expect(yield* last).toContain(waiting);
      expect(yield* last).not.toContain(" pending");

      const second = yield* start(false);
      yield* poll("answered", last, (frame) => !frame.includes("sent,"));
      yield* Effect.sleep("2 seconds");
      const rows = shown.log.filter((row) => /t7 +·  running/u.test(row));
      expect(rows).toHaveLength(1);
      expect(yield* last).not.toMatch(/sent,|sending| pending/u);
      // The file belongs to one process at a time.
      yield* second.kill;
      const steps = yield* read(yield* disk(file), "os/steps");
      expect(steps).toMatchObject([{ body: { result: { _tag: "started" } } }]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  90_000,
);
