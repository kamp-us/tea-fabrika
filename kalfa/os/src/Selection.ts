import { check, type Fault, type LineHost, type Range, type Selected } from "@kalfa/fabsh";
import { Entry, TreeRefused } from "@kalfa/kernel";
import { Program } from "@kalfa/program";
import { Effect, Equal, Result, Schema } from "effect";

import type { Fabsh } from "./Fabsh.ts";
import { mismatch, PackRefused } from "./Pack.ts";
import { Read } from "./Read.ts";
import { Tree } from "./Tree.ts";
import { ProgramVersion } from "./version.ts";

type Submission = Parameters<LineHost["Service"]["prepare"]>[0];
const direct = (path: string, name: string) => (path === "/" ? "" : path) + "/" + name;

const Source = Schema.Struct({
  room: Read.fields.room,
  name: Entry.fields.name,
  registration: Schema.NonEmptyString,
  version: ProgramVersion,
});
export const Evidence = Schema.Struct({ source: Source, read: Read });
type Resolved = Selected & typeof Evidence.Type & { readonly program?: Program.Any };
const valid = Schema.is(Entry.fields.name);
const invalid = () => new TreeRefused({ reason: "invalid" });

/** Walk the actual route, including a child before .., without filesystem normalization. */
export const resolve = Effect.fnUntraced(function* (
  tree: Tree["Service"],
  base: string,
  room: string,
  home?: string,
) {
  const parts = room.split("/");
  const first = parts[0];
  const start = first === "" ? "/" : first === "~" ? home : base;
  if (!start) return yield* invalid();
  let path = start;
  let listing = yield* tree.open(path);
  if (room === "/") return { path, listing };
  for (const part of parts.slice(first === "" || first === "~" ? 1 : 0)) {
    if (part === ".") continue;
    if (part === "..") {
      if (path === "/") return yield* invalid();
      path = path.slice(0, path.lastIndexOf("/")) || "/";
    } else {
      if (!valid(part)) return yield* invalid();
      path = direct(path, part);
    }
    listing = yield* tree.open(path);
  }
  return { path, listing };
});

const missing = () => new PackRefused({ reason: "missing" });
export const search = Effect.fnUntraced(function* (
  tree: Tree["Service"],
  name: string,
  range: Range,
) {
  const matches = Effect.fnUntraced(function* (path: string) {
    const listing = yield* tree.open(path);
    return listing.entries.some((e) => e.kind === "program" && e.name === name)
      ? { path, listing }
      : undefined;
  });
  const builtin = yield* matches("/bin");
  if (builtin) return builtin;
  const packs = yield* tree.open("/packs");
  const found = [];
  for (const entry of packs.entries) {
    if (entry.kind !== "room") continue;
    const hit = yield* matches("/packs/" + entry.name);
    if (hit) found.push(hit);
  }
  if (!found[0]) return yield* missing();
  if (found.length > 1)
    return yield* Effect.fail({
      code: "ambiguous",
      range,
      related: [],
      explanation:
        "Choose a source with from: " + found.map((hit) => direct(hit.path, name)).join(", "),
    } satisfies Fault);
  return found[0];
});

export function selection(options: Fabsh, tree: Tree["Service"], base: string, line: Submission) {
  const programs = new Map<string, Resolved>();
  const select = Effect.fnUntraced(
    function* (name: string, range: Range) {
      const explicit = line.choices.find((c) => c.name === name);
      const profile = options.profile?.find((c) => c.name === name);
      const origin = explicit?.origin ?? profile?.origin;
      const { path, listing } = explicit
        ? yield* resolve(tree, base, explicit.room, options.home)
        : profile
          ? yield* resolve(tree, profile.base, profile.room, options.home)
          : yield* search(tree, name, range);
      const entry = listing.entries.find((e) => e.name === name);
      if (entry?.kind !== "program" || !Schema.is(ProgramVersion)(entry.id))
        return yield* missing();
      const { read } = listing;
      const registration = direct(path, name);
      const source = { room: read.room, name, registration, version: entry.id };
      const pack = options.packs?.get(path.split("/")[2] ?? "");
      let program: Program.Any | undefined;
      let declaration: Program.Declaration;
      if (path.startsWith("/packs/") && pack) {
        const inspection = yield* pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
        if (
          !Equal.equals(inspection.read, read) ||
          inspection.version !== entry.id ||
          inspection.name !== name ||
          inspection.room !== read.room
        )
          return yield* mismatch();
        if (inspection._tag === "script") {
          if (!options.script) return yield* mismatch();
          declaration = yield* options.script(inspection);
        } else {
          const loaded = yield* pack.resolve(inspection).pipe(Effect.provideService(Tree, tree));
          if (loaded.name !== registration || loaded.version !== entry.id) return yield* mismatch();
          program = loaded.program;
          declaration = loaded.declaration;
        }
      } else {
        const current = options.direct?.get(registration);
        if (!current || current.room !== read.room || current.version !== entry.id)
          return yield* mismatch();
        declaration = current.declaration;
      }
      const inspected = Program.inspect(declaration);
      if (Result.isFailure(inspected) || inspected.success.name !== name)
        return yield* mismatch(inspected);
      yield* tree.resume(read);
      programs.set(name, {
        source,
        read,
        declaration,
        ...(program ? { program } : {}),
        version: entry.id,
        ...(origin ? { origin } : {}),
      });
    },
    (effect, name, range) =>
      Effect.mapError(effect, (cause) => {
        if ("code" in cause || cause.reason === "unavailable") return cause;
        const origin = line.choices.find((c) => c.name === name)?.origin;
        return {
          code: "unknown-program",
          range,
          related: origin ? [origin] : [],
          explanation: "This program is unavailable.",
        } satisfies Fault;
      }),
  );
  const checked = Effect.fnUntraced(function* (actors: ReadonlyMap<string, Selected>) {
    const imports = new Set([...line.choices, ...(options.profile ?? [])].map((c) => c.name));
    // Ask only for names reached by the checker. An ordinary word may look like a program.
    for (;;) {
      const result = check(line.source, line.entry, { actors, programs, imports });
      if (Result.isSuccess(result)) return result.success;
      const problem = result.failure;
      const name = line.source.slice(problem.range.start, problem.range.end);
      if (problem.code !== "unknown-program" || programs.has(name))
        return yield* Effect.fail(problem);
      yield* select(name, problem.range);
    }
  });
  return { select, checked, programs };
}
