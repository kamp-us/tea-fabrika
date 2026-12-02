/** The six settings Code hosting names on one repository. */
import * as Ref from "@kalfa/git/Ref";
import type { Effect } from "effect";
import { Predicate, Schema, SchemaParser } from "effect";
import { HostSettingsWriter } from "./CodeHost.ts";
import type { SettingRefused, WriteError } from "./Errors.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { Write } from "./Write.ts";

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

const patchFields = Schema.Struct({
  mergeCommit: Schema.optionalKey(fields.mergeCommit),
  squash: Schema.optionalKey(fields.squash),
  rebase: Schema.optionalKey(fields.rebase),
  defaultBranch: Schema.optionalKey(fields.defaultBranch),
  deleteSourceBranch: Schema.optionalKey(fields.deleteSourceBranch),
  autoMerge: Schema.optionalKey(fields.autoMerge),
});

/** Values supplied for comparison, with omitted fields left out. */
export const Patch = Schema.declareConstructor<typeof patchFields.Type, typeof patchFields.Encoded>()(
  [patchFields],
  ([codec]) =>
    (input, _ast, options) => {
      if (!Predicate.isObject(input)) return SchemaParser.decodeUnknownEffect(codec)(input, options);
      // The struct parser can read inherited properties. Pass it only known own keys.
      const own = Object.fromEntries(
        orderedFields.filter((key) => Object.hasOwn(input, key)).map((key) => [key, input[key]]),
      );
      Reflect.setPrototypeOf(own, null);
      return SchemaParser.decodeUnknownEffect(codec)(own, options);
    },
);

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

/** Applies the supplied fields through the host's dedicated writer and returns its full settings answer. */
export const putHostSettings = (
  repository: RepositoryPath,
  patch: Patch,
): Effect.Effect<HostSettings, WriteError | SettingRefused, HostSettingsWriter> => {
  const write = Write.putHostSettings(repository, patch);
  return HostSettingsWriter.use((writer) => writer.write(write));
};
