import type { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { CommitId } from "@kalfa/git/CommitId";
import type { ProjectId } from "@kalfa/identity";
import { Deliveries, Publications } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { Context, Option, Result, Schema } from "effect";

import { heldBy, isWithin } from "./Reservations.ts";
import { unavailable, type View } from "./TicketHistory.ts";
import { EvidenceSource, MergeCheck } from "./Tracker.ts";

type Brief = typeof brief.Type;
type Landed = {
  readonly change: typeof ChangeRequest.ChangeNumber.Type;
  readonly commit: CommitId;
};

const isCommit = Schema.is(CommitId);
const isProcess = Schema.is(Process.Id);
const reject = (why: string) => ({ _tag: "rejected", why }) as const;
const kind = "merge";
/** The kind of work a job reserves to change a ticket's code. */
const work = "land";

/**
 * Evidence of a merge, worked out from what the project itself saved: the delivery that verified the merge, the jobs that published to
 * its change, and the ticket each of them held. It asks no code host and believes no caller, so it holds for every kind of host.
 */
export const mergesOf = (repository: RepositoryPath.RepositoryPath) => {
  /**
   * The ticket the landed commit was made for, as its job read it, or none when no job or more than one ticket is behind it. A change
   * belongs to what the job had read before the change was first published. What the job read later counts only when a request of the same
   * job made the landed commit itself, and was sent after that reading.
   */
  const workOf = (view: View, project: ProjectId, { change, commit }: Landed) =>
    Result.gen(function* () {
      const at = { project, repository };
      const [dates, { pushes, first }, makers] = yield* Result.mapError(
        Result.all([
          Publications.dates(view),
          Publications.pushed(view, { ...at, change }),
          Publications.makers(view, { ...at, commit }),
        ]),
        unavailable,
      );
      const made = (push: { readonly commit: CommitId }) => dates.get(push.commit) ?? Infinity;
      const landed = made({ commit });
      const published = pushes.some((push) => push.commit === commit);
      const start = Math.min(first, landed, ...pushes.map(made));
      const tickets = new Set<number>();
      const reads: { readonly brief: Brief; readonly position: number }[] = [];
      for (const push of pushes) {
        const { job, issuer } = push;
        // A pushed commit newer than the landed one is not in it, so its ticket does not count.
        if (published && made(push) > landed) continue;
        // A push that proves no job counts for nothing, as a commit pushed by hand does.
        if (!isProcess(job) || !(yield* isWithin(view, job, issuer))) continue;
        const takes = yield* heldBy(view, project, job, work);
        for (const { brief } of takes) tickets.add(brief.ticket);
        const until = [start];
        for (const maker of makers)
          if (yield* isWithin(view, job, maker.issuer)) until.push(maker.sent);
        const read = takes.findLast(({ position }) => position < Math.max(...until));
        if (read) reads.push(read);
      }
      if (tickets.size !== 1) return;
      return reads.toSorted((a, b) => a.position - b.position).at(-1)?.brief;
    });
  /** What the merge proves for this criterion, under the wording and opening its work was done for. */
  const proofOf = (view: View, project: ProjectId, criterion: number, commit: string) =>
    Result.gen(function* () {
      const landed = isCommit(commit)
        ? yield* Result.mapError(
            Deliveries.landed(view, { project, repository, merged: commit }),
            unavailable,
          )
        : Option.none();
      if (Option.isNone(landed)) return "unverified" as const;
      const read = yield* workOf(view, project, landed.value);
      if (!read) return "unrelated" as const;
      const { ticket } = read;
      const line = read.criteria.find(({ id }) => id === criterion);
      // The criterion was added after the work was read.
      if (!line) return { ticket, proof: undefined };
      const { version, opening, words } = line;
      const subject = { project, ticket, criterion, version, opening };
      const evidence = { ...subject, kind, source: repository, reference: commit };
      return { ticket, proof: { words, evidence } };
    });

  const source = EvidenceSource.of((view, project, line, ref) =>
    ref.source !== repository
      ? Result.succeed(undefined)
      : Result.map(proofOf(view, project, line.id, ref.reference), (found) =>
          typeof found === "string" ? undefined : found.proof,
        ),
  );
  const check = MergeCheck.of((view, project, { ticket, line, opening, commit }) =>
    Result.map(proofOf(view, project, line.id, commit), (found) => {
      if (found === "unverified") return reject("This commit is not a verified merge");
      if (found === "unrelated" || found.ticket !== ticket)
        return reject("This merge is not from work on this ticket");
      const evidence = found.proof?.evidence;
      // Every rewording and reopening starts a new opening, so one opening has one version and one wording.
      return evidence?.opening === line.opening && opening === line.opening
        ? { _tag: "checked", evidence }
        : reject("The criterion changed after this work was pushed. It needs new evidence.");
    }),
  );
  return Context.make(EvidenceSource, source).pipe(Context.add(MergeCheck, check));
};
