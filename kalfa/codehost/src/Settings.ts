/**
 * The settings `@kalfa/codehost` reads: the most change requests one list read gives.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its file and line. `CodeHost.make` takes only the values that passed.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

/**
 * Schema for the most items one list read gives: a whole number from 1.
 *
 * @category models
 */
export const Most = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(Schema.brand("@kalfa/codehost/Most"));

export type Most = typeof Most.Type;

/**
 * The most change requests one list read gives. A longer list fails with `TooMany`, and is never cut.
 *
 * @category settings
 */
export const listMost = Setting.make("codehost.list.most", Most).pipe(
  Setting.withDefault(Most.make(500)),
  Setting.withDescription(
    "The most change requests one list read gives. A longer list fails with TooMany; it is never cut.",
  ),
);

/**
 * Every setting of the package, for an app to join into its own group.
 *
 * @category settings
 */
export const all = [listMost] as const;

/**
 * The values an app's group gives for these settings, which `CodeHost.make` takes.
 *
 * @category models
 */
export type Values = Pick<SettingGroup.Values<typeof all>, "most">;
