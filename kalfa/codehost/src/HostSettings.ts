/** The six settings Code hosting names on one repository. */
import * as Ref from "@kalfa/git/Ref";
import { Schema } from "effect";

const fields = {
  mergeCommit: Schema.Boolean,
  squash: Schema.Boolean,
  rebase: Schema.Boolean,
  defaultBranch: Ref.BranchName,
  deleteSourceBranch: Schema.Boolean,
  autoMerge: Schema.Boolean,
};

/** One of the six host settings. */
export type Field = keyof typeof fields;

const orderedFields: ReadonlyArray<Field> = [
  "mergeCommit",
  "squash",
  "rebase",
  "defaultBranch",
  "deleteSourceBranch",
  "autoMerge",
];

/** Values supplied for comparison, with omitted fields left out. */
export const Patch = Schema.Struct({
  mergeCommit: Schema.optionalKey(fields.mergeCommit),
  squash: Schema.optionalKey(fields.squash),
  rebase: Schema.optionalKey(fields.rebase),
  defaultBranch: Schema.optionalKey(fields.defaultBranch),
  deleteSourceBranch: Schema.optionalKey(fields.deleteSourceBranch),
  autoMerge: Schema.optionalKey(fields.autoMerge),
});

/** The host settings patch as a value. */
export type Patch = typeof Patch.Type;

/** The host's merge offers, default branch, source branch deletion and auto-merge allowance. */
export class HostSettings extends Schema.Class<HostSettings, { readonly brand: unique symbol }>(
  "@kalfa/codehost/HostSettings",
)(fields) {
  /** Names the supplied fields that differ, in declaration order, without applying the patch. */
  differences(patch: Patch): ReadonlyArray<Field> {
    return orderedFields.filter((field) => Object.hasOwn(patch, field) && patch[field] !== this[field]);
  }
}
