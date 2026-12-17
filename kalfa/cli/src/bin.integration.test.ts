// K12, K20, K22, K23 and, from ticket 3504, H1 to H9 (at the end): the real `kalfa` command, `node bin.ts`, a real process, in a small repo written to disk. It is an
// integration file: it starts a process and writes to the local disk, so it runs in CI's full run and in a cloud box,
// never on the laptop (the host's test config refuses it by name). A stand-in cannot do this job: what these laws prove
// is that Node's resolve, `findPackageJSON`, `import()` and `runMain` behave as the in-memory `Packages` of run.test.ts
// says they do, and that standard output is whole when the process exits with a code that is not 0.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Schema } from "effect";

import {
  closedPipe,
  counted,
  flooded,
  kalfa,
  killedAsGroup,
  makeRepo,
  stopped,
} from "./bin.test-support.ts";

// K12. Plant: resolve from where `@kalfa/cli` is installed (`import.meta.resolve`), and the repo's package is not found;
// read a dependency's manifest through `resolve("<name>/package.json")`, and the package that exports none stops the
// start with exit code 2; take the package's `import` condition as its entry, and the refused start goes on.
it.effect(
  "K12 scenario: in a repo on disk the subcommand's line and report come out on their own streams and the command ends 1",
  () =>
    Effect.gen(function* () {
      // scenario: the real binary, a real process and a repo on disk; what it proves is that Node's resolve,
      // `findPackageJSON`, `import()` and `runMain` do what the in-memory stand-in does.
      const folder = yield* makeRepo(["leak", "leftPad"]);
      const run = yield* kalfa(folder, ["leak", "check"]);

      expect(run.stdout).toBe("checked 2 files\n");

      expect(run.stderr).toBe(
        "docs/setup.md:12: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.\n",
      );

      expect(run.code).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect(
  "K12 scenario: a package whose entry is exported under an import condition only stops the start, naming it, with exit code 2",
  () =>
    Effect.gen(function* () {
      // scenario: Node's own resolve is what refuses an entry with no `default` condition; no stand-in is Node.
      const folder = yield* makeRepo(["leak", "leftPad", "importOnly"]);
      const run = yield* kalfa(folder, ["leak", "check"]);

      expect(run.stdout).toBe("");

      expect(run.stderr).toBe(
        'kalfa: @demo/mod names ./cli in its kalfa.cli field, but its exports give that path no "default" condition, so kalfa cannot load it.\n',
      );

      expect(run.code).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// K20, ticket 2302. A pipe holds about 64 KB, so a handler that writes a few megabytes and then ends with a code that is
// not 0 meets the exit while most of it is still waiting to be read. Plant: leave out the drain in `bin.ts`, so that
// the exit goes straight to `process.exit`; on macOS, where a pipe is written asynchronously, the reader gets less than
// was written. On Linux a pipe is written at once, so there this law cannot turn red for the drain (see the plan's
// "What this cannot tell us").
const LINES = 60_000;

for (const [end, code] of [
  ["report", 1],
  ["fail", 2],
] as const) {
  it.effect(
    `K20 scenario: ${LINES} lines on standard output are all read through a pipe when the command ends ${code}`,
    () =>
      Effect.gen(function* () {
        // scenario: only a real process, a real pipe and a real exit show whether output is cut at exit.
        const folder = yield* makeRepo(["leak"]);
        const run = yield* kalfa(folder, ["leak", "flood", String(LINES), end]);

        expect(run.code).toBe(code);
        expect(run.stdout.length, "every byte of standard output was read").toBe(
          flooded(LINES).length,
        );
        expect(run.stdout).toBe(flooded(LINES));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

// K20, standard error. `bin.ts` waits for standard error as it waits for standard output, so a handler that writes a few
// megabytes there, to a reader that starts late, meets the exit with most of it unread. One more line than K20's: the count
// is not a round number. Plant: leave out the wait for standard error in `bin.ts` (the `process.stderr.write` inside the
// callback of the standard output's), and on macOS the reader gets less than was written.
const ERROR_LINES = 60_001;

const FLOOD_ENDS = [
  [
    "report",
    1,
    "docs/setup.md: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.\n",
  ],
  ["fail", 2, "kalfa: the flood stopped\n"],
] as const;

for (const [end, code, last] of FLOOD_ENDS) {
  // `it.live`: the late reader sleeps, and `it.effect` runs on a TestClock that never moves on its own, so the law would wait for ever.
  it.live(
    `K20 scenario: ${ERROR_LINES} lines on standard error are all read by a late reader when the command ends ${code}`,
    () =>
      Effect.gen(function* () {
        // scenario: only a real process, a real pipe and a reader that waits show whether output is cut at exit.
        const folder = yield* makeRepo(["leak"]);
        const run = yield* kalfa(
          folder,
          ["leak", "flood-err", String(ERROR_LINES), end],
          "1 second",
        );

        expect(run.code).toBe(code);
        expect(run.stdout).toBe("");
        expect(run.stderr.length, "every byte of standard error was read").toBe(
          flooded(ERROR_LINES).length + last.length,
        );
        expect(run.stderr).toBe(flooded(ERROR_LINES) + last);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

// K22. A reader that closes early, as in `kalfa --help | head -n 1`, is the reader's business: Node's write to a closed pipe
// is an `EPIPE` error event on the stream, which, with no listener, ends the process with a stack that holds a path of this
// machine and exit code 1. The run's own exit code stands, and the stream that stayed open holds what the run wrote there,
// whole. A command that reports an error ends 1 on its own, so the rows that tell are the ones that end otherwise.
// Plants: `bin.ts` as built has no listener for the `error` of either stream, so the `--help` and `flood` rows end 1 with a
// stack and the `warn` row ends 1. With a listener on both that ignores `EPIPE` every row holds. Listen on `process.stderr`
// only, and the rows on a closed standard output are red again; on `process.stdout` only, and the `warn` row is.
const STACK = /EPIPE|^\s+at |node:internal/m;

// An absolute path: a slash that does not follow a word, then a part and another slash.
const ABSOLUTE = /(?<![\w.@-])\/[\w.@-]+\//;

const CLOSED_ROWS = [
  // The help text goes out, the reader has gone, and the run ends 0 with nothing on standard error.
  { closed: "stdout", args: ["--help"], code: 0, kept: "" },
  // A long output on the closed stream: the handler's failure line still reaches standard error, and the code is 2, not 1.
  {
    closed: "stdout",
    args: ["leak", "flood", "60000", "fail"],
    code: 2,
    kept: "kalfa: the flood stopped\n",
  },
  {
    closed: "stdout",
    args: ["leak", "check"],
    code: 1,
    kept: "docs/setup.md:12: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.\n",
  },
  // A warning goes to standard error and the run ends 0; with that stream closed it still ends 0.
  { closed: "stderr", args: ["leak", "warn"], code: 0, kept: "" },
  { closed: "stderr", args: ["leak", "check"], code: 1, kept: "checked 2 files\n" },
] as const;

for (const row of CLOSED_ROWS) {
  it.effect(
    `K22 scenario: a reader of standard ${row.closed} that closes early leaves the run's code ${row.code} and no stack, for ${row.args.join(" ")}`,
    () =>
      Effect.gen(function* () {
        // scenario: only a real pipe whose reader has gone gives `EPIPE`; a stand-in stream cannot.
        const folder = yield* makeRepo(["leak"]);
        const run = yield* closedPipe(folder, row.args, row.closed);

        expect(run.kept).not.toMatch(STACK);
        expect(run.kept).not.toMatch(ABSOLUTE);
        expect(run.kept).toBe(row.kept);
        expect(run.code).toBe(row.code);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

// K23. Ctrl-C and a plain `kill` are each a signal Effect's `runMain` turns into the run's interruption, which says so once
// on standard error and ends 2. Plant: take out the `Effect.onInterrupt` of `main` (the stopped line): the line is not
// printed and standard error is empty.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  it.effect(
    `K23 scenario: ${signal} stops a run with one line on standard error and exit code 2`,
    () =>
      Effect.gen(function* () {
        // scenario: only a real process gets a real signal, and `runMain` installs the handler for it.
        const folder = yield* makeRepo(["leak"]);
        const run = yield* stopped(folder, signal);

        expect(run.ready).toBe("ready");
        expect(run.stderr).toBe("kalfa: kalfa was stopped.\n");
        expect(run.code).toBe(2);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

// K30. The real command with a real store: `@demo/spans` names its `./spans` entry in `kalfa.spans`, and the Layer that entry
// exports writes, at its closing step, the name of each span it was given that has ended, to a file in the repo's folder.
// Plant: close the store after `main` answers, in `bin.ts`'s teardown: `process.exit` cuts the closing step and the file is
// missing.
it.effect(
  "K30 scenario: a store's Layer imported from the repo traces the run and its closing step writes before the process exits",
  () =>
    Effect.gen(function* () {
      // scenario: the real binary, a real process and a repo on disk: what it proves is that a real `import()` of a `kalfa.spans`
      // entry gives a Layer the run uses, and that its closing step runs before `runMain` calls `process.exit`.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* makeRepo(["leak", "spans"]);
      const run = yield* kalfa(folder, ["leak", "check"]);

      expect(run.stdout).toBe("checked 2 files\n");

      expect(run.stderr).toBe(
        "docs/setup.md:12: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.\n",
      );

      expect(run.code).toBe(1);

      const written = (yield* fs.readFileString(path.join(folder, "spans.txt"))).split("\n");

      expect(written).toEqual(
        expect.arrayContaining([
          "cli.run",
          "cli.find",
          "cli.load",
          "cli.command",
          "cli.print",
          "cli.exit",
        ]),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// ---------------------------------------------------------------------------------------------
// Ticket 3504: the host finds the repo's root from where it was run, reads the nearest package,
// and a kalfa that is not the repo's own defers to the one the repo installed. Each law is a real process on a repo on disk:
// Node's resolve, a working folder, a variable and a signal are what they prove, and no stand-in is any of them.
// ---------------------------------------------------------------------------------------------

/** The line and the report K12 holds for `leak check`. */
const CHECKED = "checked 2 files\n";

const REPORTED =
  "docs/setup.md:12: error leak/key-shape: A line has the shape of a private key. Hint: Remove the key and rotate it.\n";

/** What `leak where` prints: the folder the process is in, what `Folders` says, the file read by a relative path, and the two variables. */
const Where = Schema.Struct({
  cwd: Schema.String,
  root: Schema.String,
  here: Schema.String,
  marker: Schema.String,
  hereVariable: Schema.NullOr(Schema.String),
  skipVariable: Schema.NullOr(Schema.String),
});

/** What the stand-in copy says it was given. */
const Said = Schema.Struct({
  args: Schema.Array(Schema.String),
  cwd: Schema.String,
  here: Schema.optionalKey(Schema.String),
  skip: Schema.optionalKey(Schema.String),
});

const decode = <S extends Schema.Top>(schema: S, text: string) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text);

// H1. Plants: run the other copy in the folder it was called from, not the repo's root; leave out `KALFA_HERE`; end 0 whatever
// the other copy ends with.
it.effect(
  "H1 scenario: a run from a folder below the repo is handed to the copy the repo installed: same arguments, the repo's root as its folder, the run folder in KALFA_HERE, its output on our streams and its exit code",
  () =>
    Effect.gen(function* () {
      // scenario: Node's resolve finds the installed copy, and a real child gets a real folder, variable and streams.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* makeRepo([], { git: true, copy: "says" });
      const root = yield* fs.realPath(folder);
      const here = path.join(root, "docs", "deep");

      yield* fs.makeDirectory(here, { recursive: true });

      const run = yield* kalfa(folder, ["leak", "check", "--flag", "x"], undefined, { cwd: here });
      const said = yield* decode(Said, run.stdout);

      expect(said.args).toEqual(["leak", "check", "--flag", "x"]);
      expect(said.cwd).toBe(root);
      expect(said.here).toBe(here);
      expect(said.skip).toBe("1");
      expect(run.stderr).toBe("");
      expect(run.code).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// H2. Plant: leave out the `process.chdir(root)`: the working folder is the folder it was run in, and the relative read fails.
it.effect(
  "H2 scenario: run in a folder below the repo, a subcommand's working folder and relative read are the repo's root, Folders.here is the folder it was run in, and its report prints as from the root",
  () =>
    Effect.gen(function* () {
      // scenario: only a real process has a working folder.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* makeRepo(["leak"], { git: true });
      const root = yield* fs.realPath(folder);
      const here = path.join(root, "docs", "deep");

      yield* fs.makeDirectory(here, { recursive: true });

      const where = yield* kalfa(folder, ["leak", "where"], undefined, { cwd: here });
      const seen = yield* decode(Where, where.stdout);

      expect(seen.cwd).toBe(root);
      expect(seen.root).toBe(root);
      expect(seen.here).toBe(here);
      expect(seen.marker).toBe("root marker");
      expect(where.code).toBe(0);

      const checked = yield* kalfa(folder, ["leak", "check"], undefined, { cwd: here });

      expect(checked.stdout).toBe(CHECKED);
      expect(checked.stderr).toBe(REPORTED);
      expect(checked.code).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// H3. Plant: resolve the packages from the root's `package.json`: the nested run reads the root's list, which holds only
// `importOnly`, and stops with exit code 2.
it.effect(
  "H3 scenario: subcommands come from the nearest package: a nested package that lists leak runs it, and the root that lists only importOnly is not read",
  () =>
    Effect.gen(function* () {
      // scenario: Node's resolve from a real `package.json` decides which list is read.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const folder = yield* makeRepo(["leak", "importOnly"], {
        git: true,
        listed: ["importOnly"],
        nested: { folder: "tools", listed: ["leak"] },
      });

      const nested = path.join(yield* fs.realPath(folder), "tools", "sub");
      const run = yield* kalfa(folder, ["leak", "check"], undefined, { cwd: nested });

      expect(run.stdout).toBe(CHECKED);
      expect(run.stderr).toBe(REPORTED);
      expect(run.code).toBe(1);

      // From the root the root's list is read, and it names the package that cannot load.
      const atRoot = yield* kalfa(folder, ["leak", "check"]);

      expect(atRoot.code).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// H4. Plant: leave both variables in `process.env`: a subcommand prints them.
it.effect(
  "H4 scenario: started with KALFA_HERE and KALFA_SKIP_INFER, as a deferred copy is, a subcommand sees neither in its environment, and Folders.here is the folder KALFA_HERE names",
  () =>
    Effect.gen(function* () {
      // scenario: only a real environment holds a variable a child may inherit.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* makeRepo(["leak"], { git: true });
      const root = yield* fs.realPath(folder);
      const here = path.join(root, "docs");

      yield* fs.makeDirectory(here, { recursive: true });

      const run = yield* kalfa(folder, ["leak", "where"], undefined, {
        env: { KALFA_HERE: here, KALFA_SKIP_INFER: "1" },
      });

      const seen = yield* decode(Where, run.stdout);

      expect(seen.hereVariable).toBeNull();
      expect(seen.skipVariable).toBeNull();
      expect(seen.here).toBe(here);
      expect(run.code).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// H5. Plant: leave the child's scope open when the run is stopped, so nothing ends it: the child is still alive. (H9 holds the case with no finalizer.)
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  it.live(
    `H5 scenario: ${signal} during a deferred run ends the run 2 and leaves no child process`,
    () =>
      Effect.gen(function* () {
        // scenario: only real signals and real processes show whether the child outlives the parent.
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* makeRepo([], { git: true, copy: "waits" });
        const run = yield* stopped(folder, signal, ["leak", "hold"]);

        expect(run.ready).toBe("ready");
        expect(run.code).toBe(2);

        const pid = Number(
          yield* fs.readFileString(path.join(yield* fs.realPath(folder), "child.pid")),
        );
        let alive = true;

        for (let left = 50; left > 0 && alive; left--) {
          alive = yield* Effect.sync(() => {
            try {
              process.kill(pid, 0);

              return true;
            } catch {
              return false;
            }
          });

          if (alive) {
            yield* Effect.sleep("100 millis");
          }
        }

        expect(alive, "the child process is gone").toBe(false);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

// H6. Plant: make the root the highest `package.json`: the repo's root has `.git` and the same package, so the answer is the
// same here; the plant that turns it red is a root found by walking past `.git` to a folder above the repo.
it.effect(
  "H6 scenario: `kalfa leak check` at a repo root that holds .git behaves as K12 does: its line, its report and exit 1",
  () =>
    Effect.gen(function* () {
      // scenario: the K12 world plus a real `.git` folder.
      const folder = yield* makeRepo(["leak", "leftPad"], { git: true });
      const run = yield* kalfa(folder, ["leak", "check"]);

      expect(run.stdout).toBe(CHECKED);
      expect(run.stderr).toBe(REPORTED);
      expect(run.code).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// H7. Plant: resolve the copy with `createRequire().resolve`: `NODE_PATH` is read, the stand-in is found and run, and the help
// is the stand-in's line.
it.effect(
  "H7 scenario: a NODE_PATH that holds another @kalfa/cli is not deferred to when the repo installs none",
  () =>
    Effect.gen(function* () {
      // scenario: only Node's own resolve reads `NODE_PATH`.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* makeRepo([], { git: true, copy: "none" });
      const elsewhere = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-node-path-" });
      const home = path.join(elsewhere, "@kalfa", "cli");

      yield* fs.makeDirectory(home, { recursive: true });
      yield* fs.writeFileString(
        path.join(home, "package.json"),
        JSON.stringify({ name: "@kalfa/cli", bin: { kalfa: "./bin.js" } }),
      );
      yield* fs.writeFileString(
        path.join(home, "bin.js"),
        'process.stdout.write("DEFERRED\\n"); process.exit(1);',
      );

      const run = yield* kalfa(folder, ["--help"], undefined, { env: { NODE_PATH: elsewhere } });

      expect(run.stdout).not.toContain("DEFERRED");
      expect(run.code).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// H8. Plant: make the running copy's folder one that no copy has (`own` answers `/nowhere`): the repo's own copy defers to
// itself, and two Node processes run where one should.
for (const [copy, processes] of [
  ["workspace", 1],
  ["says", 2],
] as const) {
  it.effect(
    `H8 scenario: a repo whose installed @kalfa/cli is ${copy === "workspace" ? "the copy that runs" : "another copy"} starts ${processes} Node process${processes === 1 ? "" : "es"}`,
    () =>
      Effect.gen(function* () {
        // scenario: only a real run, with a preload that records each process, shows whether the copy deferred to itself.
        const folder = yield* makeRepo(["leak"], { git: true, copy });
        const { processes: started } = yield* counted(folder, ["leak", "where"]);

        expect(started).toBe(processes);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
}

// H9. Plant: leave the child detached, as Effect does on POSIX unless told not to: it is in a session of its own, the group's
// SIGKILL does not reach it, and it is alive after the run is gone.
it.live(
  "H9 scenario: SIGKILL to the whole process group of a deferred run leaves no child process",
  () =>
    Effect.gen(function* () {
      // scenario: only a real group and a real signal that runs no finalizer show whether the child is in the run's group.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* makeRepo([], { git: true, copy: "waits" });
      const killed = yield* killedAsGroup(folder);

      expect(killed.ready).toBe("ready");

      const pid = Number(
        yield* fs.readFileString(path.join(yield* fs.realPath(folder), "child.pid")),
      );
      let alive = true;

      for (let left = 50; left > 0 && alive; left--) {
        alive = yield* Effect.sync(() => {
          try {
            process.kill(pid, 0);

            return true;
          } catch {
            return false;
          }
        });

        if (alive) {
          yield* Effect.sleep("100 millis");
        }
      }

      expect(alive, "the child process is gone").toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
