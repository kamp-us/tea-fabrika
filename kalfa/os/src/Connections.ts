import { inspectScript, isName } from "@kalfa/fabsh";
import { type ProjectId, Sender } from "@kalfa/identity";
import { STREAM as members } from "@kalfa/identity/ledger";
import {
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
import { Effect, Equal, Option, Result, Schema } from "effect";

import {
  already,
  author,
  connected,
  type Edge,
  overlaps,
  type Reason,
  refusal,
  render,
} from "./ConnectionWords.ts";
import { continuity } from "./Continuity.ts";
import { registration, stepName } from "./Pause.ts";
import { Input } from "./programs/Flow.ts";
import { scriptStart } from "./Script.ts";
import { Saved } from "./ScriptDecision.ts";
import { childName } from "./ScriptRunner.ts";
import { keyOf } from "./Send.ts";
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
      reason: Schema.Literals(["ended", "NoProcess", "denied", "fields", "cycle", "size"]),
    },
  }),
});
type Decided = typeof Decision.Type;
const Removed = Schema.Struct({ ...line, connection: Revision });
const readDecision = Schema.decodeUnknownSync(Decision, strict);
const readRemoved = Schema.decodeUnknownSync(Removed, strict);
export const connectionsOf = (flow: Id) => "os/connections/" + flow;

/** What a room's flow needs to read its connections. */
export interface Room {
  readonly ledger: Ledger["Service"];
  readonly project: ProjectId;
  readonly executable: (start: ProcessLedger.Starting) => Program.Any | undefined;
}

/** Every line a flow answered, by its number, and the numbers that were removed. Rows are never changed. */
function recordOf(tx: Transaction, flow: Id) {
  const decided = new Map<RevisionType, Decided>();
  const removed = new Set<RevisionType>();
  for (const row of Result.getOrThrow(rows(tx, connectionsOf(flow)))) {
    const value = row.type === "removed" ? readRemoved(row.body) : readDecision(row.body);
    if (
      row.id !== keyOf(value.send) ||
      value.to.id !== flow ||
      !Equal.equals(row.metadata.identity, { _tag: "stamped", senders: value.contributors })
    )
      throw new Error("invalid connection");
    if ("connection" in value) removed.add(value.connection);
    else decided.set(row.revision, value);
  }
  return { decided, removed };
}
/** What the sender of one line reads of its saved answer, and when it was saved. */
export function toldOf(
  tx: Transaction,
  room: Pick<Room, "executable">,
  flow: To,
  key: EntryId,
  edge: Edge,
) {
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
    refused: () => refusal("reason" in result ? result.reason : "fields", edge, declared),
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
export function liveOf(tx: Transaction, room: Room, flow: To) {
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

/** One step of this room, by the id a line saved, with the program this host has for it. */
export function endOf(
  tx: Transaction,
  { executable }: Pick<Room, "executable">,
  flow: To,
  { actor, id }: Pick<Edge["from"], "actor" | "id">,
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
  return {
    to: { ...flow, name, id },
    start: original,
    // A step between two lives is not gone. One that is being stopped, or that no life follows, is.
    gone:
      holder?.id !== id ||
      !!life.closing ||
      !!life.stopping ||
      (!!life.started && life.fate._tag === "gone"),
    ...(program && declaration && original.version
      ? { found: { program, declaration, version: original.version } }
      : {}),
  };
}
export type End = NonNullable<ReturnType<typeof endOf>>;
const targetsOf = ({ to, cap }: Edge) => [to, ...(cap ? [cap.otherwise] : [])];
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
export function inspect(edges: readonly Edge[], ends: Ends, counts: Counts = []) {
  const ids = idsOf(edges);
  const alias = ({ id }: { readonly id: Id }) => "p" + ids.indexOf(id);
  const actors = ids.flatMap((id) => {
    const { found, start } = ends.get(id) ?? {};
    if (!found || !start) return [];
    const { program, declaration, version } = found;
    const paths = scriptStart(program)?.contract.paths;
    const choice = { declaration, version, registration: start.program, room: start.room! };
    return [[alias({ id }), { ...choice, ...(paths ? { paths } : {}) }] as const];
  });
  const source = [
    ...ids.map((id) => "use @" + alias({ id })),
    ...edges.map((e) => render(e, alias)),
  ];
  return inspectScript(
    {
      name: "room",
      source: source.join("\n"),
      handle: { path: "/room", revision: "1" },
      programs: new Map(),
      actors: new Map(actors),
    },
    { bindings: new Map(ids.map((id) => [alias({ id }), id])), counts },
  );
}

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
  room: Pick<Room, "executable">,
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
  const sorted = (end: Edge["to"]) =>
    "map" in end && end.map
      ? { ...end, map: end.map.toSorted((x, y) => (x.field < y.field ? -1 : 1)) }
      : end;
  const text = ({ from, to, cap }: Edge) =>
    render(
      {
        from,
        to: sorted(to),
        ...(cap ? { cap: { ...cap, otherwise: sorted(cap.otherwise) } } : {}),
      },
      ({ id }) => id,
    );
  return text(a) === text(b);
};

/** The live connections joined to this line, however far. A loop or a refill cannot leave them. A step that is gone carries none on. */
function joined(edge: Edge, live: readonly Live[], ends: Ends) {
  const ids = new Set(idsOf([edge]));
  let rest = live.filter((item) => idsOf([item.edge]).every((id) => !ends.get(id)?.gone));
  const group: Live[] = [];
  for (;;) {
    const next = rest.filter((item) => idsOf([item.edge]).some((id) => ids.has(id)));
    if (!next.length) return group.sort((a, b) => a.number - b.number);
    group.push(...next);
    for (const id of idsOf(next.map((item) => item.edge))) ids.add(id);
    rest = rest.filter((item) => !next.includes(item));
  }
}

export const journalOf = ({ process, id }: ProcessLedger.Starting) => `journal/${process}#${id}`;
interface Verdict {
  readonly fault?: Extract<Reason, "fields" | "cycle" | "size">;
  readonly rounds?: number;
}
type Heads = ReadonlyMap<string, RevisionType>;
const moved = (tx: Transaction, heads: Heads) =>
  [...heads].some(([stream, revision]) => tx.head(stream).revision !== revision);
/**
 * Read a line's room once, for a check that runs after the read. `heads` are the streams whose growth can change the answer. `journals` can
 * change only the total it prints.
 */
function survey(tx: Transaction, room: Room, flow: To, edge: Edge) {
  const live = liveOf(tx, room, flow);
  const ends = new Map<Id, End>();
  const heads = new Map<string, RevisionType>();
  const journals = new Map<string, RevisionType>();
  const pin = (stream: string, into = heads) => into.set(stream, tx.head(stream).revision);
  for (const stream of [connectionsOf(flow.id), members, grants, tree]) pin(stream);
  for (const end of [edge, ...live.map((item) => item.edge)].flatMap(endsOf)) {
    const found = ends.get(end.id) ?? endOf(tx, room, flow, end);
    pin(ProcessLedger.streamOf(stepName(flow.id, end.actor)));
    if (found) ends.set(end.id, found);
  }
  const group = joined(edge, live, ends);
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
    names.every(isName) && edges.every(({ cap }) => !cap || /^[1-9]\d{0,14}$/u.test(cap.count));
  /** None while a count cannot be read, unless this is the last look. */
  const check = Effect.fnUntraced(function* (
    last: boolean,
  ): Effect.fn.Return<Option.Option<Verdict>> {
    if (!spelled) return Option.some({ fault: "fields" });
    const counts = yield* Effect.all(reads);
    if (!last && counts.some(Option.isNone)) return Option.none();
    const result = inspect(edges, ends, counts.flatMap(Option.getOrElse((): Counts => [])));
    if (Result.isFailure(result)) {
      const { code } = result.failure;
      return Option.some({ fault: code === "cycle" || code === "size" ? code : "fields" });
    }
    const { worstCase } = result.success;
    return Option.some(worstCase._tag === "known" ? { rounds: worstCase.rounds } : {});
  });
  return { live, ends, heads, journals, check };
}

/** A line in a room joins its own steps. No other process can be an end. */
export const outside = {
  fault: "unsupported",
  text: "not connected · a line here joins the steps of this room, and no others.",
};
/** How many looks a line takes at saved counts that move or cannot be read yet. They change only the printed total, so the last one stands. */
const LOOKS = 3;
const settled = ({ ledger }: Room, heads: Heads) =>
  Effect.raceAll([...heads].map(([stream, revision]) => ledger.wait(stream, revision))).pipe(
    Effect.timeoutOption("1 second"),
  );

/** Why this line would not connect, for the person who types it. It answers as the room's flow will. */
export const foresee = Effect.fnUntraced(function* (room: Room, flow: To, edge: Edge) {
  for (let look = 1; ; look++) {
    const view = yield* room.ledger.transaction((tx) => survey(tx, room, flow, edge));
    const { ends } = view;
    const here = endsOf(edge).every(({ id }) => ends.has(id));
    if (!here || targetsOf(edge).some((end) => end._tag !== "send")) return outside;
    const over = ends.get(edge.from.id)?.gone;
    const verdict = over
      ? Option.some<{ fault?: Reason }>({ fault: "ended" })
      : yield* view.check(look === LOOKS);
    if (Option.isNone(verdict)) {
      yield* settled(room, view.journals);
      continue;
    }
    const { fault } = verdict.value;
    if (!fault) return;
    const text = refusal(fault, edge, (id) => ends.get(Process.Id.make(id))?.found?.declaration);
    return { fault, text };
  }
});

/** Check one accepted line and save its answer, once. A line that has its answer is left alone. */
export const connect = Effect.fnUntraced(function* (
  room: Room,
  writer: Ledger["Service"],
  asked: Omit<Decided, "result">,
  edge: Edge,
) {
  const { to: flow, since, contributors } = asked;
  const stream = connectionsOf(flow.id);
  const key = keyOf(asked.send);
  for (let look = 1; ; look++) {
    const view = yield* room.ledger.transaction((tx) => {
      if (Option.isSome(tx.get(stream, key))) return;
      const seen = survey(tx, room, flow, edge);
      const source = seen.ends.get(edge.from.id);
      const events = source?.found
        ? ProcessLedger.publications(
            tx,
            { ...source.found, name: source.to.name, id: source.to.id, owner: flow.id },
            since,
          )
        : Effect.succeedNone;
      const stop = tx.get(
        ProcessLedger.streamOf(stepName(flow.id, edge.from.actor)),
        EntryId.make("stopping:" + edge.from.id),
      );
      return { ...seen, events, stopped: Option.exists(stop, (row) => row.position < since) };
    });
    if (!view) return;
    const last = look >= LOOKS;
    const verdict = yield* view.check(last);
    const events = yield* view.events;
    if (Option.isNone(verdict) || (!last && Option.isNone(events))) {
      yield* settled(room, view.journals);
      continue;
    }
    const over =
      view.stopped ||
      Option.exists(events, (seen) =>
        seen.events.some(({ event }) => !ProcessLedger.Event.guards.event(event)),
      );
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
      const { fault, rounds } = verdict.value;
      const refused = (reason: Reason) => ({ _tag: "refused", reason }) as const;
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
                  ? refused(fault)
                  : { _tag: "connected", edge, ...(rounds === undefined ? {} : { rounds }) };
      Result.getOrThrow(
        tx.append(stream, key, { type: "decision", body: Decision.make({ ...asked, result }) }),
      );
      return true;
    });
    if (saved) return;
  }
}, Effect.orDie);
