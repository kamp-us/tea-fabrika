// The suite root's sweep (`suite-root.sweep.ts`), on real processes. Main Vitest calls `sweep` on
// its `exit` and as its teardown: it ends every child process a fixture noted, then removes the root.
// Here the law makes a root with the real `setup` and a stub project, notes real children in it and
// calls `sweep` itself; the path through main Vitest's signal handler is held by L16's pinned laws
// (`resources.laws.visual.test.ts`).
//
// Each child runs under a small `sh` that waits for it, so the shell, not this process, reaps it while
// `sweep` blocks this one, and the shell's exit status says how the child ended.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Array as Arr, Effect, Exit, Fiber, Option, Schema, Stream } from "effect";

import setup from "./suite-root.global-setup.ts";
import { sweep } from "./suite-root.sweep.ts";
import { SuiteRoot } from "./suite-root.test-support.ts";

const SEED = 119120;

/** How long the law's sweep waits after SIGTERM: short, so a child that ignores it costs a second. */
const GRACE = 1_000;

/** What a child does on SIGTERM: end (Node's default), ignore it, or write into the root and then end. */
const Kind = Schema.Literals(["ends", "ignores", "writes"]);

type Kind = typeof Kind.Type;

const Case = Schema.Struct({
  folders: Schema.Array(Schema.Literals(["fw.", "fh.", "e."])).check(Schema.isMaxLength(3)),
  children: Schema.Array(Schema.Struct({ kind: Kind, forgotten: Schema.Boolean })).check(
    Schema.isMaxLength(2),
  ),
});

type Case = typeof Case.Type;

const PINNED: ReadonlyArray<Case> = [
  // pinned (g): a child that writes into the root on SIGTERM. If the root went first, it comes back.
  { folders: ["fw."], children: [{ kind: "writes", forgotten: false }] },
  // pinned: a child that ignores SIGTERM, beside a forgotten one the sweep must leave alone.
  {
    folders: [],
    children: [
      { kind: "ignores", forgotten: false },
      { kind: "ends", forgotten: true },
    ],
  },
];

const CHILD = `const { mkdirSync, writeFileSync } = require("node:fs");
const [kind, late] = process.argv.slice(1);
if (kind === "ignores") process.on("SIGTERM", () => {});
if (kind === "writes") process.on("SIGTERM", () => {
  mkdirSync(late, { recursive: true });
  writeFileSync(late + "/note", "late");
  process.exit(0);
});
setInterval(() => {}, 1000);
process.stdout.write("ready\\n");`;

const SIGNALS = new Map(
  Arr.map(Object.entries(constants.signals), ([name, n]) => [n, name] as const),
);

/** How a child ended, read from its shell's status: a signal's name, or its exit code. */
const ending = (code: number | null) =>
  code !== null && code > 128 ? (SIGNALS.get(code - 128) ?? code) : code;

const EXPECTED: Record<Kind, string | number> = { ends: "SIGTERM", ignores: "SIGKILL", writes: 0 };

/** One child under its shell, ready once it has set its SIGTERM handler; killed by the scope if it
 *  is still running when the case ends. */
const child = (kind: Kind, late: string) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly pid: number; readonly shell: ReturnType<typeof spawn> }>(
      (resume) => {
        const shell = spawn(
          "sh",
          [
            "-c",
            '"$0" -e "$1" "$2" "$3" & echo "$!"; wait "$!"',
            process.execPath,
            CHILD,
            kind,
            late,
          ],
          { stdio: ["ignore", "pipe", "ignore"] },
        );
        let out = "";
        shell.stdout.on("data", (b: Buffer) => {
          out += b.toString();
          const lines = out.split("\n");
          const pid = Arr.findFirst(lines, (line) => /^\d+$/.test(line));

          if (pid._tag === "Some" && lines.includes("ready")) {
            resume(Effect.succeed({ pid: Number(pid.value), shell }));
          }
        });
      },
    ),
    ({ pid, shell }) =>
      Effect.sync(() => {
        if (shell.exitCode === null && shell.signalCode === null) {
          process.kill(pid, "SIGKILL");
        }
      }),
  );

/** The shell's exit, once it comes: how its child ended. */
const exited = (shell: ReturnType<typeof spawn>) =>
  Effect.callback<string | number | null>((resume) => {
    if (shell.exitCode !== null) {
      return resume(Effect.succeed(ending(shell.exitCode)));
    }

    shell.once("exit", (code) => resume(Effect.succeed(ending(code))));
  });

/** A suite root made by the real `setup`, given a stub project that keeps what it is provided. The
 *  scope runs its teardown, then removes the root if a planted break left it. */
const scratch = Effect.acquireRelease(
  Effect.gen(function* () {
    const provided: Array<unknown> = [];
    const before = process.listenerCount("exit");
    const teardown = setup({ provide: (_key, value) => provided.push(value) });
    const root = yield* SuiteRoot.from(provided[0]);

    return { root, path: root.path, teardown, before };
  }),
  ({ path, teardown }) =>
    Effect.sync(() => {
      teardown();
      rmSync(path, { recursive: true, force: true });
    }),
);

const one = (c: Case) =>
  Effect.scoped(
    Effect.gen(function* () {
      const { root, path } = yield* scratch;
      const folders = yield* Effect.forEach(c.folders, (prefix) => root.folder(prefix));
      expect(
        Arr.every(folders, (folder) => folder.startsWith(`${path}/`) && existsSync(folder)),
      ).toBe(true);

      const children = yield* Effect.forEach(c.children, ({ kind, forgotten }) =>
        Effect.gen(function* () {
          const started = yield* child(kind, join(path, "late", "deep"));
          yield* root.note(started.pid);

          if (forgotten) {
            yield* root.forget(started.pid);
          }

          return { kind, forgotten, ...started };
        }),
      );

      sweep(path, GRACE);
      expect(
        existsSync(path),
        "the sweep removed the root, and nothing a child wrote on its way out",
      ).toBe(false);
      expect(() => sweep(path, GRACE), "a second sweep does not throw").not.toThrow();
      expect(existsSync(path), "a second sweep changes nothing").toBe(false);
      const late = yield* Effect.exit(root.note(424_242));
      expect(Exit.isFailure(late), "a note after the sweep fails").toBe(true);
      expect(existsSync(path), "a note after the sweep does not bring the root back").toBe(false);

      for (const { kind, shell } of Arr.filter(children, (c) => !c.forgotten)) {
        expect(
          yield* exited(shell).pipe(Effect.timeout("5 seconds")),
          `a noted child that ${kind} on SIGTERM`,
        ).toBe(EXPECTED[kind]);
      }

      for (const { shell } of Arr.filter(children, (c) => c.forgotten)) {
        expect(
          yield* exited(shell).pipe(Effect.timeoutOption("500 millis")),
          "a forgotten child was not signaled: it still runs",
        ).toEqual(Option.none());
      }
    }),
  );

it.live.prop(
  "R1, R2: a sweep ends every noted child (SIGTERM, then SIGKILL for one that ignores it) before it removes the root, leaves a forgotten one alone, and neither a second sweep nor a late note changes anything",
  { generated: Case },
  ({ generated }) => Effect.forEach([...PINNED, generated], one, { discard: true }),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 3, full: 10 }) } },
);

it.live(
  "R4 scenario: at a plain end, the teardown removes the suite root and takes main's exit listener off",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { path, teardown, before } = yield* scratch;
        expect(existsSync(path), "setup made the root").toBe(true);
        expect(process.listenerCount("exit"), "setup put one exit listener on").toBe(before + 1);
        teardown();
        expect(existsSync(path), "the teardown removed the root").toBe(false);
        expect(process.listenerCount("exit"), "the teardown took its exit listener off").toBe(
          before,
        );
      }),
    ),
);

/** How the child ends on SIGTERM: its note was still there when the stop reached it, or already gone. */
const STOPPED = { noted: 42, forgotten: 43 } as const;

/** A child that says its own pid, then runs until SIGTERM. Its exit code says whether the root still
 *  held its note when the stop came. */
const NOTED = `const { existsSync } = require("node:fs");
const note = process.argv[1] + "/pids/" + process.pid;
process.on("SIGTERM", () => process.exit(existsSync(note) ? ${STOPPED.noted} : ${STOPPED.forgotten}));
process.stdout.write(process.pid + "\\n");
setInterval(() => {}, 1000);`;

const running = (pid: number) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

it.live(
  "R7 scenario: a real child started by SuiteRoot.spawn is noted by its own OS pid while it runs; the scope's close stops it with SIGTERM while the note is still there, then drops the note",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { root, path } = yield* scratch;
        const pids = () => readdirSync(join(path, "pids"));

        const { pid, said, ended } = yield* Effect.scoped(
          Effect.gen(function* () {
            const child = yield* root.spawn(process.execPath, ["-e", NOTED, path]);
            // Watched from the outer scope, so its exit is read after this scope has stopped it.
            const ended = yield* Effect.forkDetach(Effect.exit(child.exitCode));
            const said = yield* Stream.decodeText(child.stdout).pipe(
              Stream.splitLines,
              Stream.runHead,
            );

            expect(pids(), "the note is the child's own OS pid").toEqual([String(child.pid)]);
            expect(running(child.pid), "the noted pid is running").toBe(true);

            return { pid: child.pid, said, ended };
          }),
        );

        expect(said, "the child said the pid the root noted").toEqual(Option.some(String(pid)));
        const exit = yield* Fiber.join(ended);
        expect(
          Exit.isSuccess(exit) ? exit.value : exit,
          "the child ended on SIGTERM while still noted",
        ).toBe(STOPPED.noted);
        expect(running(pid), "the child is gone").toBe(false);
        expect(pids(), "its note is gone").toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
