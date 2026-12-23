import {
  type checkPaths,
  checkWithin,
  type Fault,
  linedRoles,
  linesOver,
  linesWith,
  rolesNeeded,
  spend,
  tooLarge,
  within,
  type Work,
} from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, type Position, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Context, Effect, Equal, Option, Result, Schema } from "effect";

import { type Borrowed, BorrowedList, launched, lend, standingOf, versionOf } from "./Bindings.ts";
import { uncheckable } from "./ConnectionWords.ts";
import { flowOf, roomName } from "./Pause.ts";
import type { Inspected, Occurrence, Saved } from "./ScriptDecision.ts";
import { rows } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Paths = Parameters<typeof checkPaths>[0];
type Route = Paths["routes"][number];
type Options = NonNullable<Parameters<typeof checkPaths>[1]>;
/** One set of lines that runs beside others, as the checker reads it. */
export type Connection = NonNullable<Options["existing"]>[number];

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
  /** The lines with these numbers. */
  readonly connections: (near: ReadonlySet<number>) => TypedLines;
}
/** Typed lines as a check reads them. */
interface TypedLines {
  readonly read: readonly Connection[];
  /** Whether one of them does not pass its own check. No more is said of it: whoever asks may not see its room. */
  readonly unread: boolean;
}
/** What the host knows of a saved process. */
export interface Reading extends Programs {
  /** The program of a start, and what that program is given: whoever reads what it says runs its code. */
  readonly executable: Programs["executable"] & {
    readonly given: (program: object) => Context.Context<never>;
  };
  /** Whether a process can still act under its registration. */
  readonly standingOf: (
    registration: Pick<Registered, "holder" | "life">,
    id: Id,
  ) => "live" | "held" | "gone";
  /** What stands in the room of this flow. */
  readonly linesOf: (tx: Transaction, flow: To, look?: Look) => RoomLines;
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

/** The roles that a line of this very script names. */
export const rolesIn = (paths: Paths) => linedRoles(paths).map(({ text }) => text);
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

/** What finds the program of a saved start, and the checked file behind a script's. */
interface Programs {
  readonly executable: (start: ProcessLedger.Starting) => Program.Any | undefined;
  readonly contractOf: (program: Program.Any) => Inspected | undefined;
}
/**
 * One look at a job's lines, with all it follows into the jobs behind its processes. It has the work of one start for all of them, and reads
 * each process once, however many roles lead to it.
 */
export interface Look {
  readonly work: Work;
  readonly programs: Map<string, ReturnType<typeof readProgram>>;
  readonly jobs: Map<string, Job | undefined>;
  /** Jobs to read as if they were over. */
  readonly over?: readonly Id[];
}
export const lookWith = (work: Work): Look => ({
  work: { ...work },
  programs: new Map(),
  jobs: new Map(),
});
/** What it takes to find one process in the ledger. */
const READ = 200;
const once = <A>(
  { work }: Look,
  known: Map<string, A>,
  parts: readonly unknown[],
  read: () => A,
) => {
  const key = JSON.stringify(parts);
  spend(work);
  if (!known.has(key)) {
    spend(work, READ);
    known.set(key, read());
  }
  return known.get(key)!;
};
/** The program behind one role, at the version the launch chose. A script comes with the lines of its own job. None when this host lacks it. */
const programOf = (tx: Transaction, host: Programs, entry: Borrowed, look: Look) =>
  once(
    look,
    look.programs,
    entry._tag === "process" ? [entry.to.id, entry.change] : [entry.name, entry.version],
    () => readProgram(tx, host, entry, look),
  );
const readProgram = (
  tx: Transaction,
  host: Programs,
  entry: Borrowed,
  look: Look,
):
  | (NonNullable<ReturnType<Parameters<typeof linesWith>[1]["get"]>> & { readonly job?: Job })
  | undefined => {
  const { name, id } = entry._tag === "process" ? entry.to : { name: entry.name };
  const found = Result.getOrThrow(ProcessLedger.registration(tx, name, id));
  const start = entry._tag === "process" ? found.original : found.starts.at(-1)?.start;
  const choice = entry._tag === "process" ? launched(found, entry) : { ...start, ...entry };
  if (!start || !choice) return undefined;
  const { version, program: registration = start.program } = choice;
  const saved = { ...start, program: registration, ...(version !== undefined && { version }) };
  const program = host.executable(saved);
  const declaration = program && Program.binding(program).declaration;
  if (!declaration) return undefined;
  const job = host.contractOf(program) && jobOf(tx, host, saved, look);
  if (host.contractOf(program) && !job) return undefined;
  return {
    registration,
    version: version ?? "",
    declaration,
    ...(job && { paths: job.lines[0].paths, job }),
  };
};
const numbers = new WeakMap<object, number>();
let last = 0;
const numberOf = (known: object) => {
  const number = numbers.get(known) ?? ++last;
  numbers.set(known, number);
  return number;
};
const answers = new WeakMap<
  Paths,
  Map<string, { readonly lines: Inspected; readonly cost: number }>
>();
/**
 * A script's lines as one job of it runs them, read with the programs of the very processes that job saved, or why a line does not fit one of them.
 * Everybody who reads a job's lines asks here. None when this host has no such program now: another version's never stands in for it.
 */
export const scriptLines = (
  tx: Transaction,
  host: Programs,
  contract: Inspected,
  borrowed: readonly Borrowed[],
  look: Look = lookWith(contract.paths.rest),
): Result.Result<Inspected, Fault> | undefined =>
  borrows(contract.paths)
    ? within(
        look.work,
        () => readLines(tx, host, contract, borrowed, look),
        () => tooLarge(contract.range),
      )
    : Result.succeed(contract);
const readLines = (
  tx: Transaction,
  host: Programs,
  contract: Inspected,
  borrowed: readonly Borrowed[],
  look: Look,
): Result.Result<Inspected, Fault> | undefined => {
  const programs = new Map<string, NonNullable<ReturnType<typeof programOf>>>();
  for (const role of rolesNeeded(contract.paths).keys()) {
    const entry = borrowed.find((b) => b.role === role);
    const found = entry && programOf(tx, host, entry, look);
    // A job behind it may have used up the work.
    spend(look.work);
    if (entry && !found) return undefined;
    if (found) programs.set(role, found);
  }
  // A turn asks each time, and one answer holds for every job with the same programs.
  const key = JSON.stringify(
    Array.from(programs, ([role, { declaration, paths }]) => [
      role,
      numberOf(declaration),
      paths ? numberOf(paths) : 0,
    ]),
  );
  const known = answers.get(contract.paths) ?? new Map();
  answers.set(contract.paths, known);
  const kept = known.get(key);
  if (kept) {
    // It costs what it did, or the same start could pass once and be too large the next time.
    spend(look.work, kept.cost);
    return Result.succeed(kept.lines);
  }
  const { left } = look.work;
  return Result.map(linesWith(contract.paths, programs, look.work), (paths) => {
    const { routes, questions } = paths;
    const lines = { ...contract, routes: [...routes], questions: [...questions], paths };
    known.set(key, { lines, cost: left - look.work.left });
    return lines;
  });
};
/** The scripts that this look came to. */
const followed = ({ jobs }: Look) => [...jobs.values()].flatMap((job) => job ?? []);
const faultOf = (checked: Result.Result<unknown, Fault>) =>
  Result.isFailure(checked) ? checked.failure : undefined;
/** Why a start with these processes cannot run its lines, before anybody looks at what runs beside it. */
export const wrongLines = (
  tx: Transaction,
  host: Programs,
  contract: Inspected,
  borrowed: readonly Borrowed[],
): Fault | undefined => {
  if (!borrows(contract.paths)) return undefined;
  const look = lookWith(contract.paths.rest);
  const lines = scriptLines(tx, host, contract, borrowed, look);
  const checked =
    lines &&
    Result.flatMap(lines, ({ paths }) =>
      checkWithin(
        paths,
        { bindings: bindingsOf(borrowed), existing: linesIn(followed(look)) },
        look.work,
      ),
    );
  return checked && faultOf(checked);
};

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

/** What says which slots a script's lines count with. */
interface Slotted {
  readonly paths: {
    readonly slots: readonly unknown[];
    readonly roles: readonly { readonly alias: { readonly text: string } }[];
  };
}
/** A process for each slot the lines of a script count with: its own steps, then its roles. None for a step not started yet and a role no line names. */
export const slotsOf = (
  { paths }: Slotted,
  children: Saved["children"],
  ends: readonly Pick<End, "role" | "to">[],
): readonly (To | undefined)[] => [
  ...paths.slots.map((_, i) => children[i]),
  ...paths.roles.map((role) => ends.find((end) => end.role === role.alias.text)?.to),
];
/** The script's lines, where a process under two roles is one source: each of its events is heard once, by the lines of both. */
export const joined = <
  C extends Slotted & { readonly routes: readonly Pick<Route, "source" | "limit">[] },
>(
  contract: C,
  slots: readonly (To | undefined)[],
): C => {
  const at = (slot: number) => {
    const id = slots[slot]?.id;
    return id === undefined ? slot : slots.findIndex((to) => to?.id === id);
  };
  if (
    contract.paths.roles.every(
      (_, i) => at(contract.paths.slots.length + i) >= contract.paths.slots.length + i,
    )
  )
    return contract;
  const routes = contract.routes.map((route): C["routes"][number] => {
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
/** A running script for a check: its own lines, then those of every script they were read with, for they mean nothing without them. */
export interface Job {
  readonly start: ProcessLedger.Starting;
  readonly lines: readonly [Connection, ...Connection[]];
}
/** The lines of these scripts and of all behind them, each script once. */
export const linesIn = (jobs: readonly Job[]) => [...new Set(jobs.flatMap(({ lines }) => lines))];
/**
 * A script as a check reads it, or none when the process is no script this host has, or its lines cannot be read here. One that is over has
 * no lines any more, so it takes part in no loop and needs none of the processes it was given.
 */
export const jobOf = (
  tx: Transaction,
  host: Programs,
  start: ProcessLedger.Starting,
  look: Look,
): Job | undefined =>
  once(look, look.jobs, [start.id, start.program, start.version], () => {
    const program = host.executable(start);
    const contract = program && host.contractOf(program);
    if (!contract) return undefined;
    const { process, id } = start;
    if (look.over?.includes(id) || standingOf(registered(tx, { name: process, id }), id) === "gone")
      return { start, lines: [{ process: id, paths: linesOver(contract.paths) }] };
    const launch = Option.getOrUndefined(Lent(start.args));
    const lines = launch && scriptLines(tx, host, contract, launch.borrowed, look);
    if (!launch || !lines || Result.isFailure(lines)) return undefined;
    const { paths } = lines.success;
    const { borrowed } = launch;
    const behind = [...rolesNeeded(contract.paths).keys()].flatMap((role) => {
      const entry = borrowed.find((b) => b.role === role);
      return (entry && programOf(tx, host, entry, look)?.job) ?? [];
    });
    return {
      start,
      lines: [{ process: id, paths, bindings: bindingsOf(borrowed) }, ...linesIn(behind)],
    };
  });
/**
 * What runs beside a line: the scripts that share a process with these, and the lines typed in a room between them, however far. Both kinds
 * can lead to more of the other. Scripts are in the order they began to listen.
 */
export const beside = (
  tx: Transaction,
  host: Reading,
  ends: Iterable<To>,
  look: Look,
  without?: Id,
) => {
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
      const one = runs ? jobOf(tx, host, found.effective(original), look) : undefined;
      jobs.set(job.id, one);
      if (one) reach([job, ...given]);
    }
    const flow = flowOf(name);
    if (!flow) continue;
    const { room, near } = rooms.get(flow) ?? {
      room: host.linesOf(tx, { ...at, id: flow, name: roomName(at.room) }, look),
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
): TypedLines => {
  const all = [...rooms].flatMap(([id, { room, near }]) => {
    if (id === but.room) return [];
    const left = room.lines.flatMap(({ number, ends }) =>
      near.has(number) && !ends.some((to) => but.over?.includes(to.id)) ? [number] : [],
    );
    return left.length ? [room.connections(new Set(left))] : [];
  });
  return { read: all.flatMap(({ read }) => read), unread: all.some(({ unread }) => unread) };
};
/** Check a start beside typed lines. When it passes and one of those lines could not be read, nobody knows whether it makes a loop. */
const checkBeside = (paths: Paths, options: Options, { read, unread }: TypedLines, look: Look) => {
  const existing = [...(options.existing ?? []), ...read];
  const fault = {
    code: "unread",
    explanation: uncheckable[0]!.toUpperCase() + uncheckable.slice(1),
    range: paths.range,
    related: [],
  };
  return Result.filterOrFail(
    checkWithin(paths, { ...options, existing }, look.work),
    () => !unread,
    (): Fault => fault,
  );
};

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
  contract: Inspected,
  borrowed: readonly Borrowed[],
): Result.Result<void, Fault> => {
  if (read(tx, start.id)) return Result.void;
  const job = { name: start.process, id: start.id, room: start.room!, computer: start.place };
  const lent = borrowed.flatMap((b) => (b._tag === "process" ? [b.to] : []));
  if (!root) {
    // The turn read these lines before. What they hold can be over since.
    const look = lookWith(contract.paths.rest);
    const checked = within(
      look.work,
      () => {
        const lines = scriptLines(tx, host, contract, borrowed, look) ?? Result.succeed(contract);
        // A typed line may name this job already.
        const near = beside(tx, host, [job, ...lent], look, start.id);
        const bindings = bindingsOf(borrowed);
        const options = { process: start.id, bindings, existing: linesIn(followed(look)) };
        return Result.flatMap(lines, ({ paths }) =>
          checkBeside(paths, options, typedIn(near), look),
        );
      },
      () => tooLarge(contract.range),
    );
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
  }
  const first = root ? registered(tx, root).original! : start;
  const body = Listening.make({
    job,
    since: sinceOf(tx, first),
    ends: given(tx, rolesIn(contract.paths), borrowed),
    ...(root ? { within: root.id } : { given: lent }),
  });
  Result.getOrThrow(tx.append(STREAM, EntryId.make(start.id), { type: "listening", body }));
  return Result.void;
};

/**
 * Why a script that is not started yet cannot run its lines: one does not fit its process, or they would make a loop, alone or with the
 * lines that run. When the loop needs another job, it names one a person can
 * stop, if they may read its room: `where` answers that job's name and room, or none. Otherwise it says only that there is one.
 */
export const loopBeside = (
  tx: Transaction,
  host: Reading,
  contract: Inspected,
  given: readonly (To & { readonly role: string })[],
  where: (job: ProcessLedger.Starting) => string | undefined,
): Fault | undefined => {
  if (!borrows(contract.paths)) return undefined;
  const look = lookWith(contract.paths.rest);
  return within(
    look.work,
    () => loopWith(tx, host, contract, given, where, look),
    () => faultOf(tooLarge(contract.range)),
  );
};
const loopWith = (
  tx: Transaction,
  host: Reading,
  contract: Inspected,
  given: readonly (To & { readonly role: string })[],
  where: (job: ProcessLedger.Starting) => string | undefined,
  look: Look,
): Fault | undefined => {
  const lent = given.map(({ role, ...to }) => lend(tx, role, to));
  const lines = scriptLines(tx, host, contract, lent, look);
  // The job waits for a program that this host lacks.
  if (!lines) return undefined;
  if (Result.isFailure(lines)) return lines.failure;
  const behind = followed(look);
  const near = beside(tx, host, given, look);
  // A script that was lent and has not begun to listen yet is not among those.
  const early = behind.filter((job) => near.jobs.every((one) => one.start.id !== job.start.id));
  const bindings = new Map(given.map(({ role, id }) => [role, id]));
  const all = [...early, ...near.jobs];
  /** The check as if only these jobs ran. The others are read as over, and a typed line to one ends with it. */
  const check = (jobs: readonly Job[], typed = true) => {
    const over = all.flatMap((one) => (jobs.includes(one) ? [] : [one.start.id]));
    const next = over.length ? { ...lookWith(look.work), work: look.work, over } : look;
    const checked = () => {
      // With every job still there these are the lines read above, and one start pays for them once.
      const read = (over.length ? scriptLines(tx, host, contract, lent, next) : undefined) ?? lines;
      const existing = linesIn(jobs.flatMap((one) => jobOf(tx, host, one.start, next) ?? []));
      const wires = typed ? typedIn(near, { over }) : { read: [], unread: false };
      return Result.flatMap(read, ({ paths }) =>
        checkBeside(paths, { bindings, existing }, wires, look),
      );
    };
    return within(look.work, checked, () => tooLarge(contract.range));
  };
  const found = check(all);
  if (Result.isSuccess(found)) return undefined;
  const { failure } = found;
  if (failure.code !== "cycle" || faultOf(check([], false))?.code === "cycle") return failure;
  const places = new Map(all.map((one) => [one, where(one.start)]));
  // Keep only jobs the loop needs, so stopping the named one breaks it. The ones that cannot be named are left out first.
  const last = all.toReversed();
  let needed = all;
  for (const one of [
    ...last.filter((one) => places.get(one) === undefined),
    ...last.filter((one) => places.get(one) !== undefined),
  ]) {
    const rest = needed.filter((other) => other !== one);
    const fault = faultOf(check(rest));
    // It is a loop, and there is no work left to say through whom.
    if (fault?.code === "size") return failure;
    // Any other fault says that these lines cannot be read without that job.
    if (fault?.code === "cycle") needed = rest;
  }
  // A line typed in a room is no job, so there is none to name.
  if (!needed.length) {
    const advice = "A line typed in a room is part of it. There, disconnect takes a line out.";
    return { ...failure, explanation: `${failure.explanation} ${advice}` };
  }
  const named = needed.find((one) => places.get(one) !== undefined);
  const shares = (jobs: readonly Job[]) =>
    given.find(({ id }) =>
      jobs.some((one) => [...(one.lines[0].bindings?.values() ?? [])].includes(id)),
    )?.role;
  const role = (named && shares([named])) ?? shares(needed);
  // Typed lines can stand between this script and the job.
  const how = role === undefined ? "is part of it" : "shares @" + role;
  const which = named ? ": " + places.get(named) : "";
  return { ...failure, explanation: `${failure.explanation} Another running job ${how}${which}.` };
};
