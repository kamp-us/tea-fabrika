/** Which build answers for a commit, what its evidence proves, and the words of a failure. */
import { stripVTControlCharacters } from "node:util";

import { type Build, BuildHost, type Errors, Fact, type Settings, Slots } from "@kalfa/ci";
import type * as Local from "@kalfa/ci/local";
import type * as ci from "@kalfa/fabrika/ci";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Ledger } from "@kalfa/ledger";
import { Array as Arr, Data, Effect, Equal, Option, Predicate, Result } from "effect";

import { entriesOf, type View } from "./TicketHistory.ts";

type Outcome = typeof ci.checked.success.Type;
type Asked = Slots.Slots["builds"][number]["asked"];

/** What one build's evidence proves now. Only `Settled` is an answer, and the others are looked at again. */
export type Judged = Data.TaggedEnum<{
  Settled: { readonly outcome: Outcome };
  /** The build waits for a slot or still runs. */
  Pending: {};
  /** The host has no record of a build that CI seated, so these required jobs have no proof. */
  Missing: { readonly jobs: readonly Build.JobName[] };
  /** The evidence does not decode, or it decodes and contradicts CI's record. */
  Unreadable: { readonly reason: "damaged" | "disagrees" };
}>;
export const Judged = Data.taggedEnum<Judged>();

/** The size of a value as the Ledger keeps it: its JSON, in UTF-8 bytes. */
export const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** What a text adds to a JSON string, without the quotes around it. */
const cost = (text: string) => size(text) - size("");

const shown = (log: string) =>
  stripVTControlCharacters(log)
    .replace(/[^\P{Cc}\t\n]|\p{Cs}/gu, "")
    .trimEnd();

/** The most of the text's end that costs at most `room`. A cut starts on a line when one fits. */
const endOf = (text: string, room: number) => {
  if (cost(text) <= room) return text;
  const characters = [...text];
  let start = characters.length;
  let left = room;
  while (start > 0 && (left -= cost(characters[start - 1]!)) >= 0) start--;
  const cut = characters.slice(start).join("");
  return characters[start - 1] === "\n" ? cut : cut.slice(cut.indexOf("\n") + 1);
};

/** Said above the end of a log whose start is left out. */
const cut = "(cut, this is the end)\n";

/** As much of the text's end as `room` holds under its title, with the cut said, or nothing. */
const ending = (title: string, text: string, room: number) => {
  const tail = endOf(text, room - cost(title + cut));
  return tail && title + cut + tail;
};

/** A saved failure's why in at most `bytes` as JSON: its failed jobs, then the end of its logs. */
export const shorten = (why: string, bytes: number) => {
  if (size(why) <= bytes) return why;
  const at = why.indexOf("\n\n");
  const jobs = at < 0 ? why : why.slice(0, at);
  if (size(jobs) > bytes)
    return ending("", jobs, bytes - size("")) || endOf(jobs, bytes - size(""));
  return jobs + (at < 0 ? "" : ending("\n\n", why.slice(at + 2), bytes - size(jobs)));
};

/** The failed jobs' exits on one line, then the end of each one's log in what room is left. */
const explain = (
  [first, ...rest]: Arr.NonEmptyReadonlyArray<{
    readonly name: Build.JobName;
    readonly code: number;
    readonly log: string;
  }>,
  bytes: number,
) => {
  const note = ({ name, code }: typeof first) => name + " exit " + code;
  // `whyBytes` leaves room for one job's name, whatever its length.
  let why = note(first);
  for (const job of rest) {
    const next = why + ", " + note(job);
    if (size(next) > bytes) return why;
    why = next;
  }
  const blocks = [first, ...rest].flatMap(({ name, log }) => {
    const title = "\n\n" + name + ":\n";
    const text = shown(log);
    return text ? [{ name, title, text, whole: cost(title + text) }] : [];
  });
  // The shortest goes first, so what it leaves of its equal share is there for the longer ones.
  let room = bytes - size(why);
  const kept = new Map<Build.JobName, string>();
  for (const [i, { name, title, text, whole }] of blocks
    .toSorted((a, b) => a.whole - b.whole)
    .entries()) {
    const share = Math.floor(room / (blocks.length - i));
    const block = whole <= share ? title + text : ending(title, text, share);
    if (!block) continue;
    kept.set(name, block);
    room -= cost(block);
  }
  return why + blocks.map(({ name }) => kept.get(name) ?? "").join("");
};

/**
 * Join CI's record of one build with the host's evidence of the same build, by the saved rule.
 * `bytes` is the most a failure's `why` may take as JSON.
 */
export const judge = ({
  build,
  evidence,
  jobs,
  bytes,
}: {
  readonly build: Build.Build;
  readonly evidence: Result.Result<Option.Option<typeof Local.Evidence.Type>, Errors.HostError>;
  readonly jobs: readonly Fact.Job[];
  readonly bytes: number;
}): Judged => {
  if (Predicate.isTagged(build, "Waiting")) return Judged.Pending();
  if (Result.isFailure(evidence)) return Judged.Unreadable({ reason: "damaged" });
  const required = jobs.filter((job) => job.counts).map((job) => job.name);
  if (Option.isNone(evidence.success)) return Judged.Missing({ jobs: required });
  const { request, actual, outcomes, logs = {}, state } = evidence.success.value;
  const disagrees = Judged.Unreadable({ reason: "disagrees" });
  if (
    request.commit !== build.commit ||
    request.build !== build.build ||
    !Equal.equals(
      request.jobs,
      jobs.map((job) => job.name),
    )
  )
    return disagrees;
  // The host may end first. CI's record then follows.
  if (Predicate.isTagged(build, "Running")) return Judged.Pending();
  const { HostCanceled, HostEnded } = BuildHost.HostBuild.guards;
  if (Predicate.isTagged(build, "Canceled"))
    return HostCanceled(state)
      ? Judged.Settled({ outcome: { _tag: "canceled", account: state.account ?? null } })
      : disagrees;
  if (!HostEnded(state) || actual !== build.commit || !Equal.equals(state.jobs, build.jobs))
    return disagrees;
  const failed = [];
  for (const name of required) {
    const exit = outcomes[name];
    // The report and the job's own exit must both be there and say the same.
    if (
      !exit ||
      !Predicate.isTagged(exit, "Exited") ||
      state.jobs[name] !== (exit.code === 0 ? "passed" : "failed")
    )
      return disagrees;
    if (exit.code === 0) continue;
    // A job may be called "constructor", and its log may be lost.
    const log = Object.hasOwn(logs, name) ? (logs[name] ?? "") : "";
    failed.push({ name, code: exit.code, log });
  }
  return Judged.Settled({
    outcome: Arr.isReadonlyArrayNonEmpty(failed)
      ? { _tag: "failed", why: explain(failed, bytes) }
      : { _tag: "passed", commit: actual },
  });
};

/**
 * The newest build of this commit that was asked to run every job counting today, with its own jobs in
 * their own order, each marked with whether it counts today. Jobs of two builds are never put together.
 */
export const select = (
  slots: Slots.Slots,
  commit: CommitId,
  today: readonly Fact.Job[],
): Option.Option<Asked> => {
  const required = today.filter((job) => job.counts).map((job) => job.name);
  return Option.fromUndefinedOr(
    slots.builds.findLast(
      ({ asked }) =>
        asked.commit === commit &&
        required.every((name) => asked.jobs.some((job) => job.name === name)),
    ),
  ).pipe(
    Option.map(({ asked }) => ({
      ...asked,
      jobs: Arr.map(asked.jobs, ({ name }) => ({ name, counts: required.includes(name) })),
    })),
  );
};

/** CI's record of a repository's builds, read here and not asked of a second CI, which would start work of its own. */
const slotsIn = (view: View, { repository, values }: Record) =>
  Result.gen(function* () {
    let slots = Slots.Slots.empty(values);
    for (const entry of yield* entriesOf(view, "ci/" + repository))
      slots = (yield* slots.apply(yield* Fact.fromEntry(entry))).slots;
    return slots;
  });
interface Record {
  readonly repository: Build.Repository;
  readonly values: Settings.Values;
}

/**
 * The build that proves a commit for every job that counts today. `none`: the newest such build did not pass, or there is none. `waiting`:
 * its end is not proven yet. A read that fails is a failure.
 */
export const provenBuild = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  builds: Pick<Local.Builds["Service"], "read">,
  record: Record,
  commit: CommitId,
) {
  const { found } = yield* ledger.transaction((tx) => ({ found: slotsIn(tx, record) }));
  const slots = yield* Effect.fromResult(found);
  const asked = Option.getOrUndefined(select(slots, commit, record.values.jobs));
  if (!asked) return { _tag: "none" } as const;
  const { build, jobs } = asked;
  const now = yield* Effect.fromOption(slots.build(build));
  const work = new Slots.Start({ build, commit, jobs: Arr.map(jobs, ({ name }) => name) });
  const evidence = yield* Effect.result(builds.read(work));
  // Nobody reads the why of a failure here.
  const judged = judge({ build: now, evidence, jobs, bytes: 256 });
  if (!Judged.$is("Settled")(judged)) return { _tag: "waiting" } as const;
  if (judged.outcome._tag !== "passed") return { _tag: "none" } as const;
  const required = jobs.filter(({ counts }) => counts).map(({ name }) => name);
  return { _tag: "passed", build, jobs: required } as const;
});
