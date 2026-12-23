/**
 * The settings of the git package: the limits every call keeps, and who the commits it writes name as their committer.
 *
 * **Details**
 *
 * Every value is required, with no default: the app gives each one where it builds the layer. A setting's value is plain data, so a time limit is duration text such as `"10 seconds"`, by the same rule as `@kalfa/config`'s `Setting.DurationText`, and `timeLimit` and `remoteLimit` decode them.
 */
import { Duration, Option, Schema } from "effect";

import * as Commit from "./Commit.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

// Duration text, by the same rule as `@kalfa/config`'s `Setting.DurationText`, copied as it is: one pattern, so it has a JSON Schema form, and every
// text it takes `Schema.DurationFromString` reads as finite and above zero. Git keeps its own copy because it imports no kalfa package
// (`kalfa/AGENTS.md`; K1 in `Package.test.ts`). C2 in `kalfa/codehost/src/DurationText.test.ts`, which imports both, holds the two equal: change both
// together.

// The units Effect reads (its Duration.ts DURATION_REGEXP), but nanos, which take a whole number.
const UNITS = "micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";

// A whole number from 1, at most 15 digits from its first nonzero one. Leading zeros are allowed, as Effect allows them.
const WHOLE = String.raw`0*[1-9]\d{0,14}`;

// A number above zero and below one, with one to three places: 0.5, 0.05, 0.005.
const PART = String.raw`0+\.(?:[1-9]\d{0,2}|0[1-9]\d?|00[1-9])`;

// The `u` flag is what gives the pattern a JSON Schema form.
const PATTERN = new RegExp(
  String.raw`^(?:(?:${WHOLE}(?:\.\d{1,3})?|${PART})\s+(?:${UNITS})|${WHOLE}\s+nanos?)$`,
  "u",
);

const RULE =
  "a number above zero, white space and a unit from nanos to weeks, such as 10 seconds or 1.5 hours. Nanos take a whole number, a fraction has at most three places, and a number has a whole part of at most 15 digits";

const DurationText = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${RULE}.` }),
).annotate({
  title: "a length of time above zero",
  description: `Write it as text: ${RULE}.`,
});

/**
 * Schema for the limits of one repository's calls.
 *
 * **Details**
 *
 * `commits` is the most commits one walk, or one merge-base answer, holds. `refs` is the most refs one `readRefs` answer holds. `bytes` is the most bytes one commit object holds, and the most stderr an error keeps. `files` is the most files one diff names, and a file that changes kind counts once. `diff` is the most bytes of file content one diff compares: each changed file's content before and after. `blob` is the most bytes of one file that `readFile` reads. `time` is the longest one call may take, as duration text above zero such as `"10 seconds"`, except a call that reaches a remote, which `remote` limits. `remote` is the longest one call that reaches a remote may take, as duration text above zero such as `"10 minutes"`: `fetch`, up to its stow, which is never cut. `kill` is how long git has to stop, once a call has run out of time, before it is killed, as duration text above zero such as `"5 seconds"`. `stale` is how old a `kalfa-fetch-*` folder must be, by its mtime, before a layer that opens removes it, as duration text above zero such as `"1 day"`; it must be above `remote` plus two `kill` waits, the longest a fetch holds its folder, so a fetch that another process runs with the same or shorter limits is never removed. A stow that runs past `stale` is the one case no limit covers: it is never cut, so its folder can be removed by another process's open. A call that would pass a limit fails and never answers a cut list.
 *
 * @category models
 */
export const Limits = Schema.Struct({
  commits: Count,
  refs: Count,
  bytes: Count,
  files: Count,
  diff: Count,
  blob: Count,
  time: DurationText,
  remote: DurationText,
  kill: DurationText,
  stale: DurationText,
}).check(
  Schema.makeFilter((limits) => {
    const millis = (text: string): number =>
      Option.match(Option.getSuccess(Schema.decodeUnknownResult(Schema.DurationFromString)(text)), {
        // Text that is no duration is refused by its own field, so only a value that skipped it gets here: it is never above anything.
        onNone: () => Number.NaN,
        onSome: Duration.toMillis,
      });

    return (
      millis(limits.stale) > millis(limits.remote) + 2 * millis(limits.kill) || {
        path: ["stale"],
        issue:
          "Expected stale above remote plus two kill waits, the longest a fetch keeps its folder",
      }
    );
  }),
);

// Who a written commit names as its committer: a name and an email, which take what a signature's take. The time is no
// setting: it comes from the clock, at offset `+0000`.
const Committer = Schema.Struct({ name: Commit.Name, email: Commit.Email });

/**
 * Schema for the settings of the git package.
 *
 * **Details**
 *
 * `committer` is the name and email every commit the package writes names as its committer, with the clock's time.
 *
 * @category models
 */
export const Settings = Schema.Struct({ limits: Limits, committer: Committer });

export type Settings = typeof Settings.Type;

/**
 * The time limit as a length of time, decoded from its text.
 *
 * **Details**
 *
 * It decodes inside a `{ limits: { time } }` shape, so a missing or bad value fails with an error that names `limits.time`. A value that came from `Settings` never fails.
 *
 * @category conversions
 */
export const timeLimit = (settings: {
  readonly limits: Pick<Settings["limits"], "time">;
}): Duration.Duration =>
  Schema.decodeUnknownSync(
    Schema.Struct({ limits: Schema.Struct({ time: Schema.DurationFromString }) }),
  )(settings).limits.time;

/**
 * The remote limit as a length of time, decoded from its text.
 *
 * **Details**
 *
 * It decodes inside a `{ limits: { remote } }` shape, so a missing or bad value fails with an error that names `limits.remote`. A value that came from `Settings` never fails.
 *
 * @category conversions
 */
export const remoteLimit = (settings: Settings): Duration.Duration =>
  Schema.decodeUnknownSync(
    Schema.Struct({ limits: Schema.Struct({ remote: Schema.DurationFromString }) }),
  )(settings).limits.remote;

/**
 * The kill wait as a length of time, decoded from its text.
 *
 * **Details**
 *
 * It decodes inside a `{ limits: { kill } }` shape, so a missing or bad value fails with an error that names `limits.kill`. A value that came from `Settings` never fails.
 *
 * @category conversions
 */
export const killWait = (settings: {
  readonly limits: Pick<Settings["limits"], "kill">;
}): Duration.Duration =>
  Schema.decodeUnknownSync(
    Schema.Struct({ limits: Schema.Struct({ kill: Schema.DurationFromString }) }),
  )(settings).limits.kill;

/**
 * The stale age as a length of time, decoded from its text.
 *
 * **Details**
 *
 * It decodes inside a `{ limits: { stale } }` shape, so a missing or bad value fails with an error that names `limits.stale`. A value that came from `Settings` never fails.
 *
 * @category conversions
 */
export const staleAge = (settings: Settings): Duration.Duration =>
  Schema.decodeUnknownSync(
    Schema.Struct({ limits: Schema.Struct({ stale: Schema.DurationFromString }) }),
  )(settings).limits.stale;
