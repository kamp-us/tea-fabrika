/**
 * The settings `@kalfa/codehost` reads: the most change requests one list read gives, how long an access grant lasts at most, and whether one may open
 * actions that were not asked.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its file and line. `CodeHost.make` takes only the values that passed.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Duration, Option, Schema } from "effect";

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

// Duration text is text that `Schema.DurationFromString` decodes to a finite length of time above zero, as `@kalfa/git`'s settings check it.
const isDurationText = (text: string): boolean =>
  Option.match(Option.getSuccess(Schema.decodeUnknownResult(Schema.DurationFromString)(text)), {
    onNone: () => false,
    onSome: (duration) => Duration.isFinite(duration) && Duration.isPositive(duration),
  });

/**
 * Schema for how long an access grant lasts: duration text above zero, such as `"1 hour"`. It stays text, so the setting is plain data.
 *
 * @category models
 */
export const Lasts = Schema.String.check(
  Schema.makeFilter((text: string) => isDurationText(text) || "Expected a length of time above zero, such as 1 hour"),
);

/**
 * How long an access grant lasts at most, from the moment it is asked. The host's own time wins when it is sooner.
 *
 * @category settings
 */
export const grantLasts = Setting.make("codehost.grant.lasts", Lasts).pipe(
  Setting.withDefault("1 hour"),
  Setting.withDescription("How long an access grant lasts at most. The host's own time wins when it is sooner."),
);

/**
 * Whether an access grant may open actions that were not asked. It never allows another repository.
 *
 * @category settings
 */
export const grantWider = Setting.make("codehost.grant.wider", Schema.Boolean).pipe(
  Setting.withDefault(false),
  Setting.withDescription("Whether an access grant may open actions that were not asked. Never another repository."),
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
