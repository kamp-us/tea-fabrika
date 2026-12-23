# How to read reviews and checks

Read a change request's reviews and a commit's checks through `CodeHost`, then decide in your own code which ones count.
The package gives the facts; your policy is yours.

## Read the reviews

```ts
import { ChangeRequest, CodeHost, Read } from "@kalfa/codehost";
import { Effect } from "effect";

const approvedBy = (id: ChangeRequest.ChangeRequestId) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    const reviews = yield* host.get(Read.Read.reviews(id));
    const newest = reviews.newestPerReviewer();

    const approvals = newest.filter((review) => review._tag === "Approve");
    const blocked = newest.some((review) => review._tag === "AskForChanges");
    return { approvals: approvals.map((review) => review.reviewer.name), blocked };
  });
```

- `reviews.reviews` holds every answered review still present, oldest first. Each is an `Approve` or an
  `AskForChanges`, with its `reviewer` and the `commit` it reviewed.
- `newestPerReviewer()` keeps the last answer of each reviewer, by numeric account id, in id order. A new commit or
  someone else's approval does not clear a request for changes.
- To count only reviews of the newest commit, compare `review.commit` with the change request's `newest`.

A change request the host does not have fails `HostRefused`, with reason `missing` when the host answers "not found".

## Read the checks and tally them

```ts
import { Check } from "@kalfa/codehost";

const required = [Check.CheckName.make("build"), Check.CheckName.make("lint")];

const gate = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const checks = yield* host.get(Read.Read.checks(repository, commit));
  const tally = checks.tally(required);

  if (tally.failed.length > 0) return "failed";
  if (tally.pending.length > 0 || tally.missing.length > 0) return "waiting";
  return "passed";
});
```

- `checks.checks` holds the newest check of each exact name on that commit, sorted by name.
- `check.summary` is the text on a check, never cut, whoever wrote it. There is no key when the check has none. Another
  program's text may be longer than one you may post, so it is a plain string. On GitHub it comes without
  [the invisible characters](../reference/github.md#open-close-and-post-checks) that break a mention, whoever put them there.
- `tally(names)` sorts only the names you ask for into `passed`, `failed`, `pending`, `none` and `missing`, keeping your
  order and repeats.
- `none` is a check the host gave up on (on GitHub: neutral, skipped, canceled or stale). `missing` is a name with no
  check at all. Decide for yourself whether `none` counts as passed.

A commit the repository does not hold fails `HostRefused`, with reason `missing` when the host answers "not found".

## Know the limit

Both reads count what they get against `codehost.list.most` and fail `TooMany` past it. For checks, the count is of
every candidate before repeats of one name fold into the newest, so a commit with many reruns can pass the limit with
few names.
