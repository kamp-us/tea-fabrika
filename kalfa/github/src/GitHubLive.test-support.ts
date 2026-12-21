// What the laws of the live Layer share: the generators, and the helpers that build a reply, the settings and a request. The stand-in for
// `fetch` is in GitHubLive.test.ts, since it makes Promises. Each law applies, to each value it draws, one made from it for every class of odd value, so every case a law must reach is
// in every run and no run can pass on less.
import { SettingGroup } from "@kalfa/config";
import {
  Arbitrary,
  Array as Arr,
  ConfigProvider,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
} from "effect";

import { between, word } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import * as Settings from "./Settings.ts";

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

/** A reply of the kind GitHub sends: a text body, a status, and a media type. */
export const reply = (
  body: BodyInit | null,
  status = 200,
  headers: HeadersInit = { "content-type": "application/json; charset=utf-8" },
): Response => new Response(body, { status, headers });

/**
 * The settings values the Layer reads, made through the settings' own Schemas, so only a value that passed reaches it. The longest
 * wait is `0 seconds` unless given, so a law that is not about waiting sees a rate limit fail at once, as it did before 1949.
 */
export const liveSettings = (options: {
  readonly apiUrl?: string;
  readonly webUrl?: string;
  readonly redirects?: number;
  readonly longestWait?: string;
}): Settings.Values => ({
  apiUrl: Schema.decodeUnknownSync(Settings.ApiUrl)(options.apiUrl ?? "https://api.github.com"),
  webUrl: Schema.decodeUnknownSync(Settings.WebUrl)(options.webUrl ?? "https://github.com"),
  pollInterval: Schema.decodeUnknownSync(Settings.PollInterval)("30 seconds"),
  redirects: Schema.decodeUnknownSync(Settings.Redirects)(options.redirects ?? 20),
  longestWait: Schema.decodeUnknownSync(Settings.LongestWait)(options.longestWait ?? "0 seconds"),
  rememberedAnswers: Option.getOrThrow(Settings.rememberedAnswers.default),
});

/** The package's settings as the real settings group starts them, from an environment held in memory and no settings file. */
export const githubGroupSettings = (
  env: Readonly<Record<string, string>> = {},
): Effect.Effect<SettingGroup.Values<typeof Settings.all>, SettingGroup.SettingsError> => {
  const group = SettingGroup.make("demo", ...Settings.all);

  return group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "1.0.0", repo: "/work" }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(FileSystem.FileSystem)(FileSystem.makeNoop({})),
            Path.layer,
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...env } })),
          ),
        ),
      ),
    ),
  );
};

/** A request the service is handed by hand, as `call` would build it. */
export const makeRequest = (parts: {
  readonly method: GitHub.Method;
  readonly path: string;
  readonly query?: GitHub.Request["query"];
  readonly body?: GitHub.Request["body"];
  readonly auth: GitHub.Auth;
  readonly accept?: string;
  readonly route?: GitHub.RouteName;
}): GitHub.Request => ({
  route: parts.route ?? "GET /repos/{owner}/{repo}",
  method: parts.method,
  path: parts.path,
  params: {},
  query: parts.query ?? {},
  auth: parts.auth,
  ...(parts.body === undefined ? {} : { body: parts.body }),
  ...(parts.accept === undefined ? {} : { accept: parts.accept }),
});

/** `send` on the service. */
export const send = (request: GitHub.Request) =>
  GitHub.GitHub.use((service) => service.send(request));

// ---- hosts and addresses

const LABEL_HEADS = ["a", "b", "h", "k", "q", "x"] as const;

const LABEL_BODY = ["a", "c", "0", "7", "-", "m"] as const;

const LABEL_TAILS = ["e", "n", "3", "z"] as const;

/** A host label: it starts and ends with a letter or a digit, so it is one a URL keeps as it was written. */
const label: Arbitrary.Arbitrary<string> = Arbitrary.all({
  head: pick(LABEL_HEADS),
  body: Arbitrary.array(pick(LABEL_BODY), { maxLength: 5 }),
  tail: pick(LABEL_TAILS),
}).pipe(Arbitrary.map(({ head, body, tail }) => `${head}${body.join("")}${tail}`));

/** A host that is none of GitHub's, in the lower case a URL writes it. */
export const host: Arbitrary.Arbitrary<string> = Arbitrary.all({
  one: label,
  two: label,
  tld: pick(["test", "example", "invalid"]),
}).pipe(Arbitrary.map(({ one, two, tld }) => `${one}.${two}.${tld}`));

/**
 * What the laws of the live Layer draw for an address: its host and port, another host (one label longer, so never the same), and
 * another port (above the first, so never the same).
 */
export const addresses = Arbitrary.all({
  host,
  other: host.pipe(Arbitrary.map((each) => `far.${each}`)),
  port: between(1025, 30000),
  otherPort: between(30001, 60000),
  marker: word,
});

/** An address class: its text, and where it is accepted. */
interface Address {
  readonly name: string;
  readonly value: string;
}

/**
 * The addresses a setting takes: (k) GitHub's own and a generated host, each with and without a trailing `/`; (l) a path prefix,
 * with and without a trailing `/`, and a port.
 */
export const goodAddresses = (host: string, port: number): ReadonlyArray<Address> => [
  { name: "k: GitHub's own", value: "https://api.github.com" },
  { name: "k: GitHub's own, a trailing slash", value: "https://api.github.com/" },
  { name: "k: a host", value: `https://${host}` },
  { name: "k: a host, a trailing slash", value: `https://${host}/` },
  { name: "l: a path prefix", value: `https://${host}/api/v3` },
  { name: "l: a path prefix, a trailing slash", value: `https://${host}/api/v3/` },
  { name: "l: a port", value: `https://${host}:${port}` },
  { name: "l: a port and a prefix", value: `https://${host}:${port}/api/v3` },
  { name: "l: a port and a prefix, a trailing slash", value: `https://${host}:${port}/api/v3/` },
];

/**
 * The addresses a setting refuses, each kind (m) passing the checks before its own: the user, the query and the fragment are
 * `https:` addresses that parse. `marker` is in each, so a message that shows any part of the text is seen.
 */
export const badAddresses = (host: string, drawn: string): ReadonlyArray<Address> => {
  // Letters and digits only, so the marker is a user, a query or a fragment where it is put, and never a path or a host of its own.
  const marker = `qz9${drawn.replace(/[^A-Za-z0-9]/gu, "")}`;

  return [
    { name: "m: http", value: `http://${marker}.${host}` },
    { name: "m: ftp", value: `ftp://${marker}.${host}` },
    { name: "m: no scheme", value: `${marker}.${host}` },
    { name: "m: no URL", value: `not an address ${marker}` },
    { name: "m: empty", value: "" },
    { name: "m: a user", value: `https://${marker}@${host}` },
    { name: "m: a user and a password", value: `https://user:${marker}@${host}` },
    { name: "m: a password alone", value: `https://:${marker}@${host}` },
    { name: "m: a query", value: `https://${host}/api/v3?${marker}=1` },
    { name: "m: a query on the root", value: `https://${host}?${marker}` },
    { name: "m: a fragment", value: `https://${host}/api/v3#${marker}` },
  ];
};

/**
 * The rule in the URL parser's own words (ticket 2770, today's check before it): no `?` or `#`, and the text parses as `https:` with
 * no user or password. The parser is the one `fetch` uses, so it is the oracle of what the token would be sent to.
 */
export const parsedRule = (text: string): boolean =>
  !text.includes("?") &&
  !text.includes("#") &&
  Option.match(Schema.decodeUnknownOption(Schema.URLFromString)(text), {
    onNone: () => false,
    onSome: (url) => url.protocol === "https:" && url.username === "" && url.password === "",
  });

/** The host as the text writes it, between `https://` and the port or path, lower-cased as a URL keeps it. */
export const writtenHost = (text: string): string =>
  (/^https:\/\/([^/:]*)/u.exec(text)?.[1] ?? "").toLowerCase();

/** The host the URL parser reads from the text, or nothing when it does not parse. */
export const parsedHost = (text: string): string | undefined =>
  Option.getOrUndefined(
    Option.map(Schema.decodeUnknownOption(Schema.URLFromString)(text), (url) => url.hostname),
  );

/** Four octets for a dotted IPv4 host, each from 0 to 255. */
export const octets = Arbitrary.array(between(0, 255), { minLength: 4, maxLength: 4 });

/**
 * (p) More addresses the setting takes (ticket 2770): a dotted IPv4 host, the edge ports, every path character and a `%` escape,
 * a punycode label, the host in capitals, a single label, dot segments and an empty segment.
 */
export const moreAddresses = (host: string, ip: ReadonlyArray<number>): ReadonlyArray<Address> => {
  const dotted = ip.join(".");

  return [
    { name: "p: an IPv4 host", value: `https://${dotted}` },
    { name: "p: an IPv4 host, a port and a prefix", value: `https://${dotted}:8443/api/v3` },
    { name: "p: the lowest port", value: `https://${host}:1` },
    { name: "p: https's own port", value: `https://${host}:443/api/v3` },
    { name: "p: the highest port", value: `https://${host}:65535/` },
    { name: "p: an escaped slash", value: `https://${host}/api%2Fv3` },
    { name: "p: every other path mark", value: `https://${host}/a:@!$&'()*+,;=~-._b` },
    { name: "p: a punycode label", value: `https://xn--bcher-kva.${host}` },
    { name: "p: the host in capitals", value: `https://${host.toUpperCase()}/api/v3` },
    { name: "p: a single label", value: "https://localhost:8443" },
    { name: "p: dot segments", value: `https://${host}/api/../v3` },
    { name: "p: an empty segment", value: `https://${host}//x` },
  ];
};

/**
 * (e) Odd spellings today's check took, since the URL parser rewrites them, and the setting refuses (ticket 2770): a scheme not in
 * lower case, space around or a tab inside, slashes missing or turned, an empty user or password, a bare IPv6 host, an IPv4 address
 * written short, in hex or with a leading zero, port 0, a port with a leading zero, an empty port, a space or a bare `%` in the path,
 * a host not in ASCII, a trailing dot, an underscore and an escape in the host. `marker` is in each, so a message that shows any part
 * of the text is seen.
 */
export const oddAddresses = (host: string, drawn: string): ReadonlyArray<Address> => {
  const marker = `qz9${drawn.replace(/[^A-Za-z0-9]/gu, "")}`;

  return [
    { name: "e: the scheme in capitals", value: `HTTPS://${marker}.${host}` },
    { name: "e: the scheme capitalized", value: `Https://${host}/${marker}` },
    { name: "e: a leading space", value: ` https://${host}/${marker}` },
    { name: "e: a trailing space", value: `https://${host}/${marker} ` },
    { name: "e: a tab inside", value: `https://${host}/a\t${marker}` },
    { name: "e: no slashes", value: `https:${marker}.${host}` },
    { name: "e: one slash", value: `https:/${marker}.${host}` },
    { name: "e: three slashes", value: `https:///${marker}.${host}` },
    { name: "e: backslashes", value: `https:\\\\${marker}.${host}` },
    { name: "e: a backslash in the path", value: `https://${host}\\${marker}` },
    { name: "e: an empty user", value: `https://@${marker}.${host}` },
    { name: "e: an empty user and password", value: `https://:@${marker}.${host}` },
    { name: "e: a bare IPv6 host", value: `https://[::1]/${marker}` },
    { name: "e: a bare IPv6 host and a port", value: `https://[::1]:8443/${marker}` },
    { name: "e: an IPv4 address written short", value: `https://127.1/${marker}` },
    { name: "e: an IPv4 address in hex", value: `https://0x7f.1/${marker}` },
    { name: "e: three parts", value: `https://1.2.3/${marker}` },
    { name: "e: an octet with a leading zero", value: `https://010.0.0.1/${marker}` },
    { name: "e: port 0", value: `https://${host}:0/${marker}` },
    { name: "e: a port with a leading zero", value: `https://${host}:08443/${marker}` },
    { name: "e: an empty port", value: `https://${host}:/${marker}` },
    { name: "e: a space in the path", value: `https://${host}/${marker} b` },
    { name: "e: a bare percent", value: `https://${host}/${marker}%zz` },
    { name: "e: a host not in ASCII", value: `https://bücher.${host}/${marker}` },
    { name: "e: a trailing dot", value: `https://${host}./${marker}` },
    { name: "e: an underscore in the host", value: `https://h_x.${host}/${marker}` },
    { name: "e: an escape in the host", value: `https://%61pi.${host}/${marker}` },
  ];
};

// ---- queries and bodies

/** Marks a URL treats as its own, in a query's keys and values. */
const MARKS = ["&", "=", "+", "#", "%", "?", " ", "/", "é", "ş", "设", "😀", "%20", "a b"] as const;

/** A text for a query: a word with marks of a URL in it. */
export const queryText: Arbitrary.Arbitrary<string> = Arbitrary.all({
  base: word,
  marks: Arbitrary.array(pick(MARKS), { minLength: 1, maxLength: 3 }),
}).pipe(Arbitrary.map(({ base, marks }) => `${base}${marks.join("")}${base}`));

/** What a query value is: a text, a number, a boolean, or a list of them. */
type QueryValue = GitHub.QueryValue;

/** A query for each class: (n) texts with marks of a URL; (o) lists, empty, one item and many, numbers and booleans, none at all. */
export const queryClasses = (
  one: string,
  two: string,
  count: number,
): ReadonlyArray<{
  readonly name: string;
  readonly query: Readonly<Record<string, QueryValue>>;
}> => [
  { name: "o: no query", query: {} },
  { name: "n: marks in a value", query: { q: one } },
  { name: "n: marks in a key and a value", query: { [one]: two } },
  { name: "n: two keys", query: { per_page: count, [two]: one } },
  {
    name: "o: a number and a boolean",
    query: { per_page: count, page: 0 - count, draft: count % 2 === 0 },
  },
  { name: "o: an empty list", query: { exclude: [] } },
  { name: "o: a list of one", query: { exclude: [one] } },
  { name: "o: a list of many", query: { exclude: [one, two, `${count}`, one] } },
  { name: "o: a list of mixed values", query: { owner: [one, count, count % 2 === 0] } },
  { name: "o: an empty list and a text", query: { exclude: [], q: two } },
];

/**
 * The text a query is written as: each key and value as `URLSearchParams` writes them, a list as its key with `[]` after it, once
 * per item, and an empty list as nothing. The `[]` form is the one GitHub's own description writes in its examples
 * (`cwes[]=79&cwes[]=284&cwes[]=22`, `@octokit/openapi-types` 29.0.1, `types.d.ts:92277`); a bare key given twice GitHub reads as
 * its last value only.
 */
export const queryString = (query: Readonly<Record<string, QueryValue>>): string => {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const each of value) {
        params.append(`${key}[]`, String(each));
      }
    } else {
      params.append(key, String(value));
    }
  }

  return params.toString();
};

/** A JSON body of each kind: an object with nested lists and objects, a list, texts with marks. */
export const bodyClasses = (
  one: string,
  count: number,
): ReadonlyArray<{ readonly name: string; readonly body: Schema.Json }> => [
  { name: "an object", body: { title: one, number: count, done: false } },
  { name: "a nested object", body: { a: { b: [one, { c: count }], d: null }, e: [] } },
  { name: "a list", body: [one, count, true, null] },
  { name: "a text with marks", body: { text: `${one}"\\\n\t😀` } },
];

// ---- tokens

/**
 * GitHub's token shapes, and RFC 6750's `token68` text: `ghp_`, `github_pat_`, `ghs_` and `gho_` with generated bodies, a JWT
 * of three base64url parts, and random `token68` text. `marker` is in each, so a place that shows any part of it is seen.
 */
export const goodTokens = (
  marker: string,
  length: number,
): ReadonlyArray<{ readonly name: string; readonly token: string }> => {
  const body = `zq${length.toString(36)}${marker.replace(/[^A-Za-z0-9]/gu, "")}`;

  return [
    { name: "p: ghp_", token: `ghp_${body}` },
    { name: "p: github_pat_", token: `github_pat_${body}_${body}` },
    { name: "p: ghs_", token: `ghs_${body}` },
    { name: "p: gho_", token: `gho_${body}` },
    {
      name: "p: a JWT",
      token: `${btoa(`{"alg":"${body}"}`).replace(/=+$/u, "")}.${btoa(`{"sub":"${body}"}`).replace(/=+$/u, "")}.${body}`,
    },
    { name: "p: token68 text with padding", token: `${body}-._~+/=` },
  ];
};

/**
 * A token a header cannot carry (q): with CR, LF, NUL, a space, a tab, letters past Latin-1 and `=` in the middle, and the empty
 * text. A token that is not `token68` is refused whole, so each holds `marker` as well.
 */
export const badTokens = (
  marker: string,
): ReadonlyArray<{ readonly name: string; readonly token: string }> => {
  const body = `zq${marker.replace(/[^A-Za-z0-9]/gu, "")}`;

  return [
    { name: "q: a carriage return", token: `ghp_${body}\rx` },
    { name: "q: a line feed", token: `ghp_${body}\nx` },
    { name: "q: a trailing line feed", token: `ghp_${body}\n` },
    { name: "q: NUL", token: `ghp_${body}\u0000x` },
    { name: "q: a space", token: `ghp_${body} x` },
    { name: "q: a tab", token: `ghp_${body}\tx` },
    { name: "q: letters past Latin-1", token: `ghp_${body}设x` },
    { name: "q: = in the middle", token: `ghp_${body}=x` },
    { name: "q: empty", token: "" },
  ];
};

/** Whether a text is anywhere in `texts`. */
export const showsAny = (
  texts: ReadonlyArray<string>,
  forms: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  forms.filter((form) => form !== "" && texts.some((each) => each.includes(form)));

// ---- rate limits (ticket 2677)

/** What a rate-limit law draws: the clock in whole seconds, a wait in seconds, a word, and a count of calls left. */
export const limitDraws = Arbitrary.all({
  // Up to 2065: Effect reads an RFC 850 date's two-digit year as 1970 to 2069, so a later `now` could not be written that way.
  now: between(0, 3_000_000_000),
  wait: between(1, 86_400),
  marker: word,
  left: between(1, 4999),
});

/** One draw of `limitDraws`. */
type LimitDraw = typeof limitDraws extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One reply of a limit class: a name that says its class, and the status, headers and body text GitHub would send. */
export interface Limited {
  readonly name: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The headers every JSON reply of GitHub carries. */
const JSON_TYPE = { "content-type": "application/json; charset=utf-8" } as const;

/** GitHub's whole text for a secondary limit, as Octokit's tests and GitHub's docs quote it. */
const SECONDARY_TEXT =
  "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.";

/** GitHub's text for a spent primary limit: this client never reads it. */
const primaryText = (marker: string) => `API rate limit exceeded for installation ID ${marker}.`;

const said = (message: string) =>
  JSON.stringify({ message, documentation_url: "https://docs.github.com/rest" });

/** The headers of a spent primary limit, its reset `reset` epoch seconds. */
const spent = (reset: number) => ({
  "x-ratelimit-remaining": "0",
  "x-ratelimit-reset": String(reset),
});

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const LONG_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const two = (value: number) => String(value).padStart(2, "0");

/** An instant, as epoch seconds, in each of RFC 9110's three HTTP date forms, written by hand. */
const httpDates = (seconds: number) => {
  const date = new Date(seconds * 1000);
  const time = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
  const month = MONTHS[date.getUTCMonth()] ?? "Jan";
  const day = date.getUTCDate();

  return {
    imf: date.toUTCString(),
    rfc850: `${LONG_DAYS[date.getUTCDay()] ?? "Sunday"}, ${two(day)}-${month}-${two(date.getUTCFullYear() % 100)} ${time} GMT`,
    asctime: `${DAYS[date.getUTCDay()] ?? "Sun"} ${month} ${String(day).padStart(2, " ")} ${time} ${date.getUTCFullYear()}`,
  };
};

/**
 * (s) The limits GitHub sends, on 403 and 429 each where it applies, with the limit each is: primary by a spent limit, secondary
 * by GitHub's text (whole, and with `marker` around it), secondary by `retry-after` alone, and a bare 429 (empty, and JSON that
 * names no limit).
 */
export const limits = (
  draw: LimitDraw,
): ReadonlyArray<Limited & { readonly limit: "primary" | "secondary" }> => [
  ...[403, 429].flatMap((status) => [
    {
      name: `s: ${status}, primary, spent with a reset`,
      status,
      headers: { ...JSON_TYPE, ...spent(draw.now + draw.wait) },
      body: said(primaryText(draw.marker)),
      limit: "primary" as const,
    },
    {
      name: `s: ${status}, secondary by GitHub's text`,
      status,
      headers: JSON_TYPE,
      body: said(SECONDARY_TEXT),
      limit: "secondary" as const,
    },
    {
      name: `s: ${status}, secondary by the text with a word around it`,
      status,
      headers: JSON_TYPE,
      body: said(`${draw.marker} hit a secondary rate limit ${draw.marker}`),
      limit: "secondary" as const,
    },
    {
      name: `s: ${status}, secondary by retry-after alone`,
      status,
      headers: { ...JSON_TYPE, "retry-after": String(draw.wait) },
      body: JSON.stringify({ documentation_url: "https://docs.github.com/rest" }),
      limit: "secondary" as const,
    },
  ]),
  { name: "s: a bare 429, an empty body", status: 429, headers: {}, body: "", limit: "secondary" },
  {
    name: "s: a bare 429, JSON that names no limit",
    status: 429,
    headers: JSON_TYPE,
    body: said(draw.marker),
    limit: "secondary",
  },
];

/** (y) The resource GitHub names: each it names in its docs, a drawn word, none, and an empty header. */
export const resources = (
  marker: string,
): ReadonlyArray<{ readonly name: string; readonly header?: string }> => [
  ...["core", "search", "graphql", "integration_manifest", "code_search"].map((each) => ({
    name: `y: ${each}`,
    header: each,
  })),
  // A header value is Latin-1 at most, so the drawn word goes in as its percent-encoding.
  { name: "y: a drawn word", header: encodeURIComponent(marker) },
  { name: "y: absent" },
  { name: "y: empty", header: "" },
];

/** A class's reply, with the resource header set when the resource class sends one. */
export const withResource = (each: Limited, resource: { readonly header?: string }): Limited => ({
  ...each,
  headers:
    resource.header === undefined
      ? each.headers
      : { ...each.headers, "x-ratelimit-resource": resource.header },
});

/** One reply of (t) or (w): its class, headers and body on any 403 or 429, and the second `until` must be. */
interface Waited {
  readonly name: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly until: number;
}

/**
 * (t) The wait each limit gives, in the docs' order: `retry-after` in seconds and as each HTTP date form; the reset when spent;
 * the one-minute fallback; a reset and a `retry-after` date already past (the reply's own time); and the cases where both are
 * sent, for each limit.
 */
export const waits = ({ now, wait }: LimitDraw): ReadonlyArray<Waited> => {
  const later = httpDates(now + wait);
  const past = Math.max(0, now - wait);

  return [
    {
      name: "t: retry-after in seconds",
      headers: { "retry-after": String(wait) },
      body: "{}",
      until: now + wait,
    },
    {
      name: "t: retry-after as an IMF-fixdate",
      headers: { "retry-after": later.imf },
      body: "{}",
      until: now + wait,
    },
    {
      name: "t: retry-after as an RFC 850 date",
      headers: { "retry-after": later.rfc850 },
      body: "{}",
      until: now + wait,
    },
    {
      name: "t: retry-after as an asctime date",
      headers: { "retry-after": later.asctime },
      body: "{}",
      until: now + wait,
    },
    { name: "t: the reset when spent", headers: spent(now + wait), body: "{}", until: now + wait },
    {
      name: "t: the one-minute fallback",
      headers: {},
      body: said(SECONDARY_TEXT),
      until: now + 60,
    },
    { name: "t: a reset already past", headers: spent(past), body: "{}", until: now },
    {
      name: "t: a retry-after date already past",
      headers: { "retry-after": httpDates(past).imf },
      body: "{}",
      until: now,
    },
    {
      name: "t: primary with a reset and a retry-after: the reset",
      headers: { ...spent(now + wait), "retry-after": String(wait + 7) },
      body: "{}",
      until: now + wait,
    },
    {
      name: "t: primary, spent with no reset, a retry-after",
      headers: { "x-ratelimit-remaining": "0", "retry-after": String(wait) },
      body: "{}",
      until: now + wait,
    },
    {
      name: "t: secondary with both, spent: the retry-after",
      headers: { ...spent(now + wait + 7), "retry-after": String(wait) },
      body: said(SECONDARY_TEXT),
      until: now + wait,
    },
    {
      name: "t: secondary text, spent with a reset, no retry-after: the reset",
      headers: spent(now + wait),
      body: said(SECONDARY_TEXT),
      until: now + wait,
    },
  ];
};

/** Values a reset or a `retry-after` may hold that give no time: not a number, not whole, below zero, empty, past `DateTime`. */
const NO_TIME = ["soon", "1.5", "-5", "", "99999999999999999999", "0x10", "1e3"] as const;

/**
 * (w) Headers that make a reply a limit, then cannot give a time: a spent limit whose reset is missing or holds no time, and
 * GitHub's secondary text with a `retry-after` that holds no time. Each falls to the fallback, one minute.
 */
export const noTimes = ({ now }: LimitDraw): ReadonlyArray<Waited> => [
  {
    name: "w: spent, the reset missing",
    headers: { "x-ratelimit-remaining": "0" },
    body: "{}",
    until: now + 60,
  },
  ...NO_TIME.map((value) => ({
    name: `w: spent, the reset ${JSON.stringify(value)}`,
    headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": value },
    body: "{}",
    until: now + 60,
  })),
  ...NO_TIME.map((value) => ({
    name: `w: the secondary text, retry-after ${JSON.stringify(value)}`,
    headers: { "retry-after": value },
    body: said(SECONDARY_TEXT),
    until: now + 60,
  })),
];

/**
 * (x) Replies that are not a limit: a 403 with a drawn message and no spent header, or calls left; a 403 with the primary
 * limit's own text and no header; a 403 with a `retry-after` that holds no time; then every sign of a limit on statuses other
 * than 403 and 429.
 */
export const notLimits = (draw: LimitDraw): ReadonlyArray<Limited> => {
  const signs = {
    ...JSON_TYPE,
    ...spent(draw.now + draw.wait),
    "retry-after": "30",
  };

  return [
    { name: "x: 403, a drawn message", status: 403, headers: JSON_TYPE, body: said(draw.marker) },
    {
      name: "x: 403, calls left",
      status: 403,
      headers: {
        ...JSON_TYPE,
        "x-ratelimit-remaining": String(draw.left),
        "x-ratelimit-reset": String(draw.now),
      },
      body: said(draw.marker),
    },
    // Only the text "0" is a spent limit: each of these reads as zero by `Number`, and none is GitHub's "0". A value with a space
    // around "0" cannot be sent, since fetch's Headers trims it to "0".
    ...["", "00", "-0", "0.0", "0x0"].map((remaining) => ({
      name: `x: 403, remaining ${JSON.stringify(remaining)}, which is not "0"`,
      status: 403,
      headers: {
        ...JSON_TYPE,
        "x-ratelimit-remaining": remaining,
        "x-ratelimit-reset": String(draw.now + draw.wait),
      },
      body: said(draw.marker),
    })),
    {
      name: "x: 403, the primary limit's text alone",
      status: 403,
      headers: JSON_TYPE,
      body: said(primaryText(draw.marker)),
    },
    {
      name: "x: 403, a retry-after that holds no time",
      status: 403,
      headers: { ...JSON_TYPE, "retry-after": "soon" },
      body: said(draw.marker),
    },
    ...[200, 201, 401, 404, 422, 500, 502].map((status) => ({
      name: `x: ${status} with every sign of a limit`,
      status,
      headers: signs,
      body: said(SECONDARY_TEXT),
    })),
    // A 304 carries no body.
    { name: "x: 304 with every sign of a limit", status: 304, headers: signs, body: "" },
  ];
};

/** (z) GitHub's secondary text in odd case, inside a longer text, at the start and at the end: each a secondary limit on a 403. */
export const secondaryHits = (marker: string): ReadonlyArray<Limited> =>
  [
    `You have exceeded a SECONDARY RATE limit ${marker}`,
    `You have exceeded a Secondary Rate limit ${marker}`,
    `${marker} and then, after many calls, a secondary rate limit was hit, ${marker}`,
    `secondary rate limit ${marker}`,
    `${marker} hit the secondary rate`,
  ].map((message, index) => ({
    name: `z: a hit, form ${index + 1}`,
    status: 403,
    headers: JSON_TYPE,
    body: said(message),
  }));

/** (z) Near misses of the secondary text, on a 403 with no header: none is a limit. */
export const secondaryMisses = (marker: string): ReadonlyArray<Limited> => [
  ...["secondaryrate", "secondary-rate", "secondary rates", "a secondary ratelimit"].map(
    (text) => ({
      name: `z: a near miss, ${text}`,
      status: 403,
      headers: JSON_TYPE,
      body: said(`${marker} ${text} ${marker}`),
    }),
  ),
  {
    name: "z: the text in documentation_url, not in message",
    status: 403,
    headers: JSON_TYPE,
    body: JSON.stringify({
      message: marker,
      documentation_url: "https://docs.github.com/secondary rate limits",
    }),
  },
];

// ---- waiting out a rate limit (ticket 1949)

/** What a wait law draws: the clock in whole seconds, two waits in seconds, a longest wait in seconds, a word, and a page. */
export const waitDraws = Arbitrary.all({
  now: between(0, 3_000_000_000),
  wait: between(1, 86_400),
  other: between(1, 3600),
  longest: between(0, 3600),
  marker: word,
  left: between(1, 4999),
  pages: between(2, 4),
  page: between(1, 4),
});

/** One draw of `waitDraws`. */
type WaitDraw = typeof waitDraws extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One step of a script: the reply GitHub gives to one request, or an exchange that fails (the live client's only). */
export type Step = Limited | "fails";

/** How a case's call ends: the repository, a `GitHubError` of this reason, or a `RateLimited` read from one step's reply. */
export type Ending =
  | { readonly _tag: "Repo" }
  | {
      readonly _tag: "GitHubError";
      readonly reason: "ClientError" | "ServerError" | "Unavailable" | "Undecodable";
    }
  | {
      readonly _tag: "RateLimited";
      readonly limit: "primary" | "secondary";
      /** GitHub's time, in ms after the drawn now, with no margin. */
      readonly until: number;
      readonly resource?: string;
    };

/**
 * One case of a wait class: the replies in order, the longest wait (ms, or the setting's default when `undefined`), when each
 * request is sent (ms after the drawn now), and how the call ends. `liveOnly` marks a case the fake cannot make (a failed exchange,
 * a token no header carries); `token` is the call's own token, when the case gives one.
 */
export interface WaitCase {
  readonly name: string;
  readonly steps: ReadonlyArray<Step>;
  readonly longest: number | undefined;
  readonly sends: ReadonlyArray<number>;
  readonly ends: Ending;
  readonly liveOnly?: true;
  readonly token?: string;
}

/** The setting's default, 15 minutes, in ms. */
export const DEFAULT_LONGEST = 15 * 60 * 1000;

/** The longest wait as the setting's text: whole ms, so any edge can be written. */
export const longestText = (longest: number): `${number} millis` => `${longest} millis`;

/** The repository every case's call reads. */
export const REPO_ANSWER = { id: 1296269, full_name: "o/r", private: false } as const;

const answered: Limited = {
  name: "a 200",
  status: 200,
  headers: JSON_TYPE,
  body: JSON.stringify(REPO_ANSWER),
};

const notFound: Limited = {
  name: "a 404",
  status: 404,
  headers: JSON_TYPE,
  body: said("Not Found"),
};

/** A secondary limit by `retry-after` alone, in seconds, on a 403 or a 429. */
export const retryAfter = (seconds: number, status = 429): Limited => ({
  name: `${status}, retry-after ${seconds}`,
  status,
  headers: { ...JSON_TYPE, "retry-after": String(seconds) },
  body: "{}",
});

/** A spent primary limit, its reset at `reset` epoch seconds. */
const spentUntil = (reset: number): Limited => ({
  name: "403, spent",
  status: 403,
  headers: { ...JSON_TYPE, ...spent(reset) },
  body: "{}",
});

/** A bare 429: a secondary limit with no time, so its wait is the one-minute fallback. */
const bare: Limited = { name: "a bare 429", status: 429, headers: {}, body: "" };

/** Seconds from the reply to GitHub's time, for a class's limit: its header's wait, or the one-minute fallback. */
const untilOf = (each: Limited, wait: number): number =>
  each.headers["retry-after"] !== undefined || each.headers["x-ratelimit-reset"] !== undefined
    ? wait
    : 60;

const SECOND = 1000;

/** (aa) and (ab)'s first limits: each `limits` class with this wait, and a reset already past, with its limit and its wait. */
const firstLimits = (draw: WaitDraw, wait: number) => [
  ...limits({ ...draw, wait }).map((each) => ({
    reply: each,
    limit: each.limit,
    until: untilOf(each, wait),
  })),
  {
    reply: { ...spentUntil(Math.max(0, draw.now - draw.wait)), name: "403, a reset already past" },
    limit: "primary" as const,
    until: 0,
  },
];

/**
 * (aa) A limit, then an answer: each first limit, its wait within the longest wait, then a 200 with the repository, a 404, and a
 * failed exchange; at a drawn longest wait of 61 s or more (so the one-minute fallback fits) and at the setting's default.
 */
export const limitThenAnswer = (draw: WaitDraw): ReadonlyArray<WaitCase> =>
  [61 + draw.longest, undefined].flatMap((seconds) => {
    const longest = seconds === undefined ? undefined : seconds * SECOND;
    const room = (seconds ?? DEFAULT_LONGEST / SECOND) - 1;
    const wait = 1 + ((draw.wait - 1) % room);
    const at = seconds === undefined ? "the default" : `${seconds} s`;

    return firstLimits(draw, wait).flatMap((first) =>
      [
        { answer: answered, ends: { _tag: "Repo" } as const },
        { answer: notFound, ends: { _tag: "GitHubError", reason: "ClientError" } as const },
        {
          answer: "fails" as const,
          ends: { _tag: "GitHubError", reason: "Unavailable" } as const,
          liveOnly: true as const,
        },
      ].map((next) => ({
        name: `aa: ${first.reply.name}, then ${next.answer === "fails" ? "a failed exchange" : next.answer.name}, at ${at}`,
        steps: [first.reply, next.answer],
        longest,
        sends: [0, (first.until + 1) * SECOND],
        ends: next.ends,
        ...(next.liveOnly === undefined ? {} : { liveOnly: next.liveOnly }),
      })),
    );
  });

/** A case that gives up at its first limit, with the limit it fails with. */
const givesUp = (
  name: string,
  first: Limited,
  longest: number,
  limit: "primary" | "secondary",
  until: number,
  resource?: string,
): WaitCase => ({
  name,
  steps: [first, answered],
  longest,
  sends: [0],
  ends: {
    _tag: "RateLimited",
    limit,
    until: until * SECOND,
    ...(resource === undefined ? {} : { resource }),
  },
});

/**
 * (ab) Past the longest wait, so the call fails at once with the first limit: the wake 1 ms, 1 s and an hour past it; GitHub's
 * time within it and only the margin past it; a primary with its resource; and a longest wait of 0 with each first limit.
 */
export const pastTheLimit = (draw: WaitDraw): ReadonlyArray<WaitCase> => {
  const { wait, longest } = draw;
  const resourced: Limited = {
    ...spentUntil(draw.now + wait),
    headers: { ...spentUntil(draw.now + wait).headers, "x-ratelimit-resource": "core" },
  };

  return [
    givesUp("ab: the wake 1 ms past", retryAfter(wait), (wait + 1) * SECOND - 1, "secondary", wait),
    givesUp("ab: the wake 1 s past", retryAfter(wait), wait * SECOND, "secondary", wait),
    givesUp(
      "ab: the wake an hour past",
      retryAfter(longest + 3599),
      longest * SECOND,
      "secondary",
      longest + 3599,
    ),
    givesUp(
      "ab: GitHub's time within, the margin past",
      retryAfter(wait),
      wait * SECOND + 500,
      "secondary",
      wait,
    ),
    givesUp(
      "ab: a primary with its resource, 1 s past",
      resourced,
      wait * SECOND,
      "primary",
      wait,
      "core",
    ),
    ...firstLimits(draw, wait).map((first) =>
      givesUp(
        `ab: a longest wait of 0, ${first.reply.name}`,
        first.reply,
        0,
        first.limit,
        first.until,
      ),
    ),
  ];
};

/** (ac) The edge: the wake exactly the longest wait away, by `retry-after` and by a reset, waits. */
export const atTheEdge = (draw: WaitDraw): ReadonlyArray<WaitCase> =>
  [retryAfter(draw.wait, 403), spentUntil(draw.now + draw.wait)].map((first) => ({
    name: `ac: the wake exactly at the longest wait, ${first.name}`,
    steps: [first, answered],
    longest: (draw.wait + 1) * SECOND,
    sends: [0, (draw.wait + 1) * SECOND],
    ends: { _tag: "Repo" },
  }));

/**
 * (ad) A chain of limits, the longest wait on all the waiting of one request: two within it; two where the second alone fits and
 * the total does not; a primary then a secondary; three one-minute secondaries at 3 m 3 s (all wait) and 3 m 2 s (the third fails).
 */
export const chains = (draw: WaitDraw): ReadonlyArray<WaitCase> => {
  const a = draw.wait;
  const b = draw.other;

  return [
    {
      name: "ad: two limits, then an answer, all within",
      steps: [retryAfter(a), retryAfter(b), answered],
      longest: (a + b + 2) * SECOND,
      sends: [0, (a + 1) * SECOND, (a + b + 2) * SECOND],
      ends: { _tag: "Repo" },
    },
    {
      name: "ad: the second wait alone fits, the total does not",
      steps: [retryAfter(a), retryAfter(b), answered],
      longest: (a + b + 1) * SECOND,
      sends: [0, (a + 1) * SECOND],
      ends: { _tag: "RateLimited", limit: "secondary", until: (a + 1 + b) * SECOND },
    },
    {
      name: "ad: a primary, then a secondary",
      steps: [spentUntil(draw.now + a), bare, answered],
      longest: (a + 1 + 61) * SECOND,
      sends: [0, (a + 1) * SECOND, (a + 62) * SECOND],
      ends: { _tag: "Repo" },
    },
    {
      name: "ad: three one-minute secondaries at 3 m 3 s",
      steps: [bare, bare, bare, answered],
      longest: 183 * SECOND,
      sends: [0, 61 * SECOND, 122 * SECOND, 183 * SECOND],
      ends: { _tag: "Repo" },
    },
    {
      name: "ad: three one-minute secondaries at 3 m 2 s",
      steps: [bare, bare, bare, answered],
      longest: 182 * SECOND,
      sends: [0, 61 * SECOND, 122 * SECOND],
      ends: { _tag: "RateLimited", limit: "secondary", until: 182 * SECOND },
    },
  ];
};

/**
 * (ae) Not a limit, so nothing is sent again: a 403 with no limit header, calls left, a 500, a failed exchange, and a call's own
 * token no header can carry (refused before anything is sent).
 */
export const notWaited = (draw: WaitDraw): ReadonlyArray<WaitCase> => [
  {
    name: "ae: a 403 with no limit header",
    steps: [{ name: "403", status: 403, headers: JSON_TYPE, body: said(draw.marker) }, answered],
    longest: undefined,
    sends: [0],
    ends: { _tag: "GitHubError", reason: "ClientError" },
  },
  {
    name: "ae: a 403 with calls left",
    steps: [
      {
        name: "403, calls left",
        status: 403,
        headers: {
          ...JSON_TYPE,
          "x-ratelimit-remaining": String(draw.left),
          "x-ratelimit-reset": String(draw.now + 1),
        },
        body: said(draw.marker),
      },
      answered,
    ],
    longest: undefined,
    sends: [0],
    ends: { _tag: "GitHubError", reason: "ClientError" },
  },
  {
    name: "ae: a 500",
    steps: [{ name: "500", status: 500, headers: JSON_TYPE, body: "{}" }, answered],
    longest: undefined,
    sends: [0],
    ends: { _tag: "GitHubError", reason: "ServerError" },
  },
  {
    name: "ae: a failed exchange",
    steps: ["fails", answered],
    longest: undefined,
    sends: [0],
    ends: { _tag: "GitHubError", reason: "Unavailable" },
    liveOnly: true,
  },
  {
    name: "ae: a token no header can carry",
    steps: [retryAfter(draw.other), answered],
    longest: undefined,
    sends: [],
    ends: { _tag: "GitHubError", reason: "Undecodable" },
    liveOnly: true,
    token: `ghp_${draw.marker}\nx`,
  },
];
