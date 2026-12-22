// What the laws of a bundle's header share: drawn ids and comments, a header built from them, a change of its bytes, and git's own reading of one.
import { Buffer } from "node:buffer";

import { Arbitrary, Predicate, Schema } from "effect";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const hexArb = (length: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(int(0, 15), { minLength: length, maxLength: length }).pipe(
    Arbitrary.map((digits) => digits.map((digit) => digit.toString(16)).join("")),
  );

/** One id in each format. */
export interface Ids {
  readonly sha1: string;
  readonly sha256: string;
}

export const idArb: Arbitrary.Arbitrary<Ids> = Arbitrary.all({
  sha1: hexArb(40),
  sha256: hexArb(64),
});

export const byteArb = int(0, 255);

/** A comment as git writes one from a commit's subject: any byte but NUL, which no message holds, and the line feed, which ends the line. */
export const commentArb: Arbitrary.Arbitrary<ReadonlyArray<number>> = Arbitrary.array(int(1, 255), {
  maxLength: 60,
}).pipe(Arbitrary.map((bytes) => bytes.map((byte) => (byte === 10 ? 32 : byte))));

/** Text as UTF-8 and bytes as they are, one after the other. */
export const bytesOf = (
  ...parts: ReadonlyArray<string | Uint8Array | ReadonlyArray<number>>
): Uint8Array =>
  new Uint8Array(
    Buffer.concat(
      parts.map((part) =>
        Predicate.isString(part) ? Buffer.from(part, "utf8") : Buffer.from(part),
      ),
    ),
  );

/** The header git writes in a repository of that format. */
export const headerOf = (
  format: "sha1" | "sha256",
  needs: Ids,
  comment: Uint8Array,
  commit: Ids,
  ref: string,
): Uint8Array =>
  bytesOf(
    format === "sha1" ? "# v2 git bundle\n" : "# v3 git bundle\n@object-format=sha256\n",
    `-${needs[format]}`,
    comment,
    `\n${commit[format]} ${ref}\n\n`,
  );

interface Mutation {
  readonly kind: number;
  readonly at: number;
  readonly byte: number;
}

/** The bytes that mean something in a header, so a change often makes one git still reads. */
const TELLING = [0, 9, 10, 11, 12, 13, 32, 45, 64, 48, 65, 97, 127, 255];

export const mutationArb: Arbitrary.Arbitrary<Mutation> = Arbitrary.all({
  kind: int(0, 3),
  at: int(0, 100_000),
  byte: int(0, TELLING.length - 1).pipe(Arbitrary.map((index) => TELLING[index] ?? 0)),
});

/** The header with one byte changed, one put in or one taken out, or one of its lines written twice. */
export const mutated = (whole: Uint8Array, { kind, at, byte }: Mutation): Uint8Array => {
  const where = at % whole.length;

  switch (kind) {
    case 0:
      return bytesOf(whole.subarray(0, where), [byte], whole.subarray(where + 1));
    case 1:
      return bytesOf(whole.subarray(0, where), [byte], whole.subarray(where));
    case 2:
      return bytesOf(whole.subarray(0, where), whole.subarray(where + 1));
    default: {
      const start = whole.lastIndexOf(10, where - 1) + 1;
      const end = whole.indexOf(10, where) + 1;

      return bytesOf(whole.subarray(0, end), whole.subarray(start));
    }
  }
};

/** What git's `read_bundle_header_fd` takes from a header: every needed commit and every ref, each name as Latin-1. */
interface GitRead {
  readonly format: "sha1" | "sha256";
  readonly needs: ReadonlyArray<string>;
  readonly refs: ReadonlyArray<readonly [commit: string, name: string]>;
}

const SPACE = /[ \t\n\r]/;

/**
 * git's own rules (bundle.c), written again as the loop they are and never from this package's reader: a line's end is trimmed, a capability may come
 * anywhere in v3, an id may hold capital letters, any space may follow an id, and text ends at a NUL. Undefined is a header git refuses.
 */
export const gitReads = (start: Uint8Array): GitRead | undefined => {
  const text = Buffer.from(start).toString("latin1");
  const [first, ...rest] = text.split(/(?<=\n)/);
  const version = first === "# v2 git bundle\n" ? 2 : first === "# v3 git bundle\n" ? 3 : undefined;

  if (version === undefined) {
    return undefined;
  }

  let format: "sha1" | "sha256" = "sha1";
  const needs: Array<string> = [];
  const refs: Array<readonly [string, string]> = [];

  for (const each of rest) {
    if (each.startsWith("\n")) {
      break;
    }

    let line = each;

    while (line !== "" && SPACE.test(line.at(-1) ?? "")) {
      line = line.slice(0, -1);
    }

    line = line.split("\0")[0] ?? "";

    if (version === 3 && line.startsWith("@")) {
      if (line !== "@object-format=sha1" && line !== "@object-format=sha256") {
        return undefined;
      }

      format = line === "@object-format=sha1" ? "sha1" : "sha256";
      continue;
    }

    const isNeed = line.startsWith("-");
    const body = isNeed ? line.slice(1) : line;
    const length = format === "sha1" ? 40 : 64;
    const id = body.slice(0, length);
    const after = body.slice(length);

    if (
      id.length !== length ||
      !/^[0-9a-fA-F]+$/.test(id) ||
      (after === "" ? !isNeed : !SPACE.test(after[0] ?? ""))
    ) {
      return undefined;
    }

    if (isNeed) {
      needs.push(id.toLowerCase());
    } else {
      refs.push([id.toLowerCase(), after.slice(1)]);
    }
  }

  return { format, needs, refs };
};
