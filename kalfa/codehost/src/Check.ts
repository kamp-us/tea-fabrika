import type { CommitId } from "@kalfa/git/CommitId";
import { type Effect, Order, Schema } from "effect";

import { PostCheckWriter } from "./CodeHost.ts";
import type { PostCheckError } from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

/** The check's exact name as given by the host. */
export const CheckName = Schema.String.pipe(Schema.brand("@kalfa/codehost/CheckName"));

export type CheckName = typeof CheckName.Type;

/** Waiting on a person is pending. A check the host gave up on has state none, not a missing name. */
export const CheckState = Schema.Literals(["Pending", "Passed", "Failed", "None"]);

export type CheckState = typeof CheckState.Type;

/** The name and state to put on a repository's commit. */
export const CheckPost = Schema.Struct({
  name: CheckName,
  state: CheckState,
});

export type CheckPost = typeof CheckPost.Type;

/** A named check on the commit asked about. */
export class Check extends Schema.Class<Check, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Check",
)({
  name: CheckName,
  state: CheckState,
}) {}

/** Puts one exact name on a commit through the current post check writer. */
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
