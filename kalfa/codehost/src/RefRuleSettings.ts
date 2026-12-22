/**
 * The setting a project's own file writes its ref rules in, and the rule it makes for a target branch.
 *
 * **Details**
 *
 * The file names people and reviews. It never names the required checks or the CI paths: the app gives those from the settings that own
 * them, so no list is written twice. No key has a default, since a forgotten one would loosen the rule.
 */
import { Setting } from "@kalfa/config";
import * as Ref from "@kalfa/git/Ref";
import { Schema } from "effect";

import { AccountId } from "./HostAccount.ts";
import { Need, type RefRule, type Terms } from "./RefRule.ts";

/**
 * Schema for one target branch's table: the accounts whose review a change to CI needs, and the reviews other paths need.
 *
 * @category models
 */
export const Branch = Schema.Struct({
  qualified: Schema.NonEmptyArray(AccountId),
  needs: Schema.Array(Need),
});

export type Branch = typeof Branch.Type;

/**
 * `codehost.rules`, a table for each target branch. It has no default, and only the project's own file may set it.
 *
 * @category settings
 */
export const rules = Setting.make(
  "codehost.rules",
  Schema.Record(Ref.BranchName, Branch).check(Schema.isMinProperties(1)),
).pipe(
  Setting.files(["repo"]),
  Setting.fileOnly,
  Setting.withDescription(
    "For each target branch, the ids of the accounts whose review a change to CI needs, as qualified, and the reviews other paths need, as needs.",
  ),
);

/**
 * The rule of a target branch: these checks, one listed person's review of every CI path, then what the branch's table adds.
 *
 * @category constructors
 */
export const toRule = (
  { qualified, needs }: Branch,
  { checks, ci }: Pick<RefRule, "checks"> & Pick<Terms, "ci">,
): RefRule => ({
  checks,
  needs: [{ paths: ci, approvals: 1, from: qualified, person: true }, ...needs],
});
