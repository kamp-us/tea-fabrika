import { brief, Positive } from "@kalfa/fabrika/tickets/read_ticket";
import { ProjectId } from "@kalfa/identity";
import { EntryId, type LedgerAdmission, type Transaction } from "@kalfa/ledger";
import { Script, standingOf, waitingOnPause } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Predicate, Redacted, Result, Schema } from "effect";

import {
  Checked,
  entriesOf,
  history,
  idOf,
  Job,
  strict,
  TicketFailure,
  unavailable,
  type View,
} from "./TicketHistory.ts";

const Key = Schema.Struct({ project: ProjectId, ticket: Positive, work: Schema.NonEmptyString });
type Key = typeof Key.Type;
const Slot = Schema.Struct({
  ...Key.fields,
  holder: Process.Id,
  name: Process.Name,
  version: Positive,
});
type Slot = typeof Slot.Type;
const Saved = Schema.TaggedUnion({
  take: {
    origin: Checked,
    job: Job,
    brief,
    work: Schema.NonEmptyString,
    version: Positive,
    decision: Schema.Literals(["held", "busy"]),
  },
  release: { slot: Slot },
});
const decode = Schema.decodeUnknownResult(Saved, strict);
type Take = Pick<typeof Saved.cases.take.Type, "origin" | "job" | "brief" | "work">;
const stream = (project: ProjectId) => "reservations/" + project;
const keyOf = ({ ticket, work }: Key) => JSON.stringify([ticket, work]);
const refuse = () =>
  Result.fail(new TicketFailure({ reason: "denied", cause: Redacted.make("Invalid job") }));

// A closing or released registration can hide its last life. Read that life under the original
// id, stopping before any subsequent owner of the name. Only an observed end can free work.
const processAt = (
  tx: View,
  name: typeof Process.Name.Type,
  id: typeof Process.Id.Type,
  at: number,
) =>
  Result.gen(function* () {
    const entries = yield* entriesOf(tx, ProcessLedger.streamOf(name));
    const prefix = entries.filter((row) => row.position < at);
    const read = (rows: typeof prefix) =>
      Result.mapError(
        ProcessLedger.registration(
          { read: () => ({ entries: rows, next: Option.none() }) },
          name,
          id,
        ),
        unavailable,
      );
    const { original, holder, life, released } = yield* read(prefix);
    if (!original) return yield* prefix.length ? refuse() : Result.fail(unavailable());
    const start = prefix.findIndex(
      (row) => row.type === "starting" && Equal.equals(row.body, original),
    );
    const next = prefix.findIndex(
      (row, index) => index > start && (row.type === "released" || row.type === "starting"),
    );
    const rows = prefix
      .slice(start, next < 0 ? undefined : next)
      .filter((row) => row.type !== "closing");
    const { life: last, facts } = yield* read(rows);
    const pid = last.started?.pid;
    // Exhaustion ends a pid. Both hold and room keep the registration until release.
    const retained = last.final === false && original.restart?.exhaustion !== "end" && !released;
    const ended =
      !!pid &&
      !retained &&
      Predicate.isTagged(last.fate, "gone") &&
      facts.some(
        (fact) =>
          fact.pid === pid &&
          (Schema.is(ProcessLedger.Ended)(fact) ||
            (Schema.is(ProcessLedger.Exited)(fact) && !fact.down)),
      );
    const live =
      holder?.id === id &&
      !life.closing &&
      life.started?.id === id &&
      Predicate.isTagged(life.fate, "live");
    if (!ended && !live && (holder?.id !== id || !last.started))
      return yield* Result.fail(unavailable());
    return { original, ended, live };
  });

export const ownerOf = (
  tx: View,
  origin: Checked,
  job: typeof Job.Type,
  value: typeof brief.Type,
  work?: string,
  at = Infinity,
) =>
  Result.gen(function* () {
    if (
      job.project !== origin.project ||
      job.ticket !== value.ticket ||
      job.revision !== value.revision
    )
      return yield* refuse();
    const seen = new Set<typeof Process.Id.Type>();
    let name = job.step;
    let id = origin.recipient;
    let owner: typeof Process.Name.Type | undefined;
    for (;;) {
      if (seen.has(id)) return yield* refuse();
      seen.add(id);
      const { original, live } = yield* processAt(tx, name, id, at);
      const parent = original.parent;
      if (
        !live ||
        original.room !== origin.room ||
        original.place !== origin.computer ||
        !parent?.id
      )
        return yield* refuse();
      if (owner) {
        if (
          original.program !== "/bin/flow" ||
          original.role !== "flow" ||
          parent.process !== "root"
        )
          return yield* refuse();
        return { name: owner, room: { name, id, computer: origin.computer, room: origin.room } };
      }
      if (id === origin.recipient) {
        if (
          original.program !==
            (work ? "/packs/fabrika/work/reserve" : "/packs/fabrika/tickets/assign_ticket") ||
          original.version !== origin.writer ||
          parent.id !== origin.request.issuer ||
          !Equal.equals(original.args, work ? { work } : undefined)
        )
          return yield* refuse();
      } else {
        if (original.role !== "flow" || original.program === "/bin/flow") return yield* refuse();
        if (id === job.id) owner = name;
      }
      if (!Schema.is(Process.Name)(parent.process)) return yield* refuse();
      name = parent.process;
      id = parent.id;
    }
  });

/** Run only for a fresh write, after checking for the original receipt. */
export const writable = (tx: Transaction, origin: Checked, name: typeof Process.Name.Type) => {
  const after = waitingOnPause(tx, { id: origin.recipient, name }, origin);
  if (after === false) return refuse();
  return after === undefined ? Result.void : Result.fail(unavailable());
};

const free = (tx: View, slot: Slot, at: number) =>
  Result.map(processAt(tx, slot.name, slot.holder, at), (state) => state.ended);
const releaseId = (revision: number) => EntryId.make("release:" + revision);

function fold(tx: View, project: ProjectId) {
  const slots = new Map<string, Slot>();
  const versions = new Map<string, number>();
  const receipts = new Map<EntryId, typeof Saved.cases.take.Type>();
  /** Each saved take that held, oldest first, with where it was saved and the slot it got. A released one stays. */
  const held: {
    readonly take: typeof Saved.cases.take.Type;
    readonly at: number;
    readonly slot: Slot;
  }[] = [];
  const decide = (take: Take, at = Infinity) =>
    Result.gen(function* () {
      const { origin, job, brief, work } = take;
      const { name } = yield* ownerOf(tx, origin, job, brief, work, at);
      const key = { project, ticket: brief.ticket, work };
      const index = keyOf(key);
      const prior = slots.get(index);
      const available = !prior || (yield* free(tx, prior, at));
      const slot = available
        ? { ...key, name, holder: job.id, version: (versions.get(index) ?? 0) + 1 }
        : prior;
      const decision = slot.holder === job.id && slot.name === name ? "held" : "busy";
      const saved = Saved.cases.take.make({ ...take, version: slot.version, decision });
      slots.set(index, slot);
      versions.set(index, slot.version);
      return saved;
    });
  const releasable = (slot: Slot, at = Infinity) => {
    const current = slots.get(keyOf(slot));
    if (
      !current ||
      current.holder !== slot.holder ||
      current.version !== slot.version ||
      current.name !== slot.name ||
      current.project !== slot.project
    )
      return Result.succeed(false);
    return free(tx, current, at);
  };
  return Result.gen(function* () {
    const rows = yield* entriesOf(tx, stream(project));
    let tickets: Result.Result.Success<ReturnType<typeof history>> | undefined;
    for (const row of rows) {
      const saved = yield* Result.mapError(decode(row.body), unavailable);
      if (row.type !== saved._tag) return yield* Result.fail(unavailable());
      if (Saved.guards.release(saved)) {
        if (row.id !== releaseId(row.revision) || !(yield* releasable(saved.slot, row.position)))
          return yield* Result.fail(unavailable());
        slots.delete(keyOf(saved.slot));
        continue;
      }
      const { origin, brief, job, work } = saved;
      if (origin.project !== project || row.id !== idOf(origin.request) || receipts.has(row.id))
        return yield* Result.fail(unavailable());
      tickets ??= yield* history(tx, origin);
      if (!Equal.equals(brief, tickets.revisions.get(brief.ticket)?.get(brief.revision)))
        return yield* Result.fail(unavailable());
      const expected = yield* Result.mapError(
        decide({ origin, brief, job, work }, row.position),
        unavailable,
      );
      if (!Equal.equals(saved, expected)) return yield* Result.fail(unavailable());
      receipts.set(row.id, saved);
      const slot = slots.get(keyOf({ project, ticket: brief.ticket, work }));
      if (saved.decision === "held" && slot) held.push({ take: saved, at: row.position, slot });
    }
    return { decide, held, receipts, releasable, slots };
  });
}

/** What a project's saved reservations say. They are checked and folded once here, so ask all your questions of one of these. */
export const holdings = (view: View, project: ProjectId) =>
  Result.map(fold(view, project), ({ held, slots }) => ({
    /** Each reservation of this work that a job holds now, when this process is that job or a step inside it. */
    around: (id: typeof Process.Id.Type, work: string) =>
      Result.gen(function* () {
        const all: Slot[] = [];
        for (const slot of slots.values())
          if (
            slot.work === work &&
            (yield* isWithin(view, slot.holder, id)) &&
            !(yield* free(view, slot, Infinity))
          )
            all.push(slot);
        return all;
      }),
    /**
     * Every job that ever held this ticket's work, each with how it stands, and the one that holds it now. A job can have ended, so that
     * another holds its ticket, before it is `gone`: until then its steps can still send.
     */
    jobsOf: (ticket: number, work: string) =>
      Result.gen(function* () {
        const now = slots.get(keyOf({ project, ticket, work }));
        const holder = now && !(yield* free(view, now, Infinity)) ? now.holder : undefined;
        const jobs = new Map<typeof Process.Id.Type, ReturnType<typeof standingOf>>();
        for (const { slot } of held) {
          const { name, holder: id } = slot;
          if (slot.ticket !== ticket || slot.work !== work || jobs.has(id)) continue;
          const entries = yield* entriesOf(view, ProcessLedger.streamOf(name));
          const saved = ProcessLedger.registration(
            { read: () => ({ entries, next: Option.none() }) },
            name,
            id,
          );
          jobs.set(id, standingOf(yield* Result.mapError(saved, unavailable), id));
        }
        return { holder, jobs };
      }),
    /** The ticket work one job held, as each of its accepted takes saved it, oldest first. */
    heldBy: (job: string, work: string) =>
      held.flatMap(({ take, at }) =>
        take.job.id === job && take.work === work ? [{ brief: take.brief, position: at }] : [],
      ),
  }));

const Child = Schema.Struct({ id: Process.Id, parent: Schema.Struct({ id: Process.Id }) });
const readChild = Schema.decodeUnknownResult(Child);

/** The job itself and every step inside it, at any depth. A script names its steps in order, with no gap. */
export const within = (view: View, job: typeof Process.Id.Type) =>
  Result.gen(function* () {
    const all = new Set([job]);
    for (const owner of all) {
      for (let slot = 0; ; slot++) {
        const entries = yield* entriesOf(
          view,
          ProcessLedger.streamOf(Script.childName(owner, slot)),
        );
        if (!entries.length) break;
        for (const { type, body } of entries) {
          if (type !== "starting") continue;
          const step = yield* Result.mapError(readChild(body), unavailable);
          if (step.parent.id === owner) all.add(step.id);
        }
      }
    }
    return all as ReadonlySet<string>;
  });
/** Whether a process is the job itself or a step inside it. */
export const isWithin = (view: View, job: typeof Process.Id.Type, id: typeof Process.Id.Type) =>
  Result.map(within(view, job), (all) => all.has(id));

type Append = (
  tx: Transaction,
  entry: LedgerAdmission.Incoming,
) => Result.Result<void, TicketFailure>;
export function reservations(append: Append) {
  const current = (tx: Transaction, key: Key) =>
    Result.gen(function* () {
      const state = yield* fold(tx, key.project);
      const slot = state.slots.get(keyOf(key));
      return slot && !(yield* free(tx, slot, Infinity)) ? Option.some(slot) : Option.none<Slot>();
    });
  const release = (tx: Transaction, slot: Slot) =>
    Result.gen(function* () {
      const state = yield* fold(tx, slot.project);
      if (!(yield* state.releasable(slot))) return false;
      yield* append(tx, {
        stream: stream(slot.project),
        id: releaseId(tx.head(stream(slot.project)).revision + 1),
        type: "release",
        metadata: {},
        body: Saved.cases.release.make({ slot }),
      });
      return true;
    });
  const take = (
    tx: Transaction,
    request: Take,
    allow: (action: "read" | "write", room?: string) => Result.Result<void, TicketFailure>,
  ) =>
    Result.gen(function* () {
      const { origin, brief, job, work } = request;
      const state = yield* fold(tx, origin.project);
      const tickets = yield* history(tx, origin);
      const room = tickets.tickets.get(brief.ticket)?.room;
      yield* allow("read", room);
      if (!Equal.equals(tickets.revisions.get(brief.ticket)?.get(brief.revision), brief))
        return yield* refuse();
      const id = idOf(origin.request);
      let saved = state.receipts.get(id);
      if (saved) {
        if (!Equal.equals(saved, { ...saved, origin, brief, job, work })) return yield* refuse();
      } else {
        yield* allow("write", room);
        saved = yield* state.decide(request);
        yield* writable(tx, origin, job.step);
        yield* append(tx, {
          stream: stream(origin.project),
          id,
          type: "take",
          body: saved,
          metadata: {},
        });
      }
      return saved.decision === "held"
        ? ({ _tag: "held", brief } as const)
        : ({ _tag: "busy", why: "Work already reserved" } as const);
    });
  return { current, release, take };
}
