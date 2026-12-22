import { Effect, FileSystem, Option, Path, Schema } from "effect";
import type { Digest } from "effect/crypto";

import { checksum, input, services, synchronous } from "./build-proof.ts";
import type { BuildError } from "./BuildError.ts";
import { ProgramVersion } from "./version.ts";

const Versions = Schema.Struct({
  interpreter: ProgramVersion,
  runner: ProgramVersion,
  startup: ProgramVersion,
});
const Record = Schema.Struct({
  versions: Versions,
  files: Schema.NonEmptyArray(Schema.NonEmptyString),
  tree: Schema.NonEmptyString,
  checksum: Schema.NonEmptyString,
});
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Record), {
  onExcessProperty: "error",
});

type Capture<A> = Effect.Effect<A, BuildError, Path.Path | Digest.Digest>;
type Build<A> = Effect.Effect<A, BuildError, Path.Path | Digest.Digest | FileSystem.FileSystem>;
interface Source {
  readonly load: Capture<string | undefined>;
  readonly save: (text: string) => Build<void>;
  readonly capture: (files?: readonly string[]) => Capture<string>;
  readonly snapshot: (files?: readonly string[], required?: readonly string[]) => Build<string>;
  readonly verify?: (files: readonly string[]) => Build<void>;
  readonly derive: Build<{
    entries: Readonly<Record<string, string>>;
    versions: typeof Versions.Type;
    files: readonly string[];
  }>;
}

const optional = (error: BuildError) =>
  Effect.logDebug("Installed version cache unavailable", error);

export const publish = Effect.fnUntraced(
  function* (file: string, text: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.dirname(file);
    yield* fs.makeDirectory(directory, { recursive: true });
    // Use a private directory on the same volume. The default scoped release
    // turns a cleanup failure into a defect, but this cache is optional.
    const stage = yield* Effect.acquireRelease(
      fs.makeTempDirectory({ directory, prefix: "installed-" }),
      (dir) =>
        fs
          .remove(dir, { recursive: true, force: true })
          .pipe(Effect.catchTag("PlatformError", (cause) => optional(input(cause)))),
    );
    const temporary = path.join(stage, path.basename(file));
    yield* fs.writeFileString(temporary, text, { flag: "wx" });
    yield* fs.rename(temporary, file);
  },
  Effect.scoped,
  Effect.mapError(input),
);

const current = Effect.fnUntraced(
  function* (source: Source) {
    const record = Option.getOrUndefined(decode(yield* source.load));
    if (!record) return;
    const { checksum: saved, ...data } = record;
    if ((yield* checksum(data)) === saved && (yield* source.capture(data.files)) === data.tree)
      return data;
  },
  Effect.catchTag("BuildError", (cause) => Effect.as(optional(cause), undefined)),
);

const observe = Effect.fnUntraced(function* (source: Source) {
  const hit = yield* current(source);
  const tree = hit?.tree ?? (yield* source.capture());
  return { hit, tree };
});

const calculate = Effect.fnUntraced(function* (source: Source) {
  const { entries, versions, files } = yield* source.derive;
  if (
    entries["InterpreterBuild.ts"] !== versions.interpreter ||
    entries["RunnerBuild.ts"] !== versions.runner ||
    entries["StartupBuild.ts"] !== versions.startup
  )
    return yield* input(new Error("Version assigned to the wrong installed program"));
  return { versions, files };
});

// Node may load implementations long before the first call. Even an initial
// failure must stay pinned. Only the checked result is shared by callers.
export function reader(source: Source) {
  const before = Effect.runSync(observe(source).pipe(Effect.provide(synchronous), Effect.result));
  const read = Effect.gen(function* () {
    const { hit, tree: initial } = yield* Effect.fromResult(before);
    const { versions, files } = hit ?? (yield* calculate(source));
    const tree = yield* source.snapshot(files);
    if ((hit ? tree : yield* source.snapshot(undefined, files)) !== initial)
      return yield* input(new Error("The loaded host changed"));
    if (source.verify) yield* source.verify(files);
    if (!hit) {
      const data = { versions, files, tree };
      yield* checksum(data).pipe(
        Effect.flatMap((checksum) => source.save(JSON.stringify({ ...data, checksum }))),
        Effect.catchTag("BuildError", optional),
      );
    }
    return { versions: Object.freeze(versions), files };
  });
  return Effect.runSync(Effect.cached(read.pipe(Effect.provide(services))));
}
