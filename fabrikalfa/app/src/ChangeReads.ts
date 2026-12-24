/**
 * Finds the one change request a ticket's jobs made, for the `read_change_request` program. It walks from the ticket to the jobs that held
 * it, to the requests those jobs sent to a `changerequest` process, to the branches they named, and asks the code host what is there.
 *
 * A wrong `absent` would open a second change for the same work. So nothing here is read as "no": a request counts as over only when a
 * saved row proves it, and a read that failed is a reason to wait.
 */
import { ChangeRequest, Errors, Read, type RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { TreeId } from "@kalfa/git/Tree";
import type { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import {
  answering,
  BranchHosts,
  ChangeHosts,
  Pack,
  PackRefused,
  Publications,
  QueueHosts,
  sentTo,
} from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { Process, type Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Array as Arr,
  Cause,
  Context,
  type Duration,
  Effect,
  Match,
  Option,
  Predicate,
  Redacted,
  Result,
  Schedule,
  Schema,
} from "effect";

import { placeOf, work } from "./ChangePlaces.ts";
import type { buildPacks } from "./Packs.ts";
import { holdings, within } from "./Reservations.ts";

type Look = reader.Look;
type Why = reader.Why;
type Number = typeof ChangeRequest.ChangeNumber.Type;
type Id = typeof Process.Id.Type;

/** One change request of a branch, as the code host has it now. */
interface Change {
  readonly change: Number;
  readonly state: "open" | "queued" | "merged" | "closed";
  readonly patchSet: number;
  readonly commit: CommitId;
}
/** What a push was to make, saved before its first write. Any of its last commits may never have reached the branch. */
interface Push {
  /** `new`: it makes the branch. */
  readonly branchIs: "new" | "held";
  /** The commit that its first one goes on. */
  readonly parent: CommitId;
  /** The files and the message of each, in their order. */
  readonly commits: readonly { readonly tree: TreeId; readonly message: string }[];
}
/** What the project saved of a branch that a job of this ticket named. */
interface Saved {
  readonly branch: Ref.BranchName;
  /** A job of this ticket saved a request that may have written here. */
  readonly wrote: boolean;
  /** A job of another ticket did. */
  readonly shared: boolean;
  /** The writers with a request that is not this ticket's and not surely over. */
  readonly busy: readonly string[];
  /** The changes that this ticket's requests opened or pushed to. */
  readonly ours: readonly Number[];
  /** The changes that another ticket's requests opened or pushed to, also when ours did too. */
  readonly others: readonly Number[];
  /** Every push to it that began, whoever asked for it. */
  readonly pushes: readonly Push[];
}
/** The same branch with what the code host has. */
export interface Branch extends Saved {
  /** No such branch, one with only commits that a push of ours made, or one that may hold others. One with a change is never looked into. */
  readonly work: "none" | "ours" | "unproven";
  /** Every change request of the branch, whatever its state. */
  readonly changes: readonly Change[];
}
/** Everything that was read, whole. A read that failed makes no `Looked`, so it can never reach `absent`. */
export interface Looked {
  /** The job that asks holds this ticket now. */
  readonly holds: boolean;
  /** The ticket's other jobs that are not closed yet: a step of one can still send. */
  readonly ending: readonly string[];
  /** The writers with a request of this ticket that is not surely over. */
  readonly coming: readonly string[];
  /** A request of this ticket saved that it may write under another repository name, where this reader cannot look. */
  readonly elsewhere: boolean;
  /** Every branch this ticket's jobs asked to write under today's name. */
  readonly branches: readonly Branch[];
}

const has = (all: readonly Number[], { change }: Change) => all.includes(change);
/** Whose change it is by the saved rows. One that nobody's request made is taken for ours: a person made it on our branch. */
const isForeign = (branch: Branch) => (change: Change) => has(branch.others, change);
const isUnproven = (branch: Branch) => (change: Change) =>
  !has(branch.others, change) && !has(branch.ours, change);

/** The ticket's own changes, the newest first. */
const changesOf = ({ branches }: Pick<Looked, "branches">) =>
  branches
    .flatMap((branch) => branch.changes.filter((change) => !isForeign(branch)(change)))
    .toSorted((a, b) => b.change - a.change);
/**
 * The ticket's branches with no change request, and those of them that nobody waits for: a branch that holds only our own commits, beside a change
 * that is open, queued or merged. A person's work is never passed over.
 */
const strandedIn = (looked: Pick<Looked, "branches">) => {
  const [newest] = changesOf(looked);
  const stranded = looked.branches.filter(
    ({ work, changes, shared }) => work !== "none" && !changes.length && !shared,
  );
  const isPassed = ({ work }: Branch) =>
    work === "ours" && newest !== undefined && newest.state !== "closed";
  return {
    waited: stranded.filter((branch) => !isPassed(branch)),
    passed: stranded.filter(isPassed),
    newest,
  };
};

/** Every reason why nobody can say yet. All are collected, so none hides another. */
const waits = ({ ending, coming, branches }: Looked): readonly Why[] => {
  const { waited, newest } = strandedIn({ branches });
  const writers = [
    ...coming,
    // It can still make a shared change here, or be the maker of one that no row names yet.
    ...branches.flatMap((each) =>
      each.wrote || each.changes.some(isUnproven(each)) ? each.busy : [],
    ),
  ];
  return [
    ...Arr.dedupe(writers).map((writer): Why => ({ _tag: "publishing", writer })),
    ...ending.map((job): Why => ({ _tag: "ending", job })),
    ...branches.flatMap(({ ours, changes }) =>
      ours
        .filter((number) => !changes.some(({ change }) => change === number))
        .map((change): Why => ({ _tag: "missing", change })),
    ),
    ...waited.map(({ branch, work }): Why => ({
      _tag: work === "ours" ? "leftover" : "branch",
      branch,
      ...(newest ? { beside: true } : {}),
    })),
  ];
};
/** A branch where this ticket and another one both wrote. No waiting ends that, since saved requests never go away. */
const isShared = (branch: Branch) =>
  branch.wrote &&
  (branch.changes.some(isForeign(branch)) ||
    (branch.shared && branch.work !== "none" && !branch.changes.length));

/** The one place that says what a ticket has. The change with the highest number counts, whatever its state. */
const settle = (looked: Looked): Look => {
  if (!looked.holds) return { _tag: "refused", reason: "denied" };
  const why = waits(looked);
  if (Arr.isReadonlyArrayNonEmpty(why)) return { _tag: "waiting", why };
  // Work under another name stays out of reach, whatever is waited for.
  if (looked.elsewhere || looked.branches.some(isShared))
    return { _tag: "refused", reason: "invalid" };
  const [newest, ...rest] = changesOf(looked);
  if (!newest) return { _tag: "absent" };
  const { state, ...at } = newest;
  return { _tag: state, ...at, others: rest.map(({ change }) => change).toReversed() };
};

const Args = Schema.Struct({
  repository: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
});
const readArgs = Schema.decodeUnknownResult(Args);
const isRefusal = Schema.is(
  Schema.TaggedStruct("event", {
    name: Schema.Literal("refused"),
    data: Schema.Struct({ request: Schema.String }),
  }),
);
const isBranch = Schema.is(Ref.BranchName);
const isProcess = Schema.is(Process.Id);

interface Installed {
  readonly name: string;
  readonly version: string;
  readonly program: Program.Any;
}
interface Ask {
  readonly project: ProjectId;
  readonly repository: RepositoryPath.RepositoryPath;
  /** The program that alone may write a change. */
  readonly writer: Installed;
  readonly ticket: number;
  /** The process that asks. */
  readonly asker: Id;
}

/** What the project itself saved, all from one transaction: a request that moves on meanwhile is seen in one of its places. */
const recordsIn = (tx: Transaction, { project, repository, writer, ticket, asker }: Ask) =>
  Result.gen(function* () {
    const reserved = yield* holdings(tx, project);
    const { holder, jobs } = yield* reserved.jobsOf(ticket, work);
    const steps = new Map<Id, ReadonlySet<string>>();
    const stepsOf = (job: Id) =>
      Result.gen(function* () {
        const all = steps.get(job) ?? (yield* within(tx, job));
        steps.set(job, all);
        return all;
      });
    const present = holder === undefined ? undefined : yield* stepsOf(holder);
    if (!present?.has(asker)) return;
    const own = new Set<string>();
    for (const job of jobs.keys()) for (const id of yield* stepsOf(job)) own.add(id);
    const requests = new Map(
      (yield* Publications.requests(tx, { project })).map((row) => [
        JSON.stringify([row.name, row.id, row.request]),
        row,
      ]),
    );
    const { sent, held } = sentTo(tx, writer);
    const jobReads = {
      within: stepsOf,
      takes: (job: Id) => Result.succeed(reserved.heldBy(job, work)),
    };
    const known = new Map<string, readonly number[]>();
    /** The tickets a request was made for: those its job held, once its sender is proven to be of that job. */
    const ticketsOf = (job: string | undefined, issuer: Id) =>
      Result.gen(function* () {
        if (!isProcess(job) || !(yield* stepsOf(job)).has(issuer)) return [];
        const found = known.get(job) ?? reserved.heldBy(job, work).map(({ brief }) => brief.ticket);
        known.set(job, found);
        return found;
      });
    const all = [];
    for (const { to, id, issuer, refused, kind } of sent) {
      // A process that was started with nothing at all may have saved no arguments.
      const args = yield* readArgs(to.args ?? {});
      const key = JSON.stringify([to.name, to.id, id]);
      const row = requests.get(key);
      requests.delete(key);
      const tickets = yield* ticketsOf(row?.job, issuer);
      // The same place that the publish took or will take, so work of a writer that was told nothing is found too.
      const asked = { args, name: to.name, id: to.id, request: EntryId.make(id), row };
      const place = yield* placeOf(tx, { project, repository }, asked, jobReads);
      all.push({
        to,
        id,
        kind,
        place,
        isOurs: own.has(issuer),
        changes: [...(row?.changes ?? [])],
        made: row?.asked,
        asked: row?.job !== undefined,
        isForeign: tickets.some((each) => each !== ticket),
        // Its writer can still refuse it by itself, which only its journal says.
        over: row?.answer !== undefined || refused || (!row?.job && to.standing === "gone"),
      });
    }
    // Nobody can say who asked for a row without its request.
    if (requests.size) return yield* Result.fail("a request has no saved send");
    return {
      all,
      ending: [...jobs].filter(([id, how]) => id !== holder && how !== "gone").map(([id]) => id),
      /**
       * Of the job that asks alone, since nothing turns its sends away. One of an earlier job can go through only until that job is gone,
       * which `ending` waits for. After that its row stays here and nothing takes it up any more.
       */
      held: held.filter(({ issuer }) => present.has(issuer)),
    };
  });

/** Every reason that a saved record gives, and each branch to ask the code host about. Undefined when this job does not hold the ticket. */
const records = Effect.fnUntraced(function* (ledger: Ledger["Service"], ask: Ask) {
  const read = yield* ledger
    .transaction((tx) => recordsIn(tx, ask))
    .pipe(Effect.flatMap(Effect.fromResult));
  if (!read) return;
  const { ending } = read;
  // In the writer a wake has no actions, so it cannot start a push, and no row would ever say that it is over.
  const isRequest = ({ kind }: Pick<(typeof read.held)[number], "kind">) =>
    Effect.map(kind, (what) => what === "request");
  const all = yield* Effect.filter(read.all, isRequest);
  const held = yield* Effect.filter(read.held, isRequest);
  const refusals = new Map<string, ReadonlySet<string>>();
  for (const { to } of all)
    if (!refusals.has(to.id)) {
      const events = Option.match(yield* to.journal, { onNone: () => [], onSome: (o) => o.events });
      const ids = events.flatMap(({ event }) => (isRefusal(event) ? [event.data.request] : []));
      refusals.set(to.id, new Set(ids));
    }
  const requests = all.map((each) => ({
    ...each,
    over: each.over || (!each.asked && !!refusals.get(each.to.id)?.has(each.id)),
  }));
  const isAt = ({ place }: (typeof requests)[number]) => place.repository === ask.repository;
  const names = Arr.dedupe(
    requests.filter((each) => each.isOurs && isAt(each)).map(({ place }) => place.branch),
  );
  // A request with no branch, or with a name that is no branch name, was refused before any write.
  const branches = names.filter(isBranch).map((branch): Saved => {
    const here = requests.filter((each) => isAt(each) && each.place.branch === branch);
    const ours = here.filter(({ isOurs }) => isOurs);
    const foreign = here.filter((each) => each.isForeign);
    return {
      branch,
      wrote: ours.some(({ asked }) => asked),
      shared: foreign.some(({ asked }) => asked),
      busy: here.filter(({ isOurs, over }) => !isOurs && !over).map(({ to }) => to.name),
      ours: Arr.dedupe(ours.flatMap(({ changes }) => changes)),
      others: Arr.dedupe(foreign.flatMap(({ changes }) => changes)),
      pushes: here.flatMap(({ made }) => (made ? [made] : [])),
    };
  });
  const coming = requests.filter(({ isOurs, over }) => isOurs && !over).map(({ to }) => to.name);
  return {
    holds: true,
    ending,
    coming: Arr.dedupe([...held.map(({ to }) => to.name), ...coming]),
    elsewhere: requests.some((each) => each.isOurs && each.asked && !isAt(each)),
    branches,
  };
});

const partial = (what: string) => new Errors.HostUnreadable({ cause: Redacted.make(what) });

/**
 * Whether a branch holds what our pushes made and nothing else. Back from its head it must be the first commits of one push, one on the other and none
 * left out, down to that push's own parent. That parent is where a push made the branch, or it ends the same kind of row of an earlier push. The rows
 * that say which commits landed cannot tell: a project that died right after a write never saved it. On a host that cannot promise where a branch moves
 * from, an old write may still land, so there nothing is proven.
 */
const isOurs = Effect.fnUntraced(function* (
  { lease, commit }: ChangeHosts["Service"],
  repository: RepositoryPath.RepositoryPath,
  { pushes }: Saved,
  head: CommitId,
) {
  if (lease !== "exact") return false;
  /** Each commit of each push, since any of them may be the last that landed. */
  const anywhere = pushes.flatMap((push) => push.commits.map((_, index) => ({ push, index })));
  let at = head;
  /** What the commit at `at` may be. More than one, since two commits can have the same files and message. */
  let places = anywhere;
  // It ends: each step goes to an earlier commit of the branch, and to an earlier place in its push or to another push below it.
  while (places.length) {
    const found = yield* commit(repository, at).pipe(
      Effect.map(Option.some),
      // It can never be read, so nobody can say what it is.
      Effect.catchTag("NoText", () => Effect.succeedNone),
    );
    if (Option.isNone(found)) return false;
    const { parents, tree, message } = found.value;
    const [parent, ...more] = parents;
    if (!parent || more.length) return false;
    const fits = places.filter(({ push, index }) => {
      const made = push.commits[index]!;
      return made.tree === tree && made.message === message;
    });
    const isBegun = fits.some(({ push, index }) => index === 0 && push.parent === parent);
    if (isBegun && pushes.some((push) => push.branchIs === "new" && push.parent === parent))
      return true;
    places = [
      ...fits.flatMap(({ push, index }) => (index ? [{ push, index: index - 1 }] : [])),
      ...(isBegun ? anywhere : []),
    ];
    at = parent;
  }
  return false;
});

/** What the code host has of one branch. An answer with a part left out is no answer. */
const seen = Effect.fnUntraced(function* (
  hosts: Context.Context<BranchHosts | ChangeHosts | QueueHosts>,
  repository: RepositoryPath.RepositoryPath,
  saved: Saved,
) {
  const { host, patchSet } = Context.get(hosts, ChangeHosts);
  const source = new ChangeRequest.SourceBranch({
    repository: Option.some(repository),
    name: saved.branch,
  });
  const found = yield* host.get(
    Read.Read.changeRequests(repository, new ChangeRequest.Filter({ source })),
  );
  const changes = yield* Effect.forEach(
    found,
    Effect.fnUntraced(function* ({ id }) {
      const place = yield* Context.get(hosts, QueueHosts).place(id);
      if (Option.isNone(place)) return yield* partial("the change is gone");
      const { change, waiting, merged } = place.value;
      const { newest } = change;
      const { state, commit } = Match.valueTags(change, {
        Draft: () => at("open", newest),
        Open: () =>
          Option.match(waiting, {
            onNone: () => at("open", newest),
            onSome: ({ commit }) => at("queued", commit),
          }),
        // The commit it was merged from, never the merge itself.
        Merged: () =>
          at(
            "merged",
            Option.getOrElse(merged, () => newest),
          ),
        Closed: () => at("closed", newest),
      });
      const number = yield* patchSet(id, commit);
      if (Option.isNone(number)) return yield* partial("the commit has no patch set");
      return { change: id.number, state, commit, patchSet: number.value };
    }),
  );
  if (changes.length) return { ...saved, work: "unproven", changes } satisfies Branch;
  const head = yield* Context.get(hosts, BranchHosts).head(repository, saved.branch);
  const work = Option.isNone(head)
    ? "none"
    : (yield* isOurs(Context.get(hosts, ChangeHosts), repository, saved, head.value))
      ? "ours"
      : "unproven";
  return { ...saved, work, changes } satisfies Branch;
});
const at = (state: Change["state"], commit: CommitId) => ({ state, commit });

const isTagged = Schema.is(Schema.Struct({ _tag: Schema.String }));
/** An error by its tag, and a defect by its message. */
const whatBroke = (reason: Cause.Reason<unknown>) => {
  const broke = Cause.isFailReason(reason)
    ? reason.error
    : Cause.isDieReason(reason)
      ? reason.defect
      : reason._tag;
  return isTagged(broke) ? broke._tag : Predicate.isError(broke) ? broke.message : String(broke);
};
/** What one look says, and the branches it passed over. */
interface Answer {
  readonly found: Look;
  readonly passed: readonly Ref.BranchName[];
}
const pending = (...why: Arr.NonEmptyArray<Why>): Answer => ({
  found: { _tag: "waiting", why },
  passed: [],
});
const answerOf = (looked: Looked): Answer => ({
  found: settle(looked),
  passed: strandedIn(looked).passed.map(({ branch }) => branch),
});
/** Looks once. The records come first and the code host last, the same way the work moves, so what is on its way is seen at least once. */
export const look = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  hosts: Context.Context<BranchHosts | ChangeHosts | QueueHosts>,
  ask: Ask,
) {
  const saved = yield* Effect.result(Effect.sandbox(records(ledger, ask)));
  if (Result.isFailure(saved)) {
    // Only the project's host says what broke: the answer goes to a job and its room.
    yield* Effect.logWarning("change read cannot read the records", {
      ticket: ask.ticket,
      why: saved.failure.reasons.map(whatBroke),
    });
    return pending({ _tag: "records" });
  }
  if (!saved.success)
    return answerOf({ holds: false, ending: [], coming: [], elsewhere: false, branches: [] });
  const looked = saved.success;
  const branches = yield* Effect.result(
    Effect.sandbox(Effect.forEach(looked.branches, (each) => seen(hosts, ask.repository, each))),
  );
  if (Result.isSuccess(branches)) return answerOf({ ...looked, branches: branches.success });
  return pending({ _tag: "host" }, ...waits({ ...looked, branches: [] }));
});

/** The branches that a look waits for. */
const namesIn = (found: Look) =>
  found._tag === "waiting"
    ? found.why.flatMap((why) =>
        why._tag === "branch" || why._tag === "leftover" ? [why.branch] : [],
      )
    : [];

type Input = typeof reader.follow.input.Type;
const isRead = Schema.is(
  Schema.TaggedStruct("read", {
    data: Schema.Struct({ brief: Schema.Struct({ ticket: Schema.Int }) }),
  }),
);

interface Options {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** How long a question waits before the next look. */
  readonly poll: Duration.Duration;
}

/**
 * Answers the `read_change_request` program's questions, each as its own asker, once what it saw last is not so any more. The hosts are
 * taken here and not by `services`, as in `installDelivery`: no program may reach them. They must outlive each runner opened on it.
 */
export const installChangeReads = Effect.fn("fabrikalfa.change_reads.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  { repository, poll }: Options,
) {
  const selected = yield* pack.inspect("/packs/fabrika/work", "read_change_request");
  const loaded = yield* pack.resolve(selected);
  const writer = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "changerequest"));
  if (!Pack.matches(loaded, reader) || !Pack.matches(writer, changerequest))
    return yield* new PackRefused({ reason: "mismatch" });
  const { program, version, name } = loaded;
  const { project, computer } = selected.read;
  const hosts = Context.make(BranchHosts, yield* BranchHosts).pipe(
    Context.add(ChangeHosts, yield* ChangeHosts),
    Context.add(QueueHosts, yield* QueueHosts),
  );
  const services = Effect.fnUntraced(function* (host: Pick<ProjectHost, "ledger" | "bind">) {
    const scope = yield* Effect.scope;
    const waiting = new Set<string>();
    const read = answering(host.ledger, { project, place: computer }, { name, version });
    /** Whether this question is over. False means look again later. */
    const run = Effect.fnUntraced(function* ({ id, seen, token }: Input) {
      const asker = yield* read(id);
      const recipient = yield* ProcessLedger.Recipient;
      if (asker._tag === "Gone" || !recipient) {
        yield* Effect.logWarning("a change read stops, its process has ended or changed");
        return true;
      }
      // Nobody can be told now, and a look writes nothing that would be lost.
      if (asker._tag !== "Live") return false;
      const { message } = asker;
      if (!isRead(message)) {
        yield* Effect.logWarning("a change read stops, it is not the saved request");
        return true;
      }
      const { ticket } = message.data.brief;
      const ask = { project, repository, writer, ticket, asker: recipient };
      const { found, passed } = yield* look(host.ledger, hosts, ask);
      if (seen && reader.isSameLook(seen, found)) return false;
      // It may be down or without access by now. Then this fails, and the next look says which.
      const original = yield* host.bind(name, version, id, message);
      const reply = { _tag: "@followed", data: Tool.succeed(token, { id, look: found }) };
      const isTold = yield* original.answer(
        token.id,
        yield* Schema.decodeUnknownEffect(Schema.Json)(reply),
      );
      // Said once for each answer, for the host's log alone. A person reads the same reason in the job list, in the reader's own words. The names are
      // flat in the line, since a printer leaves out what is deeper in `look`.
      const line = { ticket, branches: [...namesIn(found), ...passed], look: found };
      if (isTold && (found._tag === "waiting" || found._tag === "refused"))
        yield* Effect.logInfo("change read has no answer", line);
      else if (isTold && passed.length)
        yield* Effect.logInfo("change read passed over a branch with no change request", line);
      return isTold;
    });
    const call = Effect.fnUntraced(function* (input: Input) {
      const key = input.token.id;
      if (waiting.has(key)) return;
      waiting.add(key);
      yield* run(input).pipe(
        Effect.catch((error) =>
          Effect.logWarning("change read pending", error._tag).pipe(
            // It is not the saved request, or this question has another answer already. No later look can change that.
            Effect.as(
              error._tag === "SendFailed" &&
                (error.reason === "invalid" || error.reason === "conflict"),
            ),
          ),
        ),
        // A defect must not end the work without a word.
        Effect.catchDefect(() =>
          Effect.logWarning("change read pending", "defect").pipe(Effect.as(false)),
        ),
        Effect.repeat({ while: (done) => !done, schedule: Schedule.spaced(poll) }),
        Effect.ensuring(
          Effect.sync(() => {
            waiting.delete(key);
          }),
        ),
        Effect.forkIn(scope),
      );
    });
    return Context.make(reader.Follow, { contract: reader.follow, call });
  });
  return { program, version, services };
});
