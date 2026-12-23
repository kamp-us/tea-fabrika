import { ChangeRequest, Errors, HostCommit, Read, Write } from "@kalfa/codehost";
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Edit } from "@kalfa/git/Repository";
import type { TreeId } from "@kalfa/git/Tree";
import type { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, type Transaction } from "@kalfa/ledger";
import { Array, Effect, Equal, Match, Option, Redacted, Result, Schema } from "effect";

import { type AcceptedEdit, AcceptedEdits, startIn } from "./AcceptedEdits.ts";
import { readersOf } from "./Access.ts";
import { BranchHosts, type CleanupHosts } from "./BranchHosts.ts";
import {
  type Binding as Attempt,
  BranchRefused,
  BranchWrites,
  permission,
  standing,
} from "./BranchWrites.ts";
import { ChangeHosts, type CommitView, type TakeError } from "./ChangeHosts.ts";
import { commitDates } from "./CommitDates.ts";
import { waiting } from "./Pause.ts";
import {
  Answer,
  append,
  type Asked,
  Cause,
  claimedBy,
  commitsOf,
  confirmed,
  get,
  issuerOf,
  keyOf,
  ownerOf,
  publishesOf,
  pushedTo,
  requestsOf,
  type Row,
} from "./PublicationLedger.ts";
import { digest } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

const from = { job: Schema.NonEmptyString, turn: Schema.NonEmptyString, target: Ref.BranchName };
/** One accepted request of the change writer. It names the commits of an accepted edit, and never holds a file. A propose with no commits only opens the change, on
 * the commit the branch is at: one an earlier try left there, or one a person pushed, whose branch this process then takes over. */
const Ask = Schema.TaggedUnion({
  propose: {
    ...from,
    base: CommitId,
    /** Left out, it is the first line with words of the first commit's message, or the branch's name when there are no commits. */
    title: Schema.optionalKey(Schema.NonEmptyString),
    description: Schema.String,
    commits: Schema.Array(CommitId),
  },
  push: {
    ...from,
    change: ChangeRequest.ChangeNumber,
    parent: CommitId,
    commits: Schema.NonEmptyArray(CommitId),
  },
});
type Ask = typeof Ask.Type;
type Propose = Extract<Ask, { readonly _tag: "propose" }>;
type Why = Extract<Answer, { readonly _tag: "refused" }>["why"];
type Binding = Omit<Attempt, "attempt">;

/** Nobody can say yet what the host did. The caller waits, then calls again with the same ask. */
export class Pending extends Schema.TaggedError<Pending>()("Pending", {
  cause: Schema.optional(Hidden.Cause),
}) {}
/** The publish ends here with this answer. It never leaves this file. */
class Ended extends Schema.TaggedError<Ended>()("Ended", {
  answer: Answer,
  why: Schema.NullOr(Cause),
}) {}

const wait = (cause: unknown) => new Pending({ cause: Redacted.make(cause) });
/** The most characters of a path that a row keeps, so that a refusal always fits in one. Linux opens no longer path. */
const longest = 4096;
/** `error` is what stopped it, when something other than our own rows did. It is saved, and not answered. */
const refuse = (
  why: Why,
  head: CommitId | null,
  error?: { readonly _tag: string; readonly path?: string },
) => {
  const path = error?.path ?? null;
  return new Ended({
    answer: Answer.cases.refused.make({ why, head }),
    why: error ? { tag: error._tag, path: path && path.length > longest ? null : path } : null,
  });
};
const movedTo = (
  expected: Option.Option<CommitId>,
  found: Option.Option<CommitId>,
  head: CommitId | null,
) =>
  new Ended({
    answer: Answer.cases.moved.make({
      expected: Option.getOrNull(expected),
      found: Option.getOrNull(found),
      head,
    }),
    why: null,
  });

/** Runs one step on the Ledger. A step that fails after an append keeps it, so each step checks first. */
const commit = <A, E>(step: (tx: Transaction) => Result.Result<A, E>) =>
  Ledger.use((log) => log.transaction<Result.Result<A, E>>(step)).pipe(
    Effect.flatMap(Effect.fromResult),
    Effect.mapError((error) => (Schema.is(Ended)(error) ? error : wait(error))),
  );

/** One request on its way: who asks, what for, and the names of its saved rows. */
interface Run {
  readonly b: Binding;
  readonly ask: Ask;
  readonly content: string;
  readonly claim: EntryId;
  readonly owner: EntryId;
}
const placeOf = ({ project, repository, branch, name, id }: Binding) => ({
  project,
  repository,
  branch,
  name,
  id,
});
const rowOf = ({ b }: Run) => ({ ...placeOf(b), request: b.request });
const save = (run: Run, row: Row, ...at: readonly number[]) =>
  commit((tx) => append(tx, keyOf(row._tag, run.owner, ...at), row));

/** The branch is ours to move, or nobody's yet, and every sender may still push it. A held process may come back, so it waits. */
const admit = (tx: Transaction, { b, claim }: Run) =>
  Result.gen(function* () {
    const attempt = { ...b, attempt: b.request };
    if ((yield* standing(tx, attempt)) === "held") return yield* Result.fail(new Pending({}));
    const claimed = yield* get(tx, "claimed", claim);
    if (Option.exists(claimed, ({ _tag, ...holder }) => !Equal.equals(holder, placeOf(b))))
      return Option.none();
    const { proof } = yield* permission(tx, attempt, b.repository, b.branch);
    return Result.isSuccess(proof) ? Option.some(Option.isSome(claimed)) : Option.none();
  });

/** Text that reads back as it was asked. Git stores another character for a lone surrogate, half of one. */
const isKept = Schema.is(
  HostCommit.Message.check(Schema.isPattern(/^\P{Cs}*$/u, { title: "no lone surrogate" })),
);

/** The verified edit this request names and where its commits start in it, or none. It is decided on saved rows alone. */
const namedIn = (tx: Transaction, { b, ask }: Run, edits: AcceptedEdits["Service"]) =>
  Result.gen(function* () {
    const { job, turn, commits } = ask;
    if (!Array.isReadonlyArrayNonEmpty(commits)) return Option.none<Named>();
    // The job a request names is only its sender's word. Who sent it is what our own inbox says.
    const issuer = yield* issuerOf(tx, b);
    if (Option.isNone(issuer)) return Option.none<Named>();
    const asked = { project: b.project, issuer: issuer.value, job, turn, commits };
    return Option.flatMap(yield* edits.find(tx, asked), (edit) =>
      Option.map(startIn(edit, commits), (from) => ({ edit, from })),
    );
  });
interface Named {
  readonly edit: AcceptedEdit;
  readonly from: number;
}

/** What a failed read of an accepted commit means. A lost one ends the request, since no later try finds it, and a Git that is down waits. */
const untaken = (head: CommitId | null) =>
  Match.typeTags<TakeError>()({
    Gone: (no) => refuse("gone", head, no),
    NeedsMode: (no) => refuse("mode", head, no),
    NotAFile: (no) => refuse("path", head, no),
    HostRefused: (no) => refuse("host", head, no),
    HostUnavailable: wait,
    HostUnreadable: wait,
  });

interface Step extends CommitView {
  readonly accepted: CommitId;
}
/** Each named commit seen from the one before it, once the branch holds the files the first one was made on. */
const stepsOf = Effect.fnUntraced(function* (
  { b, ask }: Run,
  { edit, from }: Named,
  start: CommitId,
  head: CommitId | null,
) {
  const { edit: view } = yield* ChangeHosts;
  // A new branch starts where the edit did, so only the whole edit fits on it.
  if (head === null && (from > 0 || start !== edit.parent)) return yield* refuse("stale", head);
  const [first, ...more] = edit.commits.slice(from);
  if (!first) return [];
  const steps: Step[] = [];
  let before = start;
  for (const { commit } of [first, ...more]) {
    const seen = yield* view(b.repository, before, commit).pipe(
      Effect.mapError((error) =>
        // The commit a push goes on is its sender's word until now, and is no part of the edit.
        Ask.guards.push(ask) && error._tag === "Gone" && error.commit === start
          ? refuse("host", head, { _tag: "NoSuchCommit" })
          : untaken(head)(error),
      ),
    );
    steps.push({ ...seen, accepted: commit });
    before = commit;
  }
  if (from === 0 && start === edit.parent) return steps;
  // The bot's commit has another id than the accepted one, so it is the files that must agree.
  const base =
    edit.commits[from - 1]?.tree ??
    (yield* view(b.repository, edit.parent, first.commit).pipe(Effect.mapError(untaken(head))))
      .from;
  return steps[0]?.from === base ? steps : yield* refuse("stale", head);
});

/** The first line with words, or none. */
const titleOf = (message: string) =>
  message
    .split(/[\r\n]+/u)
    .map((line) => line.trim())
    .find((line) => line !== "");

const sourceOf = ({ repository, branch }: Binding) =>
  new ChangeRequest.SourceBranch({ repository: Option.some(repository), name: branch });
/** Every change request of the branch, whatever its state. */
const changesOf = (b: Binding) =>
  ChangeHosts.use(({ host }) =>
    host.get(
      Read.Read.changeRequests(b.repository, new ChangeRequest.Filter({ source: sourceOf(b) })),
    ),
  );
const headOf = ({ repository, branch }: Pick<Binding, "repository" | "branch">) =>
  BranchHosts.use((hosts) => hosts.head(repository, branch));

type Change = ChangeRequest.ChangeRequest;
type ChangeNumber = typeof ChangeRequest.ChangeNumber.Type;
const idOf = ({ repository }: Binding, number: ChangeNumber) =>
  new ChangeRequest.ChangeRequestId({ repository, number });
const readChange = (b: Binding, number: ChangeNumber) =>
  ChangeHosts.use(({ host }) => host.get(Read.Read.changeRequest(idOf(b, number))));
/** The change of that number, once it is surely one of our branch. */
const ourChange = (
  b: Binding,
  number: ChangeNumber,
  found: Option.Option<Change>,
  head: CommitId,
) => {
  // No answer, or one about another change, says nothing of ours: a later read may.
  if (Option.isNone(found) || found.value.id.number !== number) return Effect.fail(new Pending({}));
  return Equal.equals(found.value.source, sourceOf(b))
    ? Effect.succeed(found.value)
    : Effect.fail(refuse("host", head, { _tag: "OtherBranch" }));
};
const isLive = Schema.is(Schema.Union([ChangeRequest.Open, ChangeRequest.Draft]));
/** A propose with the title its change gets. */
type Opening = Propose & { readonly title: string };
/** The change this propose asks for, when it is open and the only one the branch has. */
const askedChange = ([only, ...more]: readonly Change[], ask: Opening) =>
  more.length === 0 &&
  Schema.is(ChangeRequest.Open)(only) &&
  only.target === ask.target &&
  only.title === ask.title
    ? only
    : undefined;

/** Checks the whole request before the first write, its named commits included, then claims the branch and saves what each commit must hold. */
const accept = Effect.fnUntraced(function* (run: Run) {
  const { b, ask } = run;
  const start = Ask.match(ask, { propose: ({ base }) => base, push: ({ parent }) => parent });
  const last = yield* commit((tx) => confirmed(tx, placeOf(b)));
  // This writer's own commit. The one a takeover goes on from is a person's until the claim is saved, so no refusal here names it.
  let head = Ask.guards.push(ask) || last === start ? start : null;
  let branchIs: Asked["branchIs"] = "held";
  const edits = yield* AcceptedEdits;
  const { claimed, name } = yield* commit((tx) =>
    Result.gen(function* () {
      const admitted = yield* admit(tx, run);
      if (Option.isNone(admitted)) return yield* Result.fail(refuse("denied", head));
      const name = yield* namedIn(tx, run, edits);
      // One answer for every edit that may not be named, before anything else is asked, so it tells nothing about a commit.
      if (ask.commits.length && Option.isNone(name))
        return yield* Result.fail(refuse("edit", head));
      return { claimed: admitted.value, name: Option.getOrUndefined(name) };
    }),
  );
  // Nothing is sent yet, so a host that says no here ends the request instead of leaving it waiting.
  const asking = <A, E extends Errors.ReadError, R>(read: Effect.Effect<A, E, R>) =>
    read.pipe(
      Effect.mapError((error) =>
        Schema.is(Errors.HostRefused)(error) ? refuse("host", head, error) : wait(error),
      ),
    );
  const reading = Effect.suspend(() =>
    name ? stepsOf(run, name, start, head) : Effect.succeed<readonly Step[]>([]),
  );
  let steps: readonly Step[];
  let title: string | null = null;
  if (Ask.guards.propose(ask)) {
    // Such a change holds nothing, and its writer would claim a branch that others merge into.
    if (ask.target === b.branch) return yield* refuse("denied", head);
    const at = yield* asking(headOf(b));
    // Our own branch from a publish that stopped halfway is the place to go on, never a branch to make.
    const goesOn = claimed && (Option.isSome(at) || last !== null);
    // A branch a person pushed, with no writer yet. It is taken over at the exact commit they name, and at no other.
    const takesOver = !claimed && !name && Option.isSome(at);
    if ((goesOn || takesOver) && !Option.contains(at, start))
      return yield* movedTo(Option.some(start), at, last);
    if (goesOn) head = start;
    else if (!takesOver) branchIs = "new";
    if (!name && head === null && !takesOver) return yield* refuse("empty", head);
    const changes = yield* asking(changesOf(b));
    // Only a writer that claimed the branch before may find its own change on it.
    if (changes.length && !goesOn) return yield* refuse("exists", head);
    steps = yield* reading;
    title = ask.title ?? titleOf(steps[0]?.message ?? "") ?? b.branch;
    // That publish may have opened our change without an answer that named it. Then the open below finds it.
    if (changes.length && askedChange(changes, { ...ask, title })?.newest !== start)
      return yield* refuse("exists", head);
    // The title is compared after a read, so it must come back as it was asked.
    if (!isKept(title)) return yield* refuse("host", head, { _tag: "BadTitle" });
    // A mistyped target would use the branch up: once it is claimed, no other process may have it.
    if (takesOver) {
      const target = yield* asking(headOf({ repository: b.repository, branch: ask.target }));
      if (Option.isNone(target)) return yield* refuse("host", head, { _tag: "NoSuchBranch" });
    }
  } else {
    const change = yield* asking(readChange(b, ask.change));
    if (!isLive(yield* ourChange(b, ask.change, change, start)))
      return yield* refuse("host", start, { _tag: "EndedChange" });
    steps = yield* reading;
  }
  for (const { message, tree, from, check } of steps) {
    if (!isKept(message)) return yield* refuse("host", head, { _tag: "BadMessage" });
    if (tree === from) return yield* refuse("empty", head, { _tag: "NoChange" });
    yield* check.pipe(Effect.mapError(untaken(head)));
  }
  const asked: Asked = {
    _tag: "asked",
    ...rowOf(run),
    content: run.content,
    program: b.entry.name,
    version: b.entry.version,
    job: ask.job,
    turn: ask.turn,
    senders: readersOf(b.senders),
    target: ask.target,
    title,
    branchIs,
    parent: start,
    edit: name?.edit.edit ?? null,
    commits: steps.map(({ accepted, tree, message }) => ({ accepted, tree, message })),
  };
  yield* commit((tx) =>
    Result.gen(function* () {
      const still = yield* admit(tx, run);
      if (Option.isNone(still)) return yield* Result.fail(refuse("denied", head));
      // Nothing bounds the messages together, and a row that is too big once is too big on every try.
      yield* Result.mapError(append(tx, keyOf("asked", run.owner), asked), (error) =>
        error._tag === "TooBig" ? refuse("host", head, error) : error,
      );
      if (!still.value) yield* append(tx, run.claim, { _tag: "claimed", ...placeOf(b) });
    }),
  );
  return asked;
});

/** The commit one step must make, and where the branch is before it. */
interface Expected {
  readonly step: number;
  readonly at: Option.Option<CommitId>;
  readonly parent: CommitId;
  readonly tree: TreeId;
  readonly message: string;
}

/** Whether the step's commit is on the branch: ours, or none while nothing happened. Any other head ends the request. */
const find = Effect.fnUntraced(function* ({ b }: Run, want: Expected) {
  const found = yield* headOf(b).pipe(Effect.mapError(wait));
  if (Equal.equals(found, want.at)) return Option.none<CommitId>();
  const elsewhere = movedTo(want.at, found, Option.getOrNull(want.at));
  if (Option.isNone(found)) return yield* elsewhere;
  const made = yield* ChangeHosts.use((hosts) => hosts.commit(b.repository, found.value)).pipe(
    Effect.mapError(wait),
  );
  return made.parents.length === 1 &&
    made.parents[0] === want.parent &&
    made.tree === want.tree &&
    made.message === want.message
    ? found
    : yield* elsewhere;
});

const attemptOf = ({ owner }: Run, step: number, count: number) =>
  child(EntryName.make(["commit", step, count].join("-")), owner);
/** Tries are numbered from 1 with no gap. */
const nextTry = (tx: Transaction, stream: string, key: (count: number) => EntryId) => {
  let count = 1;
  while (Option.isSome(tx.get(stream, key(count)))) count++;
  return count;
};

/** `files` is run only when the look at the branch shows that the commit must be made, so one that landed needs no file any more. */
const land = Effect.fnUntraced(function* (
  run: Run,
  want: Expected,
  files: Effect.Effect<Edit, Ended | Pending, ChangeHosts>,
) {
  const { b } = run;
  const { step, parent } = want;
  const saved = yield* commit((tx) => get(tx, "settled", keyOf("settled", run.owner, step)));
  if (Option.isSome(saved)) return saved.value.commit;
  const settle = (id: CommitId, recovered: boolean) =>
    Effect.as(save(run, { _tag: "settled", ...rowOf(run), step, commit: id, recovered }, step), id);
  const count = yield* commit((tx) =>
    Result.succeed(nextTry(tx, "os/branch-writes", (n) => attemptOf(run, step, n))),
  );
  if (count > 1) {
    const ours = yield* find(run, want);
    if (Option.isSome(ours)) return yield* settle(ours.value, true);
    // An earlier try may still land, and only an exact lease makes one of the two lose.
    if ((yield* ChangeHosts).lease === "loose") return yield* new Pending({});
  }
  const head = Option.getOrNull(want.at);
  const changes = yield* files;
  const on = Option.match(want.at, {
    onNone: () => new HostCommit.NewBranch({ branch: b.branch, parent }),
    onSome: () => new HostCommit.OnBranch({ branch: b.branch, parent }),
  });
  const wrote = yield* Effect.result(
    BranchWrites.bind({ ...b, attempt: attemptOf(run, step, count) }).commit({
      repository: b.repository,
      on,
      message: want.message,
      changes,
    }),
  );
  if (Result.isSuccess(wrote)) return yield* settle(wrote.success, false);
  return yield* Match.valueTags(wrote.failure, {
    // Whoever moved the branch may be our own slow first try.
    RefMoved: () =>
      find(run, want).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(wait(wrote.failure)),
            onSome: (id) => settle(id, true),
          }),
        ),
      ),
    BranchRefused: ({ reason }) =>
      Effect.fail(reason === "denied" ? refuse("denied", head) : wait(wrote.failure)),
    NoChange: (no) => Effect.fail(refuse("empty", head, no)),
    NotAFile: (no) => Effect.fail(refuse("path", head, no)),
    PathInTheWay: (no) => Effect.fail(refuse("path", head, no)),
    NoSuchCommit: (no) => Effect.fail(refuse("host", head, no)),
    RefInTheWay: (no) => Effect.fail(refuse("host", head, no)),
    HostRefused: (no) => Effect.fail(refuse("host", head, no)),
    HostUnavailable: (error) => Effect.fail(wait(error)),
    HostUnreadable: (error) => Effect.fail(wait(error)),
    WriteMayHaveApplied: (error) => Effect.fail(wait(error)),
  });
});

/** Says how a change can be on another commit than ours: the branch moved, or the change is behind it. */
const behind = Effect.fnUntraced(function* (b: Binding, change: Change, head: CommitId) {
  const at = yield* headOf(b).pipe(Effect.mapError(wait));
  if (!Option.contains(at, head)) return yield* movedTo(Option.some(head), at, head);
  // A live change catches up, an ended one never will.
  return yield* isLive(change) ? new Pending({}) : refuse("host", head, { _tag: "EndedAfterPush" });
});

/** The change request we asked for, or none while the branch has no change at all. Any other ends the request. */
const findChange = Effect.fnUntraced(function* ({ b }: Run, ask: Opening, head: CommitId) {
  const found = yield* changesOf(b).pipe(Effect.mapError(wait));
  if (!found.length) return Option.none();
  const ours = askedChange(found, ask);
  if (!ours) return yield* refuse("exists", head);
  if (ours.newest !== head) return yield* behind(b, ours, head);
  return Option.some(ours.id.number);
});

const open = Effect.fnUntraced(function* (run: Run, ask: Opening, head: CommitId) {
  const { b, owner } = run;
  const saved = yield* commit((tx) => get(tx, "opened", keyOf("opened", owner)));
  if (Option.isSome(saved)) return saved.value.change;
  const settle = (change: ChangeNumber, recovered: boolean) =>
    Effect.as(save(run, { _tag: "opened", ...rowOf(run), change, recovered }), change);
  const count = yield* commit((tx) =>
    Result.succeed(nextTry(tx, "os/branch-outcomes", (n) => keyOf("opening", owner, n))),
  );
  if (count > 1) {
    const ours = yield* findChange(run, ask, head);
    if (Option.isSome(ours)) return yield* settle(ours.value, true);
  }
  yield* commit((tx) =>
    Result.gen(function* () {
      if (Option.isNone(yield* admit(tx, run))) return yield* Result.fail(refuse("denied", head));
      // A fresh open is decided here and nowhere else: any reason to hold it back goes on this line.
      const paused = yield* Result.try({ try: () => waiting(tx, b, b), catch: wait });
      if (paused === false) return yield* Result.fail(refuse("denied", head));
      if (paused !== undefined) return yield* Result.fail(new Pending({}));
      yield* append(tx, keyOf("opening", owner, count), {
        _tag: "opening",
        ...rowOf(run),
        try: count,
        program: b.entry.name,
        head,
        target: ask.target,
      });
    }),
  );
  const sent = yield* ChangeHosts.use((hosts) => hosts.opener(b.repository)).pipe(
    Effect.flatMap((writer) =>
      writer.write(
        Write.Write.open(
          b.repository,
          new ChangeRequest.OpenAsk({
            source: { repository: b.repository, name: b.branch },
            target: ask.target,
            title: ask.title,
            description: ask.description,
            draft: false,
          }),
        ),
      ),
    ),
    Effect.result,
  );
  if (Result.isSuccess(sent)) return yield* settle(sent.success.id.number, false);
  return yield* Match.valueTags(sent.failure, {
    // The host keeps one live change per source and target, so this may be our own slow first try.
    AlreadyOpen: () =>
      findChange(run, ask, head).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(wait(sent.failure)),
            onSome: (change) => settle(change, true),
          }),
        ),
      ),
    NoSuchBranch: (no) => Effect.fail(refuse("host", head, no)),
    HostRefused: (no) => Effect.fail(refuse("host", head, no)),
    HostUnavailable: (error) => Effect.fail(wait(error)),
    WriteMayHaveApplied: (error) => Effect.fail(wait(error)),
  });
});

/** Reads back the change and its patch set. Only a change of ours at our last commit counts as pushed. */
const confirm = Effect.fnUntraced(function* ({ b }: Run, change: ChangeNumber, head: CommitId) {
  const read = yield* readChange(b, change).pipe(Effect.mapError(wait));
  const found = yield* ourChange(b, change, read, head);
  if (found.newest !== head) return yield* behind(b, found, head);
  const patchSet = yield* ChangeHosts.use((hosts) => hosts.patchSet(idOf(b, change), head)).pipe(
    Effect.mapError(wait),
  );
  if (Option.isNone(patchSet)) return yield* new Pending({});
  const account = Match.valueTags(found.author, {
    Account: (known) => known.account.name,
    Ghost: () => "ghost",
  });
  return Answer.cases.pushed.make({ change, patchSet: patchSet.value, commit: head, account });
});

/** Carries an accepted request from its last saved step to its answer. */
const carry = Effect.fnUntraced(function* (run: Run, asked: Asked) {
  const { ask, b } = run;
  let at = asked.branchIs === "new" ? Option.none<CommitId>() : Option.some(asked.parent);
  let parent = asked.parent;
  let before = asked.parent;
  for (const [index, { accepted, tree, message }] of asked.commits.entries()) {
    const files = ChangeHosts.use(({ edit }) => edit(b.repository, before, accepted)).pipe(
      Effect.flatMap((view) => view.files),
      Effect.mapError(untaken(Option.getOrNull(at))),
    );
    parent = yield* land(run, { step: index + 1, at, parent, tree, message }, files);
    at = Option.some(parent);
    before = accepted;
  }
  if (Ask.guards.push(ask)) return yield* confirm(run, ask.change, parent);
  const { title } = asked;
  if (title === null) return yield* wait("a saved propose has no title");
  const change = yield* open(run, { ...ask, title }, parent);
  return yield* confirm(run, change, parent);
});

const publish = Effect.fnUntraced(function* (b: Binding, ask: Ask) {
  const { project, name, id, request, repository, branch } = b;
  const run: Run = {
    b,
    ask,
    content: yield* digest(ask),
    claim: keyOf("claimed", EntryId.make(yield* digest([repository, branch]))),
    owner: EntryId.make(yield* digest([project, name, id, request])),
  };
  const saved = yield* commit((tx) =>
    Result.all({
      asked: get(tx, "asked", keyOf("asked", run.owner)),
      answered: get(tx, "answered", keyOf("answered", run.owner)),
    }),
  );
  const other = ({ content }: { readonly content: string }) => content !== run.content;
  if (Option.exists(saved.asked, other) || Option.exists(saved.answered, other))
    return yield* new BranchRefused({ reason: "duplicate" });
  if (Option.isSome(saved.answered)) return saved.answered.value.answer;
  const asked = Option.match(saved.asked, {
    onNone: () => accept(run),
    onSome: (row) => Effect.succeed(row),
  });
  const { answer, why } = yield* Effect.flatMap(asked, (row) => carry(run, row)).pipe(
    Effect.map((pushed) => ({ answer: pushed, why: null })),
    Effect.catchTag("Ended", (ended) => Effect.succeed(ended)),
  );
  yield* save(run, { _tag: "answered", ...rowOf(run), content: run.content, answer, cause: why });
  return answer;
});

const decode = Schema.decodeUnknownSync(Ask, strict);

/** The host binds the resolved program and stamped input, as for `BranchWrites`. One binding serves one request. */
function bind(binding: Binding) {
  const b = {
    ...binding,
    entry: { ...binding.entry },
    senders: structuredClone(binding.senders),
    relationships: structuredClone(binding.relationships),
  };
  return {
    publish: (input: unknown) => {
      const ask = Result.try({
        try: () => decode(structuredClone(input)),
        catch: (cause) => new BranchRefused({ reason: "invalid", cause: Redacted.make(cause) }),
      });
      return Effect.flatMap(Effect.fromResult(ask), (asked) => publish(b, asked));
    },
  };
}

/** `CleanupHosts.owned` over the saved rows. */
const owned = (
  tx: Transaction,
  project: ProjectId,
  change: ChangeRequest.ChangeRequestId,
): Result.Result<Option.Option<typeof CleanupHosts.Owned.Type>, Errors.HostUnreadable> =>
  Result.mapError(
    ownerOf(tx, project, change),
    (cause) => new Errors.HostUnreadable({ cause: Redacted.make(cause) }),
  );

/** Publishes one change's patch sets in order, and after a lost reply looks before it writes again. */
export const Publications = {
  bind,
  owned,
  pushed: pushedTo,
  requests: requestsOf,
  claimed: claimedBy,
  publishes: publishesOf,
  commits: commitsOf,
  dates: commitDates,
};
