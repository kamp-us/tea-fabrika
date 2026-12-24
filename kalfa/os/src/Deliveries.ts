import { ChangeRequest, Read, RefRule, Write } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import { Permission } from "@kalfa/permissions";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Match, Option, Redacted, Result, Schema } from "effect";

import { model, permissions, readersOf } from "./Access.ts";
import { standingOf } from "./Bindings.ts";
import { ciPaths, queueOf } from "./BranchSettings.ts";
import { barred, type Binding as Attempt, BranchRefused, standing } from "./BranchWrites.ts";
import {
  append,
  type End,
  endOf as savedEnd,
  isOwnAsk,
  isQuiet,
  landedAs,
  type Quiet,
  type Row,
  saved,
} from "./DeliveryLedger.ts";
import { waiting as paused } from "./Pause.ts";
import { madeBy } from "./PublicationLedger.ts";
import { Pending } from "./Publications.ts";
import { type Place, QueueHosts } from "./QueueHosts.ts";
import { digest } from "./Send.ts";

class MayQueue extends Permission<MayQueue>()("@kalfa/os/MayQueue", {
  model,
  on: "queue",
  permission: "queue",
}) {}

/** The only program that may ask a host to queue a change. */
const program = "/packs/fabrika/deliver";
const subject = "program:fabrika/deliver";
/** The most bytes a look may hold when the caller sets no less. */
const mostBytes = 10_000;

const data = Schema.Struct({ commit: CommitId });
/** What the program is asked, as its saved input holds it. A key we do not know is no reason to refuse. */
const Ask = Schema.TaggedUnion({ ready: { data }, observe: { data } });
const isSame = Schema.toEquivalence(Ask);

/** One thing that keeps the commit from landing. Data, never a sentence. */
type Missing =
  | RefRule.Missing
  /** A request was sent, or a merge was found, and what came of it is not verified. */
  | { readonly _tag: "proof" }
  /** No reviewed row lets the program queue here. */
  | { readonly _tag: "permission" }
  /** The host queued or merged another commit of the same change. */
  | { readonly _tag: "other"; readonly commit: CommitId; readonly merged: boolean };
/** Where a delivery stands. `more` counts the names, paths and things left out so that the look fits in a message. */
export type Look =
  | { readonly _tag: "waiting"; readonly missing: readonly Missing[]; readonly more: number }
  | {
      readonly _tag: "queued";
      readonly commit: CommitId;
      readonly missing: readonly { readonly _tag: "proof" }[];
    }
  /** `commit` is the merge, not the commit that was asked for. */
  | { readonly _tag: "landed"; readonly commit: CommitId }
  /** It is over without a merge, and nothing it asked for can merge any more. */
  | End;

interface Binding extends Omit<Attempt, "branch" | "attempt"> {
  /** The first message of this delivery, as it was saved. `request` is its id. */
  readonly message: Schema.Json;
  /** The paths that count as CI beside the ones that always do. */
  readonly ci: readonly string[];
  readonly most?: number;
  /** Whether a process is this job itself or sits inside it, by what the project saved. */
  readonly within: (
    view: Pick<Transaction, "read" | "head">,
    job: typeof Process.Id.Type,
    process: typeof Process.Id.Type,
  ) => Result.Result<boolean, unknown>;
}
/** One delivery by what is saved of it, whether its job goes on or not. */
interface Known {
  readonly b: Pick<Binding, "project" | "repository" | "name" | "id" | "request">;
  readonly ask: { readonly commit: CommitId };
  readonly owner: EntryId;
  /** The id of its request to queue. The same for every try, so a host that keeps its first answer can make one entry only. */
  readonly own: string;
}
interface Run extends Known {
  readonly b: Binding;
  readonly ask: { readonly kind: (typeof Ask.Type)["_tag"]; readonly commit: CommitId };
}
type Saved = Result.Result.Success<ReturnType<typeof saved>>;

const proof = { _tag: "proof" } as const;
/** The names that the requests of one delivery go by. */
export const known = Effect.fnUntraced(function* (b: Known["b"], commit: CommitId) {
  const at = [b.project, b.name, b.id, b.request];
  const owner = EntryId.make(yield* digest(at));
  return { b, ask: { commit }, owner, own: yield* digest([...at, commit]) } satisfies Known;
});
/** The name of the request that takes an entry out: one for one entry, whoever of ours takes it out. */
const takesOut = (entry: string) => digest([entry, "withdraw"]);

const wait = (cause: unknown) => new Pending({ cause: Redacted.make(cause) });
const denied = () => new BranchRefused({ reason: "denied" });
const isRefused = Schema.is(BranchRefused);

/** Runs one step on the Ledger. Only our own refusal ends a delivery, any other failure waits. */
const step = <A, E>(run: (tx: Transaction) => Result.Result<A, E>) =>
  Ledger.use((log) => log.transaction<Result.Result<A, E>>(run)).pipe(
    Effect.flatMap(Effect.fromResult),
    Effect.mapError((error) =>
      isRefused(error) && error.reason === "denied" ? error : wait(error),
    ),
  );
const rowOf = ({ b: { project, repository, name, id, request } }: Known) => ({
  project,
  repository,
  name,
  id,
  request,
});
const save = (run: Known, row: Row) => step((tx) => append(tx, run.owner, row));
const read = (run: Known) => step((tx) => saved(tx, run.owner));

type LookOf<T extends Look["_tag"]> = Extract<Look, { readonly _tag: T }>;
/** The end that is on record, or none. */
const over = ({ landed, end }: Saved): LookOf<"landed"> | End | Quiet | undefined =>
  Option.match(landed, {
    onNone: () => Option.getOrUndefined(end),
    onSome: (commit) => ({ _tag: "landed", commit }),
  });
/** Whether its job is over for good. */
const isGone = (tx: Transaction, { b: { name, id } }: Known) =>
  Result.map(
    Result.mapError(ProcessLedger.registration(tx, name, id), wait),
    (now) => standingOf(now, id) === "gone",
  );
/**
 * Saves the last row of a delivery and answers its end. The first one saved stands, so a look that was slower answers that. `isLast`: a round over
 * the ended jobs saves it. A look of the job itself that is slower than the job leaves the end to those rounds, which wait for more than it does.
 */
const settle = (
  run: Known,
  row: Extract<Row, { readonly _tag: "landed" | "left" }>,
  isLast = false,
) =>
  step((tx) =>
    Result.gen(function* () {
      const first = over(yield* saved(tx, run.owner));
      if (first) return first;
      if (row._tag === "left" && !isLast && (yield* isGone(tx, run)))
        return yield* Result.fail(denied());
      yield* append(tx, run.owner, row);
      return over(yield* saved(tx, run.owner));
    }),
  );
/** Saves an entry of the asked commit that somebody else made. */
const follow = (run: Run, entry: string) =>
  step((tx) =>
    Result.gen(function* () {
      const { saw } = yield* saved(tx, run.owner);
      if (entry === run.own || saw.includes(entry)) return;
      yield* append(tx, run.owner, {
        _tag: "saw",
        ...rowOf(run),
        nth: saw.length + 1,
        entry,
        commit: run.ask.commit,
      });
    }),
  );

const namesIn = (each: Missing) =>
  each._tag === "checks" ? each.names.length : "paths" in each ? each.paths.length : 0;
const cut = (each: Missing, keep: number): Missing =>
  each._tag === "checks"
    ? { ...each, names: each.names.slice(0, keep) }
    : "paths" in each
      ? { ...each, paths: each.paths.slice(0, keep) }
      : each;
const count = (all: readonly Missing[]) =>
  all.reduce((sum, each) => sum + Math.max(1, namesIn(each)), 0);

/** Leaves names and paths out from the end of each list, but never all of one, and then whole things, until the rest fits. */
function fitting(all: readonly Missing[], most: number): Look {
  let missing = all;
  let keep = Math.max(1, ...all.map(namesIn));
  while (missing.length > 0 && Buffer.byteLength(JSON.stringify(missing)) > most) {
    missing = keep > 1 ? all.map((each) => cut(each, Math.ceil(keep / 2))) : missing.slice(0, -1);
    keep = Math.ceil(keep / 2);
  }
  return { _tag: "waiting", missing, more: count(all) - count(missing) };
}

type Change = ChangeRequest.ChangeRequest;
const isOpen = Schema.is(ChangeRequest.Open);
const isMerged = Schema.is(ChangeRequest.Merged);
const isClosed = Schema.is(ChangeRequest.Closed);
const isProcess = Schema.is(Process.Id);
const numberOf = ({ id }: Change) => id.number;
const idOf = ({ b }: Known, number: Change["id"]["number"]) =>
  new ChangeRequest.ChangeRequestId({ repository: b.repository, number });

/**
 * The change this delivery follows: the one open change with the commit as its newest, else the one merged from it, else the only live
 * change that held it before a later push.
 */
const find = Effect.fnUntraced(function* (run: Run) {
  const { b, ask } = run;
  const hosts = yield* QueueHosts;
  const live = yield* hosts.holding(b.repository, ask.commit, "live");
  const [only, ...others] = live.filter((each) => isOpen(each) && each.newest === ask.commit);
  if (others.length > 0) return Option.none();
  let found = only;
  let rest: Change | undefined;
  if (!found)
    for (const change of yield* hosts.holding(b.repository, ask.commit, "merged")) {
      const place = yield* hosts.place(change.id);
      // A host that does not name the commit it merged leaves the change's newest one, and the files decide.
      const from = Option.getOrElse(
        Option.flatMap(place, ({ merged }) => merged),
        () => change.newest,
      );
      if (from === ask.commit) found = change;
      else rest = change;
    }
  const [held, ...more] = live;
  if (!found && held && more.length === 0 && isOpen(held)) found = held;
  // A merge of another commit is shown and not followed for good: a new change may still hold this one.
  if (!found) return Option.map(Option.fromUndefinedOr(live.length ? undefined : rest), numberOf);
  const number = numberOf(found);
  yield* save(run, { _tag: "found", ...rowOf(run), change: number });
  return Option.some(number);
});

/** What the host still lacks for an open change, and the terms that was judged by. `conflicts` and `red` say what waiting does not mend. */
const judge = Effect.fnUntraced(function* ({ b, ask }: Run, change: Change) {
  const hosts = yield* QueueHosts;
  if (!isOpen(change) || change.newest !== ask.commit)
    return {
      missing: [{ _tag: "commit" }] as readonly Missing[],
      terms: undefined,
      conflicts: false,
      red: false,
    };
  const { repository } = b;
  const ci = ciPaths(b.ci);
  const rule = yield* hosts.rule(repository, change.target);
  const { conflicts, paths } = yield* hosts.landing(repository, change.target, ask.commit);
  const checks = yield* hosts.host.get(Read.Read.checks(repository, ask.commit));
  const lacks = RefRule.missing({
    rule,
    ci,
    commit: ask.commit,
    author: change.author,
    reviews: yield* hosts.host.get(Read.Read.reviews(change.id)),
    checks,
    paths,
  });
  const missing: readonly Missing[] = [
    ...(conflicts ? [{ _tag: "merge" } as const] : []),
    ...lacks,
  ];
  return {
    missing,
    conflicts,
    // A check that runs, or that nobody saw yet, is missing too, and is not red.
    red: Option.exists(rule, (held) => checks.tally(held.checks).failed.length > 0),
    terms: Option.getOrUndefined(Option.map(rule, (held) => ({ rule: held, ci }))),
  };
});

/** A merge of the change, whoever asked for it. It lands this delivery only as a verified merge of the asked commit. */
const landing = Effect.fnUntraced(function* (
  run: Known,
  { change, merged }: Place,
  mergedAs: CommitId,
) {
  const { b, ask } = run;
  if (Option.isSome(merged) && merged.value !== ask.commit)
    return [{ _tag: "other", commit: merged.value, merged: true }] as const;
  const hosts = yield* QueueHosts;
  if (yield* hosts.sameChange(b.repository, change.target, ask.commit, mergedAs)) {
    const row = { ...rowOf(run), commit: ask.commit, merged: mergedAs };
    const end = yield* settle(run, { _tag: "landed", ...row });
    if (end) return end;
  }
  return Option.isSome(merged)
    ? ({ _tag: "queued", commit: ask.commit, missing: [proof] } as const)
    : [proof];
});

/** Another commit in the place of the asked one, with every patch set the host showed then. */
type Rival = Omit<Parameters<typeof madeBy>[1], "project" | "repository">;
/** Whether the delivery's own job put it there. The sender of a push and this very process must both sit inside the job that the push names. */
const makerOf = (tx: Transaction, { b }: Run, rival: Rival) =>
  madeBy(tx, { project: b.project, repository: b.repository, ...rival }, (job, issuer) =>
    isProcess(job)
      ? Result.flatMap(b.within(tx, job, issuer), (inside) =>
          inside ? b.within(tx, job, b.id) : Result.succeed(false),
        )
      : Result.succeed(false),
  ).pipe(Result.mapError(wait));

/** An end that one reading of the host shows. It is not told yet: what was asked for may still merge. */
interface Ending {
  readonly end: End;
  readonly rival?: Rival;
}
const endOf = { ours: "own", outside: "replaced" } as const;

/** Whether the change is lost to the asked commit, by the change and its queue alone. `followed`: an earlier look saved this change. */
const ending = Effect.fnUntraced(function* (
  run: Run,
  now: Saved,
  { change, waiting, merged }: Place,
  followed: boolean,
) {
  const { ask, own } = run;
  const hosts = yield* QueueHosts;
  if (isClosed(change)) return { end: { _tag: "withdrawn", account: null } } satisfies Ending;
  // A merge that was there before the first look ends nothing: another change may still hold the commit.
  const other = !isMerged(change)
    ? change.newest
    : followed
      ? Option.getOrUndefined(merged)
      : undefined;
  if (other !== undefined && other !== ask.commit) {
    const sets = Option.getOrElse(yield* hosts.patchSets(change.id), () => []);
    const rival = { change: numberOf(change), branch: change.source.name, sets, commit: other };
    const maker = yield* step((tx) => makerOf(tx, run, rival));
    // Who made it is unsure too when no patch set holds it.
    const set = sets.findLast(({ commit }) => commit === other);
    if (maker === "unsure" || !set) return;
    const end: End =
      maker === "ours"
        ? { _tag: "own", commit: other }
        : { _tag: "replaced", ...set, change: rival.change };
    return { end, rival } satisfies Ending;
  }
  if (isMerged(change) || Option.exists(waiting, ({ commit }) => commit === ask.commit)) return;
  // The newest that this delivery followed comes first.
  const followedOnes = [...(now.tries > 0 ? [own] : []), ...now.saw].toReversed();
  if (followedOnes.length === 0) return;
  const gone = yield* hosts.withdrawn(change.id);
  for (const request of followedOnes) {
    const out = gone.find(({ entry }) => entry.request === request);
    if (!out) continue;
    // The delivery of this process that asked for it says what became of it: it can have failed, and that is no withdrawal.
    if (ask.kind === "observe" && (yield* step((tx) => isOwnAsk(tx, run.b, request)))) continue;
    // A host account may have no name, and that says no more than no account.
    const account = Option.getOrUndefined(out.account)?.name || null;
    return { end: { _tag: "withdrawn", account } } satisfies Ending;
  }
  return;
});

/** One reading of the host: what to show, the request to send when nothing at all is missing, and the end it found. It only reads the host. */
const see = Effect.fnUntraced(function* (run: Run, now: Saved, followed: boolean) {
  const { b, ask, own } = run;
  const hosts = yield* QueueHosts;
  // First, so that a look cut to fit keeps them.
  const waiting = (missing: readonly Missing[]) =>
    fitting(
      now.open && !missing.includes(proof) ? [proof, ...missing] : missing,
      Math.min(b.most ?? mostBytes, mostBytes),
    );
  const number = Option.isSome(now.change) ? now.change : yield* find(run);
  const place = Option.isNone(number) ? Option.none() : yield* hosts.place(idOf(run, number.value));
  if (Option.isNone(place)) return { look: waiting([{ _tag: "commit" }]), send: undefined };
  const { change, waiting: entry, merged } = place.value;
  const isOther = isMerged(change) && Option.exists(merged, (from) => from !== ask.commit);
  const lost =
    isMerged(change) && !isOther ? undefined : yield* ending(run, now, place.value, followed);
  if (lost) return { look: undefined, send: undefined, lost };
  if (isMerged(change)) {
    const end = yield* landing(run, place.value, change.mergedAs);
    return { look: "_tag" in end ? end : waiting(end), send: undefined };
  }
  const inQueue = Option.getOrUndefined(entry);
  const queuedAs = inQueue?.commit;
  const request = inQueue?.request;
  if (queuedAs !== undefined && queuedAs !== ask.commit)
    return {
      look: waiting([{ _tag: "other", commit: queuedAs, merged: false }]),
      send: undefined,
    };
  // Saved before it is shown, so that whoever takes it out later is told of.
  if (request !== undefined && request !== own && !now.saw.includes(request))
    yield* follow(run, request);
  // After a push the host never merges this entry, so what is judged below says that the commit is not the change's any more.
  const isQueued = Option.isSome(entry) && isOpen(change) && change.newest === ask.commit;
  const queued = { _tag: "queued", commit: ask.commit, missing: [] } as const;
  if (isQueued && ask.kind === "observe") return { look: queued, send: undefined };
  const { missing, terms, conflicts, red } = yield* judge(run, change);
  if (ask.kind === "ready") {
    const why = conflicts ? "conflict" : red && request === own ? "checks" : undefined;
    if (why) {
      const lost: Ending = { end: { _tag: "failed", why } };
      return { look: undefined, send: undefined, lost };
    }
  }
  if (isQueued) return { look: queued, send: undefined };
  const mayAsk =
    ask.kind === "ready" && missing.length === 0 && !(now.open && hosts.repeats === "unknown");
  return {
    look: waiting(missing),
    refused: waiting([...missing, { _tag: "permission" }]),
    send: mayAsk && terms ? { change: change.id, terms } : undefined,
  };
});

/** Everything that must hold as a try is saved: it is the last point that can refuse, for a first try and for every later one. */
const admit = (tx: Transaction, { b, owner }: Run, now: Saved) =>
  Result.gen(function* () {
    const life = yield* standing(tx, b);
    if (life === "held") return yield* Result.fail(new Pending({}));
    if (life === "gone" || b.entry.name !== program) return yield* Result.fail(denied());
    // A pause ends the look. What was judged before it may not hold after it.
    const hold = yield* Result.try({ try: () => paused(tx, b, b), catch: wait });
    if (hold === false) return yield* Result.fail(denied());
    if (hold !== undefined || Option.isSome(yield* barred(tx, b)))
      return yield* Result.fail(new Pending({}));
    // Another look saved a try or an end since this one read the rows. Only one of the two may send on what it saw, and nothing after an end.
    const { tries, leaving } = yield* saved(tx, owner);
    if (tries !== now.tries || Option.isSome(leaving)) return yield* Result.fail(new Pending({}));
    const object = queueOf(b.repository);
    const row = b.relationships.find(
      (each) => each.relation === "queuer" && each.subject === subject && each.object === object,
    );
    if (!row) return Option.none();
    // The reviewed file alone supplies the facts. No editable tree relation lets a program queue.
    return Result.getSuccess(
      MayQueue.checkIn(permissions.empty, subject, object, { contextual: [row] }),
    );
  });

/** Saves one try and sends it. False: no reviewed row lets the program queue, and nothing was sent. */
const send = Effect.fnUntraced(function* (
  run: Run,
  now: Saved,
  { change, terms }: { change: Change["id"]; terms: RefRule.Terms },
) {
  const { b, ask, owner, own: request } = run;
  const hosts = yield* QueueHosts;
  const writer = yield* hosts.writer(b.repository);
  const nth = now.tries + 1;
  const allowed = yield* step((tx) =>
    Result.gen(function* () {
      const may = yield* admit(tx, run, now);
      if (Option.isSome(may))
        yield* append(tx, owner, {
          _tag: "asked",
          ...rowOf(run),
          try: nth,
          change: change.number,
          commit: ask.commit,
          ask: request,
          program: b.entry.name,
          version: b.entry.version,
          senders: readersOf(b.senders),
        });
      return may;
    }),
  );
  if (Option.isNone(allowed)) return false;
  const reply = yield* Effect.gen(function* () {
    yield* MayQueue;
    return yield* writer.write(Write.Write.queue({ request, change, expected: ask.commit, terms }));
  }).pipe(MayQueue.provide(allowed.value), Effect.result);
  const settle = (said: string, earlier: boolean) =>
    save(run, { _tag: "answered", ...rowOf(run), try: nth, said, earlier });
  // Such a host looks the id up before it judges, so this answer says that no earlier try made an entry either.
  const clear = ({ _tag }: { readonly _tag: string }) => settle(_tag, hosts.repeats === "same");
  // It says nothing of an earlier try.
  const alone = ({ _tag }: { readonly _tag: string }) => settle(_tag, false);
  yield* Result.match(reply, {
    // Without the promise the try stays open: should the entry not show, a second request could make another.
    onSuccess: () => (hosts.repeats === "same" ? settle("QueueEntry", true) : Effect.void),
    onFailure: Match.valueTags({
      NotReady: clear,
      // The entry in the way may be gone before the next look.
      AlreadyQueued: (error) =>
        Effect.andThen(
          error.entry.commit === ask.commit ? follow(run, error.entry.request) : Effect.void,
          clear(error),
        ),
      EntryWithdrawn: clear,
      ChangeRequestEnded: clear,
      HostRefused: alone,
      NoSuchChangeRequest: alone,
      // The request may still arrive, so the try stays open.
      HostUnavailable: () => Effect.void,
      WriteMayHaveApplied: () => Effect.void,
    }),
  });
  return true;
});

/**
 * Saves how the delivery ends and what must be out of the queue first. From then on nothing is asked for it. It saves nothing when another
 * look ended it already, and waits when a try or a push came since this look read the rows.
 */
const leave = (run: Run, before: Saved, { end, rival }: Ending) =>
  step((tx) =>
    Result.gen(function* () {
      const { landed, leaving, tries } = yield* saved(tx, run.owner);
      if (Option.isSome(landed) || Option.isSome(leaving)) return;
      // Its job ended since this look began. From then on only a stop may take its entry out.
      if (yield* isGone(tx, run)) return yield* Result.fail(denied());
      const maker = rival && (yield* makerOf(tx, run, rival));
      if (tries !== before.tries || (maker && (maker === "unsure" || endOf[maker] !== end._tag)))
        return yield* Result.fail(new Pending({}));
      // A request with no answer counts too: it may still arrive.
      yield* append(tx, run.owner, {
        _tag: "leaving",
        ...rowOf(run),
        end,
        out: tries > 0 ? [run.own] : [],
      });
    }),
  );

/**
 * Takes out what a saved end names, and tells the end once the host shows that all of it is out. A merge that got there first wins. No
 * reply counts, so a lost one costs one more look. `isLast`: its job is over, so nobody follows what else waits for the same commit. Then the end
 * waits for that too.
 */
const finish = Effect.fnUntraced(function* (run: Known, isLast = false) {
  const { b, ask } = run;
  const hosts = yield* QueueHosts;
  const now = yield* read(run);
  const first = over(now);
  if (first) return first;
  const uncertain = { _tag: "queued", commit: ask.commit, missing: [proof] } as const;
  if (Option.isNone(now.leaving) || Option.isNone(now.change)) return uncertain;
  const { out } = now.leaving.value;
  const change = idOf(run, now.change.value);
  /** The end if the host's own facts settle it, else the requests that may still merge. */
  const settled = Effect.gen(function* () {
    const place = Option.getOrUndefined(yield* hosts.place(change));
    if (
      place &&
      isMerged(place.change) &&
      !Option.exists(place.merged, (of) => of !== ask.commit)
    ) {
      const end = yield* landing(run, place, place.change.mergedAs);
      return "_tag" in end ? end : uncertain;
    }
    const gone = out.length > 0 ? yield* hosts.withdrawn(change) : [];
    const rest = out.filter((request) => !gone.some(({ entry }) => entry.request === request));
    if (rest.length > 0) return rest;
    const waits = Option.filter(place?.waiting ?? Option.none(), (of) => of.commit === ask.commit);
    if (isLast && Option.exists(waits, ({ request }) => !out.includes(request))) return uncertain;
    // Whoever queued it. `now` saw the end before this read, so after a no no merge of the asked commit can begin and land.
    if (yield* hosts.begun(change, ask.commit)) return uncertain;
    return (yield* settle(run, { _tag: "left", ...rowOf(run) }, isLast)) ?? uncertain;
  });
  const rest = yield* settled;
  if ("_tag" in rest) return rest;
  const writer = yield* hosts.withdrawer(b.repository);
  for (const entry of rest)
    yield* writer
      .write(
        Write.Write.withdraw({
          request: yield* takesOut(entry),
          change,
          commit: ask.commit,
          entry,
        }),
      )
      .pipe(Effect.ignore);
  const last = yield* settled;
  return "_tag" in last ? last : uncertain;
});

/** What became of the change of a job that is over, by one reading of the host. None: it may still merge, or nobody can tell. */
const fateOf = Effect.fnUntraced(function* (
  run: Known,
  change: ChangeRequest.ChangeRequestId,
  entry?: string,
) {
  const { ask } = run;
  const hosts = yield* QueueHosts;
  const place = Option.getOrUndefined(yield* hosts.place(change));
  if (!place) return;
  if (isMerged(place.change)) {
    if (Option.exists(place.merged, (from) => from !== ask.commit))
      return { _tag: "over" } as const;
    yield* landing(run, place, place.change.mergedAs);
    return;
  }
  if (isClosed(place.change)) return { _tag: "over" } as const;
  if (Option.exists(place.waiting, ({ commit }) => commit === ask.commit)) return;
  if (entry === undefined) return { _tag: "over" } as const;
  const out = (yield* hosts.withdrawn(change)).find((each) => each.entry.request === entry);
  if (!out) return;
  return Option.contains(out.request, yield* takesOut(entry))
    ? ({ _tag: "stopped" } as const)
    : ({ _tag: "withdrawn", account: Option.getOrUndefined(out.account)?.name || null } as const);
});

/**
 * One look at a delivery whose job is over. `entry`: the request that it follows and that may still merge. `leaving`: how it ends was saved
 * already, by its own job or by an earlier look, and that is carried out. `owed`: a saved stop takes its own entry out. Else it only looks.
 */
export const settleOne = Effect.fnUntraced(function* (
  run: Known,
  number: ChangeRequest.ChangeRequestId["number"],
  { entry, why }: { readonly entry: string | undefined; readonly why: "leaving" | "owed" | "look" },
) {
  if (why !== "leaving") {
    const isOwed = why === "owed";
    const stopped = { _tag: "stopped" } as const;
    const end = isOwed ? stopped : yield* fateOf(run, idOf(run, number), entry);
    if (!end) return;
    yield* step((tx) =>
      Result.gen(function* () {
        // A look that was slower may have saved its merge.
        if (over(yield* saved(tx, run.owner))) return;
        const out = isOwed ? [run.own] : [];
        yield* append(tx, run.owner, { _tag: "leaving", ...rowOf(run), end, out });
      }),
    );
  }
  yield* finish(run, true);
});

const look = Effect.fnUntraced(
  function* (run: Run) {
    const now = yield* read(run);
    const ended = over(now);
    if (ended) return ended;
    if (Option.isSome(now.leaving)) {
      const { end } = now.leaving.value;
      return isQuiet(end) ? end : yield* finish(run);
    }
    const followed = Option.isSome(now.change);
    const first = yield* see(run, now, followed);
    if (first.lost) return yield* Effect.andThen(leave(run, now, first.lost), finish(run));
    if (!first.send) return first.look;
    if (!(yield* send(run, now, first.send))) return first.refused;
    // What the host shows now, never what its reply said.
    const after = yield* read(run);
    const last = yield* see(run, after, followed);
    return last.lost ? yield* Effect.andThen(leave(run, after, last.lost), finish(run)) : last.look;
  },
  Effect.catchTag(["HostUnavailable", "HostRefused", "HostUnreadable", "TooMany"], (error) =>
    Effect.fail(wait(error)),
  ),
);

/**
 * The host binds the resolved program and the stored first message, as for `BranchWrites`. One binding serves one delivery, and each
 * later ask of it comes with that same message. What is wanted is read from the message alone: an ask that says otherwise is invalid.
 */
function bind(binding: Binding) {
  const b = {
    ...binding,
    entry: { ...binding.entry },
    senders: structuredClone(binding.senders),
    relationships: structuredClone(binding.relationships),
    ci: [...binding.ci],
  };
  return {
    look: (input: unknown): Effect.Effect<Look, Pending | BranchRefused, Ledger | QueueHosts> =>
      Effect.gen(function* () {
        const ask = yield* Effect.try({
          try: () => {
            const first = Schema.decodeUnknownSync(Ask)(b.message);
            if (!isSame(Schema.decodeUnknownSync(Ask)(input), first))
              throw new Error("the ask is not its first message");
            return { kind: first._tag, commit: first.data.commit };
          },
          catch: (cause) => new BranchRefused({ reason: "invalid", cause: Redacted.make(cause) }),
        });
        const { owner, own } = yield* known(b, ask.commit);
        const found = yield* look({ b, ask, owner, own });
        // Its job is over, and so is this process: there is nobody to tell.
        return isQuiet(found) ? yield* denied() : found;
      }),
  };
}

/**
 * Follows one commit into its host's queue and to a verified merge, and asks the host to queue it at most once. When another commit takes
 * its place, somebody takes it out, or it can no longer merge, it takes its own request out of the queue first and then says so.
 */
export const Deliveries = {
  bind,
  /** The change a commit is the verified merge of, from what earlier looks saved. It asks no host. */
  landed: landedAs,
  /** How the delivery that one message began has ended, or none, from what earlier looks saved. It asks no host. */
  end: savedEnd,
};
