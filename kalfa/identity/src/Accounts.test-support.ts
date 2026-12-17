// What the account laws of `@kalfa/identity` share: every way a program shows a thing as text, the text a span holds, the search for a secret in what was
// shown, and the draws of a site's answer. The `/test` suite (`AccountsTest.ts`) and the core laws both read it, so it imports no package of this repository.
//
// A leak law looks for a secret in every form a careless line could write it: as it is, in base64, base64url and hex of its UTF-8 bytes, and any 12
// characters of it in a row, so a token cut short, as a log line that keeps its first characters, still shows.
import { inspect } from "node:util";

import { Arbitrary, Cause, Exit, Predicate, type Tracer } from "effect";
import { Base64, Base64Url } from "effect/encoding";

import { between } from "./Keys.test-support.ts";

const WHOLE = {
  depth: null,
  showHidden: true,
  breakLength: Infinity,
  maxArrayLength: null,
} as const;

/** Every way a program shows a thing as text. */
export const displays = (thing: unknown): ReadonlyArray<string> => [
  String(thing),
  JSON.stringify(thing) ?? "",
  inspect(thing, WHOLE),
  inspect(thing, { ...WHOLE, customInspect: false }),
];

/** How a span ended, as an exporter would say it. */
const ending = (span: Tracer.Span): string => {
  const status = span.status;

  if (!Predicate.hasProperty(status, "exit")) {
    return "started";
  }

  const exit = status.exit;

  return Exit.isFailure(exit)
    ? `${Cause.pretty(exit.cause)}\n${inspect(exit.cause, WHOLE)}`
    : "ended";
};

/** The text a span holds: its name, its attributes, its events and how it ended. */
export const spanText = (span: Tracer.Span): string =>
  [
    span.name,
    ...[...span.attributes].map(
      ([key, value]) => `${key}=${Predicate.isString(value) ? value : inspect(value, WHOLE)}`,
    ),
    inspect(Predicate.hasProperty(span, "events") ? span.events : [], WHOLE),
    ending(span),
  ].join("\n");

/** The forms of some bytes: as JSON writes them, base64, base64url, hex, and their numbers as an array prints them. */
export const byteForms = (found: Uint8Array): ReadonlyArray<string> => [
  JSON.stringify(found),
  Base64.encode(found),
  Base64Url.encode(found),
  Array.from(found, (each) => each.toString(16).padStart(2, "0")).join(""),
  Array.from(found).join(","),
  Array.from(found).join(", "),
];

const encoder = new TextEncoder();

/** How many characters of a secret in a row count as the secret. */
const RUN = 12;

/** The forms of a secret text: as it is, its UTF-8 bytes in base64, base64url and hex, and each run of 12 of its characters. */
export const secretForms = (secret: string): ReadonlyArray<string> => {
  const bytes = encoder.encode(secret);
  const runs = Array.from({ length: Math.max(0, secret.length - RUN + 1) }, (_, at) =>
    secret.slice(at, at + RUN),
  );

  return [
    secret,
    Base64.encode(bytes),
    Base64Url.encode(bytes),
    Array.from(bytes, (each) => each.toString(16).padStart(2, "0")).join(""),
    ...runs,
  ];
};

/** The needles that some text holds, cut short so a report never prints one in full. Spaces are squeezed out of both, so a reflowed print still shows. */
export const showsAny = (
  texts: ReadonlyArray<string>,
  needles: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const squeeze = (text: string): string => text.replaceAll(/\s+/gu, "");
  const all = squeeze(texts.join("\u0000"));

  return needles
    .filter((needle) => squeeze(needle) !== "" && all.includes(squeeze(needle)))
    .map((needle) => needle.slice(0, 6));
};

// ---- the draws of a site's answer

const TOKEN_LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];

/** A token a site hands out: 32 to 64 letters and digits. */
export const tokenText: Arbitrary.Arbitrary<string> = Arbitrary.array(
  between(0, TOKEN_LETTERS.length - 1),
  {
    minLength: 32,
    maxLength: 64,
  },
).pipe(Arbitrary.map((drawn) => drawn.map((index) => TOKEN_LETTERS[index]).join("")));

/** An account id: 1, 2^53 - 1, or one between, by `pick`. */
export const accountNumber: Arbitrary.Arbitrary<number> = Arbitrary.all({
  pick: between(0, 2),
  mid: between(2, Number.MAX_SAFE_INTEGER - 1),
}).pipe(Arbitrary.map(({ pick, mid }) => [1, Number.MAX_SAFE_INTEGER, mid][pick] ?? mid));
