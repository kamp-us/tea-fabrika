// The classes of duration text C2 draws (ticket 2723): the same classes `@kalfa/config`'s own laws of `Setting.DurationText` name, rebuilt small here,
// since config's test support is no entry point. Each case carries its class's verdict, so a class that drifts shows instead of making the equality empty.
//
// A generator's reach is part of its law: `cases` builds one case for each class from the drawn numbers, never the cross product, and `CLASSES` names the
// classes, so a class dropped from `cases` fails the law that reads it, loudly.
import { Arbitrary, Schema } from "effect";

import { between } from "./CodeHost.test-support.ts";

/**
 * The classes. (u) whole amounts and (d) fractions are taken; (z) zero, (n) a fraction of a nano, (r) a fraction that rounds to zero, (p) more than
 * three places, (o) too many digits and (e) Effect's near misses are refused, and (t) is no text at all.
 */
export type DurationTextClass = "u" | "d" | "z" | "n" | "r" | "p" | "o" | "e" | "t";

export const CLASSES: ReadonlyArray<DurationTextClass> = [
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

/** One case: its class, the value, and whether config's rule takes it. */
interface Case {
  readonly id: DurationTextClass;
  readonly value: unknown;
  readonly taken: boolean;
}

/** The numbers one run draws: a whole amount, a digit count, a nonzero digit, places, and where in each list to pick. */
export interface Draw {
  readonly amount: number;
  readonly length: number;
  readonly digit: number;
  readonly places: number;
  readonly unit: number;
  readonly separator: number;
  readonly plural: boolean;
}

export const Draw: Arbitrary.Arbitrary<Draw> = Arbitrary.all({
  amount: between(1, 999_999),
  length: between(1, 15),
  digit: between(1, 9),
  places: between(1, 999),
  unit: between(0, 63),
  separator: between(0, 2),
  plural: Arbitrary.schema(Schema.Boolean),
});

const UNITS = ["nano", "micro", "milli", "second", "minute", "hour", "day", "week"] as const;

const ABOVE_NANO = UNITS.filter((unit) => unit !== "nano");

const SEPARATORS = [" ", "\t", "   "] as const;

/** A whole number of `length` digits, its first never zero, made from the drawn numbers. */
const digits = (draw: Draw, length: number): string => {
  const pool = `${draw.amount}${draw.places}${draw.digit}`;

  return `${draw.digit}${pool.repeat(Math.ceil(length / pool.length) + 1).slice(0, length - 1)}`;
};

const taken = (id: DurationTextClass, value: string): Case => ({ id, value, taken: true });

const refused = (id: DurationTextClass, value: unknown): Case => ({ id, value, taken: false });

/** Every case of every class, from one draw. */
export const cases = (draw: Draw): ReadonlyArray<Case> => {
  const { amount: n, digit } = draw;
  const s = draw.plural ? "s" : "";
  const unit = UNITS[draw.unit % UNITS.length] ?? "second";
  const bigger = ABOVE_NANO[draw.unit % ABOVE_NANO.length] ?? "second";
  const separator = SEPARATORS[draw.separator] ?? " ";
  const places = `${draw.places}`;

  return [
    // (u) whole amounts: every unit, singular and plural; a drawn length of 1 to 15 digits; 15 nines in weeks; leading
    // zeros; one space, a tab, three spaces.
    ...UNITS.flatMap((each) => [taken("u", `${n} ${each}`), taken("u", `${n} ${each}s`)]),
    taken("u", `${digits(draw, draw.length)} ${unit}${s}`),
    taken("u", `${"9".repeat(15)} weeks`),
    taken("u", `00${n} ${unit}${s}`),
    taken("u", `${n}${separator}${unit}${s}`),
    ...SEPARATORS.map((each) => taken("u", `${n}${each}${unit}${s}`)),

    // (d) fractions: a whole part from 1 with one to three places, and 0.x, 0.0x, 0.00x, in every unit but nanos.
    ...ABOVE_NANO.flatMap((each) => [
      taken("d", `${n}.${places} ${each}s`),
      taken("d", `0.${digit} ${each}`),
      taken("d", `0.0${digit} ${each}s`),
      taken("d", `0.00${digit} ${each}`),
    ]),

    // (z) zero.
    ...["0", "000", "0.0", "0.000", "-0"].map((zero) => refused("z", `${zero} ${unit}${s}`)),

    // (n) a fraction of a nano.
    refused("n", "0.4 nanos"),
    refused("n", "1.5 nano"),
    refused("n", `${n}.${digit} nanos`),

    // (r) small enough that Effect reads it as zero.
    refused("r", "0.0004 micros"),
    refused("r", "0.0000000004 seconds"),

    // (p) more than three places.
    refused("p", "0.0001 seconds"),
    refused("p", `${n}.${digit}${places.padStart(3, "0")} hours`),

    // (o) too many digits: 16 in seconds, 310 in millis (Effect reads Infinity), 310 in nanos.
    refused("o", `${digits(draw, 16)} seconds`),
    refused("o", `${digits(draw, 310)} millis`),
    refused("o", `${digits(draw, 310)} nanos`),

    // (e) Effect's near misses.
    ...[
      "-5 seconds",
      "Infinity",
      "-Infinity",
      `${n}seconds`,
      `${n} Seconds`,
      `${n} fortnights`,
      ` ${n} seconds`,
      `${n} seconds `,
      "1e3 seconds",
      `${n} ${n} seconds`,
      "",
      `${n}`,
      "seconds",
      `+${n} seconds`,
      `.${digit} seconds`,
      `${n}. seconds`,
    ].map((text) => refused("e", text)),

    // (t) not text.
    refused("t", n),
    refused("t", true),
    refused("t", [`${n} ${bigger}s`]),
  ];
};
