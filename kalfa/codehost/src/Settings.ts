/**
 * The settings `@kalfa/codehost` reads: the most items one list read accepts, how long an access grant lasts at most, and whether one may open
 * actions that were not asked.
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
export const Most = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
  Schema.brand("@kalfa/codehost/Most"),
);

export type Most = typeof Most.Type;

/**
 * The most items one list read accepts. A longer list fails with `TooMany`, and is never cut. An issue read gives a page of at most this many instead.
 *
 * @category settings
 */
export const listMost = Setting.make("codehost.list.most", Most).pipe(
  Setting.withDefault(Most.make(500)),
  Setting.withDescription(
    "The most items one list read accepts, before folding repeated check names. A longer list fails with TooMany; it is never cut. An issue read gives a page of at most this many instead.",
  ),
);

/**
 * Schema for how long an access grant lasts: duration text above zero, such as `"1 hour"`, by `@kalfa/config`'s one rule. It stays text, so the setting is plain data.
 *
 * @category models
 */
export const Lasts = Setting.DurationText;

/**
 * How long an access grant lasts at most, from the moment it is asked. The host's own time wins when it is sooner.
 *
 * @category settings
 */
export const grantLasts = Setting.make("codehost.grant.lasts", Lasts).pipe(
  Setting.withDefault("1 hour"),
  Setting.withDescription(
    "How long an access grant lasts at most. The host's own time wins when it is sooner.",
  ),
);

/**
 * Whether an access grant may open actions that were not asked. It never allows another repository.
 *
 * @category settings
 */
export const grantWider = Setting.make("codehost.grant.wider", Schema.Boolean).pipe(
  Setting.withDefault(false),
  Setting.withDescription(
    "Whether an access grant may open actions that were not asked. Never another repository.",
  ),
);

/**
 * Every setting of the package, for an app to join into its own group.
 *
 * @category settings
 */
export const all = [listMost, grantLasts, grantWider] as const;

/**
 * The values an app's group gives for these settings, which `CodeHost.make` takes.
 *
 * @category models
 */
export type Values = Pick<SettingGroup.Values<typeof all>, "most">;

/**
 * The values an app's group gives for the settings of an access grant, which `AccessGrant.make` takes.
 *
 * @category models
 */
export type GrantValues = Pick<SettingGroup.Values<typeof all>, "lasts" | "wider">;
