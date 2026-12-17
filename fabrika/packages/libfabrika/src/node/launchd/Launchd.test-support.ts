import { readlinkSync, symlinkSync } from "node:fs"; // edge: Effect's FileSystem takes and gives a link's target as text, and a target that is not valid UTF-8 needs bytes

// P19 fabrika/. Scoped real disk, controlled process edge. This never executes launchctl or plutil.
import { NodeServices } from "@effect/platform-node";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Function from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import type * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";

import { BrainControl } from "../../desktop/BrainControl.ts";
import * as BrainFilesTest from "../../desktop/BrainFilesTest.ts";
import * as ServiceTest from "../../desktop/BrainServiceTest.ts";
import { BrainSpec } from "../../desktop/BrainSpec.ts";
import * as Launchd from "./BrainControlLaunchd.ts";

type Response = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly signal?: string;
  // A process that ignores SIGTERM. `started` runs once it is alive; `gone` is its own exit.
  readonly stubborn?: { readonly started: Effect.Effect<void>; readonly gone: Effect.Effect<void> };
};

type Seen = {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly options: ChildProcess.CommandOptions;
};

const failure = (method: string) =>
  PlatformError.systemError({ _tag: "PermissionDenied", module: "FileSystem", method });

export const open = Effect.fn("LaunchdTest.open")(function* (
  fault: BrainFilesTest.Fault | "spawn" = "none",
  answer: Response | ((args: ReadonlyArray<string>, spec: BrainSpec) => Effect.Effect<Response>) = {
    code: 0,
    stdout: "",
    stderr: "",
  },
  input: Partial<BrainSpec> = {},
  directoryName = "",
  replacement?: BrainFilesTest.Replacement,
  flags: Record<string, string> = {},
) {
  const fs = yield* FileSystem.FileSystem,
    path = yield* Path.Path;

  const temporary = yield* fs.makeTempDirectoryScoped({ prefix: "p19-unit-" });
  const folder = directoryName === "" ? temporary : path.join(temporary, directoryName);
  yield* fs.makeDirectory(folder, { recursive: true });
  const home = yield* fs.realPath(folder);
  const plist = path.join(home, "brain.plist");

  const competing = yield* replacement === undefined
    ? Effect.succeed(null)
    : fs.makeTempDirectoryScoped({ directory: home, prefix: ".competing-" });

  let swapped: BrainFilesTest.Dirent | null = null;
  // The competing writer writes once. A later removal races nobody.
  let raced = false;
  let failing = true;
  let directoryFault = fault === "directory-sync";

  const events: Array<string> = [],
    seen: Array<Seen> = [],
    jobs: Array<unknown> = [];

  const spec = yield* Schema.decodeEffect(BrainSpec)({
    home,
    executable: path.join(home, "Electron"),
    args: [path.join(home, "brain.mjs"), "spaces & <angles> 雪"],
    build: "p19-test-build",
    ...input,
    url: "http://127.0.0.1:18787",
  });

  const spawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) =>
      Effect.gen(function* () {
        if (command._tag !== "StandardCommand") {
          return yield* failure("pipeline");
        }

        if (fault === "spawn") {
          return yield* failure("spawn");
        }

        const args = Arr.map(command.args, (arg) => String(arg));
        seen.push({ executable: command.command, args, options: command.options });
        const supplied = Predicate.isFunction(answer) ? yield* answer(args, spec) : answer;

        let response: Response = {
          ...supplied,
          stderr: Function.pipe(
            supplied.stderr,
            Str.replace("test.p19.brain", Str.split(args.at(-1) ?? "", "/").at(-1) ?? ""),
          ),
        };

        if (Function.pipe(command.command, Str.endsWith("launchctl")) && !args.includes("print")) {
          response = { code: 0, stdout: "", stderr: "" };
        }

        if (Function.pipe(command.command, Str.endsWith("id"))) {
          response = { code: 0, stdout: "501\n", stderr: "" };
        }

        if (Function.pipe(command.command, Str.endsWith("plutil"))) {
          if (fault === "compile") {
            return yield* failure("compile");
          }

          const input = args.at(-1) ?? "";

          const data = yield* fs.readFileString(input).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))),
            Effect.mapError(() => failure("compile")),
          );

          jobs.push(data);
          const body = Formatter.formatJson(data);
          const output = args[args.indexOf("-o") + 1];

          if (output !== undefined && output !== "-") {
            yield* fs.writeFileString(output, body);
          }

          response = { code: 0, stdout: output === "-" ? body : "", stderr: "" };
        }

        const bytes = (text: string) => Stream.make(new TextEncoder().encode(text));
        const stubborn = supplied.stubborn;
        const killed = yield* Deferred.make<void>();

        const signaled = (signal: string) =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "Unknown",
              module: "ChildProcess",
              method: "exitCode",
              pathOrDescriptor: `${command.command} ${Arr.join(args, " ")}`,
              // The installed platform-node 4.1.2 exposes termination signals only in this cause.
              cause: new Error(`Process interrupted due to receipt of signal: '${signal}'`),
            }),
          );

        return yield* Effect.acquireRelease(
          Effect.suspend(() => {
            events.push("spawn");

            return stubborn?.started ?? Effect.void;
          }).pipe(
            Effect.map(() => {
              const exitCode =
                stubborn !== undefined
                  ? Deferred.await(killed).pipe(Effect.andThen(signaled("SIGKILL")))
                  : response.signal === undefined
                    ? Effect.succeed(ChildProcessSpawner.ExitCode(response.code))
                    : signaled(response.signal);

              return ChildProcessSpawner.makeHandle({
                pid: ChildProcessSpawner.ProcessId(81),
                exitCode,
                // A signal fails exitStatus as it fails exitCode: BrainControlLaunchd reads only exitCode's failure
                // (https://github.com/kamp-us/tea-fabrika/issues/3235 moves it to exitStatus's Signaled).
                exitStatus: Effect.map(exitCode, (code) => ({ _tag: "Exited", code })),
                isRunning: Effect.succeed(false),
                kill: () => Effect.void,
                stdin: Sink.drain,
                stdout: bytes(response.stdout),
                stderr: bytes(response.stderr),
                all: bytes(response.stdout + response.stderr),
                getInputFd: () => Sink.drain,
                getOutputFd: () => Stream.empty,
                unref: Effect.succeed(Effect.void),
              });
            }),
          ),
          () =>
            Effect.gen(function* () {
              if (stubborn !== undefined) {
                // As platform-node 4.1.2's terminateProcessGroup: SIGTERM, then SIGKILL only after
                // `forceKillAfter`. With no `forceKillAfter` it waits for the process's own exit.
                events.push("SIGTERM");
                const grace = command.options.forceKillAfter;

                if (grace === undefined) {
                  yield* stubborn.gone;
                } else {
                  // Its own exit ends the wait early, as the real spawner's exit listener does.
                  const exited = yield* stubborn.gone.pipe(Effect.timeoutOption(grace));

                  if (Option.isNone(exited)) {
                    events.push("SIGKILL");
                    yield* Deferred.succeed(killed, undefined);
                  }
                }
              }

              events.push("release");
            }),
        );
      }),
    ),
  );

  // Reads an entry as it is on disk: lstat and readLink, so a symlink is never followed.
  const dirent = Effect.fnUntraced(function* (file: string) {
    const stat = yield* fs
      .lstat(file)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));

    if (stat === null) {
      return null;
    }

    if (stat.type === "SymbolicLink") {
      return BrainFilesTest.Dirent.cases.symlink.make({ target: yield* fs.readLink(file) });
    }

    if (stat.type === "Directory") {
      const files: Record<string, string> = {};

      for (const name of yield* fs.readDirectory(file)) {
        files[name] = yield* fs.readFileString(path.join(file, name));
      }

      return BrainFilesTest.Dirent.cases.directory.make({ files });
    }

    const mode = stat.mode & 0o777;
    // A generated mode may refuse its owner's read. Open it for the read, then put the mode back.
    yield* fs.chmod(file, 0o600);
    const bytes = yield* fs.readFileString(file);
    yield* fs.chmod(file, mode);

    return BrainFilesTest.Dirent.cases.file.make({ bytes, mode });
  });

  // A link's target as the bytes on disk. `readLink` gives text, which loses what is not UTF-8.
  const linkBytes = (file: string) => Effect.sync(() => Array.from(readlinkSync(file, "buffer")));

  const links = Effect.gen(function* () {
    const held: Array<ReadonlyArray<number>> = [];

    for (const folder of Arr.filter(yield* fs.readDirectory(home), (name) =>
      Function.pipe(name, Str.startsWith(".brain-")),
    )) {
      for (const name of yield* fs.readDirectory(path.join(home, folder))) {
        const file = path.join(home, folder, name);

        if ((yield* fs.lstat(file)).type === "SymbolicLink") {
          held.push(yield* linkBytes(file));
        }
      }
    }

    const stat = yield* fs
      .lstat(plist)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));

    return { path: stat?.type === "SymbolicLink" ? yield* linkBytes(plist) : null, held };
  });

  const replace = Effect.fnUntraced(function* (
    checkpoint: BrainFilesTest.Replacement["checkpoint"],
    // Our plist's bytes, read right before the capture took it.
    ours: string,
  ) {
    if (replacement?.checkpoint !== checkpoint || competing === null) {
      return;
    }

    raced = true;
    const entry = replacement.competing;
    const staged = path.join(competing, "dirent");

    if (entry._tag === "opaque") {
      yield* Effect.sync(() => symlinkSync(Buffer.from(entry.target), staged));

      // A file system that refuses these bytes throws above. One that changes them stops here.
      if (
        Arr.join(Arr.map(yield* linkBytes(staged), String), ",") !==
        Arr.join(Arr.map(entry.target, String), ",")
      ) {
        return yield* Effect.die("this file system did not keep the link's target bytes");
      }
    } else if (entry._tag === "file" || entry._tag === "private" || entry._tag === "copy") {
      yield* fs.writeFileString(staged, entry._tag === "copy" ? ours : entry.bytes);
      yield* fs.chmod(staged, entry._tag === "file" ? entry.mode : 0o600);
    } else if (entry._tag === "symlink") {
      const target = path.join(home, "other.plist");

      if (!entry.dangling) {
        yield* fs.writeFileString(target, "foreign-target");
      }

      yield* fs.symlink(entry.path === "relative" ? "other.plist" : target, staged);
    } else {
      yield* fs.makeDirectory(staged);
      yield* fs.writeFileString(path.join(staged, "kept"), entry.bytes);
      // A rename cannot put a directory over a file, so the competing writer removes the file first.
      yield* fs.remove(plist, { force: true });
    }

    // Rename a distinct inode into place, so the old job's bytes are not what sits at the path.
    yield* fs.rename(staged, plist);
    swapped = yield* dirent(plist);
    events.push(`replace:${checkpoint}`);
  });

  const disk = Layer.succeed(FileSystem.FileSystem, {
    ...fs,
    open: (file, options) =>
      fs.open(file, options).pipe(
        Effect.map(
          // The node handle keeps its members on its prototype, so each one is forwarded by name.
          (handle): FileSystem.File => ({
            [FileSystem.FileTypeId]: FileSystem.FileTypeId,
            get stat() {
              return handle.stat;
            },
            // A getter, as on the handle, so each sync reads the fault switches when it is taken.
            get sync() {
              return Effect.sync(() => {
                if (file === home) {
                  events.push("directory-sync");
                }

                events.push("sync");
                events.push(`sync:${file}`);
              }).pipe(
                Effect.andThen(
                  (failing && fault === "sync") || (directoryFault && file === home)
                    ? Effect.fail(failure("sync"))
                    : handle.sync,
                ),
              );
            },
            seek: (offset, from) => handle.seek(offset, from),
            read: (buffer, options) => handle.read(buffer, options),
            readAlloc: (size, options) => handle.readAlloc(size, options),
            truncate: (length) => handle.truncate(length),
            write: (buffer) => handle.write(buffer),
            writeAll: (buffer) => handle.writeAll(buffer),
          }),
        ),
      ),
    link: (from, to) =>
      Effect.sync(() => {
        events.push("publish");
        events.push(`publish:${from}`);
      }).pipe(
        Effect.andThen(fault === "publish" ? Effect.fail(failure("link")) : fs.link(from, to)),
      ),
    // Removal captures the plist by renaming it away. A competing writer can land on either side.
    rename: (from, to) =>
      Effect.gen(function* () {
        events.push("replaced");

        if (from !== plist || replacement === undefined || raced) {
          return yield* fs.rename(from, to);
        }

        const ours = yield* fs.readFileString(plist);
        yield* replace("before-capture", ours);
        yield* fs.rename(from, to);
        yield* replace("after-capture", ours);
      }),
  });

  const settings = yield* ServiceTest.timing(flags);

  const context = yield* Layer.build(
    Launchd.layer(spec, settings).pipe(
      Layer.provide(Layer.mergeAll(disk, spawner, Digest.layerWebCrypto)),
    ),
  );

  return {
    recover: Effect.sync(() => {
      failing = false;
      directoryFault = false;
    }),
    failDirectorySync: Effect.sync(() => {
      directoryFault = true;
    }),
    control: Context.get(context, BrainControl),
    spec,
    home,
    seen,
    jobs,
    events,
    settings,
    native: Layer.mergeAll(disk, spawner, Digest.layerWebCrypto),
    read: fs.exists(path.join(home, "brain.plist")).pipe(
      Effect.flatMap((exists) =>
        exists ? fs.readFileString(path.join(home, "brain.plist")) : Effect.succeed(null),
      ),
      Effect.orDie,
    ),
    seed: (text: string) =>
      fs.writeFileString(path.join(home, "brain.plist"), text).pipe(Effect.orDie),
    entries: fs.readDirectory(home).pipe(Effect.orDie),
    dirent: dirent(plist).pipe(Effect.orDie),
    swapped: Effect.sync(() => swapped),
    links: links.pipe(Effect.orDie),
  };
});

export const nodeFiles: BrainFilesTest.Open = (fault, replacement) =>
  open(fault, undefined, undefined, undefined, replacement).pipe(
    Effect.provide(NodeServices.layer),
  );
