// The laws of the remote values and the credential (F15 and F16): the URL a fetch takes, the name of a remote, and the login the slot
// gives. Every class a generator must reach is applied to each run's drawn value, and the law names the classes it needs, so a class
// dropped from a generator fails here loudly.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Redacted, Result, Schema } from "effect";

import { ANY_CREDENTIAL_CLASSES, anyCredentialArb } from "./Credential.test-support.ts";
import * as Credentials from "./Credentials.ts";
import { branchAccepted, branchRefused, partArb } from "./History.test-support.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";

const RUNS = { arbitrary: { runs: 200, seed: 119120 } };

const label = (alphabet: string, most: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(Arbitrary.schema(Schema.Literals([...alphabet])), {
    minLength: 2,
    maxLength: most,
  }).pipe(Arbitrary.map((characters) => characters.join("")));

/** What one run draws to make URLs: a host, a port, and two names of a path, all plain letters and digits. */
const urlArb = Arbitrary.all({
  host: label("abcdefghijklmnopqrstuvwxyz0123456789", 10),
  domain: label("abcdefghijklmnopqrstuvwxyz", 6),
  first: label("abcdefghijklmnopqrstuvwxyz0123456789", 8),
  second: label("abcdefghijklmnopqrstuvwxyz0123456789", 8),
  port: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
});

/** What the URL parser drops, maps or decodes, so a host reads as another host than the text says. */
const HIDING: ReadonlyArray<readonly [label: string, character: string]> = [
  ["a zero width space", "\u200B"],
  ["a byte order mark", "\uFEFF"],
  ["a combining grapheme joiner", "\u034F"],
  ["a soft hyphen", "\u00AD"],
  ["a word joiner", "\u2060"],
  ["a variation selector", "\uFE0F"],
  ["a fullwidth letter", "\uFF45"],
  ["a fullwidth dot", "\uFF0E"],
];

type Drawn = typeof urlArb extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The texts a fetch takes, one for each accepted class. */
const ACCEPTED = (drawn: Drawn): ReadonlyArray<readonly [label: string, text: string]> => [
  ["https with a host and a path", `https://${drawn.host}.${drawn.domain}/${drawn.first}`],
  [
    "https with a port and a deeper path",
    `https://${drawn.host}.${drawn.domain}:${drawn.port}/${drawn.first}/${drawn.second}.git`,
  ],
  ["an upper-case host", `https://${`${drawn.host}.${drawn.domain}`.toUpperCase()}/${drawn.first}`],
  ["an IPv6 host with a port", `https://[::1]:8443/${drawn.first}`],
  ["an xn-- name", `https://xn--${drawn.host}-${drawn.domain}.test/${drawn.first}`],
  ["a file URL", `file:///${drawn.first}/${drawn.second}.git`],
  ["an absolute path", `/${drawn.first}/${drawn.second}.git`],
];

/** The texts it refuses: (w) a control character the parser drops, (x) a user, (y) plain http, (z) every other form. */
const REFUSED = (drawn: Drawn): ReadonlyArray<readonly [label: string, text: string]> => {
  const host = `${drawn.host}.${drawn.domain}`;

  return [
    // (w) the WHATWG parser drops a tab, a line feed and a carriage return, so `https://exa<TAB>mple.com/r` reads as `example.com`.
    [
      "(w) a tab inside the host",
      `https://${drawn.host.slice(0, 1)}\t${drawn.host.slice(1)}.${drawn.domain}/${drawn.first}`,
    ],
    [
      "(w) a line feed inside the host",
      `https://${drawn.host.slice(0, 1)}\n${drawn.host.slice(1)}.${drawn.domain}/${drawn.first}`,
    ],
    [
      "(w) a carriage return inside the host",
      `https://${drawn.host.slice(0, 1)}\r${drawn.host.slice(1)}.${drawn.domain}/${drawn.first}`,
    ],
    ["(w) a tab inside the path", `https://${host}/${drawn.first}\t${drawn.second}`],
    [
      "(w) a control character inside the path",
      `https://${host}/${drawn.first}\u0001${drawn.second}`,
    ],
    ["(w) a space inside the path", `https://${host}/${drawn.first} ${drawn.second}`],
    ["(w) a control character in a path", `/${drawn.first}\n/${drawn.second}`],
    // (w) a backslash, which the parser reads as a slash in an https URL, and git reads as part of a name in a path.
    ["(w) a backslash in an absolute path", `/${drawn.first}\\${drawn.second}`],
    ["(w) a backslash after the host", `https://${host}\\${drawn.first}`],
    // (h) the parser reads another host than the text says: it drops or maps a character, or decodes a percent-encoded one.
    ...HIDING.map(([label, character]): readonly [string, string] => [
      `(h) a host hidden by ${label}`,
      `https://${drawn.host.slice(0, 1)}${character}${drawn.host.slice(1)}.${drawn.domain}/${drawn.first}`,
    ]),
    [
      "(h) a host hidden by a percent-encoded letter",
      `https://${drawn.host.slice(0, 1)}%${drawn.host.charCodeAt(1).toString(16).toUpperCase()}${drawn.host.slice(2)}.${drawn.domain}/${drawn.first}`,
    ],
    [
      "(h) a host hidden by a fullwidth capital letter inside an upper-case host",
      `https://${host.toUpperCase().slice(0, 1)}\uFF25${host.toUpperCase().slice(1)}/${drawn.first}`,
    ],
    [
      "(h) a host hidden by a zero width space inside an upper-case host",
      `https://${host.toUpperCase().slice(0, 1)}\u200B${host.toUpperCase().slice(1)}/${drawn.first}`,
    ],
    // The Kelvin sign is `K` to the parser, and lowercases to `k` in Unicode, so only a lowercase of ASCII letters leaves it as it is.
    ["(h) a host hidden by a Kelvin sign", `https://\u212A${host}/${drawn.first}`],
    // (x) no login rides in a URL.
    ["(x) a user", `https://${drawn.first}@${host}/${drawn.second}`],
    ["(x) a user and a password", `https://${drawn.first}:${drawn.second}@${host}/r`],
    ["(x) an empty user", `https://@${host}/${drawn.first}`],
    ["(x) an empty user and an empty password", `https://:@${host}/${drawn.first}`],
    // (y) plain http to a host that is not this machine.
    ["(y) http to another host", `http://${host}/${drawn.first}`],
    ["(y) http with a port", `http://${host}:${drawn.port}/${drawn.first}`],
    // (z) every other form.
    ["(z) a relative path", `${drawn.first}/${drawn.second}.git`],
    ["(z) a dot path", `./${drawn.first}`],
    ["(z) a parent path", `../${drawn.first}`],
    ["(z) a leading dash", `-${drawn.first}`],
    ["(z) an option", `--upload-pack=${drawn.first}`],
    ["(z) the ext transport", `ext::${drawn.first}`],
    ["(z) the fd transport", `fd::${drawn.port}`],
    ["(z) ssh", `ssh://${host}/${drawn.first}`],
    ["(z) two leading slashes", `//${host}/${drawn.first}`],
    ["(z) a file URL with one slash", `file:/${drawn.first}/${drawn.second}.git`],
    ["(z) a file URL with a host", `file://${host}/${drawn.first}`],
    [
      "(z) a file URL whose path starts with two slashes",
      `file:////${drawn.first}/${drawn.second}.git`,
    ],
    ["(z) https with one slash", `https:/${host}/${drawn.first}`],
    ["(z) https with no slash", `https:${host}/${drawn.first}`],
    ["(z) git's short ssh form", `git@${host}:${drawn.first}/${drawn.second}.git`],
    ["(z) another scheme", `ftp://${host}/${drawn.first}`],
    ["(z) a query", `https://${host}/${drawn.first}?x=${drawn.second}`],
    ["(z) a fragment", `https://${host}/${drawn.first}#${drawn.second}`],
    ["(z) the empty text", ""],
  ];
};

const URL_CLASSES = [
  "https with a host and a path",
  "https with a port and a deeper path",
  "an upper-case host",
  "an IPv6 host with a port",
  "an xn-- name",
  "a file URL",
  "an absolute path",
  "(w) a tab inside the host",
  "(w) a line feed inside the host",
  "(w) a carriage return inside the host",
  "(w) a tab inside the path",
  "(w) a control character inside the path",
  "(w) a space inside the path",
  "(w) a control character in a path",
  "(w) a backslash in an absolute path",
  "(w) a backslash after the host",
  ...HIDING.map(([label]) => `(h) a host hidden by ${label}`),
  "(h) a host hidden by a percent-encoded letter",
  "(h) a host hidden by a fullwidth capital letter inside an upper-case host",
  "(h) a host hidden by a zero width space inside an upper-case host",
  "(h) a host hidden by a Kelvin sign",
  "(x) a user",
  "(x) a user and a password",
  "(x) an empty user",
  "(x) an empty user and an empty password",
  "(y) http to another host",
  "(y) http with a port",
  "(z) a relative path",
  "(z) a dot path",
  "(z) a parent path",
  "(z) a leading dash",
  "(z) an option",
  "(z) the ext transport",
  "(z) the fd transport",
  "(z) ssh",
  "(z) two leading slashes",
  "(z) a file URL with one slash",
  "(z) a file URL with a host",
  "(z) a file URL whose path starts with two slashes",
  "(z) https with one slash",
  "(z) https with no slash",
  "(z) git's short ssh form",
  "(z) another scheme",
  "(z) a query",
  "(z) a fragment",
  "(z) the empty text",
];

// Plant (F15): delete the control character check, so the tab and line feed URLs pass (w); delete the user check, so `https://u:p@host/r` passes
// (x); take `http` to any host (y); take a relative path (z); take `ext::` (z); delete the host check, so a hidden host (h) passes; delete the
// backslash from the hidden characters (w); take two leading slashes as a path (z); delete the `file:///` prefix check (z); compare the host after
// `normalize("NFKC").toLowerCase()`, a case-blind compare that also ignores the hiding characters (h); delete the check that a file path does not start
// with two slashes (z); refuse an upper-case host (the accepted classes).
it.prop(
  "F15 the URL: every text of (h) and (w) to (z) is refused, a host the parser reads as another host included, and an https URL with a host and a path, with a port, a file URL and an absolute path each decode to themselves",
  { drawn: urlArb },
  ({ drawn }) => {
    const accepted = ACCEPTED(drawn);
    const refused = REFUSED(drawn);

    expect(
      [...accepted, ...refused].map(([name]) => name),
      "the generator reaches every class",
    ).toEqual(URL_CLASSES);

    for (const [name, text] of accepted) {
      const result = Schema.decodeUnknownResult(Remote.Url)(text);
      expect(Result.isSuccess(result), `${name} is accepted: ${JSON.stringify(text)}`).toBe(true);

      if (Result.isSuccess(result)) {
        expect(result.success, `${name} decodes to itself`).toBe(text);
      }
    }

    // A class of (h) really is one the parser reads as another host: it parses, and its host is not the text's authority.
    for (const [name, text] of refused) {
      if (name.startsWith("(h)")) {
        const authority = text.slice(text.indexOf("//") + 2).split("/")[0];
        expect(URL.canParse(text), `${name} parses`).toBe(true);
        expect(
          new URL(text).host,
          `${name} reads as another host than its text, and not by capital letters alone`,
        ).not.toBe(authority?.replace(/[A-Z]/g, (letter) => letter.toLowerCase()));
      }
    }

    for (const [name, text] of refused) {
      expect(
        Result.isFailure(Schema.decodeUnknownResult(Remote.Url)(text)),
        `${name} is refused: ${JSON.stringify(text)}`,
      ).toBe(true);
    }
  },
  RUNS,
);

/** Every text a remote's name is tried with: a good one, a leading dash, and the branch names git accepts and refuses. */
const nameCandidates = (part: string): ReadonlyArray<readonly [label: string, text: string]> => [
  ["a plain name", part],
  ["a name below a folder", `${part}/sub`],
  ["a dash first", `-${part}`],
  ["the empty text", ""],
  ["a name ending .lock", `${part}.lock`],
  ["a name with a space", `${part} x`],
  ...branchAccepted(part).map(([name, text]): readonly [string, string] => [
    `accepted branch: ${name}`,
    text,
  ]),
  ...branchRefused(part).map(([name, text]): readonly [string, string] => [
    `refused branch: ${name}`,
    text,
  ]),
];

/** Whether `at` is between the two units of a pair of surrogates, where a unit put in changes what the pair is. */
const insidePair = (text: string, at: number): boolean => {
  const before = text.charCodeAt(at - 1);
  const after = text.charCodeAt(at);

  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
};

/** `text` with `bad` put in at `at`. */
const withAt = (text: string, bad: string, at: number): string =>
  `${text.slice(0, at)}${bad}${text.slice(at)}`;

// Plant (F16): take `-x` as a name; decide a name by `Ref.BranchName` and not by `refs/remotes/<name>/x`; drop the line check on the
// password; declare the password `Schema.String`, so JSON holds it; drop the well-formed check, so a lone surrogate is held; refuse a lone surrogate
// anywhere but at the end of the text (`/^[^\r\n\0\p{Cs}]*\p{Cs}?$/u`); refuse a control character as well (`\p{Cc}` in the pattern), so a credential with one is not held.
it.prop(
  "F16 the name and the credential: a name passes exactly when refs/remotes/<name>/x is a ref name and it does not start with a dash; a credential holds every character but a CR, LF or NUL and a lone surrogate, one of each size of character and any others drawn from the whole range of code points; it refuses a CR, LF, NUL or lone surrogate put at every place of either field, a pair of surrogates the wrong way round and a high surrogate before a letter included, and holds a whole pair at every place; its password decodes to Redacted that prints <redacted>, and encoding the credential as JSON fails",
  { part: partArb, credential: anyCredentialArb },
  ({ part, credential }) => {
    const candidates = nameCandidates(part);
    expect(candidates.length, "the generator reaches every name class").toBeGreaterThan(40);

    for (const [name, text] of candidates) {
      const expected = Schema.is(Ref.RefName)(`refs/remotes/${text}/x`) && !text.startsWith("-");
      expect(Schema.is(Remote.Name)(text), `${name}: ${JSON.stringify(text)}`).toBe(expected);
    }

    expect(credential.classes, "the generator reaches every credential class").toEqual(
      ANY_CREDENTIAL_CLASSES,
    );

    const codec = Schema.toCodecJson(Credentials.Credential);
    const made = Schema.decodeUnknownResult(codec)({
      username: credential.username,
      password: credential.password,
    });
    expect(Result.isSuccess(made), "a good credential decodes").toBe(true);

    if (Result.isSuccess(made)) {
      expect(made.success.username).toBe(credential.username);
      expect(Redacted.isRedacted(made.success.password), "the password is Redacted").toBe(true);
      expect(Redacted.value(made.success.password), "and it holds the password").toBe(
        credential.password,
      );
      expect(String(made.success.password), "it prints <redacted>").toBe("<redacted>");
      expect(JSON.stringify(made.success), "JSON holds no password").not.toContain(
        credential.password,
      );
      expect(
        Result.isFailure(Result.try(() => Schema.encodeSync(codec)(made.success))),
        "no JSON form",
      ).toBe(true);
    }

    const held = (username: string, password: string): boolean =>
      Result.isSuccess(Schema.decodeUnknownResult(codec)({ username, password }));

    // A lone surrogate goes to git as U+FFFD, so the text git echoes is not the text held: no credential holds one, wherever it stands. A whole pair is one character and stays good at every place.
    // One surrogate unit always leaves another unpaired, so each of those is refused at every place; two the wrong way round are refused where they do not stand between the halves of a pair.
    const wrong: Array<string> = [];

    for (const [field, text] of [
      ["user name", credential.username],
      ["password", credential.password],
    ] as const) {
      for (const bad of [
        "\r",
        "\n",
        "\0",
        "\uD800",
        "\uDBFF",
        "\uDC00",
        "\uDFFF",
        "\uD800x",
        "\uDC00\uD800",
      ]) {
        for (let at = 0; at <= text.length; at += 1) {
          if (bad === "\uDC00\uD800" && insidePair(text, at)) {
            continue;
          }

          const made = withAt(text, bad, at);
          const refused =
            field === "user name"
              ? !held(made, credential.password)
              : !held(credential.username, made);

          if (!refused) {
            wrong.push(`a ${JSON.stringify(bad)} at ${at} in the ${field} is held`);
          }
        }
      }

      for (const good of ["\u{1F600}", "\uD83D\uDE00"]) {
        for (let at = 0; at <= text.length; at += 1) {
          if (
            !insidePair(text, at) &&
            !(field === "user name"
              ? held(withAt(text, good, at), credential.password)
              : held(credential.username, withAt(text, good, at)))
          ) {
            wrong.push(`a whole pair ${JSON.stringify(good)} at ${at} in the ${field} is refused`);
          }
        }
      }
    }

    expect(
      wrong.slice(0, 3),
      "every bad character is refused at every place, and a pair is held",
    ).toEqual([]);
  },
  RUNS,
);

/** The texts of (y) that a fetch takes: plain `http` to this machine's loopback address, written out, with or without a port. */
const LOOPBACK_ACCEPTED = (drawn: Drawn): ReadonlyArray<readonly [label: string, text: string]> => {
  const port = drawn.port === 80 ? 8080 : drawn.port;

  return [
    ["(y) http to 127.0.0.1, no path", "http://127.0.0.1"],
    ["(y) http to 127.0.0.1 and a path", `http://127.0.0.1/${drawn.first}`],
    ["(y) http to 127.0.0.1, a port and a path", `http://127.0.0.1:${port}/${drawn.first}`],
    ["(y) http to [::1], a port and a path", `http://[::1]:${port}/${drawn.first}`],
    ["(y) http to [::1] and a path", `http://[::1]/${drawn.first}.git`],
  ];
};

/** The texts of (y) that stay refused: a name or a spelling of an address that a hosts file or the parser reads as this machine, a user, and a written-out default port. */
const LOOPBACK_REFUSED = (drawn: Drawn): ReadonlyArray<readonly [label: string, text: string]> => {
  const host = `${drawn.host}.${drawn.domain}`;

  return [
    ["(y) http to localhost", `http://localhost/${drawn.first}`],
    ["(y) http to localhost with a port", `http://localhost:${drawn.port}/${drawn.first}`],
    ["(y) http to 127.0.0.2", `http://127.0.0.2/${drawn.first}`],
    ["(y) http to 127.1", `http://127.1/${drawn.first}`],
    ["(y) http to the decimal form of 127.0.0.1", `http://2130706433/${drawn.first}`],
    ["(y) http to the hex form of 127.0.0.1", `http://0x7f000001/${drawn.first}`],
    ["(y) http to the IPv4-mapped form of 127.0.0.1", `http://[::ffff:127.0.0.1]/${drawn.first}`],
    ["(y) http to the long form of [::1]", `http://[0:0:0:0:0:0:0:1]/${drawn.first}`],
    ["(y) http to 127.0.0.1 with a user", `http://${drawn.first}@127.0.0.1/${drawn.second}`],
    [
      "(y) http to 127.0.0.1 with a user and a password",
      `http://${drawn.first}:${drawn.second}@127.0.0.1/r`,
    ],
    [
      "(y) http to 127.0.0.1 with the default port written out",
      `http://127.0.0.1:80/${drawn.first}`,
    ],
    ["(y) http to 127.0.0.1 with a query", `http://127.0.0.1/${drawn.first}?x=${drawn.second}`],
    ["(y) http to 127.0.0.1 with a fragment", `http://127.0.0.1/${drawn.first}#${drawn.second}`],
    ["(y) http to 127.0.0.1 with a space after it", `http://127.0.0.1 /${drawn.first}`],
    ["(y) http to 127.0.0.1 with a backslash after it", `http://127.0.0.1\\${drawn.first}`],
    ["(y) http to another host", `http://${host}/${drawn.first}`],
    ["(y) http to another host with a port", `http://${host}:${drawn.port}/${drawn.first}`],
    ["(y) HTTP to 127.0.0.1 in capital letters", `HTTP://127.0.0.1/${drawn.first}`],
  ];
};

const LOOPBACK_CLASSES = [
  "(y) http to 127.0.0.1, no path",
  "(y) http to 127.0.0.1 and a path",
  "(y) http to 127.0.0.1, a port and a path",
  "(y) http to [::1], a port and a path",
  "(y) http to [::1] and a path",
  "(y) http to localhost",
  "(y) http to localhost with a port",
  "(y) http to 127.0.0.2",
  "(y) http to 127.1",
  "(y) http to the decimal form of 127.0.0.1",
  "(y) http to the hex form of 127.0.0.1",
  "(y) http to the IPv4-mapped form of 127.0.0.1",
  "(y) http to the long form of [::1]",
  "(y) http to 127.0.0.1 with a user",
  "(y) http to 127.0.0.1 with a user and a password",
  "(y) http to 127.0.0.1 with the default port written out",
  "(y) http to 127.0.0.1 with a query",
  "(y) http to 127.0.0.1 with a fragment",
  "(y) http to 127.0.0.1 with a space after it",
  "(y) http to 127.0.0.1 with a backslash after it",
  "(y) http to another host",
  "(y) http to another host with a port",
  "(y) HTTP to 127.0.0.1 in capital letters",
];

/** What an address draw gives: four numbers of an IPv4 address, eight groups of an IPv6 one (none zero, so the parser writes the text back as it was written), a whole IPv4 address as one number, and a port. */
const addressArb = Arbitrary.all({
  octets: Arbitrary.array(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
    {
      minLength: 4,
      maxLength: 4,
    },
  ),
  groups: Arbitrary.array(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
    {
      minLength: 8,
      maxLength: 8,
    },
  ),
  whole: Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4_294_967_295 })),
  ),
  place: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))),
});

/**
 * The addresses of this class a fetch may or may not take over plain http, by the class they stand for: an IPv4 address drawn whole, every address that differs from 127.0.0.1 in one number at each of its four places (all 1024 of them, 127.0.0.1 itself
 * four times), an IPv6 address drawn whole, the same IPv4 address as a single decimal, and written with zero-padded numbers or a dot after it. Only `127.0.0.1` and `[::1]`, as written, are taken.
 */
const ADDRESSES = (
  drawn: typeof addressArb extends Arbitrary.Arbitrary<infer A> ? A : never,
): ReadonlyArray<readonly [name: string, hosts: ReadonlyArray<string>]> => {
  const [first = 0, second = 0, third = 0, fourth = 0] = drawn.octets;

  return [
    ["an IPv4 address drawn whole", [drawn.octets.join(".")]],
    [
      "an IPv4 address that differs from 127.0.0.1 in one number",
      [0, 1, 2, 3].flatMap((place) =>
        Array.from({ length: 256 }, (_, number) =>
          [127, 0, 0, 1].map((each, at) => (at === place ? number : each)).join("."),
        ),
      ),
    ],
    [
      "an IPv6 address drawn whole",
      [`[${drawn.groups.map((group) => group.toString(16)).join(":")}]`],
    ],
    ["an IPv4 address as one number", [String(drawn.whole)]],
    ["127.0.0.1 with its numbers zero-padded", [`127.000.${String(third).padStart(3, "0")}.001`]],
    [
      "a number of this machine's block and a dot after it",
      [`${first}.${second}.${third}.${fourth}.`, "127.0.0.1."],
    ],
  ];
};

const ADDRESS_CLASSES = [
  "an IPv4 address drawn whole",
  "an IPv4 address that differs from 127.0.0.1 in one number",
  "an IPv6 address drawn whole",
  "an IPv4 address as one number",
  "127.0.0.1 with its numbers zero-padded",
  "a number of this machine's block and a dot after it",
];

/** The ports at the ends of the range and the default ones, which a fetch to this machine takes or refuses; a port is also drawn from the whole range. */
const PORT_ENDS_ACCEPTED = [0, 1, 79, 81, 443, 65_534, 65_535];

const PORT_ENDS_REFUSED = ["65536", "80", "080", "0080", "-1", "+81", "1e2", "8 0", "0x50", ""];

// Plant (F27): take `http` when the parsed host is `127.0.0.1`, with no check of the text, so `127.1`, `2130706433` and `0x7f000001` pass; take `localhost`; take `http` with a user; take `http` to any host again;
// take `[::ffff:127.0.0.1]`; leave out the check that the authority is the text the parser reads, so `127.0.0.1:80` passes; take any address of the block of 127 or of the block of 10 (`LOOPBACK` as
// `/^(?:127(?:\.\d+){3}|10(?:\.\d+){3}|\[::1\])(?::\d+)?$/`), so a drawn address passes where no named one does; take any IPv6 address (`\[[0-9a-f:]+\]`).
it.prop(
  "F27 the URL, plain http: http to 127.0.0.1 and to [::1], with or without a port drawn from the whole range and at each end of it, written as the parser writes it, decodes to itself, and http to localhost, to another address of this machine, to any other IPv4 or IPv6 address drawn from the whole range, to one that differs from 127.0.0.1 in one number, to a spelling the parser reads as 127.0.0.1, with a user, or to another host stays refused",
  { drawn: urlArb, address: addressArb },
  ({ drawn, address }) => {
    const accepted = LOOPBACK_ACCEPTED(drawn);
    const refused = LOOPBACK_REFUSED(drawn);

    expect(
      [...accepted, ...refused].map(([name]) => name),
      "the generator reaches every class",
    ).toEqual(LOOPBACK_CLASSES);

    for (const [name, text] of accepted) {
      const result = Schema.decodeUnknownResult(Remote.Url)(text);
      expect(Result.isSuccess(result), `${name} is accepted: ${JSON.stringify(text)}`).toBe(true);

      if (Result.isSuccess(result)) {
        expect(result.success, `${name} decodes to itself`).toBe(text);
      }
    }

    for (const [name, text] of refused) {
      expect(
        Result.isFailure(Schema.decodeUnknownResult(Remote.Url)(text)),
        `${name} is refused: ${JSON.stringify(text)}`,
      ).toBe(true);
    }

    // Every address of the drawn kinds, with and without a port and a path: it is taken exactly when it is `127.0.0.1` or `[::1]` as written.
    const found = ADDRESSES(address);
    expect(
      found.map(([name]) => name),
      "the generator reaches every class of address",
    ).toEqual(ADDRESS_CLASSES);

    const wrong: Array<string> = [];

    for (const [name, hosts] of found) {
      for (const host of hosts) {
        for (const text of [
          `http://${host}/${drawn.first}`,
          `http://${host}:${drawn.port === 80 ? 8080 : drawn.port}/${drawn.first}`,
        ]) {
          const taken = host === "127.0.0.1" || host === "[::1]";

          if (Result.isSuccess(Schema.decodeUnknownResult(Remote.Url)(text)) !== taken) {
            wrong.push(`${name}: ${JSON.stringify(text)} is ${taken ? "refused" : "taken"}`);
          }
        }
      }
    }

    expect(
      wrong.slice(0, 3),
      "an address is taken exactly when it is 127.0.0.1 or [::1] as written",
    ).toEqual([]);

    // Every port of the ends of the range: taken as the parser writes it, and refused when it is a default, out of range or written another way.
    for (const port of PORT_ENDS_ACCEPTED) {
      for (const host of ["127.0.0.1", "[::1]"]) {
        const text = `http://${host}:${port}/${drawn.first}`;
        const result = Schema.decodeUnknownResult(Remote.Url)(text);
        expect(Result.isSuccess(result), `port ${port} on ${host} is accepted`).toBe(true);

        if (Result.isSuccess(result)) {
          expect(result.success, `port ${port} on ${host} decodes to itself`).toBe(text);
        }
      }
    }

    for (const port of PORT_ENDS_REFUSED) {
      for (const host of ["127.0.0.1", "[::1]"]) {
        expect(
          Result.isFailure(
            Schema.decodeUnknownResult(Remote.Url)(`http://${host}:${port}/${drawn.first}`),
          ),
          `port ${JSON.stringify(port)} on ${host} is refused`,
        ).toBe(true);
      }
    }
  },
  RUNS,
);
