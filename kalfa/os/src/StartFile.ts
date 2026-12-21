import { check, read, type Reading, type Selected } from "@kalfa/fabsh";
import { Directory, RoomId } from "@kalfa/kernel";
import { EntryId } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { native } from "./build-pack.ts";
import { installed, type mount, type PackRefused } from "./Pack.ts";
import type { Script as Scripts } from "./Script.ts";
import { type TreeChange } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

type Direct = Parameters<typeof native>[2] & { readonly room: string };
type Script = Omit<Direct, "load"> & { readonly reading: Reading };
type Plan = Effect.Success<ReturnType<typeof Scripts.prepare>>;
type Entry = Selected & {
  readonly plan?: Plan;
  readonly program: Program.Any;
  readonly version: ProgramVersion;
  readonly source: { room: string; registration: string };
};
export const prepareStartup = Effect.fn("os.startup.prepare")(function* (options: {
  readonly changes: ReadonlyArray<typeof TreeChange.cases.added.Type>;
  readonly direct: readonly Direct[];
  readonly packs: readonly ReturnType<typeof mount>[];
  readonly script?: (script: Script) => Effect.Effect<Plan, PackRefused>;
  readonly restart: Program.SuperviseOptions<never>["restart"];
}) {
  const tree = new Directory();
  const entries = new Map<string, Entry>();
  const versions = new Map<Program.Any, string>();
  const natives = new Map<Program.Any, () => Program.Any>();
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
        if (!options.script) return;
        const file = { path, version, room, reading: checked.detail.reading };
        const plan = yield* options.script(file);
        if (
          plan.registration !== path ||
          plan.version !== version ||
          plan.source !== file.reading.source ||
          plan.declaration.name !== entry.name ||
          plan.versions.get(plan.program) !== version ||
          !(yield* ProcessLedger.prepared(plan.program, path, plan.declaration, undefined))
        )
          return;
        for (const [program, id] of plan.versions) versions.set(program, id);
        entries.set(path, {
          program: plan.program,
          version,
          plan,
          declaration: plan.declaration,
          source: { room, registration: path },
        });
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
    if (!loaded || loaded.name !== path || loaded.version !== version) continue;
    const program = loaded.program;
    natives.set(program, () => loaded.supervise({ restart: options.restart }));
    entries.set(path, {
      program,
      version,
      declaration: loaded.declaration,
      source: { room, registration: path },
    });
  }
  // A script starts the exact child it prepared. Register each executable only once.
  for (const [path, entry] of entries) {
    const supervise = natives.get(entry.program);
    if (!supervise || versions.has(entry.program)) continue;
    const program = supervise();
    versions.set(program, entry.version);
    entries.set(path, { ...entry, program });
  }
  return { entries, versions, programs: Array.from(versions.keys()), tree };
});
export type Installation = Effect.Success<ReturnType<typeof prepareStartup>>;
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
  needs: Schema.Array(Schema.Struct({ role: Schema.NonEmptyString, name: Process.Name })),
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
      const needs = [...required].map((role) => ({ role, name: roles.get(role) ?? role }));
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
