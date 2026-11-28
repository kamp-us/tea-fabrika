// F23: the two pure parts of the credential's way to git (ticket 1938, slice 2): the bytes a transfer's extra descriptor carries, and the scrub
// that takes a credential out of what git said. The scrub is held to a plain rule written in the law, not to a pattern: every byte any occurrence of
// any non-empty secret covers, overlapping ones included, becomes a `<redacted>` for each occurrence the cover needs, every other character stays in order,
// and the cut to a byte count never splits a character.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Redacted, Schema } from "effect";
import * as Credentials from "../Credentials.ts";
import {
  credentialArb,
  fillerArb,
  overlapped,
  wideArb,
  cutBytes,
  redactedModel,
  SECRET_CLASSES,
  SECRET_PAIRS,
} from "../Fetch.test-support.ts";
import * as Remote from "../Remote.ts";
import { piped, scrub } from "./credential.ts";

const RUNS = { arbitrary: { runs: 200, seed: 119120 } };

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const url = (text: string): Remote.Url => Schema.decodeUnknownSync(Remote.Url)(text);

const text = new TextDecoder();

/** Each URL a fetch takes that has a host, by what git sends as the protocol and the host: the authority as written, a port included. */
const HOSTS = (
  host: string,
  port: number,
): ReadonlyArray<readonly [label: string, url: string, sent: readonly [string, string]]> => [
  ["https", `https://${host}.test/r.git`, ["https", `${host}.test`]],
  ["https with a port", `https://${host}.test:${port}/r.git`, ["https", `${host}.test:${port}`]],
  [
    "an upper-case host as written",
    `https://${host.toUpperCase()}.Test/r.git`,
    ["https", `${host.toUpperCase()}.Test`],
  ],
  ["an IPv6 host with a port", `https://[::1]:${port}/r.git`, ["https", `[::1]:${port}`]],
  ["http to 127.0.0.1", "http://127.0.0.1/r.git", ["http", "127.0.0.1"]],
  ["http to 127.0.0.1 with a port", `http://127.0.0.1:${port}/r.git`, ["http", `127.0.0.1:${port}`]],
  ["http to [::1]", "http://[::1]/r.git", ["http", "[::1]"]],
  ["http to [::1] with a port", `http://[::1]:${port}/r.git`, ["http", `[::1]:${port}`]],
];

const HOST_LABELS = HOSTS("a", 1).map(([label]) => label);

/** What git might have said, from the secrets and two drawn fillers: each secret alone, both, side by side, inside each other and repeated. */
const SAYINGS = (secrets: readonly [string, string], one: string, two: string): ReadonlyArray<string> => {
  const [user, password] = secrets;

  return [
    `fatal: ${one} '${user}' ${two} '${password}' ${one}`,
    `${user}${password}`,
    `${password}${user}`,
    `${user}${user}${password}${one}${password}`,
    `${one}${overlapped(user, password)}${two}${overlapped(password, user)}`,
    overlapped(user, password),
    overlapped(user, user),
    overlapped(password, password),
    `${overlapped("xx", "xx")}${overlapped("yyy", "yyy")}`,
    `fatal: ${one}${password}${two}`,
    `${one} ${two}`,
    "",
  ];
};

/** The cuts a scrub is asked for, in the text's own coordinates: past its end, inside the first secret it holds, and an arbitrary one. */
const CUTS = (said: string, secrets: ReadonlyArray<string>, n: number): ReadonlyArray<number> => {
  const found = secrets
    .filter((secret) => secret.length > 1 && said.includes(secret))
    .map((secret) => [said.indexOf(secret), secret.length] as const)
    .toSorted(([a], [b]) => a - b)[0];

  return [
    said.length + 5,
    ...(found === undefined ? [] : [found[0] + 1 + (n % (found[1] - 1))]),
    1 + (n % (said.length + 1)),
  ];
};

// Plant (F23): in `scrub`, replace the user name first, one value at a time, so the rest of a password that holds it stays (e); cut to `most` and then scrub, so half a secret
// that the cut splits stays (g); keep an empty value in the alternation, so every gap matches (s); leave the values unescaped in the pattern, so `*` or `$()` is read as a pattern
// (v); in `piped`, use the parsed host in place of the authority as written, so a capital letter is lost.
it.prop(
  "F23 piped and scrub, pure: piped is the URL's protocol, its authority as written, then the username= and password= lines; scrub leaves no non-empty secret whole or cut, writes <redacted> where each longest one was, keeps every other character in order, and answers at most the bytes asked",
  { credential: credentialArb, host: fillerArb, port: int(1, 65_535), one: wideArb, two: wideArb, n: int(0, 1000) },
  ({ credential, host, port, one, two, n }) => {
    // Each URL class is applied to every draw; a class dropped from the list fails the law.
    const word = host.replaceAll(/[^a-z0-9]/gi, "x") || "x";
    const open = HOSTS(word, port === 443 || port === 80 ? 8443 : port);
    expect(
      open.map(([label]) => label),
      "the generator reaches every URL class",
    ).toEqual(HOST_LABELS);

    const login = new Credentials.Credential({
      username: credential.username,
      password: Redacted.make(credential.password),
    });

    for (const [label, at, [protocol, sent]] of open) {
      expect(
        text.decode(piped(url(at), login)),
        `${label}: the protocol, the host as git sends it, the user name and the password, each on a line`,
      ).toBe(`${protocol}\n${sent}\nusername=${credential.username}\npassword=${credential.password}\n`);
    }

    // The same, for the two empty fields: a line stays where a value is empty.
    for (const [username, password] of [
      ["", credential.password],
      [credential.username, ""],
    ] as const) {
      const empty = new Credentials.Credential({ username, password: Redacted.make(password) });
      expect(text.decode(piped(url("https://example.test/r.git"), empty)), "an empty field keeps its line").toBe(
        `https\nexample.test\nusername=${username}\npassword=${password}\n`,
      );
    }

    const pairs = SECRET_PAIRS(credential.username, credential.password);
    expect(
      pairs.map(([label]) => label),
      "the generator reaches every secret class",
    ).toEqual(SECRET_CLASSES);

    for (const [label, secrets] of pairs) {
      const sayings = SAYINGS(secrets, one, two);
      expect(sayings.length, `${label}: every saying is made`).toBe(12);

      for (const said of sayings) {
        for (const most of CUTS(said, secrets, n)) {
          const place = `${label}, ${JSON.stringify(said)} cut at ${most}`;
          const answered = scrub(said, secrets, most);

          expect(answered, `${place}: the model's text, cut`).toBe(cutBytes(redactedModel(said, secrets), most));
          expect(new TextEncoder().encode(answered).length, `${place}: at most the bytes asked`).toBeLessThanOrEqual(
            most,
          );

          for (const secret of secrets.filter((each) => each !== "")) {
            expect(answered.includes(secret), `${place}: no secret is whole in the answer`).toBe(false);
          }
        }
      }
    }
  },
  RUNS,
);
