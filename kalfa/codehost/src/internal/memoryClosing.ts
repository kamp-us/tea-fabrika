/**
 * The memory host's links from a change request to the issues it closes, and the closing read over them. Structural, as `memoryRead.ts` is: it
 * imports nothing from `MemoryHost.ts`, and takes any host that holds change requests, issues and links.
 */
import { HashMap, Option } from "effect";

import type * as ChangeRequest from "../ChangeRequest.ts";
import type * as Issue from "../Issue.ts";
import type * as Read from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";

/** What the closing read needs of a host. */
interface HeldClosing {
  readonly changeRequests: HashMap.HashMap<
    ChangeRequest.ChangeRequestId,
    ChangeRequest.ChangeRequest
  >;
  readonly issues: HashMap.HashMap<Issue.IssueId, Issue.Issue>;
  readonly closing: HashMap.HashMap<ChangeRequest.ChangeRequestId, ReadonlyArray<Issue.IssueId>>;
}

/** Whether the host holds this issue: the one place that reads how the host keeps its issues. */
const holdsIssue = (host: HeldClosing, id: Issue.IssueId): boolean => HashMap.has(host.issues, id);

/** The host with this change request closing exactly these issues; none when the change request or one of the issues is not held. */
export const link = <H extends HeldClosing>(
  host: H,
  id: ChangeRequest.ChangeRequestId,
  issues: ReadonlyArray<Issue.IssueId>,
): Option.Option<H> =>
  HashMap.has(host.changeRequests, id) && issues.every((issue) => holdsIssue(host, issue))
    ? Option.some({ ...host, closing: HashMap.set(host.closing, id, [...issues]) })
    : Option.none();

/** Every held change request of the repository the filter passes, with what it closes, or none. Host order is the map's. */
export const closingOf = (
  host: HeldClosing,
  repository: RepositoryPath,
  filter: ChangeRequest.Filter,
): ReadonlyArray<Read.Closing> =>
  HashMap.toValues(host.changeRequests)
    .filter((each) => each.id.repository === repository && filter.matches(each))
    .map((changeRequest) => ({
      changeRequest,
      issues: Option.getOrElse(HashMap.get(host.closing, changeRequest.id), () => []),
    }));
