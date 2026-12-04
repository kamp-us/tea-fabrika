/**
 * The memory host's issues: how a host value holds one, changes one, and answers the two issue reads, over any value that holds issues
 * by id. `MemoryHost.ts` wraps them in its own controls and errors.
 *
 * @internal
 */
import { DateTime, HashMap, Option } from "effect";
import type * as Issue from "../Issue.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type { Most } from "../Settings.ts";

/** A host value as far as its issues go. */
export interface HoldsIssues {
  readonly issues: HashMap.HashMap<Issue.IssueId, Issue.Issue>;
}

/** The host holding a new issue, or none when its id is already held. */
export const filed = <H extends HoldsIssues>(host: H, issue: Issue.Issue): Option.Option<H> =>
  HashMap.has(host.issues, issue.id)
    ? Option.none()
    : Option.some({ ...host, issues: HashMap.set(host.issues, issue.id, issue) });

/** The host with a held issue replaced, as a person edits it, or none when its id is not held. */
export const changed = <H extends HoldsIssues>(host: H, issue: Issue.Issue): Option.Option<H> =>
  HashMap.has(host.issues, issue.id)
    ? Option.some({ ...host, issues: HashMap.set(host.issues, issue.id, issue) })
    : Option.none();

/** The issue held by this id: none in another repository, even under the same number. */
export const readIssue = (host: HoldsIssues, id: Issue.IssueId): Option.Option<Issue.Issue> =>
  HashMap.get(host.issues, id);

/**
 * The repository's held issues the filter passes, by update time, the higher number first in one second, and at most `most` and one.
 * Any order in one second is allowed; this one is not GitHub's fake's, so a core that leans on one order shows.
 */
export const readIssues = (
  host: HoldsIssues,
  repository: RepositoryPath,
  filter: Issue.Filter,
  most: Most,
): ReadonlyArray<Issue.Issue> =>
  HashMap.toValues(host.issues)
    .filter((each) => each.id.repository === repository && filter.matches(each))
    .toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt) || b.id.number - a.id.number)
    .slice(0, most + 1);
