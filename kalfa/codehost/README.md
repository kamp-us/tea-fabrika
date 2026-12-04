# @kalfa/codehost

Read a change request from a code host, make a commit on a branch through it, comment on a change request or an issue, and ask it for an
access grant. The package also opens and closes change requests. It has a reading service, a writer for each kind of write, an access
grant service, a host held in memory, a host over GitHub, and the laws every host adapter passes.
It also reads reviews, checks, host settings, issues and issue comments. The words are in [`GLOSSARY.md`](./GLOSSARY.md).

It imports `@kalfa/git` (a commit id, a branch name, a path, git's `Edit`, its errors and `CommitEdit.check`), `@kalfa/config` (for its
settings) and `@kalfa/diagnostics` (for `Hidden.Cause`, the hidden cause of an error), and its `/github` entry point imports
`@kalfa/github`, an optional peer that only that entry point needs. It imports no other package of this repository, no Node module and no
telemetry. It records nothing: a read or a write is asked and answered, and nothing is
stored. It never casts a type.

## Read

```ts
import { ChangeRequest, CodeHost, Read } from "@kalfa/codehost";
import * as MemoryHost from "@kalfa/codehost/memory";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const one = yield* host.get(Read.Read.changeRequest(id)); // Option<ChangeRequest>
  const open = yield* host.get(
    Read.Read.changeRequests(repository, new ChangeRequest.Filter({ states: ["Draft", "Open"] })),
  ); // ReadonlyArray<ChangeRequest>, ordered by number
  return { one, open };
}); // Effect<..., HostUnavailable | HostRefused | HostUnreadable | TooMany, CodeHost>

MemoryHost.layer(MemoryHost.empty, values); // Layer<CodeHost | MemoryHost>
```

- **A read is a value** (`Read<A>`), and `get` gives back the type its read carries. Only the constructors of `Read` make one, so a caller cannot
  hand `get` a made-up answer type. Another kind of read is one more constructor of the same shape.
- **A change request** is a `Draft`, `Open`, `Merged` or `Closed`, told apart by `_tag`. Only a `Merged` holds the commit it was merged as. Its
  `id` is a `ChangeRequestId` (a `RepositoryPath` and a number), its source branch says which repository it is in, or that the repository is
  gone, its target branch sits in the id's repository, and its author is an `Author`. A `description` the host has none of is the empty text.
- **A gone fork is an empty `Option`.** `source.repository` is none when the host deleted the repository; it encodes as `null`. A filter may
  name a gone source: it passes the change requests whose source repository is gone too and whose branch has the same name.
- **A deleted author is the ghost.** `author` is `Author.Account`, holding a `HostAccount` (equal to another by the host's numeric id and
  never by its name), or `Author.ghost`, which holds nothing, so nothing can be granted, mentioned or sent to it. A filter may name either.
  Neither is a failure.
- **A repository path** such as `kamp-us/tea-fabrika` is two parts or more, kept exactly as written, letter case included: this package does
  not know that a host may read two cases as one repository, so an adapter builds each id from the path it was asked, never from the host's
  own spelling. No part is empty, `.` or `..`, and no part holds a control character, a lone surrogate, or a character a Permissions reference id
  refuses: anything a regular expression's `\s` matches under the `u` flag (U+FEFF among them), `#` or `:`. One regular expression is both the
  rule and the pattern a generated path is drawn from.
- **Failures.** `HostUnavailable` (the host could not answer now), `HostRefused` (it said no), `HostUnreadable` (an answer this package cannot
  read, or one that is not about what was asked) and `TooMany` (a list longer than the limit, never cut). None ever means "empty".
- **A refusal always says why.** `HostRefused` holds a `reason`, one plain word, safe to record, in the order a call meets them. A record of
  one is `{ "_tag": "HostRefused", "reason": "moved" }`, with `"cause": "<redacted>"` when a client failure is under it.

  | `reason` | Means |
  |---|---|
  | `login` | the host did not take the login: a refused key or App id, a key that cannot sign, a token no header can carry, a 401 |
  | `grant` | the access grant does not open this action on this repository (exact text) |
  | `expired` | the access grant's time is up |
  | `missing` | not there, as far as this login can see: a target or a repository the host does not hold, a read's 404 or 410 |
  | `kind` | a comment's target is there, as the other kind |
  | `moved` | the host answered about another number than the one asked (on GitHub, an issue transferred away) |
  | `letter_case` | the host holds the asked repository under another letter case |
  | `denied` | the host's own no, for a reason it gave in its answer (a permission, a lock, a rule); the hidden cause holds that answer |
- **The core checks change request answers.** An answer for another id, a list item of another repository, or one the filter does not pass, is
  `HostUnreadable`. A list is counted against `codehost.list.most` and ordered by number, so every adapter fails the same way and the same
  answer is equal.
- **One span, `codehost.get`,** with `kalfa.codehost.read`, `kalfa.codehost.repository` and, by the read, `vcs.change.id`,
  `kalfa.codehost.found`, `vcs.change.state` (`wip`, `open`, `merged`, `closed`) and `kalfa.codehost.count`. No title, description or account is
  ever an attribute. Review reads use `vcs.change.id`; check reads use `vcs.ref.head.revision`. Both set
  `kalfa.codehost.count` only on success, after folding checks, and neither includes reviewer or check details.
- **`codehost.list.most`** sets the most candidates a list read accepts, 500 at first. The limit applies before folding check names
  or asking for the newest review per reviewer.

### Reviews and checks

```ts
import { Check, Read } from "@kalfa/codehost";

const reviews = yield* host.get(Read.Read.reviews(id));
const newest = reviews.newestPerReviewer();
const checks = yield* host.get(Read.Read.checks(repository, commit));
const tally = checks.tally([Check.CheckName.make("build"), Check.CheckName.make("lint")]);
```

`reviews.reviews` holds answered, still-present reviews oldest to newest, each at the commit actually reviewed. The projection picks the
last surviving answer for each numeric reviewer id and returns them in id order. A new commit or someone else's approval does not
clear a request for changes.

`checks.checks` holds the newest check of each exact name on the asked repository commit, sorted by name without locale rules. `tally`
partitions only the names asked for, keeping their order and repeats in each bucket: `passed`, `failed`, `pending`, `none` and `missing`.
A check the host gave up on is `None`; a missing name has no check. Callers decide which names or reviews count for their policy.

### Host settings

```ts
const current = yield* host.get(Read.Read.hostSettings(repository));
const drift = current.differences({ autoMerge: false }); // ["autoMerge"] if the host said true
```

The read gives one complete six-field `HostSettings`, without a list limit. `differences(patch)` lists unequal supplied
fields in declaration order. An omitted field asks for nothing, `false` is a value, and comparing a patch writes nothing.
Decoding either schema drops unrecognized settings. The `codehost.get` span keeps only the read name and exact repository
path, not the answer, error or status of this read.

### Issues

```ts
import { Issue, Read } from "@kalfa/codehost";
import { Option } from "effect";

const one = yield* host.get(Read.Read.issue(id)); // Option<Issue.Issue>

// A whole read, and a catch-up later, are the same loop: read from where the last page said, until it says nothing.
const seen = new Map<number, Issue.Issue>();
let since = Option.some(Issue.Since.from(lastTimeSeen));
while (Option.isSome(since)) {
  const filter = new Issue.Filter({ states: ["Open"], updatedSince: since.value });
  const page = yield* host.get(Read.Read.issues(repository, filter));
  for (const each of page.issues) seen.set(each.id.number, each); // a later one replaces an earlier
  since = page.next;
}
```

- **An issue** is `Open` or `Closed`, told apart by `_tag`, with its `id` (a repository path and an `IssueNumber`), title, labels (exact
  text, host order), milestone (an `Option`; one milestone is another when their numbers are, and its title is only shown), assignees
  (`HostAccount`s), and when it was made and last updated. Only a `Closed` holds `closedAs` (`Completed`, `NotPlanned` or `Duplicate`) and
  `closedAt`. No body and no author.
- **`Read.issue(id)`** gives none when the host has no issue of that number in that repository: a pull request's number, one gone, or one
  moved to another repository. An answer for another id is `HostUnreadable`.
- **`Read.issues(repository, filter)`** gives one `Issue.Page`: at most `codehost.list.most` issues, oldest update first, and `next`, where
  the next page starts, or none at the end. It never fails `TooMany`. The filter takes `states`, `labels` (every one, by exact text),
  `milestone` (by number) and `updatedSince`. An answer of another repository, or one the filter does not pass, is `HostUnreadable`.
- **`Issue.Since`** is where a read starts: a time, and the numbers of the issues of that very second an earlier page already gave.
  `Since.from(time)` starts a first read. A host lists the issues of one second in no promised order, so the numbers, not a count to skip,
  say which were given. `Since.admits` and `Page.cut` are the one rule the core and every host share.
- **An issue edited while a read goes on** moves to a later time, so the loop may give it twice: keep the last of each number.
- **The span** names `kalfa.codehost.issue.id` (the number), `kalfa.codehost.found` and `kalfa.codehost.issue.state` (`open` or `closed`) on
  the one read, and `kalfa.codehost.count` and `kalfa.codehost.more` on a page. No title, label, milestone title or account name is ever on it.

### Issue comments

```ts
import { Comment, Read } from "@kalfa/codehost";

// The same loop as issues: from a start, until a page says nothing. Name `issue` to read one issue's comments.
const seen = new Map<number, Comment.Comment>();
let since = Option.some(Comment.Since.from(lastTimeSeen));
while (Option.isSome(since)) {
  const page = yield* host.get(Read.Read.issueComments(repository, new Comment.Filter({ updatedSince: since.value })));
  for (const each of page.comments) seen.set(each.id, each); // an edited one comes again: keep the last of each id
  since = page.next;
}
```

- **A comment** a read gives is the whole one (`Comment.Comment`): its id, what it is on (always `OnIssue` here), its link, its author (a
  `HostAccount`, or the ghost when the host no longer has it), its text, and when it was posted and last edited.
- **`Read.issueComments(repository, filter)`** gives one `Comment.Page`: at most `codehost.list.most` comments, oldest update first, and
  `next`, or none at the end. It never fails `TooMany`. `Comment.Filter` takes `updatedSince` (a `Comment.Since`, required) and an optional
  `issue` number. A comment on a change request never comes back, though some hosts list them together; an answer of another repository,
  on a change request, or one the filter does not pass is `HostUnreadable`.
- **`Comment.Since`** is the issue read's rule, keyed by the comment's id: a time, and the ids of that second an earlier page gave.
- **The span** names `kalfa.codehost.issue.id` only when an issue is named, then `kalfa.codehost.count` and `kalfa.codehost.more`. No text,
  author name or link is ever on it.

### Closing issues

```ts
const closing = yield* host.get(
  Read.Read.closingIssues(repository, new ChangeRequest.Filter({ states: ["Draft", "Open"] })),
);
// [ ClosingIssues{ id: acme/board#7, issues: [Acme/Infra#3, acme/board#3] }, ClosingIssues{ id: acme/board#9, issues: [] } ]
```

The read gives one `ChangeRequest.ClosingIssues` for every change request of the repository that the filter passes, ordered by number:
its `id` and the `IssueId`s the host closes when it merges it. An issue may sit in another repository and keeps its own path. One that
closes none has an empty list. Each list is sorted by repository path, as exact text, then number, with no issue twice. It is a read of its
own, not a field of `ChangeRequest`, so the change request reads stay as they were. The list is whole or fails: more change requests than
`codehost.list.most`, or one closing more issues than that, is `TooMany`, and a filter that matches too many is the caller's to narrow. An
answer of another repository, one the filter does not pass, or one change request answered twice is `HostUnreadable`. The span carries
`kalfa.codehost.count` (change requests) and `kalfa.codehost.issue.count` (issues, summed), never an issue number.

## Post a check

```ts
import { Check, CodeHost, Read } from "@kalfa/codehost";

const posted = yield* Check.postCheck(repository, commit, {
  name: Check.CheckName.make("ci/build"),
  state: "Pending",
});
const held = yield* CodeHost.CodeHost.use((host) => host.get(Read.Read.checks(repository, commit)));
```

`Check.postCheck` needs only `CodeHost.PostCheckWriter`. It puts the supplied state on one exact name in one repository commit,
returns that check, and does not read or retry. Repeating the same post leaves one row. `None` is held, not missing.
`NoSuchCommit` means the host could establish that the repository does not hold the commit. A refusal or outage does not
establish absence. After `WriteMayHaveApplied`, read back before trying again. The read limit does not cap writes.
The `codehost.postCheck` span and write record keep the repository and commit, plus the returned state on success, never the name.

## Open or close a change request

```ts
import { ChangeRequests } from "@kalfa/codehost";

const ask = new ChangeRequests.OpenAsk({
  source: { repository, name: work },
  target: main,
  title: "Update the state page",
  description: "",
  draft: true,
});

const opened = yield* ChangeRequests.openOrFind(repository, ask);
const closed = yield* ChangeRequests.close(opened.id, note);
```

- `openOrFind` returns the lowest-numbered Draft or Open request with the exact source repository and branch.
  With an empty list it calls `OpenWriter` once. If the write returns `AlreadyOpen`, it reads once more.
- `open` goes straight to `OpenWriter`. A duplicate returns `AlreadyOpen`. A missing branch returns `NoSuchBranch`.
- `close` uses `CloseWriter`. It can add a note to an already Closed request. A Merged request returns
  `ChangeRequestEnded`. An absent request returns `NoSuchChangeRequest`.
- After `WriteMayHaveApplied`, read back before repeating the write. A Closed state alone cannot tell you
  whether the host posted the note. Each explicit note request can post another comment.
- To record the calls, wrap `CodeHost.OpenWriter` and `CodeHost.CloseWriter` as described below.
  The memory host provides both writers for tests.

## Write: a host commit

```ts
import { CodeHost, HostCommit, Write } from "@kalfa/codehost";

const program = Effect.gen(function* () {
  const writer = yield* CodeHost.CommitWriter;
  const ask = new HostCommit.HostCommit({
    repository,
    on: new HostCommit.OnBranch({ branch, parent: seen }), // the branch is at `seen` now
    changes: new Map([[readme, bytes], [old, "absent"]]), // git's Edit: new bytes, or absent
    message: "Update the readme\n",
  });
  return yield* writer.write(Write.Write.commit(ask)); // the CommitId of the new commit
}); // Effect<CommitId, HostCommit.Failure | HostUnreadable | HostUnavailable | HostRefused | WriteMayHaveApplied, CodeHost.CommitWriter>
```

- **A host commit** is one commit the host makes on `on.parent` with the edit applied. `OnBranch` moves the branch to it only if the branch
  is at `parent` now, the way `git push --force-with-lease` does. `NewBranch` makes a branch that does not exist yet. A second write of the
  same ask fails `RefMoved`, and the branch keeps the first write's commit, so a retry can never put two commits on the branch.
- **No author, committer or time.** The host makes the commit as the account that holds the access, at its own clock.
- **The rule**, in order, the same on every host: the parent is a commit of that repository (`NoSuchCommit`); each changed path is one git
  would edit (`NotAFile`, then `PathInTheWay`, by `CommitEdit.check`); the edit changes a file (`NoChange`); the branch is where the caller
  said (`RefMoved`), and a new one has no branch in its way (`RefInTheWay`). These are Source control's own errors. Each means nothing
  changed. A replaced file keeps its mode, a new file is `100644`, and the message is kept byte for byte.
- **Failures every write shares** are `WriteError`: `HostUnavailable`, `HostRefused` and `WriteMayHaveApplied`. Only `WriteMayHaveApplied`
  means the write may have applied: read back before a retry. A read never fails with it. A commit adds one failure of its own,
  `HostUnreadable`: an answer of the host before the branch moved could not be read, and nothing changed.
- **A write is a value** of one kind (`Write<"commit">`, `Write<"comment">`), as a read is, made by `Write.Write.commit` or
  `Write.Write.comment`. Its kind gives its answer and its failures. It holds its own copy of its ask, as data, and nothing a program can
  call; its name, attributes and `answered` are made from that copy when the write is made, and the write is frozen then, so no program
  can change them after.
- **One writer for each kind of write.** A host commit goes through `CodeHost.CommitWriter`, and a comment through `CodeHost.CommentWriter`;
  each takes a write of its own kind and of no other. They are services beside `CodeHost`, so a program that only reads cannot write, and
  one that only comments cannot commit, by type. A host's layer gives a writer for each kind it offers, so a program that commits over a
  host with no commits keeps `CommitWriter` as a requirement and does not compile. Over two hosts composed, each kind's writer is the one
  host that gave it.
- **One span for each write, `codehost.commit`,** with `kalfa.codehost.repository`, `vcs.ref.head.name` (the branch),
  `vcs.ref.base.revision` (the parent), `kalfa.codehost.branch.new`, `kalfa.codehost.changes` (how many paths) and, only on success,
  `vcs.ref.head.revision` (the new commit). No path, message or file content is ever an attribute. A writer never retries.

## Write: a comment

```ts
import { CodeHost, Comment, Issue, Write } from "@kalfa/codehost";

const program = Effect.gen(function* () {
  const writer = yield* CodeHost.CommentWriter;
  const on = new Comment.OnIssue({ id: new Issue.IssueId({ repository, number }) }); // or new Comment.OnChangeRequest({ id })
  const text = yield* Schema.decodeUnknownEffect(Comment.Text)(asked); // Markdown, kept byte for byte
  return yield* writer.write(Write.Write.comment(on, text)); // Comment.Posted { id, link }: a read gives the whole comment
}); // Effect<Comment.Posted, HostUnreadable | HostUnavailable | HostRefused | WriteMayHaveApplied, CodeHost.CommentWriter>
```

- **A comment** is text a host account posts on a change request or an issue. Its target says which kind it is on, `OnChangeRequest` or
  `OnIssue`, since some hosts keep the two in two number lists. An `IssueNumber` is not a `ChangeNumber`, so a caller always says which.
- **The text** (`Comment.Text`) holds a character that is not white space (the Unicode White_Space property), and is otherwise kept byte for
  byte: never trimmed, CRLF kept. The core sets no length limit; a host's own limit is the host's to refuse, as `HostRefused`.
- **The rule**, the same on every host: the target is there as the kind it names, in its repository, else `HostRefused` and nothing is
  posted: `kind` when it is there as the other kind, `missing` when it is not there. Then the comment is posted and the host gives it an id and a link (`https://`).
- **Failures** are the three `WriteError`s and one of a comment's own, `HostUnreadable`: the host's answer about the target could not be
  read, and nothing was posted. An answer to the post itself it cannot read is `WriteMayHaveApplied`, since the comment may be up.
- **A retry may post twice.** A comment has no lease and no key the host could tell a retry by, and a writer never retries. After
  `WriteMayHaveApplied`, record the unclear result and do not retry; `Read.issueComments` from just before the write can show whether it
  landed.
- **One span, `codehost.comment`,** with `kalfa.codehost.repository`, `kalfa.codehost.target` (`issue` or `change_request`), the number as
  `kalfa.codehost.issue.id` or `vcs.change.id`, `kalfa.codehost.comment.length` (code points) and, only on success,
  `kalfa.codehost.comment.id` and `kalfa.codehost.comment.link`. The text is never an attribute.

### Recording a write

The app records each write; this package does not. Every write goes through its kind's writer, so the app provides each kind's writer
built over the host's one, and sees each of them. A program reaches no write but through the writers its context holds: the root exports
no way to make a writer, a write holds nothing but `name`, `attributes` and `answered`, a writer found by forging its key string is the
app's own, recorded one (a write to the context's map can make the lookups after it give another writer, which reaches no host: see
[The context is the program's own](#the-context-is-the-programs-own)), and a writer taken from another layer writes only to that layer's own host. Everything a record needs is plain
and safe to keep: `write.name` and `write.attributes` say what was asked, and `write.answered(answer)` what came back. All three are made
from the write's own copy of its ask, the one its writer hands the host, and the write, its class and its prototype are frozen, so a
record says what the host got whatever a program does to the write after. `Write` and every writer a host gives are frozen too, so no
program re-points a constructor or a writer for the code after it; the shared suites of `/test` hold this for every adapter's writers. An error is
a Schema value: its `_tag` and fields record as they are, and a hidden cause encodes as `"<redacted>"`.

```ts
// The app's code, not this package's: one recorder for each kind the host offers.
const recordingCommits = Layer.effect(
  CodeHost.CommitWriter,
  Effect.gen(function* () {
    const inner = yield* CodeHost.CommitWriter;
    const ledger = yield* Ledger; // captured at build, so `write` needs nothing more
    return {
      write: (write) => inner.write(write).pipe(Effect.onExit((exit) => record(ledger, write, exit))),
    };
  }),
);
const recordingComments = /* the same over CodeHost.CommentWriter */;
```

### The context is the program's own

Effect keeps a context's services in a live `Map` (`mapUnsafe`). A program that runs on a context can write that map, and from then on the
key it wrote gives what it wrote, on that context and on every fiber forked from it. That holds for every key of this package, and this
package cannot stop it: each `provide` copies the services into a new map of Effect's own, so no context a layer hands out is the one a
program holds, and a frozen `Map` still takes `set`. So the context is a trusted boundary, a line that only trusted code may cross: run on
it only code you trust, as with any code in the process.

What a write to the map cannot do:

- Reach a host. Every service a memory host builds (its reads, its writers, its grants) is bound to its host when the layer is built, so a
  service used after the write still reads and writes the real host, and a forged `MemoryHost` value opens only the forger's own cell.
- Reach past its context. The code outside the `provide`, and another build of the same layer, see none of it.
- Change a service you already hold. Take what you need with `yield*` before you run code you do not trust.

One case reaches further, and it is Effect's: a program run by `Effect.runPromise` with nothing provided holds Effect's one shared empty
context, so a write there is seen by every later run in the process.

The memory host's law F8 (`src/ContextMap.test.ts`) pins both halves. If an Effect release closes the map, F8 fails at its first check and this section needs a new
look.

## Access grants

```ts
import { AccessGrant } from "@kalfa/codehost";

// AskProof: the key of the app's proof, a service of `{ object, actions }`. Codehost reads both.
const ask = AccessGrant.ask(repository, ["comment", "read"], { proof: AskProof });
// ask.actions: ["read", "comment"], in the glossary's order; ask.object: "repository:kamp-us/tea-fabrika"

const program = AccessGrant.AccessGrants.use((grants) => grants.grant(ask));
// Effect<AccessGrant, GrantRefused | HostUnavailable | HostRefused | HostUnreadable, AccessGrants | AskProof>

// The app's guard checks every action the host gives, then gives the proof: AskProof leaves the needs.
AccessGrant.AccessGrants.use((grants) => guard("asker:lead", ask.object, grants.gives(ask.actions)));
```

- **An ask** is one repository, at least one action, and the key of the app's proof. Only `AccessGrant.ask` makes one; it drops repeats and
  puts the actions in the glossary's order (`AccessGrant.ACTIONS`). One ask is one repository, since one permission check is for one object
  (decision 0057); a grant of two repositories is two asks.
- **What the host gives.** `grants.gives(ask.actions)` is what this host gives for the ask, known before it is asked: the asked actions and
  every one it cannot give apart from them (on GitHub, `open` brings `close`). The app's check must allow all of it.
- **The proof.** The grant asks for the key in its needs, so a program with no check does not run. An ask does not give its key back:
  only the app, which made the key, can fill it. The grant reads the proof's `object`, which must
  be `AccessGrant.object(repository)`, `repository:` and the path, exact text, and its `actions`, which must hold every action the host gives.
  Any other proof is a fault in the code: the grant dies naming the objects or the missing actions, and the host is never asked. Every repository
  path's object is a Permissions reference, since a path holds no character a reference id refuses.
- **The rule**, in order, the same on every host: what the host gives holds every asked action, each once, in order (else the grant dies: the
  adapter is wrong); the proof, as above; the host answers, or fails `HostUnavailable`, `HostRefused` or `HostUnreadable`, passed on
  as they are; its answer opens exactly the asked repository, never `"all"` or another as well (`GrantRefused` `repositories`); it opens every
  asked action (`narrower`); it opens no action outside what the host gives, unless `codehost.grant.wider` is true (`wider`); and it is not
  already out of time (`expired`). An answer that opens every asked action but less than the host gives is a grant of what it opened.
  `GrantRefused` holds the asked actions, what the host gives, the opened actions, and `answered`, the host's whole answer but its secret: the account, the
  repositories (`"all"` included), the actions as the host wrote them and its expiry, so a record keeps what the host made. `codehost.grant.wider`
  never allows another repository.
- **A refused answer is revoked.** Nobody holds a refused answer's secret, so the core runs the revoke the answer carries (`answer.revoke`)
  once, before the refusal returns, and never on a grant. The refusal is the same whether the revoke worked or not, and it is not retried:
  the secret also runs out on its own. A host that cannot end a secret early answers `Effect.void`. An interrupt waits while the host
  answers, except where the adapter's `give` lets it in with the `restore` it is handed, and an answer the interrupt keeps from the caller
  is revoked the same way.
- **What is given.** `grant.given` is a `Given`: the account it acts as, the repository, what the host gives for the ask (`gives`, the set
  the app checked), the actions it really opens, and `expires`, the
  sooner of the host's own expiry and `codehost.grant.lasts` counted from before the host was asked. `grant.secret` is a `Redacted`. An
  `AccessGrant` is not a Schema, so no codec can write the secret; `Given` is. `grant.opens(repository, action, at)` is true only on that
  repository, for an opened action, before `expires` and never at it.
- **One span for each grant, `codehost.grant`,** with `kalfa.codehost.repository`, `kalfa.codehost.grant.asked` and
  `kalfa.codehost.grant.gives`; on success `kalfa.codehost.grant.opened`, `kalfa.codehost.grant.expires` (ISO text) and
  `kalfa.codehost.grant.wider` (true when it opens an action outside what the host gives); on a refusal `kalfa.codehost.grant.refused` and its reason, and `kalfa.codehost.grant.revoked` (true or false), with
  `kalfa.codehost.grant.revoke.error` (the error's tag) when it is false. No span holds the secret or the account. `AccessGrants` never retries.
- **Two settings.** `codehost.grant.lasts` is duration text above zero, `"1 hour"` at first. `codehost.grant.wider` is true or false, false
  at first. `make` takes them as `Settings.GrantValues`; the read settings stay `Settings.Values`.

### Recording an access grant and its permission decision

The app records each permission decision and each grant; this package does not, and imports neither Permissions nor the Ledger. Everything
a record needs is plain and safe to keep: `ask.attributes`, what the host gives, `grant.given` (with `gives`), and a `GrantRefused` with its
reason, its actions, what the host gives and the host's answer. The secret is never a fact. The app reads what the host gives first, and its
guard checks each action, records each decision, and gives back the proof: that value, and nothing built by hand, fills the proof key. The
key's type is the app's to make so that only its guard can fill it (https://github.com/kamp-us/tea-fabrika/issues/2667). The app's code, as
a sketch:

```ts
const granted = (subject: `asker:${string}`, ask: AccessGrant.Ask<AskProof>) =>
  AccessGrant.AccessGrants.use((grants) => {
    const gives = grants.gives(ask.actions);

    // The guard checks every action in `gives`, records each decision, and gives the proof only when all are allowed.
    return guard(subject, ask.object, gives).pipe(
      Effect.flatMap((proof) =>
        grants.grant(ask).pipe(
          Effect.onExit((exit) => recordGrant(subject, { ...ask.attributes, gives }, Exit.map(exit, (grant) => grant.given))),
          // The app fills its own key, by name: an ask does not give the key back.
          Effect.provideService(AskProof, proof),
        ),
      ),
    );
  });
```

### An adapter's grants

```ts
// One function: ask the host for the repository and actions, and answer what it really gave.
const give: AccessGrant.Give = (asked) => /* Effect<AccessGrant.Answer, HostUnavailable | HostRefused | HostUnreadable> */;
// And what the host gives for an ask: pure, holds the ask, makes no request. A host that gives any set exactly passes `exactly`.
const gives: AccessGrant.Gives = AccessGrant.exactly;

AccessGrant.make({ give, gives }, grantValues); // AccessGrants["Service"], with the proof check, the rule and the span
```

An `Answer` is the account, the repositories the host opened (or `"all"`), the actions it opened, its own expiry and the secret. The core
checks it, so an adapter never trusts the ask: it answers what the host said. An adapter that gives no grants offers no `AccessGrants`.

## An adapter's side

An adapter is an entry point of this package (`/memory`, `/github`), since `writerOf`, which makes a kind's writer, lives in a file no
entry point exports.

```ts
import * as CodeHost from "../CodeHost.ts";
import { writerOf } from "../internal/write.ts";

// One typed function for each kind of read. No switch on a kind, and no cast.
const reads: Read.Reads = {
  changeRequest: (id) => /* Effect<Option<ChangeRequest>, ReadError> */,
  changeRequests: (repository, filter, most) => /* Effect<ReadonlyArray<ChangeRequest>, ReadError> */,
  reviews: (id, most) => /* Effect<ReadonlyArray<Review>, ReadError> */,
  checks: (repository, commit, most) => /* Effect<ReadonlyArray<Check>, ReadError> */,
  hostSettings: (repository) => /* Effect<HostSettings, ReadError> */,
};

Context.make(CodeHost.CodeHost, CodeHost.make(reads, values)).pipe( // with the span, the limit and the guards
  // One writer for each kind of write the host offers, over its own function, which no program reaches: one span for each write. Check an
  // edit with git's own rule, so every host refuses the same paths.
  Context.add(CodeHost.CommitWriter, writerOf<"commit">((ask) => /* Effect<CommitId, HostCommit.Failure | HostUnreadable | WriteError> */)),
  Context.add(CodeHost.CommentWriter, writerOf<"comment">(({ on, text }) => /* Effect<Comment, HostUnreadable | WriteError> */)),
);
```

A host that does not offer a kind leaves its writer out, and a program that writes it does not compile. A new kind is one more entry of the
kind table in `src/internal/write.ts`, one more constructor of `Write` and one more writer service, and the hosts that offer it add the
writer to their layer. No other list names the kinds.

`most` lets an adapter stop paging past `most` and one. The core still counts, so an adapter that forgets cannot give a long list. A write's
adapter maps a host answer that came after the branch may have moved, such as a timeout on the ref step, to `WriteMayHaveApplied`.

## The memory host

`@kalfa/codehost/memory` is a host as a plain value (`Host`), pure functions over it that give a `Result` (`add`, `change`, `fail`, `answer`
for change requests; `hold`, `point`, `trouble`, `clear` and `commit` for commits; `file`, `changeIssue`, `comment`, `addComment` and `changeComment` for issues and comments) and one
service, `MemoryHost`. `MemoryHost.get` reads the host and `MemoryHost.update(step)` takes one step on it. A step that fails changes
nothing. The controls live on `/memory` and use `MemoryHost`. The service's value
holds nothing a program can call, so a forged key string or a walk of the context gets a value with no member, and a write to the
context's map changes only what the lookups after it give, never the host; only `/memory`'s functions
open it, and they reach only this memory host, never a real one. A program that imports `/memory` holds them: that entry point is the test
tool, and oxlint refuses that import, and any import of `MemoryHost.ts`, outside test, test support, `*Test.ts` and fixture files (the
root `.oxlintrc.json`). It answers every change request exactly as held
and gives an empty list for a repository it holds nothing for. It offers every kind of write: `MemoryHost.layer(host, values)` is a
`Layer<CodeHost | CommitWriter | CommentWriter | OpenWriter | CloseWriter | PostCheckWriter | MemoryHost>`.

For commits, each repository holds commits by id and branches. `hold` seeds a commit (its parents first), `point` moves, makes or removes a
branch as a person's push would, with no lease, and `trouble` makes the next commit writes fail: `HostUnavailable`, `HostRefused`,
`HostUnreadable`, or `Unclear({ applies })`, which fails `WriteMayHaveApplied` and keeps the commit only if `applies`. A write the rule refuses gives its own
failure even then, since the host answered that clearly. `clear` makes writes answer again. A new commit's id is the 40-hex text of how many
commits the host has made, skipping any id it already holds.

For issues, `file` holds a whole `Issue` as a person files one (`BadHost` `held` when its id is held), and `changeIssue` replaces a held
one as a person edits it, its update time and all (`BadHost` `not held` when it is not). A posted comment changes no issue's update time.
The issue reads give a held issue by its id, and a page of the repository's held issues the filter passes, by update time; `fail` and
`answer` take `"issue"` and `"issues"`.

For comments, `comment` posts by the rule: the target is held as the kind it names, in its
repository, else `HostRefused` (`kind` or `missing`). Issues and change requests are two number lists here, as on some hosts. The comments are kept in the order
posted, each by the host's account at the clock's time, with an id one past the largest held, and a link under `https://memory.invalid/`.
`addComment` holds a comment as a person posts one, by anyone at any time (`BadHost` `held` for a held id, `not held` for a target not
held as its kind), and `changeComment` edits one (`BadHost` `not held` when no comment of that id is on that target). The comment read gives
the held comments on the repository's issues the filter passes, by update time; `fail` and `answer` take `"issueComments"`. `trouble` and
`clear` take `"comment"` as they take `"commit"`, with the same meaning.

For change requests, `markMerged(id, commit)` simulates the host marking a Draft or Open request as Merged.
`trouble` and `clear` also take `"open"` and `"close"`.

For reviews, `addReview` appends an answer on a held change request and `dismissReview` removes one answer by its current zero-based
position. A reviewed commit can be from a fork or earlier in the request. For checks, `setCheck` replaces only the exact name on the held
repository commit. These steps use `update`, and a bad target or dismissal position leaves the host unchanged. Both reads give an empty
list for a held target without entries, or fail with `HostRefused` (`missing`) for an unheld target.

For host settings, `setHostSettings(host, repository, value)` seeds a complete copy for the exact repository path. Publish that
fixture with `update`. Both `get(Read.Read.hostSettings(repository))` and the direct synthetic `MemoryHost.hostSettings(repository)`
read the current value, or fail `HostRefused` (`missing`) when no settings are held. A failure set for `"hostSettings"` with `fail`
takes precedence in both reads.

For closing issues, `closes(host, id, issues)` sets what a held change request closes, replacing what it closed before, or fails `BadHost`
(`not held`) when the change request or one of the issues is not held. A merge closes nothing and a closed issue keeps its link: the memory
host holds the host's list, not the merge. A failure set for `"closingIssues"` with `fail` fails the read.

For tests that need changes over time, `/memory` also gives `MemoryHost.watch(read)`. Each consumption starts with the current answer,
then gives each different answer in order until the consumer stops or a read fails. It takes the same `Read` and uses the same settings
and `ReadError` as `CodeHost.get`. A host settings watch keeps the answer and failure out of its `codehost.watch` span. This is a memory-only
proof, not a watch on the root `CodeHost` service or the GitHub adapter. The `/test` entry point gives `watches` and `WATCH_LAWS` for runners that
can supply a watch and deterministic host changes.

For access grants, `Host.access` is plain data: the repositories it is installed on (exact text), the account every grant acts as, what each
grant opens (none for exactly what was asked), its own time for a grant, and the trouble grants fail with now. `install`, `grantAs`,
`failGrants` and `answerGrants` change it, and `give` is its rule, pure: a trouble set fails first, a path it is not installed on is
`HostRefused` (`letter_case` when it is installed in another letter case, as GitHub answers, else `missing`), else the grant opens the asked repository until its own time is up. Each grant's secret is `memory-access-grant-` and 64 bits
from Effect's `Random`, so no two grants share one, and `access.handed` keeps every secret handed out, a grant the core refused after the host answered
included (`handOut`). `access.revoked` keeps every secret it was asked to revoke, in order, a second revoke of one secret twice (`revoke`);
its revoke never fails. `MemoryHost.grants(grantValues)` is a `Layer<AccessGrants, never, MemoryHost>` over the same host as `MemoryHost.layer`. No key
signs anything.

## The laws every adapter passes

```ts
import * as CodeHostTest from "@kalfa/codehost/test";

CodeHostTest.suite("my host", { host, change, fail }, { runs: 100, timeout: 60_000 });
```

`/test` loads `@effect/vitest`, which is an optional peer. A `Subject` says how to make a host that holds some change requests, how the host
changes one as a person would, and how one kind of read is made to fail. The suite (C1 to C7) reads one change request and a list, the limit,
filters, failures, a change and the span, on every class of change request.

```ts
CodeHostTest.hostCommits("my host", { host, branch, commit, point, trouble }, { runs: 100, timeout: 60_000 });
```

A `CommitSubject` says how to make a host from a `Seed` (repositories of commits and branches), how to read a branch and a commit back as a
test reads the host, how a person moves a branch, and how the next commit writes fail (a `Trouble`). The suite (H1 to H11) makes commits of
every kind of edit, holds the lease on stale and new branches, refuses each path git refuses, names the earlier rule when an ask breaks two,
and checks host failures, an unclear write and its retry, and the span, and that the host's commit writer is frozen. `Seed`, `Held` and `Trouble` are plain types of `/test`, so a runner
needs no `/memory`.

```ts
CodeHostTest.comments("my host", { host, comments, trouble }, { runs: 100, timeout: 60_000 });
```

A `CommentSubject` says how to make a host from a `CommentSeed` (change requests and issues), how to read its comments back as a test reads
the host (`HeldComment`), and how the next comment writes fail. The suite (W1 to W7) comments every kind of text on a change request of each
state, an issue, and the same number held as the other kind in a look-alike repository; posts the same text twice; is refused on a target
held as the other kind, only in another repository, or nowhere; and checks host failures, an unclear comment, and the span, and that the
host's comment writer is frozen (W7). The suites write
to one tally: `lawsRun(name)` names every law of each that ran under that name.

The change request write suite takes a `ChangeRequestSubject` with seeded branches, requests and issues,
plus ways to read branches and comments and set write trouble. Its law IDs are in `CHANGE_REQUEST_LAWS`.

```ts
CodeHostTest.changeRequests("my host", { host, branch, comments, trouble }, { runs: 100, timeout: 60_000 });
```

```ts
CodeHostTest.accessGrants("my host", { host, fail, secrets, revoked }, { runs: 100, timeout: 60_000 });
```

A `GrantSubject` says how to make a host from a `GrantSeed` (the repositories it gives grants for, the account, what it opens and its own
time) with the grant settings, how the next grants fail (a `GrantTrouble`), every secret the host handed out, a refused grant's included, and
every secret it revoked. The suite (N0 to N7 and N9) reads what the host gives from its
`AccessGrants` service and holds it (N0), grants asks of one action, several and all eight with exactly what the host gives, refuses
answers wider than what it gives and narrower than the ask, holds the expiry and `opens` at its edge, checks host failures, keeps every secret out of every
span, log line, error and text, as plain text, JSON, base64, base64url, hex or percent-encoded, checks the span, and holds that each refused
answer, and no grant, is revoked once with the very secret handed out (N9). Each ask carries a proof of the suite's own stand-in key, `{ object, actions: gives }`, so a
runner needs no Permissions. It writes to the same tally.

```ts
CodeHostTest.reviewChecks("my host", { host, addReview, dismissReview, setCheck, fail }, { runs: 100, timeout: 5_000 });
```

A `ReviewCheckSubject` seeds held requests and repository commits, then adds or dismisses reviews, sets checks, and injects read faults.
The suite reads only through `CodeHost` and records `REVIEW_CHECK_LAWS` (RC1 to RC6) in `lawsRun(name)`.

`CodeHostTest.postChecks(name, { host, stored, trouble }, options)` seeds held repository commits, inspects raw check rows and
injects post trouble. Its shared laws appear as `POST_CHECK_LAWS` in `lawsRun(name)`.

`CodeHostTest.issueReads(name, { host, change, fail }, options)` takes an `IssueSubject`: a host holding some issues, a person's edit, and
a failure set on `"issue"` or `"issues"`. The suite (I1 to I8) reads every class of issue back, holds each page to the limit, its order, its
repository and the filter, runs the whole loop and a catch-up from every kind of start point, edits issues between pages, never fails
`TooMany`, and checks failures and the span. `ISSUE_LAWS` names them in `lawsRun(name)`.

`CodeHostTest.issueComments(name, { host, change, fail }, options)` takes an `IssueCommentSubject`: a host holding issues, change requests
and comments on both (an `IssueCommentHeld`), a person posting or editing a comment, and a failure set on the comment read. The suite (IC1
to IC7) holds each page to the limit, its order, the asked repository and the filter, never lets a change request's comment through, runs
the whole loop and a catch-up, changes comments between pages, never fails `TooMany`, and checks failures and the span.
`ISSUE_COMMENT_LAWS` names them in `lawsRun(name)`.

`CodeHostTest.hostSettings(name, { host, set, fail }, options)` checks exact repository reads and replacement, injected
failures and recovery, and the payload-free `codehost.get` span. Memory and synthetic GitHub both run these laws through
`CodeHost.get`. `HOST_SETTINGS_LAWS` names the shared laws in `lawsRun(name)`.

`CodeHostTest.closingIssues(name, { host, close, fail }, options)` seeds a `ClosingSeed` (the repository asked, change requests, issues and
what each closes), changes what one closes as a person would, and fails the read. Its laws (CI1 to CI6) hold the whole answer for every
filter, an issue of another repository with the same number, edits between reads, the limit on both counts, host failures and the span.
`CLOSING_LAWS` names them in `lawsRun(name)`.

## On GitHub

`@kalfa/codehost/github` is Code hosting over `@kalfa/github`'s client. A caller's code does not change: the same reads, the same host
commit, the same comment, the same errors. It gives access grants, and the same reads, commits and comments sent with one grant's secret.

```ts
import * as CodeHostGitHub from "@kalfa/codehost/github";

CodeHostGitHub.layer(values); // Layer<CodeHost | CommitWriter | CommentWriter, never, GitHub.GitHub>
CodeHostGitHub.grants(grantValues); // Layer<AccessGrants, never, GitHub.GitHub>, over a service logged in as the App
CodeHostGitHub.granted(grant, values); // Layer<CodeHost | CommitWriter | CommentWriter, never, GitHub.GitHub>, sent with the grant's secret
```

- **The login is the service's.** The layer needs a `GitHub` service and sends every call with its own login, so a person's token, an App's
  installation or `@kalfa/github/test`'s fake all work. The entry point exports `layer`, `grants` and `granted`, and nothing else: no
  route, Schema or error of the client's leaves it.
- **Reviews** page through `GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews`. Only `APPROVED` and `CHANGES_REQUESTED`
  count, in the order GitHub sends them and at the commit actually reviewed. An answer without a usable reviewer or commit
  is `HostUnreadable`, not a dropped review.
- **Checks** page through `GET /repos/{owner}/{repo}/commits/{ref}/status` and then
  `GET /repos/{owner}/{repo}/commits/{ref}/check-runs` with `filter=all`. Every status page and run must match the asked
  commit. Pending runs, `action_required`, and pending statuses are `Pending`; success is `Passed`; failure, timeout, and
  legacy status errors are `Failed`. Neutral, skipped, canceled, and stale runs are `None`. Unknown verdicts fail the read.
- **Bounds and newest checks.** All three routes follow GitHub's links and ask for 100 rows a page.
  `codehost.list.most` counts surviving answers or check candidates across both check routes before folding by exact name.
  Paging stops at one over the bound and the read fails `TooMany`. Check order uses a status's update time, a completed run's
  completion time, or an unfinished run's start time. If the newest could have different states, because times are missing or tied,
  the read fails `HostUnreadable`. Equal states among all possible newest candidates still give a known answer. GitHub can cap the
  suites it exposes even with `filter=all`; separate pages and routes are not an atomic view.
- **Host settings** use one `GET /repos/{owner}/{repo}` with the existing login or the supplied grant that opens `read`
  on that exact path. GitHub [lists Metadata (read) for the endpoint](https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28#get-a-repository)
  and separately says that viewing merge-related settings requires `contents:read` and `contents:write`. The response schema
  requires the default branch but does not promise the five booleans. A 200 with any missing or invalid field is `HostUnreadable`,
  not a permission refusal or a partial answer. The adapter does not infer why a field was missing, fill defaults or ask for more access.
  Other failures use the usual read errors.
- **A one read** is `GET /repos/{owner}/{repo}/pulls/{pull_number}`. GitHub's 404 is none, so an issue's number reads as none too.
- **A list read** pages through `GET /repos/{owner}/{repo}/pulls`, 100 a page, GitHub's largest. GitHub's `state` query is `open` when the
  filter names only `Draft` and `Open`, `closed` when it names only `Merged` and `Closed`, and `all` otherwise. The rest of the filter, drafts
  and the source branch, is checked on this side. Paging stops once one change request past `codehost.list.most` passes the filter, so a long
  list asks no more pages than it needs before it fails `TooMany`.
- **An issue read** is `GET /repos/{owner}/{repo}/issues/{issue_number}`. GitHub's 404 and 410 are none, and so is an answer with the
  `pull_request` key (a pull request's number), of another number, or whose `repository_url` names another repository (letter case aside, under github.com's API or a GitHub Enterprise `/api/v3`):
  GitHub followed an issue moved away.
- **A page of issues** reads `GET /repos/{owner}/{repo}/issues` with `sort=updated`, `direction=asc` and `per_page=100`, `since` one second
  before where the page starts (GitHub's description says "after"; asking early is right either way), `state` from the filter's states,
  `labels` when no label name holds a comma, and `milestone` by number. Pull requests come back in the same list and are dropped here; labels
  are checked again by exact text, since GitHub's filter ignores letter case. After each GitHub page it asks page 1 again from the newest
  time seen, remembering the numbers of that second (keyset paging), so an issue edited during the read, which moves to the end, shifts no
  other one out of sight. It follows page numbers only while one second fills a whole GitHub page; each request goes through `GitHub.call`.
  It stops at one issue past `codehost.list.most`, or at a short GitHub page.
- **What it reads of an issue:** its number, title, state, `state_reason`, labels (text or an object's `name`), milestone, assignees and
  times. A closed issue's `state_reason` of `null`, none or `completed` is `Completed`, `not_planned` is `NotPlanned` and `duplicate` is
  `Duplicate`; any other word on a closed issue (`reopened`, or one GitHub adds later), a closed issue with no `closed_at`, or a label with no
  name is `HostUnreadable`. Both issue reads need `read` under a grant.
- **A page of a repository's issue comments** reads `GET /repos/{owner}/{repo}/issues/comments` with `sort=updated`, `direction=asc`,
  `per_page=100` and `since` one second early, by the same keyset loop as issues. **One issue's** reads
  `GET /repos/{owner}/{repo}/issues/{issue_number}/comments` with `per_page=100` and `since` one second early, every page, since that list
  takes no sort and is in id order. An edit moves no comment past another there, but a comment edited past `since` during the read joins
  the list and shifts the rest down a place, so a page edge can give one twice: it keeps one per id, the newest, and sorts them here. A 404 or 410 there is no comments. GitHub lists pull
  request conversation comments in both: a row whose `html_url` names `/pull/{n}` is dropped, `/issues/{n}` is an issue's, and either must
  match `issue_url`'s number, else `HostUnreadable`, as is a row with no `body` or a blank one. `user: null` and the `ghost` login are the
  ghost. The read needs `read` under a grant.
- **Closing issues** are on GitHub's GraphQL only, as `PullRequest.closingIssuesReferences`: the issues a description names with a closing
  word and the ones a person linked. The read pages the same pull list, each row with its `node_id`, and stops one past the limit; past it, it
  sends no GraphQL and the core fails `TooMany`. Else it asks `nodes(ids:)` for 100 pull requests a call, 25 references each, and asks
  `node(id:)` again, 100 at a time, for a pull request with more, until done or past the limit. Each answer node is matched to its row by id,
  in any order. An issue of the pull request's own repository, told by GitHub's repository id, carries the asked path; any other carries
  GitHub's `nameWithOwner`. Any `null` in the answer (a pull request, its list, an issue), a node that is not one asked, a next page with no
  cursor, and an `errors` envelope are `HostUnreadable`. Under `granted`, GraphQL goes with the grant's secret too, and the read needs `read`.
  Both documents are checked against GitHub's pinned schema in `@kalfa/github`.
- **What it reads of a pull request:** its number, state, `draft`, `merged_at`, `merge_commit_sha`, title, body, author, and the branch, newest
  commit and repository of its head and base. The id is the path asked, never GitHub's spelling. A pull from the repository itself, told by
  GitHub's numeric repository id, has the asked path as its source; a fork's has GitHub's `full_name`. A `null` body is the empty description,
  a `null` `head.repo` (a deleted fork) is a source whose repository is none, and a `null` `user`, or GitHub's `ghost` stand-in, the ghost.
  The result is decoded by the core's own Schemas, so every check of a branch name, commit id and path runs.

| GitHub | Change request |
|---|---|
| `open`, not merged, `draft: true` | `Draft` |
| `open`, not merged, `draft: false` or no `draft` key | `Open` |
| `closed`, `merged_at` null | `Closed` (a closed draft too; a `merge_commit_sha` alone is GitHub's test merge) |
| `closed`, `merged_at` set | `Merged`, merged as `merge_commit_sha` |
| `open`, `merged_at` set | `HostUnreadable`: GitHub never sends it |

| Client failure | Code hosting error |
|---|---|
| `RateLimited`, `ServerError` (5xx), `Unavailable` | `HostUnavailable` |
| `ClientError` 401 | `HostRefused` `login` |
| `ClientError` 404 | none on the one read, `HostRefused` `missing` on a list (a missing repository and a hidden one look the same) |
| `ClientError` 410 | `HostRefused` `missing` |
| any other `ClientError` | `HostRefused` `denied` |
| `Undecodable` answer | `HostUnreadable` |
| `Undecodable` input (a token no header can carry) | `HostRefused` `login` |
| `LoginFailed` (the login's token could not be asked again) over a `ServerError` or `Unavailable` | `HostUnavailable` |
| `LoginFailed` over any other cause (a key that cannot sign, a refused key or App id) | `HostRefused` `login` |

**What is gone.** A pull request whose fork was deleted (`head.repo: null`) is read with a source whose repository is none, and the branch
name GitHub still sends. One whose author was deleted is read by the ghost, whether GitHub says `user: null` or names its `ghost` stand-in
account: both give the same change request. Only the exact login `ghost` is the stand-in; `ghost-7` is an account. A list that holds
either is given whole. The `github.call` child span of `codehost.get` holds
`http.response.status_code` and `kalfa.github.operation`.

**A comment** is GitHub's one comment route, `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` with `{ body: text }`, since every
pull request is an issue on GitHub. GitHub keeps issues and pull requests in one number list, so the layer first checks the target is the
kind it names: `GET /repos/{owner}/{repo}/pulls/{pull_number}` for a change request, `GET /repos/{owner}/{repo}/issues/{issue_number}` for
an issue. An issue answer with `pull_request` is `HostRefused` `kind`, and an answer of another number (a transfer GitHub followed) is
`HostRefused` `moved`; nothing is posted. The pulls route answers 404 for an issue's number as for nothing at all, so after that 404 the
check reads the issues route: an issue of the same number there is `kind`, anything else `missing`, each holding the 404 as its cause. The
check costs one more request (two on that refusal). The answer's `id` and `html_url` are the comment's id and link.

| Step | Client answer | Code hosting |
|---|---|---|
| check | 2xx, the same number, no `pull_request` on an issue | go on to post |
| check | 2xx with `pull_request` (asked an issue) | `HostRefused` `kind`, nothing posted |
| check | 2xx of another number | `HostRefused` `moved`, nothing posted |
| check of a change request | 404, then the issues route answers an issue of the same number | `HostRefused` `kind`, nothing posted |
| check of a change request | 404, then the issues route answers anything else, a 404 or a 410 | `HostRefused` `missing`, nothing posted |
| check | a rate limit, `ServerError`, `Unavailable` | `HostUnavailable` |
| check | `ClientError` 401, `Undecodable` input | `HostRefused` `login` |
| check | `ClientError` 404 (of an issue) or 410 | `HostRefused` `missing` |
| check | any other `ClientError` | `HostRefused` `denied` |
| check | `Undecodable` answer | `HostUnreadable` |
| post | 201 that reads as a `Comment` | the comment |
| post | a rate limit; `Unavailable` that never left | `HostUnavailable` |
| post | `ClientError` 401, `Undecodable` input | `HostRefused` `login` |
| post | any other `ClientError` (403 locked, 404, 410, 422 blank or too long) | `HostRefused` `denied` |
| check or post | `LoginFailed`: nothing was sent, so as on a read | `HostUnavailable` or `HostRefused` `login` |
| post | `ServerError` (5xx); `Unavailable` that left; `Undecodable` answer; a 201 whose `id` or `html_url` is no comment's | `WriteMayHaveApplied` |

**A host commit** follows the rule of `HostCommit` with GitHub's Git Data routes. For a branch it is on (`OnBranch`), in order:

1. `GET /repos/{owner}/{repo}/git/commits/{parent}`: the parent is a commit of this repository, and its root folder. A 404 is
   `NoSuchCommit`.
2. `GET /repos/{owner}/{repo}/git/trees/{sha}`: the root, and each folder along each changed path, each read once and whole.
3. Git's own edit check (`CommitEdit.check`) over what those folders hold: `NotAFile`, then `PathInTheWay`. Nothing is written yet. A
   submodule (`160000`) is no file, as a link and a folder are not.
4. `POST /repos/{owner}/{repo}/git/blobs`: each new content, as base64, so any bytes survive.
5. `POST /repos/{owner}/{repo}/git/trees`: each changed folder, deepest first, with its whole entry list. It never sends `base_tree` or a
   `null` sha: a removed file is left out, and a folder left with no entry is left out of the one above it. A folder whose entries are the
   ones read keeps its id and is not posted, so an edit that changes no file gives the parent's root back: `NoChange`, and nothing more is
   sent.
6. `POST /repos/{owner}/{repo}/git/commits` with the message, the root folder and `parents: [parent]`. No author or committer: GitHub makes
   the commit as the token's account, at its own clock.
7. `GET /repos/{owner}/{repo}/git/ref/heads/{branch}`, the lease read, the last request before the write. A 404 or another commit is
   `RefMoved`, and nothing moves.
8. `PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}` with `{ sha, force: false }`. `force` can only be false, by type.

For a new branch (`NewBranch`), steps 7 and 8 are `GET /repos/{owner}/{repo}/git/matching-refs/heads/{first part}`, every page, then
`POST /repos/{owner}/{repo}/git/refs`. Of the refs that answer, the branch itself is `RefMoved`, and the first by code points that is a
folder of it or below it is `RefInTheWay`; a name that only starts with the same text (`bx` beside `b`) is no folder of it. `{ref}` is sent
as `encodeURIComponent` writes it, slashes included, as Octokit does.

**The race that stays.** GitHub's REST API has no compare-and-swap on a ref, so the lease is a read and then the write. In the one round
trip between them, a person who moves the branch *back* to an ancestor of the parent loses that move, since the PATCH is then a
fast-forward. A move anywhere else is refused: GitHub answers 422 "not a fast forward", the branch is read again, and the write fails
`RefMoved`. GitHub's GraphQL `updateRefs` takes the commit a ref must be at, and would close this window. It waits on GraphQL in
`@kalfa/github` (https://github.com/kamp-us/tea-fabrika/issues/1952), then on the ticket that moves the ref step to it
(https://github.com/kamp-us/tea-fabrika/issues/2824).

| Step | Client answer | Code hosting |
|---|---|---|
| any | a rate limit | `HostUnavailable` |
| parent read | 404 | `NoSuchCommit` |
| branch read | 404 | `RefMoved` |
| any | `ClientError` 401, `Undecodable` input | `HostRefused` `login` |
| a read | `ClientError` 404 or 410 | `HostRefused` `missing` |
| a read | any other `ClientError` | `HostRefused` `denied` |
| an object post | any other `ClientError` (404 included: GitHub's answer for a workflow file) | `HostRefused` `denied` |
| a read or an object post | `ServerError` (5xx), `Unavailable` | `HostUnavailable` |
| a read or an object post | `Undecodable` answer, or an answer this side refuses | `HostUnreadable` |
| ref write | 422, read again | `RefMoved` or `RefInTheWay` when the read says so, else `HostRefused` `denied` (a rule or a protection) |
| ref write, read again after a 422 | an answer it cannot read | `HostUnreadable` |
| ref write | any other `ClientError` | `HostRefused` `denied` |
| ref write | `ServerError`; `Unavailable` that left; `Undecodable` answer; an answer at another commit | `WriteMayHaveApplied` |
| any | `LoginFailed`: nothing was sent | `HostUnavailable` or `HostRefused` `login`, as on a read |
| commit post or ref write | a 4xx for a file under `.github/workflows/`, with no `workflows` permission | `HostRefused` `denied`, never `missing`, nothing moved |

A failure before the ref write changes nothing anyone can reach, so it is never `WriteMayHaveApplied`: a blob, folder or commit no ref
points at is invisible, and a retry makes the same blobs and folders again. An answer it cannot read before the ref write, or
one about something else, is `HostUnreadable`: nothing moved, and a retry gets the same answer. An answer this side refuses is a folder
GitHub cut (`truncated`), an entry of a mode git does not write or a name with a `/`, an id that is not 40 hex (a sha256 repository), a
branch name git refuses, or an answer about another commit or ref.

**Every error holds its cause.** An error the layer makes from a failure of the client, on a read, a commit or a comment, holds that very
`GitHubError` or `RateLimited` as its hidden cause (`Redacted.value(error.cause)`); one made from an answer the core's words refuse holds
its `SchemaError`. JSON writes `"<redacted>"` for it, and no span or render shows it, so GitHub's text and the caller's input never leave
the process. A guard of the core (another id, a filter it fails, a check's first answer of another number or kind) has no failure under it and
no cause.

### Open, close and post checks on GitHub

The default and granted layers both supply the change request and check writers. An `open` grant can look up
live pull requests for one exact source, not read the repository broadly. Closing an already closed request
can still post a note. A failed note after updating the pull returns `WriteMayHaveApplied`.

Posting a check finds the exact name on the exact commit and updates that run, or creates it if absent. A
writer runs one lookup and write at a time. If the answer is uncertain, read the check before trying again.
Separate writer layers do not share that ordering. A confirmed post answers with the run GitHub returned.
A separate combined read can still return `HostUnreadable` if an untimed run and a legacy status share a
name, disagree, and GitHub cannot establish which is newer.

### Access grants on GitHub

`grants` needs a `GitHub` service logged in as the App (`GitHub.Login.App` or `GitHub.Login.Installation`): a plain token cannot sign as the
App, and the first grant over one dies. Each ask sends three requests, in order, and a fourth when nobody will hold the token:

1. `GET /repos/{owner}/{repo}/installation`, as the App: the installation's id and the App's slug. A 404 is `HostRefused` `missing`.
2. `POST /app/installations/{installation_id}/access_tokens`, as the App (`@kalfa/github/AccessToken`), with the repository's name alone and
   the permissions the asked actions need.
3. `GET /users/<app_slug>[bot]`, with the new token: the account the grant acts as.
4. `DELETE /installation/token`, with the new token, only when the core refused the answer or a step after the token failed: GitHub ends
   the token (204). Its 401 means GitHub takes the token no more, which counts as ended; any other failure reads as a read's does and leaves
   the grant's error as it was.

What each action needs of GitHub, by GitHub's own permission names (a `write` includes the `read`):

| Action | GitHub permissions |
|---|---|
| `read` | `contents`, `pull_requests`, `issues`, `checks`, `statuses`: read |
| `push` | `contents`: write |
| `open`, `close` | `pull_requests`: write |
| `postCheck` | `checks`, `statuses`: write |
| `comment` | `issues`: write |
| `putRefRule`, `putHostSettings` | `administration`: write |

`contents: write` does not open `.github/workflows/`: GitHub asks an App's token for `workflows: write` there, which no action names. So
on GitHub, `push` reaches every file but those, and a commit that changes one is refused (`HostRefused` `denied`, nothing moved).

What `grants` gives for an ask (`grants.gives`) is every action the ask's permissions cover, and the grant opens what GitHub's answer really
opens, never the ask. So three kinds of ask give more than they name, and the app's check must allow all of it:

| The ask holds | GitHub also gives | The app must be allowed |
|---|---|---|
| `open` or `close`, not both | the other | both |
| `putRefRule` or `putHostSettings`, not both | the other | both |
| `push`, `open` or `close`, `comment` and `postCheck`, without `read` | `read` | `read` too |

| GitHub answers | The grant |
|---|---|
| `token` | the secret, Redacted from the first read |
| `expires_at` | the host's expiry (the core takes the sooner of it and `codehost.grant.lasts`) |
| `permissions`, less `metadata: read` | the actions, by the table above |
| `permissions` absent, not a record of GitHub's levels, or a permission no action names | `HostUnreadable`, nothing given |
| `repositories` | each `full_name`, as GitHub wrote it; the core refuses any list but the asked path alone |
| one `full_name` that is the asked path but for letter case | `HostRefused` `letter_case`: Code hosting's paths are exact text |
| no `repositories`, `repository_selection: "all"` | `"all"`, which the core refuses |
| no `repositories`, any other selection | `HostUnreadable` |
| the bot user's `id` and `login` | the account |

A failure at any step reads as a read's does (the table above): a 404 (no installation) is `HostRefused` `missing`, a 422 (a permission
the installation lacks) and a 403 are `HostRefused` `denied`, and a 401 is `HostRefused` `login`; a rate limit, a 5xx and no answer are `HostUnavailable`; an unreadable answer is `HostUnreadable`. A token
answer whose token does not read keeps only its message under it, since the failure under it holds the answer; one whose token reads but
whose other fields do not keeps the whole Schema failure, which never holds the token. A grant made but never received opens nothing, so a 5xx on the token route is
`HostUnavailable`, never `WriteMayHaveApplied`. A token this side never read stays live at GitHub until its hour ends, since it cannot be
revoked: a token answer whose token is not text. A token answer whose token reads but whose other fields do not is `HostUnreadable` as
before, and its token is revoked like a failure after the token step. An interrupt waits on the token request only, so a token GitHub made
is always read; an interrupt during the installation step stops it at once, and one during the steps after the token stops them and
revokes the token.

**`granted`** is `layer` sent with one grant's secret, on every request of a login route, pages included. A read needs `read` on its
repository and a host commit needs `push` (GitHub's `contents: write`). An issue comment needs `comment`, which covers the
issue lookup for that write. A change request comment needs both `read` and `comment`. Each is checked against the grant, exact text, at the instant it is asked: a grant that
does not open it fails `HostRefused` `grant`, one that has expired `HostRefused` `expired` (whatever was asked), and nothing is sent. A list read checks once, before its first page.

For a spent issue comment grant, `grants(settings, { exactComment: true })` takes only a single-action `comment` ask.
GitHub must return a 201 for the selected repository with `issues: write` and optional `metadata: read` as the complete
permission map. A token that fails this check is revoked before the caller receives a grant.

**The shared grant laws on GitHub.** `Grants.test.ts` runs the whole suite, N0 to N7 and N9, on `grants` over a fake GitHub, and P1 pins
`grants.gives` to the test's own copy of the table above. P6 holds the fourth request: sent with the very token, once, on a refusal and on each
failure after the token step, never before it, and a failed revoke leaves the error as it was.

**The shared commit laws on GitHub.** `Commit.test.ts` runs H1 to H11 on `layer` over a fake Git Data API
(`GitData.test-support.ts`), which holds blobs, folders, commits and refs per repository, gives a blob or folder one id per content as
GitHub does, and refuses a PATCH that is not a fast-forward. GC1 to GC10 pin what a commit sends and how each step fails, a refused
workflow file among them.

No law reads the real GitHub here: CI's test legs carry no token. The owner's try, `CodeHostGitHub.try.integration.test.ts`, asks three
grants and makes commits on a throwaway branch with the GitHub App's key, then deletes the branch. It skips with no key set, and nothing
in CI runs it. From the repo root:

```sh
KALFA_TRY_APP_ID=<the App's id> \
KALFA_TRY_APP_KEY="$(cat <path to the App's PKCS#8 key file>)" \
KALFA_TRY_REPOSITORY=kamp-us/tea-fabrika \
  pnpm exec vitest run kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts
```

It writes one JSON summary with Vitest's `annotate`: actions, outcomes, commit ids, branch and file names, the account name and true or
false, and never a token, a key or an expiry time.
