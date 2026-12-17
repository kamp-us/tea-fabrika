// F23, F30, F31 and F35: the two pure parts of the credential's way to git (ticket 1938, slice 2): the bytes a transfer's extra descriptor carries, and the scrub
// that takes a credential out of what git said, whole (F23, F30) and as it streams in (F31, ticket 2847). The scrub is held to a plain rule written in the law, not to a pattern: every byte any occurrence of
// any non-empty secret covers, overlapping ones included, becomes a `<redacted>` for each occurrence the cover needs, every other character stays in order,
// and the cut to a byte count never splits a character. F35 (ticket 2894) holds the classes of secrets the scrub laws draw: each is text a credential can hold.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Redacted, Schema } from "effect";

import {
  ANY_CREDENTIAL_CLASSES,
  anyCredentialArb,
  everyOverlap,
  fillerArb,
  overlapped,
  smallArb,
  wideArb,
  cutBytes,
  redactedModel,
  scrub,
  SECRET_CLASSES,
  SECRET_PAIRS,
} from "../Credential.test-support.ts";
import * as Credentials from "../Credentials.ts";
import * as Remote from "../Remote.ts";
import { piped, scrubber, type Scrubbing } from "./credential.ts";

const RUNS = { arbitrary: { runs: 200, seed: 119120 } };
// F31 folds each draw about ten thousand times, over every class, saying, chunking and cut, so it takes fewer draws.
const F31_RUNS = { arbitrary: { runs: 30, seed: 119120 } };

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
  [
    "http to 127.0.0.1 with a port",
    `http://127.0.0.1:${port}/r.git`,
    ["http", `127.0.0.1:${port}`],
  ],
  ["http to [::1]", "http://[::1]/r.git", ["http", "[::1]"]],
  ["http to [::1] with a port", `http://[::1]:${port}/r.git`, ["http", `[::1]:${port}`]],
];

const HOST_LABELS = HOSTS("a", 1).map(([label]) => label);

/** What git might have said, from the secrets and two drawn fillers: each secret alone, both, side by side, inside each other and repeated. */
const SAYINGS = (
  secrets: readonly [string, string],
  one: string,
  two: string,
): ReadonlyArray<string> => {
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
    // Every size the two can overlap by, both ways round and each over itself, with a character a decoder treats on its own in front.
    ...[
      ...everyOverlap(user, password),
      ...everyOverlap(password, user),
      ...everyOverlap(user, user),
      ...everyOverlap(password, password),
    ].flatMap((both) => [both, `\uFEFF${both}${one}`]),
  ];
};

const byteCount = (text: string): number => new TextEncoder().encode(text).length;

/**
 * What is wrong with the scrub of `said` cut to `most` bytes, a line each: nothing when it is the model's text cut, within the bytes asked, with no value left whole.
 * Each line is fixed text and numbers only, so a failure prints no drawn value.
 */
const wrong = (
  said: string,
  secrets: ReadonlyArray<string>,
  most: number,
  model: string,
): ReadonlyArray<string> => {
  const answered = scrub(said, secrets, most);
  const expected = cutBytes(model, most);

  return [
    ...(answered === expected ? [] : [`cut at ${most}: not the model's text cut`]),
    ...(byteCount(answered) <= most ? [] : [`cut at ${most}: more bytes than asked`]),
    ...secrets.flatMap((secret, at) =>
      secret !== "" && answered.includes(secret)
        ? [`cut at ${most}: value ${at} is left whole`]
        : [],
    ),
  ];
};

/**
 * The cuts a scrub is asked for, as a byte count of the scrubbed text: none, one, and past the end; at, in and after each placeholder the model wrote; at each of its first twelve bytes; and a drawn one. The small-alphabet law below takes every cut.
 */
const CUTS = (model: string, n: number): ReadonlyArray<number> => {
  const size = byteCount(model);

  const placeholders = [...model.matchAll(/<redacted>/g)].flatMap(({ index }) => {
    const start = byteCount(model.slice(0, index));

    return [start, start + 1, start + 9, start + 10];
  });

  const early = Array.from({ length: 13 }, (_, at) => at);

  return [
    ...new Set(
      [0, 1, size - 1, size, size + 1, size + 5, ...early, ...placeholders, n % (size + 3)].filter(
        (cut) => cut >= 0,
      ),
    ),
  ];
};

// Plant (F23): in `scrub`, replace the user name first, one value at a time, so the rest of a password that holds it stays (e); cut to `most` and then scrub, so half a secret
// that the cut splits stays (g); keep an empty value in the alternation, so every gap matches (s); leave the values unescaped in the pattern, so `*` or `$()` is read as a pattern
// (v); in `piped`, use the parsed host in place of the authority as written, so a capital letter is lost.
it.prop(
  "F23 piped and scrub, pure: piped is the URL's protocol, its authority as written, then the username= and password= lines; scrub leaves no non-empty secret whole or cut, writes <redacted> where each longest one was, keeps every other character in order, and answers at most the bytes asked",
  {
    credential: anyCredentialArb,
    small: Arbitrary.all([smallArb(1, 4), smallArb(1, 4)]),
    host: fillerArb,
    port: int(1, 65_535),
    one: wideArb,
    two: wideArb,
    n: int(0, 1000),
  },
  ({ credential, small, host, port, one, two, n }) => {
    expect(credential.classes, "the generator reaches every class of character").toEqual(
      ANY_CREDENTIAL_CLASSES,
    );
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

    // Each check that reads the password is a yes or no, so a failure prints no drawn value.
    for (const [label, at, [protocol, sent]] of open) {
      expect(
        text.decode(piped(url(at), login)) ===
          `${protocol}\n${sent}\nusername=${credential.username}\npassword=${credential.password}\n`,
        `${label}: the protocol, the host as git sends it, the user name and the password, each on a line`,
      ).toBe(true);
    }

    // The same, for the two empty fields: a line stays where a value is empty.
    for (const [username, password] of [
      ["", credential.password],
      [credential.username, ""],
    ] as const) {
      const empty = new Credentials.Credential({ username, password: Redacted.make(password) });
      expect(
        text.decode(piped(url("https://example.test/r.git"), empty)) ===
          `https\nexample.test\nusername=${username}\npassword=${password}\n`,
        "an empty field keeps its line",
      ).toBe(true);
    }

    const pairs = SECRET_PAIRS(credential.username, credential.password, small);
    expect(
      pairs.map(([label]) => label),
      "the generator reaches every secret class",
    ).toEqual(SECRET_CLASSES);

    const problems: Array<string> = [];

    for (const [label, secrets] of pairs) {
      const sayings = SAYINGS(secrets, one, two);
      expect(sayings.length, `${label}: every saying is made`).toBeGreaterThanOrEqual(12);

      for (const [index, said] of sayings.entries()) {
        const model = redactedModel(said, secrets);

        for (const most of CUTS(model, n)) {
          problems.push(
            ...wrong(said, secrets, most, model).map(
              (line) => `${label}, saying ${index}: ${line}`,
            ),
          );
        }
      }
    }

    expect(
      problems.slice(0, 3),
      "every scrub is the model's text cut, within the bytes asked, with no secret left",
    ).toEqual([]);
  },
  RUNS,
);

/** A four-byte character, from the whole range above the Basic Multilingual Plane. */
const fourByteArb = int(0x10000, 0x10ffff).pipe(
  Arbitrary.map((point) => String.fromCodePoint(point)),
);

// Half of a surrogate pair standing alone, which `Credentials.Credential` refuses: the same rule its `Line` reads.
const LONE_HALF = /\p{Cs}/u;

// Whether `joined` is `start` and then a non-empty head of `whole` that is shorter than it.
const endsWithHeadOf = (joined: string, start: string, whole: string): boolean => {
  const rest = joined.slice(start.length);

  return (
    joined.startsWith(start) && rest !== "" && rest.length < whole.length && whole.startsWith(rest)
  );
};

const USER_TAIL = "(o) a user name whose tail is the password's head";
const PASSWORD_TAIL = "(o) a password whose tail is the user name's head";

// Plant (F35): today's `.slice(0, 12)`, so at 11 one-byte characters the head ends in a lone first half; cut 12 bytes of UTF-8 and decode, so U+FFFD stands where the
// half was and the tail is no longer a head of the other value; `Array.from(text).slice(0, 12)` with no `join`, or the whole value as the head, so it is not shorter;
// rename the user name's class and give it the whole password, so a check by label would skip it.
it.prop(
  "F35 every value of every class of SECRET_PAIRS holds no lone surrogate, so a credential can hold it, for drawn credentials and for a four-byte character at every place from 0 to 13 one-byte characters in, around the cut of a head; each (o) class whose value ends with the other's head ends with a non-empty head of it, shorter than it; every class is reached",
  {
    drawn: anyCredentialArb,
    small: Arbitrary.all([smallArb(1, 4), smallArb(1, 4)]),
    wide: Arbitrary.all([fourByteArb, fourByteArb]),
  },
  ({ drawn, small, wide: [userWide, passwordWide] }) => {
    const credentials: ReadonlyArray<readonly [place: string, user: string, password: string]> = [
      ["drawn", drawn.username, drawn.password],
      // A four-byte character after `p` one-byte characters: at 11, a head of 12 code units ends between its halves.
      ...Array.from(
        { length: 14 },
        (_, p) =>
          [
            `a four-byte character after ${p} one-byte characters`,
            `${"u".repeat(p)}${userWide}${drawn.username}`,
            `${"p".repeat(p)}${passwordWide}${drawn.password}`,
          ] as const,
      ),
    ];

    // The two classes checked by name are classes SECRET_PAIRS has, so a class renamed away from its rule is not skipped.
    expect(
      SECRET_CLASSES.includes(USER_TAIL),
      "SECRET_PAIRS has the class of a user name whose tail is the password's head",
    ).toBe(true);
    expect(
      SECRET_CLASSES.includes(PASSWORD_TAIL),
      "SECRET_PAIRS has the class of a password whose tail is the user name's head",
    ).toBe(true);

    // Each check is a yes or no with the label as its message, so a failure prints no drawn value.
    for (const [place, user, password] of credentials) {
      const pairs = SECRET_PAIRS(user, password, small);
      expect(
        pairs.map(([label]) => label),
        `${place}: the generator reaches every secret class`,
      ).toEqual(SECRET_CLASSES);

      for (const [label, [first, second]] of pairs) {
        expect(
          LONE_HALF.test(first) || LONE_HALF.test(second),
          `${place}, ${label}: no value holds half of a pair`,
        ).toBe(false);

        if (label === USER_TAIL) {
          expect(
            second === password && endsWithHeadOf(first, user, password),
            `${place}, ${label}: the user name ends with a head of the password, shorter than it`,
          ).toBe(true);
        }

        if (label === PASSWORD_TAIL) {
          expect(
            first === user && endsWithHeadOf(second, password, user),
            `${place}, ${label}: the password ends with a head of the user name, shorter than it`,
          ).toBe(true);
        }
      }
    }
  },
  RUNS,
);

/** Each text where `right` starts at every place of `left`, from its first character to just after its last, as far as the two agree where they lie over each other. A place whose overlap disagrees is no text. */
const laidOver = (
  left: string,
  right: string,
): ReadonlyArray<{ readonly text: string; readonly overlap: boolean }> => {
  const one = Array.from(left);
  const two = Array.from(right);

  return Array.from({ length: one.length + 1 }, (_, at) => at).flatMap((at) => {
    const agrees = two.every(
      (character, place) => at + place >= one.length || one[at + place] === character,
    );

    if (!agrees) {
      return [];
    }

    const text = (at + two.length >= one.length ? [...one.slice(0, at), ...two] : one).join("");

    return [{ text, overlap: at < one.length && right !== "" }];
  });
};

// Plant (F30): in `scrub`, step by the value's length when it looks for the next occurrence (`indexOf(secret, at + secret.length)`), so the overlapped part of a value that overlaps itself stays; take an occurrence that
// starts inside what is covered only when it starts at the end of it (`start >= covered` in place of `end > covered`), so the part of a value that reaches past a covered one stays; sort occurrences that start together by their end, the
// shortest first, so a longer one written after a shorter one gives two placeholders; in `fit`, decode with the byte order mark dropped, so a mark in the text is lost.
it.prop(
  "F30 scrub, every overlap and every cut: two values over a small alphabet, laid over each other at every place they agree on, with each one inside the other, equal, each over itself and one empty, with a byte order mark among the characters, scrub to the model's text cut at every byte count, whole characters only, and no value left",
  {
    shared: smallArb(2, 8),
    from: int(0, 7),
    to: int(1, 8),
    unit: smallArb(1, 3),
    times: int(2, 4),
    before: smallArb(0, 3),
    after: smallArb(0, 3),
  },
  ({ shared, from, to, unit, times, before, after }) => {
    const length = Array.from(shared).length;
    const low = from % length;
    const high = Math.max(low + 1, 1 + ((to - 1) % length));
    const points = Array.from(shared);
    const head = points.slice(0, high).join("");
    const tail = points.slice(low).join("");
    const inner = points.slice(low, high).join("");
    const periodic = unit.repeat(times);

    // Each pair is a shape the two values can take: a head over a tail by `high - low` characters, the other way round, one inside the other, equal, one over itself by the period, and an empty one.
    const pairs: ReadonlyArray<readonly [label: string, secrets: readonly [string, string]]> = [
      ["head over tail", [head, tail]],
      ["tail over head", [tail, head]],
      ["inside", [inner, shared]],
      ["around", [shared, inner]],
      ["equal", [shared, shared]],
      ["each over itself", [periodic, unit.repeat(times + 1)]],
      ["periodic and shared", [periodic, shared]],
      ["the first empty", ["", tail]],
      ["the second empty", [head, ""]],
    ];

    let overlaps = 0;
    const problems: Array<string> = [];

    for (const [label, secrets] of pairs) {
      const [left, right] = secrets;

      for (const [order, texts] of [
        ["left, then right", laidOver(left, right)],
        ["right, then left", laidOver(right, left)],
      ] as const) {
        overlaps += texts.filter((each) => each.overlap).length;

        for (const [index, { text }] of texts.entries()) {
          const said = `${before}${text}${after}`;
          const model = redactedModel(said, secrets);

          for (let most = 0; most <= byteCount(model) + 2; most += 1) {
            problems.push(
              ...wrong(said, secrets, most, model).map(
                (line) => `${label}, ${order}, laying ${index}: ${line}`,
              ),
            );
          }
        }
      }
    }

    expect(
      problems.slice(0, 3),
      "every cut of every laying is the model's text, within the bytes asked, with no value left",
    ).toEqual([]);
    expect(overlaps, "the generator lays values over each other").toBeGreaterThan(0);
  },
  RUNS,
);

/** The longest non-empty value, in UTF-16 code units, as the fold counts its tail. */
const longestOf = (secrets: ReadonlyArray<string>): number =>
  Math.max(0, ...secrets.map((secret) => secret.length));

/**
 * What is wrong with one state the fold holds, a line each, and never a value in a line: `Reading` keeps fewer than `most` bytes and counts them right, a tail
 * shorter than the longest value (none when no value is set), and an `over` within its tail; `Full` keeps at most `most` bytes.
 */
const heldWrong = (so: Scrubbing, most: number, longest: number): ReadonlyArray<string> => {
  const size = byteCount(so.kept);

  if (so._tag === "Full") {
    return size <= most ? [] : ["Full keeps more bytes than asked"];
  }

  return [
    ...(size < most ? [] : ["Reading keeps the bytes asked or more"]),
    ...(so.bytes === size ? [] : ["Reading counts its kept bytes wrong"]),
    ...(so.tail.length <= Math.max(0, longest - 1)
      ? []
      : [`the tail holds ${so.tail.length} code units, the longest value ${longest}`]),
    ...(so.over >= 0 && so.over <= so.tail.length ? [] : ["over lies outside the tail"]),
  ];
};

/** What is wrong with the fold of `chunks`, a line each: a state it holds after any step, a `Full` that a later chunk changes, or an end that is not `expected`. */
const foldWrong = (
  secrets: ReadonlyArray<string>,
  most: number,
  chunks: ReadonlyArray<string>,
  expected: string,
): ReadonlyArray<string> => {
  const { empty, step, end } = scrubber(secrets, most);
  const longest = longestOf(secrets);
  const problems = heldWrong(empty, most, longest).map((line) => `at the start: ${line}`);
  let so = empty;

  for (const [at, chunk] of chunks.entries()) {
    const next = step(so, chunk);

    if (so._tag === "Full" && !(next._tag === "Full" && next.kept === so.kept)) {
      problems.push(`after chunk ${at}: a Full changed`);
    }

    problems.push(...heldWrong(next, most, longest).map((line) => `after chunk ${at}: ${line}`));
    so = next;
  }

  if (end(so) !== expected) {
    problems.push("the end is not the model's text cut");
  }

  return problems;
};

/** The text cut at each of `places`, taken as code point places, so no chunk splits a character; two places at one point give an empty chunk. */
const chunkedAt = (said: string, places: ReadonlyArray<number>): ReadonlyArray<string> => {
  const points = Array.from(said);
  const cuts = places.map((place) => place % (points.length + 1)).toSorted((a, b) => a - b);

  return [...cuts, points.length].map((cut, at) =>
    points.slice(at === 0 ? 0 : cuts[at - 1], cut).join(""),
  );
};

// The texts short enough to be fed one code point at a time at every cut, and to be cut in two at every place; a longer one is fed one code point at a time at a
// small drawn cut, and whole when it is short enough to be cut at every place.
const EVERY_CUT_UP_TO = 100;
const EVERY_SPLIT_UP_TO = 400;
const SMALL_CUT = 64;

// Plant (F31): keep the raw text in the tail and scrub it all at `end` (today's design in the fold's shape), so the tail outgrows the longest value; keep two units less
// of tail, so an occurrence a chunk cuts is missed; decide a start once the shortest value's length is in, so a longer value that starts there loses to a shorter one;
// reset `over` to 0 each step, so a value covered from the last chunk is written again; answer `Full` with `kept` uncut, or count `kept.length` in place of its bytes,
// so it keeps more than asked; answer `Full` only past `most` bytes with no `fit`, so a character too many is kept.
it.prop(
  "F31 the scrub as it streams: fed what git said in any chunks (cut at every place, one character each, or at drawn places), the fold ends at the model's text cut to the bytes asked, for every class of secret, a value of 500 to 2000 characters and values crowded past the cut; after every step it keeps fewer bytes than asked and counts them right, a tail shorter than the longest value and an `over` within it, and once `Full` no later chunk changes it",
  {
    credential: anyCredentialArb,
    small: Arbitrary.all([smallArb(1, 4), smallArb(1, 4)]),
    one: wideArb,
    two: wideArb,
    places: Arbitrary.array(int(0, 1_000_000), { minLength: 1, maxLength: 12 }),
    n: int(0, 1000),
    size: int(500, 2000),
    crowd: Arbitrary.array(int(1, 64), { minLength: 20, maxLength: 40 }),
  },
  ({ credential, small, one, two, places, n, size, crowd }) => {
    // (f) a value far longer than a chunk, from the drawn password and filler, so its tail spans many chunks.
    const base = Array.from(`${credential.password}${one}`);
    const long = Array.from({ length: size }, (_, at) => base[at % base.length]).join("");
    // (d) the worst shrink: values of 40 bytes that cannot overlap themselves, each written as the ten bytes of `<redacted>`.
    const bold = `${"a".repeat(39)}z`;

    const pairs: ReadonlyArray<readonly [label: string, secrets: readonly [string, string]]> = [
      ...SECRET_PAIRS(credential.username, credential.password, small),
      ["(f) a value of 500 to 2000 characters", [long, credential.password]],
      ["(d) values of 40 bytes that shrink to ten", [bold, "b".repeat(30)]],
    ];
    expect(
      pairs.map(([label]) => label),
      "the generator reaches every secret class",
    ).toEqual([
      ...SECRET_CLASSES,
      "(f) a value of 500 to 2000 characters",
      "(d) values of 40 bytes that shrink to ten",
    ]);

    const problems: Array<string> = [];
    let longSteps = 0;

    for (const [label, secrets] of pairs) {
      const [user, password] = secrets;
      const longest = longestOf(secrets);
      const items = [
        user,
        password,
        `${user}${password}`,
        ...everyOverlap(user, password),
        ...everyOverlap(password, user),
      ];
      // (d) values at every depth past any cut, so `Full` is reached mid-stream and later chunks still hold values.
      const crowded = crowd
        .slice(0, longest > 100 ? 3 : crowd.length)
        .map((item) => `${two}${items[(item - 1) % items.length]}`)
        .join("");

      const sayings = [
        `fatal: ${one} '${user}' ${two} '${password}' ${one}`,
        `\uFEFF${user}${password}`,
        `${one}${overlapped(user, password)}${two}${overlapped(password, user)}`,
        `${user}${user}${password}${one}${password}`,
        `${one}${crowded}`,
      ];

      for (const [index, said] of sayings.entries()) {
        const model = redactedModel(said, secrets);
        const whole = byteCount(model) + 2;
        const cuts = CUTS(model, n);
        const points = Array.from(said);
        const place = `${label}, saying ${index}`;
        const check = (kind: string, most: number, chunks: ReadonlyArray<string>) =>
          problems.push(
            ...foldWrong(secrets, most, chunks, cutBytes(model, most)).map(
              (line) => `${place}, ${kind}, cut at ${most}: ${line}`,
            ),
          );

        // (b) and (e): drawn places, every cut.
        for (const most of [...cuts, whole]) {
          check("drawn places", most, chunkedAt(said, places));
        }

        // (a) one code point per chunk, so the tail is at its shortest step: the small cuts, and every cut of a short text.
        for (const most of points.length <= EVERY_CUT_UP_TO
          ? [...cuts, whole]
          : [1 + (n % SMALL_CUT), ...(points.length <= EVERY_SPLIT_UP_TO ? [whole] : [])]) {
          check("one code point each", most, points);
          longSteps += longest > 100 ? points.length : 0;
        }

        // (a) two chunks, cut at every code point, for a text short enough.
        if (points.length <= EVERY_SPLIT_UP_TO) {
          for (let at = 0; at <= points.length; at += 1) {
            const chunks = [points.slice(0, at).join(""), points.slice(at).join("")];

            for (const most of [whole, n % whole]) {
              check("two chunks", most, chunks);
            }
          }
        }
      }
    }

    expect(longSteps, "a long value is fed one code point at a time").toBeGreaterThan(0);
    expect(
      problems.slice(0, 3),
      "every fold ends at the model's text cut and holds its bounds after every step",
    ).toEqual([]);
  },
  F31_RUNS,
);

// Plant (F34): count a first half as a four-byte pair whenever any unit follows it, without checking that the next unit is a second half, so "\ud800é"
// counts 4 bytes where TextEncoder writes 5.
it.prop(
  "F34 the fold counts its kept bytes as TextEncoder does, for any text: a Reading's bytes equal the UTF-8 size of its kept text for runs of one-, two-, three- and four-byte characters mixed with lone first and second surrogate halves, at either end and side by side, in two chunks that never split a pair",
  {
    units: Arbitrary.array(
      Arbitrary.schema(
        Schema.Literals(["x", "é", "一", "😀", "\uD800", "\uDBFF", "\uDC00", "\uDFFF"]),
      ),
      { minLength: 0, maxLength: 40 },
    ),
    split: int(0, 1000),
  },
  ({ units, split }) => {
    // Lone halves on purpose. The cut never splits a pair, as the decoder never does: a pair cut in two chunks would be two lone halves while it is counted, and
    // one character once kept. No secret, so every unit is decided at once and kept.
    const text = units.join("");
    const drawn = split % (text.length + 1);
    const at =
      /[\uD800-\uDBFF]/.test(text[drawn - 1] ?? "") && /[\uDC00-\uDFFF]/.test(text[drawn] ?? "")
        ? drawn + 1
        : drawn;
    const { empty, step } = scrubber([], byteCount(text) + 1);
    let so = empty;

    for (const [index, chunk] of [text.slice(0, at), text.slice(at)].entries()) {
      so = step(so, chunk);
      expect(so._tag, `after chunk ${index}: still reading`).toBe("Reading");

      if (so._tag === "Reading") {
        expect(
          so.bytes,
          `after chunk ${index}: the kept bytes are counted as TextEncoder writes them`,
        ).toBe(byteCount(so.kept));
      }
    }
  },
  RUNS,
);
