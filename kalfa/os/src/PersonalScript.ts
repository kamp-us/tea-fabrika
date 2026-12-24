import {
  Step,
  check,
  checkArgs,
  inspectScript,
  read,
  type Checked,
  type Fault,
  type Line,
  type LineHost,
  type Range,
  type Reply,
  type ScriptFile,
  type Selected,
} from "@kalfa/fabsh";
import type { Sender } from "@kalfa/identity";
import { type Process, Program } from "@kalfa/program";
import { type Array as Lists, Effect, Equal, Match, Option, Result, Schema } from "effect";

import { Saved, isProfile, type File, type At } from "./FileLedger.ts";
import type { Local } from "./Files.ts";
import {
  Choice,
  localRoom,
  previous,
  projection,
  resolvePath,
  roomPath,
  type Switch,
} from "./Profile.ts";
import { fingerprint } from "./RoutingLedger.ts";
import { selection } from "./Selection.ts";
import { failure, type SendFailed } from "./Send.ts";
import type { SendDoor } from "./Tree.ts";
import { strict } from "./TreeLedger.ts";

type Query<A> = Effect.Effect<A, SendFailed, SendDoor>;
type Submission = Parameters<LineHost["Service"]["prepare"]>[0];
interface Host extends Local {
  readonly home: string;
  readonly senders: Lists.NonEmptyReadonlyArray<Sender>;
  readonly read: (at: At) => Query<File | undefined>;
  readonly choices: Query<readonly Choice[]>;
  readonly localAccess: (room: string) => Query<void>;
  readonly visible: (
    choice: Choice,
  ) => Effect.Effect<Option.Option<Switch | undefined>, never, SendDoor>;
}
type Dependency = NonNullable<ReturnType<ScriptFile["programs"]["get"]>>;
interface Script {
  readonly file: Saved;
  readonly script: ScriptFile;
  readonly version: string;
  readonly children: ReadonlyMap<string, Script>;
  readonly declaration: Program.Declaration;
  readonly contract: Result.Result.Success<ReturnType<typeof inspectScript>>;
}
export interface PersonalStart extends Script {
  readonly issuer: typeof Process.Id.Type;
  readonly request: Program.DeliveryId;
  readonly senders: Lists.NonEmptyReadonlyArray<Sender>;
  readonly path: string;
  readonly room: string;
  readonly checked: Extract<Checked, { _tag: "start" | "summon" }>;
  readonly steps: Result.Result.Success<ReturnType<typeof checkArgs>>;
  readonly fresh: Query<void>;
}
type Problem = Fault | SendFailed;
const missing = (range: Range): Fault => ({
  code: "unknown-program",
  range,
  related: [],
  explanation: "Check the selected source.",
});
const stale = { _tag: "stale" } as const;
const unavailable = { _tag: "unavailable" } as const;
const clean = { _tag: "clean" } as const;
const handleOf = (home: string, file: Saved) => ({
  path: roomPath(home, file.room) + "/" + file.name,
  revision: file.revision,
});
const reference = ({ room, name, id, revision }: File): Saved => ({ room, name, id, revision });

/** A check owns its exact dependencies. Nothing survives as an executable cache. */
function inspection(host: Host) {
  const { home, tree, shell = {} } = host;
  const evidence: Query<boolean>[] = [];
  const local: Query<boolean>[] = [];
  const sources = new Map<string, string>();
  const bindings: Schema.Json[] = [];
  const fresh = Effect.gen(function* () {
    for (const test of [...evidence, ...local])
      if (!(yield* test)) return yield* failure("conflict");
  });
  const installed = Effect.fnUntraced(function* (name: string, range: Range, path?: string) {
    if (!tree) return yield* failure("unavailable");
    const lookup = Effect.gen(function* () {
      const pick = selection({ ...shell, profile: [] }, tree, "/", {
        source: name,
        id: Program.DeliveryId.make("inspect"),
        entry: "exec",
        choices: path ? [{ name, room: path, origin: range }] : [],
      });
      yield* pick.select(name, range);
      return pick.programs.get(name)!;
    }).pipe(
      Effect.mapError((cause) =>
        "code" in cause
          ? cause
          : cause.reason === "unavailable"
            ? failure("unavailable", cause)
            : missing(range),
      ),
    );
    const result = yield* Effect.result(lookup);
    if (Result.isFailure(result)) {
      const fault = result.failure;
      if ("code" in fault) {
        evidence.push(
          Effect.gen(function* () {
            const now = yield* Effect.result(lookup);
            if (Result.isSuccess(now)) return false;
            if (!("code" in now.failure)) return yield* now.failure;
            return Equal.equals(fault, now.failure);
          }),
        );
      }
      return yield* Effect.fail(fault);
    }
    const found = result.success;
    evidence.push(
      lookup.pipe(
        Effect.map(
          (now) =>
            Equal.equals(now.source, found.source) &&
            Equal.equals(now.read, found.read) &&
            Equal.equals(now.declaration, found.declaration),
        ),
        Effect.mapError((cause) => failure("unavailable", cause)),
      ),
    );
    return { ...found, room: found.source.room, registration: found.source.registration };
  });
  const readFile = Effect.fnUntraced(function* (at: At) {
    const file = yield* host.read(at);
    local.push(Effect.map(host.read(at), (current) => Equal.equals(current, file)));
    return file;
  });
  // Several files may import the same one. It is read and checked once here, and `fresh` still looks at it again. A file that is
  // still being loaded is not in this map, so one that imports itself is refused below.
  const loaded = new Map<string, Script>();
  const load = Effect.fnUntraced(function* (
    file: File,
    parents: readonly string[] = [],
  ): Effect.fn.Return<Script, Problem, SendDoor> {
    const handle = handleOf(home, file);
    sources.set(handle.path, file.text);
    const parsed = read(file.text, "script", handle);
    if (parsed.faults[0]) return yield* Effect.fail(parsed.faults[0]);
    const programs = new Map<string, Dependency>();
    const actors = new Map<string, Dependency>();
    const children = new Map<string, Script>();
    for (const node of parsed.normalized) {
      const item = Match.value(node).pipe(
        Match.tag("import", "requirement", (i) => i),
        Match.orElse(() => undefined),
      );
      if (!item) continue;
      if ("actor" in item) {
        const name = item.actor.text;
        const lookup = () => {
          const binding = shell.local?.(file.room, name);
          if (binding && binding.to.room !== file.room) return;
          return binding ?? shell.top?.(name);
        };
        const actor = lookup();
        local.push(Effect.sync(() => Equal.equals(actor, lookup())));
        if (!actor) return yield* Effect.fail(missing(item.actor.range));
        bindings.push([name, actor.to, actor.registration, actor.version]);
        actors.set(name, { ...actor, room: actor.to.room });
        continue;
      }
      const { text: name, range } = item.name;
      const base = roomPath(home, file.room);
      const path = resolvePath(home, base, item.room.text);
      if (!path) return yield* Effect.fail(missing(range));
      const room = localRoom(home, path);
      if (!room) {
        const from = item.room.text.startsWith("/") ? item.room.text : path;
        const choice = yield* installed(name, range, from);
        // Without its checked connections, a script would look like a native program.
        if (choice.script && !choice.paths)
          return yield* Effect.fail<Fault>({
            code: "contract",
            range,
            related: [],
            explanation: "This computer cannot check the steps of this script.",
          });
        programs.set(name, choice);
        continue;
      }
      const at = room + "/" + name;
      let nested = loaded.get(at);
      if (!nested) {
        const child = yield* readFile({ room, name: name + ".fab" });
        if (!child || child.id === file.id || parents.includes(child.id))
          return yield* Effect.fail(missing(range));
        nested = yield* load(child, [...parents, file.id]).pipe(
          Effect.mapError((problem) =>
            "code" in problem ? { ...problem, related: [...problem.related, range] } : problem,
          ),
        );
        loaded.set(at, nested);
      }
      children.set(name, nested);
      // The version covers the child's own steps, so only now can the checked
      // connections carry the exact registration and version selected here.
      const registration = path + "/" + name;
      const { version } = nested;
      sources.set(registration, nested.script.source);
      const { declaration, paths } = yield* Effect.fromResult(
        inspectScript({ ...nested.script, handle: { path: registration, revision: version } }),
      );
      programs.set(name, { room, registration, declaration, version, paths });
    }
    const script = {
      source: file.text,
      handle,
      home,
      name: file.name.replace(/\.fab$/u, ""),
      programs,
      actors,
    };
    const parsedScript = yield* Effect.fromResult(inspectScript(script));
    const steps = parsedScript.slots.map(({ start }) => start);
    const versions: Schema.Json[] = [];
    for (const start of steps) {
      const step = programs.get(start.program.text)!;
      versions.push([step.registration, step.version]);
      for (const { value } of start.args) if ("start" in value) steps.push(value.start);
    }
    const version = fingerprint([file.text, versions]);
    return {
      file: reference(file),
      script,
      version,
      children,
      declaration: parsedScript.declaration,
      contract: parsedScript,
    };
  });
  const advice = (fault: Fault) => {
    const { range } = fault;
    const text = sources.get(range.source?.path ?? "") ?? "";
    const breaks = read(text, "script").tokens.filter(
      (t) => t.kind === "break" && t.range.end <= range.start,
    );
    return {
      ...fault,
      _tag: "broken" as const,
      line: breaks.length + 1,
      column: 1 + range.start - (breaks.at(-1)?.range.end ?? 0),
    };
  };
  const callingRoom = Effect.fnUntraced(function* (path: string) {
    const room = localRoom(home, path);
    if (room) {
      yield* host.localAccess(room);
      local.push(Effect.as(host.localAccess(room), true));
      return room;
    }
    if (!tree) return yield* failure("unavailable");
    const open = tree
      .open(path)
      .pipe(
        Effect.mapError((cause) =>
          failure(cause.reason === "unavailable" ? "unavailable" : "denied", cause),
        ),
      );
    const { read } = yield* open;
    evidence.push(
      Effect.gen(function* () {
        const now = yield* open;
        if (!Equal.equals(read, now.read)) return false;
        yield* tree
          .resume(read)
          .pipe(
            Effect.mapError((cause) =>
              failure(cause.reason === "unavailable" ? "unavailable" : "denied", cause),
            ),
          );
        return true;
      }),
    );
    return read.room;
  });
  return { load, installed, readFile, fresh, bindings, advice, sources, callingRoom };
}

const validate = (script: Script, args: unknown): Result.Result<PersonalStart["steps"], Fault> =>
  Result.gen(function* () {
    const checked = yield* checkArgs(script.contract, args);
    const steps = [...checked.steps];
    for (const step of steps) {
      const child = script.children.get(step.program.name);
      if (child) yield* validate(child, step.args);
      for (const value of Object.values(step.args)) if (Schema.is(Step)(value)) steps.push(value);
    }
    return checked;
  });
export function personalScripts(host: Host) {
  const latest = new Map<string, symbol>();
  const diagnostics = Effect.fnUntraced(function* (input: Saved) {
    const saved = yield* Schema.decodeUnknownEffect(
      Saved,
      strict,
    )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
    const probe = inspection(host);
    const file = yield* probe.readFile({ room: saved.room, name: saved.name });
    if (!file || !Equal.equals(saved, reference(file))) return stale;
    const token = Symbol();
    latest.set(file.id, token);
    const advice = yield* Effect.gen(function* () {
      if (isProfile(file)) {
        const handle = handleOf(host.home, file);
        probe.sources.set(handle.path, file.text);
        const { fault } = projection(file.text, handle, host.home);
        return fault ? probe.advice(fault) : clean;
      }
      yield* probe.load(file);
      return clean;
    }).pipe(
      Effect.catch((problem) =>
        Effect.succeed("code" in problem ? probe.advice(problem) : unavailable),
      ),
    );
    const valid = yield* Effect.result(probe.fresh);
    if (Result.isFailure(valid)) {
      if (valid.failure.reason === "conflict") return stale;
      if (valid.failure.reason === "unavailable") return unavailable;
      return yield* valid.failure;
    }
    if (latest.get(file.id) !== token) return stale;
    latest.delete(file.id);
    return advice;
  });
  const select = () => {
    const waiting = new Map<Program.DeliveryId, string>();
    const prepare = Effect.fnUntraced(
      function* (
        issuer: typeof Process.Id.Type,
        path: string,
        line: Submission,
        node: Line,
      ): Effect.fn.Return<Reply | { line: Submission }, Problem, SendDoor> {
        const choices = yield* host.choices;
        const { home } = host;
        const probe = inspection(host);
        const fresh = Effect.gen(function* () {
          yield* probe.fresh;
          if (!Equal.equals(yield* host.choices, choices)) return yield* failure("conflict");
        });
        const pin = (work: Schema.Json) => {
          const key = fingerprint([path, line.source, work]);
          if (waiting.has(line.id)) return waiting.get(line.id) === key;
          waiting.set(line.id, key);
          return true;
        };
        return yield* Effect.gen(function* (): Effect.fn.Return<
          Reply | { line: Submission },
          Problem,
          SendDoor
        > {
          const scripts = new Map<string, Script>();
          const programs = new Map<string, Selected>();
          const explicit = new Map(line.choices.map((c) => [c.name, c]));
          const selected = new Map(choices.map((c) => [previous(c).name, c]));
          const publicChoices: Submission["choices"][number][] = [];
          const privateRoute = (route: string) =>
            route.endsWith(home) || route.includes(home + "/");
          const resolve = Effect.fnUntraced(function* (
            name: string,
            range: Range,
            checking = true,
          ) {
            const override = explicit.get(name);
            const choice = override ? undefined : selected.get(name);
            if (choice && !Choice.guards.selected(choice)) {
              const offer = Option.getOrUndefined(yield* host.visible(choice));
              const fault = missing(range);
              if (offer) {
                if (offer.previous.room === offer.proposed.room) {
                  publicChoices.push({ ...offer.proposed, origin: range });
                  if (checking)
                    programs.set(name, yield* probe.installed(name, range, offer.proposed.room));
                  return;
                }
                const question = Choice.guards.declined(choice)
                  ? "No source selected."
                  : "Choose a source.";
                return yield* Effect.fail({
                  ...fault,
                  code: "source",
                  explanation: question + " " + offer.previous.room + " or " + offer.proposed.room,
                  room: offer.proposed.room,
                });
              }
              return yield* Effect.fail(fault);
            }
            const source = override ? resolvePath(home, path, override.room) : choice?.source.room;
            if ((override && !source) || (source && !resolvePath(home, home, source)))
              return yield* Effect.fail(missing(range));
            const room = source ? localRoom(home, source) : undefined;
            if (room) {
              const file = yield* probe.readFile({ room, name: name + ".fab" });
              if (!file) return yield* Effect.fail(missing(range));
              const script = yield* probe.load(file);
              scripts.set(name, script);
              programs.set(name, {
                declaration: script.declaration,
                version: script.version,
                source: { room, registration: source + "/" + name },
              });
            } else {
              if (source) {
                if (!source.startsWith("/") || privateRoute(source))
                  return yield* Effect.fail(missing(range));
                publicChoices.push({ room: source, name, origin: range });
              }
              if (checking) programs.set(name, yield* probe.installed(name, range, source));
            }
          });
          const pass = () => {
            if (!pin(["public", publicChoices])) return { _tag: "confirmationRequired" as const };
            // The rooms of this person's own agents are the project's, though they are under their folder.
            const ownAgent = path.startsWith(home + "/agents/") && !path.split("/").includes("..");
            if (publicChoices.length && privateRoute(path) && !ownAgent)
              return { _tag: "pending" as const };
            return { line: { ...line, choices: publicChoices } };
          };
          const imports = Match.value(node).pipe(
            Match.tag("imports", (n) => n),
            Match.orElse(() => undefined),
          );
          if (imports) {
            for (const item of imports.names) yield* resolve(item.text, item.range, false);
            // Never forward a local route in the original line, even if it ends in a public room.
            if (!scripts.size && publicChoices.every((c) => c.room === imports.room.text))
              return pass();
            yield* fresh;
            return { _tag: "local" };
          }
          const top = Match.value(node).pipe(
            Match.tag("start", (n) => n.program),
            Match.tag("summon", (n) => n.start.program),
            Match.orElse(() => undefined),
          );
          const names = new Set([...selected.keys(), ...explicit.keys()]);
          // Ask the checker when a program argument could use a private selection.
          // An ordinary public call needs no local project connection.
          const args = "args" in node ? node.args : "start" in node ? node.start.args : [];
          const pending = [...args];
          let nested = false;
          while (pending.length) {
            const { value } = pending.pop()!;
            if ("start" in value) {
              pending.push(...value.start.args);
              nested = names.has(value.start.program.text);
            } else nested = names.has(value.text);
            if (nested) break;
          }
          if (!nested && (!top || !names.has(top.text))) return pass();
          if (top && !nested) {
            yield* resolve(top.text, top.range, false);
            if (!scripts.size) return pass();
          }
          const actors = new Map<string, Selected>();
          if ("actor" in node) {
            const room =
              localRoom(home, path) ??
              (yield* (
                host.tree?.open(path).pipe(
                  Effect.map((entry) => entry.read.room),
                  Effect.mapError((cause) => failure("unavailable", cause)),
                ) ?? Effect.succeed(undefined)
              ));
            const actor =
              (room && host.shell?.local?.(room, node.actor.text)) ||
              host.shell?.top?.(node.actor.text);
            if (actor) actors.set(node.actor.text, actor);
          }
          let call: Checked;
          for (;;) {
            const result = check(line.source, line.entry, { programs, actors, imports: names });
            if (Result.isSuccess(result)) {
              call = result.success;
              break;
            }
            const fault = result.failure;
            const name = line.source.slice(fault.range.start, fault.range.end);
            if (fault.code !== "unknown-program" || programs.has(name))
              return yield* Effect.fail(fault);
            yield* resolve(name, fault.range);
          }
          if (!scripts.size) return pass();
          const script = "start" in call ? scripts.get(call.start.program.name) : undefined;
          const steps =
            script && "start" in call
              ? yield* Effect.fromResult(validate(script, call.start.args))
              : undefined;
          const room = yield* probe.callingRoom(path);
          yield* fresh;
          if (
            !pin([
              "private",
              room,
              [...programs.values()].map((p) => [p.source ?? null, p.version]),
              probe.bindings,
              steps?.encoded ?? null,
            ])
          )
            return { _tag: "confirmationRequired" };
          if (!script || !steps || !("start" in call)) return { _tag: "pending" };
          if (!host.receive) return { _tag: "pending" };
          return yield* host.receive({
            ...script,
            issuer,
            path,
            room,
            request: line.id,
            senders: host.senders,
            checked: call,
            steps,
            fresh,
          });
        }).pipe(Effect.tapError((cause) => ("code" in cause ? fresh : Effect.void)));
      },
      (effect, _issuer, _path, line) =>
        Effect.tapError(effect, (cause) =>
          Effect.sync(() => {
            if ("reason" in cause && cause.reason === "unavailable" && !waiting.has(line.id))
              waiting.set(line.id, "unavailable");
          }),
        ),
    );
    const sources = Effect.map(
      host.choices,
      (choices) =>
        new Map(
          choices.map((choice) => {
            const { name, room } = previous(choice);
            return [
              name,
              Choice.guards.selected(choice) && !localRoom(host.home, room) ? room : undefined,
            ];
          }),
        ),
    );
    return { sources, prepare, settle: (id: Program.DeliveryId) => waiting.delete(id) };
  };
  return { select, diagnostics };
}
