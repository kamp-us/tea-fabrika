// Land: `sev.ts land <pr> <sha>`, the one admin merge of a sev, with every check it needs read by
// code instead of held in the commander's memory (on 2026-11-28 two were nearly missed). Today's lead
// tooling; it is not product.
//
//   refuses unless   the pull request is open and its head is <sha>
//                    the head is 0 commits behind main
//                    ci-required, changes and typecheck are a success at <sha>, and select a success or skipped
//                    a review comment, by an author GitHub trusts, answers done and names <sha>
//                    the sev names its branch: on the sev0's allow list, or the sev1's named fix
//                    no other land is in flight
//   then             writes `landing`, reads the log anew (the first land in flight wins a race),
//                    admin-merges over REST pinned to <sha>, and writes `landed` or `unlanded`
//
// The checks are the sev's own (the sev skill's admin merge); this file only reads them. Every call is
// REST, through Rest.
import { Array as Arr, Console, Duration, DateTime, Effect, Option, Schema } from "effect";
import { Alerts } from "./Alerts.ts";
import * as Level from "./Level.ts";
import * as Rest from "./Rest.ts";

/** The checks whose success at the head a land needs; `select` may be skipped, as CI skips it by design. */
export const REQUIRED = ["ci-required", "changes", "typecheck"] as const;

/** A check that must have run, with a success, or been skipped. */
export const SKIPPABLE = ["select"] as const;

/** A land in flight longer than this is read as one whose session died, and blocks no other. */
export const STALE = Duration.minutes(15);

/** The authors whose review comment counts: GitHub's owner, organization member and collaborator. */
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"] as const;

/** What a land is decided on, read from GitHub and the sev log. */
export type Facts = {
  readonly pr: { readonly number: number; readonly state: string; readonly sha: string; readonly branch: string };
  /** How many commits main has that the head lacks. */
  readonly behind: number;
  /** Each check's conclusion at the head, by name; `null` while it runs. A check with two runs keeps its newest. */
  readonly checks: Readonly<Record<string, string | null>>;
  /** The bodies of the pull request's comments by trusted authors. */
  readonly reviews: ReadonlyArray<string>;
  /** The branches the sev names: the open sev0's allow list, or the sev1's named fix; `null` with no sev on. */
  readonly named: ReadonlyArray<string> | null;
  /** A land in flight that is not stale, other than this one. */
  readonly inFlight: { readonly pr: number; readonly sha: string } | null;
};

/** Whether a review comment answers done for head `sha`: its `answer: done` line, and the sha's first 7 characters. */
export const reviewed = (body: string, sha: string): boolean =>
  /^\s*answer:\s*done\b/im.test(body) && body.includes(sha.slice(0, 7));

/** Each reason the land of head `sha` is refused; none when it may land. */
export const refusals = (f: Facts, sha: string): ReadonlyArray<string> => {
  const reasons: Array<string> = [];

  if (!/^[0-9a-f]{40}$/.test(sha)) {
    reasons.push(`${sha} is not a full head sha`);
  }

  if (f.pr.state !== "open") {
    reasons.push(`pull request ${f.pr.number} is ${f.pr.state}, not open`);
  }

  if (f.pr.sha !== sha) {
    reasons.push(`pull request ${f.pr.number}'s head is ${f.pr.sha}, not ${sha}`);
  }

  if (f.behind !== 0) {
    reasons.push(`the head is ${f.behind} commits behind main: merge main in, wait for CI, and send the new sha`);
  }

  for (const name of REQUIRED) {
    const got = f.checks[name];

    if (got !== "success") {
      reasons.push(`${name} is ${got === undefined ? "missing" : (got ?? "still running")} at the head, not a success`);
    }
  }

  for (const name of SKIPPABLE) {
    const got = f.checks[name];

    if (got !== "success" && got !== "skipped") {
      reasons.push(
        `${name} is ${got === undefined ? "missing" : (got ?? "still running")} at the head, not a success or skipped`,
      );
    }
  }

  if (!Arr.some(f.reviews, (body) => reviewed(body, sha))) {
    reasons.push(`no review comment answers done for ${sha.slice(0, 9)}`);
  }

  if (f.named === null) {
    reasons.push("no sev is on: this lands through the merge queue");
  } else if (!f.named.includes(f.pr.branch)) {
    reasons.push(
      `${f.pr.branch} is not a branch the sev names (${Arr.join(f.named, ", ") || "none"}): next, allow or fix it first`,
    );
  }

  if (f.inFlight !== null) {
    reasons.push(`pull request ${f.inFlight.pr} at ${f.inFlight.sha.slice(0, 9)} is landing: one merge at a time`);
  }

  return reasons;
};

/**
 * The oldest land in flight the log holds, other than `pr`'s when one is given: a `landing` with no
 * `landed` or `unlanded` after it, younger than STALE at `now`.
 */
export const inFlight = (
  entries: ReadonlyArray<Level.Entry>,
  now: DateTime.Utc,
  pr: number | null = null,
): { readonly pr: number; readonly sha: string } | null => {
  const open = new Map<number, { readonly at: string; readonly pr: number; readonly sha: string }>();

  for (const e of entries) {
    if (e._tag === "landing") {
      open.set(e.pr, e);
    } else if (e._tag === "landed" || e._tag === "unlanded") {
      open.delete(e.pr);
    }
  }

  const live = Arr.filter([...open.values()], (e) =>
    Option.match(DateTime.make(e.at), {
      onNone: () => false,
      onSome: (at) => DateTime.isLessThan(now, DateTime.addDuration(at, STALE)),
    }),
  );

  const other = Arr.findFirst(live, (e) => e.pr !== pr);

  return Option.match(other, { onNone: () => null, onSome: (e) => ({ pr: e.pr, sha: e.sha }) });
};

const Pull = Schema.fromJsonString(
  Schema.Struct({
    number: Schema.Finite,
    state: Schema.String,
    head: Schema.Struct({ sha: Schema.String, ref: Schema.String }),
  }),
);

const Compare = Schema.fromJsonString(Schema.Struct({ behind_by: Schema.Finite }));

const Checks = Schema.fromJsonString(
  Schema.Struct({
    check_runs: Schema.Array(
      Schema.Struct({ id: Schema.Finite, name: Schema.String, conclusion: Schema.NullOr(Schema.String) }),
    ),
  }),
);

const Comments = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ body: Schema.String, author_association: Schema.String })),
);

const Merged = Schema.fromJsonString(Schema.Struct({ sha: Schema.String, merged: Schema.Boolean }));

/** The facts a land is decided on: four REST reads, and the sev log. */
export const facts = Effect.fn("Land.facts")(function* (repo: string, home: string, number: number) {
  const rest = yield* Rest.Rest;
  const pull = yield* Schema.decodeEffect(Pull)(yield* rest.call("GET", `repos/${repo}/pulls/${number}`));
  const sha = pull.head.sha;
  const compare = yield* Schema.decodeEffect(Compare)(yield* rest.call("GET", `repos/${repo}/compare/main...${sha}`));

  const runs = yield* Schema.decodeEffect(Checks)(
    yield* rest.call("GET", `repos/${repo}/commits/${sha}/check-runs?per_page=100`),
  );

  // A check run again keeps its newest run: the one with the highest id.
  const checks: Record<string, string | null> = {};
  const newest: Record<string, number> = {};

  for (const run of runs.check_runs) {
    if ((newest[run.name] ?? -1) < run.id) {
      newest[run.name] = run.id;
      checks[run.name] = run.conclusion;
    }
  }

  const bodies = yield* Rest.pages(`repos/${repo}/issues/${number}/comments`, 20);

  const comments = (yield* Effect.forEach(bodies, (b) => Schema.decodeEffect(Comments)(b), {
    concurrency: "unbounded",
  })).flat();

  const reviews = Arr.flatMap(comments, (c) => (Arr.contains(TRUSTED, c.author_association) ? [c.body] : []));

  const { entries, sev0 } = yield* Level.read(home, true);
  const open = sev0._tag === "open" ? [] : yield* (yield* Alerts).open;
  const fix = Level.sev1Fix(entries, open);
  const named = sev0._tag === "open" ? sev0.allow : open.length > 0 && fix !== null ? [fix] : null;

  return {
    pr: { number: pull.number, state: pull.state, sha, branch: pull.head.ref },
    behind: compare.behind_by,
    checks,
    reviews,
    named,
    inFlight: inFlight(entries, yield* DateTime.now, number),
  } satisfies Facts;
});

/** Lands pull request `number` at head `sha` when nothing refuses it; refused with every reason when something does. */
export const land = Effect.fn("Land.land")(function* (repo: string, home: string, number: number, sha: string) {
  const rest = yield* Rest.Rest;
  const f = yield* facts(repo, home, number);
  const reasons = refusals(f, sha);

  if (reasons.length > 0) {
    return yield* Level.Refused.make({ reason: `land ${number} refused:\n  ${Arr.join(reasons, "\n  ")}` });
  }

  yield* Level.write(
    home,
    Level.Entry.cases.landing.make({ at: yield* Level.now, pr: number, sha, branch: f.pr.branch }),
  );

  // Two sessions that checked at once both wrote `landing`: the first in the log wins, the other stands down.
  const first = inFlight((yield* Level.read(home, true)).entries, yield* DateTime.now);

  if (first !== null && first.pr !== number) {
    const reason = `pull request ${first.pr} began landing first: one merge at a time`;
    yield* Level.write(home, Level.Entry.cases.unlanded.make({ at: yield* Level.now, pr: number, reason }));

    return yield* Level.Refused.make({ reason: `land ${number} refused: ${reason}` });
  }

  const merged = yield* Effect.result(
    rest.call("PUT", `repos/${repo}/pulls/${number}/merge`, { merge_method: "squash", sha }),
  );

  if (merged._tag === "Failure") {
    const reason = merged.failure.reason;
    yield* Level.write(home, Level.Entry.cases.unlanded.make({ at: yield* Level.now, pr: number, reason }));

    return yield* Level.Refused.make({ reason: `land ${number}: GitHub refused the merge: ${reason}` });
  }

  const answer = yield* Schema.decodeEffect(Merged)(merged.success);
  yield* Level.write(home, Level.Entry.cases.landed.make({ at: yield* Level.now, pr: number, sha, merge: answer.sha }));
  yield* Console.log(`sev: landed ${number} at ${sha} as ${answer.sha}`);

  return answer.sha;
});
