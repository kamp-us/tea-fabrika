/**
 * Says where one request of a change writer goes. A writer may be started with no repository and no branch, so both what publishes its
 * requests and what looks for them later ask here, and get the same place.
 */
import type { RepositoryPath } from "@kalfa/codehost";
import * as Ref from "@kalfa/git/Ref";
import type { ProjectId } from "@kalfa/identity";
import type { EntryId, Transaction } from "@kalfa/ledger";
import { Publications } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Option, Result, Schema } from "effect";

import { holdings, within } from "./Reservations.ts";
import { type TicketFailure, unavailable } from "./TicketHistory.ts";

type Id = typeof Process.Id.Type;
/** The kind of work a job reserves to change a ticket's code. */
export const work = "land";

interface At {
  readonly project: ProjectId;
  /** The one repository that this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
}
type Rows = Result.Result.Success<ReturnType<typeof Publications.requests>>;
/** One request that a writer took. */
interface Asked {
  /** What its writer was started with. */
  readonly args: { readonly repository?: string; readonly branch?: string };
  readonly name: typeof Process.Name.Type;
  readonly id: Id;
  readonly request: EntryId;
  /** What was saved of this request already. */
  readonly row: Pick<Rows[number], "repository" | "branch"> | undefined;
}
/** What must be known of a job. A reader that asks about many requests gives its own, which reads the reservations once. */
interface Jobs {
  readonly within: (job: Id) => Result.Result<ReadonlySet<string>, TicketFailure>;
  readonly takes: (
    job: Id,
  ) => Result.Result<
    readonly { readonly brief: { readonly ticket: number }; readonly position: number }[],
    TicketFailure
  >;
}
const jobsIn = (tx: Transaction, project: ProjectId): Jobs => ({
  within: (job) => within(tx, job),
  takes: (job) => Result.map(holdings(tx, project), (all) => all.heldBy(job, work)),
});

const readMail = Schema.decodeUnknownResult(ProcessLedger.Addressed);
const readJob = Schema.decodeUnknownOption(
  Schema.Struct({ data: Schema.Struct({ job: Process.Id }) }),
);

/** The ticket this request is for: the last one its job held when it was sent. None when its sender is no part of that job. */
const ticketOf = (tx: Transaction, { name, request }: Asked, jobs: Jobs) =>
  Result.gen(function* () {
    const saved = Option.getOrUndefined(tx.get(InboxLedger.streamOf(name), request));
    if (!saved) return yield* Result.fail(unavailable());
    const { send, message } = yield* Result.mapError(readMail(saved.body), unavailable);
    const job = Option.getOrUndefined(readJob(message))?.data.job;
    if (!job || !(yield* jobs.within(job)).has(send.issuer)) return undefined;
    // Not one it took later: the same request must get the same name each time.
    return (yield* jobs.takes(job)).findLast(({ position }) => position < saved.position)?.brief
      .ticket;
  });

/**
 * The repository and the branch of one request. What its writer was started with counts first, then what was saved of the request, then the
 * place its writer claimed. Only then is a branch named, as `fabrikalfa/7-1a2b3c4d`: the ticket and the start of the writer's id, which a
 * restart keeps. Another job of the ticket has another writer, and so another branch. There is no branch when the job holds no ticket.
 */
export const placeOf = (
  tx: Transaction,
  at: At,
  asked: Asked,
  jobs: Jobs = jobsIn(tx, at.project),
) =>
  Result.gen(function* () {
    const { args, id, row } = asked;
    if (args.repository !== undefined && args.branch !== undefined)
      return { repository: args.repository, branch: args.branch };
    const known =
      row ??
      Option.getOrUndefined(
        yield* Result.mapError(Publications.claimed(tx, { project: at.project, id }), unavailable),
      );
    const repository = args.repository ?? known?.repository ?? at.repository;
    const named = args.branch ?? known?.branch;
    if (named !== undefined) return { repository, branch: named };
    const ticket = yield* ticketOf(tx, asked, jobs);
    const branch =
      ticket === undefined
        ? undefined
        : Ref.BranchName.make(`fabrikalfa/${ticket}-${id.slice(0, 8)}`);
    return { repository, branch };
  });
