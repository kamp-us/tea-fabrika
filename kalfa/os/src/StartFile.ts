import { check, read, type Reading, type Selected } from "@kalfa/fabsh";
import { Directory, RoomId } from "@kalfa/kernel";
import { EntryId } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { native } from "./build-pack.ts";
import { type Inspection, installed, mount, type Unread } from "./Pack.ts";
import type { prepareWithInterpreter } from "./Script.ts";
import { type TreeChange } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

type Direct = Parameters<typeof native>[2] & { readonly room: string };
export type Script = Omit<Direct, "load"> & { readonly reading: Reading };
export type Plan = Effect.Success<ReturnType<ReturnType<typeof prepareWithInterpreter>>>;
export type Entry = Selected & {
  readonly plan?: Plan;
  readonly program: Program.Any;
  readonly version: ProgramVersion;
  readonly source: { room: string; registration: string };
};
/** Why a program did not load. `ProjectLines.ts` has the words. */
export type Unloaded =
  | { readonly _tag: "role"; readonly role: string }
  | { readonly _tag: "borrows"; readonly operation: string }
  | Unread
  | { readonly _tag: "calls" | "circle" | "missing"; readonly program: string }
  | { readonly _tag: "code" };
const corrected = new Set<Unloaded["_tag"]>(["fault", "text", "circle", "missing"]);
/**
 * The scripts that a person has to correct, by path. The others wait for a later kalfa or for another program, as they are. Of a circle
 * only one script says so, but a person may correct any script in it.
 */
export const faultyIn = (unloaded: ReadonlyMap<string, Unloaded>) =>
  [...unloaded].flatMap(([path, why]) => {
    const seen = new Set<string>();
    let next: Unloaded | undefined = why;
    while (next && "program" in next && !seen.has(next.program)) {
      seen.add(next.program);
      next = unloaded.get(next.program);
    }
    return corrected.has(why._tag) || seen.has(path) ? [path] : [];
  });
/** Loads one script. By then every other program of the installation that can load is in `entries`. */
export type LoadScript = (
  script: Script,
  installed: {
    readonly entries: ReadonlyMap<string, Entry>;
    readonly scripts: ReadonlyMap<string, Script>;
    readonly tree: Directory;
    readonly unloaded: ReadonlyMap<string, Unloaded>;
  },
) => Effect.Effect<Plan, Unloaded>;
const prepared = new WeakSet<Entry>();
export const isNative = (entry: Entry) => prepared.has(entry);
export const prepareStartup = Effect.fn("os.startup.prepare")(function* (options: {
  readonly changes: ReadonlyArray<typeof TreeChange.cases.added.Type>;
  readonly direct: readonly Direct[];
  readonly packs: readonly ReturnType<typeof mount>[];
  readonly script?: LoadScript;
  readonly restart: ProcessLedger.Restart;
}) {
  const { restart } = options;
  if (!ProcessLedger.isRestart(restart))
    return yield* Effect.die(new Error("expected finite restart waits"));
  const tree = new Directory();
  const entries = new Map<string, Entry>();
  const versions = new Map<Program.Any, string>();
  const natives = new Map<string, Program.Any>();
  const files = new Map<string, Script>();
  const unloaded = new Map<string, Unloaded>();
  const scripts = new Map<string, { plan: Plan; room: string; version: ProgramVersion }>();
  const packs = options.packs.map(installed);
  const changes = [...options.changes, ...options.packs.flatMap((p) => p.changes)];
  for (const change of changes) yield* Effect.fromResult(tree.apply(change));
  for (const { parent: room, entry } of changes) {
    if (entry.kind !== "program" || !Schema.is(ProgramVersion)(entry.id)) continue;
    const version = entry.id;
    const parts = tree
      .route(room)
      .slice(1)
      .map((id) => {
        const parent = tree.rooms.get(id)!.parent!;
        return Array.from(tree.rooms.get(parent)!.entries.values()).find(
          (e) => e.kind === "room" && e.id === id,
        )!.name;
      });
    const path = "/" + [...parts, entry.name].join("/");
    const checked = packs.map((pack) => pack?.get(room)?.get(entry.name)).find(Boolean);
    const direct = options.direct.filter((d) => d.room === room && d.path === path);
    const load = Effect.gen(function* () {
      if (checked) {
        if (direct.length || checked.version !== version || checked.path !== path) return;
        if (checked.load) return yield* checked.load;
        const { detail } = checked;
        if (detail._tag === "unreadable") unloaded.set(path, detail.why);
        else files.set(path, { path, version, room, reading: detail.reading });
        return;
      } else if (
        !path.startsWith("/packs/") &&
        direct.length === 1 &&
        direct[0]!.version === version
      ) {
        const bound = yield* native(path, entry.name, direct[0]!);
        if (bound.load) return yield* bound.load;
      }
    });
    const loaded = Option.getOrUndefined(yield* Effect.option(load));
    if (!loaded || loaded.name !== path || loaded.version !== version) {
      if (!files.has(path) && !unloaded.has(path)) unloaded.set(path, { _tag: "code" });
      continue;
    }
    natives.set(path, loaded.program);
    const program = loaded.supervise({ restart });
    versions.set(program, version);
    const executable = Object.freeze({
      program,
      version,
      declaration: loaded.declaration,
      source: Object.freeze({ room, registration: path }),
    });
    prepared.add(executable);
    entries.set(path, executable);
  }
  if (options.script)
    for (const [path, file] of files) {
      const beside = { entries, scripts: files, tree, unloaded };
      const loaded = yield* Effect.result(options.script(file, beside));
      if (Result.isFailure(loaded)) {
        unloaded.set(path, loaded.failure);
        continue;
      }
      const { success: plan } = loaded;
      const { version, room, reading } = file;
      if (
        plan.registration === path &&
        plan.version === version &&
        plan.source === reading.source &&
        plan.declaration.name === path.slice(path.lastIndexOf("/") + 1) &&
        plan.versions.get(plan.program) === version &&
        (yield* ProcessLedger.prepared(plan.program, path, plan.declaration, undefined))
      )
        scripts.set(path, { plan, room, version });
    }
  // Each prepared root has a private runner for every imported script. Link from
  // the leaves up so the registry, startup and nested launches all use one runner.
  const link = (path: string): Plan | undefined => {
    const script = scripts.get(path);
    if (!script) return entries.get(path)?.plan;
    scripts.delete(path);
    const { plan, room, version } = script;
    const selected = new Map<Program.Any, string>();
    for (const [key, imported] of plan.imports) {
      if ("spec" in imported) {
        const installed = link(key);
        if (
          !installed ||
          installed.version !== imported.version ||
          installed.source !== imported.source ||
          !Equal.equals([...installed.actors], [...imported.actors])
        )
          return;
        for (const [program, id] of installed.versions) selected.set(program, id);
      } else {
        const entry = entries.get(key);
        if (!entry || entry.version !== imported.version || natives.get(key) !== imported.program)
          return;
        selected.set(entry.program, entry.version);
      }
    }
    const children = plan.children.map((child) => {
      const entry = entries.get(child.registration)!;
      return entry.plan ?? { ...child, program: entry.program };
    });
    const linked = plan.bind(children, selected);
    versions.set(linked.program, version);
    entries.set(path, {
      program: linked.program,
      version,
      plan: linked,
      declaration: linked.declaration,
      source: { room, registration: path },
    });
    return linked;
  };
  for (const path of scripts.keys()) link(path);
  if (options.script)
    for (const path of files.keys())
      if (!entries.has(path) && !unloaded.has(path)) unloaded.set(path, { _tag: "code" });
  // A room selects from these packs, so it runs the very program the registry holds.
  const registered = options.packs.map((pack, index) =>
    mount(
      pack.changes,
      new Map(
        Array.from(packs[index] ?? [], ([room, files]) => [
          room,
          new Map(
            Array.from(files, ([name, file]) => {
              const program = entries.get(file.path)?.program;
              return [
                name,
                file.load && program
                  ? { ...file, load: Effect.map(file.load, (loaded) => ({ ...loaded, program })) }
                  : file,
              ];
            }),
          ),
        ]),
      ),
    ),
  );
  return {
    entries,
    /** Each program that did not load, with why. A host that loads no scripts has none of them here. */
    unloaded,
    versions,
    programs: Array.from(versions.keys()),
    tree,
    /** Each pack by the name of its room in `/packs`. */
    packs: new Map(
      registered.flatMap((pack) =>
        pack.changes.flatMap(({ parent, entry }) =>
          parent === "packs" && entry.kind === "room" ? [[entry.name, pack] as const] : [],
        ),
      ),
    ),
  };
});
export type Installation = Effect.Success<ReturnType<typeof prepareStartup>> & {
  /** Its start lines refuse a script. Goes with https://github.com/kamp-us/tea-fabrika/pull/4518, which begins such a script. */
  readonly onlyAtPrompt?: true;
};
/**
 * The declaration of the very script that the project's start file runs, by its room and name. Its version needs no look: the installation's
 * own pack inspected it.
 */
export const scriptOf = ({ entries }: Installation, { room, name }: Inspection) =>
  Array.from(entries.values()).find(
    (entry) => entry.plan?.declaration.name === name && entry.source.room === room,
  )?.declaration;
export const File = Schema.Struct({
  request: EntryId,
  deploy: Schema.NonEmptyString,
  source: Schema.String,
});
export type File = typeof File.Type;
export const Line = Schema.Struct({ line: Schema.String, number: Schema.Int });
export const Definition = Schema.Struct({
  ...Line.fields,
  name: Process.Name,
  program: Schema.NonEmptyString,
  room: RoomId,
  version: ProgramVersion,
  args: Schema.optionalKey(Schema.Json),
  needs: Schema.Array(
    Schema.Struct({
      role: Schema.NonEmptyString,
      name: Process.Name,
      /** The line's `with` names the process, so it decides the program. */
      chosen: Schema.Boolean,
    }),
  ),
});
export type Definition = typeof Definition.Type;

function resolve(tree: Directory, room: string) {
  const route = room.startsWith("/") ? ["root"] : ["root", "etc"];
  const path: string[] = room.startsWith("/") ? [] : ["etc"];
  for (const part of room.split("/").slice(room.startsWith("/") ? 1 : 0)) {
    if (part === ".") continue;
    if (part === "..") {
      if (route.length === 1) return;
      route.pop();
      path.pop();
      continue;
    }
    const child = tree.rooms.get(route.at(-1)!)?.entries.get(part);
    if (child?.kind !== "room") return;
    route.push(child.id);
    path.push(part);
  }
  return "/" + path.join("/");
}

export function review(file: File, { tree, entries }: Installation) {
  const handle = { path: "/etc/start.fab", revision: file.deploy };
  const lines = file.source.split(/\r?\n/u).map((line, i) => {
    const { nodes, faults } = read(line, "exec", handle);
    return { line, number: i + 1, node: nodes[0], fault: faults[0] };
  });
  const imports = new Map<string, Entry | undefined>();
  const aliases = new Set<string>();
  const duplicates = new Set<string>();
  for (const { node } of lines) {
    if (node?._tag === "imports") {
      const path = resolve(tree, node.room.text);
      for (const { text } of node.names)
        imports.set(text, imports.has(text) ? undefined : entries.get(path + "/" + text));
    }
    if (node?._tag === "summon" && node.start.alias) {
      const name = node.start.alias.text;
      if (aliases.has(name)) duplicates.add(name);
      aliases.add(name);
    }
  }
  const programs = new Map([...imports].filter((pair): pair is [string, Entry] => !!pair[1]));
  const definitions = new Map<typeof Process.Name.Type, Definition>();
  const faults: Array<typeof Line.Type> = [];
  for (const { line, number, node, fault } of lines) {
    const location = { line, number };
    if (fault) faults.push(location);
    else if (node?._tag === "imports") {
      if (node.names.some((n) => !programs.has(n.text))) faults.push(location);
    } else if (node?._tag === "summon") {
      const result = check(
        line,
        "exec",
        { programs, actors: new Map(), imports: new Set(imports.keys()) },
        handle,
      );
      if (Result.isFailure(result) || result.success._tag !== "summon") {
        faults.push(location);
        continue;
      }
      const { start, alias } = result.success;
      const found = programs.get(start.program.name)!;
      const args = found.declaration.args;
      const wire = Schema.encodeUnknownResult(Schema.toCodecJson(Schema.Struct(args)))(start.args);
      const roles = new Map(start.bindings.map((b) => [b.role, b.actor]));
      const required = new Set(found.declaration.needs.map((n) => n.contract.role));
      if (found.plan) for (const role of found.plan.actors.keys()) required.add(role);
      // A script's own role that the project names no program for.
      for (const use of found.plan?.uses ?? [])
        if (use.choice._tag === "outstanding") required.add(use.role);
      const needs = [...required].map((role) => ({
        role,
        name: roles.get(role) ?? role,
        chosen: roles.has(role),
      }));
      if (
        !Schema.is(Process.Name)(alias) ||
        alias === "root" ||
        duplicates.has(alias) ||
        Result.isFailure(wire) ||
        start.bindings.some((b) => !required.has(b.role)) ||
        !Schema.is(Definition.fields.needs)(needs)
      ) {
        faults.push(location);
        continue;
      }
      definitions.set(alias, {
        ...location,
        name: alias,
        program: found.source.registration,
        room: found.source.room,
        version: found.version,
        ...(Object.keys(args).length ? { args: wire.success } : {}),
        needs,
      });
    } else if (node) faults.push(location);
  }
  return { definitions, faults };
}
