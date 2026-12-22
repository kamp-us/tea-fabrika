// The laws of the reader of a bundle's header (B1 to B5, B8): what it accepts and answers, that a long line makes no long text, what it refuses and why, that it never reads past what it
// was given, that it never reads a header another way than git does, and what headers git itself wrote. Real git writes and reads the same headers in
// Bundle.integration.test.ts.
import { Buffer } from "node:buffer";

import { expect, it, vi } from "@effect/vitest";
import { Arbitrary, Result, Schema } from "effect";

import {
  bytesOf,
  byteArb,
  commentArb,
  gitReads,
  headerOf,
  idArb,
  int,
  mutated,
  mutationArb,
} from "./Bundle.test-support.ts";
import * as Bundle from "./Bundle.ts";
import { partArb } from "./History.test-support.ts";
import * as Ref from "./Ref.ts";
import { expectFailure } from "./Repository.test-support.ts";

const RUNS = { arbitrary: { runs: 200, seed: 119120 } };

const refName = (text: string): Ref.RefName => Schema.decodeUnknownSync(Ref.RefName)(text);

const refuses = (
  start: Uint8Array,
  ref: Ref.RefName,
  reason: Bundle.BadHeader["reason"],
  label: string,
): void => {
  const read = Bundle.header(start, ref);

  expect(Result.isFailure(read), `${label}: refused`).toBe(true);

  if (Result.isFailure(read)) {
    expectFailure(read.failure, Bundle.BadHeader, { reason }, label);
  }
};

const CASES = {
  part: partArb,
  needs: idArb,
  commit: idArb,
  comment: commentArb,
  pack: Arbitrary.array(byteArb, { maxLength: 40 }),
};

// Plant (B1): refuse a control byte in the comment; answer the two ids the other way round; compare the name as text, not as its bytes.
it.prop(
  "B1 a header git writes is read: each of the three first parts, a prerequisite with any comment a commit subject can be, with an empty one or with none, one ref line and the empty line answer the format, the needed commit and the ref's commit, whatever bytes follow",
  CASES,
  ({ part, needs, commit, comment, pack }) => {
    const ref = refName(`refs/heads/${part}`);

    const firsts = [
      ["sha1", "# v2 git bundle\n"],
      ["sha1", "# v3 git bundle\n@object-format=sha1\n"],
      ["sha256", "# v3 git bundle\n@object-format=sha256\n"],
    ] as const;

    const comments: ReadonlyArray<readonly [string, Uint8Array]> = [
      ["a drawn comment", bytesOf(" ", comment)],
      ["an empty comment", bytesOf(" ")],
      ["no comment", bytesOf()],
      [
        "a tab, an escape, a carriage return and a byte that is not UTF-8",
        bytesOf(" a\tb\x1b\r", [0xff, 0x20]),
      ],
      ["text that reads like a header", bytesOf(` ${commit.sha1} ${ref}`)],
    ];

    for (const [format, first] of firsts) {
      for (const [label, said] of comments) {
        const start = bytesOf(
          `${first}-${needs[format]}`,
          said,
          `\n${commit[format]} ${ref}\n\n`,
          pack,
        );

        expect(Bundle.header(start, ref), `${first}, ${label}`).toEqual(
          Result.succeed({ format, needs: needs[format], commit: commit[format] }),
        );
      }
    }
  },
  RUNS,
);

// Plant (B2): drop the NUL check; take a second capability, needed commit or ref; trim the ref line as git does; take an id of any length or with a capital letter; take a v3 header with no object format.
it.prop(
  "B2 everything else is refused with why: another first line or capability, no, two or a malformed prerequisite, no, two or another ref line, a control byte or a space where git writes none, and an id of the other format's length",
  CASES,
  ({ part, needs, commit, comment }) => {
    const name = `refs/heads/${part}`;
    const ref = refName(name);
    const need = `-${needs.sha1} s\n`;
    const line = `${commit.sha1} ${name}\n`;
    const v2 = "# v2 git bundle\n";
    const v3 = "# v3 git bundle\n";
    const good = `${v2}${need}${line}\n`;
    expect(Result.isSuccess(Bundle.header(bytesOf(good), ref)), "the plain header is good").toBe(
      true,
    );

    const rows: ReadonlyArray<readonly [Bundle.BadHeader["reason"], string, string | Uint8Array]> =
      [
        ["format", "a v1 line", `# v1 git bundle\n${need}${line}\n`],
        ["format", "a v4 line", `# v4 git bundle\n${need}${line}\n`],
        ["format", "an empty first line", `\n${good}`],
        ["format", "a space before the first line", ` ${good}`],
        ["format", "a space after the first line", good.replace("bundle\n", "bundle \n")],
        [
          "format",
          "a carriage return after the first line",
          good.replace("bundle\n", "bundle\r\n"),
        ],
        ["format", "a NUL after the first line", good.replace("bundle\n", "bundle\0\n")],
        ["format", "a byte order mark", bytesOf([0xef, 0xbb, 0xbf], good)],
        ["format", "v3 with no object format", `${v3}${need}${line}\n`],
        ["format", "v3 with an unknown object format", `${v3}@object-format=md5\n${need}${line}\n`],
        ["format", "v3 with an empty object format", `${v3}@object-format=\n${need}${line}\n`],
        [
          "format",
          "v3 with a space after the object format",
          `${v3}@object-format=sha1 \n${need}${line}\n`,
        ],
        ["format", "v3 with a filter alone", `${v3}@filter=blob:none\n${need}${line}\n`],
        [
          "needs",
          "v3 with a filter too",
          `${v3}@object-format=sha1\n@filter=blob:none\n${need}${line}\n`,
        ],
        [
          "needs",
          "v3 with the object format twice",
          `${v3}@object-format=sha1\n@object-format=sha1\n${need}${line}\n`,
        ],
        ["needs", "v2 with an object format", `${v2}@object-format=sha1\n${need}${line}\n`],
        ["needs", "no prerequisite", `${v2}${line}\n`],
        ["needs", "nothing but the first line", `${v2}\n`],
        ["needs", "the ref line first", `${v2}${line}${need}\n`],
        ["needs", "two prerequisites", `${v2}${need}-${commit.sha1} t\n${line}\n`],
        ["needs", "the same prerequisite twice", `${v2}${need}${need}${line}\n`],
        ["needs", "a short id", `${v2}-${needs.sha1.slice(1)} s\n${line}\n`],
        ["needs", "a long id", `${v2}-${needs.sha1}0 s\n${line}\n`],
        ["needs", "a capital letter", `${v2}-${`A${needs.sha1.slice(1)}`} s\n${line}\n`],
        ["needs", "a sha256 id in v2", `${v2}-${needs.sha256} s\n${line}\n`],
        [
          "needs",
          "a sha1 id in sha256",
          `${v3}@object-format=sha256\n${need}${commit.sha256} ${name}\n\n`,
        ],
        ["needs", "a sha256 id in sha1", `${v3}@object-format=sha1\n-${needs.sha256} s\n${line}\n`],
        ["needs", "a space after the minus", `${v2}- ${needs.sha1} s\n${line}\n`],
        ["needs", "a tab after the id", `${v2}-${needs.sha1}\ts\n${line}\n`],
        ["needs", "a carriage return after the id", `${v2}-${needs.sha1}\r\n${line}\n`],
        ["needs", "a NUL after the id", `${v2}-${needs.sha1}\0\n${line}\n`],
        [
          "needs",
          "a NUL in the comment",
          bytesOf(`${v2}-${needs.sha1} `, comment, "\0", comment, `\n${line}\n`),
        ],
        ["ref", "no ref", `${v2}${need}\n`],
        ["ref", "two refs", `${v2}${need}${line}${commit.sha1} refs/heads/other\n\n`],
        ["ref", "the same ref twice", `${v2}${need}${line}${line}\n`],
        ["ref", "a prerequisite after the ref", `${v2}${need}${line}${need}\n`],
        [
          "ref",
          "a capability after the ref",
          `${v3}@object-format=sha1\n${need}${line}@object-format=sha1\n\n`,
        ],
        ["ref", "another name", `${v2}${need}${commit.sha1} refs/tags/${part}\n\n`],
        ["ref", "a name that goes on", `${v2}${need}${commit.sha1} ${name}x\n\n`],
        ["ref", "a name cut short", `${v2}${need}${commit.sha1} refs/heads/\n\n`],
        ["ref", "no name", `${v2}${need}${commit.sha1}\n\n`],
        ["ref", "HEAD", `${v2}${need}${commit.sha1} HEAD\n\n`],
        ["ref", "a space after the name", `${v2}${need}${commit.sha1} ${name} \n\n`],
        ["ref", "a tab after the name", `${v2}${need}${commit.sha1} ${name}\t\n\n`],
        ["ref", "a carriage return after the name", `${v2}${need}${commit.sha1} ${name}\r\n\n`],
        ["ref", "a NUL after the name", `${v2}${need}${commit.sha1} ${name}\0\n\n`],
        ["ref", "a NUL and more after the name", `${v2}${need}${commit.sha1} ${name}\0x\n\n`],
        ["ref", "two spaces before the name", `${v2}${need}${commit.sha1}  ${name}\n\n`],
        ["ref", "a tab before the name", `${v2}${need}${commit.sha1}\t${name}\n\n`],
        ["ref", "a sha256 id in v2", `${v2}${need}${commit.sha256} ${name}\n\n`],
        ["ref", "a sha1 id in sha256", `${v3}@object-format=sha256\n-${needs.sha256} s\n${line}\n`],
        ["ref", "a short id", `${v2}${need}${commit.sha1.slice(1)} ${name}\n\n`],
        ["ref", "a capital letter", `${v2}${need}${`A${commit.sha1.slice(1)}`} ${name}\n\n`],
        ["ref", "a space in the empty line", `${v2}${need}${line} \n`],
        ["ref", "a carriage return in the empty line", `${v2}${need}${line}\r\n`],
      ];

    for (const [reason, label, start] of rows) {
      refuses(typeof start === "string" ? bytesOf(start) : start, ref, reason, label);
    }
  },
  RUNS,
);

// Plant (B3): treat the end of the bytes as the end of a line.
it.prop(
  "B3 a header that does not end within the bytes given is refused as unended, wherever it is cut, and is good from the empty line on",
  CASES,
  ({ part, needs, commit, comment, pack }) => {
    const ref = refName(`refs/heads/${part}`);
    const whole = headerOf("sha256", needs, bytesOf(" ", comment), commit, ref);

    for (let end = 0; end < whole.length; end++) {
      refuses(whole.subarray(0, end), ref, "unended", `cut at ${end} of ${whole.length}`);
    }

    expect(Result.isSuccess(Bundle.header(whole, ref)), "whole").toBe(true);
    expect(Result.isSuccess(Bundle.header(bytesOf(whole, pack), ref)), "and more").toBe(true);
  },
  RUNS,
);

// Plant (B4): accept a second needed commit or a second ref; accept a capital letter in an id, or an id of any length; accept a name that only starts with the asked one.
it.prop(
  "B4 a header with bytes changed, put in or taken out is refused, or git's own rules read the same one needed commit, the same one ref and the same format from it",
  { part: partArb, needs: idArb, commit: idArb, comment: commentArb, change: mutationArb },
  ({ part, needs, commit, comment, change }) => {
    const ref = refName(`refs/heads/${part}`);

    for (const format of ["sha1", "sha256"] as const) {
      const whole = headerOf(format, needs, bytesOf(" ", comment), commit, ref);
      const start = mutated(whole, change);
      const read = Bundle.header(start, ref);

      if (Result.isSuccess(read)) {
        expect(gitReads(start), "git reads the same header").toEqual({
          format: read.success.format,
          needs: [read.success.needs],
          refs: [[read.success.commit, Buffer.from(ref, "utf8").toString("latin1")]],
        });
      }
    }
  },
  { arbitrary: { runs: 2000, seed: 119120 } },
);

// What `git bundle create - <base>..refs/heads/<name>` of git 2.43.0 wrote before the pack, each byte past ASCII and each control byte written out.
const WRITTEN = [
  [
    "a sha1 repository, and a subject with a tab, an escape, a carriage return and a byte that is not UTF-8",
    "# v2 git bundle\n-80e2c59f1eb4eba9d23d4ecc2f41103a3438506f su\tb\x1bj\r\xff end second\n77ab486b680d8eafb2c00f2aa45956d69f5719fd refs/heads/work\n\n",
    "refs/heads/work",
    {
      format: "sha1",
      needs: "80e2c59f1eb4eba9d23d4ecc2f41103a3438506f",
      commit: "77ab486b680d8eafb2c00f2aa45956d69f5719fd",
    },
  ],
  [
    "a sha256 repository, and the same subject",
    "# v3 git bundle\n@object-format=sha256\n-0c9c78961f83ddc80fdb72ef506b69bfee0de99dffa6d451bea4fd641939c2fc su\tb\x1bj\r\xff end second\n8933c32d4597e4177bc60db21d03208de02641eb73166d2ae925f7642ca3b021 refs/heads/work\n\n",
    "refs/heads/work",
    {
      format: "sha256",
      needs: "0c9c78961f83ddc80fdb72ef506b69bfee0de99dffa6d451bea4fd641939c2fc",
      commit: "8933c32d4597e4177bc60db21d03208de02641eb73166d2ae925f7642ca3b021",
    },
  ],
  [
    "a commit with no message",
    "# v2 git bundle\n-e4977679200dcd3db5172b8d90dcf526bbbbbd54 \n2175af744acb92c1ac358d89c131fcec8882b540 refs/heads/e\n\n",
    "refs/heads/e",
    {
      format: "sha1",
      needs: "e4977679200dcd3db5172b8d90dcf526bbbbbd54",
      commit: "2175af744acb92c1ac358d89c131fcec8882b540",
    },
  ],
] as const;

// Plant (B5): refuse a control byte in the comment; answer the two ids the other way round.
it("B5 vector: the headers git 2.43.0 wrote are read", () => {
  for (const [label, text, ref, expected] of WRITTEN) {
    const start = new Uint8Array(Buffer.from(text, "latin1"));

    expect(Bundle.header(start, refName(ref)), label).toEqual(Result.succeed(expected));
  }
});

/** Runs `read` and counts the characters it turned bytes into, by either way JavaScript has. */
const converted = <A>(read: () => A): { readonly answer: A; readonly characters: number } => {
  const { decode } = TextDecoder.prototype;
  const { fromCharCode } = String;
  let characters = 0;

  const codes = vi.spyOn(String, "fromCharCode").mockImplementation((...units) => {
    characters += units.length;

    return fromCharCode(...units);
  });
  const decoded = vi.spyOn(TextDecoder.prototype, "decode").mockImplementation(function (
    this: TextDecoder,
    ...given
  ) {
    characters += given[0]?.byteLength ?? 0;

    return decode.apply(this, given);
  });

  try {
    return { answer: read(), characters };
  } finally {
    codes.mockRestore();
    decoded.mockRestore();
  }
};

// Plant (B8): turn a whole line into text before its length is checked: the comment's, the first, the object format's or the ref's.
it.prop(
  "B8 a line of any length is read or refused with no more text made than an ordinary header holds",
  { part: partArb, needs: idArb, commit: idArb, extra: int(100_000, 110_000) },
  ({ part, needs, commit, extra }) => {
    const ref = refName(`refs/heads/${part}`);
    const long = "x".repeat(extra);
    const v3 = "# v3 git bundle\n@object-format=sha256";
    const need = `-${needs.sha256} s`;
    const tip = `${commit.sha256} ${ref}`;
    const good = Result.succeed({ format: "sha256", needs: needs.sha256, commit: commit.sha256 });
    const refused = (reason: Bundle.BadHeader["reason"]) =>
      Result.fail(new Bundle.BadHeader({ reason }));

    const rows = [
      ["a comment", `${v3}\n${need}${long}\n${tip}\n\n`, good],
      ["a comment with a NUL at its end", `${v3}\n${need}${long}\0\n${tip}\n\n`, refused("needs")],
      ["a needed commit", `${v3}\n-${long}\n${tip}\n\n`, refused("needs")],
      ["a first line", `# v3 git bundle${long}\n${need}\n${tip}\n\n`, refused("format")],
      ["an object format", `${v3}${long}\n${need}\n${tip}\n\n`, refused("format")],
      ["a ref", `${v3}\n${need}\n${tip}${long}\n\n`, refused("ref")],
      ["a second needed commit", `${v3}\n${need}\n${need}${long}\n${tip}\n\n`, refused("needs")],
      ["a line after the ref", `${v3}\n${need}\n${tip}\n${long}\n\n`, refused("ref")],
      ["a line that does not end", `${v3}\n${need}${long}`, refused("unended")],
    ] as const;

    const most = bytesOf(`${v3}\n${need}\n${tip}\n\n`).length * 2;

    for (const [label, text, expected] of rows) {
      const start = bytesOf(text);
      const { answer, characters } = converted(() => Bundle.header(start, ref));

      expect(answer, `${label}: the answer`).toEqual(expected);
      expect(characters, `${label}: the text made`).toBeLessThan(most);
    }
  },
  { arbitrary: { runs: 5, seed: 119120 } },
);
