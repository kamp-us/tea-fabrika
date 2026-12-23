/**
 * The reviews of a project as they are saved: each paid turn with all that was read for it, how it ended, and what the code host showed of
 * its verdict. They say which verdict still answers a request. Only the tracker's guard lets a row in.
 */
import { Build } from "@kalfa/ci";
import { ChangeRequest, Check } from "@kalfa/codehost";
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { CommitId } from "@kalfa/git/CommitId";
import { type AgentId, type ProjectId, Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, type LedgerAdmission, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Duration, Equal, Option, Result, Schema } from "effect";

import { sameBrief } from "./Plans.ts";
import { entriesOf, strict, type TicketFailure, unavailable, type View } from "./TicketHistory.ts";

const Words = Program.NonBlankString;
/** Everything a verdict was given on. The ticket's revision and the build are shown beside it, and a new one of either ends no verdict. */
export const Basis = Schema.Struct({
  commit: CommitId,
  /** Where the change left its target branch, and not where that branch is now. */
  base: Schema.Array(CommitId),
  /** The whole ticket as it was read, with its plan, every part and every correction. */
  ticket: Schema.Struct({ ...brief.fields, plan: brief.fields.plan.schema }),
  /** The jobs that had to pass, by name. */
  jobs: Schema.Array(Build.JobName),
  build: Build.BuildId,
  /** How many commits of the change nobody here made. */
  outside: Schema.Natural,
  /** The version of what the reviewer is told to do. Null equals only null: a project that keeps no version yet. */
  brief: Schema.NullOr(Words),
});
export type Basis = typeof Basis.Type;

/** What a person or the project can change while a review runs: the ticket's words, its plan and the jobs that must pass. */
export const sameInputs = (a: Pick<Basis, "ticket" | "jobs">, b: Pick<Basis, "ticket" | "jobs">) =>
  a.ticket.ticket === b.ticket.ticket &&
  sameBrief(a.ticket, b.ticket) &&
  Equal.equals(a.ticket.plan, b.ticket.plan) &&
  Equal.equals(new Set(a.jobs), new Set(b.jobs));
const sameBasis = (a: Basis, b: Basis) =>
  a.commit === b.commit &&
  Equal.equals(a.base, b.base) &&
  a.outside === b.outside &&
  a.brief === b.brief &&
  sameInputs(a, b);

/** Each way a turn ends without a verdict, with its line on the check. Nobody paid for one without a line, so it leaves no check. */
const failures = {
  asker: undefined,
  payer: undefined,
  start: undefined,
  cut: "The reviewer's turn was cut off.",
  stopped: "The reviewer stopped before it was done.",
  unclear: "The reviewer gave no clear verdict.",
} as const;
const Why = Schema.Literals(["asker", "payer", "start", "cut", "stopped", "unclear"]);
const Answer = Schema.TaggedUnion({
  approved: {},
  changes: { notes: Schema.NonEmptyArray(Words) },
});
const isAnswer = Schema.is(Answer);
/** How a turn ended, as the reviewer's side says it. */
export type Said = typeof Answer.Type | { readonly _tag: "none"; readonly why: typeof Why.Type };

const Row = Schema.TaggedUnion({
  /** One paid turn, saved before its prompt is sent. */
  asked: {
    request: EntryId,
    job: Process.Id,
    /** The whole sender, so the same turn is asked for again whoever has its name by then. */
    agent: Sender.cases.agent,
    change: ChangeRequest.ChangeNumber,
    /** Of the paid turn. */
    reference: Schema.NonEmptyString,
    basis: Basis,
  },
  /** A request that waits for the turn of an earlier one. It can still ask for a turn of its own, when nobody paid for that one. */
  joined: { request: EntryId, to: EntryId },
  /** Under the request that bought the turn. */
  verdict: { request: EntryId, answer: Answer },
  failed: { request: EntryId, why: Why },
  /** The check `review` of a commit, as the code host showed it. */
  looked: {
    commit: CommitId,
    check: Schema.NullOr(
      Schema.Struct({ state: Check.CheckState, summary: Schema.NullOr(Schema.String) }),
    ),
    at: Schema.Int,
  },
});
type Row = typeof Row.Type;
export const { asked: Asked, joined: Joined } = Row.cases;
export type Asked = typeof Asked.Type;
export type Ended = typeof Row.cases.verdict.Type | typeof Row.cases.failed.Type;
/** Whether a turn has a verdict, or was paid for, or may have been. */
export const isPaid = (end: Ended) => Row.guards.verdict(end) || failures[end.why] !== undefined;
type Looked = typeof Row.cases.looked.Type;
const decode = Schema.decodeUnknownResult(Row, strict);
const encode = Schema.encodeSync(Row);

/** The first name of the stream. Its rows pass the tracker's admission alone. */
export const prefix = "reviews/";
const stream = (project: ProjectId) => prefix + project;

const count = (n: number, one: string) => n + " " + one + (n === 1 ? "" : "s");
/** The words on the check, from the saved row alone, so the same verdict is always the same text. */
const textOf = ({ agent, basis }: Asked, said: Said) => {
  if (said._tag === "none") return "No verdict. " + (failures[said.why] ?? "");
  const { ticket, jobs, outside, commit } = basis;
  const { accepted, corrections } = ticket.plan;
  const by = " by " + agent.name + ", for " + agent.actsFor + ".";
  const notes = said._tag === "changes" ? said.notes : [];
  return [
    [
      notes.length
        ? "Changes requested" + by + " " + count(notes.length, "note") + "."
        : "Approved" + by,
      "Commit: " + commit,
      "Ticket " +
        ticket.ticket +
        ", revision " +
        ticket.revision +
        ". Plan " +
        accepted +
        (corrections.length ? ", with " + count(corrections.length, "correction") : "") +
        ".",
      "Passing jobs: " + jobs.join(", "),
      ...(outside === 0
        ? []
        : [
            outside === 1
              ? "1 commit was pushed from outside. Its author is not known here."
              : outside + " commits were pushed from outside. Their authors are not known here.",
          ]),
    ].join("\n"),
    ...notes.map((note) => "## Note\n\n" + note),
  ].join("\n\n");
};
const readSummary = Schema.decodeUnknownOption(Check.CheckSummary);

/** What is published of a turn that ended. Only a saved row makes one, and nobody else can. */
class Saved {
  readonly commit: CommitId;
  readonly #check: { readonly state: Check.CheckState; readonly summary: Check.CheckSummary };
  constructor(turn: Asked, said: Said) {
    this.commit = turn.basis.commit;
    this.#check = {
      state: said._tag === "approved" ? "Passed" : "Failed",
      summary: Option.getOrThrow(readSummary(textOf(turn, said))),
    };
  }
  get check() {
    return this.#check;
  }
  /** Whether a check on the host is this very one. */
  isShown(check: Looked["check"]) {
    return Equal.equals(check, this.#check);
  }
}
export type SavedVerdict = InstanceType<typeof Saved>;

/** The row of a turn's end. A verdict that no check can hold is no clear one. */
export const endOf = (turn: Asked, said: Said): Ended => {
  const { request } = turn;
  if (said._tag === "none") return Row.cases.failed.make({ request, why: said.why });
  return isAnswer(said) && Option.isSome(readSummary(textOf(turn, said)))
    ? Row.cases.verdict.make({ request, answer: said })
    : Row.cases.failed.make({ request, why: "unclear" });
};

/** What the code host shows now: a check, none, or no answer. */
export type Shown = Option.Option<Pick<Check.Check, "state" | "summary">> | "down";
const seen = (shown: Exclude<Shown, "down">) =>
  Option.match(shown, {
    onNone: () => null,
    onSome: ({ state, summary = null }) => ({ state, summary }),
  });
export const lookedAt = (commit: CommitId, shown: Exclude<Shown, "down">, at: number) =>
  Row.cases.looked.make({ commit, check: seen(shown), at });

/** Every saved review of a project. */
export class Reviews {
  readonly #turns = new Map<string, Asked>();
  readonly #joined = new Map<string, string>();
  readonly #ends = new Map<string, { readonly row: Ended; readonly at: number }>();
  readonly #looks: { readonly row: Looked; readonly at: number }[] = [];

  static read(view: View, project: ProjectId): Result.Result<Reviews, TicketFailure> {
    return Result.gen(function* () {
      const all = new Reviews();
      for (const { type, body, position } of yield* entriesOf(view, stream(project))) {
        const row = yield* Result.mapError(decode(body), unavailable);
        if (row._tag !== type) return yield* Result.fail(unavailable("a row of another type"));
        if (Row.guards.asked(row)) all.#turns.set(row.request, row);
        else if (Row.guards.looked(row)) all.#looks.push({ row, at: position });
        else if (!all.#turns.has(Row.guards.joined(row) ? row.to : row.request))
          return yield* Result.fail(unavailable("a review without its turn"));
        else if (Row.guards.joined(row)) all.#joined.set(row.request, row.to);
        else all.#ends.set(row.request, { row, at: position });
      }
      return all;
    });
  }

  /** The turn that answers a request: its own, else the one it joined. */
  turnOf(request: string) {
    return this.#turns.get(request) ?? this.#turns.get(this.#joined.get(request) ?? "");
  }
  endOf({ request }: Asked) {
    return this.#ends.get(request)?.row;
  }
  /** What is published of a turn, once it ended. Nothing for one that nobody paid for. */
  verdictOf(turn: Asked): SavedVerdict | undefined {
    const end = this.endOf(turn);
    if (!end) return;
    if (Row.guards.verdict(end)) return new Saved(turn, end.answer);
    return isPaid(end) ? new Saved(turn, { _tag: "none", why: end.why }) : undefined;
  }
  /** The newest turn of this agent on the same basis that still runs or gave a verdict. */
  like(agent: AgentId, basis: Basis) {
    return [...this.#turns.values()].findLast((turn) => {
      const end = this.endOf(turn);
      return (
        turn.agent.id === agent && (!end || Row.guards.verdict(end)) && sameBasis(turn.basis, basis)
      );
    });
  }
  /** The looks at the turn's commit since it ended, oldest first. An equal verdict of an earlier turn had its own. */
  #since({ request, basis }: Asked) {
    const from = this.#ends.get(request)?.at ?? Infinity;
    return this.#looks.filter(({ row, at }) => at > from && row.commit === basis.commit);
  }
  /** Whether the code host ever showed the turn's verdict. */
  wasShown(turn: Asked) {
    const verdict = this.verdictOf(turn);
    return this.#since(turn).some(({ row }) => verdict?.isShown(row.check));
  }
  /**
   * Whether a verdict still counts. Its own age ends nothing. `dismissed`: the host showed it once and shows something else now. `waiting`:
   * the host does not answer, and the last look is older than `maxAge`. One that was never shown is still to be published.
   */
  standing(turn: Asked, shown: Shown, now: number, maxAge: Duration.Duration) {
    const verdict = this.verdictOf(turn);
    if (!this.wasShown(turn)) return "stands";
    if (shown !== "down") return verdict?.isShown(seen(shown)) ? "stands" : "dismissed";
    const last = this.#since(turn).at(-1)?.row;
    if (!verdict?.isShown(last?.check ?? null)) return "dismissed";
    return now - (last?.at ?? -Infinity) <= Duration.toMillis(maxAge) ? "stands" : "waiting";
  }
  /** Whether a look is worth a row: it shows something new, or the last row is older than half the age that counts. */
  isNews(look: Looked, maxAge: Duration.Duration) {
    const last = this.#looks.findLast(({ row }) => row.commit === look.commit)?.row;
    return (
      !last ||
      !Equal.equals(last.check, look.check) ||
      look.at - last.at > Duration.toMillis(maxAge) / 2
    );
  }
}

type Append = (
  tx: Transaction,
  entry: LedgerAdmission.Incoming,
) => Result.Result<void, TicketFailure>;
/** A turn has one end. */
const kinds = { asked: "asked", joined: "joined", verdict: "ended", failed: "ended" } as const;
/** Saves a row, unless its request has one of that kind. */
export const reviewRows = (append: Append) => ({
  save: (tx: Transaction, project: ProjectId, row: Row) =>
    Result.gen(function* () {
      const name = stream(project);
      const id = Row.guards.looked(row)
        ? EntryId.make("looked:" + (tx.head(name).revision + 1))
        : child(EntryName.make(kinds[row._tag]), row.request);
      if (Option.isSome(tx.get(name, id))) return;
      yield* append(tx, { stream: name, id, type: row._tag, body: encode(row), metadata: {} });
    }),
});
