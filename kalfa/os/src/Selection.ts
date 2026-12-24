import {
  check,
  type checkPaths,
  type Fault,
  type LineHost,
  type Range,
  type Selected,
} from "@kalfa/fabsh";
import type { Visible } from "@kalfa/fabsh/terminal";
import { Entry, TreeRefused } from "@kalfa/kernel";
import { Program } from "@kalfa/program";
import { Effect, Equal, Match, Result, Schema } from "effect";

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
type Resolved = Selected &
  typeof Evidence.Type & {
    readonly program?: Program.Any;
    readonly paths?: Parameters<typeof checkPaths>[0];
    /** This pack entry is a script, even when its checked paths did not arrive. */
    readonly script?: true;
  };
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
  /** Whether what a pack has under this name is no match. */
  skips?: (path: string) => Effect.Effect<boolean, PackRefused | TreeRefused>,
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
    if (hit && !(skips && (yield* skips(hit.path)))) found.push(hit);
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

/** Only a script can be unreadable, and that is all `invalid` means here. Any other failure ends the lookup. */
const isScript = Effect.fnUntraced(function* (
  options: Fabsh,
  tree: Tree["Service"],
  path: string,
  name: string,
) {
  const pack = options.packs?.get(path.split("/")[2]!);
  if (!pack) return false;
  return yield* pack.inspect(path, name).pipe(
    Effect.provideService(Tree, tree),
    Effect.map((found) => found._tag === "script"),
    Effect.catchTag("PackRefused", (cause) =>
      cause.reason === "invalid" ? Effect.succeed(true) : Effect.fail(cause),
    ),
  );
});

const inspect = Effect.fnUntraced(function* (
  options: Fabsh,
  tree: Tree["Service"],
  path: string,
  listing: Effect.Success<ReturnType<typeof tree.open>>,
  name: string,
) {
  const entry = listing.entries.find((e) => e.name === name);
  if (entry?.kind !== "program" || !Schema.is(ProgramVersion)(entry.id)) return yield* missing();
  const { read } = listing;
  const registration = direct(path, name);
  const source = { room: read.room, name, registration, version: entry.id };
  const pack = options.packs?.get(path.split("/")[2] ?? "");
  if (path.startsWith("/packs/") && pack) {
    const inspection = yield* pack.inspect(path, name).pipe(Effect.provideService(Tree, tree));
    if (
      !Equal.equals(inspection.read, read) ||
      inspection.version !== entry.id ||
      inspection.name !== name ||
      inspection.room !== read.room
    )
      return yield* mismatch();

    return { source, read, pack, inspection };
  }
  const current = options.direct?.get(registration);
  if (!current || current.room !== read.room || current.version !== entry.id)
    return yield* mismatch();

  return { source, read, declaration: current.declaration, paths: current.paths };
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
          : yield* search(
              tree,
              name,
              range,
              options.bare === name ? (at) => isScript(options, tree, at, name) : undefined,
            );
      const choice = yield* inspect(options, tree, path, listing, name);
      const { source, read } = choice;
      let program: Program.Any | undefined;
      let declaration: Program.Declaration;
      let paths: Resolved["paths"];
      if (choice.inspection) {
        const { pack, inspection } = choice;
        if (inspection._tag === "script") {
          if (!options.script) return yield* mismatch();
          const described = yield* options.script(inspection);
          if ("paths" in described) ({ declaration, paths } = described);
          else declaration = described;
        } else {
          const loaded = yield* pack.resolve(inspection).pipe(Effect.provideService(Tree, tree));
          if (loaded.name !== source.registration || loaded.version !== source.version)
            return yield* mismatch();
          program = loaded.program;
          declaration = loaded.declaration;
        }
      } else {
        ({ declaration, paths } = choice);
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
        ...(paths ? { paths } : {}),
        ...(choice.inspection?._tag === "script" ? { script: true } : {}),
        version: source.version,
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

/** Build one prompt's public vocabulary without resolving an executable. */
export const descriptions = Effect.fnUntraced(function* (
  options: Fabsh,
  tree: Tree["Service"],
  base: string,
  choices: ReadonlyMap<string, string | undefined>,
) {
  const programs = new Map<string, Pick<Program.Description, "args">>();
  const imports = new Map<string, string[]>();
  const listings = new Map<string, Effect.Success<ReturnType<typeof tree.open>>>();
  const open = Effect.fnUntraced(function* (path: string) {
    const known = listings.get(path);
    if (known) return known;
    const listing = yield* tree.open(path);
    listings.set(path, listing);
    return listing;
  });
  const view = { ...tree, open };

  const declarations = new Map<string, Pick<Program.Description, "args">>();
  const collect = Effect.fnUntraced(function* (path: string) {
    if (imports.has(path)) return;
    const loaded = yield* Effect.result(open(path));
    if (Result.isFailure(loaded)) return;
    const names: string[] = [];
    for (const { name, kind } of loaded.success.entries) {
      if (kind !== "program") continue;
      const checked = yield* Effect.result(inspect(options, view, path, loaded.success, name));
      if (Result.isFailure(checked)) continue;
      const entry = checked.success;
      // Offer no script that a line could not start here.
      const known =
        entry.inspection?._tag === "script" &&
        options.script &&
        Result.isSuccess(yield* Effect.result(options.script(entry.inspection)));
      const description =
        "inspection" in entry
          ? Match.valueTags(entry.inspection, {
              native: ({ description }) => (description.name === name ? description : undefined),
              script: ({ reading }) =>
                !known || reading.faults.length
                  ? undefined
                  : {
                      args: Object.fromEntries(
                        reading.nodes.flatMap((n) =>
                          Match.value(n).pipe(
                            Match.tag("args", ({ items }) =>
                              items.map((i) => [i.name.text, { type: "Unknown" }]),
                            ),
                            Match.orElse(() => []),
                          ),
                        ),
                      ),
                    },
            })
          : Result.getOrUndefined(Program.inspect(entry.declaration));
      if (!description || ("name" in description && description.name !== name)) continue;
      names.push(name);
      declarations.set(direct(path, name), description);
    }
    imports.set(path, names);
  });
  yield* collect("/bin");
  const packs = yield* Effect.result(open("/packs"));
  if (Result.isSuccess(packs)) {
    for (const room of packs.success.entries)
      if (room.kind === "room") yield* collect("/packs/" + room.name);
  }
  yield* collect(base);
  const local = imports.get(base);
  if (local) imports.set(".", local);
  const names = new Set([
    ...Array.from(imports.values()).flat(),
    ...choices.keys(),
    ...(options.profile ?? []).map((c) => c.name),
  ]);
  for (const name of names) {
    const choice = choices.get(name);
    if (choices.has(name) && !choice) continue;
    const profile = options.profile?.find((c) => c.name === name);
    const result = yield* Effect.result(
      choice
        ? resolve(view, base, choice, options.home)
        : profile
          ? resolve(view, profile.base, profile.room, options.home)
          : search(view, name, { start: 0, end: 0 }),
    );
    if (Result.isFailure(result)) continue;
    const { path } = result.success;
    yield* collect(path);
    if (choice) imports.set(choice, imports.get(path) ?? []);
    const description = declarations.get(direct(path, name));
    if (description) programs.set(name, description);
  }
  for (const { read, entries } of listings.values()) {
    if (!Equal.equals((yield* tree.resume(read)).entries, entries)) return yield* invalid();
  }
  return { programs, imports } satisfies Pick<Visible, "programs" | "imports">;
});
