import { isName, read } from "@kalfa/fabsh";
import { Directory, Entry } from "@kalfa/kernel";
import { Program } from "@kalfa/program";
import { Effect, FileSystem, Path, Predicate, Redacted, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import { type BuildError, failure } from "./BuildError.ts";
import { transfer } from "./BuiltProof.ts";
import { type Checked, faultIn, mismatch, mount, PackRefused, type Unread } from "./Pack.ts";
import { TreeChange } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

interface Native {
  readonly path: string;
  readonly version: ProgramVersion;
  readonly load: Effect.Effect<unknown, PackRefused>;
}
type File =
  | Native
  | { readonly path: string; readonly bytes: Uint8Array }
  | { readonly path: string };
const invalid = (cause?: unknown) =>
  new PackRefused({ reason: "invalid", cause: Redacted.make(cause) });
const input = (cause: unknown) => failure("input", cause);
/** What a script that cannot be read does to its pack. A host that tells people which scripts it leaves out asks for "leave out". */
type OnUnread = "refuse" | "leave out";

const script = Effect.fnUntraced(function* (
  path: string,
  bytes: Uint8Array,
  unread: OnUnread,
): Effect.fn.Return<Checked, PackRefused, Digest.Digest> {
  const digest = yield* Digest.Digest;
  // The bytes themselves, so a file that is no text has a version too. For text this is the version it always had.
  const prefix = new TextEncoder().encode("kalfa/os/script/1\0");
  const named = new Uint8Array(prefix.length + bytes.length);
  named.set(prefix);
  named.set(bytes, prefix.length);
  const version = ProgramVersion.make(yield* digest.digestHex(Digest.sha256, named));
  const without = (why: Unread, cause: unknown) =>
    unread === "refuse"
      ? Effect.fail(invalid(cause))
      : Effect.succeed<Checked>({ path, version, detail: { _tag: "unreadable", why } });
  const text = Result.try(() =>
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
  );
  if (Result.isFailure(text)) return yield* without({ _tag: "text" }, text.failure);
  const { success: source } = text;
  const reading = read(source, "script", { path, revision: version });
  const [fault] = reading.faults;
  if (fault) return yield* without(faultIn(source, fault), reading.faults);
  return { path, version, detail: { _tag: "script", reading } };
});

export const native = Effect.fnUntraced(function* (
  path: string,
  name: string,
  file: Native,
): Effect.fn.Return<Checked, PackRefused> {
  const { version, load: original } = file;
  const load = original.pipe(Effect.catchDefect((cause) => Effect.fail(mismatch(cause))));
  const module = yield* load;
  if (!Predicate.isObject(module) || module.version !== version) return yield* mismatch();
  // The two exports are opaque until Program checks their identities and all the callbacks.
  const declaration = Object.getOwnPropertyDescriptor(module, "declaration")?.value;
  const implementation = Object.getOwnPropertyDescriptor(module, "implementation")?.value;
  const description = yield* Effect.fromResult(Program.inspect(declaration)).pipe(
    Effect.mapError(mismatch),
  );
  if (description.name !== name) return yield* mismatch();
  const program = yield* Effect.fromResult(
    Program.bind({ declaration, implementation }, { name: path }),
  ).pipe(Effect.mapError(mismatch));
  const selected = yield* Effect.cached(
    Effect.gen(function* () {
      const current = yield* load;
      if (
        !Predicate.isObject(current) ||
        current.version !== version ||
        current.declaration !== declaration ||
        current.implementation !== implementation
      )
        return yield* mismatch();
      const supervise = (options: Program.SuperviseOptions<never>) => {
        const supervised = Program.supervise(program, options);
        transfer(original, { declaration, implementation, version }, path, supervised);
        return supervised;
      };
      return Object.freeze({
        name: path,
        version,
        declaration,
        implementation,
        program,
        supervise,
      });
    }),
  );
  return { path, version, detail: { _tag: "native", description }, load: selected };
});

const valid = (part: string) => Schema.is(Entry.fields.name)(part) && isName(part);
const suffix = /\.fab(?:\.ts)?$/u;

/** Fold the entire installation before returning any changes to the installer. */
export const assemble = Effect.fnUntraced(function* (
  pack: string,
  files: ReadonlyArray<File>,
  unread: OnUnread = "refuse",
) {
  const digest = yield* Digest.Digest;
  const directory = new Directory();
  const changes: Array<typeof TreeChange.cases.added.Type> = [];
  const rooms = new Map<string, Map<string, Checked>>();
  const add = Effect.fnUntraced(function* (parent: string, entry: typeof Entry.Type) {
    const change = TreeChange.cases.added.make({ parent, entry });
    if (!Schema.is(TreeChange)(change)) return yield* invalid();
    yield* Effect.fromResult(directory.apply(change)).pipe(
      Effect.mapError(
        (cause) => new PackRefused({ reason: "duplicate", cause: Redacted.make(cause) }),
      ),
    );
    changes.push(change);
  });
  if (!valid(pack)) return yield* invalid();
  for (const file of files) {
    if (!suffix.test(file.path)) continue;
    const parts = [pack, ...file.path.replace(suffix, "").split("/")];
    if (!parts.every(valid)) return yield* invalid();
    const name = parts.pop()!;
    let room = "packs";
    for (const part of parts) {
      const child = directory.rooms.get(room)?.entries.get(part);
      if (child && child.kind !== "room") return yield* new PackRefused({ reason: "duplicate" });
      if (child) {
        room = child.id;
        continue;
      }
      // A fresh host must reproduce the original installation, even after a source edit.
      // Directory forbids reusing that id if the installed room has since moved.
      const id =
        "pack-" +
        (yield* digest.digestHex(
          Digest.sha256,
          new TextEncoder().encode("kalfa/os/pack-room/1\0" + room + "/" + part),
        ));
      yield* add(room, { kind: "room", id, name: part });
      rooms.set(id, new Map());
      room = id;
    }
    const path = "/packs/" + parts.join("/") + "/" + name;
    const checked =
      "load" in file
        ? yield* native(path, name, file)
        : "bytes" in file
          ? yield* script(path, file.bytes, unread)
          : undefined;
    if (!checked) return yield* invalid();
    yield* add(room, { kind: "program", id: checked.version, name });
    rooms.get(room)!.set(name, checked);
  }
  return mount(changes, rooms);
});

const skipped = new Set([
  "node_modules",
  "dist",
  ".turbo",
  "coverage",
  "fixtures",
  "tests",
  "__tests__",
]);
interface Compiled {
  readonly inputs: ReadonlyMap<string, string>;
}
type Compile<A extends Compiled> = (
  entry: string,
) => Effect.Effect<A, BuildError, FileSystem.FileSystem | Path.Path | Digest.Digest>;

// Node caches the entry and its imports by URL for the lifetime of the host.
// Reserve all inputs together before loading. A changed graph needs a fresh host.
const imported = new Map<string, string>();
export const reserve = Effect.fnUntraced(function* ({ inputs }: Compiled) {
  for (const [url, hash] of inputs) {
    const previous = imported.get(url);
    if (previous !== undefined && previous !== hash)
      return yield* input(new Error("Native module changed since import"));
  }
  for (const [url, hash] of inputs) imported.set(url, hash);
});

/** Walk just this reviewed package, with no glob that can swallow a failed directory read. */
export const readFiles = Effect.fnUntraced(function* <A extends Compiled>(
  source: URL,
  compile: Compile<A>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(yield* path.fromFileUrl(source).pipe(Effect.mapError(input)));
  const pending = [root];
  const entries: Array<{ readonly path: string } & (A | { readonly bytes: Uint8Array })> = [];
  const documents: Array<{ readonly path: string; readonly bytes: Uint8Array }> = [];
  for (const directory of pending) {
    const stat = yield* fs.lstat(directory).pipe(Effect.mapError(input));
    if (stat.type !== "Directory") return yield* invalid();
    const children = yield* fs.readDirectoryEntries(directory).pipe(Effect.mapError(input));
    for (const child of children.toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      if (skipped.has(child.name)) continue;
      const file = path.join(directory, child.name);
      const info = yield* fs.lstat(file).pipe(Effect.mapError(input));
      if (info.type === "Directory") {
        pending.push(file);
        continue;
      }
      if (info.type === "SymbolicLink") return yield* invalid();
      const isDocument = child.name.endsWith(".md");
      if (!isDocument && !suffix.test(child.name)) continue;
      if (info.type !== "File") return yield* invalid();
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (child.name.endsWith(".fab.ts")) {
        const compiled = yield* compile(file);
        yield* reserve(compiled);
        entries.push({ ...compiled, path: relative });
      } else
        (isDocument ? documents : entries).push({
          path: relative,
          bytes: yield* fs.readFile(file).pipe(Effect.mapError(input)),
        });
    }
  }
  return { name: path.basename(root), files: entries, documents };
});
export const readPack = (source: URL, compile: Compile<Omit<Native, "path"> & Compiled>) =>
  Effect.flatMap(readFiles(source, compile), ({ name, files }) => assemble(name, files));
