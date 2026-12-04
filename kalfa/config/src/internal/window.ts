/**
 * The quiet window of a group with a live setting: how long a configuration file must stay unchanged before the running program reads it again. It is a restart setting the package adds to such a group, so a flag, a variable and both files set it by the usual precedence.
 */
import * as Setting from "../Declaration.ts";
import { DurationText } from "./duration.ts";

/** The setting itself. A length of time is duration text, finite and above zero, as decision 0089 says, and is decoded to a `Duration` where the follower builds its window. */
export const debounce = Setting.make("config.watch.debounce", DurationText).pipe(
  Setting.withDefault("100 millis"),
  Setting.withDescription(
    "How long a configuration file must stay unchanged before a running program reads it again, as 100 millis.",
  ),
);

/** The settings a group is read with: its own, and the quiet window when one of them is live. */
export const watched = (settings: ReadonlyArray<Setting.Any>): ReadonlyArray<Setting.Any> =>
  settings.some((setting) => setting.live) ? [...settings, debounce] : settings;

/** The settings a group of `R` is read with: its own, and the quiet window when one of them is live. A group whose names are not literal types is taken as it is. */
export type Watched<R extends ReadonlyArray<Setting.Any>> = string extends R[number]["name"]
  ? R
  : true extends R[number]["live"]
    ? readonly [...R, typeof debounce]
    : R;
