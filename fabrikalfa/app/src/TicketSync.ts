import { pending, PendingUpdates } from "@kalfa/fabrika/tickets/pending_updates";
import { type Link, log, Receipt, SyncLog, Update, Why } from "@kalfa/fabrika/tickets/sync_log";
import { ProjectId } from "@kalfa/identity";
import {
  child,
  EntryId,
  EntryName,
  Ledger,
  type LedgerAdmission,
  type Transaction,
} from "@kalfa/ledger";
import { waitingOnPause } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Duration, Effect, Equal, Redacted, Result, Schedule, Schema } from "effect";

import {
  entriesOf,
  history,
  idOf,
  strict,
  stream as tickets,
  TicketFailure,
  unavailable,
  type Brief,
  type View,
} from "./TicketHistory.ts";

export type Update = typeof Update.Type;
type Receipt = typeof Receipt.Type;
type Why = typeof Why.Type;
const Step = Schema.Struct({
  process: Process.Id,
  delivery: Program.DeliveryId,
  writer: ProgramVersion,
  at: Schema.Int,
});
type Step = typeof Step.Type;
const Outcome = Schema.TaggedUnion({
  applied: { receipt: Receipt },
  missed: { why: Why },
});
export type Outcome = typeof Outcome.Type;
const about = { update: Schema.NonEmptyString, step: Step };
const Fact = Schema.TaggedUnion({
  /** Saved before the update leaves. Its first offer fixes the provider. */
  offered: { update: Update, step: Step },
  /** What the provider's own host saw. A confirmation needs one. */
  answered: { ...about, outcome: Outcome },
  confirmed: { ...about, receipt: Receipt },
  failed: { ...about, why: Why },
});
type Fact = typeof Fact.Type;
const decode = Schema.decodeUnknownResult(Fact, strict);

/** Where one saved change stands, worked out from the facts and never saved. All but `confirmed` are outstanding. */
export type Standing =
  | { readonly _tag: "waiting" }
  | { readonly _tag: "offered"; readonly update: Update; readonly offers: number }
  | {
      readonly _tag: "failed";
      readonly update: Update;
      readonly why: Why;
      readonly offers: number;
    }
  | { readonly _tag: "different"; readonly update: Update }
  | { readonly _tag: "confirmed"; readonly update: Update; readonly receipt: Receipt };

/** One saved ticket change that a provider owes. */
interface Change {
  readonly id: EntryId;
  readonly ticket: number;
  readonly revision: number;
  /** The criterion it changed, with its opening at that revision. */
  readonly line?: { readonly criterion: number; readonly opening: number };
}
interface Sent {
  readonly update: Update;
  readonly offers: Step[];
  /** What the provider's own host saved. */
  readonly answers: { readonly step: Step; readonly outcome: Outcome }[];
  readonly failures: { readonly step: Step; readonly why: Why }[];
  /** The provider holds something else, and `sync_log` saved that too. Only the provider's own `applied` takes both back. */
  differs: boolean;
  toldDifferent: boolean;
  confirmed?: { readonly step: Step; readonly receipt: Receipt };
}
interface Queue {
  readonly changes: readonly Change[];
  /** How many of them are confirmed. They are confirmed in order. */
  done: number;
  link?: typeof Link.Type;
}

const stream = (project: ProjectId) => "tracker-sync/" + project;
const isStep = (a: Step, b: Pick<Step, "process" | "delivery">) =>
  a.process === b.process && a.delivery === b.delivery;
const providerOf = (update: Update) =>
  Update.guards.create(update) ? update.provider : update.link.provider;

/** An update has one confirmation, and one of each other fact for each step. */
const factId = (fact: Fact, { ticket, revision }: Pick<Change, "ticket" | "revision">) =>
  Fact.guards.confirmed(fact)
    ? child(EntryName.make(fact._tag), EntryId.make(fact.update))
    : child(
        EntryName.make([fact._tag, ticket, revision].join("-")),
        idOf({ issuer: fact.step.process, local: EntryId.make(fact.step.delivery) }),
      );

/** The changes each ticket's provider owes, oldest first. */
function owed(tx: View, scope: Scope) {
  return Result.gen(function* () {
    const { receipts, revisions } = yield* history(tx, scope);
    const queues = new Map<number, Change[]>();
    for (const { pending: owes, mutation } of receipts.values()) {
      if (!owes) continue;
      const { request: id, ticket, revision } = owes;
      const criteria = revisions.get(ticket)?.get(revision)?.criteria ?? [];
      const line =
        mutation._tag === "add"
          ? criteria.at(-1)
          : "criterion" in mutation
            ? criteria.find((each) => each.id === mutation.criterion)
            : undefined;
      const change = {
        id,
        ticket,
        revision,
        ...(line ? { line: { criterion: line.id, opening: line.opening } } : {}),
      };
      queues.set(ticket, [...(queues.get(ticket) ?? []), change]);
    }
    return { queues, revisions };
  });
}

/** The update that names a change. Only a ticket's first change makes its outside ticket, and every later one needs that link. */
function updateOf({ line, ...at }: Change, { link }: Queue, provider: string): Update | undefined {
  if (at.revision === 1) return { _tag: "create", ...at, provider };
  if (!link) return;
  return line ? { _tag: "criterion", ...at, link, ...line } : { _tag: "edit", ...at, link };
}

const Scope = Schema.Struct({ project: ProjectId, computer: Process.Place });
type Scope = typeof Scope.Type;

/** Replay every fact against the ticket history. A row no writer here could have made leaves nothing to trust. */
function fold(tx: View, scope: Scope) {
  return Result.gen(function* () {
    const queues = new Map<number, Queue>();
    const saved = yield* owed(tx, scope);
    for (const [ticket, changes] of saved.queues) queues.set(ticket, { changes, done: 0 });
    const sent = new Map<string, Sent>();
    for (const row of yield* entriesOf(tx, stream(scope.project))) {
      const fact = yield* Result.mapError(decode(row.body), unavailable);
      if (Fact.guards.offered(fact)) {
        const { update, step } = fact;
        const known = sent.get(update.id);
        const queue = queues.get(update.ticket);
        const change = queue?.changes[queue.done];
        // The first offer fixes the provider, and only the oldest change still owed may be offered.
        const provider = providerOf(known?.update ?? update);
        if (!queue || !change || !Equal.equals(update, updateOf(change, queue, provider)))
          return yield* Result.fail(unavailable());
        if (known) known.offers.push(step);
        else
          sent.set(update.id, {
            update,
            offers: [step],
            answers: [],
            failures: [],
            differs: false,
            toldDifferent: false,
          });
      } else {
        const found = sent.get(fact.update);
        if (!found) return yield* Result.fail(unavailable());
        const { update, answers, failures } = found;
        if (Fact.guards.failed(fact)) {
          failures.push(fact);
          if (Why.guards.different(fact.why)) found.toldDifferent = true;
        } else if (Fact.guards.answered(fact)) {
          if (fact.step.process !== providerOf(update)) return yield* Result.fail(unavailable());
          answers.push(fact);
          if (Outcome.guards.applied(fact.outcome)) {
            found.differs = false;
            found.toldDifferent = false;
          } else if (Why.guards.different(fact.outcome.why)) found.differs = true;
        } else {
          const queue = queues.get(update.ticket)!;
          if (found.confirmed || !proves(found, fact.receipt))
            return yield* Result.fail(unavailable());
          found.confirmed = fact;
          queue.done += 1;
          queue.link = fact.receipt.link;
        }
      }
      if (row.type !== fact._tag || row.id !== factId(fact, sent.get(idIn(fact))!.update))
        return yield* Result.fail(unavailable());
    }
    return { queues, sent, revisions: saved.revisions };
  });
}
type State = Result.Result.Success<ReturnType<typeof fold>>;
const idIn = ({ update }: Fact) => (typeof update === "string" ? update : update.id);

/** Whether a receipt is the provider's own, and is for this update, this revision and this outside ticket. */
const proves = ({ update, answers }: Sent, receipt: Receipt) =>
  receipt.update === update.id &&
  receipt.revision === update.revision &&
  (Update.guards.create(update)
    ? receipt.link.provider === update.provider
    : Equal.equals(receipt.link, update.link)) &&
  answers.some(
    ({ outcome }) => Outcome.guards.applied(outcome) && Equal.equals(outcome.receipt, receipt),
  );

/**
 * Whether an update waits for a person. It is held only once `sync_log` saved that failure too, which its step then tells the room. If
 * somebody kills that step between the two, the ticket is held and the room has no line. So look for held tickets here, never in the room.
 */
const isHeldBack = ({ differs, toldDifferent }: Sent) => differs && toldDifferent;

function standingOf(sent: Sent | undefined): Standing {
  if (!sent) return { _tag: "waiting" };
  const { update, confirmed, failures } = sent;
  if (confirmed) return { _tag: "confirmed", update, receipt: confirmed.receipt };
  if (isHeldBack(sent)) return { _tag: "different", update };
  const offers = sent.offers.length;
  const why = failures.at(-1)?.why;
  return why ? { _tag: "failed", update, why, offers } : { _tag: "offered", update, offers };
}

const Origin = Schema.Struct({
  ...Scope.fields,
  process: Process.Id,
  name: Process.Name,
  delivery: Program.DeliveryId,
  writer: ProgramVersion,
});
export type Origin = typeof Origin.Type;
/** Whether the project lets this program write at its provider, as the saved rows say now. */
export type MayPublish = (view: View, program: string) => boolean;
/** A step of a sync program, with the provider process its script holds now. */
const Syncing = Schema.Struct({ ...Origin.fields, provider: Process.Id });
type Syncing = typeof Syncing.Type;
/** How a waiting step looks for work, and how long it leaves an update nobody confirmed. */
interface Pace {
  readonly look: Duration.Duration;
  readonly retry: Duration.Duration;
  readonly retryAtMost: Duration.Duration;
  readonly offerAtMost: number;
}

/** What this process may send now: of each ticket only the oldest change still owed, and one it already sent only after a wait that doubles. */
function due(
  { queues, sent }: State,
  { process, provider }: Syncing,
  pace: Pace,
  now: number,
  told: (typeof pending.input.Type)["told"],
) {
  const updates: Update[] = [];
  const held: { ticket: number; revision: number }[] = [];
  for (const queue of queues.values()) {
    const change = queue.changes[queue.done];
    if (!change) continue;
    const known = sent.get(change.id);
    if (known && isHeldBack(known)) continue;
    const update = known?.update ?? updateOf(change, queue, provider);
    if (!update) continue;
    if (providerOf(update) !== provider) {
      const { ticket, revision } = update;
      if (!told.some((one) => Equal.equals(one, { ticket, revision })))
        held.push({ ticket, revision });
      continue;
    }
    const mine = known?.offers.filter((step) => step.process === process) ?? [];
    const last = mine.at(-1);
    const wait = Math.min(
      Duration.toMillis(pace.retry) * 2 ** (mine.length - 1),
      Duration.toMillis(pace.retryAtMost),
    );
    if (!last || last.at + wait <= now) updates.push(update);
  }
  return { updates: updates.slice(0, pace.offerAtMost), held: held.slice(0, pace.offerAtMost) };
}

const invalid = (cause: unknown) =>
  new TicketFailure({ reason: "invalid", cause: Redacted.make(cause) });
const denied = () => new TicketFailure({ reason: "denied", cause: Redacted.make("Other step") });
const reject = (why: string) => ({ _tag: "rejected", why }) as const;

type Append = (
  tx: Transaction,
  entry: LedgerAdmission.Incoming,
) => Result.Result<void, TicketFailure>;
export function ticketSync(append: Append) {
  const save = (tx: Transaction, project: ProjectId, fact: Fact, update: Update) =>
    append(tx, {
      stream: stream(project),
      id: factId(fact, update),
      type: fact._tag,
      body: fact,
      metadata: {},
    });
  const session = Effect.map(
    Ledger,
    (ledger) =>
      <A>(step: (tx: Transaction) => Result.Result<A, TicketFailure>) =>
        ledger.transaction(step).pipe(
          Effect.mapError(unavailable),
          Effect.flatMap(Effect.fromResult),
          Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
        ),
  );
  const checked = <S extends Schema.Codec<unknown, unknown>>(schema: S, value: S["Type"]) =>
    Schema.decodeUnknownEffect(schema, strict)(value).pipe(Effect.mapError(invalid));

  /** Bound by the host for one step of `pending_updates`. */
  const bindPending = Effect.fn("TicketSync.bindPending")(function* (origin: Syncing, pace: Pace) {
    const bound = yield* checked(Syncing, origin);
    const run = yield* session;
    const { project, process, name, delivery, writer } = bound;
    let folded: { readonly at: readonly number[]; readonly state: State } | undefined;
    const look = (now: number, told: Parameters<typeof due>[4]) => (tx: Transaction) =>
      Result.gen(function* () {
        const at = [tickets(project), stream(project)].map((each) => tx.head(each).revision);
        if (!folded || !Equal.equals(folded.at, at)) folded = { at, state: yield* fold(tx, bound) };
        const { state } = folded;
        const saved = [...state.sent.values()].filter(({ offers }) =>
          offers.some((step) => isStep(step, bound)),
        );
        if (saved.length) return { updates: saved.map(({ update }) => update), held: [] };
        const found = due(state, bound, pace, now, told);
        if (!found.updates.length && !found.held.length) return;
        // This step may have waited since long before the pause, so nothing else has checked it.
        if (waitingOnPause(tx, { id: process, name }, bound) !== undefined) return;
        const step = { process, delivery, writer, at: now };
        for (const update of found.updates)
          yield* save(tx, project, { _tag: "offered", update, step }, update);
        return found;
      });
    return PendingUpdates.of({
      contract: pending,
      call: ({ id, told }) => {
        if (id !== delivery) return Effect.succeed({ _tag: "failed", reason: "denied" } as const);
        return Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => run(look(now, told))),
          Effect.repeat({
            until: (found) => found !== undefined,
            schedule: Schedule.spaced(pace.look),
          }),
          // The wait may last for days. A project that opens must not wait with it.
          (waiting) => Effect.andThen(ProcessLedger.parked, waiting),
          Effect.map((found) => ({ _tag: "due", ...found! }) as const),
          Effect.catchTag("TicketFailure", ({ reason }) =>
            Effect.succeed({ _tag: "failed", reason } as const),
          ),
        );
      },
    });
  });

  /** Bound by the host for one step of `sync_log`. */
  const bindLog = Effect.fn("TicketSync.bindLog")(function* (origin: Syncing) {
    const bound = yield* checked(Syncing, origin);
    const run = yield* session;
    const { project, process, delivery, writer, provider } = bound;
    return SyncLog.of({
      contract: log,
      call: ({ id, answer }) => {
        if (id !== delivery) return Effect.succeed(reject("Other step"));
        const settle = (now: number) => (tx: Transaction) =>
          Result.gen(function* () {
            const { sent } = yield* fold(tx, bound);
            const { update } = answer;
            const known = sent.get(update.id);
            if (!known || !Equal.equals(known.update, update)) return reject("Not offered");
            const { ticket, revision } = update;
            const step = { process, delivery, writer, at: now };
            const { confirmed, failures } = known;
            if (answer._tag === "confirm") {
              const { receipt } = answer;
              const settled = { _tag: "confirmed", ticket, revision } as const;
              // A step that runs again says what it saved, whoever the provider is by now.
              if (confirmed && isStep(confirmed.step, step)) return settled;
              const again = { _tag: "again" } as const;
              if (confirmed && Equal.equals(confirmed.receipt, receipt)) return again;
              if (providerOf(update) !== provider || !proves(known, receipt))
                return reject("Receipt does not fit");
              if (confirmed) return again;
              const fact = { _tag: "confirmed", update: update.id, step, receipt } as const;
              yield* save(tx, project, fact, update);
              return settled;
            }
            const { why } = answer;
            const own = failures.findIndex((each) => isStep(each.step, step));
            if (own < 0) {
              if (confirmed) return { _tag: "again" } as const;
              yield* save(tx, project, { _tag: "failed", update: update.id, step, why }, update);
            }
            const before = failures[own < 0 ? failures.length - 1 : own - 1];
            return Equal.equals(before?.why, why)
              ? ({ _tag: "again" } as const)
              : ({ _tag: "outstanding", ticket, revision, why } as const);
          });
        return Clock.currentTimeMillis.pipe(
          Effect.flatMap((now) => run(settle(now))),
          // The program asks again until a person mends the rows. A project that opens must not wait for that.
          Effect.catchTag("TicketFailure", () =>
            Effect.as(ProcessLedger.parked, { _tag: "unavailable" } as const),
          ),
        );
      },
    });
  });

  /** What a step of a provider may work with: only an update that was offered to its process, exactly as it was offered. */
  const offeredTo = (tx: Transaction, bound: Origin, update: Update) =>
    Result.gen(function* () {
      const { sent, revisions } = yield* fold(tx, bound);
      const known = sent.get(update.id);
      if (!known || !Equal.equals(known.update, update) || providerOf(update) !== bound.process)
        return yield* Result.fail(denied());
      return {
        /** What this same step already saved. */
        saved: known.answers.find(({ step }) => isStep(step, bound))?.outcome,
        content: revisions.get(update.ticket)!.get(update.revision)!,
      };
    });
  type Run = Effect.Success<typeof session>;
  const record = Effect.fnUntraced(function* (
    run: Run,
    bound: Origin,
    update: Update,
    given: Outcome,
  ) {
    const { project, process, delivery, writer } = bound;
    const at = yield* Clock.currentTimeMillis;
    const outcome = yield* checked(Outcome, given);
    const step = { process, delivery, writer, at };
    return yield* run((tx) =>
      Result.gen(function* () {
        const { saved } = yield* offeredTo(tx, bound, update);
        // A step that runs again keeps its first answer.
        if (!saved)
          return yield* save(
            tx,
            project,
            { _tag: "answered", update: update.id, step, outcome },
            update,
          );
        if (!Equal.equals(saved, outcome)) return yield* Result.fail(denied());
      }),
    );
  });
  /** The host of a provider saves what its provider did, before the event leaves. */
  const recordAnswer = Effect.fn("TicketSync.recordAnswer")(function* (
    origin: Origin,
    update: Update,
    outcome: Outcome,
  ) {
    return yield* record(yield* session, yield* checked(Origin, origin), update, outcome);
  });

  /**
   * Bound by the host for one step of a provider. `write` puts the exact content of the saved revision at the provider. It may be asked
   * again for the same update, and once an update is applied it must give the same receipt each time. An answer before that may change, as
   * `unknown` does when it turns out to be `applied`. The right is asked before each call of it, since any of them may be the one that writes.
   */
  const bindProvider = Effect.fn("TicketSync.bindProvider")(function* (
    origin: Origin,
    mayPublish: MayPublish,
  ) {
    const bound = yield* checked(Origin, origin);
    const { name, process } = bound;
    const run = yield* session;
    const ask = (update: Update) => (tx: Transaction) =>
      Result.gen(function* () {
        const { saved, content } = yield* offeredTo(tx, bound, update);
        // A step that runs again says what it saved, whatever it may do by now.
        if (saved) return { saved, content };
        const { holder, life } = yield* Result.mapError(
          ProcessLedger.registration(tx, name),
          unavailable,
        );
        if (
          holder?.id !== process ||
          life.closing ||
          life.stopping ||
          !mayPublish(tx, holder.program)
        )
          return yield* Result.fail(denied());
        return { saved, content };
      });
    return Effect.fnUntraced(function* (
      update: Update,
      write: (content: Brief, at: number) => Effect.Effect<Outcome, TicketFailure>,
    ) {
      const { saved, content } = yield* run(ask(update));
      if (saved) return saved;
      const outcome = yield* write(content, yield* Clock.currentTimeMillis);
      yield* record(run, bound, update, outcome);
      return outcome;
    });
  });

  /** Where every saved ticket change stands, oldest first in each ticket. */
  const standings = (tx: View, scope: Scope) =>
    Result.map(fold(tx, scope), ({ queues, sent }) =>
      [...queues.values()].flatMap(({ changes }) =>
        changes.map(({ line: _line, ...at }) => ({ ...at, standing: standingOf(sent.get(at.id)) })),
      ),
    );
  return { bindPending, bindLog, bindProvider, recordAnswer, standings };
}
