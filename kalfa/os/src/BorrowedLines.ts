import { checkPaths, type Fault } from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, type Position, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { type Borrowed, BorrowedList, versionOf } from "./Bindings.ts";
import type { Inspected, Occurrence, Saved } from "./ScriptDecision.ts";
import { rows } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Paths = Parameters<typeof checkPaths>[0];
type Route = Paths["routes"][number];
type Connection = NonNullable<NonNullable<Parameters<typeof checkPaths>[1]>["existing"]>[number];

const STREAM = "os/borrowed-lines";
/** What a script with a line on a borrowed process saves before its first step starts, so every later turn reads the same. */
const Listening = Schema.Struct({
  job: To,
  /** The place of the line that started it all. What a borrowed process said up to there is not heard. */
  since: Schema.Natural,
  /** The exact process behind each role that a line of this script names. It is never looked up by name again. */
  ends: Schema.Array(Schema.Struct({ role: Schema.NonEmptyString, to: To })),
  /** The outermost script this one runs in. */
  within: Schema.optionalKey(Process.Id),
});
type Listening = typeof Listening.Type;

/** What the host knows of a saved process. */
export interface Reading {
  readonly executable: (start: ProcessLedger.Starting) => Program.Any | undefined;
  readonly contractOf: (program: Program.Any) => Inspected | undefined;
  /** Whether a process can still act under its registration. */
  readonly standingOf: (
    registration: Pick<Registered, "holder" | "life">,
    id: Id,
  ) => "live" | "held" | "gone";
}
type Registered = Result.Result.Success<ReturnType<typeof ProcessLedger.registration>>;
/** The borrowed process at one slot of a script's lines. */
interface End {
  readonly role: string;
  readonly to: To;
  readonly start: ProcessLedger.Starting;
  readonly program: Program.Any | undefined;
  /** `gone` ended for good and never comes back. `lost` did too, and what it said last cannot be read by the version the script chose. */
  readonly standing: "live" | "down" | "gone" | "lost";
}

const touches = (route: Route, slot: number) =>
  route.source === slot || route.send?.slot === slot || route.limit?.refill?.source === slot;
/** The roles that a line of this very script names. */
export const rolesIn = ({ slots, roles, routes }: Paths) =>
  roles.flatMap((role, i) =>
    routes.some((route) => touches(route, slots.length + i)) ? [role.alias.text] : [],
  );
/** Whether this script, or one it calls, has a line on a process its caller gave it. */
export const borrows = (paths: Paths, seen = new Set<Paths>()): boolean => {
  // Two starts of one script share its lines.
  if (seen.has(paths)) return false;
  seen.add(paths);
  return (
    rolesIn(paths).length > 0 ||
    paths.slots.some((slot) => !!slot.paths && borrows(slot.paths, seen))
  );
};
const registered = (tx: Transaction, { name, id }: Pick<To, "name" | "id">) =>
  Result.getOrThrow(ProcessLedger.registration(tx, name, id));

const read = (tx: Transaction, job: Id) =>
  Option.getOrUndefined(
    Option.map(tx.get(STREAM, EntryId.make(job)), ({ body }) =>
      Schema.decodeUnknownSync(Listening)(body),
    ),
  );
/** The processes behind these roles, as the launch gave them. */
const given = (tx: Transaction, roles: readonly string[], borrowed: readonly Borrowed[]) =>
  roles.map((role) => {
    const entry = borrowed.find((b) => b.role === role);
    if (!entry) throw new Error("a line names a role nobody filled");
    if (entry._tag === "process") return { role, to: entry.to };
    // An outer script's step may be over already. It was the only one with its name.
    const start = Result.getOrThrow(ProcessLedger.registration(tx, entry.name)).starts.at(
      -1,
    )?.start;
    if (!start?.room) throw new Error("a line names a step that never started");
    return {
      role,
      to: { name: entry.name, id: start.id, room: start.room, computer: start.place },
    };
  });

/** The borrowed processes this script has lines on, as they are now. Saved ones stay the ones they were. */
export const endsOf = (
  tx: Transaction,
  host: Reading,
  job: Id,
  { paths }: Pick<Inspected, "paths">,
  borrowed: readonly Borrowed[],
): { readonly since: number; readonly ends: readonly End[] } => {
  const roles = rolesIn(paths);
  const saved = read(tx, job);
  const ends = (saved?.ends ?? given(tx, roles, borrowed)).map(({ role, to }): End => {
    const found = registered(tx, to);
    const start = found.effective(found.original!);
    const program = host.executable(start);
    const standing = host.standingOf(found, to.id);
    const chosen = borrowed.find((b) => b.role === role);
    const readable = !!program && versionOf(found, chosen) === start.version;
    return {
      role,
      to,
      start,
      program,
      standing:
        standing === "gone" ? (readable ? "gone" : "lost") : standing === "held" ? "down" : "live",
    };
  });
  return { since: saved?.since ?? 0, ends };
};

/** A process for each slot the lines of a script count with: its own steps, then its roles. None for a role no line names. */
export const slotsOf = (
  { paths }: Pick<Inspected, "paths">,
  { children }: Pick<Saved, "children">,
  ends: readonly Pick<End, "role" | "to">[],
): readonly (To | undefined)[] => [
  ...children,
  ...paths.roles.map((role) => ends.find((end) => end.role === role.alias.text)?.to),
];
/** The script's lines, where a process under two roles is one source: each of its events is heard once, by the lines of both. */
export const joined = (contract: Inspected, slots: readonly (To | undefined)[]): Inspected => {
  const at = (slot: number) => slots.findIndex((to) => to?.id === slots[slot]?.id);
  if (
    contract.paths.roles.every((_, i) => at(contract.slots.length + i) >= contract.slots.length + i)
  )
    return contract;
  const routes = contract.routes.map((route): Route => {
    const { limit } = route;
    const refill = limit?.refill && { ...limit.refill, source: at(limit.refill.source) };
    return {
      ...route,
      source: at(route.source),
      ...(limit && { limit: { ...limit, ...(refill && { refill }) } }),
    };
  });
  return { ...contract, routes };
};

/**
 * What a borrowed process said after the script began to listen, up to `before`. Its last word always counts, or a script would wait for a
 * process that was over by then. None when it cannot be read now.
 */
export const heard = (tx: Transaction, end: End, since: number, before?: Position) => {
  const { start, program, to } = end;
  if (!program || start.version === undefined) return Effect.succeedNone;
  const { id: owner } = start.parent ?? {};
  const source = { name: to.name, id: to.id, version: start.version, program };
  return Effect.map(
    ProcessLedger.publications(tx, { ...source, ...(owner !== undefined && { owner }) }, before),
    Option.map(({ events }) =>
      events.filter(
        ({ position, event }) => position > since || !ProcessLedger.Event.guards.event(event),
      ),
    ),
  );
};

const stamp = Schema.decodeUnknownOption(
  Schema.TaggedStruct("stamped", { senders: Schema.NonEmptyArray(Sender) }),
);
/**
 * Who is behind what a borrowed process said: whoever made it say so, and the person whose script listens. They all must be allowed what
 * comes of it. Nobody made it end, so that is the script's person alone. None when nobody can answer for the event.
 */
export const behind = (
  { event, metadata }: Pick<Occurrence, "event" | "metadata">,
  { activation }: Pick<Saved, "activation">,
): Program.Metadata | undefined => {
  if (ProcessLedger.Event.guards.ended(event)) return activation;
  const [said, own] = [stamp(metadata.identity), stamp(activation.identity)];
  if (Option.isNone(said) || Option.isNone(own)) return undefined;
  const { senders } = said.value;
  const more = own.value.senders.filter((one) => !senders.some((s) => Equal.equals(s, one)));
  const all = Schema.encodeSync(Schema.Array(Sender))([...senders, ...more]);
  return { identity: { _tag: "stamped", senders: all } };
};

const Asked = Schema.Struct({ flow: Schema.Struct({ send: ProcessLedger.Addressed.fields.send }) });
const Receipt = Schema.Struct({ decision: Schema.Struct({ position: Schema.Natural }) });
/** The place of the line that started this outermost script. Without one it is the place of its own start. No step can be older. */
const sinceOf = (tx: Transaction, { process, id }: ProcessLedger.Starting) => {
  const row = Option.getOrThrow(
    tx.get(ProcessLedger.streamOf(process), EntryId.make("starting:" + id)),
  );
  const line = Schema.decodeUnknownOption(Asked)(row.metadata.initiator).pipe(
    Option.flatMap(({ flow: { send } }) =>
      tx.get("os/sends", child(EntryName.make(send.issuer), EntryId.make(send.local))),
    ),
    Option.flatMap(({ body }) => Schema.decodeUnknownOption(Receipt)(body)),
  );
  return Option.match(line, {
    onNone: () => row.position,
    onSome: ({ decision }) => decision.position,
  });
};

const Lent = Schema.decodeUnknownOption(Schema.Struct({ borrowed: BorrowedList }));
/** The process ids an outermost script was given, by role. */
const bindingsOf = (borrowed: readonly Borrowed[]) =>
  new Map(borrowed.flatMap((b) => (b._tag === "process" ? [[b.role, b.to.id] as const] : [])));
/** The lines of one running job, for a check of them all together. */
interface Beside extends Connection {
  readonly job: ProcessLedger.Starting;
  readonly bindings: ReadonlyMap<string, string>;
}
/** The lines of other running scripts that share a process with these ids, however far, in the order the scripts began to listen. */
const beside = (
  tx: Transaction,
  host: Reading,
  ids: Iterable<string>,
  without?: Id,
): readonly Beside[] => {
  const listening = Result.getOrThrow(rows(tx, STREAM)).map(({ body }) =>
    Schema.decodeUnknownSync(Listening)(body),
  );
  const all = listening.flatMap(({ job, within }): Beside[] => {
    // An outermost script's lines include those of every script it calls.
    if (within || job.id === without) return [];
    const found = registered(tx, job);
    if (!found.original || host.standingOf(found, job.id) === "gone") return [];
    const program = host.executable(found.effective(found.original));
    const contract = program && host.contractOf(program);
    const launch = Option.getOrUndefined(Lent(found.original.args));
    // A host that lacks a job's program cannot run its lines either.
    if (!contract || !launch) return [];
    return [{ job: found.original, paths: contract.paths, bindings: bindingsOf(launch.borrowed) }];
  });
  const shared = new Set(ids);
  const near = new Set<Beside>();
  for (let before = -1; before !== near.size;) {
    before = near.size;
    for (const one of all) {
      const given = [...one.bindings.values()];
      if (near.has(one) || !given.some((id) => shared.has(id))) continue;
      near.add(one);
      for (const id of given) shared.add(id);
    }
  }
  return all.filter((one) => near.has(one));
};

/**
 * Save where a script listens and to whom, before its first step starts, or find it saved. The first of two scripts that would make a loop
 * together is saved, and the second one sees it here and is refused.
 */
export const listen = (
  tx: Transaction,
  host: Reading,
  start: ProcessLedger.Starting,
  /** The outermost script, when it is another one. */
  root: To | undefined,
  { paths }: Pick<Inspected, "paths">,
  borrowed: readonly Borrowed[],
): Result.Result<void, Fault> => {
  if (read(tx, start.id)) return Result.void;
  if (!root) {
    const bindings = bindingsOf(borrowed);
    const existing = beside(tx, host, bindings.values(), start.id);
    const checked = checkPaths(paths, { bindings, existing });
    if (existing.length && Result.isFailure(checked)) return Result.fail(checked.failure);
  }
  const first = root ? registered(tx, root).original! : start;
  const body = Listening.make({
    job: { name: start.process, id: start.id, room: start.room!, computer: start.place },
    since: sinceOf(tx, first),
    ends: given(tx, rolesIn(paths), borrowed),
    ...(root && { within: root.id }),
  });
  Result.getOrThrow(tx.append(STREAM, EntryId.make(start.id), { type: "listening", body }));
  return Result.void;
};

/**
 * Why a script that is not started yet would make a loop with the ones that run. It names a job a person can stop, when they may read its room:
 * `where` answers that job's name and room, or none. Otherwise it says only that there is one.
 */
export const loopBeside = (
  tx: Transaction,
  host: Reading,
  { paths }: Pick<Inspected, "paths">,
  bindings: ReadonlyMap<string, string>,
  where: (job: ProcessLedger.Starting) => string | undefined,
): Fault | undefined => {
  if (!borrows(paths)) return undefined;
  const all = beside(tx, host, bindings.values());
  const check = (existing: readonly Beside[]) => checkPaths(paths, { bindings, existing });
  const found = check(all);
  if (!all.length || Result.isSuccess(found)) return undefined;
  const { failure } = found;
  if (failure.code !== "cycle") return failure;
  const places = new Map(all.map((one) => [one, where(one.job)]));
  // Keep only jobs the loop needs, so stopping the named one breaks it. The ones that cannot be named are left out first.
  const last = [...all].reverse();
  let needed = all;
  for (const one of [
    ...last.filter((one) => places.get(one) === undefined),
    ...last.filter((one) => places.get(one) !== undefined),
  ]) {
    const rest = needed.filter((other) => other !== one);
    if (Result.isFailure(check(rest))) needed = rest;
  }
  const named = needed.find((one) => places.get(one) !== undefined);
  const shares = (jobs: readonly Beside[]) =>
    [...bindings].find(([, id]) =>
      jobs.some((one) => [...one.bindings.values()].includes(id)),
    )?.[0];
  const role = (named && shares([named])) ?? shares(needed);
  const which = named ? ": " + places.get(named) : "";
  return {
    ...failure,
    explanation: `${failure.explanation} Another running job shares @${role}${which}.`,
  };
};
