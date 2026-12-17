// What the real-process laws of the `kalfa` command share (bin.integration.test.ts): a small repo written to a temp folder,
// with the installed packages it names, and one function that runs `node bin.ts` in it and reads standard output, standard
// error and the exit code. The repo's `node_modules` holds links to this workspace's own folders, so the fixture imports
// the source, and one copy of Effect is shared by the command and the subcommand, as an install gives it.
import type { Duration } from "effect";
import { Effect, FileSystem, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** The subcommand the fixture package `@demo/leak` exports, as a plain module an installed package would ship. */
const LEAK = `
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Console, Effect, Layer } from "effect";
import { Argument, Command } from "effect/cli";
import { readFileSync } from "node:fs";

export const KeyShape = Diagnostic.make("leak/key-shape", { explain: "A line has the shape of a private key." });

const check = Command.make("check", {}, () =>
  Effect.gen(function* () {
    yield* Console.log("checked 2 files");
    yield* Diagnostics.report(KeyShape, {
      severity: "error",
      message: "A line has the shape of a private key.",
      place: Diagnostic.Place.cases.repo.make({ path: "docs/setup.md", line: 12 }),
      hint: "Remove the key and rotate it.",
    });
  }),
);

// Writes \`lines\` lines of fixed text with \`write\`, then ends as the second argument says.
const flooding = (write) => ({ lines, end }) =>
  Effect.gen(function* () {
    for (let index = 0; index < lines; index++) {
      yield* write(\`\${"x".repeat(60)} \${index}\`);
    }

    if (end === "fail") {
      return yield* Effect.fail({ _tag: "Stopped", message: "the flood stopped" });
    }

    yield* Diagnostics.report(KeyShape, {
      severity: "error",
      message: "A line has the shape of a private key.",
      place: Diagnostic.Place.cases.repo.make({ path: "docs/setup.md" }),
      hint: "Remove the key and rotate it.",
    });
  });

const flooded = { lines: Argument.Int("lines"), end: Argument.String("end") };

const flood = Command.make("flood", flooded, flooding(Console.log));

// The same, on standard error.
const floodErr = Command.make("flood-err", flooded, flooding(Console.error));

// A run that writes one line to standard error and still ends 0: a warning is not a failure.
const warn = Command.make("warn", {}, () =>
  Diagnostics.report(KeyShape, {
    severity: "warning",
    message: "A line has the shape of a private key.",
    place: Diagnostic.Place.cases.repo.make({ path: "docs/setup.md", line: 3 }),
    hint: "Remove the key and rotate it.",
  }),
);

// Prints what the host gave it: the folder the process is in, the two folders of Folders, a file read from the repo's root by a
// relative path, and the two variables a deferred run sets, which must be gone.
const where = Command.make("where", {}, () =>
  Effect.gen(function* () {
    const folders = yield* Subcommand.Folders;

    yield* Console.log(
      JSON.stringify({
        cwd: process.cwd(),
        root: folders.root,
        here: folders.here,
        marker: readFileSync("marker.txt", "utf8"),
        hereVariable: process.env.KALFA_HERE ?? null,
        skipVariable: process.env.KALFA_SKIP_INFER ?? null,
      }),
    );
  }),
);

// Says it is ready, then waits to be stopped.
const hold = Command.make("hold", {}, () => Effect.andThen(Console.log("ready"), Effect.never));

export const subcommand = Subcommand.make(Command.make("leak").pipe(Command.withSubcommands([check, flood, floodErr, warn, where, hold])), {
  layer: Layer.empty,
  diagnostics: [KeyShape],
});
`;

/** The store the fixture package `@demo/spans` exports: it keeps each span it is given and, at its closing step, writes the name of each one that has ended to `spans.txt` in the folder it runs in. */
const SPANS = `
import { writeFileSync } from "node:fs";
import { Effect, Layer, Tracer } from "effect";

export const layer = Layer.effect(
  Tracer.Tracer,
  Effect.gen(function* () {
    const made = [];

    yield* Effect.addFinalizer(() =>
      Effect.sync(() =>
        writeFileSync(
          "spans.txt",
          made.filter((span) => span.status._tag === "Ended").map((span) => span.name + "\\n").join(""),
        ),
      ),
    );

    return Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);

        made.push(span);

        return span;
      },
    });
  }),
);
`;

/**
 * A stand-in for another copy of `@kalfa/cli`, a plain script: it says what it was given (its arguments, its folder and the
 * two variables of a deferred run) on standard output and ends 1.
 */
const SAYS = `
process.stdout.write(
  JSON.stringify({
    args: process.argv.slice(2),
    cwd: process.cwd(),
    here: process.env.KALFA_HERE,
    skip: process.env.KALFA_SKIP_INFER,
  }) + "\\n",
);
process.exit(1);
`;

/** The same, for a run that is stopped: it writes its process id to `child.pid` in its folder, says it is ready and waits. */
const WAITS = `
require("node:fs").writeFileSync("child.pid", String(process.pid));
process.stdout.write("ready\\n");
setInterval(() => {}, 1000);
`;

/** The manifest of a stand-in copy: it names a \`kalfa\` bin and nothing else. */
const COPY_MANIFEST = { name: "@kalfa/cli", version: "9.9.9", bin: { kalfa: "./bin.js" } };

/** What a package of the fixture is: its manifest, and its files. */
interface Installed {
  readonly manifest: Record<string, unknown>;
  readonly files: Readonly<Record<string, string>>;
}

/** The packages installed in the fixture, by name. */
const PACKAGES = {
  leak: {
    manifest: {
      name: "@demo/leak",
      version: "1.0.0",
      type: "module",
      kalfa: { cli: "./cli" },
      exports: { "./cli": "./cli.js" },
    },
    files: { "cli.js": LEAK },
  },
  // Exports no `./package.json`, and has no `kalfa` field: it is found and skipped.
  leftPad: {
    manifest: {
      name: "left-pad",
      version: "1.3.0",
      type: "module",
      exports: { ".": "./index.js" },
    },
    files: { "index.js": "export default (text) => text;\n" },
  },
  // Its `./cli` is exported under an `import` condition only, so Node's resolve refuses it.
  importOnly: {
    manifest: {
      name: "@demo/mod",
      version: "1.0.0",
      type: "module",
      kalfa: { cli: "./cli" },
      exports: { "./cli": { import: "./cli.js" } },
    },
    files: { "cli.js": "export const subcommand = undefined;\n" },
  },
  // A store: it names its entry in `kalfa.spans` and has no subcommand.
  spans: {
    manifest: {
      name: "@demo/spans",
      version: "1.0.0",
      type: "module",
      kalfa: { spans: "./spans" },
      exports: { "./spans": "./spans.js" },
    },
    files: { "spans.js": SPANS },
  },
} satisfies Record<string, Installed>;

/** Where this package and its neighbors are, as the repo's own folders. */
const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cli = path.resolve(import.meta.dirname, "..");
  const effect = yield* fs.realPath(path.join(cli, "node_modules", "effect"));

  return {
    cli,
    diagnostics: path.resolve(cli, "..", "diagnostics"),
    effect,
    bin: path.join(cli, "src", "bin.ts"),
  };
});

/** The packages the fixture can install. */
type Installable = keyof typeof PACKAGES;

/** How a repo is made beyond its root manifest and its installed packages. */
interface RepoOptions {
  /** Whether the repo holds a `.git` folder, which makes its folder the repo's root. */
  readonly git?: boolean;
  /** The packages the root manifest lists, when it lists others than the ones installed. */
  readonly listed?: ReadonlyArray<Installable>;
  /** A nested package: its folder below the repo's, and the packages its manifest lists. */
  readonly nested?: { readonly folder: string; readonly listed: ReadonlyArray<Installable> };
  /** The `@kalfa/cli` the repo installs: this workspace's (the default), a stand-in script that is another copy, one that waits, or none. */
  readonly copy?: "workspace" | "says" | "waits" | "none";
}

/** Writes a repo whose root manifest lists these packages as dev dependencies, and installs each; answers its folder. */
export const makeRepo = (installed: ReadonlyArray<Installable>, options: RepoOptions = {}) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const located = yield* workspace;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-bin-" });
    const modules = path.join(folder, "node_modules");
    const copy = options.copy ?? "workspace";

    yield* fs.makeDirectory(path.join(modules, "@kalfa"), { recursive: true });
    yield* fs.symlink(located.effect, path.join(modules, "effect"));
    yield* fs.symlink(located.diagnostics, path.join(modules, "@kalfa", "diagnostics"));

    if (copy === "workspace") {
      yield* fs.symlink(located.cli, path.join(modules, "@kalfa", "cli"));
    } else if (copy !== "none") {
      const home = path.join(modules, "@kalfa", "cli");

      yield* fs.makeDirectory(home, { recursive: true });
      yield* fs.writeFileString(path.join(home, "package.json"), JSON.stringify(COPY_MANIFEST));
      yield* fs.writeFileString(path.join(home, "bin.js"), copy === "says" ? SAYS : WAITS);
    }

    const packages = installed.map((key) => PACKAGES[key]);

    for (const { manifest, files } of packages) {
      const home = path.join(modules, String(manifest.name));

      yield* fs.makeDirectory(home, { recursive: true });
      yield* fs.writeFileString(path.join(home, "package.json"), JSON.stringify(manifest));

      for (const [name, text] of Object.entries(files)) {
        yield* fs.writeFileString(path.join(home, name), text);
      }
    }

    const listing = (keys: ReadonlyArray<Installable>) =>
      JSON.stringify({
        name: "demo-repo",
        devDependencies: Object.fromEntries(
          keys.map((key) => [
            String(PACKAGES[key].manifest.name),
            String(PACKAGES[key].manifest.version),
          ]),
        ),
      });

    yield* fs.writeFileString(
      path.join(folder, "package.json"),
      listing(options.listed ?? installed),
    );
    yield* fs.writeFileString(path.join(folder, "marker.txt"), "root marker");

    if (options.git === true) {
      yield* fs.makeDirectory(path.join(folder, ".git"));
    }

    if (options.nested !== undefined) {
      const home = path.join(folder, options.nested.folder);

      yield* fs.makeDirectory(path.join(home, "sub"), { recursive: true });
      yield* fs.writeFileString(path.join(home, "package.json"), listing(options.nested.listed));
    }

    return folder;
  });

/** What one run of the real command did. */
interface Outcome {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Reads a stream whole, as text; a slow reader reads nothing for `delay` first, so the process meets its exit with its output unread. */
const readAll = (stream: Stream.Stream<Uint8Array, unknown>, delay: Duration.Input | undefined) =>
  Effect.andThen(
    delay === undefined ? Effect.void : Effect.sleep(delay),
    stream.pipe(
      Stream.decodeText(),
      Stream.runFold(
        () => "",
        (text, part) => text + part,
      ),
    ),
  );

/** Runs a command and reads every byte of both streams and the exit code. */
const spawnRead = (command: ChildProcess.Command, delay?: Duration.Input) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(command);

    const [stdout, stderr, code] = yield* Effect.all(
      [readAll(handle.stdout, delay), readAll(handle.stderr, delay), handle.exitCode],
      { concurrency: "unbounded" },
    );

    return { code, stdout, stderr } satisfies Outcome;
  }).pipe(Effect.scoped);

/** Where a run starts and what it adds to the environment: a folder other than the repo's, and variables. A variable set to `undefined` is taken out. */
interface Start {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** `node bin.ts <args>` in a folder, with the environment the fixture wants. */
const node = (folder: string, args: ReadonlyArray<string>, bin: string, start: Start = {}) =>
  ChildProcess.make(process.execPath, [bin, ...args], {
    cwd: start.cwd ?? folder,
    extendEnv: true,
    env: {
      NODE_PATH: undefined,
      NODE_OPTIONS: undefined,
      KALFA_HERE: undefined,
      KALFA_SKIP_INFER: undefined,
      ...start.env,
    },
  });

/** Runs `node bin.ts <args>` in a folder and reads every byte of both streams and the exit code; a slow reader starts `delay` late. */
export const kalfa = (
  folder: string,
  args: ReadonlyArray<string>,
  delay?: Duration.Input,
  start: Start = {},
) =>
  Effect.gen(function* () {
    const located = yield* workspace;

    return yield* spawnRead(node(folder, args, located.bin, start), delay);
  });

/** What a run did when the reader of one stream closed before it wrote. */
interface Closed {
  /** The exit code of `kalfa` itself, not the shell's. */
  readonly code: number;
  /** What `kalfa` wrote to the stream whose reader stayed. */
  readonly kept: string;
}

// `head -n 1` reads one line and ends, so the read end of the pipe is closed while `kalfa` still has things to write: the way
// `kalfa --help | head -n 1` runs. The subshell keeps the exit code of `kalfa` in a file, since a pipeline's own code is its
// last command's. In `stdout` the subshell's standard error goes to a file; in `stderr` its standard error goes down the pipe,
// and its standard output goes to the file.
const CLOSED = {
  stdout: '("$@" 2>"$KEPT"; echo $? >"$CODE") | head -n 1 >/dev/null',
  stderr: '("$@" 2>&1 >"$KEPT"; echo $? >"$CODE") | head -n 1 >/dev/null',
} as const;

/** Runs `node bin.ts <args>` where the reader of `closed` goes after one line: the way `kalfa --help | head -n 1` runs it. */
export const closedPipe = (
  folder: string,
  args: ReadonlyArray<string>,
  closed: keyof typeof CLOSED,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const located = yield* workspace;
    const notes = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-pipe-" });
    const code = path.join(notes, "code");
    const kept = path.join(notes, "kept");

    yield* spawnRead(
      ChildProcess.make(
        "sh",
        ["-c", CLOSED[closed], "sh", process.execPath, located.bin, ...args],
        {
          cwd: folder,
          extendEnv: true,
          env: { CODE: code, KEPT: kept, NODE_PATH: undefined, NODE_OPTIONS: undefined },
        },
      ),
    );

    return {
      code: Number((yield* fs.readFileString(code)).trim()),
      kept: yield* fs.readFileString(kept),
    } satisfies Closed;
  });

/** What a run did that was stopped by a signal. */
interface Stopped {
  readonly ready: string;
  readonly stderr: string;
  readonly code: number;
}

/** Starts `kalfa` on the arguments (`leak hold` unless others are given), waits until it says it is ready, sends it a signal, and reads what is left of its streams and its exit code. */
export const stopped = (
  folder: string,
  signal: "SIGINT" | "SIGTERM",
  args: ReadonlyArray<string> = ["leak", "hold"],
  start: Start = {},
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const located = yield* workspace;
    const handle = yield* spawner.spawn(node(folder, args, located.bin, start));

    const first = yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.take(1),
      Stream.runCollect,
    );

    yield* handle.kill({ killSignal: signal });

    const [stderr, code] = yield* Effect.all([readAll(handle.stderr, undefined), handle.exitCode], {
      concurrency: "unbounded",
    });

    return { ready: first.join(""), stderr, code } satisfies Stopped;
  }).pipe(Effect.scoped);

/** The preload that `counted` gives every Node process of a run: it adds its process id to the file `KALFA_COUNT` names. */
const COUNTER = `require("node:fs").appendFileSync(process.env.KALFA_COUNT, process.pid + "\\n");`;

/** Runs `node bin.ts <args>` as `kalfa` does, with a preload that records each Node process the run starts; answers the run and the number of processes. */
export const counted = (folder: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const notes = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-count-" });
    const preload = path.join(notes, "count.cjs");
    const file = path.join(notes, "pids");

    yield* fs.writeFileString(preload, COUNTER);
    yield* fs.writeFileString(file, "");

    const run = yield* kalfa(folder, args, undefined, {
      env: { NODE_OPTIONS: `--require ${preload}`, KALFA_COUNT: file },
    });

    const pids = (yield* fs.readFileString(file)).split("\n").filter((line) => line !== "");

    return { run, processes: pids.length };
  });

/** What a run did that was killed with its whole process group. */
interface Killed {
  readonly ready: string;
}

/** Starts `kalfa` as the leader of its own process group, waits until it says it is ready, and ends the whole group at once with SIGKILL: the way a closed terminal ends every process of a run, with no finalizer left to run. */
export const killedAsGroup = (
  folder: string,
  args: ReadonlyArray<string> = ["leak", "hold"],
  start: Start = {},
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const located = yield* workspace;

    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, [located.bin, ...args], {
        cwd: start.cwd ?? folder,
        extendEnv: true,
        env: {
          NODE_PATH: undefined,
          NODE_OPTIONS: undefined,
          KALFA_HERE: undefined,
          KALFA_SKIP_INFER: undefined,
        },
        detached: true,
      }),
    );

    const first = yield* handle.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.take(1),
      Stream.runCollect,
    );

    yield* Effect.sync(() => process.kill(-Number(handle.pid), "SIGKILL"));
    yield* Effect.ignore(handle.exitCode);

    return { ready: first.join("") } satisfies Killed;
  }).pipe(Effect.scoped);

/** The text `flood` writes for a count of lines: what a reader of the pipe must get back, every byte. */
export const flooded = (lines: number): string =>
  Array.from({ length: lines }, (_, index) => `${"x".repeat(60)} ${index}\n`).join("");
