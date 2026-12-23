import type { CommitId } from "@kalfa/git/CommitId";
import { type Effect, Order, Schema } from "effect";

import { PostCheckWriter } from "./CodeHost.ts";
import type { PostCheckError } from "./Errors.ts";
import { CheckName } from "./internal/checkName.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

export { CheckName };

/** Waiting on a person is pending. A check the host gave up on has state none, not a missing name. */
export const CheckState = Schema.Literals(["Pending", "Passed", "Failed", "None"]);

export type CheckState = typeof CheckState.Type;

const encoder = new TextEncoder();
// Under `u` a whole pair is one code point, so only half of one matches.
const LONE_SURROGATE = /\p{Surrogate}/u;

/**
 * The text a check carries beside its state, 1 to 60,000 bytes of UTF-8 Markdown. Half a surrogate pair has no bytes, so a text with one is
 * refused. This is the limit of a post only: a check that another program wrote may hold more.
 */
export const CheckSummary = Schema.String.check(
  Schema.makeFilter(
    (text) =>
      text.length > 0 && !LONE_SURROGATE.test(text) && encoder.encode(text).byteLength <= 60_000,
    { expected: "a summary of 1 to 60,000 UTF-8 bytes" },
  ),
).pipe(Schema.brand("@kalfa/codehost/CheckSummary"));

export type CheckSummary = typeof CheckSummary.Type;

/** The name, the state and, when there is one, the summary to put on a repository's commit. */
export const CheckPost = Schema.Struct({
  name: CheckName,
  state: CheckState,
  summary: Schema.optionalKey(CheckSummary),
});

export type CheckPost = typeof CheckPost.Type;

/**
 * A named check on the commit asked about. Its summary is never cut, whoever wrote it, and has no key when the check carries no text. A GitHub
 * read takes one U+200B out at each `@` and each reference to one, also when another program wrote it.
 */
export class Check extends Schema.Class<Check, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Check",
)({
  name: CheckName,
  state: CheckState,
  summary: Schema.optionalKey(Schema.NonEmptyString),
}) {}

/** Puts one exact name on a commit through the current post check writer. A post without a summary leaves none. */
export const postCheck = (
  repository: RepositoryPath,
  commit: CommitId,
  post: CheckPost,
): Effect.Effect<Check, PostCheckError, PostCheckWriter> => {
  const write = Write.postCheck(repository, commit, post);

  return PostCheckWriter.use((writer) => writer.write(write));
};

/** The asked names split by state or absence. Each bucket keeps the ask's order and repeats. */
export interface Tally {
  readonly passed: ReadonlyArray<CheckName>;
  readonly failed: ReadonlyArray<CheckName>;
  readonly pending: ReadonlyArray<CheckName>;
  readonly none: ReadonlyArray<CheckName>;
  readonly missing: ReadonlyArray<CheckName>;
}

const UniqueChecks = Schema.Array(Check).check(
  Schema.makeFilter((checks) => new Set(checks.map((check) => check.name)).size === checks.length, {
    title: "one check per exact name",
  }),
);

const bucketFor: Readonly<Record<CheckState, Exclude<keyof Tally, "missing">>> = {
  Passed: "passed",
  Failed: "failed",
  Pending: "pending",
  None: "none",
};

/** The newest check of each exact name on one repository commit. */
export class CheckSet extends Schema.Class<CheckSet, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CheckSet",
)({
  checks: UniqueChecks,
}) {
  /** Takes candidates oldest to newest and keeps the last check per name, in exact string order. */
  static from(checks: ReadonlyArray<Check>): CheckSet {
    const newest = new Map<CheckName, Check>();
    for (const check of checks) {
      newest.set(check.name, check);
    }

    return new CheckSet({
      checks: [...newest.values()].toSorted((a, b) => Order.String(a.name, b.name)),
    });
  }

  /** Partitions only the asked names. A missing name differs from a check with state `None`. */
  tally(names: ReadonlyArray<CheckName>): Tally {
    const states = new Map(this.checks.map((check) => [check.name, check.state]));
    const tally: Record<keyof Tally, Array<CheckName>> = {
      passed: [],
      failed: [],
      pending: [],
      none: [],
      missing: [],
    };
    for (const name of names) {
      const state = states.get(name);
      tally[state === undefined ? "missing" : bucketFor[state]].push(name);
    }

    return tally;
  }
}
