// P15 slice 1, next/. The real hot-reload path's world for `reload.visual.test.ts`: a fixture copy of the
// counter (the real `next/programs/counter` files are only read), a scoped home with its own key and
// port, the instance built and started as dev.ts does it with the copy selected, the watcher on the
// copy, and P12's browser protocol driver. Every folder, instance, watcher, child and browser is
// acquired in a scope and given back by it (0061).
import { execFileSync } from "node:child_process";
import { build } from "@kampus/libfabrika/build";
import { watchPrograms } from "@kampus/libfabrika/node/watch";
import { SpanRow } from "@kampus/libfabrika/telemetry/Trace";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import {
  String as Str,
  pipe,
  Array as Arr,
  Effect,
  Fiber,
  FileSystem,
  Formatter,
  Option,
  Path,
  Queue,
  Schema,
  Stream,
  type Cause,
} from "effect";
import { ChildProcess } from "effect/process";

import { localInstance } from "../src/local-instance.ts";
import { heldPort } from "../src/port.test-support.ts";
import * as RecordWireTest from "../src/record-wire.test-support.ts";
import { programs as selected } from "../src/table.ts";

export const APP = pipe(new URL("..", import.meta.url).pathname, Str.replace(/\/$/, ""));

export const ROOT = pipe(new URL("../../../..", import.meta.url).pathname, Str.replace(/\/$/, ""));

export const PROGRAM = "fabrika/counter";

const PERSON = "person_01m6v5270hf3c8x2q7w9z4k5mn";

/** The counter's own source, read from the real package and never written there. */
export const counterSource = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(`${ROOT}/next/programs/counter/src/program.ts`);
});

/** A copy of the counter in its own short folder, given back with the scope. Its `program.ts` is
 *  the one a law edits; it exports the counter as `program` too, as a selected module must. */
export const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Keep shared dependencies beside the fixture. A root in /tmp makes a valid relative importer
  // contain the checkout's full path, which L17 correctly keeps out of its named outputs.
  const home = yield* fs.makeTempDirectoryScoped({ directory: ROOT, prefix: ".p15e." });
  yield* fs.writeFileString(path.join(home, "package.json"), '{"type":"module"}');
  const pkg = path.join(home, "counter");
  yield* fs.makeDirectory(path.join(pkg, "src"), { recursive: true });
  // The app's own node_modules, so a copy of dev.ts here resolves each package as dev.ts does in
  // place (0098), and never needs the root's packages through Node's walk up the parent folders.
  yield* fs.symlink(path.join(APP, "node_modules"), path.join(home, "node_modules"));

  yield* fs.writeFileString(
    path.join(pkg, "package.json"),
    Formatter.formatJson({ name: "@p15e/counter", type: "module", exports: { ".": "./src/program.ts" } }),
  );
  const file = path.join(pkg, "src/program.ts");
  const write = (text: string) => fs.writeFileString(file, `${text}\nexport { counter as program };\n`);
  yield* write(yield* counterSource);

  return { home, file, write, relative: "counter/src/program.ts" };
});

/** Start and watch use the same root, entry and counter copy, so unchanged bytes have one hash. The
 *  build's selection is the app's table with the counter swapped for the copy, as `src/build.ts`
 *  swaps a program, so every program the brain boots is built. The watch covers only the copy: it
 *  builds each program on its own, and only the copy is ever saved. */
export const fixtureBuild = Effect.fnUntraced(function* (
  copy: Pick<Effect.Success<typeof fixture>, "home" | "file">,
  out: string,
) {
  const counter = { name: PROGRAM, package: copy.file, export: "program" };
  const watch = { root: copy.home, entry: `${APP}/src/brain.ts`, programs: [counter] };
  const programs = [...Arr.filter(selected, (p) => p.name !== PROGRAM), counter];
  const built = yield* build({ ...watch, programs, out, files: [], ledger: [], chaos: false });

  return { ...built, watch };
});

/** A key pair for the founder, made by ssh-keygen in the scoped home; only its public line is read. */
const founderKey = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const key = `${home}/person`;
    yield* Effect.sync(() => execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", key]));

    return { key, line: Str.trim(yield* fs.readFileString(`${key}.pub`)) };
  });

/** The instance, as dev.ts composes it, on the fixture copy: build, start, then watch. Every answer
 *  the watcher gives is put on `answers`. */
export const instance = (copy: Effect.Success<typeof fixture>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "p15h." });
    const founder = yield* founderKey(home);
    // The pair stays held until the instance that used its port is gone.
    const port = yield* Effect.acquireRelease(heldPort(), (held) => held.release);
    const built = yield* fixtureBuild(copy, `${home}/build`);

    const handle = yield* localInstance(
      built,
      yield* RecordWireTest.startupFixture({
        home,
        name: "p15-reload",
        person: PERSON,
        founder: founder.line,
        window: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        port: port.port,
      }),
    );

    const answers = yield* Queue.unbounded<unknown>();
    // The watcher's paths are relative to the copy's folder, so no fact or line names this machine.
    yield* Effect.forkScoped(
      Stream.runForEach(
        watchPrograms({
          ...built.watch,
          install: handle.install,
          failed: handle.failed,
        }),
        (answer) => Queue.offer(answers, answer),
      ),
    );

    return { home, founder, url: `http://127.0.0.1:${port.port}`, handle, answers };
  });

/** Wait for an answer that belongs to the save, within one deadline, including skipped no-ops. */
export const nextAnswer = <A>(answers: Queue.Queue<A>, ms = 60_000, accept: (answer: A) => boolean = () => true) =>
  Effect.gen(function* () {
    while (true) {
      const answer = yield* Queue.take(answers);

      if (accept(answer)) {
        return answer;
      }
    }
  }).pipe(Effect.timeoutOrElse({ duration: ms, orElse: () => Effect.die("the watcher gave no answer") }));

/** How dev's run ended: its exit code, or no code and the failure that says why, as when a signal
 *  killed it. */
const DevEnd = Schema.Union([
  Schema.TaggedStruct("Code", { code: Schema.Int }),
  Schema.TaggedStruct("NoCode", { cause: Schema.Defect() }),
]);

/** dev's stdout ended before it printed the line a law waits for. */
export class DevExited extends Schema.TaggedError<DevExited, { readonly brand: unique symbol }>()("DevExited", {
  /** How dev's run ended. */
  end: DevEnd,
  /** The last lines dev wrote to stderr. */
  stderr: Schema.String,
}) {}

/** dev still runs but printed no wanted line by the deadline. */
export class DevSilent extends Schema.TaggedError<DevSilent, { readonly brand: unique symbol }>()("DevSilent", {
  /** The last lines dev wrote to stderr. */
  stderr: Schema.String,
}) {}

/** The last 20 lines of what dev wrote to stderr, in order, without the final newline. */
const tail = (text: string) =>
  pipe(
    text,
    Str.split("\n"),
    (lines) => (Arr.last(lines).pipe(Option.contains("")) ? Arr.dropRight(lines, 1) : lines),
    Arr.takeRight(20),
    Arr.join("\n"),
  );

/** What dev wrote to stderr, as the wait reads it. */
interface DevStderr {
  /** Everything read so far. */
  readonly text: Effect.Effect<string>;
  /** Ends once the reader has read the last byte, or failed. Never ends while any process holds the pipe. */
  readonly closed: Effect.Effect<void>;
}

/** Reads dev's stderr in a fiber of the scope. `chunks` grows as the reader reads, and `closed` ends
 *  with the reader, once the stream has ended or failed. */
export const readStderr = Effect.fnUntraced(function* <E>(bytes: Stream.Stream<Uint8Array, E>) {
  const chunks: Array<string> = [];
  const reader = yield* Effect.forkScoped(
    Stream.runForEach(Stream.decodeText(bytes), (text) => Effect.sync(() => chunks.push(text))),
  );
  const stderr: DevStderr & { readonly chunks: ReadonlyArray<string> } = {
    chunks,
    text: Effect.sync(() => Arr.join(chunks, "")),
    closed: Effect.asVoid(Fiber.await(reader)),
  };

  return stderr;
});

/** How long the wait gives dev's stderr reader to finish after dev's exit code arrives. A process dev
 *  started can hold the pipe open, so the wait never waits for the pipe alone (Go's Cmd.WaitDelay). */
export const STDERR_GRACE = "1 second";

/** The wait for one of dev's lines. It takes the lines dev printed in order, so a wanted line printed
 *  before the end is always found. Once stdout has ended and every line was taken, it fails with how
 *  dev ended, its exit code or why it has none, in place of a timeout that says nothing about why. It
 *  fails as soon as stderr's reader ends, or STDERR_GRACE after the exit code, so the tail holds dev's
 *  last lines. Both failures name the tail of dev's stderr; DevSilent reads it without waiting. */
export const heard =
  <E>(lines: Queue.Dequeue<string, Cause.Done>, exit: Effect.Effect<number, E>, stderr: DevStderr, ms = 60_000) =>
  (accept: (line: string) => boolean): Effect.Effect<string, DevExited | DevSilent> =>
    Effect.gen(function* () {
      while (true) {
        const line = yield* Queue.take(lines);

        if (accept(line)) {
          return line;
        }
      }
    }).pipe(
      Effect.catchTag("Done", () =>
        Effect.gen(function* () {
          const end = yield* exit.pipe(
            Effect.match({
              onSuccess: (code) => DevEnd.members[0].make({ code }),
              onFailure: (cause) => DevEnd.members[1].make({ cause }),
            }),
          );

          // dev's exit code can arrive before its last stderr bytes are read (Node's `exit` event).
          yield* stderr.closed.pipe(Effect.timeoutOption(STDERR_GRACE));

          return yield* DevExited.make({ end, stderr: tail(yield* stderr.text) });
        }),
      ),
      Effect.timeoutOrElse({
        duration: ms,
        orElse: () => Effect.flatMap(stderr.text, (text) => DevSilent.make({ stderr: tail(text) })),
      }),
    );

/** Runs dev.ts's real CLI and printer, with the fixture's build and watch configuration. */
export const cli = Effect.fnUntraced(function* (
  copy: Effect.Success<typeof fixture>,
  fakeBytes: ReadonlyArray<number>,
) {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "p15cli." });
  const founder = yield* founderKey(home);
  const port = yield* Effect.acquireRelease(heldPort(), (held) => held.release);
  const wrapper = `${copy.home}/build.ts`;
  yield* fs.writeFileString(
    wrapper,
    `import { fixtureBuild } from ${Formatter.formatJson(import.meta.url)};
export const build = (options) => fixtureBuild(${Formatter.formatJson({ home: copy.home, file: copy.file })}, options.out);
`,
  );
  const original = yield* fs.readFileString(`${APP}/dev.ts`);
  // Inject a made-up bearer through Effect's random service. Never open the control-token file.
  const random = `${copy.home}/random.ts`;
  yield* fs.writeFileString(
    random,
    `
import { Layer } from "effect";
import { SecureRandom as Real } from "effect/crypto";
export { Digest } from "effect/crypto";
const bytes = ${Formatter.formatJson(fakeBytes)};
export const SecureRandom = { layerWebCrypto: Layer.succeed(Real.SecureRandom,
  Real.make(size => size === 32 ? Uint8Array.from(bytes) : crypto.getRandomValues(new Uint8Array(size)))) };
`,
  );
  const entry = `${copy.home}/dev.ts`;
  yield* fs.writeFileString(
    entry,
    pipe(
      original,
      Str.replace('"effect/crypto"', Formatter.formatJson(random)),
      Str.replace('"./src/build.ts"', Formatter.formatJson(wrapper)),
      Str.replace('"./src/environment.ts"', Formatter.formatJson(`${APP}/src/environment.ts`)),
      Str.replace('"./src/local-instance.ts"', Formatter.formatJson(`${APP}/src/local-instance.ts`)),
      Str.replace('"./src/settings.ts"', Formatter.formatJson(`${APP}/src/settings.ts`)),
    ),
  );
  const env = { ...process.env };
  delete env.TYPESAFE_API_KEY;

  const child = yield* ChildProcess.make(
    process.execPath,
    [
      entry,
      "--child",
      `--parent=${process.pid}`,
      "--name=p15-reload",
      `--person=${PERSON}`,
      `--founder=${founder.line}`,
      `--port=${port.port}`,
      "--window=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    ],
    {
      cwd: APP,
      env: { ...env, FABRIKA_HOME: home },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      forceKillAfter: "3 seconds",
    },
  );

  const lines = yield* Queue.unbounded<string, Cause.Done>();
  const stdout: Array<string> = [];
  yield* Effect.forkScoped(
    Stream.splitLines(Stream.decodeText(child.stdout)).pipe(
      Stream.tap((line) => Effect.sync(() => stdout.push(line))),
      Stream.orDie,
      Stream.runIntoQueue(lines),
    ),
  );
  const stderr = yield* readStderr(child.stderr);

  // A signal ends dev with no exit code: exitCode fails then, and the wait names that failure.
  const nextLine = heard(lines, child.exitCode.pipe(Effect.map(Number)), stderr);

  yield* nextLine((line) => pipe(line, Str.startsWith('{"ready":')));

  return { home, founder, stdout, stderr: stderr.chunks, nextLine, url: `http://127.0.0.1:${port.port}` };
});

// A flush moves a span while the instance runs: its record writes the row, and only then does the
// queue delete it. So every queue is read before any record. A span that left a queue before that
// read is already in its record, and the read of the records comes later. Read the other way
// around, a flush between the two reads hides the span from both.
const QUEUED = ["unsent"];

const DELIVERED = ["spans", "content", "measurements"];

/** Span rows and error content only. No key file, control socket file or built source is read. */
export const spanOutputs = Effect.fnUntraced(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const outputs: Array<unknown> = [];

  for (const wanted of [QUEUED, DELIVERED]) {
    // Listed again for the records: a first delivery makes its record's file.
    for (const file of yield* fs.glob("**/*.sqlite", { root: home, dot: true })) {
      yield* Effect.scoped(
        Effect.gen(function* () {
          // The real instance's persisted span output, which it owns: opened read-only, with nothing set.
          const db = yield* TestDatabase.open(`${home}/${file}`, { readOnly: true }).pipe(Effect.orDie);

          const tables = new Set(
            Arr.map(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all(), (row) => row.name),
          );

          for (const table of wanted) {
            if (tables.has(table)) {
              outputs.push(...db.prepare(`SELECT * FROM ${table}`).all());
            }
          }
        }),
      );
    }
  }

  return outputs;
});

/** Decode both the node queue and delivered record rows, deduplicated by span id. */
export const rebuildSpans = (outputs: ReadonlyArray<unknown>) => {
  const pending = Schema.Struct({ row: Schema.fromJsonString(SpanRow) });

  const delivered = Schema.Struct({
    spanId: SpanRow.fields.spanId,
    name: SpanRow.fields.name,
    attributes: Schema.fromJsonString(SpanRow.fields.attributes),
  });

  const found = new Map<string, typeof delivered.Type>();

  for (const output of outputs) {
    const queued = Schema.decodeUnknownOption(pending)(output);
    const row = Option.isSome(queued) ? Option.some(queued.value.row) : Schema.decodeUnknownOption(delivered)(output);

    if (Option.isSome(row) && row.value.name === "watch.rebuild") {
      found.set(row.value.spanId, row.value);
    }
  }

  return [...found.values()];
};
