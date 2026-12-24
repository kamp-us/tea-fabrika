import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import {
  type Cause,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Queue,
  Schedule,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { vi } from "vitest";

import { type Binding } from "./Gateway.ts";
import { SendDoor } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { Computer, open, prepare, terminal } from "./node.ts";
import { setupOwner } from "./RoomFlow.test-support.ts";
import { issue, place } from "./Routing.test-support.ts";

const press = (name: string, input?: string): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl: false, meta: false, shift: false },
});

/** The product's own Node terminal. It is given no update stream. */
const screen = Effect.fnUntraced(function* (
  door: SendDoor["Service"],
  shell: Parameters<typeof terminal>[0],
  path: string,
) {
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const frames = yield* Queue.unbounded<string>();
  const log: string[] = [];
  yield* Queue.offer(sizes, { columns: 160, rows: 24 });
  const fiber = yield* terminal(shell, path, Stream.empty).pipe(
    Effect.provideService(SendDoor, door),
    Effect.provideService(
      Terminal.Terminal,
      Terminal.make({
        rows: Effect.succeed(24),
        columns: Effect.succeed(160),
        size: Effect.succeed(sizes),
        readInput: Effect.succeed(keys),
        readLine: Effect.die("no line"),
        display: (frame) =>
          Effect.suspend(() => {
            log.push(...frame.split(/\r?\n/u).slice(0, -1));
            return Effect.asVoid(Queue.offer(frames, frame));
          }),
      }),
    ),
    Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
      canPrompt: true,
      canAnimate: true,
      canColor: false,
    }),
    Effect.forkScoped,
  );
  const see = (part: string) =>
    Effect.raceFirst(
      Effect.gen(function* () {
        for (;;) if ((yield* Queue.take(frames)).includes(part)) return;
      }),
      Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal closed"))),
    ).pipe(
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.die("never shown: " + part + "\n" + log.join("\n")),
      }),
    );
  yield* see("> ");
  const enter = (line: string) => Queue.offerAll(keys, [press("", line), press("return")]);
  return { log, see, enter, keys };
});

/** One project file and one laptop. Each `link` is a fresh project runner with a fresh TLS connection to it. */
const joined = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
    Effect.promise(() => realpath(path)),
  );
  const original = dns.lookup;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
        if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
        Reflect.apply(original, dns, ["127.0.0.1", ...args]);
      }),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const f = yield* setupOwner({ id: 418, word: 9, order: false });
  const file = yield* fileOf;
  const project = open({
    ...f.installed,
    senders: [f.host],
    file,
    authorityHome: yield* scratch,
    shell: f.options,
  });
  yield* Effect.scoped(project);
  yield* seed(file, f.ledger);
  const home = yield* scratch;
  const prepared = yield* prepare(f.project, f.owner, f.device, home);
  let known: Binding | undefined;
  const link = Effect.gen(function* () {
    const runner = yield* project;
    const service = runner.gateway!;
    const binding = (known ??= yield* service.register(prepared));
    const input = JSON.stringify(
      yield* service.setup({ name: "rows", hostname: "mini.local", bind: "127.0.0.1", port: 0 }),
    );
    const laptop = yield* open({
      computer: Computer.cases.personal.make({ project: f.project, place, owner: f.owner }),
      file: join(home, "history.db"),
      programs: [],
      senders: [binding.sender],
    });
    const attached = yield* laptop.attach(binding, []);
    const { remote } = yield* attached.connect(input);
    const s = yield* screen(laptop.fileDoor!, laptop.fabsh({ ...f.options, remote }), f.path);
    // The saved run is the witness that the job worked, read apart from the screen.
    const read = yield* remote.posts.open(f.path);
    const reach = (state: string) =>
      remote.inspect({ read, job: "after" }).pipe(
        Effect.map(({ jobs }) => jobs.some((job) => job.state === state)),
        Effect.orElseSucceed(() => false),
        Effect.repeat({ until: (reached) => reached, schedule: Schedule.spaced("50 millis") }),
        Effect.timeoutOrElse({
          duration: "10 seconds",
          orElse: () => Effect.die("the job never was " + state),
        }),
      );
    return { ...s, reach, runner };
  });
  /** Types a line on the project itself. Nobody types a lookup on the laptop. */
  const tell = Effect.fnUntraced(function* (runner: Effect.Success<typeof project>, line: string) {
    const other = yield* issue(runner.calls!, runner.fabsh(f.options).prompt(f.path));
    expect(yield* issue(runner.calls!, other.line(line))).toMatchObject({
      _tag: "accepted",
    });
  });
  return { f, project, link, tell };
});

it.live(
  "F1 scenario: a joined laptop shows a project job's rows from the product's own follow",
  () =>
    Effect.gen(function* () {
      const { f, link, tell } = yield* joined;
      const s = yield* link;
      yield* s.enter("from /bin use ci");
      yield* s.enter(f.line(7));
      yield* s.reach("idle");
      yield* tell(s.runner, "@after verify");
      yield* s.reach("ended");
      yield* s.see("after    ·  done");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "F4 scenario: rows missed while the laptop was closed and the project restarted print once, in order",
  () =>
    Effect.gen(function* () {
      const { f, project, link, tell } = yield* joined;
      const jobs = (log: readonly string[]) =>
        log.filter((line) => line.includes("after    ·  ")).map((line) => line.split("·  ")[1]);
      const before = yield* Effect.scoped(
        Effect.gen(function* () {
          const s = yield* link;
          yield* s.enter("from /bin use ci");
          yield* s.enter(f.line(7));
          yield* s.reach("idle");
          // An idle job has nothing to say until its first work.
          yield* tell(s.runner, "@after pause");
          yield* s.see("after    ·  running");
          return s.log;
        }),
      );
      // The laptop is closed. A new life of the project does the rest of the work.
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* tell(yield* project, "@after verify");
        }),
      );
      const s = yield* link;
      yield* s.reach("ended");
      yield* s.see("after    ·  done");
      expect(jobs(before)).toEqual(["running"]);
      expect(jobs(s.log)).toEqual(["running", "progress", "done"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plant: show the line only when its job answered.
it.live(
  "T1 scenario: a laptop shows each line its person typed to a job, above the answer and alone when none comes, open and opened again after a restart",
  () =>
    Effect.gen(function* () {
      const { f, link } = yield* joined;
      const quiet = "@after check --commit quiet";
      const note = "@after check --commit note";
      const said = (log: readonly string[]) =>
        log.flatMap((line) => {
          const text = line.trim();
          const typed = [quiet, note].find((one) => text.endsWith(">  " + one));
          return typed ? [typed] : text.endsWith("noted") ? ["noted"] : [];
        });
      const all = [note, "noted", quiet, note, "noted"];
      yield* Effect.scoped(
        Effect.gen(function* () {
          const s = yield* link;
          yield* s.enter("from /bin use ci");
          yield* s.enter(f.line(7));
          yield* s.reach("idle");
          yield* s.enter(note);
          yield* s.see("noted");
          yield* s.enter(quiet);
          // It shows with nothing else to show.
          yield* s.see(">  " + quiet);
          yield* s.enter(note);
          yield* s.see("noted");
          expect(said(s.log)).toEqual(all);
        }),
      );
      const s = yield* link;
      yield* s.see("noted");
      expect(said(s.log)).toEqual(all);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
