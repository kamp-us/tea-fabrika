// Reference cases for generated checks and seeds.
import type { CheckCase } from "./Check.test-support.ts";

/** The text of a reference. */
export const ref = (type: string, id: string): string => `${type}:${id}`;

/** The type of a reference's text. */
export const typeName = (text: string): string => text.slice(0, text.indexOf(":"));

/** The classes of text that is no reference, in order: the plan's (g) to (k). */
export const REFERENCE_IDS: ReadonlyArray<string> = [
  "g: an empty id",
  "h: an id with whitespace, # or :",
  "i: an undeclared type",
  "j: another declared type than on",
  "k: no colon",
];

/** Every character a regular expression's `\s` matches under the `u` flag, found by asking it of each code unit. An id holds none of them. */
const SPACES: ReadonlyArray<string> = Array.from({ length: 0x10000 }, (_, code) =>
  String.fromCharCode(code),
).filter((character) => /\s/u.test(character));

/** One text that is no reference: its class, the slot it is put in and the text. */
interface BadReference {
  readonly id: string;
  readonly slot: "subject" | "object";
  readonly text: string;
}

/** Every text that is no reference, for the subject (any declared type) and for the object (`on`, the host). Each class is made for both slots but (j), which is a good subject. */
export const badReferences = (made: CheckCase): ReadonlyArray<BadReference> => {
  const { subject, other, host, ghost } = made.names;
  const [g = "", h = "", i = "", j = "", k = ""] = REFERENCE_IDS;

  return (["subject", "object"] as const).flatMap((slot) => {
    const type = slot === "subject" ? subject : host;

    const texts: ReadonlyArray<readonly [string, string]> = [
      [g, `${type}:`],
      [h, `${type}:a#b`],
      [h, `${type}:#`],
      [h, `${type}:a:b`],
      [h, `${type}::`],
      [h, `${type}:a:`],
      ...SPACES.flatMap((space): ReadonlyArray<readonly [string, string]> => [
        [h, `${type}:a${space}b`],
        [h, `${type}:${space}`],
      ]),
      [i, `${ghost}:a`],
      [i, `:a`],
      [i, `${type.toUpperCase()}:a`],
      [k, type],
      [k, `${type} a`],
      [k, ""],
      ...(slot === "object"
        ? ([
            [j, `${subject}:a`],
            [j, `${other}:a`],
          ] as const)
        : []),
    ];

    return texts.map(([id, text]) => ({ id, slot, text }));
  });
};

/** A text that is a reference of the slot's type, for the slot a bad text is not in. */
export const goodReference = (made: CheckCase, slot: "subject" | "object"): string =>
  slot === "subject" ? ref(made.names.subject, "_good") : ref(made.names.host, "_good");
