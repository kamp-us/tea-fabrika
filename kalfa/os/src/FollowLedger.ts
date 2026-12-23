import { ProjectId, type Sender } from "@kalfa/identity";
import { Directory, type RoomDoor } from "@kalfa/kernel";
import { type Entry, Position, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { type Array as Arrays, Equal, Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { scriptLines } from "./BorrowedLines.ts";
import { access, proof, Read } from "./Read.ts";
import type { Rooms } from "./RoomFlow.ts";
import { contractOf, scriptStart } from "./Script.ts";
import type { Inspected } from "./ScriptDecision.ts";
import { childName, type Child } from "./ScriptRunner.ts";
import { failure, keyOf } from "./Send.ts";
import { apply, rows, stream as tree, strict } from "./TreeLedger.ts";
import { choiceOf, readChoice } from "./Versions.ts";

const Point = Schema.Struct({
  id: Process.Id,
  name: Process.Name,
  owner: Schema.optionalKey(Process.Id),
  start: Position,
  before: Revision,
  journal: Revision,
  facts: Revision,
  inbox: Revision,
  reads: Schema.Array(Read),
});
type Point = typeof Point.Type;
export const Scope = Schema.Struct({
  project: ProjectId,
  place: Process.Place,
  readers: Schema.NonEmptyArray(Reader),
  follower: Process.Id,
  initiating: Schema.optionalKey(Program.DeliveryId),
  id: Program.DeliveryId,
});
export const Boundary = Schema.Struct({
  ...Scope.fields,
  target: Process.Id,
  name: Process.Name,
  after: Schema.optionalKey(Program.DeliveryId),
  through: Program.DeliveryId,
  sources: Schema.NonEmptyArray(Point),
  finished: Schema.Boolean,
});
export type Boundary = typeof Boundary.Type;
export const Stop = Schema.Struct({
  ...Scope.fields,
  target: Process.Id,
  reason: Schema.Literals(["history", "access", "left"]),
});
export type Source = {
  point: Point;
  start: ProcessLedger.Starting;
  label: string;
  program: Program.Any;
  /** Answers what the program is given: its outputs run with that. Two reads compare their sources, so this never holds the services. */
  given: Rooms["executable"]["given"];
  /** A script's lines as this job runs them. None when this host cannot read them. */
  lines?: Inspected;
  previous?: Point;
  facts: readonly Entry[];
  journal: readonly Entry[];
  inbox: ReadonlyMap<string, Delivery>;
};
/** A permitted job whose recorded version is not installed. Damage never makes one. */
export type Gap = Omit<Source, "program" | "given" | "lines" | "previous">;
export class Lost extends Error {}
export class Revoked extends Error {}

const zero = Revision.make(0);
const head = (entries: readonly Entry[]) => entries.at(-1)?.revision ?? zero;

// A malformed row or failed read alone proves no loss. A skipped revision or
// a stream shorter than its recorded prefix does.
function prefix(tx: Transaction, stream: string, previous = zero, through?: Revision) {
  const current = tx.head(stream);
  if (current.revision < Math.max(previous, through ?? 0)) throw new Lost();
  const all = rows(
    {
      head: () => current,
      read: (name, after, options) => {
        const page = tx.read(name, after, options);
        let revision: number = after;
        for (const row of page.entries) {
          if (row.stream === stream && row.revision > revision + 1) throw new Lost();
          revision = row.revision;
          // A later process may already own this name. Its gaps cannot
          // invalidate an earlier reply, even on the same page.
          if (revision === through) return page;
        }
        if (Option.isSome(page.next) && page.next.value > revision) throw new Lost();
        if (Option.isNone(page.next) && revision < (through ?? current.revision)) throw new Lost();
        return page;
      },
    },
    stream,
    through,
  );
  return Result.getOrThrow(all);
}

type Delivery = { row: Entry; mail: typeof ProcessLedger.Addressed.Type; decision: Entry };

// An addressed entry and its decision commit together. Other jobs can have
// unrelated gaps on the shared stream.
function deliveries(tx: Transaction, inbox: readonly Entry[], id: typeof Process.Id.Type) {
  const result = new Map<string, Delivery>();
  for (const row of inbox) {
    if (row.type !== "addressed") continue;
    const mail = Schema.decodeUnknownSync(ProcessLedger.Addressed, strict)(row.body);
    if (mail.to.id !== id) continue;
    const key = keyOf(mail.send);
    if (result.has(key)) throw failure("unavailable");
    const decision = Option.getOrUndefined(tx.get("os/sends", key));
    if (!decision) throw new Lost();
    result.set(key, { row, mail, decision });
  }
  return result;
}

export const frozen = (facts: readonly Entry[], journal: readonly Entry[] = []) => ({
  read: (name: string, after: Revision) => ({
    entries: (name.startsWith("processes/") ? facts : journal).slice(after),
    next: Option.none(),
  }),
});

type Start = ProcessLedger.Starting;
const { to, send } = ProcessLedger.Addressed.fields;
const Asked = Schema.Struct({ flow: Schema.Struct({ to, send }) });

/**
 * The folder the program's path named when the job was asked for. A room's job was asked for by
 * the accepted line its start names. Any other job was asked for by its start.
 */
function folderOf(
  tx: Transaction,
  data: readonly Entry[],
  { parent, program }: Start,
  { metadata, position }: Entry,
) {
  let through = position;
  if (parent?.process.startsWith("rooms/")) {
    const { flow } = Schema.decodeUnknownSync(Asked)(metadata.initiator);
    const line = Option.getOrThrow(tx.get("os/sends", keyOf(flow.send)));
    if (flow.to.id !== parent.id || line.position >= position) throw failure("unavailable");
    through = line.position;
  }
  const view = new Directory();
  for (const row of data) {
    if (row.position > through) break;
    if (row.stream === tree) Result.getOrThrow(apply(view, row));
  }
  let room = "root";
  for (const part of program.slice(1).split("/").slice(0, -1)) {
    const item = view.rooms.get(room)?.entries.get(part);
    if (item?.kind !== "room") return;
    room = item.id;
  }
  return room;
}
/** What a room calls a job: the name its line gave it, else its program's. */
export const labelOf = ({
  process: name,
  program,
  parent,
}: Pick<Start, "process" | "program" | "parent">) =>
  parent?.id && name.startsWith("steps/" + parent.id + "/")
    ? Schema.decodeUnknownSync(Schema.StringFromHex)(name.split("/").at(-1))
    : name.startsWith("unnamed/")
      ? program.split("/").at(-1)!
      : name;
type Binding = {
  owner: Start;
  choice: Child["choice"];
  label: string;
  room: string;
  reads: readonly Read[];
  registration: string;
  version: string;
};

/** The rooms this reader may read now, each with the start of the access that holds. */
function permission(
  tx: Transaction,
  gate: RoomDoor["Service"],
  senders: Arrays.NonEmptyReadonlyArray<Sender>,
  { project, place, readers }: Pick<typeof Scope.Type, "project" | "place" | "readers">,
) {
  const state = Result.getOrThrow(access(tx, project, senders));
  const permissions = new Map<string, Read>();
  const permitted = (room: string) => {
    if (permissions.has(room)) return permissions.get(room);
    const path = state.view.route(room);
    if (
      !path.length ||
      !path.every(
        (id) =>
          Result.isSuccess(gate.check(id, "read")) &&
          Result.isSuccess(state.gate.check(id, "read")),
      )
    )
      return;
    const current = Result.getOrThrow(proof(state, room, project, place, readers));
    permissions.set(room, current);
    return current;
  };
  const holds = ({ sources: [job] }: Pick<Boundary, "sources">) =>
    job.reads.every((read) => Equal.equals(permitted(read.room), read));
  return { state, permitted, holds };
}
/** Whether this reader may read every one of these rooms now. */
export const permits = (rooms: readonly string[], ...reader: Parameters<typeof permission>) => {
  const { permitted } = permission(...reader);
  return rooms.every((room) => !!permitted(room));
};
/** Whether the access behind a saved place still holds. */
export const holds = (from: Boundary, ...reader: Parameters<typeof permission>) =>
  permission(...reader).holds(from);

export function capture(
  tx: Transaction,
  gate: RoomDoor["Service"],
  senders: Arrays.NonEmptyReadonlyArray<Sender>,
  scope: Pick<typeof Scope.Type, "project" | "place" | "readers">,
  name: typeof Process.Name.Type,
  target: typeof Process.Id.Type,
  executable: Rooms["executable"] | undefined,
  previous?: Boundary,
  replay?: Pick<Boundary, "sources">,
  /** The launch behind `target`. With it, a missing version is a gap, not a refusal. */
  launched?: { readonly rooms: readonly string[]; readonly choice: () => Child["choice"] },
  /** Called once this reader is known to be allowed the job, by its own records. What fails before it must stay unsaid. */
  allowed?: () => void,
) {
  const { place } = scope;
  const reader = permission(tx, gate, senders, scope);
  const { state, permitted } = reader;
  const root = previous ?? replay;
  // A hole in a job's records is said only to a reader who may still know of the job.
  if (root && !reader.holds(root)) throw new Revoked();
  const seen = new Set<string>();
  const sources: Source[] = [];
  const gaps: Gap[] = [];
  const points: Point[] = [];
  const visit = (name: typeof Process.Name.Type, binding?: Binding) => {
    // A private selection hides even the existence of its registration.
    const selected = binding && permitted(binding.room);
    if (binding && !selected) return;
    const saved = replay?.sources.filter((p) => p.name === name);
    if (saved && !saved.length) return;
    const old = previous?.sources.filter((p) => p.name === name);
    const facts = prefix(tx, ProcessLedger.streamOf(name), old?.[0]?.facts, saved?.[0]?.facts);
    const history = Result.getOrThrow(ProcessLedger.registration(frozen(facts), name));
    const starts = history.starts.filter(({ start }) => binding || start.id === target);
    if (!binding && starts.length !== 1) {
      if (root) throw new Lost();
      throw failure("denied");
    }
    for (const { start: original, position, revision } of starts) {
      const start = history.effective(original);
      const { id, room, version, parent } = start;
      if (!binding && parent?.id && name.startsWith("flow/" + parent.id + "/"))
        throw failure("denied");
      if (
        seen.has(id) ||
        start.place !== place ||
        !room ||
        !version ||
        (binding &&
          (parent?.id !== binding.owner.id ||
            parent.process !== binding.owner.process ||
            room !== binding.owner.room ||
            start.program !== binding.registration ||
            version !== binding.version))
      )
        throw failure("unavailable");
      seen.add(id);
      const job = permitted(room);
      if (!job) throw new Revoked();
      // Access is checked before the program version is looked up. The saved
      // start already names the program's folder.
      const launch = readChoice(start);
      const selection = launch?.selections.find((s) => s.registration === start.program);
      const source = selection ? permitted(selection.room) : selected;
      // A native program has no script launch.
      let direct: Read | undefined;
      if (!binding && !launch && start.program.startsWith("/")) {
        const folder = folderOf(tx, state.data, start, facts[revision - 1]!);
        direct = folder === undefined ? undefined : permitted(folder);
        if (!direct) throw new Revoked();
      }
      if (selection && !source) {
        if (!binding) throw new Revoked();
        continue;
      }
      const program = executable?.(start);
      const missing = !program && !!launched;
      const chosen = missing ? (launch?.selections ?? []).map((s) => s.room) : [];
      // The first room of a launch holds the program itself. A gap needs the others too.
      const rooms = binding
        ? chosen
        : [...(launched?.rooms.slice(0, missing ? undefined : 1) ?? []), ...chosen];
      const recorded = rooms.map(permitted);
      if (recorded.some((read) => !read)) {
        if (!binding) throw new Revoked();
        continue;
      }
      const reads = [
        ...new Set([
          ...(binding?.reads ?? [job]),
          ...(selected ? [selected] : []),
          ...(source ? [source] : []),
          ...(direct ? [direct] : []),
          ...recorded.flatMap((read) => read ?? []),
        ]),
      ];
      const prior = old?.find((s) => s.id === id);
      const bound = saved?.find((s) => s.id === id);
      if (!binding && root && !Equal.equals(root.sources[0].reads, reads)) throw new Revoked();
      if (replay && (!bound || !Equal.equals(bound.reads, reads))) continue;
      if (!binding) allowed?.();
      if (!program && !missing) throw failure("unavailable");
      const script = program && scriptStart(program);
      // The saved launch must still agree with its choice when no code can say so.
      const choice = script ? script.choice : launch && choiceOf(launch);
      if (
        (program && !!script !== !!launch) ||
        (binding && !Equal.equals(choice, binding.choice)) ||
        (!binding && missing && !Equal.equals(choice, launched.choice()))
      )
        throw failure("unavailable");
      const ready = facts.some((r) => Schema.is(ProcessLedger.Started)(r.body) && r.body.id === id);
      // Only its own release hides a job that never started. A late one names an earlier job.
      const own = { _tag: "released", process: name, id };
      if (!ready && facts.some((r) => r.revision > revision && Equal.equals(r.body, own))) continue;
      const journal = prefix(tx, "journal/" + start.journal, prior?.journal, bound?.journal);
      if (journal[0] && journal[0].position <= position) throw failure("unavailable");
      if (ready && !journal.length) throw new Lost();
      const inbox = prefix(tx, InboxLedger.streamOf(name), prior?.inbox, bound?.inbox);
      const point: Point = {
        id,
        name,
        ...(binding ? { owner: binding.owner.id } : {}),
        start: Position.make(position),
        before: Revision.make(revision - 1),
        journal: head(journal),
        facts: head(facts),
        inbox: head(inbox),
        reads,
      };
      if (bound && !Equal.equals(point, bound)) throw failure("unavailable");
      points.push(point);
      const fresh = previous && !prior && reads.every((r) => r.since <= position);
      const from =
        prior && Equal.equals(prior.reads, reads)
          ? prior
          : fresh
            ? { ...point, journal: zero, inbox: zero, facts: point.before }
            : undefined;
      const label = binding?.label ?? labelOf(start);
      const found = { point, start, label, facts, journal, inbox: deliveries(tx, inbox, id) };
      if (!program) {
        gaps.push(found);
        continue;
      }
      const reading = {
        executable: (one: ProcessLedger.Starting) => executable?.(one),
        contractOf,
      };
      const lines = script && scriptLines(tx, reading, script.contract, launch?.borrowed ?? []);
      sources.push({
        ...found,
        program,
        given: executable!.given,
        ...(lines && Result.isSuccess(lines) ? { lines: lines.success } : {}),
        ...(from ? { previous: from } : {}),
      });
      if (!script) continue;
      for (const [slot, child] of script.children.entries()) {
        const chosen = script.selections.find((s) => s.registration === child.registration);
        if (!chosen) throw failure("unavailable");
        const { alias, program } = script.contract.slots[slot]!.start;
        visit(childName(id, slot), {
          owner: start,
          choice: child.choice,
          label: alias?.text ?? program.text,
          room: chosen.room,
          reads,
          registration: child.registration,
          version: child.version,
        });
      }
    }
  };
  visit(name);
  const [first, ...rest] = points;
  if (!first) throw failure("unavailable");
  return { sources, gaps, points: [first, ...rest] satisfies [Point, ...Point[]] };
}
