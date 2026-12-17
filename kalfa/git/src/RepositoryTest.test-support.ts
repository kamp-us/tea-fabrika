// The laws every adapter of `Repository` passes (S1 to S46). Not published: this
// package's own adapters run them. A runner gives a `Subject`: how to
// seed a history into its own kind of store, and `suite` runs every group of SharedLaws.test-support.ts on it. A subject
// that passes these laws answers as every other one does.
import { describe } from "@effect/vitest";
import type { Effect, Scope } from "effect";

import type * as CommitId from "./CommitId.ts";
import type { History } from "./History.test-support.ts";
import { settings } from "./Repository.test-support.ts";
import type * as Repository from "./Repository.ts";
import type * as Settings from "./Settings.ts";
import { GROUPS, runOf, title } from "./SharedLaws.test-support.ts";
import type * as Tree from "./Tree.ts";

/** Data with no live part: text, numbers, bytes, and lists and records of them. A fingerprint is one, read fresh. */
export type Plain =
  | string
  | number
  | boolean
  | null
  | Uint8Array
  | ReadonlyArray<Plain>
  | { readonly [key: string]: Plain };

/** A seeded store: the service to ask, the id each history commit got, and what the laws may look at. */
export interface Seeded {
  readonly repository: Repository.Repository["Service"];
  /** The id of each commit of the history, by index. */
  readonly ids: ReadonlyArray<CommitId.CommitId>;
  /** The tree id of each commit of the history, by index, as the seeder's own store has it. */
  readonly trees: ReadonlyArray<Tree.TreeId>;
  /**
   * The store read out as plain data when it runs, anything that changes when the store changes: a call must never
   * change it (S10). Two reads never share a part, so a change made in place shows (M8).
   */
  readonly fingerprint: Effect.Effect<Plain>;
  /** Text that must never appear in a span, such as the repository's path. */
  readonly hidden: ReadonlyArray<string>;
}

export interface Subject {
  readonly seed: (
    history: History,
    settings: Settings.Settings,
  ) => Effect.Effect<Seeded, never, Scope.Scope>;
}

export interface SuiteOptions {
  /** How many drawn textures each law checks. */
  readonly runs: number;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}

export { settings };

/** The laws of `fetch`, given beside `suite` as the laws of a commit edit are: an adapter that fetches runs `FetchTest.suite` beside `suite`. */
export * as FetchTest from "./Fetch.test-support.ts";

/** Every shared law, on one subject, in one describe: each group in the order `GROUPS` gives, so none is left out. */
export const suite = (name: string, subject: Subject, options: SuiteOptions): void => {
  describe(title(name), () => {
    for (const laws of Object.values(GROUPS)) {
      laws(subject, runOf(options));
    }
  });
};
