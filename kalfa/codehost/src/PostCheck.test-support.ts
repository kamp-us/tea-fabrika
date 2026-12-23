import { CommitId } from "@kalfa/git/CommitId";
import { Arbitrary, Schema } from "effect";

import * as Check from "./Check.ts";
import { between, scene, worldFrom } from "./CodeHost.test-support.ts";

export const states = [
  "Pending",
  "Passed",
  "Failed",
  "None",
] as const satisfies ReadonlyArray<Check.CheckState>;

export const postCheckScene = scene.pipe(
  Arbitrary.map((drawn) => {
    const { repository, other } = worldFrom(drawn);
    const head = CommitId.make(`a${drawn.hexes[0]}`);
    const earlier = CommitId.make(`b${drawn.hexes[1]}`);
    const elsewhere = CommitId.make(`c${drawn.hexes[2]}`);
    const absent = CommitId.make(`d${drawn.hexes[2]}`);
    const name = Check.CheckName.make(`ci/${drawn.marker}`);
    return {
      repository,
      other,
      head,
      earlier,
      elsewhere,
      absent,
      name,
      marker: drawn.marker,
      seed: [
        { repository, commit: head },
        { repository, commit: earlier },
        { repository: other, commit: head },
        { repository: other, commit: elsewhere },
      ],
    };
  }),
);

export const row = (name: Check.CheckName, state: Check.CheckState): Check.CheckPost => ({
  name,
  state,
});

/** A post with a summary, or none, read from plain text as a caller's own words are. */
export const noted = (
  name: Check.CheckName,
  state: Check.CheckState,
  summary?: string,
): Check.CheckPost =>
  Schema.decodeUnknownSync(Check.CheckPost)({
    name,
    state,
    ...(summary === undefined ? {} : { summary }),
  });

/** What a read must give for a check, written out by hand: no key when there is no summary. */
export const plainNoted = (name: string, state: Check.CheckState, summary?: string) => ({
  name,
  state,
  ...(summary === undefined ? {} : { summary }),
});

/** One character of each UTF-8 length, by that length. */
export const WIDE = { 1: "a", 2: "\u00e9", 3: "\u8a9e", 4: "\u{1f600}" } as const;
export type Width = keyof typeof WIDE;
export const WIDTHS = [1, 2, 3, 4] as const satisfies ReadonlyArray<Width>;

/** The invisible character that GitHub's side of the package writes, and that a text may hold already. */
export const BREAK = "\u200b";

const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => choices[index]!));

/** The ways to write an `@` in Markdown or HTML, with the zeros, the letter case and the invisible characters that may be in them. */
export const AT_FORMS = ["typed", "decimal", "hex", "HEX", "named"] as const;
export type AtForm = (typeof AT_FORMS)[number];
export interface AtParts {
  readonly zeros: number;
  readonly breaks: number;
  /** HTML also takes a number that no semicolon ends. */
  readonly ended: boolean;
}
export const atParts: Arbitrary.Arbitrary<AtParts> = Arbitrary.all({
  zeros: between(0, 7),
  breaks: between(0, 2),
  ended: Arbitrary.schema(Schema.Boolean),
});
export const atSign = (form: AtForm, { zeros, breaks, ended }: AtParts): string => {
  const broken = BREAK.repeat(breaks);
  const number = (digits: string) => "0".repeat(zeros) + digits + (ended ? ";" : "");
  return {
    typed: `@${broken}`,
    decimal: `&${broken}#${number("64")}`,
    hex: `&${broken}#x${number("40")}`,
    HEX: `&${broken}#X${number("40")}`,
    named: `&${broken}commat;`,
  }[form];
};

/** Where an `@` with a name after it can stand in a text. */
export const PLACES: Readonly<Record<string, (mention: string) => string>> = {
  alone: (mention) => mention,
  "in a sentence": (mention) => `thanks ${mention}, done`,
  "in code": (mention) => `\`npm i ${mention}\` and\n\n\`\`\`\n${mention}\n\`\`\``,
  "in a link": (mention) => `[${mention}](https://x.test/${mention}?a=1&b=2)`,
  "in HTML": (mention) => `<div title="${mention}">${mention}</div>`,
  "after a backslash": (mention) => `\\${mention}`,
  "after an invisible character": (mention) => BREAK + mention,
  "after another": (mention) => mention + mention,
};
export const NAMES = ["octocat", "Kamp-us/reviewers", "7up", "z"] as const;

/** Pieces that make a mention, or nearly one, when they fall beside each other. */
const loose = pick([
  ...["@", "&", "#", "x", "X", "0", "64", "40", ";", "commat", "commat;", BREAK],
  ...["&#640;", "&#x40a;", "&#39;", "&amp;", "&amp;#64;", "&COMMAT;", "?a=1&b=2", "&#", "&#x"],
  ...["octocat", "kamp-us/team", " ", "\n", "\\", "`", "<b>", "</b>", ...Object.values(WIDE)],
]);
const mention = Arbitrary.all({ form: pick(AT_FORMS), parts: atParts, name: pick(NAMES) }).pipe(
  Arbitrary.map(({ form, parts, name }) => atSign(form, parts) + name),
);

/** A short text that may hold mentions, whole or in loose pieces, and invisible characters of its own. Never empty. */
export const summaryText: Arbitrary.Arbitrary<string> = Arbitrary.all({
  first: loose,
  rest: Arbitrary.array(
    Arbitrary.all({ whole: between(0, 3), mention, loose }).pipe(
      Arbitrary.map((drawn) => (drawn.whole === 0 ? drawn.mention : drawn.loose)),
    ),
    { minLength: 0, maxLength: 9 },
  ),
}).pipe(Arbitrary.map(({ first, rest }) => first + rest.join("")));

/** The UTF-8 bytes of a text, counted from its code points. */
export const bytesOf = (text: string): number =>
  [...text].reduce((sum, each) => {
    const point = each.codePointAt(0) ?? 0;
    return sum + (point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4);
  }, 0);

/** The text made exactly this many bytes long with characters of one width, and single bytes for what is left. */
export const filled = (text: string, bytes: number, width: Width): string => {
  const left = bytes - bytesOf(text);
  return text + WIDE[width].repeat(Math.floor(left / width)) + "a".repeat(left % width);
};
