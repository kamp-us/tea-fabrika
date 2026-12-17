// B1: `latin1` reads each byte as the character of the same number (ticket 2856). The parser reads the ASCII heads of git's
// output this way, so a byte past 0x7F stays a character of its own and the pattern after it fails.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";

import { latin1 } from "./bytes.ts";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const HEX = "0123456789abcdef";

// Each class takes the run's drawn bytes into its own range of values, so every run holds every class.
const classes = (drawn: ReadonlyArray<number>): ReadonlyArray<readonly [string, Uint8Array]> => {
  const id = Array.from(
    { length: 40 },
    (_, i) => HEX[(drawn[i % Math.max(1, drawn.length)] ?? i) % 16] ?? "0",
  ).join("");

  return [
    ["(a) ASCII, below 0x80", Uint8Array.from(drawn, (byte) => byte % 0x80)],
    ["(b) 0x80 to 0x9F", Uint8Array.from(drawn, (byte) => 0x80 + (byte % 0x20))],
    ["(c) 0xA0 to 0xFF", Uint8Array.from(drawn, (byte) => 0xa0 + (byte % 0x60))],
    [
      "(d) an ls-tree head and a name",
      Uint8Array.from([...Array.from(`100644 blob ${id}\t`, (c) => c.charCodeAt(0)), ...drawn]),
    ],
    [
      "(e) a NUL at the start, the middle and the end",
      Uint8Array.from([
        0,
        ...drawn.slice(0, drawn.length >> 1),
        0,
        ...drawn.slice(drawn.length >> 1),
        0,
      ]),
    ],
  ];
};

// Plant: decode with `new TextDecoder("latin1")`, which is windows-1252; decode as UTF-8; start the loop at index 1; stop at the first 0x00.
it.prop(
  "B1 latin1: each byte is the character of the same number, for any bytes, as `String.fromCharCode` spreads them",
  { drawn: Arbitrary.array(int(0, 255), { minLength: 0, maxLength: 200 }) },
  ({ drawn }) => {
    for (const [name, bytes] of classes(drawn)) {
      const text = latin1(bytes);

      expect(
        Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)),
        `${name}: one character a byte, of the byte's number`,
      ).toEqual(Array.from(bytes));
      expect(text, `${name}: what the spread gives`).toBe(String.fromCharCode(...bytes));
    }
  },
  { arbitrary: { runs: 100, seed: 119120 } },
);
