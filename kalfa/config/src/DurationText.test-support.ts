/**
 * What the laws of `Setting.DurationText` (ticket 2712, slice 1) share: the classes of text a person could write as a length of time, built from the config tests' `TextDraw`, and Effect's own reading of each.
 *
 * A law builds one case for each class from the drawn seeds, never the cross product, and `Reach.done` fails when a class was not reached.
 */
import { Duration, Option, Schema } from "effect";

import {
  type DurationClass,
  durations,
  number,
  pick,
  type TextDraw,
} from "./SettingGroup.text.test-support.ts";

/**
 * The classes, as the plan names them. (u) whole amounts and (d) fractions are taken; (z) zero, (n) a fraction of a nano, (r) a fraction that rounds to zero, (p) more than three places, (o) too many digits and (e) Effect's own near misses are refused, and (t) is no text at all.
 */
export type DurationTextClass = "u" | "d" | "z" | "n" | "r" | "p" | "o" | "e" | "t";

export const DURATION_TEXT_CLASSES: ReadonlyArray<DurationTextClass> = [
  "u",
  "d",
  "z",
  "n",
  "r",
  "p",
  "o",
  "e",
  "t",
];

/** One case: its class, the value, whether the schema takes it, and whether it is a narrowing, a text Effect reads above zero that the schema still refuses. */
export interface Case {
  readonly id: DurationTextClass;
  readonly value: unknown;
  readonly taken: boolean;
  readonly narrowing: boolean;
}

const UNITS = ["nano", "micro", "milli", "second", "minute", "hour", "day", "week"] as const;

const ABOVE_NANO = UNITS.filter((unit) => unit !== "nano");

const SEPARATORS = [" ", "\t", "   "] as const;

/** A whole number of `length` digits, its first never zero, made from the drawn numbers. */
const digits = (draw: TextDraw, length: number): string => {
  const pool = Array.from({ length: 8 }, (_, n) => `${number(draw, n)}`).join("");
  const body = pool.repeat(Math.ceil(length / pool.length) + 1).slice(0, length - 1);

  return `${(pick(draw, 5) % 9) + 1}${body}`;
};

const unitAt = (units: ReadonlyArray<string>, draw: TextDraw, n: number): string =>
  units[pick(draw, n) % units.length] ?? "second";

const plural = (draw: TextDraw, n: number): string => (pick(draw, n) % 2 === 0 ? "s" : "");

/** W1's classes whose texts Effect reads but the schema refuses: more places or more digits than it takes. */
const NARROWED: ReadonlySet<DurationClass> = new Set(["decimal", "huge"]);

const taken = (id: DurationTextClass, value: string): Case => ({
  id,
  value,
  taken: true,
  narrowing: false,
});

const refused = (id: DurationTextClass, value: unknown, narrowing = false): Case => ({
  id,
  value,
  taken: false,
  narrowing,
});

/** Every case of every class, from one draw. */
export const cases = (draw: TextDraw): ReadonlyArray<Case> => {
  const n = number(draw, 0);
  const length = (pick(draw, 6) % 15) + 1;
  const unit = unitAt(UNITS, draw, 1);
  const bigger = unitAt(ABOVE_NANO, draw, 2);
  const s = plural(draw, 3);
  const nonzero = (pick(draw, 4) % 9) + 1;
  const places = `${pick(draw, 7)}`.slice(0, (pick(draw, 8) % 3) + 1);

  return [
    // (u) whole amounts: every unit, singular and plural; a drawn length of 1 to 15 digits; 15 digits; one; leading
    // zeros; a tab and three spaces.
    ...UNITS.flatMap((each) => [taken("u", `${n} ${each}`), taken("u", `${n} ${each}s`)]),
    taken("u", `${digits(draw, length)} ${unit}${s}`),
    taken("u", `${digits(draw, 15)} ${unit}${s}`),
    taken("u", `${"9".repeat(15)} weeks`),
    taken("u", `1 ${unit}`),
    taken("u", `00${n} ${unit}${s}`),
    ...SEPARATORS.map((separator) => taken("u", `${n}${separator}${unit}${s}`)),

    // (d) fractions: a whole part from 1 with one to three places, and a zero whole part with a nonzero digit in its
    // first three places, in every unit but nanos.
    ...ABOVE_NANO.flatMap((each) => [
      taken("d", `${n}.${places} ${each}s`),
      taken("d", `0.${nonzero} ${each}`),
      taken("d", `0.0${nonzero} ${each}s`),
      taken("d", `0.00${nonzero} ${each}`),
    ]),
    taken("d", `${digits(draw, 15)}.999 ${bigger}${s}`),
    taken("d", `00.${nonzero}${nonzero} ${bigger}${s}`),

    // (z) zero, in each unit.
    ...UNITS.map((each) => refused("z", `0 ${each}${s}`)),
    ...["000", "0.0", "0.000", "-0", "-0.0"].map((zero) => refused("z", `${zero} ${unit}${s}`)),

    // (n) a fraction of a nano: Effect reads 0.4 as zero, and 0.5 and 1.5 as above zero.
    refused("n", "0.4 nanos"),
    refused("n", "0.5 nanos", true),
    refused("n", "1.5 nano", true),
    refused("n", `${n}.${places} nanos`, true),

    // (r) past three places, small enough that Effect reads it as zero.
    refused("r", "0.0004 micros"),
    refused("r", "0.0000000004 seconds"),

    // (p) more than three places, still above zero.
    refused("p", "0.0001 seconds", true),
    refused("p", "1.2345 hours", true),
    refused("p", `${n}.${n} ${bigger}${s}`, true),

    // (o) too many digits: 16 from the first nonzero one (Effect: finite), 310 in millis (Effect: Infinity), 310 in
    // nanos (Effect: finite).
    refused("o", `${digits(draw, 16)} seconds`, true),
    refused("o", `0${digits(draw, 16)} ${bigger}${s}`, true),
    refused("o", `${digits(draw, 310)} millis`),
    refused("o", `${digits(draw, 310)} nanos`, true),

    // (e) Effect's own near misses, W1's classes. A text Effect reads above zero is taken, as a whole amount with any
    // white space between (a tab, three spaces, a line break), but W1's decimal has four or five places and its huge
    // amount 25 digits, so both are narrowings.
    ...durations(draw).map((one) =>
      NARROWED.has(one.id)
        ? refused("e", one.text, readsAboveZero(one.text))
        : readsAboveZero(one.text)
          ? taken("e", one.text)
          : refused("e", one.text),
    ),

    // (t) not text.
    refused("t", n),
    refused("t", true),
    refused("t", [`${n} seconds`]),
  ];
};

/** Effect's own reading of a value as a length of time, when it reads one. */
const effectReads = (value: unknown): Option.Option<Duration.Duration> =>
  Option.getSuccess(Schema.decodeUnknownResult(Schema.DurationFromString)(value));

/** Whether Effect reads the value as a length of time that is finite and above zero. */
export const readsAboveZero = (value: unknown): boolean =>
  Option.match(effectReads(value), {
    onNone: () => false,
    onSome: (duration) => Duration.isFinite(duration) && Duration.isPositive(duration),
  });
