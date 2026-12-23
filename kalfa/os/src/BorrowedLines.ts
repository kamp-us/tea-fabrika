import { checkPaths, type Fault } from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, type Position, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Context, Effect, Equal, Option, Result, Schema } from "effect";

import { type Borrowed, BorrowedList, versionOf } from "./Bindings.ts";
import { flowOf, roomName } from "./Pause.ts";
import type { Inspected, Occurrence, Saved } from "./ScriptDecision.ts";
import { rows } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Paths = Parameters<typeof checkPaths>[0];
type Route = Paths["routes"][number];
/** One set of lines that runs beside others, as the checker reads it. */
export type Connection = NonNullable<
  NonNullable<Parameters<typeof checkPaths>[1]>["existing"]
>[number];

export const STREAM = "os/borrowed-lines";
/** What a script with a line on a borrowed process saves before its first step starts, so every later turn reads the same. */
const Listening = Schema.Struct({
  job: To,
  /** The place of the line that started it all. What a borrowed process said up to there is not heard. */
  since: Schema.Natural,
  /** The exact process behind each role that a line of this script names. It is never looked up by name again. */
  ends: Schema.Array(Schema.Struct({ role: Schema.NonEmptyString, to: To })),
  /** The outermost script this one runs in. */
  within: Schema.optionalKey(Process.Id),
  /** Every process an outermost script was given, for itself or for a script inside it. */
  given: Schema.optionalKey(Schema.Array(To)),
});
type Listening = typeof Listening.Type;

/** The lines typed in one room that still stand. */
interface RoomLines {
  readonly lines: readonly { readonly number: number; readonly ends: readonly To[] }[];
  /** The lines with these numbers, as a check reads them. */
  readonly connections: (near: ReadonlySet<number>) => readonly Connection[];
}
/** What the host knows of a saved process. */
export interface Reading {
  /** The program of a start, and what that program is given: whoever reads what it says runs its code. */
  readonly executable: ((start: ProcessLedger.Starting) => Program.Any | undefined) & {
    readonly given: (program: object) => Context.Context<never>;
  };
  readonly contractOf: (program: Program.Any) => Inspected | undefined;
  /** Whether a process can still act under its registration. */
  readonly standingOf: (
    registration: Pick<Registered, "holder" | "life">,
    id: Id,
  ) => "live" | "held" | "gone";
  /** What stands in the room of this flow. */
  readonly linesOf: (tx: Transaction, flow: To) => RoomLines;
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

/** A process for each slot the lines of a script count with: its own steps, then its roles. None for a step not started yet and a role no line names. */
export const slotsOf = (
  { paths }: Pick<Inspected, "paths">,
  children: Saved["children"],
  ends: readonly Pick<End, "role" | "to">[],
): readonly (To | undefined)[] => [
  ...paths.slots.map((_, i) => children[i]),
  ...paths.roles.map((role) => ends.find((end) => end.role === role.alias.text)?.to),
];
/** The script's lines, where a process under two roles is one source: each of its events is heard once, by the lines of both. */
export const joined = (contract: Inspected, slots: readonly (To | undefined)[]): Inspected => {
  const at = (slot: number) => {
    const id = slots[slot]?.id;
    return id === undefined ? slot : slots.findIndex((to) => to?.id === id);
  };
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
export const heard = (
  tx: Transaction,
  host: Reading,
  end: End,
  since: number,
  before?: Position,
) => {
  const { start, program, to } = end;
  if (!program || start.version === undefined) return Effect.succeedNone;
  const { id: owner } = start.parent ?? {};
  const given = host.executable.given(program);
  const source = { name: to.name, id: to.id, version: start.version, program, given };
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
/** Whether a person is behind this. The project can start work by itself. */
export const byPerson = ({ identity }: Program.Metadata) => Option.isSome(stamp(identity));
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
interface Job extends Connection {
  readonly start: ProcessLedger.Starting;
}
/** A running script as a check reads it, or none when the process is no script this host has. */
export const jobOf = (
  {
    executable,
    contractOf,
  }: Pick<Reading, "contractOf"> & {
    readonly executable: (start: ProcessLedger.Starting) => Program.Any | undefined;
  },
  start: ProcessLedger.Starting,
): Job | undefined => {
  const program = executable(start);
  const contract = program && contractOf(program);
  const launch = Option.getOrUndefined(Lent(start.args));
  if (!contract || !launch) return undefined;
  return {
    start,
    process: start.id,
    paths: contract.paths,
    bindings: bindingsOf(launch.borrowed),
  };
};
/**
 * What runs beside a line: the scripts that share a process with these, and the lines typed in a room between them, however far. Both kinds
 * can lead to more of the other. Scripts are in the order they began to listen.
 */
export const beside = (tx: Transaction, host: Reading, ends: Iterable<To>, without?: Id) => {
  const listening = Result.getOrThrow(rows(tx, STREAM)).flatMap(({ body }) => {
    const row = Schema.decodeUnknownSync(Listening)(body);
    // An outermost script's lines include those of every script it calls.
    return row.given && row.job.id !== without ? [{ job: row.job, given: row.given }] : [];
  });
  const jobs = new Map<Id, Job | undefined>();
  const rooms = new Map<Id, { readonly room: RoomLines; readonly near: Set<number> }>();
  const reached = new Map([...ends].map((to) => [to.id, to]));
  const reach = (more: readonly To[]) => {
    for (const to of more) if (!reached.has(to.id)) reached.set(to.id, to);
  };
  // What is reached on the way is looked at too.
  for (const { id, name, ...at } of reached.values()) {
    for (const { job, given } of listening) {
      if (jobs.has(job.id) || (job.id !== id && !given.some((to) => to.id === id))) continue;
      const found = registered(tx, job);
      const { original } = found;
      const runs = original && host.standingOf(found, job.id) !== "gone";
      // A host that lacks a job's program cannot run its lines either.
      const one = runs ? jobOf(host, found.effective(original)) : undefined;
      jobs.set(job.id, one);
      if (one) reach([job, ...given]);
    }
    const flow = flowOf(name);
    if (!flow) continue;
    const { room, near } = rooms.get(flow) ?? {
      room: host.linesOf(tx, { ...at, id: flow, name: roomName(at.room) }),
      near: new Set(),
    };
    rooms.set(flow, { room, near });
    for (const { number, ends } of room.lines) {
      if (near.has(number) || !ends.some((to) => to.id === id)) continue;
      near.add(number);
      reach(ends);
    }
  }
  return { jobs: listening.flatMap(({ job }) => jobs.get(job.id) ?? []), rooms };
};
/** The typed lines among them, as a check reads them, but for the room that asks and for lines that name one of these processes. */
export const typedIn = (
  { rooms }: ReturnType<typeof beside>,
  but: { readonly room?: Id; readonly over?: readonly Id[] } = {},
) =>
  [...rooms].flatMap(([id, { room, near }]) => {
    if (id === but.room) return [];
    const left = room.lines.flatMap(({ number, ends }) =>
      near.has(number) && !ends.some((to) => but.over?.includes(to.id)) ? [number] : [],
    );
    return left.length ? room.connections(new Set(left)) : [];
  });

/** The scripts that run now and have a line on a process they borrowed, by that process. */
export const listeners = (tx: Transaction, host: Pick<Reading, "standingOf">) => {
  const all = Result.getOrThrow(rows(tx, STREAM)).map(({ body }) =>
    Schema.decodeUnknownSync(Listening)(body),
  );
  return (id: Id): readonly To[] =>
    all.flatMap(({ job, ends }) =>
      ends.some(({ to }) => to.id === id) && host.standingOf(registered(tx, job), job.id) !== "gone"
        ? [job]
        : [],
    );
};

/** The program behind each role as it runs now. A start file may have chosen another one than the script was checked with. */
const programsOf = (tx: Transaction, host: Reading, borrowed: readonly Borrowed[]) =>
  new Map(
    borrowed.flatMap((b) => {
      if (b._tag !== "process") return [];
      const found = registered(tx, b.to);
      const start = found.effective(found.original!);
      const program = host.executable(start);
      const declaration = program && Program.binding(program).declaration;
      if (!declaration) return [];
      const paths = host.contractOf(program)?.paths;
      const { program: registration, version = "" } = start;
      return [[b.role, { registration, version, declaration, ...(paths && { paths }) }] as const];
    }),
  );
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
  const job = { name: start.process, id: start.id, room: start.room!, computer: start.place };
  const lent = borrowed.flatMap((b) => (b._tag === "process" ? [b.to] : []));
  if (!root) {
    // A typed line may name this job already.
    const near = beside(tx, host, [job, ...lent], start.id);
    const existing = [...near.jobs, ...typedIn(near)];
    const bindings = bindingsOf(borrowed);
    const programs = programsOf(tx, host, borrowed);
    const checked = checkPaths(paths, { process: start.id, bindings, programs, existing });
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
  }
  const first = root ? registered(tx, root).original! : start;
  const body = Listening.make({
    job,
    since: sinceOf(tx, first),
    ends: given(tx, rolesIn(paths), borrowed),
    ...(root ? { within: root.id } : { given: lent }),
  });
  Result.getOrThrow(tx.append(STREAM, EntryId.make(start.id), { type: "listening", body }));
  return Result.void;
};

/**
 * Why a script that is not started yet would make a loop with the lines that run. When the loop needs another job, it names one a person can
 * stop, if they may read its room: `where` answers that job's name and room, or none. Otherwise it says only that there is one.
 */
export const loopBeside = (
  tx: Transaction,
  host: Reading,
  { paths }: Pick<Inspected, "paths">,
  given: readonly (To & { readonly role: string })[],
  where: (job: ProcessLedger.Starting) => string | undefined,
): Fault | undefined => {
  if (!borrows(paths)) return undefined;
  const near = beside(tx, host, given);
  if (!near.jobs.length && !typedIn(near).length) return undefined;
  const bindings = new Map(given.map(({ role, id }) => [role, id]));
  /** The check as if only these jobs ran. A typed line to a job ends with it. */
  const check = (jobs: readonly Job[]) => {
    const over = near.jobs.flatMap((one) => (jobs.includes(one) ? [] : [one.start.id]));
    return checkPaths(paths, { bindings, existing: [...jobs, ...typedIn(near, { over })] });
  };
  const found = check(near.jobs);
  if (Result.isSuccess(found)) return undefined;
  const { failure } = found;
  if (failure.code !== "cycle") return failure;
  const places = new Map(near.jobs.map((one) => [one, where(one.start)]));
  // Keep only jobs the loop needs, so stopping the named one breaks it. The ones that cannot be named are left out first.
  const last = near.jobs.toReversed();
  let needed = near.jobs;
  for (const one of [
    ...last.filter((one) => places.get(one) === undefined),
    ...last.filter((one) => places.get(one) !== undefined),
  ]) {
    const rest = needed.filter((other) => other !== one);
    if (Result.isFailure(check(rest))) needed = rest;
  }
  // A line typed in a room is no job, so there is none to name.
  if (!needed.length) {
    const advice = "A line typed in a room is part of it. There, disconnect takes a line out.";
    return { ...failure, explanation: `${failure.explanation} ${advice}` };
  }
  const named = needed.find((one) => places.get(one) !== undefined);
  const shares = (jobs: readonly Job[]) =>
    given.find(({ id }) => jobs.some((one) => [...one.bindings!.values()].includes(id)))?.role;
  const role = (named && shares([named])) ?? shares(needed);
  // Typed lines can stand between this script and the job.
  const how = role === undefined ? "is part of it" : "shares @" + role;
  const which = named ? ": " + places.get(named) : "";
  return { ...failure, explanation: `${failure.explanation} Another running job ${how}${which}.` };
};
