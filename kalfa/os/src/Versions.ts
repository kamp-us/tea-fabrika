import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { declaration as Launch } from "./InterpreterBuild.ts";
import { failed } from "./OpenFailed.ts";
import { Input } from "./programs/Flow.ts";
import { scriptStart } from "./Script.ts";
import { childName, type Child, Choice, Selection } from "./ScriptRunner.ts";
import { keyOf } from "./Send.ts";
import { strict } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

type Start = ProcessLedger.Starting;
/** A saved job that this open holds, and what of it does not read: its own record, or a message its room has not answered. */
type Unread = Start & { readonly what: "job" | "room" | "message" };
/** A room that waits for a version, while the history that would say whether it was ever here does not read. */
type Unproven = Start & { readonly what: "history" };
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
const loadedOf = Schema.decodeUnknownOption(Code.cases["code.loaded"]);
const launchOf = Schema.decodeUnknownOption(Launch, strict);
const decodeSelection = Schema.decodeUnknownOption(Selection);
const decodeChoice = Schema.decodeUnknownOption(Choice, strict);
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
  let broken: readonly Unread[] = [];
  let unknown: readonly Unproven[] = [];
  const where = deployment === undefined ? {} : { deployment };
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
  const executable = (start: Start, options?: { readonly waiting: true }) =>
    !options?.waiting && waiting.has(start.id) ? undefined : resolve(start);
  const build = (program: object | undefined) => (program ? builds.get(program) : undefined);
  const inspect = Effect.fnUntraced(
    function* (ledger: Ledger["Service"], held: ReadonlySet<typeof Process.Id.Type> = new Set()) {
      const histories = yield* ProcessLedger.registrationsOn(ledger);
      const foreign = owner && ProcessLedger.foreignStarts(histories, owner);
      const required: Required[] = [];
      const missing: Required[] = [];
      const blocked = new Set(held);
      const owners = new Map<typeof Process.Id.Type, Start>();
      const changed = new Set<typeof Process.Name.Type>();
      /** The versions that were here at any open. One row that does not read could name any other. */
      const loaded = yield* Effect.cached(
        Stream.runCollect(
          ledger.read("os/code", Revision.make(0), { types: ["code.loaded"] }),
        ).pipe(
          Effect.map((rows) => {
            const builds = rows.map(({ body }) => loadedOf(body));
            const known = builds.flatMap(Option.toArray);
            return {
              known: new Set(known.map((build) => key(build.registration, build.version))),
              whole: known.length === builds.length,
            };
          }),
          Effect.catchTag("BadRow", () =>
            Effect.succeed({ known: new Set<string>(), whole: false }),
          ),
        ),
      );
      const unreadable: Unread[] = [];
      const unproven = new Map<typeof Process.Id.Type, Unproven>();
      /** The rooms whose messages are being read. */
      const mail = new Set<typeof Process.Id.Type>();
      /** The unreadable jobs and what is under them. */
      const lost = new Set<typeof Process.Id.Type>();
      /** The args must read as this program saved them. Whether its needs are here is asked when it runs. */
      const readable = Effect.fnUntraced(function* (start: Start) {
        const program = blocked.has(start.id) ? undefined : resolve(start);
        if (program) yield* ProcessLedger.savedArgs(start, program);
      });
      const look = Effect.fnUntraced(function* (start: Start) {
        const { process, id, program, version, parent } = start;
        // What is under a job that nobody can read is not looked at. It waits with it.
        if (parent?.id && lost.has(parent.id)) {
          lost.add(id);
          return;
        }
        owners.set(id, start);
        const owner = parent?.id && owners.get(parent.id);
        if (
          (start.role === "flow" || start.role === "root") &&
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
          return yield* readable(start);
        }
        if (version === undefined) {
          // There is no version to name as missing, but its program may come back all the same.
          if (!resolve(start)) blocked.add(id);
          return yield* readable(start);
        }
        const root = Selection.make({
          registration: program,
          version: ProgramVersion.make(version),
        });
        const launch = readChoice(start);
        /** Every version this choice names, and whether it is here. */
        const needsOf = (selection: typeof Selection.Type, choice?: typeof Choice.Type) => {
          const needs: { readonly item: Required; readonly available: boolean }[] = [];
          const need = (
            { registration, version }: typeof Selection.Type,
            path: readonly number[],
            available: boolean,
          ) => needs.push({ item: { process, id, registration, version, path }, available });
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
          return needs;
        };
        const require = (needs: ReturnType<typeof needsOf>) => {
          for (const { item, available } of needs) {
            required.push(item);
            if (available) continue;
            blocked.add(id);
            missing.push(item);
          }
        };
        require(needsOf(root, launch && choiceOf(launch)));
        // Between an accepted line and its step decision, the room owns the checked
        // choice. The child might not have a registration of its own yet.
        if (process.startsWith("rooms/") && start.role === "flow") {
          const inbox = InboxLedger.streamOf(process);
          mail.add(id);
          const messages = yield* Stream.runCollect(ledger.read(inbox, Revision.make(0)));
          for (const row of messages) {
            if (row.type !== "addressed") continue;
            const { to, send, message } = Schema.decodeUnknownSync(
              ProcessLedger.Addressed,
              strict,
            )(row.body);
            if (to.id !== id) continue;
            const decided = yield* ledger
              .transaction((tx) => Option.isSome(tx.get("os/steps", keyOf(send))))
              .pipe(
                // The message reads. What the room saved about it does not.
                Effect.tapErrorTag("BadRow", () => Effect.sync(() => mail.delete(id))),
              );
            if (decided) continue;
            const input = Schema.decodeUnknownSync(Input, strict)(message);
            if (!Input.guards.start(input)) continue;
            const { program } = input.start;
            const registration = program.source.registration;
            const root = decodeSelection({ registration, version: program.version });
            const selected = input.selections.find(
              (item) => item.registration === registration,
            )?.choice;
            const choice = decodeChoice(selected);
            // The room answers a start that it cannot make. It waits only for a version that was here once and may come back.
            if (Option.isNone(root) || (selected !== undefined && Option.isNone(choice))) continue;
            const needs = needsOf(root.value, Option.getOrUndefined(choice));
            const unmet = needs.filter(({ available }) => !available);
            const gone = unmet.filter(
              ({ item }) => candidates(item.registration, item.version).length === 0,
            );
            // With every version here and the start still not possible, nothing that comes back would help.
            if (unmet.length && !gone.length) continue;
            if (gone.length) {
              const { known, whole } = yield* loaded;
              if (!gone.every(({ item }) => known.has(key(item.registration, item.version)))) {
                if (whole) continue;
                unproven.set(id, { ...start, what: "history" });
              }
            }
            require(needs);
          }
          mail.delete(id);
        }
        if (!blocked.has(id)) {
          const match = resolve(start);
          if (!match || !complete(match)) return yield* Effect.die("invalid saved program choice");
          yield* readable(start);
        }
      });
      for (const { holder: start, life, selections } of histories) {
        for (const { fact } of selections.values()) changed.add(fact.process);
        if (!start || life.stopping || foreign?.has(start.id)) continue;
        yield* look(start).pipe(
          // Only this job reads this record, so only this job waits. Storage that failed is no fault of the record.
          Effect.catchTag("BadRow", (row) => Effect.die(row)),
          Effect.catchDefect(() =>
            Effect.sync(() => {
              lost.add(start.id);
              const what = mail.has(start.id)
                ? "message"
                : ProcessLedger.isShared(start.process)
                  ? "room"
                  : "job";
              unreadable.push({ ...start, what });
            }),
          ),
        );
      }
      for (const id of lost) {
        blocked.add(id);
        // The old version alone would not free it.
        unproven.delete(id);
      }
      const report =
        missing.length === 0
          ? Availability.cases.ready.make({ required })
          : Availability.cases.waiting.make({
              required,
              missing: [missing[0]!, ...missing.slice(1)],
            });
      return { report, blocked, changed, unreadable, unproven: [...unproven.values()] };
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
    const { report, blocked, changed, unreadable, unproven } = yield* inspect(ledger, held);
    for (const id of blocked) waiting.add(id);
    broken = unreadable;
    unknown = unproven;
    if (Availability.guards.waiting(report))
      for (const item of report.missing)
        yield* record(ledger, { _tag: "code.refused", ...item, reason: "not installed" });
    for (const { process, id, program: registration, version } of unreadable) {
      const selection = decodeSelection({ registration, version });
      if (Option.isSome(selection))
        yield* record(ledger, {
          _tag: "code.refused",
          ...selection.value,
          process,
          id,
          path: [],
          reason: "unreadable record",
        });
    }
    return changed;
  });
  return {
    resolve,
    executable,
    resolveChild,
    build,
    waiting,
    accepts,
    select,
    candidates,
    complete,
    announce,
    load,
    inspect,
    /** The jobs this open holds because their own record cannot be read. */
    unreadable: () => broken,
    /** The rooms this open holds because nobody can say whether a version they need was ever here. */
    unproven: () => unknown,
  };
}
