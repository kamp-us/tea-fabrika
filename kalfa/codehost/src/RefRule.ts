/**
 * The host's rule for one target branch, and the one judge of whether a commit may land under it.
 *
 * **Details**
 *
 * The rule is data the host keeps: which checks must pass, and which paths need whose reviews. `missing` answers what a commit still lacks,
 * and only the empty list is a yes, so a reader that asks before it queues and a host that asks again as it queues judge alike. It takes host
 * reviews and host checks only: a verdict posted as a check, or given in a room, is no review.
 */
import type { CommitId } from "@kalfa/git/CommitId";
import * as Repository from "@kalfa/git/Repository";
import type { Path } from "@kalfa/git/Tree";
import { Effect, Glob, Option, Schema } from "effect";

import * as Author from "./Author.ts";
import type { CheckSet } from "./Check.ts";
import { AccountId } from "./HostAccount.ts";
import { CheckName } from "./internal/checkName.ts";
import * as Review from "./Review.ts";

/**
 * Whether a pattern ends in `/` or `/.`, is `.`, or has a `..` part and no braces. No path ends so or holds such a part, so it matches none.
 * Others match none too, such as `{docs/,src/}`: this is no full check.
 */
const isDead = (pattern: string): boolean =>
  /(?:^|\/)\.?$/u.test(pattern) ||
  // Braces may hold the step up in one of their parts alone.
  (!pattern.includes("{") && pattern.split("/").includes(".."));

/**
 * Schema for a path pattern, as Effect's `Glob` reads one. It is matched with `dot`, so a wildcard covers names that start with a dot.
 *
 * **Details**
 *
 * A pattern that ends in `/` or `/.`, is `.`, or has a `..` part and no braces is refused: it matches no path, so a need on it would ask
 * nothing and nobody would be told. A few others that match nothing are taken, such as `{docs/,src/}`.
 *
 * @category models
 */
export const Pattern = Schema.NonEmptyString.check(
  Schema.makeFilter((pattern) => !isDead(pattern), {
    title: "a pattern that does not end in `/` or step up with `..`",
  }),
);

/**
 * Schema for the reviews a change to some paths needs: how many approvals, from which accounts, and whether the host must say that each is a
 * person's.
 *
 * @category models
 */
export const Need = Schema.Struct({
  paths: Schema.NonEmptyArray(Pattern),
  approvals: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  from: Schema.Union([Schema.Literal("any"), Schema.NonEmptyArray(AccountId)]),
  person: Schema.Boolean,
});

export type Need = typeof Need.Type;

/**
 * Schema for a host's rule for one target branch: the checks that must pass, and the reviews a change needs by its paths.
 *
 * @category models
 */
export const RefRule = Schema.Struct({
  checks: Schema.Array(CheckName),
  needs: Schema.Array(Need),
});

export type RefRule = typeof RefRule.Type;

/**
 * Schema for the terms a caller judged by: the rule it read, and its own list of CI paths, which the rule must cover. A host that queues
 * judges by these too, so a rule loosened after the caller read it cannot let the commit in.
 *
 * @category models
 */
export const Terms = Schema.Struct({ rule: RefRule, ci: Schema.NonEmptyArray(Pattern) });

export type Terms = typeof Terms.Type;

/**
 * Schema for one thing a commit still lacks.
 *
 * **Details**
 *
 * `rule`: the host holds no rule or the changed paths cannot be read (`paths` is empty), or the rule does not ask a listed person's review of
 * these CI paths. `commit`: it is not the current patch set of an open change request. `checks`: these required checks have not passed.
 * `merge`: it conflicts with the target branch, which is for the change's author to mend. `review`: a change to these patterns still needs
 * reviews, a person's when `person` is true.
 *
 * @category models
 */
export const Missing = Schema.Union([
  Schema.TaggedStruct("rule", { paths: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("commit", {}),
  Schema.TaggedStruct("merge", {}),
  Schema.TaggedStruct("checks", { names: Schema.Array(CheckName) }),
  Schema.TaggedStruct("review", { paths: Schema.Array(Schema.String), person: Schema.Boolean }),
]).pipe(Schema.toTaggedUnion("_tag"));

export type Missing = typeof Missing.Type;

/**
 * What `missing` judges: the rule and the CI paths it must cover, the commit and who opened its change request, and what the host holds.
 *
 * @category models
 */
export interface Facts {
  /** The host's rule for the target branch, or none. */
  readonly rule: Option.Option<RefRule>;
  /** The CI patterns the rule must ask a listed person's review for. None: the rule is judged as it is. */
  readonly ci: ReadonlyArray<string>;
  readonly commit: CommitId;
  /** Who opened the change request: their own approval never counts. */
  readonly author: Author.Author;
  readonly reviews: Review.ReviewList;
  /** The checks on the commit. */
  readonly checks: CheckSet;
  /** Every path the change touches and its merge changes, as `changedPaths` reads them, or none when they cannot be read. */
  readonly paths: Option.Option<ReadonlyArray<Path>>;
}

/**
 * Whether a path matches one of the patterns. Without `dot` a wildcard passes over `.github` and every name like it. Without `./` before
 * both, a first folder such as `C:` is read as a root, which no wildcard matches.
 */
const matching = (patterns: ReadonlyArray<string>) => {
  // @effect-diagnostics-next-line experimentalApiUsage:off -- Effect's own glob, at the lockfile's version; laws Q1 and R4 hold what it matches
  const globs = patterns.map((each) => Glob.make(`./${each}`, { dot: true }));

  // @effect-diagnostics-next-line experimentalApiUsage:off -- as above
  return (path: Path): boolean => globs.some((glob) => Glob.match(glob, `./${path}`));
};

/** Whether a need asks for a listed person's review: what a CI path needs. */
const asksPerson = (need: Need): boolean =>
  need.person && need.approvals >= 1 && need.from !== "any";

/** Whether a need is met: enough counting approvals of the commit, and no newest answer of an account it names asks for changes. */
const isMet = (need: Need, at: Facts): boolean => {
  const named = at.reviews
    .newestPerReviewer()
    .filter(({ reviewer }) => need.from === "any" || need.from.includes(reviewer.id));
  const approvals = named.filter(
    (review) =>
      Review.Review.guards.Approve(review) &&
      review.commit === at.commit &&
      (!need.person || review.reviewer.kind === "person") &&
      !(Author.Author.guards.Account(at.author) && at.author.account.id === review.reviewer.id),
  );

  return approvals.length >= need.approvals && !named.some(Review.Review.guards.AskForChanges);
};

/**
 * What a commit still lacks under a rule. The empty list is the only yes.
 *
 * **Details**
 *
 * Each account counts by its newest answer on the change request. An approval counts for a need when it is of this very commit, from an
 * account the need names, not the change request's author, and, when the need asks for persons, that review says the account is a person's:
 * one the host did not say of does not count. A ghost is no account, so no approval of its change is taken as its own. An ask for changes from an account the need names holds the change back, on any commit, until that
 * account answers again or the host takes it back.
 *
 * Every changed path on the CI list needs one need that asks a listed person's review of it, else `rule` names the path, whatever the
 * reviews say. A list no account can satisfy is still a rule: it waits as `review`.
 *
 * @category predicates
 */
export const missing = (at: Facts): ReadonlyArray<Missing> => {
  if (Option.isNone(at.rule)) {
    return [{ _tag: "rule", paths: [] }];
  }

  const { checks, needs } = at.rule.value;
  const { passed } = at.checks.tally(checks);
  const names = checks.filter((name) => !passed.includes(name));
  const red: ReadonlyArray<Missing> = names.length > 0 ? [{ _tag: "checks", names }] : [];

  if (Option.isNone(at.paths)) {
    return [{ _tag: "rule", paths: [] }, ...red];
  }

  const paths = at.paths.value;
  const touched = needs.filter((need) => paths.some(matching(need.paths)));
  const isCovered = matching(touched.filter(asksPerson).flatMap((need) => need.paths));
  const loose = paths.filter(matching(at.ci)).filter((path) => !isCovered(path));

  return [
    ...(loose.length > 0 ? [{ _tag: "rule", paths: loose } as const] : []),
    ...red,
    ...touched
      .filter((need) => !isMet(need, at))
      .map((need) => ({ _tag: "review", paths: need.paths, person: need.person }) as const),
  ];
};

/**
 * Reads every path a change touches and every path its merge changes: the files that differ between the change's merge base with the target
 * branch's commit and the change's commit, and those that differ between the target's commit and the merge made on it.
 *
 * **Details**
 *
 * Both are needed. Git's merge follows a rename, so when the target moved a file, the change to it lands under a path the change never
 * touched. And a change to a file the target moved away lands elsewhere, though the change is still one to the old path.
 *
 * `merged` is the merge of `commit` made on `target` itself. Give none only when there is no such merge: the change's own paths alone are no
 * yes, only a way to see early what is missing. A rename is a delete and an add, so both its names are there. None when a diff cannot be
 * read, such as one too large, or when there is no one merge base: `missing` then waits.
 *
 * @category getters
 */
export const changedPaths = Effect.fnUntraced(
  function* (change: {
    readonly target: CommitId;
    readonly commit: CommitId;
    readonly merged: Option.Option<CommitId>;
  }) {
    const git = yield* Repository.Repository;
    const [base, ...others] = yield* git.mergeBases(change.target, change.commit);

    if (base === undefined || others.length > 0) {
      return Option.none<ReadonlyArray<Path>>();
    }

    const own = yield* git.diff(base, change.commit);
    const landing = Option.isSome(change.merged)
      ? yield* git.diff(change.target, change.merged.value)
      : [];

    return Option.some([...new Set([...own, ...landing].map((each) => each.path))]);
  },
  Effect.catchTag(
    ["NoSuchCommit", "TooMany", "HistoryTooShort", "NotUtf8", "NotAFile", "DiffTooLarge"],
    () => Effect.succeedNone,
  ),
);
