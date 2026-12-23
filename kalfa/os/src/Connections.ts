import { allWork, inspectWithin, isName, within, type Work } from "@kalfa/fabsh";
import { type ProjectId, Sender } from "@kalfa/identity";
import { STREAM as members } from "@kalfa/identity/ledger";
import {
  type Entry,
  EntryId,
  type Ledger,
  Position,
  type Revision as RevisionType,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { STREAM as grants } from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Context, Effect, Equal, Option, Result, Schema } from "effect";

import {
  beside,
  type Connection,
  jobOf,
  type Look,
  lookWith,
  linesIn,
  type Reading,
  STREAM as listening,
  typedIn,
} from "./BorrowedLines.ts";
import {
  already,
  author,
  connected,
  counted,
  type Edge,
  overlaps,
  partsOf,
  type Reason,
  refusal,
  render,
} from "./ConnectionWords.ts";
import { continuity } from "./Continuity.ts";
import { registration, stepName } from "./Pause.ts";
import { Input } from "./programs/Flow.ts";
import { contractOf, scriptStart } from "./Script.ts";
import { Saved } from "./ScriptDecision.ts";
import { childName } from "./ScriptRunner.ts";
import { keyOf, standingOf } from "./Send.ts";
import { rows, strict, stream as tree } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
const { to, send } = ProcessLedger.Addressed.fields;
type To = typeof to.Type;
const { from, to: target, cap } = Input.cases.edge.fields;
const line = { send, to, entry: EntryId, contributors: Schema.NonEmptyArray(Sender) };
const Decision = Schema.Struct({
  ...line,
  /** The place of the accepted line. Only what a source saved after it counts. */
  since: Position,
  result: Schema.TaggedUnion({
    /** `rounds`: the most automatic rounds of the steps it joins, when that is known. */
    connected: {
      edge: Schema.Struct({ from, to: target, cap }),
      rounds: Schema.optionalKey(Schema.Natural),
    },
    /** The live connection that was there first, by its number: its row's revision. */
    present: { connection: Revision },
    overlap: { connection: Revision },
    refused: {
      reason: Schema.Literals([
        "ended",
        "NoProcess",
        "denied",
        "fields",
        "cycle",
        "size",
        "unread",
      ]),
      /** The step of this room that could not be read. Without one, another line does not pass its own check. */
      actor: Schema.optionalKey(Schema.String),
    },
  }),
});
type Decided = typeof Decision.Type;
export const Removed = Schema.Struct({ ...line, connection: Revision });
const readDecision = Schema.decodeUnknownSync(Decision, strict);
const readRemoved = Schema.decodeUnknownSync(Removed, strict);
export const connectionsOf = (flow: Id) => "os/connections/" + flow;

/** What finds the program of a saved start. */
interface Known {
  readonly executable: (start: ProcessLedger.Starting) => Program.Any | undefined;
}
/** What a room's flow needs to read its connections. */
export interface Room extends Known {
  readonly ledger: Ledger["Service"];
  readonly project: ProjectId;
  /** The program of a start, and what that program is given: whoever reads its events runs its code. */
  readonly executable: ((start: ProcessLedger.Starting) => Program.Any | undefined) & {
    readonly given: (program: object) => Context.Context<never>;
  };
}

type Of<A> = A & { readonly row: Entry };
/** Every line a flow answered, by its number, and the first removal of each number. Rows are never changed. */
export function recordOf(tx: Transaction, flow: Id) {
  const decided = new Map<RevisionType, Of<Decided>>();
  const removed = new Map<RevisionType, Of<typeof Removed.Type>>();
  for (const row of Result.getOrThrow(rows(tx, connectionsOf(flow)))) {
    const value = row.type === "removed" ? readRemoved(row.body) : readDecision(row.body);
    if (
      row.id !== keyOf(value.send) ||
      value.to.id !== flow ||
      !Equal.equals(row.metadata.identity, { _tag: "stamped", senders: value.contributors })
    )
      throw new Error("invalid connection");
    if (!("connection" in value)) decided.set(row.revision, { ...value, row });
    else if (!removed.has(value.connection)) removed.set(value.connection, { ...value, row });
  }
  return { decided, removed };
}
/** What the sender of one line reads of its saved answer, and when it was saved. */
export function toldOf(tx: Transaction, room: Known, flow: To, key: EntryId, line: Edge) {
  const edge = plain(line);
  const row = Option.getOrUndefined(tx.get(connectionsOf(flow.id), key));
  const { decided } = recordOf(tx, flow.id);
  const result = row && decided.get(row.revision)?.result;
  if (!row || !result) return;
  const declared = (id: string) => {
    const end = endsOf(edge).find((one) => one.id === id);
    return end && endOf(tx, room, flow, end)?.found?.declaration;
  };
  const first = "connection" in result ? decided.get(result.connection) : undefined;
  const there = first?.result._tag === "connected" ? first.result.edge : edge;
  const by = first ? author(first.contributors) : "";
  const text = {
    connected: () => connected(edge, "rounds" in result ? result.rounds : 0),
    present: () => already(there, by),
    overlap: () => overlaps(there, by),
    refused: () => ("reason" in result ? refusal(result.reason, edge, declared, result.actor) : ""),
  }[result._tag]();
  return { at: row.arrivedAt, text };
}

/** Whether everyone behind a line kept use without a break. A break ends it, and a new grant does not bring it back. */
export const standing = (
  tx: Transaction,
  { project }: Pick<Room, "project">,
  flow: To,
  senders: Decided["contributors"],
  since: number,
) => continuity(tx, { senders, project, room: flow.room }, since, flow);

/** The connections that are neither removed nor ended, oldest first. `settled` is false while access cannot be read. */
export function liveOf(tx: Transaction, room: Pick<Room, "project">, flow: To) {
  const { decided, removed } = recordOf(tx, flow.id);
  return [...decided].flatMap(([number, { result, contributors, since }]) => {
    if (result._tag !== "connected" || removed.has(number)) return [];
    const access = standing(tx, room, flow, contributors, since);
    if (access === "denied") return [];
    const { edge } = result;
    return [{ number, edge, contributors, since, settled: access === "allowed" }];
  });
}
export type Live = ReturnType<typeof liveOf>[number];

/**
 * Whether a step takes nothing any more. One between two lives, or whose first has not begun, is not gone: it takes what waits for it. One that is
 * being stopped, or that no life follows, is, and nothing starts it again under this id.
 */
export const isGone = (
  { holder, life }: Pick<ReturnType<typeof registration>, "holder" | "life">,
  id: Id,
) =>
  holder?.id !== id ||
  !!life.closing ||
  !!life.stopping ||
  (!!life.started && life.fate._tag === "gone");

/** One step of this room, by the id a line saved, with the program this host has for it. */
export function endOf(
  tx: Transaction,
  { executable }: Known,
  flow: To,
  { actor, id }: Pick<Edge["from"], "actor" | "id">,
  look = lookWith(allWork()),
) {
  const name = stepName(flow.id, actor);
  const { holder, life, original } = registration(tx, { name, id });
  if (
    !original ||
    original.parent?.id !== flow.id ||
    original.parent.process !== flow.name ||
    original.room !== flow.room
  )
    return;
  const program = executable(original);
  const declaration = program && Program.binding(program).declaration;
  const job = within(
    look.work,
    () => jobOf(tx, { executable, contractOf }, original, look),
    () => undefined,
  );
  // Its lines belong to its own job. Without them nobody can say what it does with a word.
  const unread = !job && !!program && !!contractOf(program);
  return {
    to: { ...flow, name, id },
    start: original,
    gone: isGone({ holder, life }, id),
    ...(job ? { job } : {}),
    ...(program && declaration && original.version && !unread
      ? { found: { program, declaration, version: original.version } }
      : {}),
  };
}
export type End = NonNullable<ReturnType<typeof endOf>>;
export const targetsOf = ({ to, cap }: Edge) => [to, ...(cap ? [cap.otherwise] : [])];
const plain = (edge: Edge): Edge =>
  edge.cap ? { ...edge, cap: { ...edge.cap, count: counted(edge.cap.count) } } : edge;
/** The processes a line names. */
export const endsOf = (edge: Edge) => [
  edge.from,
  ...(edge.cap?.refill ? [edge.cap.refill] : []),
  ...targetsOf(edge).flatMap((end) => ("actor" in end ? [end] : [])),
];

type Counts = { path: readonly number[]; line: number; remaining: number }[];
type Ends = ReadonlyMap<Id, End>;
const idsOf = (edges: readonly Edge[]) => [
  ...new Set(edges.flatMap((edge) => endsOf(edge).map(({ id }) => id))),
];
/** The checker reads a room as a script with one `use` line for each step. It names them by process, so no old name can mislead it. */
export function inspect(
  edges: readonly Edge[],
  ends: Ends,
  {
    counts = [],
    beside = [],
    work = allWork(),
  }: {
    readonly counts?: Counts;
    /** The lines of others that run beside these. */
    readonly beside?: readonly Connection[];
    /** What this check may still do. One look has the work of one for all of them. */
    readonly work?: Work;
  } = {},
) {
  const ids = idsOf(edges);
  const alias = ({ id }: { readonly id: Id }) => "p" + ids.indexOf(id);
  const actors = ids.flatMap((id) => {
    const { found, start, job } = ends.get(id) ?? {};
    if (!found || !start) return [];
    const { declaration, version } = found;
    const choice = { declaration, version, registration: start.program, room: start.room! };
    return [[alias({ id }), { ...choice, ...(job ? { paths: job.lines[0].paths } : {}) }] as const];
  });
  const source = [
    ...ids.map((id) => "use @" + alias({ id })),
    ...edges.map((e) => render(e, alias)),
  ];
  return inspectWithin(
    {
      name: "room",
      source: source.join("\n"),
      handle: { path: "/room", revision: "1" },
      programs: new Map(),
      actors: new Map(actors),
    },
    work,
    {
      bindings: new Map(ids.map((id) => [alias({ id }), id])),
      counts,
      existing: [...jobsAt(ids, ends), ...beside],
    },
  );
}
/** The scripts among these steps and behind them, with the processes each one was given. */
const jobsAt = (ids: readonly Id[], ends: Ends) =>
  linesIn(ids.flatMap((id) => ends.get(id)?.job ?? []));

type Seen<A> = Effect.Effect<Option.Option<A>>;
/** The newest state a script or a room's flow saved, and the turn that saved it. */
export function savedOf(tx: Transaction, start: ProcessLedger.Starting, program: Program.Any) {
  const { process: name, id, version, parent } = start;
  const source = { name, id, version: version!, program, owner: parent!.id! };
  return Effect.map(
    ProcessLedger.observation(tx, source, undefined, "history"),
    Option.map(({ turns }) => {
      const last = turns.findLast((turn) => turn.answer.value.writes.script);
      if (!last) return;
      const { cmd, value } = last.answer;
      return { turn: cmd.id, state: Schema.decodeUnknownSync(Saved, strict)(value.writes.script) };
    }),
  ) satisfies Seen<unknown>;
}
/** What is left of each cap of a running script, and of every script it started. */
function countsIn(
  tx: Transaction,
  room: Known,
  start: ProcessLedger.Starting,
  path: readonly number[],
): Seen<Counts>[] {
  const program = room.executable(start);
  const script = program && scriptStart(program);
  if (!script) return [];
  const own = Effect.map(
    savedOf(tx, start, program),
    Option.map((saved) => (saved?.state.counts ?? []).map((count) => ({ ...count, path }))),
  );
  const nested = script.children.flatMap((_, slot) => {
    const name = childName(start.id, slot);
    const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, name));
    return holder ? countsIn(tx, room, holder, [...path, slot]) : [];
  });
  return [own, ...nested];
}

/** One event would start the same work twice. */
const twins = (a: Edge, b: Edge) => {
  const work = ({ from, to }: Edge) => [from.id, from.event, "id" in to && [to.id, to.input]];
  return Equal.equals(work(a), work(b));
};
const alike = (a: Edge, b: Edge) => {
  const parts = (edge: Edge) => partsOf<Pick<Edge["from"], "id">>(edge, ({ id }) => id, true);
  return Equal.equals(parts(a), parts(b));
};

/** The live lines of one room as a check of others' lines reads them. A step that is gone carries no line on. */
const roomLines = (
  flow: To,
  live: readonly Live[],
  ends: Ends,
  look: Look,
): ReturnType<Reading["linesOf"]> => {
  const known = new Map<string, Sifted<unknown>>();
  const lines = live.flatMap(({ number, edge }) => {
    const ids = idsOf([edge]);
    if (ids.some((id) => ends.get(id)?.gone)) return [];
    return [{ number, edge, ends: stepsOf(flow, edge) }];
  });
  return {
    lines,
    connections: (near) => {
      // A line whose step this host cannot run does not run here either.
      const here = lines.filter(
        ({ number, edge }) => near.has(number) && idsOf([edge]).every((id) => ends.get(id)?.found),
      );
      const key = here.map(({ number }) => number).join();
      const { read, bad } = known.get(key) ?? sift(here, ends, look);
      known.set(key, { read, bad });
      const jobs = jobsAt(idsOf(here.map(({ edge }) => edge)), ends);
      return { read: [...read, ...jobs], unread: bad.length > 0 };
    },
  };
};
interface Sifted<A> {
  /** The lines that pass, as a check of others reads them. */
  readonly read: readonly Connection[];
  readonly bad: readonly A[];
}
/** Which of these lines pass their own check. They are read together, and one by one only when that fails, so a bad one hides no other. */
const sift = <A extends { readonly edge: Edge }>(
  items: readonly A[],
  ends: Ends,
  { work }: Look,
): Sifted<A> => {
  const read = (some: readonly A[]): Sifted<A> => {
    const edges = some.map(({ edge }) => edge);
    const checked = inspect(edges, ends, { work });
    const bindings = new Map(idsOf(edges).map((id, i) => ["p" + i, id]));
    return Result.isSuccess(checked)
      ? { read: [{ paths: checked.success.paths, bindings }], bad: [] }
      : { read: [], bad: some };
  };
  if (!items.length) return { read: [], bad: [] };
  const all = read(items);
  if (!all.bad.length || items.length === 1) return all;
  const each = items.map((item) => read([item]));
  return { read: each.flatMap(({ read }) => read), bad: each.flatMap(({ bad }) => bad) };
};
const stepsOf = (flow: To, edge: Edge) =>
  endsOf(edge).map(({ actor, id }): To => ({ ...flow, name: stepName(flow.id, actor), id }));
/** What stands in the room of a flow, for whoever starts a script that shares a step with it. */
export const linesOf =
  (room: Room): Reading["linesOf"] =>
  (tx, flow, look = lookWith(allWork())) => {
    const live = liveOf(tx, room, flow);
    const ends = new Map<Id, End>();
    for (const end of live.flatMap(({ edge }) => endsOf(edge))) {
      const found = ends.has(end.id) ? undefined : endOf(tx, room, flow, end, look);
      if (found) ends.set(end.id, found);
    }
    return roomLines(flow, live, ends, look);
  };

export const journalOf = ({ process, id }: ProcessLedger.Starting) => `journal/${process}#${id}`;
interface Verdict {
  /** The source has said its last word already. */
  readonly over: boolean;
  readonly fault?: Extract<Reason, "fields" | "cycle" | "size" | "unread">;
  /** The step of this room that an `unread` is about. Without one it is about another line. */
  readonly actor?: string;
  readonly rounds?: number;
}
type Heads = ReadonlyMap<string, RevisionType>;
const moved = (tx: Transaction, heads: Heads) =>
  [...heads].some(([stream, revision]) => tx.head(stream).revision !== revision);
/** What a line of this room needs to know of others. Its own room is read already. */
const readingOf = (room: Room, { id }: To, own: ReturnType<Reading["linesOf"]>): Reading => ({
  executable: room.executable,
  contractOf,
  standingOf,
  linesOf: (tx, flow, look) => (flow.id === id ? own : linesOf(room)(tx, flow, look)),
});
/**
 * Read a line's room once, for a check that runs after the read. `heads` are the streams whose growth can change the answer. `journals` can
 * change only whether it can be read yet and the total it prints. Of the source only what it saved before `until` counts: everything it had
 * saved by now, when that is left out.
 */
function survey(tx: Transaction, room: Room, flow: To, edge: Edge, until?: Position) {
  const live = liveOf(tx, room, flow);
  const look = lookWith(allWork());
  const ends = new Map<Id, End>();
  const heads = new Map<string, RevisionType>();
  const journals = new Map<string, RevisionType>();
  const pin = (stream: string, into = heads) => into.set(stream, tx.head(stream).revision);
  for (const stream of [connectionsOf(flow.id), listening, members, grants, tree]) pin(stream);
  for (const end of [edge, ...live.map((item) => item.edge)].flatMap(endsOf)) {
    const found = ends.get(end.id) ?? endOf(tx, room, flow, end, look);
    pin(ProcessLedger.streamOf(stepName(flow.id, end.actor)));
    if (found) ends.set(end.id, found);
  }
  const own = roomLines(flow, live, ends, look);
  const near = within<ReturnType<typeof beside>, ReturnType<typeof beside>>(
    look.work,
    () => beside(tx, readingOf(room, flow, own), stepsOf(flow, edge), look),
    () => ({ jobs: [], rooms: new Map() }),
  );
  const mine = live.filter(({ number }) => near.rooms.get(flow.id)?.near.has(number));
  // One that does not pass its own check would hide what the rest does.
  const { bad } = sift(
    mine.filter(({ edge }) => endsOf(edge).every(({ id }) => ends.get(id)?.found)),
    ends,
    look,
  );
  const group = mine.filter((item) => !bad.includes(item));
  for (const id of near.rooms.keys()) pin(connectionsOf(id));
  const typed = typedIn(near, { room: flow.id });
  const others = [...linesIn(near.jobs), ...typed.read];
  const edges = [...group.map((item) => item.edge), edge];
  const { original } = registration(tx, flow);
  const program = original && room.executable(original);
  const reads: Seen<Counts>[] = [];
  if (program && edges.some((item) => item.cap))
    reads.push(
      Effect.map(
        savedOf(tx, original, program),
        Option.map((saved) =>
          (saved?.state.counts ?? []).flatMap(({ line, remaining }) => {
            const at = group.findIndex((item) => item.number === line);
            return at < 0 ? [] : [{ path: [], line: at, remaining }];
          }),
        ),
      ),
    );
  for (const [slot, id] of idsOf(edges).entries()) {
    const start = ends.get(id)?.start;
    const counts = start ? countsIn(tx, room, start, [slot]) : [];
    if (start && (counts.length || id === edge.from.id)) pin(journalOf(start), journals);
    reads.push(...counts);
  }
  // A line can come from another build, so its words are read as names before they are written as one.
  const names = edges.flatMap((item) => [
    ...endsOf(item).map((end) => ("event" in end ? end.event : end.input)),
    ...targetsOf(item).flatMap((end) =>
      "map" in end && end.map ? end.map.flatMap(({ field, value }) => [field, value]) : [],
    ),
  ]);
  const spelled =
    names.every(isName) && edges.every(({ cap }) => !cap || /^[1-9]\d*$/u.test(cap.count));
  // A step whose program this host does not have cannot be checked, however often it is asked.
  const missing = edges.flatMap(endsOf).find(({ id }) => !ends.get(id)?.found)?.actor;
  const source = ends.get(edge.from.id);
  const before =
    until ?? Position.make(1 + (source ? tx.head(journalOf(source.start)).position : 0));
  const events: Seen<{ events: readonly { event: typeof ProcessLedger.Event.Type }[] }> =
    source?.found
      ? ProcessLedger.publications(
          tx,
          {
            ...source.found,
            name: source.to.name,
            id: source.to.id,
            owner: flow.id,
            given: room.executable.given(source.found.program),
          },
          before,
        )
      : Effect.succeedNone;
  /**
   * None while something cannot be read, unless this is the last look. Then a count that cannot be read is left out of the total. A source
   * that cannot be read may have finished, so the line is refused.
   */
  const check = Effect.fnUntraced(function* (
    last: boolean,
  ): Effect.fn.Return<Option.Option<Verdict>> {
    const words = yield* events;
    const counts = yield* Effect.all(reads);
    const unread = Option.isNone(words) || counts.some(Option.isNone);
    if (!last && !missing && unread) return Option.none();
    const over = Option.exists(words, (seen) =>
      seen.events.some(({ event }) => !ProcessLedger.Event.guards.event(event)),
    );
    if (look.work.left < 0) return Option.some({ over, fault: "size" });
    const actor = missing ?? (Option.isNone(words) ? edge.from.actor : undefined);
    if (actor !== undefined) return Option.some({ over, fault: "unread", actor });
    if (!spelled) return Option.some({ over, fault: "fields" });
    const result = inspect(edges, ends, {
      counts: counts.flatMap(Option.getOrElse((): Counts => [])),
      beside: others,
      work: look.work,
    });
    if (Result.isFailure(result)) {
      const { code } = result.failure;
      return Option.some({ over, fault: code === "cycle" || code === "size" ? code : "fields" });
    }
    if (bad.length || typed.unread) return Option.some({ over, fault: "unread" });
    const { worstCase } = result.success;
    return Option.some({ over, ...(worstCase._tag === "known" && { rounds: worstCase.rounds }) });
  });
  return { live, ends, heads, journals, before, check };
}

/** A line in a room joins its own steps. No other process can be an end. */
export const outside = {
  fault: "unsupported",
  text: "not connected · a line here joins the steps of this room, and no others.",
};
/** How many looks a line takes at steps that move or cannot be read yet. The last one stands, so an answer never waits without a bound. */
const LOOKS = 3;
const settled = ({ ledger }: Room, heads: Heads) =>
  Effect.raceAll([...heads].map(([stream, revision]) => ledger.wait(stream, revision))).pipe(
    Effect.timeoutOption("1 second"),
  );

/** Why this line would not connect, for the person who types it. It answers as the room's flow will. */
export const foresee = Effect.fnUntraced(function* (room: Room, flow: To, line: Edge) {
  const edge = plain(line);
  let until: Position | undefined;
  for (let look = 1; ; look++) {
    const view = yield* room.ledger.transaction((tx) => survey(tx, room, flow, edge, until));
    const { ends } = view;
    until = view.before;
    const here = endsOf(edge).every(({ id }) => ends.has(id));
    if (!here || targetsOf(edge).some((end) => end._tag !== "send")) return outside;
    const over = ends.get(edge.from.id)?.gone;
    const verdict = over
      ? Option.some<{ fault?: Reason; actor?: string }>({ fault: "ended" })
      : yield* view.check(look === LOOKS);
    if (Option.isNone(verdict)) {
      yield* settled(room, view.journals);
      continue;
    }
    const { fault, actor } = verdict.value;
    if (!fault) return;
    const declared = (id: string) => ends.get(Process.Id.make(id))?.found?.declaration;
    const text = refusal(fault, edge, declared, actor);
    // At a prompt `ended` says that the path leads to another room now, and hides every other word.
    return { fault: fault === "ended" ? "finished" : fault, text };
  }
});

/** Check one accepted line and save its answer, once. A line that has its answer is left alone. */
export const connect = Effect.fnUntraced(function* (
  room: Room,
  writer: Ledger["Service"],
  asked: Omit<Decided, "result">,
  line: Edge,
) {
  const edge = plain(line);
  const { to: flow, since, contributors } = asked;
  const stream = connectionsOf(flow.id);
  const key = keyOf(asked.send);
  for (let look = 1; ; look++) {
    const view = yield* room.ledger.transaction((tx) => {
      if (Option.isSome(tx.get(stream, key))) return;
      const stop = tx.get(
        ProcessLedger.streamOf(stepName(flow.id, edge.from.actor)),
        EntryId.make("stopping:" + edge.from.id),
      );
      const seen = survey(tx, room, flow, edge, since);
      return { ...seen, stopped: Option.exists(stop, (row) => row.position < since) };
    });
    if (!view) return;
    const last = look >= LOOKS;
    const verdict = yield* view.check(last);
    if (Option.isNone(verdict)) {
      yield* settled(room, view.journals);
      continue;
    }
    const { fault, actor, rounds } = verdict.value;
    const over = view.stopped || verdict.value.over;
    const saved = yield* writer.transaction((tx) => {
      if (Option.isSome(tx.get(stream, key))) return true;
      if (moved(tx, view.heads) || (!last && moved(tx, view.journals))) return false;
      const access = standing(tx, room, flow, contributors, since);
      if (access === "waiting") throw new Error("this room's access cannot be read");
      const reachable =
        view.ends.has(edge.from.id) &&
        targetsOf(edge).every((end) => end._tag === "send") &&
        endsOf(edge).every(({ id }) => id === edge.from.id || view.ends.get(id)?.gone === false);
      const twin = view.live.find((item) => twins(item.edge, edge));
      const refused = (reason: Reason, actor?: string) =>
        ({ _tag: "refused", reason, ...(actor === undefined ? {} : { actor }) }) as const;
      const result: Decided["result"] =
        access === "denied"
          ? refused("denied")
          : over
            ? refused("ended")
            : !reachable
              ? refused("NoProcess")
              : twin
                ? {
                    _tag: alike(twin.edge, edge) ? "present" : "overlap",
                    connection: twin.number,
                  }
                : fault
                  ? refused(fault, actor)
                  : { _tag: "connected", edge, ...(rounds === undefined ? {} : { rounds }) };
      Result.getOrThrow(
        tx.append(stream, key, { type: "decision", body: Decision.make({ ...asked, result }) }),
      );
      return true;
    });
    if (saved) return;
  }
}, Effect.orDie);
