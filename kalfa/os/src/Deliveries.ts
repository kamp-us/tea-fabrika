import { ChangeRequest, Read, RefRule, Write } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import { Permission } from "@kalfa/permissions";
import { Effect, Match, Option, Redacted, Result, Schema } from "effect";

import { model, permissions, readersOf } from "./Access.ts";
import { ciPaths, queueOf } from "./BranchSettings.ts";
import { barred, type Binding as Attempt, BranchRefused, standing } from "./BranchWrites.ts";
import { append, landedAs, type Row, saved } from "./DeliveryLedger.ts";
import { waiting as paused } from "./Pause.ts";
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
  | { readonly _tag: "landed"; readonly commit: CommitId };

interface Binding extends Omit<Attempt, "branch" | "attempt"> {
  /** The first message of this delivery, as it was saved. `request` is its id. */
  readonly message: Schema.Json;
  /** The paths that count as CI beside the ones that always do. */
  readonly ci: readonly string[];
  readonly most?: number;
}
interface Run {
  readonly b: Binding;
  readonly ask: { readonly kind: (typeof Ask.Type)["_tag"]; readonly commit: CommitId };
  readonly owner: EntryId;
}
type Saved = Result.Result.Success<ReturnType<typeof saved>>;

const proof = { _tag: "proof" } as const;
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
const rowOf = ({ b: { project, repository, name, id, request } }: Run) => ({
  project,
  repository,
  name,
  id,
  request,
});
const save = (run: Run, row: Row) => step((tx) => append(tx, run.owner, row));
const read = (run: Run) => step((tx) => saved(tx, run.owner));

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
const numberOf = ({ id }: Change) => id.number;
const idOf = ({ b }: Run, number: Change["id"]["number"]) =>
  new ChangeRequest.ChangeRequestId({ repository: b.repository, number });

/** The change this delivery follows: the one open change with the commit as its newest, else the one merged from it. */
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
  // A merge of another commit is shown and not followed for good: a new change may still hold this one.
  if (!found) return Option.map(Option.fromUndefinedOr(live.length ? undefined : rest), numberOf);
  const number = numberOf(found);
  yield* save(run, { _tag: "found", ...rowOf(run), change: number });
  return Option.some(number);
});

/** What the host still lacks for an open change, and the terms that was judged by. */
const judge = Effect.fnUntraced(function* ({ b, ask }: Run, change: Change) {
  const hosts = yield* QueueHosts;
  if (!isOpen(change) || change.newest !== ask.commit)
    return { missing: [{ _tag: "commit" }] as readonly Missing[], terms: undefined };
  const { repository } = b;
  const ci = ciPaths(b.ci);
  const rule = yield* hosts.rule(repository, change.target);
  const { conflicts, paths } = yield* hosts.landing(repository, change.target, ask.commit);
  const lacks = RefRule.missing({
    rule,
    ci,
    commit: ask.commit,
    author: change.author,
    reviews: yield* hosts.host.get(Read.Read.reviews(change.id)),
    checks: yield* hosts.host.get(Read.Read.checks(repository, ask.commit)),
    paths,
  });
  const missing: readonly Missing[] = [
    ...(conflicts ? [{ _tag: "merge" } as const] : []),
    ...lacks,
  ];
  return {
    missing,
    terms: Option.getOrUndefined(Option.map(rule, (held) => ({ rule: held, ci }))),
  };
});

/** A merge of the change, whoever asked for it. It lands this delivery only as a verified merge of the asked commit. */
const landing = Effect.fnUntraced(function* (
  run: Run,
  { change, merged }: Place,
  mergedAs: CommitId,
) {
  const { b, ask } = run;
  if (Option.isSome(merged) && merged.value !== ask.commit)
    return [{ _tag: "other", commit: merged.value, merged: true }] as const;
  const hosts = yield* QueueHosts;
  if (yield* hosts.sameChange(b.repository, change.target, ask.commit, mergedAs)) {
    yield* save(run, { _tag: "landed", ...rowOf(run), commit: ask.commit, merged: mergedAs });
    return { _tag: "landed", commit: mergedAs } as const;
  }
  return Option.isSome(merged)
    ? ({ _tag: "queued", commit: ask.commit, missing: [proof] } as const)
    : [proof];
});

/** One reading of the host: what to show, and the request to send when nothing at all is missing. It only reads the host. */
const see = Effect.fnUntraced(function* (run: Run, now: Saved) {
  const { b, ask } = run;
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
  const { change, waiting: entry } = place.value;
  if (isMerged(change)) {
    const end = yield* landing(run, place.value, change.mergedAs);
    return { look: "_tag" in end ? end : waiting(end), send: undefined };
  }
  if (Option.isSome(entry) && entry.value !== ask.commit)
    return {
      look: waiting([{ _tag: "other", commit: entry.value, merged: false }]),
      send: undefined,
    };
  // After a push the host never merges this entry, so what is judged below says that the commit is not the change's any more.
  if (Option.isSome(entry) && isOpen(change) && change.newest === ask.commit)
    return { look: { _tag: "queued", commit: ask.commit, missing: [] } as const, send: undefined };
  const { missing, terms } = yield* judge(run, change);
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
    // Another look saved a try since this one read the rows. Only one of the two may send on what it saw.
    if ((yield* saved(tx, owner)).tries !== now.tries) return yield* Result.fail(new Pending({}));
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
  const { b, ask, owner } = run;
  const hosts = yield* QueueHosts;
  const writer = yield* hosts.writer(b.repository);
  // The same for every try, so a host that keeps its first answer can make one entry only.
  const request = yield* digest([b.project, b.name, b.id, b.request, ask.commit]);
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
      AlreadyQueued: clear,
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

const look = Effect.fnUntraced(
  function* (run: Run) {
    const now = yield* read(run);
    if (Option.isSome(now.landed)) return { _tag: "landed", commit: now.landed.value } as const;
    const first = yield* see(run, now);
    if (!first.send) return first.look;
    if (!(yield* send(run, now, first.send))) return first.refused;
    // What the host shows now, never what its reply said.
    return (yield* see(run, yield* read(run))).look;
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
        const owner = EntryId.make(yield* digest([b.project, b.name, b.id, b.request]));
        return yield* look({ b, ask, owner });
      }),
  };
}

/** Follows one commit into its host's queue and to a verified merge, and asks the host to queue it at most once. */
export const Deliveries = {
  bind,
  /** The change a commit is the verified merge of, from what earlier looks saved. It asks no host. */
  landed: landedAs,
};
