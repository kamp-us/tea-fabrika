/** The project's yes to a paid turn, and what each turn came to. One Ledger step reads every fact and saves the answer. */
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { type KeyId, type ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, type Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Clock, Effect, Equal, Redacted, Result, Schema } from "effect";

import { barred, standing } from "./BranchWrites.ts";
import { pauses, registration, roomName, waiting } from "./Pause.ts";
import { roomStarter } from "./RoomFlow.ts";
import { stamp } from "./Send.ts";
import { rows, strict, stream as tree } from "./TreeLedger.ts";
import {
  Ask,
  Asked,
  type Book,
  book,
  Budget,
  budgetOf,
  budgets,
  type Evidence,
  facts,
  gateOf,
  micros,
  open,
  outside,
  Report,
  reportId,
  Request,
  type Reservation,
  setId,
  spend,
  type Turn,
  turns,
  type Why,
} from "./TurnRows.ts";
import { projectOf } from "./Writers.ts";

export class TurnRefused extends Schema.TaggedError<TurnRefused>()("TurnRefused", {
  reason: Schema.Literals(["invalid", "denied", "changed", "ended", "unavailable"]),
  cause: Schema.optional(Hidden.Cause),
}) {}
const refused = (reason: TurnRefused["reason"], cause?: unknown) =>
  new TurnRefused({ reason, ...(cause === undefined ? {} : { cause: Redacted.make(cause) }) });
const unavailable = (cause: unknown) =>
  Schema.is(TurnRefused)(cause) ? cause : refused("unavailable", cause);

/** What only the app can read, on the same draft as the decision. */
export interface TurnHosts {
  readonly current: (
    tx: Transaction,
    asked: Asked,
  ) => Result.Result<
    {
      /** Who holds the work now. Null when it is free. */
      readonly reservation: typeof Reservation.Type | null;
      /** The brief or commit now, and whether it still is what the turn was asked for. */
      readonly about: string;
      readonly same: boolean;
    },
    unknown
  >;
  /** The dollars a new budget in this room starts with, or nothing, or zero, when no paid turn may start. */
  readonly budget: (
    tx: Transaction,
    project: ProjectId,
    room: string,
  ) => Result.Result<number | undefined, unknown>;
}
export interface Scope {
  readonly project: ProjectId;
  readonly computer: typeof Process.Place.Type;
  readonly root: typeof Process.Id.Type;
  /** The command key the project was opened with, when it was opened with one. It asks for the agents summoned here. */
  readonly own?: KeyId;
}
/** The process and the people behind one saved request, as the host finds them. */
export interface Binding extends Omit<Scope, "root" | "own"> {
  readonly room: string;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly name: typeof Process.Name.Type;
  readonly id: typeof Process.Id.Type;
  readonly program: string;
  readonly version: string;
  readonly request: EntryId;
}
/** Every row a wait was decided on. */
interface After {
  readonly pauses: Revision;
  readonly turns: Revision;
  readonly budgets: Revision;
}
type Held =
  | "restarting"
  | "paused"
  | "person"
  | "running"
  | "unknown"
  | "currency"
  | "unset"
  | "spent"
  | "missing";
export type Decision =
  | { readonly _tag: "yes" }
  | { readonly _tag: "no"; readonly why: typeof Why.Type }
  | {
      readonly _tag: "wait";
      readonly after: After;
      readonly why: Held;
      /** Why it waits and what a person can do now. */
      readonly line: string;
    };

type Status =
  | Exclude<Decision, { readonly _tag: "yes" }>
  /** Nothing holds it. It starts once its computer asks. */
  | { readonly _tag: "ready" }
  | { readonly _tag: "started"; readonly again: Decision };

const dollars = (amount: number) =>
  "$" + (Number.isInteger(amount) ? String(amount) : amount.toFixed(Math.max(2, digits(amount))));
const digits = (amount: number) => (String(amount).split(".")[1] ?? "").length;
function lineOf(
  why: Held,
  asked: Asked,
  { known, missing }: Pick<Evidence["spend"], "known" | "missing">,
  amount: number | undefined,
  /** How many of the missing nobody looked at yet. */
  since: number,
  /** The unknown turn is one of another job, so stopping this one frees nothing. */
  foreign: boolean,
) {
  const { person } = asked;
  const raiser = asked.budget.person;
  // The turn of two currencies may itself be one of the missing, so only a spent budget says "more".
  const silent = (more: string) =>
    missing
      ? ` ${missing}${more} turn${missing === 1 ? "" : "s"} reported no cost in dollars.`
      : "";
  const looks = raiser ? raiser + " looks and confirms the budget, or " : "";
  const others = [...new Set(asked.senders.map((s) => s.actsFor))].filter((id) => id !== person);
  switch (why) {
    case "restarting":
      return "This step is restarting. Its turn waits and costs nothing.";
    case "paused":
      return "This job is paused. Its turn waits until someone resumes it.";
    case "person":
      return `This came from ${others.join(" and ")}, and the agent works for ${person} here. The turn waits and costs nothing. ${person} can ask for it themselves, or stop the job.`;
    case "running":
      return "An earlier turn is not finished. This one waits for its end and its cost.";
    case "unknown":
      if (foreign)
        return "It is not known how an earlier job's turn on this work went. It may still run and cost money, so this one waits. Look at that turn on its computer.";
      return "It is not known how an earlier turn went. It may still run and cost money, so this one waits. Look at that turn on its computer, or stop the job.";
    case "currency":
      return `A turn reported its cost in two currencies.${silent("")} No further turn starts until ${looks}someone stops the job.`;
    case "unset":
      return "The budget is $0, so no paid turn starts. Raise turns.budget in .kalfa/kalfa.toml.";
    case "spent":
      return `${dollars(known)} of ${dollars(amount ?? 0)} is spent.${silent(" more")} No further turn starts until ${raiser ? raiser + " raises the budget, or " : ""}someone stops the job.`;
    case "missing":
      return `${missing} turns reported no cost in dollars${since < missing ? `, ${since} of them since ${raiser} last looked` : ""}, and ${dollars(known)} of ${dollars(amount ?? 0)} is known to be spent. No further turn starts until ${looks}someone stops the job.`;
  }
}

/** The outermost job a step works for, and the person who started it: none for a job of the start file. */
function ownerOf(tx: Transaction, { root, computer }: Scope, step: Pick<Binding, "name" | "id">) {
  const seen = new Set<string>();
  let current = { name: step.name, id: step.id };
  for (;;) {
    if (seen.has(current.id)) throw new Error("cyclic process owner");
    seen.add(current.id);
    const { holder, claimed, starts, effective } = registration(tx, current);
    const parent = holder?.parent;
    if (!holder || holder.id !== current.id || holder.place !== computer || !parent?.id)
      throw new Error("missing process owner");
    const above = { name: Process.Name.make(parent.process), id: parent.id };
    if (above.id === root) {
      const row = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(current.name))).find(
        ({ position }) => position === claimed,
      );
      // A service may run a newer version since. Its row keeps the first one.
      const first = starts.find(({ position }) => position === claimed)?.start;
      if (
        !row ||
        !first ||
        !Equal.equals(row.body, first) ||
        !Equal.equals(effective(first), holder)
      )
        throw new Error("missing start");
      if (projectOf(row.metadata)._tag === "Some") return { job: current.id, person: null };
      const chain = stamp(row.metadata.identity);
      if (chain._tag === "None") throw new Error("missing starter");
      return { job: current.id, person: chain.value.senders[0].actsFor };
    }
    const flow = registration(tx, above).holder;
    if (flow?.room && flow.role === "flow" && above.name === roomName(flow.room)) {
      const room = { ...above, room: flow.room, computer };
      const starter = Result.getOrThrow(roomStarter(tx, room, current));
      return { job: current.id, person: starter.actsFor };
    }
    current = above;
  }
}

/** Every fact is read before any is judged, so a no keeps the same evidence as a yes. */
function look(tx: Transaction, scope: Scope, hosts: TurnHosts, all: Book["all"], turn: Turn) {
  const { asked } = turn;
  const { step, budget } = asked;
  return Result.gen(function* () {
    const facts = yield* hosts.current(tx, asked);
    const saved = yield* budgetOf(tx, budget.key);
    const first = saved ? undefined : yield* hosts.budget(tx, asked.project, asked.room);
    const amount = saved?.amount ?? (first || undefined);
    const looked = saved?.row.position ?? 0;
    const { mixed, unpriced, ...spent } = spend(all.values(), budget.key, looked);
    const running = [...all.values()].filter(
      (other) =>
        other !== turn &&
        open(other) &&
        (other.asked.budget.key === budget.key || other.asked.work === asked.work),
    );
    const head = (name: string) => tx.head(name).revision;
    const evidence: Evidence = {
      registration: head(ProcessLedger.streamOf(step.name)),
      reservation: facts.reservation,
      about: facts.about,
      members: head(Identity.STREAM),
      tree: head(tree),
      grants: head(Permissions.STREAM),
      pauses: head(pauses),
      turns: head(turns),
      open: running.map((other) => other.asked.reference),
      budget: amount === undefined ? null : { row: saved?.row.id ?? null, amount },
      spend: spent,
    };
    const no = (why: typeof Why.Type) => ({ evidence, answer: { _tag: "no", why } as const });
    // A final no stays. New work needs a new request.
    if (turn.no) return no(turn.no);
    if (turn.end || turn.unknown || turn.costs > 0) return no("over");
    const life = yield* standing(tx, {
      name: step.name,
      id: step.id,
      entry: { name: step.program, version: step.version },
      room: asked.room,
      computer: asked.computer,
    });
    if (life === "gone") return no("ended");
    const pause = waiting(tx, step, asked, scope.root);
    if (pause === false) return no("ended");
    if (facts.reservation?.holder !== asked.job || facts.reservation.version !== asked.reservation)
      return no("lost");
    if (!facts.same) return no("changed");
    const stopped = yield* barred(tx, { ...asked, senders: [asked.agent, ...asked.senders] });
    if (stopped._tag === "Some") return no("access");
    const why: Held | undefined =
      life === "held"
        ? "restarting"
        : pause !== undefined
          ? "paused"
          : asked.senders.some((sender) => sender.actsFor !== asked.person)
            ? "person"
            : running.length
              ? running.some((other) => other.unknown && !other.end)
                ? "unknown"
                : "running"
              : amount === undefined
                ? "unset"
                : mixed > looked
                  ? "currency"
                  : spent.known >= micros(amount)
                    ? "spent"
                    : unpriced.waits
                      ? "missing"
                      : undefined;
    if (!why) return { evidence, answer: { _tag: "yes" } as const };
    return {
      evidence,
      answer: {
        _tag: "wait",
        after: { pauses: evidence.pauses, turns: evidence.turns, budgets: head(budgets) },
        why,
        line: lineOf(
          why,
          asked,
          spent,
          amount,
          unpriced.count,
          !running.some((other) => other.unknown && !other.end && other.asked.job === asked.job),
        ),
      } as const,
    };
  });
}

/** A turn is asked for and reported by a computer of its payer, or by the project's own for an agent without a key: such an
 * agent was summoned there and runs there. An agent never asks. */
const runs = (
  { own }: Scope,
  owner: Sender,
  { payer, agent }: Asked,
): owner is Exclude<Sender, { readonly _tag: "agent" }> =>
  !Sender.guards.agent(owner) &&
  (owner.actsFor === payer || (owner.key === own && agent.key === undefined));
const tiedTo = ({ tied }: Book, turn: Turn, id: string) =>
  (turn.turn ?? id) === id && (tied.get(id) ?? turn.asked.reference) === turn.asked.reference;

const decode = <S extends Schema.ConstraintDecoder<unknown>>(schema: S, input: unknown) =>
  Result.mapError(Schema.decodeUnknownResult(schema)(structuredClone(input), strict), (cause) =>
    refused("invalid", cause),
  );

function make(scope: Scope, hosts: TurnHosts) {
  /** A step that throws keeps none of its rows, and answers nothing. */
  const step = <A>(run: (tx: Transaction, at: number) => Result.Result<A, unknown>) =>
    Effect.gen(function* () {
      const at = yield* Clock.currentTimeMillis;
      const ledger = yield* Ledger;
      const { value } = yield* ledger.transaction((tx) => ({
        value: Result.getOrThrow(run(tx, at)),
      }));
      return value;
    }).pipe(
      Effect.mapError(unavailable),
      Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
      // A turn's ids and people belong in the project's rows, not in a trace.
      Effect.withTracerEnabled(false),
    );
  const put = (tx: Transaction, name: string, id: EntryId, body: Schema.JsonObject) =>
    Result.map(tx.append(name, id, { type: String(body._tag ?? "budget"), body }), () => undefined);
  const known = (tx: Transaction, reference: string) =>
    Result.gen(function* () {
      const read = yield* book(tx);
      const turn = read.all.get(reference);
      return turn ? { read, turn } : undefined;
    });

  /** Save what a step wants to pay for. It starts nothing. */
  const ask = Effect.fnUntraced(function* (binding: Binding, input: unknown) {
    const request = yield* Effect.fromResult(decode(Request, input));
    return yield* step((tx) =>
      Result.gen(function* () {
        const { room, senders, name, id, program, version } = binding;
        if (binding.project !== scope.project || binding.computer !== scope.computer)
          return yield* Result.fail(refused("denied"));
        const { job, person } = ownerOf(tx, scope, binding);
        const payer = request.agent.actsFor;
        const asked = Asked.make({
          _tag: "job",
          ...request,
          project: scope.project,
          computer: scope.computer,
          room,
          step: { name, id, program, version },
          job,
          budget: { key: EntryId.make(job), person },
          send: binding.request,
          senders,
          payer,
          person: person ?? payer,
        });
        const prior = (yield* book(tx)).all.get(request.reference);
        if (prior)
          return Equal.equals(prior.asked, asked)
            ? undefined
            : yield* Result.fail(refused("changed"));
        yield* put(tx, turns, EntryId.make(request.reference), Schema.encodeSync(Asked)(asked));
        return undefined;
      }),
    );
  });

  /** May this attempt start? The same attempt always gets the same final answer. */
  const admit = Effect.fnUntraced(function* (owner: Sender, input: unknown) {
    const asking = yield* Effect.fromResult(decode(Ask, input));
    return yield* step((tx, at): Result.Result<Decision, unknown> =>
      Result.gen(function* () {
        const { reference, turn: id, attempt } = asking;
        const found = yield* known(tx, reference);
        // These ids belong to another request, or this computer may not ask. Nothing is saved for it.
        const other = { _tag: "no", why: "changed" } as const;
        if (!found) return other;
        const { read, turn } = found;
        // The first yes tied the turn to one computer. Another one hears no answer that was saved for it either.
        if (
          !runs(scope, owner, turn.asked) ||
          (turn.computer ?? owner.key) !== owner.key ||
          !(yield* gateOf(tx, scope.project, [owner]))
        )
          return { _tag: "no", why: "payer" } as const;
        const prior = read.attempts.get(attempt);
        if (prior) {
          if (prior.reference !== reference || prior.turn !== id) return other;
          return prior._tag === "yes" ? { _tag: "yes" } : { _tag: "no", why: prior.why };
        }
        if (!tiedTo(read, turn, id)) return other;
        const { evidence, answer } = yield* look(tx, scope, hosts, read.all, turn);
        if (answer._tag === "wait") return answer;
        const by = answer._tag === "yes" ? { computer: owner.key } : {};
        yield* put(tx, turns, EntryId.make(attempt), { ...asking, ...answer, ...by, evidence, at });
        const { budget } = evidence;
        const { key } = turn.asked.budget;
        if (answer._tag === "yes" && budget && !budget.row)
          yield* put(tx, budgets, setId(key), { key, amount: budget.amount, from: null, at });
        return answer;
      }),
    );
  });

  /** How a requested turn stands, for a step of the same room that shows it there. Nothing is saved. A yes may be on its way,
   * lost or running, and the project cannot tell which. So it also says what the turn would hear if it was asked for again.
   * Someone who may not read the room hears nothing, as for a turn that does not exist. */
  const status = ({ room, senders }: Pick<Binding, "room" | "senders">, reference: string) =>
    step((tx): Result.Result<Status | undefined, unknown> =>
      Result.gen(function* () {
        const gate = yield* gateOf(tx, scope.project, senders);
        const found = yield* known(tx, reference);
        if (!found || found.turn.asked.room !== room) return undefined;
        if (!gate || Result.isFailure(gate.check(room, "read"))) return undefined;
        const { answer } = yield* look(tx, scope, hosts, found.read.all, found.turn);
        return found.turn.computer !== undefined && !found.turn.no
          ? ({ _tag: "started", again: answer } as const)
          : answer._tag === "yes"
            ? ({ _tag: "ready" } as const)
            : answer;
      }),
    );

  /** Save how a turn went. It looks at no job, reservation or grant: these are facts, and they may come late. */
  const record = Effect.fnUntraced(function* (owner: Sender, input: unknown) {
    const report = yield* Effect.fromResult(decode(Report, input));
    return yield* step((tx, at) =>
      Result.gen(function* () {
        const found = yield* known(tx, report.reference);
        if (!found || !runs(scope, owner, found.turn.asked))
          return yield* Result.fail(refused("denied"));
        const { computer } = found.turn;
        if (computer !== owner.key) {
          // Without a yes of its own nothing ran there, so `refused` is all such a computer can say.
          if (report._tag !== "refused") return yield* Result.fail(refused("denied"));
          // It does not end the turn of the computer that heard yes. It is taken, since a worker repeats a failed report.
          if (computer !== undefined) return undefined;
        }
        if (!tiedTo(found.read, found.turn, report.turn))
          return yield* Result.fail(refused("denied"));
        const id = reportId(report);
        // The first one counts. A report that comes again changes nothing.
        if (tx.get(turns, id)._tag === "Some") return undefined;
        yield* put(tx, turns, id, { _tag: "told", report, at });
        return undefined;
      }),
    );
  });

  /** The job's own person sets a new amount for the exact budget row and costs they were shown. The same amount again
   * says they looked at the costs that are missing or cannot be compared. */
  const raise = Effect.fnUntraced(function* (binding: Binding, input: unknown) {
    const to = yield* Effect.fromResult(decode(Raise, input));
    return yield* step((tx, at) =>
      Result.gen(function* () {
        const { job, person } = ownerOf(tx, scope, binding);
        const { senders } = binding;
        if (
          binding.project !== scope.project ||
          binding.computer !== scope.computer ||
          job !== to.job ||
          !person ||
          senders.some((sender) => Sender.guards.agent(sender) || sender.actsFor !== person)
        )
          return yield* Result.fail(refused("denied"));
        const key = EntryId.make(job);
        const body = { key, amount: to.amount, from: to.from, at };
        const prior = tx.get(budgets, binding.request);
        if (prior._tag === "Some")
          return Equal.equals({ ...(yield* decode(Budget, prior.value.body)), at }, body)
            ? undefined
            : yield* Result.fail(refused("changed"));
        if ((yield* barred(tx, binding))._tag === "Some")
          return yield* Result.fail(refused("denied"));
        if (waiting(tx, binding, scope, scope.root) === false)
          return yield* Result.fail(refused("ended"));
        const newest = yield* budgetOf(tx, key);
        const { all } = yield* book(tx);
        const { mixed, missing, unpriced } = spend(all.values(), key);
        if (
          newest?.row.id !== to.from ||
          mixed !== to.mixed ||
          missing !== to.missing ||
          unpriced.at !== to.unpriced ||
          to.amount < newest.amount
        )
          return yield* Result.fail(refused("changed"));
        yield* put(tx, budgets, binding.request, body);
        return undefined;
      }),
    );
  });

  /** Answers once something a wait was decided on may have changed. Not every such fact has a row to wait for. */
  const changed = (after: After) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      yield* Effect.raceAllFirst([
        ledger.wait(pauses, after.pauses),
        ledger.wait(turns, after.turns),
        ledger.wait(budgets, after.budgets),
      ]).pipe(
        // With storage away the clock answers, so an asker never spins.
        Effect.catch(() => Effect.never),
        Effect.timeoutOption(recheck),
      );
    });
  return {
    ask,
    admit,
    status,
    record,
    raise,
    changed,
    facts: (senders: Binding["senders"], job: typeof Process.Id.Type) =>
      step((tx) => facts({ project: scope.project, senders }, job, tx)),
  };
}
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const Raise = Schema.Struct({
  job: Process.Id,
  /** The budget row, and the newest cost that cannot be compared, as `facts` showed them. */
  from: EntryId,
  mixed: Schema.Natural,
  /** How many costs are missing, and where the newest of them stands. The count alone could be the same for other turns. */
  missing: Schema.Natural,
  unpriced: Schema.Natural,
  amount: Schema.Finite.check(Schema.isGreaterThan(0)),
});
export const PaidTurns = { make, outside, facts };
