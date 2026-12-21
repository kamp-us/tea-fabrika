import { createHash } from "node:crypto";

import { Effect, Option, Result, Schema } from "effect";

import { type BuildError, failure } from "./BuildError.ts";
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
const checksum = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

interface Source {
  readonly load: () => string | undefined;
  readonly save: (text: string) => void;
  readonly snapshot: (files?: readonly string[], required?: readonly string[]) => string;
  readonly observed?: (files: readonly string[]) => void;
  readonly derive: Effect.Effect<
    {
      entries: Readonly<Record<string, string>>;
      versions: typeof Versions.Type;
      files: readonly string[];
    },
    BuildError
  >;
}

function current(source: Source) {
  const record = Option.getOrUndefined(decode(source.load()));
  if (!record) return;
  const { checksum: saved, ...data } = record;
  if (checksum(data) === saved && source.snapshot(data.files) === data.tree) return data;
}

const invalid = (cause: unknown) => failure("input", cause);

// Capture the checkout when the implementation loads, even if the first call comes much later.
// A missing inventory requires a wider snapshot until the compiler identifies its inputs.
export function reader(source: Source) {
  const hit = Result.getOrUndefined(Result.try(() => current(source)));
  const before = Result.try({ try: () => hit?.tree ?? source.snapshot(), catch: invalid });
  const read = Effect.gen(function* () {
    const initial = yield* Effect.fromResult(before);
    const fresh = hit ? undefined : yield* source.derive;
    if (
      fresh &&
      (fresh.entries["InterpreterBuild.ts"] !== fresh.versions.interpreter ||
        fresh.entries["RunnerBuild.ts"] !== fresh.versions.runner ||
        fresh.entries["StartupBuild.ts"] !== fresh.versions.startup)
    )
      return yield* invalid(new Error("Version assigned to the wrong installed program"));
    const built = hit ?? fresh!;
    const tree = yield* Effect.try({
      try: () => {
        const proof = source.snapshot(built.files);
        if ((hit ? proof : source.snapshot(undefined, built.files)) !== initial)
          throw new Error("The loaded host changed");
        source.observed?.(built.files);
        return proof;
      },
      catch: invalid,
    });
    if (!hit) {
      const data = { versions: built.versions, files: built.files, tree };
      // A read-only checkout still has the checked result in memory.
      Result.try(() => source.save(JSON.stringify({ ...data, checksum: checksum(data) })));
    }
    return Object.freeze(built.versions);
  });
  return Effect.runSync(Effect.cached(read));
}
