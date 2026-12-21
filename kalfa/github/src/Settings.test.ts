// The settings of `@kalfa/github/Settings`: S1, what each setting is and which values it takes, S2, the start of a group that holds
// them, through `@kalfa/config`'s own `SettingGroup.layer` on files and an environment held in memory, and G1 and G2 (ticket
// 2733), poll-interval and longest-wait against config's `Setting.DurationText`, and A1 to A4 and S4 (ticket 2770), api-url as one
// pattern with an exact JSON Schema form. Nothing reads a disk.
import { assert, describe, expect, it } from "@effect/vitest";
import { Setting, SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  Cause,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  SchemaIssue,
} from "effect";
import * as EffectJsonSchema from "effect/JsonSchema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

import { between, SEED, word } from "./GitHub.test-support.ts";
import {
  addresses,
  badAddresses,
  goodAddresses,
  moreAddresses,
  octets,
  oddAddresses,
  parsedHost,
  parsedRule,
  pick,
  showsAny,
  writtenHost,
} from "./GitHubLive.test-support.ts";
import * as GitHubSettings from "./Settings.ts";

/** The text a schema's refusal shows, whole. */
const refusal = (exit: Exit.Exit<unknown, unknown>): string =>
  Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "";

const decode = <A, I>(schema: Schema.Codec<A, I>, input: string | number) =>
  Schema.decodeUnknownEffect(schema)(input).pipe(Effect.exit);

const drawn1 = Arbitrary.all({
  address: addresses,
  marker: word,
  amount: between(1, 100000),
  unit: pick(["millis", "seconds", "minutes", "hours"]),
  redirects: between(0, 20),
  beyond: between(21, 1000),
});

// S1. Plant (ticket 2770): a pattern with no `@` rule, `https://[^/?#]+`: m's user cases pass; put the text into the
// message (m's marker shows); leave the description out; default the address to another text. For poll-interval (ticket 2733): a bare
// `makeFilter` over `Schema.DurationFromString`, as before (`0 seconds`, a negative length and `Infinity` pass). For longest-wait
// (ticket 1949, class ag): a check that only parses (`-5 seconds` and `Infinity` pass); the text in the message (the marker shows);
// (ticket 2733) a filter over Effect's reading, as before (`0.4 nanos` and `-0 seconds` pass as zero).
describe("S1, the settings", () => {
  it.effect.prop(
    "api-url is github.api-url, defaults to GitHub's address, has a description, takes the good addresses and refuses each bad one with a message that holds no part of the text; poll-interval, redirects and longest-wait are named, default, and take and refuse what they should; longest-wait takes a length of time from 0 up and refuses a negative one and Infinity",
    { drawn: drawn1 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const { apiUrl, pollInterval, redirects, longestWait } = GitHubSettings;

        // A marker no message of ours could hold by chance, whatever word was drawn.
        const marker = `qz9${drawn.marker.replace(/[^A-Za-z0-9]/gu, "")}`;

        expect(apiUrl.name).toBe("github.api-url");
        expect(Option.getOrUndefined(apiUrl.default)).toBe("https://api.github.com");
        expect(apiUrl.description?.length ?? 0, "a description").toBeGreaterThan(0);

        for (const each of goodAddresses(drawn.address.host, drawn.address.port)) {
          const exit = yield* decode(apiUrl.schema, each.value);

          expect(Exit.isSuccess(exit), `${each.name}: ${each.value}`).toBe(true);
        }

        for (const each of badAddresses(drawn.address.host, marker)) {
          const exit = yield* decode(apiUrl.schema, each.value);

          expect(Exit.isFailure(exit), `${each.name}: refused`).toBe(true);
          expect(
            showsAny([refusal(exit)], [marker, each.value]),
            `${each.name}: the message holds no part of the text`,
          ).toEqual([]);
        }

        expect(pollInterval.name).toBe("github.poll-interval");
        expect(Option.getOrUndefined(pollInterval.default)).toBe("30 seconds");
        expect(pollInterval.description?.length ?? 0, "a description").toBeGreaterThan(0);

        const length = `${drawn.amount} ${drawn.unit}`;

        expect(Exit.isSuccess(yield* decode(pollInterval.schema, length)), length).toBe(true);

        // (ticket 2733) a length of time above zero: zero, a negative length and Infinity are refused.
        for (const bad of [
          "ten",
          marker,
          "",
          `${drawn.amount} parsecs`,
          "0 seconds",
          `-${length}`,
          "Infinity",
        ]) {
          const exit = yield* decode(pollInterval.schema, bad);

          expect(Exit.isFailure(exit), `refuses ${bad}`).toBe(true);
          expect(
            showsAny([refusal(exit)], [marker]),
            "the message holds no part of the text",
          ).toEqual([]);
        }

        expect(redirects.name).toBe("github.redirects");
        expect(Option.getOrUndefined(redirects.default)).toBe(20);
        expect(redirects.description?.length ?? 0, "a description").toBeGreaterThan(0);

        for (const good of [0, 20, drawn.redirects]) {
          expect(Exit.isSuccess(yield* decode(redirects.schema, good)), `takes ${good}`).toBe(true);
        }

        for (const bad of [-1, 21, drawn.beyond, drawn.redirects + 0.5, "20", Number.NaN]) {
          expect(
            Exit.isFailure(yield* decode(redirects.schema, bad)),
            `refuses ${String(bad)}`,
          ).toBe(true);
        }

        expect(longestWait.name).toBe("github.longest-wait");
        expect(Option.getOrUndefined(longestWait.default)).toBe("15 minutes");
        expect(longestWait.description?.length ?? 0, "a description").toBeGreaterThan(0);

        // (ag) the texts a longest wait takes: the default, never waiting, whole and part amounts, and a drawn length.
        for (const good of [
          "15 minutes",
          "0 seconds",
          "90 seconds",
          "1.5 minutes",
          "1 hour",
          length,
        ]) {
          expect(Exit.isSuccess(yield* decode(longestWait.schema, good)), `takes ${good}`).toBe(
            true,
          );
        }

        // (ag) the texts it refuses: a negative length, Infinity either way, no length, a bare number, words, and the marker.
        // (ticket 2733) and zero written any way but a whole zero, a fraction of a nano, and more than 15 digits.
        for (const bad of [
          "0.4 nanos",
          "-0 seconds",
          "0.0 seconds",
          "1.5 nanos",
          `${"1".repeat(16)} seconds`,
          "-5 seconds",
          `-${length}`,
          "Infinity",
          "-Infinity",
          "soon",
          "",
          "15",
          "fifteen minutes",
          marker,
        ]) {
          const exit = yield* decode(longestWait.schema, bad);

          expect(Exit.isFailure(exit), `refuses ${bad}`).toBe(true);
          expect(
            showsAny([refusal(exit)], [marker]),
            "the message holds no part of the text",
          ).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: 200 } },
  );
});

const ROOT = "/work";

const group = SettingGroup.make("demo", ...GitHubSettings.all);

/** The group's start on files and an environment held in memory. */
const started = (
  files: Readonly<Record<string, string>>,
  env: Readonly<Record<string, string>>,
) => {
  const text = (path: string) => files[path];

  const disk = FileSystem.makeNoop({
    exists: (path) => Effect.succeed(text(path) !== undefined),
    readFileString: (path) => {
      const found = text(path);

      return found === undefined
        ? FileSystem.makeNoop({}).readFileString(path)
        : Effect.succeed(found);
    },
    readFile: (path) => {
      const found = text(path);

      return found === undefined
        ? FileSystem.makeNoop({}).readFile(path)
        : Effect.succeed(new TextEncoder().encode(found));
    },
  });

  return group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: ROOT }).pipe(
        Layer.provideMerge(Layer.merge(Layer.succeed(FileSystem.FileSystem)(disk), Path.layer)),
        Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...env } }))),
      ),
    ),
    Effect.exit,
  );
};

const REPO_FILE = `${ROOT}/.demo/demo.toml`;

const drawn2 = Arbitrary.all({
  address: addresses,
  pad: between(0, 20),
  marker: word,
});

// S2. Plant: declare `apiUrl` with a plain `Schema.String` (the `http:` file starts); let the file win over the environment; drop the default;
// leave `longestWait` out of `all` (the defaults hold no longest wait); (ticket 1958) leave `webUrl` out of `all` (the defaults
// hold no web address).
describe("S2, the start", () => {
  it.effect.prop(
    "a group of the settings starts with their defaults; a value in the repo file is read, the environment variable wins over it, and a file value the check refuses stops the start naming that file and line",
    { drawn: drawn2 },
    ({ drawn }) =>
      Effect.gen(function* () {
        const comments = Array.from({ length: drawn.pad }, (_, n) => `# note ${n}`);
        const fileText = (value: string) =>
          `${[...comments, "[github]", `api-url = "${value}"`].join("\n")}\n`;

        const defaults = yield* started({}, {});

        expect(Exit.isSuccess(defaults), "starts with nothing set").toBe(true);

        if (Exit.isSuccess(defaults)) {
          expect(defaults.value.apiUrl).toBe("https://api.github.com");
          expect(defaults.value.webUrl).toBe("https://github.com");
          expect(defaults.value.pollInterval).toBe("30 seconds");
          expect(defaults.value.redirects).toBe(20);
          expect(defaults.value.longestWait).toBe("15 minutes");
        }

        const fromFile = `https://${drawn.address.host}/api/v3`;
        const fromEnv = `https://${drawn.address.other}`;

        const filed = yield* started({ [REPO_FILE]: fileText(fromFile) }, {});

        expect(Exit.isSuccess(filed) ? filed.value.apiUrl : undefined, "the repo file").toBe(
          fromFile,
        );

        const both = yield* started(
          { [REPO_FILE]: fileText(fromFile) },
          { DEMO_GITHUB_API_URL: fromEnv },
        );

        expect(Exit.isSuccess(both) ? both.value.apiUrl : undefined, "the variable wins").toBe(
          fromEnv,
        );

        const unsafe = yield* started(
          { [REPO_FILE]: fileText(`http://${drawn.address.host}`) },
          {},
        );

        expect(Exit.isFailure(unsafe), "an http address stops the start").toBe(true);

        if (Exit.isFailure(unsafe)) {
          const error = Option.getOrUndefined(Cause.findErrorOption(unsafe.cause));

          expect(unsafe.cause.reasons, "one error, no defect beside it").toHaveLength(1);
          assert.isTrue(Schema.is(SettingGroup.SettingsError)(error));

          if (Schema.is(SettingGroup.SettingsError)(error)) {
            expect(error.reason).toBe("invalid");
            expect(error.place?._tag, "points at the repo file").toBe("repo");
            expect(error.place, "at the line of the key").toMatchObject({
              path: ".demo/demo.toml",
              line: drawn.pad + 2,
            });
          }
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});

// ---- G1 and G2 (ticket 2733): poll-interval and longest-wait against config's one rule for a length of time

const UNITS = ["nano", "micro", "milli", "second", "minute", "hour", "day", "week"] as const;

/** A class of text, as the plan names it, and whether `github.longest-wait` takes it. */
type Class = "u" | "d" | "z" | "g" | "i" | "n" | "o" | "w" | "m" | "q";

interface Case {
  readonly id: Class;
  readonly text: string;
}

const drawnLength = Arbitrary.all({
  amount: between(1, 100000),
  digit: between(1, 9),
  unit: between(0, UNITS.length - 1),
  plural: between(0, 1),
  zeros: between(1, 4),
});

type DrawnLength = typeof drawnLength extends Arbitrary.Arbitrary<infer A> ? A : never;

/** Every class from one draw, never the cross product. */
const lengths = ({ amount, digit, unit, plural, zeros }: DrawnLength): ReadonlyArray<Case> => {
  const one = UNITS[unit] ?? "second";
  const s = plural === 1 ? "s" : "";
  const zero = "0".repeat(zeros);

  return [
    // (u) a whole amount above zero in every unit, singular and plural.
    ...UNITS.flatMap((each): ReadonlyArray<Case> => [
      { id: "u", text: `${amount} ${each}` },
      { id: "u", text: `${amount} ${each}s` },
    ]),
    // (d) fractions with one to three places, and a small one.
    { id: "d", text: `${amount}.${digit} ${one === "nano" ? "second" : one}${s}` },
    { id: "d", text: `${amount}.${digit}${digit}${digit} minutes` },
    { id: "d", text: `0.00${digit} seconds` },
    // (z) zero, as a fraction or signed: no setting here takes it.
    { id: "z", text: `0.0 ${one}${s}` },
    { id: "z", text: `-0 ${one}${s}` },
    // (g) a negative length.
    { id: "g", text: `-${amount} ${one}${s}` },
    { id: "g", text: "-5 seconds" },
    // (i) both infinities.
    { id: "i", text: "Infinity" },
    { id: "i", text: "-Infinity" },
    // (n) a fraction of a nano.
    { id: "n", text: `${amount}.${digit} nanos` },
    { id: "n", text: "1.5 nanos" },
    // (o) more than 15 digits from the first nonzero one, and 310 digits of nanos.
    { id: "o", text: `${amount}${"0".repeat(15)} seconds` },
    { id: "o", text: `${digit}${"0".repeat(309)} nanos` },
    // (w) a whole zero with a unit: never wait, for longest-wait only.
    ...UNITS.map((each): Case => ({ id: "w", text: `${zero} ${each}${s}` })),
    { id: "w", text: "0 seconds" },
    { id: "w", text: `0   ${one}` },
    // (m) near misses of a whole zero, which Effect cannot read: text after the unit, a line break, a capital or unknown
    // unit, no space, text before the zero (ticket 2733, fix round 1).
    { id: "m", text: `0 ${one}${s} later` },
    { id: "m", text: `${zero} ${one}${s}x` },
    { id: "m", text: `0 ${one}${s}\n` },
    { id: "m", text: `0 ${one.toUpperCase()}${s}` },
    { id: "m", text: `0 fortnight${s}` },
    { id: "m", text: `0${one}${s}` },
    { id: "m", text: `x0 ${one}${s}` },
    { id: "m", text: `\n0 ${one}${s}` },
    { id: "m", text: ` ${zero} ${one}${s}` },
    // (q) texts Effect reads as zero only by rounding or sign.
    { id: "q", text: "0.4 nanos" },
    { id: "q", text: "0.0000000004 seconds" },
    { id: "q", text: "-0 seconds" },
    { id: "q", text: "-0.0 millis" },
    { id: "q", text: "0.0 seconds" },
  ];
};

/** The classes `github.longest-wait` takes; it refuses the rest. */
const WAITS: ReadonlySet<Class> = new Set(["u", "d", "w"]);

// (ticket 2770) Every setting of the package, api-url included, now has a JSON Schema form, so both laws write the group of all.
const pollGroup = SettingGroup.make("demo", ...GitHubSettings.all);

const waitGroup = pollGroup;

// G1. Plants: keep today's bare `makeFilter` over `Schema.DurationFromString`: `0 seconds`, a negative length and Infinity are
// taken, and `jsonSchema` throws, red; `Schema.String.check(Schema.isPattern(/^\d+ \w+$/u))`: `0 seconds` is taken, red.
it.effect.prop(
  "G1 poll-interval is config's duration text: github.poll-interval takes a generated text exactly when Setting.DurationText does; zero, a negative length and Infinity are refused by name; and the JSON Schema of a group of all the settings is written for both files",
  { drawn: drawnLength },
  ({ drawn }) =>
    Effect.sync(() => {
      const poll = Schema.is(GitHubSettings.pollInterval.schema);
      const config = Schema.is(Setting.DurationText);
      const reached = new Set<Class>();

      for (const one of lengths(drawn)) {
        expect(poll(one.text), `${one.id}: ${JSON.stringify(one.text)}`).toBe(config(one.text));
        reached.add(one.id);
      }

      expect(reached.size, "every class").toBe(10);

      for (const bad of ["0 seconds", `-${drawn.amount} seconds`, "Infinity"]) {
        expect(poll(bad), `refuses ${bad}`).toBe(false);
      }

      for (const file of ["repo", "user"] as const) {
        expect(
          () => SettingGroup.jsonSchema(pollGroup, file),
          `the ${file} file's schema`,
        ).not.toThrow();
      }
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// G2. Plants: keep today's filter over Effect's reading: `0.4 nanos` and `-0 seconds` are taken, and `jsonSchema` throws, red; drop
// the whole zero from the union: `0 seconds` is refused, (w) red; let the whole zero take a fraction, `^0+(?:\.\d+)?\s+...`:
// `0.4 nanos` is taken, (q) red. Fix round 1: drop the whole zero's `$`: `0 second later` is taken, (m) red; drop its `^`:
// `x0 second` is taken, (m) red.
it.effect.prop(
  "G2 longest-wait is zero or duration text: github.longest-wait takes a generated text exactly when it is a whole zero with a unit or Setting.DurationText takes it; zero by rounding or sign, a negative length and both infinities are refused by name; and the JSON Schema of a group of all the settings is written for both files",
  { drawn: drawnLength },
  ({ drawn }) =>
    Effect.sync(() => {
      const wait = Schema.is(GitHubSettings.longestWait.schema);
      const config = Schema.is(Setting.DurationText);
      const reached = new Set<Class>();

      for (const one of lengths(drawn)) {
        const label = `${one.id}: ${JSON.stringify(one.text)}`;

        expect(wait(one.text), label).toBe(WAITS.has(one.id));

        // Past a whole zero, longest-wait is config's rule exactly.
        if (one.id !== "w") {
          expect(wait(one.text), `${label}: as Setting.DurationText`).toBe(config(one.text));
        }

        reached.add(one.id);
      }

      expect(reached.size, "every class").toBe(10);

      for (const bad of [
        "0.4 nanos",
        "-0 seconds",
        `-${drawn.amount} minutes`,
        "Infinity",
        "-Infinity",
      ]) {
        expect(wait(bad), `refuses ${bad}`).toBe(false);
      }

      for (const file of ["repo", "user"] as const) {
        expect(
          () => SettingGroup.jsonSchema(waitGroup, file),
          `the ${file} file's schema`,
        ).not.toThrow();
      }
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// S3 (ticket 2733, fix round 1). Plant: drop longest-wait's `.annotate({ title, description })`: the message says "a valid value", red.
it.effect(
  "S3 scenario: a longest wait the check refuses names the rule: a group given 0.4 nanos for github.longest-wait in its repo file stops the start invalid at the key's line, saying it is not a length of time from 0 up and how to write one",
  () =>
    Effect.gen(function* () {
      const exit = yield* started({ [REPO_FILE]: '[github]\nlongest-wait = "0.4 nanos"\n' }, {});

      expect(Exit.isFailure(exit), "0.4 nanos stops the start").toBe(true);

      const error = Exit.isFailure(exit)
        ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        : undefined;

      assert.isTrue(Schema.is(SettingGroup.SettingsError)(error));

      if (Schema.is(SettingGroup.SettingsError)(error)) {
        expect(error.reason).toBe("invalid");
        expect(error.place, "at the line of the key").toMatchObject({
          path: ".demo/demo.toml",
          line: 2,
        });
        expect(error.message, "names the rule").toContain(
          "github.longest-wait is not a length of time from 0 up.",
        );
        expect(error.message, "says how to write one").toContain("0 seconds to never wait");
      }
    }),
);

// ---- A1 to A4 and S4 (ticket 2770): api-url is one pattern, so its rule has an exact JSON Schema form

const holdsAddress = Schema.is(GitHubSettings.apiUrl.schema);

it("GAM1 format: GitHub's API address check says the complete rule", () => {
  const result = Schema.decodeUnknownResult(GitHubSettings.apiUrl.schema)("http://example.test");

  expect(Result.isFailure(result)).toBe(true);

  if (Result.isFailure(result)) {
    const { issues } = SchemaIssue.makeFormatterStandardSchemaV1()(result.failure.issue);

    expect(issues.map((issue) => issue.message)).toEqual([
      "Expected an https address with no user, password, query or fragment, as https://api.github.com.",
    ]);
  }
});

const drawnAddress = Arbitrary.all({ address: addresses, marker: word, ip: octets });

// A1. Plants: the host as `[^/?#]+`: a user `@` is drawn, red; IPv4 as `\d{1,3}(\.\d{1,3}){3}`: `999...` fails to parse, red; the
// last label may be all digits: `x.5` fails to parse, red; `?` among the path characters, red; the port as `\d{1,6}`: a port
// past 65535 fails to parse, red.
it.effect(
  "A1 property: every address the pattern takes is safe: each text drawn from ApiUrl's own pattern parses as https with no user, password, query or fragment, on the host as written (lower-cased), and today's check takes it; an IPv4 host, a port, a path and a % escape are each reached",
  () =>
    Effect.gen(function* () {
      const texts = yield* Arbitrary.sampleEffect(Arbitrary.schema(GitHubSettings.ApiUrl), {
        count: 500,
        seed: SEED,
        size: 100,
      });
      const reached = { ipv4: false, port: false, path: false, escape: false };

      for (const text of texts) {
        const label = JSON.stringify(text);

        expect(holdsAddress(text), `${label}: the setting takes what its pattern draws`).toBe(true);
        expect(parsedRule(text), `${label}: the URL parser reads it as safe`).toBe(true);
        expect(parsedHost(text), `${label}: on the host as written`).toBe(writtenHost(text));

        const rest = text.slice("https://".length);

        reached.ipv4 ||= /^\d+\.\d+\.\d+\.\d+(?:[:/]|$)/u.test(rest);
        reached.port ||= /^[^/]*:/u.test(rest);
        reached.path ||= rest.includes("/");
        reached.escape ||= rest.includes("%");
      }

      expect(reached, "each part of the pattern is drawn").toEqual({
        ipv4: true,
        port: true,
        path: true,
        escape: true,
      });
    }),
);

// A2. Plants: drop the port branch: (l) refused, red; drop the IPv4 branch: (p)'s IPv4 host refused, red; the host as `[a-z0-9]`:
// (p)'s host in capitals refused, red.
it.effect.prop(
  "A2 property: the addresses it must take: GitHub's own, a drawn host with and without a slash, a path prefix and a port, a dotted IPv4 host, the edge ports, every path mark and an escape, a punycode label, capitals, a single label, dot segments and an empty segment are each taken",
  { drawn: drawnAddress },
  ({ drawn }) =>
    Effect.sync(() => {
      for (const each of [
        ...goodAddresses(drawn.address.host, drawn.address.port),
        ...moreAddresses(drawn.address.host, drawn.ip),
      ]) {
        expect(holdsAddress(each.value), `${each.name}: ${each.value}`).toBe(true);
      }
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// A3. Plants: the `i` flag on the pattern: `HTTPS://` is taken, red; `\s*` around the pattern: a leading space is taken, red; a host
// branch `\[[0-9A-Fa-f:.]+\]`: `[::1]` is taken, red; `_` among the label characters: `h_x` is taken, red.
it.effect.prop(
  "A3 property: the odd spellings are refused by name: each odd spelling the URL parser rewrites (scheme case, space, a tab, slashes, an empty user, IPv6, short or hex IPv4, odd ports, a space or bare % in the path, a host not in ASCII, a trailing dot, an underscore, an escaped host) passes today's check and is refused by api-url, with a message that holds no part of the text",
  { drawn: drawnAddress },
  ({ drawn }) =>
    Effect.gen(function* () {
      const marker = `qz9${drawn.marker.replace(/[^A-Za-z0-9]/gu, "")}`;

      for (const each of oddAddresses(drawn.address.host, drawn.marker)) {
        const label = `${each.name}: ${JSON.stringify(each.value)}`;

        expect(parsedRule(each.value), `${label}: today's check takes it`).toBe(true);

        const exit = yield* decode(GitHubSettings.apiUrl.schema, each.value);

        expect(Exit.isFailure(exit), `${label}: refused`).toBe(true);
        expect(
          showsAny([refusal(exit)], [marker, each.value]),
          `${label}: the message holds no part of it`,
        ).toEqual([]);
      }
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

const readJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

/** The schema text read back by Effect's own JSON Schema reader, with the patterns applied, as config's laws read it. */
const editorFor = (text: string): Schema.Codec<unknown, unknown> =>
  // SAFETY: a schema read back from JSON Schema decodes JSON values to JSON values and needs no service.
  SchemaRepresentation.fromJsonSchemaDocument(
    EffectJsonSchema.fromSchemaDraft2020_12(readJson(text)),
    {
      patterns: "apply",
    },
  ) as Schema.Codec<unknown, unknown>;

const editorAccepts = (editor: Schema.Codec<unknown, unknown>, value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(editor)(value, { onExcessProperty: "error" }));

// A4. Plants: keep today's bare `makeFilter`: `jsonSchema` throws, red; a loose pattern `^https:\/\/[^?#]*$` plus today's filter
// given `toJsonSchema: () => ({})`: written, but the editor takes `https://u@h.example`, red.
it.effect.prop(
  "A4 property: the package's group has a JSON Schema: for a group of all the settings, SettingGroup.jsonSchema is written for both files, and the editor read back from it takes a generated api-url exactly when the setting does, over the addresses it takes, the bad ones and the odd spellings",
  { drawn: drawnAddress },
  ({ drawn }) =>
    Effect.sync(() => {
      const group = SettingGroup.make("demo", ...GitHubSettings.all);
      const host = drawn.address.host;
      const texts = [
        ...goodAddresses(host, drawn.address.port),
        ...moreAddresses(host, drawn.ip),
        ...badAddresses(host, drawn.marker),
        ...oddAddresses(host, drawn.marker),
      ];

      for (const file of ["repo", "user"] as const) {
        const written = () => SettingGroup.jsonSchema(group, file);

        expect(written, `the ${file} file's schema`).not.toThrow();

        const editor = editorFor(written());

        for (const each of texts) {
          expect(
            editorAccepts(editor, { github: { "api-url": each.value } }),
            `${file}: ${each.name}: ${JSON.stringify(each.value)}`,
          ).toBe(holdsAddress(each.value));
        }
      }
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// S4. Plant: drop api-url's `.annotate({ title, description })`: the message says "is not a valid value", red.
it.effect.prop(
  "S4 scenario: a refused address names the rule: a group given http://<marker>.<host> for github.api-url in its repo file stops the start invalid at the key's line, saying it is not an https address and how to write one, with no part of the text",
  { drawn: drawnAddress },
  ({ drawn }) =>
    Effect.gen(function* () {
      const marker = `qz9${drawn.marker.replace(/[^A-Za-z0-9]/gu, "")}`;
      const exit = yield* started(
        { [REPO_FILE]: `[github]\napi-url = "http://${marker}.${drawn.address.host}"\n` },
        {},
      );

      expect(Exit.isFailure(exit), "an http address stops the start").toBe(true);

      const error = Exit.isFailure(exit)
        ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        : undefined;

      assert.isTrue(Schema.is(SettingGroup.SettingsError)(error));

      if (Schema.is(SettingGroup.SettingsError)(error)) {
        expect(error.reason).toBe("invalid");
        expect(error.place, "at the line of the key").toMatchObject({
          path: ".demo/demo.toml",
          line: 2,
        });
        expect(error.message, "names the rule").toContain(
          "github.api-url is not an https address.",
        );
        expect(error.message, "says how to write one").toContain(
          "no user, password, query or fragment",
        );
        expect(
          showsAny([error.message], [marker]),
          "the message holds no part of the text",
        ).toEqual([]);
      }
    }),
  { arbitrary: { seed: SEED, runs: 20 } },
);

// ---- W1 (ticket 1958): web-url, where GitHub's web pages answer, for the device flow

// W1, S1's web-url half. Plant: `Schema.URLFromString` as the check (a user, a query and the odd spellings are taken); allow
// `http:` (m's http case is taken); put the text into the message (the marker shows); leave the description out; default to
// another text; leave the JSON Schema form out (the editor takes a bad address).
it.effect.prop(
  "W1 property: web-url is github.web-url, defaults to https://github.com, has a description, takes exactly the texts api-url takes over the good, more, bad and odd addresses and over api-url's own drawn texts, refuses with a message that holds no part of the text, and has a JSON Schema form the editor reads back exactly",
  { drawn: drawnAddress },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { webUrl } = GitHubSettings;
      const holdsWebAddress = Schema.is(webUrl.schema);
      const marker = `qz9${drawn.marker.replace(/[^A-Za-z0-9]/gu, "")}`;
      const host = drawn.address.host;
      const texts = [
        ...goodAddresses(host, drawn.address.port),
        ...moreAddresses(host, drawn.ip),
        ...badAddresses(host, drawn.marker),
        ...oddAddresses(host, drawn.marker),
        { name: "the web default", value: "https://github.com" },
      ];
      const sampled = yield* Arbitrary.sampleEffect(Arbitrary.schema(GitHubSettings.ApiUrl), {
        count: 20,
        seed: SEED,
        size: 100,
      });

      expect(webUrl.name).toBe("github.web-url");
      expect(Option.getOrUndefined(webUrl.default)).toBe("https://github.com");
      expect(webUrl.description?.length ?? 0, "a description").toBeGreaterThan(0);

      for (const each of [...texts, ...sampled.map((value) => ({ name: "drawn", value }))]) {
        const label = `${each.name}: ${JSON.stringify(each.value)}`;
        const exit = yield* decode(webUrl.schema, each.value);

        expect(Exit.isSuccess(exit), label).toBe(holdsAddress(each.value));
        expect(
          showsAny([refusal(exit)], [marker, each.value]),
          `${label}: the message holds no part of the text`,
        ).toEqual([]);
      }

      const group = SettingGroup.make("demo", ...GitHubSettings.all);
      const editor = editorFor(SettingGroup.jsonSchema(group, "repo"));

      for (const each of texts) {
        expect(
          editorAccepts(editor, { github: { "web-url": each.value } }),
          `the editor: ${each.name}: ${JSON.stringify(each.value)}`,
        ).toBe(holdsWebAddress(each.value));
      }
    }),
  { arbitrary: { seed: SEED, runs: 100 } },
);

// R11 (ticket 1947). Plants: leave remembered-answers out of `all` (every row reads undefined); drop the check, `Schema.Number`
// (the refusals start); change the default (the empty start reads it) or the name (the file and environment rows read 500).
it.effect.prop(
  "R11 github.remembered-answers is read through the real settings group: default 500, a whole number from 0 up from a file or the environment, the environment over the file, and each other value refused at its place",
  {
    draw: Arbitrary.all({ positive: between(1, 100000), pad: between(0, 10), marker: word }),
  },
  ({ draw }) =>
    Effect.gen(function* () {
      const file = (value: string) => ({
        [REPO_FILE]: `${"# note\n".repeat(draw.pad)}[github]\nremembered-answers = ${value}\n`,
      });
      const remembered = (exit: Exit.Exit<unknown, unknown>) => {
        const value = Exit.isSuccess(exit) ? exit.value : undefined;

        return Predicate.hasProperty(value, "rememberedAnswers")
          ? value.rememberedAnswers
          : undefined;
      };
      const env = (value: string) => ({ DEMO_GITHUB_REMEMBERED_ANSWERS: value });

      expect(remembered(yield* started({}, {})), "the default").toBe(500);
      expect(remembered(yield* started(file(String(draw.positive)), {}))).toBe(draw.positive);
      expect(remembered(yield* started({}, env(String(draw.positive))))).toBe(draw.positive);
      expect(remembered(yield* started({}, env("0")))).toBe(0);
      expect(
        remembered(yield* started(file(String(draw.positive)), env("0"))),
        "the environment over the file",
      ).toBe(0);

      const editors = (["repo", "user"] as const).map((kind) =>
        editorFor(SettingGroup.jsonSchema(group, kind)),
      );

      for (const [value, accepted] of [
        [0, true],
        [draw.positive, true],
        [Number.MAX_SAFE_INTEGER, true],
        [-1, false],
        [-draw.positive, false],
        [1.5, false],
        [draw.positive + 0.5, false],
        [2 ** 53, false],
        ["many", false],
        [draw.marker, false],
      ] as const) {
        const exit = yield* started(file(JSON.stringify(value)), {});

        expect(Exit.isSuccess(exit), `file: ${value}`).toBe(accepted);

        if (Exit.isFailure(exit)) {
          expect(Option.getOrUndefined(Cause.findErrorOption(exit.cause))).toMatchObject({
            reason: "invalid",
            place: { _tag: "repo", path: ".demo/demo.toml", line: draw.pad + 2 },
          });
        }

        if (typeof value === "number") {
          expect(Exit.isSuccess(yield* started({}, env(String(value)))), `env: ${value}`).toBe(
            accepted,
          );
        }

        for (const editor of editors) {
          expect(
            editorAccepts(editor, { github: { "remembered-answers": value } }),
            String(value),
          ).toBe(accepted);
        }
      }

      expect(Exit.isSuccess(yield* started({}, env("many"))), "env: many").toBe(false);
    }),
  { arbitrary: { seed: SEED, runs: 30 } },
);
