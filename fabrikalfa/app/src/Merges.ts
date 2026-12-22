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
type Change = typeof ChangeRequest.ChangeNumber.Type;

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
  /** The ticket the change was made for, as its last job read it, or none when no job or more than one ticket is behind it. */
  const workOf = (view: View, project: ProjectId, change: Change) =>
    Result.gen(function* () {
      const pushes = yield* Result.mapError(
        Publications.pushed(view, { project, repository, change }),
        unavailable,
      );
      const tickets = new Set<number>();
      let last: Brief | undefined;
      for (const { job, issuer, position } of pushes) {
        // A push that proves no job is passed over, as a commit pushed by hand is.
        if (!isProcess(job) || !(yield* isWithin(view, job, issuer))) continue;
        for (const take of yield* heldBy(view, project, job, work)) {
          tickets.add(take.brief.ticket);
          if (take.position < position) last = take.brief;
        }
      }
      return tickets.size === 1 ? last : undefined;
    });
  /** What the merge proves for this criterion, under the wording and opening its work was done for. */
  const proofOf = (view: View, project: ProjectId, criterion: number, commit: string) =>
    Result.gen(function* () {
      const change = isCommit(commit)
        ? yield* Result.mapError(
            Deliveries.landed(view, { project, repository, merged: commit }),
            unavailable,
          )
        : Option.none();
      if (Option.isNone(change)) return "unverified" as const;
      const read = yield* workOf(view, project, change.value);
      const line = read?.criteria.find(({ id }) => id === criterion);
      if (!read || !line) return "unrelated" as const;
      const { ticket } = read;
      const { version, opening, words } = line;
      const subject = { project, ticket, criterion, version, opening };
      return { words, evidence: { ...subject, kind, source: repository, reference: commit } };
    });

  const source = EvidenceSource.of((view, project, line, ref) =>
    ref.source !== repository
      ? Result.succeed(undefined)
      : Result.map(proofOf(view, project, line.id, ref.reference), (proof) =>
          typeof proof === "string" ? undefined : proof,
        ),
  );
  const check = MergeCheck.of((view, project, { ticket, line, opening, commit }) =>
    Result.map(proofOf(view, project, line.id, commit), (proof) => {
      if (proof === "unverified") return reject("This commit is not a verified merge");
      if (proof === "unrelated" || proof.evidence.ticket !== ticket)
        return reject("This merge is not from work on this ticket");
      const { evidence } = proof;
      // Every rewording and reopening starts a new opening, so one opening has one version and one wording.
      return evidence.opening === line.opening && opening === line.opening
        ? { _tag: "checked", evidence }
        : reject("The criterion changed after this work was pushed. It needs new evidence.");
    }),
  );
  return Context.make(EvidenceSource, source).pipe(Context.add(MergeCheck, check));
};
