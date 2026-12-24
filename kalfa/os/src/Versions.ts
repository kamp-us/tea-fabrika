import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Option, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { savedOf } from "./Connections.ts";
import { declaration as Launch } from "./InterpreterBuild.ts";
import { failed } from "./OpenFailed.ts";
import { Input } from "./programs/Flow.ts";
import { scriptStart } from "./Script.ts";
import { childName, type Child, Choice, Selection } from "./ScriptRunner.ts";
import { keyOf } from "./Send.ts";
import { strict } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

type Start = ProcessLedger.Starting;
const Required = Schema.Struct({
  ...Selection.fields,
  process: Process.Name,
  id: Process.Id,
  path: Schema.Array(Schema.Natural),
});
type Required = typeof Required.Type;
const Availability = Schema.TaggedUnion({
  ready: { required: Schema.Array(Required) },
  waiting: { required: Schema.Array(Required), missing: Schema.NonEmptyArray(Required) },
});
const Build = Schema.Struct({
  ...Selection.fields,
  deployment: Schema.optionalKey(Schema.NonEmptyString),
  interpreter: Schema.optionalKey(Selection),
});
const Code = Schema.TaggedUnion({
  "code.loaded": Build.fields,
  "code.failed": { ...Selection.fields, reason: Schema.NonEmptyString },
  "code.refused": { ...Required.fields, reason: Schema.NonEmptyString },
});
const launchOf = Schema.decodeUnknownOption(Launch, strict);
export const choiceOf = Schema.decodeUnknownSync(Choice);
const key = (name: string, version?: string) => JSON.stringify([name, version]);
/** The choices a script saved at its start. They need no installed version. */
export const readChoice = (start: Start) => {
  const launch = Option.getOrUndefined(launchOf(start.args));
  return launch &&
    launch.name === start.process &&
    launch.room === start.room &&
    launch.registration === start.program &&
    launch.version === start.version &&
    (start.role === "flow" || start.role === "root")
    ? launch
    : undefined;
};

/** The same reader, for the jobs that wait for a version too. */
export const waitingOf = (executable: ReturnType<typeof installation>["executable"]) =>
  Object.assign((start: Start) => executable(start, { waiting: true }), {
    given: executable.given,
    lacksHelper: executable.lacksHelper,
  });

export function installation(
  programs: readonly Program.Any[],
  versions: ReadonlyMap<Program.Any, string>,
  deployment?: string,
  /** Whose starts count. Without it, every start on the ledger does. */
  owner?: Parameters<typeof ProcessLedger.foreignStarts>[1],
) {
  const entries = programs.map((program) => {
    const { name, declaration } = Program.binding(program);
    const version = versions.get(program);
    const script = scriptStart(program);
    return { program, name, version, script, declaration };
  });
  type Entry = (typeof entries)[number];
  const byName = new Map<string, Entry[]>();
  const builds = new Map<object, typeof Build.Type>();
  const waiting = new Set<typeof Process.Id.Type>();
  /** Which process a job in `waiting` still needs, when that is all that is missing. */
  const waitsFor = new Map<typeof Process.Id.Type, typeof Process.Name.Type>();
  /** Those in `waiting` for another reason than a missing version, or for a process that is. */
  const otherwise = new Set<typeof Process.Id.Type>();
  /** The jobs in `waiting` whose own saved state, or that of a script they call, cannot be read. */
  const unread = new Set<typeof Process.Id.Type>();
  const where = deployment === undefined ? {} : { deployment };
  let givenOf = (_program: object): Context.Context<never> => Context.empty();
  /** What this program is given. Nothing before the registry opens. */
  const given = (program: object) => givenOf(program);
  const candidates = (name: string, version?: string) => byName.get(key(name, version)) ?? [];
  for (const item of entries) {
    const { name, version, program, script } = item;
    byName.set(key(name, version), [...candidates(name, version), item]);
    if (Schema.is(ProgramVersion)(version))
      builds.set(
        program,
        Object.freeze({
          registration: name,
          version,
          ...where,
          ...(script ? { interpreter: script.choice.interpreter } : {}),
        }),
      );
  }
  const select = (name: string, version?: string, choice?: typeof Choice.Type) =>
    candidates(name, version).find((entry) => Equal.equals(entry.script?.choice, choice));
  const resolve = (start: Start) => {
    const list = candidates(start.program, start.version);
    if (!list[0]?.script) return list[0]?.program;
    const launch = readChoice(start);
    return (
      launch &&
      list.find(
        ({ script }) =>
          script &&
          Equal.equals(script.choice, choiceOf(launch)) &&
          script.matches(launch.selections),
      )?.program
    );
  };
  const selectedChild = (child: Child) => select(child.registration, child.version, child.choice);
  const resolveChild = (child: Child): Child => {
    const installed = selectedChild(child);
    if (!installed?.declaration) throw new Error("unavailable script child");
    const { program, declaration, script } = installed;
    return {
      registration: child.registration,
      version: child.version,
      program,
      declaration,
      given: () => given(program),
      ...(child.uses ? { uses: child.uses } : {}),
      ...(script ? { choice: script.choice, nested: script.spec, validate: script.validate } : {}),
    };
  };
  const complete = (program: Program.Any): boolean => {
    const script = scriptStart(program);
    return (
      !script ||
      script.children.every((child) => {
        const installed = selectedChild(child);
        return !!installed?.declaration && complete(installed.program);
      })
    );
  };
  const accepts = (start: Start, program: object) => {
    const exact = resolve(start);
    if (!exact || exact !== program || !complete(exact)) return false;
    const script = scriptStart(exact);
    return !script || Equal.equals(script.selections, readChoice(start)?.selections);
  };
  // A job waits when any version in it is missing. Its own build can still be read.
  const executable = Object.assign(
    (start: Start, options?: { readonly waiting: true }) =>
      !options?.waiting && waiting.has(start.id) ? undefined : resolve(start),
    {
      // Whoever reads a process with its program also runs what the program shows.
      given,
      /** Why the process that this job still needs is held, when that is all that holds the job. */
      lacksHelper: (id: typeof Process.Id.Type): "version" | "other" | undefined =>
        waitsFor.has(id) ? (otherwise.has(id) ? "other" : "version") : undefined,
    },
  );
  const build = (program: object | undefined) => (program ? builds.get(program) : undefined);
  /**
   * The processes a script's runner still needs for the roles its start gave it, or none when what it saved cannot be read. A job that has
   * begun asked for its defaults already.
   */
  const needed = Effect.fnUntraced(function* (ledger: Ledger["Service"], start: Start) {
    const program = resolve(start);
    const uses = (program && scriptStart(program)?.contract.uses) ?? [];
    const open = uses.filter((use) => use.choice._tag === "outstanding");
    if (!program || open.length === 0) return [];
    let begun = false;
    if (open.some((use) => "once" in use)) {
      // A read that fails is the storage's. A record that was read and makes no sense is this job's alone.
      const saved = yield* ledger
        .transaction((tx) => ({ is: savedOf(tx, start, program) }))
        .pipe(
          Effect.flatMap(({ is }) => is),
          Effect.catchDefect(() => Effect.succeedNone),
        );
      if (Option.isNone(saved)) {
        // Never the cause: it can hold what the job saved.
        yield* Effect.logWarning("A job's saved record cannot be read").pipe(
          Effect.annotateLogs({ process: start.process, id: start.id }),
        );
        return undefined;
      }
      begun = saved.value !== undefined;
    }
    const roles = new Set(open.filter((use) => !(begun && "once" in use)).map((use) => use.role));
    return (readChoice(start)?.borrowed ?? []).flatMap((entry) =>
      entry._tag === "process" && roles.has(entry.role) ? [entry.to.name] : [],
    );
  });
  const inspect = Effect.fnUntraced(
    function* (ledger: Ledger["Service"], held: ReadonlySet<typeof Process.Id.Type> = new Set()) {
      const histories = yield* ProcessLedger.registrationsOn(ledger);
      const foreign = owner && ProcessLedger.foreignStarts(histories, owner);
      const required: Required[] = [];
      const missing: Required[] = [];
      const blocked = new Set(held);
      const owners = new Map<typeof Process.Id.Type, Start>();
      const changed = new Set<typeof Process.Name.Type>();
      const holders = new Map<typeof Process.Name.Type, typeof Process.Id.Type>();
      for (const { holder: start, life, selections } of histories) {
        for (const { fact } of selections.values()) changed.add(fact.process);
        if (!start || life.stopping || foreign?.has(start.id)) continue;
        const { process, id, program, version, parent } = start;
        owners.set(id, start);
        holders.set(process, id);
        const owner = parent?.id && owners.get(parent.id);
        if (
          (start.role === "flow" || start.role === "root") &&
          start.args !== undefined &&
          !readChoice(start) &&
          (candidates(program, version).some((item) => item.script) ||
            Schema.is(Schema.Struct({ owned: Schema.Unknown }))(start.args))
        )
          return yield* Effect.die("invalid script registration");
        if (process.startsWith("flow/")) {
          const expected = Option.getOrUndefined(
            Schema.decodeUnknownOption(Process.Id)(process.split("/")[1]),
          );
          if (expected && owners.has(expected) && parent?.id !== expected)
            return yield* Effect.die("wrong slot owner");
        }
        if (parent?.id && blocked.has(parent.id)) blocked.add(id);
        const ancestor = owner && readChoice(owner);
        if (ancestor) {
          const slot = ancestor.owned.find(
            (entry) => entry.path.length === 1 && process === childName(owner.id, entry.path[0]!),
          );
          if (
            !slot ||
            owner.process !== parent?.process ||
            owner.room !== start.room ||
            slot.registration !== program ||
            slot.version !== version
          )
            return yield* Effect.die("invalid script child");
          const nested = readChoice(start);
          if (
            slot.source !== nested?.source ||
            !Equal.equals(slot.interpreter, nested?.interpreter) ||
            !Equal.equals(
              ancestor.owned
                .filter((item) => item.path[0] === slot.path[0] && item.path.length > 1)
                .map((item) => ({ ...item, path: item.path.slice(1) })),
              nested?.owned ?? [],
            )
          )
            return yield* Effect.die("invalid nested choice");
          continue;
        }
        if (version === undefined) {
          if (!resolve(start)) return yield* Effect.die("missing unversioned program");
          continue;
        }
        const root = Selection.make({
          registration: program,
          version: ProgramVersion.make(version),
        });
        const launch = readChoice(start);
        const need = (
          selection: typeof Selection.Type,
          path: readonly number[],
          available: boolean,
        ) => {
          const item = {
            process,
            id,
            registration: selection.registration,
            version: selection.version,
            path,
          };
          required.push(item);
          if (!available) {
            blocked.add(id);
            missing.push(item);
          }
        };
        const requireChoice = (selection: typeof Selection.Type, choice?: typeof Choice.Type) => {
          const check = (
            item: typeof Selection.Type,
            path: readonly number[],
            variant?: typeof Choice.Type,
          ) => {
            need(item, path, !!select(item.registration, item.version, variant));
            if (variant)
              need(
                variant.interpreter,
                path,
                entries.some((entry) =>
                  Equal.equals(entry.script?.choice.interpreter, variant.interpreter),
                ),
              );
          };
          check(selection, [], choice);
          for (const item of choice?.owned ?? []) {
            if (!item.interpreter || item.source === undefined) {
              check(item, item.path);
              continue;
            }
            const owned = choice!.owned
              .filter(
                (other) =>
                  other.path.length > item.path.length &&
                  item.path.every((slot, index) => other.path[index] === slot),
              )
              .map((other) => ({ ...other, path: other.path.slice(item.path.length) }));
            check(item, item.path, {
              registration: item.registration,
              version: item.version,
              source: item.source,
              interpreter: item.interpreter,
              owned,
            });
          }
        };
        requireChoice(root, launch && choiceOf(launch));
        // Between an accepted line and its step decision, the room owns the checked
        // choice. The child might not have a registration of its own yet.
        if (process.startsWith("rooms/") && start.role === "flow") {
          const inbox = InboxLedger.streamOf(process);
          const messages = yield* Stream.runCollect(ledger.read(inbox, Revision.make(0)));
          for (const row of messages) {
            if (row.type !== "addressed") continue;
            const { to, send, message } = Schema.decodeUnknownSync(
              ProcessLedger.Addressed,
              strict,
            )(row.body);
            if (to.id !== id) continue;
            const decided = yield* ledger.transaction((tx) =>
              Option.isSome(tx.get("os/steps", keyOf(send))),
            );
            if (decided) continue;
            const input = Schema.decodeUnknownSync(Input, strict)(message);
            if (!Input.guards.start(input)) continue;
            const { program } = input.start;
            const registration = program.source.registration;
            const selected = input.selections.find(
              (item) => item.registration === registration,
            )?.choice;
            const version = ProgramVersion.make(program.version);
            if (selected === undefined) requireChoice({ registration, version });
            else {
              const choice = Schema.decodeUnknownSync(Choice, strict)(selected);
              if (choice.registration !== registration || choice.version !== version)
                return yield* Effect.die("invalid pending choice");
              requireChoice({ registration, version }, choice);
            }
          }
        }
        if (!blocked.has(id)) {
          const match = resolve(start);
          if (!match || !complete(match)) return yield* Effect.die("invalid saved program choice");
        }
      }
      // Nothing brings a held process back in this kalfa, so a job that still needs one waits as it does: nothing of it runs, and no deadline
      // of its own ends it.
      const helpers = new Map<typeof Process.Id.Type, typeof Process.Name.Type>();
      const unreadable = new Set<typeof Process.Id.Type>();
      const other = new Set(held);
      const needing = yield* Effect.forEach(
        blocked.size ? [...owners.values()].filter(({ id }) => !blocked.has(id)) : [],
        (start) => Effect.map(needed(ledger, start), (names) => ({ start, names })),
      );
      for (let more = true; more;) {
        more = false;
        for (const { start, names } of needing) {
          if (blocked.has(start.id)) continue;
          const helper = names?.find((name) => blocked.has(holders.get(name)!));
          if (names && helper === undefined) continue;
          more = true;
          let top = start;
          for (let up: Start | undefined = start; up && readChoice(up);) {
            top = up;
            up = up.parent?.id && owners.get(up.parent.id);
          }
          blocked.add(top.id);
          if (helper === undefined) unreadable.add(top.id);
          else helpers.set(top.id, helper);
          if (helper === undefined || other.has(holders.get(helper)!)) other.add(top.id);
          // A start is always saved after the one above it.
          for (const { id, parent } of owners.values()) {
            if (parent?.id && blocked.has(parent.id)) blocked.add(id);
            if (parent?.id && other.has(parent.id)) other.add(id);
          }
        }
      }
      const report =
        missing.length === 0
          ? Availability.cases.ready.make({ required })
          : Availability.cases.waiting.make({
              required,
              missing: [missing[0]!, ...missing.slice(1)],
            });
      return { report, blocked, changed, helpers, unreadable, other };
    },
    Effect.mapError(failed("storage")),
    Effect.catchDefect((cause) => Effect.fail(failed("history")(cause))),
  );
  const record = (ledger: Ledger["Service"], body: typeof Code.Type) =>
    ledger
      .append("os/code", EntryId.make(SecureRandom.uuidV4Unsafe()), { type: body._tag, body })
      .pipe(Effect.mapError(failed("storage")));
  const announce = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
    const loaded = new Set<string>();
    for (const { program, name, version, script } of entries) {
      const actual = build(program);
      const matches = candidates(name, version).filter((other) =>
        Equal.equals(other.script?.choice, script?.choice),
      );
      if (
        matches.length !== 1 ||
        candidates(name, version).some((other) => Boolean(other.script) !== Boolean(script)) ||
        (version !== undefined && !actual) ||
        (script && version !== script.choice.version)
      ) {
        if (actual)
          yield* record(ledger, {
            _tag: "code.failed",
            registration: name,
            version: actual.version,
            reason: "ambiguous or invalid installation",
          });
        return yield* failed("program")(new Error("invalid installation"));
      }
      if (!actual) continue;
      for (const choice of [
        actual,
        ...(actual.interpreter ? [{ ...actual.interpreter, ...where }] : []),
      ]) {
        const id = key(choice.registration, choice.version);
        if (loaded.has(id)) continue;
        loaded.add(id);
        yield* record(ledger, { _tag: "code.loaded", ...choice });
      }
    }
  });
  /** Reads every saved job once, at the open. A job in `held` waits with its children, as one does whose version is missing. */
  const load = Effect.fnUntraced(function* (
    ledger: Ledger["Service"],
    held?: ReadonlySet<typeof Process.Id.Type>,
  ) {
    yield* announce(ledger);
    const { report, blocked, changed, helpers, unreadable, other } = yield* inspect(ledger, held);
    for (const id of blocked) waiting.add(id);
    for (const [id, name] of helpers) waitsFor.set(id, name);
    for (const id of unreadable) unread.add(id);
    for (const id of other) otherwise.add(id);
    if (Availability.guards.waiting(report))
      for (const item of report.missing)
        yield* record(ledger, { _tag: "code.refused", ...item, reason: "not installed" });
    return changed;
  });
  return {
    resolve,
    executable,
    resolveChild,
    build,
    waiting,
    waitsFor,
    unread,
    opened: (told: typeof givenOf) => {
      givenOf = told;
    },
    accepts,
    select,
    candidates,
    complete,
    announce,
    load,
    inspect,
  };
}
