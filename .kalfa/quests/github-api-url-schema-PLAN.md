# Plan: github.api-url gets an exact JSON Schema form (ticket 2770)

The kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/2770. One pull request, `Closes #2770`, one slice, inside `kalfa/github`
only.

```ts
// The whole idea. One `u`-flag pattern says the whole rule, so JsonSchema.make can write it exactly. The brand stays,
// so `ApiUrl`'s type is `string & Brand<"@kalfa/github/ApiUrl">` as today, and `GitHubSettings.Values` and
// `GitHubLive.layer`'s input do not change.
export const ApiUrl = Schema.String.check(
  Schema.isPattern(ADDRESS_PATTERN, { message: `Expected ${ADDRESS}` }),
)
  .annotate({ title: "an https address", description: "Write it as https://, a host, ..." })
  .pipe(Schema.brand("@kalfa/github/ApiUrl"));

Schema.is(ApiUrl)("https://ghe.example:8443/api/v3"); // true, as today
Schema.is(ApiUrl)("https://user@ghe.example"); // false, as today
Schema.is(ApiUrl)("HTTPS://ghe.example"); // false (today: true; see "Where a pattern and the URL parser part")
SettingGroup.jsonSchema(SettingGroup.make("demo", ...GitHubSettings.all), "repo"); // written (today: throws)
```

## Doubts, read first

No call is under 80%. Two calls for the lead, both leans taken so the build can start.

- **The pattern takes fewer texts than today's check, 85%.** It keeps the five rules exactly (https only, no user, no
  password, no query, no fragment). But today's check asks the WHATWG URL parser, which also takes odd spellings that
  it quietly rewrites: `HTTPS://`, a leading space, `https:host`, backslashes, `https://@host`, `127.1`. No single
  pattern can take exactly what that parser takes and still be one the editor checks (the parser strips tabs anywhere,
  reads `0x7f.1` as an address, and so on). So the pattern takes one clean spelling of each address, and refuses the
  odd ones. No file in the repo sets `github.api-url`, and every address a test passes in is a clean one. The other
  way, a loose pattern plus the URL check, writes a JSON Schema that takes texts the start refuses, which
  `JsonSchema.make` exists to stop (law A4 shows it on a plant).
- **A bare IPv6 host (`https://[::1]`) is refused, 80%.** Today it is taken. An exact IPv6 pattern (RFC 3986's
  `IPv6address`) is about 300 more characters of pattern for a GitHub Enterprise Server reached by a bare IPv6
  literal, which is rare; a host name or an IPv4 address still works. The other way: add RFC 3986's grammar as one
  more host branch and one more class in A1 and A2, about 10 product lines.

## What changes, in one paragraph

`ApiUrl` drops `isAddress` (a bare `Schema.makeFilter` over `Schema.URLFromString`) and becomes one `u`-flag pattern,
built from named parts as `kalfa/config/src/internal/duration.ts` builds DurationText: `https://`, then a host name or
a dotted IPv4 address, then an optional port from 1 to 65535, then an optional path of RFC 3986 path characters and
`%` escapes. It gets a title and a description, so a refused value at start says "github.api-url is not an https
address" and how to write one, where today it says "is not a valid value. Its schema names no rule." The value stays
plain text, as decision 0089 says, and `GitHubLive.layer` still joins it in front of each request path with
`HttpClientRequest.prependUrl` (`kalfa/github/src/GitHubLive.ts:67`). A new law writes the JSON Schema of a group of
`GitHubSettings.all` for both files and reads it back, as codehost's C1 does.

## Searched first

- The ticket (no comments) and the brief. The brief asks: check the ticket still applies after
  https://github.com/kamp-us/tea-fabrika/pull/2769; keep the rule and the type; say how a URL rule gets an exact JSON
  Schema form, proved by a hand probe; stay inside `kalfa/github`.
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "json schema",
  "url|address", "isPattern|makeFilter|loosen": decision 0089 (a URL setting is text, checked with
  `Schema.URLFromString`, decoded where it is read), `.kalfa/patterns/settings.md`, decision 0087 (not about this).
  `kalfa/github` has no glossary; `kalfa/config/GLOSSARY.md` has no word for an address.
- Plans: `github-duration-text-PLAN.md` (its Findings 1 and 2 are this ticket), `kalfa-github-token-PLAN.md` (where
  the `ADDRESS` rule and classes (k), (l), (m) come from).
- Code read at `79cf3527b` (origin/main, after 2769): `kalfa/github/src/{Settings,Settings.test,GitHubLive,
  GitHubLive.test-support,GitHubLive.types.test}.ts`, `kalfa/github/README.md`;
  `kalfa/config/src/{JsonSchema,SettingGroup}.ts`, `src/internal/{duration,check}.ts`,
  `src/SettingGroup.text.test-support.ts` (`editorFor`); `kalfa/codehost/src/Settings.test.ts` (C1).
- Effect 4.1.3 with the repo's patch (`pnpm-lock.yaml`, `patches/effect@4.1.3.patch`, which does not touch Schema),
  read in the installed `dist/Schema.js`, `dist/Arbitrary.d.ts`, `dist/http/HttpClientRequest.js`.
- Who uses `ApiUrl`: only `kalfa/github` (`GitHubLive.ts:67`, its tests and types tests). No `.toml` in the repo sets
  `github.api-url`; no app group joins `GitHubSettings.all` yet. `GITHUB_API_URL` in `.github/ci/*.mjs` is a CI
  variable, not this setting. Open pull requests touching `kalfa/github/` or config's `JsonSchema.ts`: none (all open
  PRs' file lists checked).

## The ticket still applies (hand probe)

Run by hand on a private scratch copy of this tree's `kalfa/config`, `kalfa/diagnostics` and `kalfa/github` sources,
against the installed Effect 4.1.3:

```
all     repo THROWS: A setting's schema cannot be written as JSON Schema without loosening it.
all     user THROWS: A setting's schema cannot be written as JSON Schema without loosening it.
apiUrl  repo THROWS: (same)
apiUrl  user THROWS: (same)
pollInterval, redirects, longestWait   repo ok   user ok
```

So after 2769, `apiUrl` alone is the cause.

## How others do it

- **The same rule, elsewhere.** Kubernetes admission webhooks take a `clientConfig.url` with exactly this rule: the
  scheme must be https, a user or password part is not allowed, and a query or fragment is not allowed. Kubernetes
  checks it in Go code after parsing, not with a pattern (from memory of the "Dynamic Admission Control" docs, not
  re-read this session). Our case differs because the editor must check it too, so it must be a pattern.
- **JSON Schema.** Draft 2020-12's `format: "uri"` is an annotation by default: a validator may ignore it. So it would
  loosen the rule. The one exact tool is `pattern`, an ECMA-262 regular expression (JSON Schema Validation 2020-12,
  sections 6.3.3 and 7, from memory).
- **Effect 4.1.3.** `Schema.URL` is an `instanceOf` declaration and `URLFromString` decodes to it, so neither has a
  JSON Schema form, and config's `loose` check refuses both. `Schema.isPattern` writes `{ pattern: source }` only
  when the flags match `/^[dg]*uy?$/` (`dist/Schema.js:3613`): `u` is required, and `i` is not allowed, so a
  case-blind scheme would have to be spelled `[Hh][Tt]...`. Effect's `Arbitrary.schema` draws texts from the same
  pattern (`dist/internal/arbitrary/regexp.js`), which law A1 uses.
- **The grammar.** RFC 3986 section 3.2.2 gives the IPv4 octet (`dec-octet`), and section 3.3 the path characters
  (`pchar`: letters, digits, `-._~`, `!$&'()*+,;=`, `:`, `@`, and `%` with two hex digits). RFC 1123 section 2.1 lets
  a host label start with a digit, and caps a label at 63 characters. The WHATWG URL Standard's host parser reads a
  host whose last label is all digits, or `0x` and hex, as an IPv4 number; so the pattern's last label starts with a
  letter. The pattern below is those pieces, nothing new.
- **Elm.** `Url.fromString` in `elm/url` takes only `http` and `https`, and returns a parsed `Url` whose `protocol`
  is a union, so a caller cannot hold an unparsed text by mistake. Our brand does that job: only a text that passed
  reaches `GitHubLive.layer`. A parsed record (host, port, path) as the setting's value was weighed and set aside: it
  changes `ApiUrl`'s type, which the brief rules out, and a person writes an address as one text.
- **This repo, settled.** `Setting.DurationText` (`kalfa/config/src/internal/duration.ts`) is the model: one `u`-flag
  pattern from named parts, a `message`, a title and a description. Codehost's C1 is the model law.

## How a URL rule gets an exact form: the three ways, probed

| Way                                                                                                              | `jsonSchema` | Editor agrees with the start                                              | Verdict                                                  |
| ---------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------- | -------------------------------------------------------- |
| Today: bare `makeFilter` over `URLFromString`                                                                    | throws       | n/a                                                                       | the bug                                                  |
| A loose pattern plus the URL check, the check given a `toJsonSchema: () => ({})` annotation so `loose` passes it | written      | no: the editor takes `https://u@h.example`, the start refuses it (probed) | refused: a looser schema is what `JsonSchema.make` stops |
| One `u`-flag pattern that is the whole rule                                                                      | written      | yes, on every class probed                                                | **chosen**                                               |

The written JSON Schema of `api-url`, as the probe printed it (the source's `/` comes out as `\/`, valid in `u` mode):

```json
"api-url": {
  "type": "string",
  "pattern": "^https:\\/\\/(?:(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)*[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?|(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3})(?::(?:[1-9]\\d{0,3}|[1-5]\\d{4}|6[0-4]\\d{3}|65[0-4]\\d{2}|655[0-2]\\d|6553[0-5]))?(?:\\/(?:[A-Za-z0-9\\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})*)*$",
  "description": "Where GitHub's REST API answers: ...",
  "default": "https://api.github.com"
}
```

No lookaround, so Effect's arbitrary can draw from it and any ECMA-262 validator reads it.

## The shape

`kalfa/github/src/Settings.ts`, replacing `isAddress` and today's `ApiUrl` (a sketch; the parts and the pattern are the
ones probed):

```ts
const ADDRESS =
  "an https address with no user, password, query or fragment, as https://api.github.com";

// A host label (RFC 1123): letters, digits and inner hyphens, 1 to 63 long.
const LABEL = String.raw`[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?`;

// The last label starts with a letter, so the URL parser never reads the host as a number (`foo.123`, `0x7f.1`).
const TOP = String.raw`[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?`;

// 0 to 255 with no leading zero (RFC 3986 dec-octet), so `010` is never read as octal.
const OCTET = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;

// 1 to 65535 with no leading zero.
const PORT = String.raw`(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5])`;

// A path character (RFC 3986 pchar): no `?`, `#`, `\`, white space or bare `%`.
const PCHAR = String.raw`(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})`;

// The whole rule as one pattern; the `u` flag is what gives it a JSON Schema form. No `@` can come before the path, so
// there is no user or password; no `?` or `#` anywhere, so no query or fragment.
const PATTERN = new RegExp(
  String.raw`^https://(?:(?:${LABEL}\.)*${TOP}|${OCTET}(?:\.${OCTET}){3})(?::${PORT})?(?:/${PCHAR}*)*$`,
  "u",
);

/**
 * Where GitHub's REST API answers: an https address with no user, password, query or fragment.
 *
 * **Details**
 *
 * The token goes to this address, so `http:` is refused, and a user or password part would be a second secret in a
 * plain setting. It is one pattern, so the editor's JSON Schema checks it exactly: a host name or an IPv4 address, a
 * port from 1 to 65535, and a path of plain characters and `%` escapes. Every text it takes, the URL parser reads as
 * https on the host as written, with no user, password, query or fragment. The refusal's message names the rule and
 * holds no part of the text.
 *
 * @category models
 */
export const ApiUrl = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${ADDRESS}` }),
)
  .annotate({
    title: "an https address",
    description:
      "Write it as https://, a host, and an optional port and path, with no user, password, query or fragment, such as https://api.github.com or https://<host>/api/v3.",
  })
  .pipe(Schema.brand("@kalfa/github/ApiUrl"));
```

`Option` drops out of the imports if nothing else in the file uses it. `apiUrl`, `all` and `Values` do not change.

Probed by hand: the start message for `http://qz9marker.h.example` in the repo file is

```
.demo/demo.toml, line 2: github.api-url is not an https address. Write it as https://<host>[:port][/path], with no user, password, query or fragment.
```

(probe wording; the build uses the description above). Without the title it is "is not a valid value. Expected a
string matching the RegExp ^https:..." (the whole pattern); today it is "is not a valid value. Its schema names no
rule." Neither shows the text.

## Where a pattern and the URL parser part

Run by hand against Node 26's `URL` (the parser `fetch` uses). "Now" is today's check, "after" the pattern.

| Text                                                                         | Now     | After       | What the URL parser makes of it                                  |
| ---------------------------------------------------------------------------- | ------- | ----------- | ---------------------------------------------------------------- |
| `https://api.github.com`, with or without `/`                                | takes   | takes       | as written                                                       |
| `https://ghe.example:8443/api/v3/`                                           | takes   | takes       | as written                                                       |
| `https://10.0.0.5/api/v3`                                                    | takes   | takes       | as written                                                       |
| `https://h.example:443`                                                      | takes   | takes       | port dropped (443 is https's own); host the same                 |
| `https://API.GitHub.com`                                                     | takes   | takes       | host lowercased                                                  |
| `https://xn--bcher-kva.example` (punycode)                                   | takes   | takes       | as written                                                       |
| `https://h.example/a%20b`                                                    | takes   | takes       | as written                                                       |
| `https://h.example/../x`, `/%2e%2e/x`, `/a/./b`                              | takes   | takes       | dot segments folded; host the same                               |
| `https://h.example//x`, `https://h.example/@evil.test`                       | takes   | takes       | path only; host the same                                         |
| `HTTPS://`, `Https://`                                                       | takes   | **refuses** | scheme lowercased                                                |
| leading or trailing space, a tab inside                                      | takes   | **refuses** | spaces stripped, tabs removed anywhere                           |
| `https:api.github.com`, `https:/h`, `https:///h`, `https:\\h`, `https://h\x` | takes   | **refuses** | slashes added or fixed                                           |
| `https://@h`, `https://:@h`                                                  | takes   | **refuses** | empty user and password                                          |
| `https://[::1]`, `https://[::1]:8443/api`                                    | takes   | **refuses** | IPv6 kept                                                        |
| `https://127.1`, `https://0x7f.1`, `https://1.2.3`, `https://010.0.0.1`      | takes   | **refuses** | read as another IPv4 address (`127.0.0.1`, `1.2.0.3`, `8.0.0.1`) |
| `https://h:0`, `https://h:08443`, `https://h:`                               | takes   | **refuses** | port 0 kept, leading zero dropped, empty port dropped            |
| `https://h/a b`, `https://h/a%zz`                                            | takes   | **refuses** | space escaped, bare `%` kept                                     |
| `https://bücher.example`                                                     | takes   | **refuses** | made punycode                                                    |
| `https://h.example.` (trailing dot), `https://h_x.example`                   | takes   | **refuses** | kept                                                             |
| `https://%61pi.github.com`                                                   | takes   | **refuses** | escape decoded: `api.github.com`                                 |
| `https://u@h`, `?`, `#`, `http:`, `ftp:`, no scheme, empty                   | refuses | refuses     | the five rules                                                   |
| `https://999.1.1.1`, `https://foo.123`, `https://h:65536`, `https://[:::]`   | refuses | refuses     | parse fails                                                      |

Every "refuses" in bold is a text that passes today's check and reaches the pattern: class (e) below. The token can
only go where the text says in both versions, since today's check reads the same parser `fetch` does; the gain is that
what a person reads in the file, and the editor checks, is what is sent.

## One value traced: `github.api-url = "https://ghe.example:8443/api/v3"` in the repo file

1. The app's group joins `GitHubSettings.all`; `SettingGroup.jsonSchema(group, "repo")` now writes the editor's
   schema, so the editor checks the line as it is typed.
2. At start, the group reads `.demo/demo.toml` and checks the file whole. The text matches `PATTERN`: host
   `ghe.example` (labels `ghe`, then `TOP` `example`), port `8443`, path `/api/v3`. It is branded `ApiUrl`.
3. `GitHubLive.layer` gets it in `Settings.Values` and joins it before each request path with
   `HttpClientRequest.prependUrl`: `https://ghe.example:8443/api/v3/repos/{owner}/{repo}`. Same as today.
4. Had the line been `HTTPS://ghe.example:8443/api/v3`, the editor marks it, and the start stops with one
   `SettingsError`, reason `invalid`, place `repo` at the key's line, message "github.api-url is not an https
   address. Write it as ...". Today it starts.

## Generators

Draws use `between`, `word` and `SEED` from `GitHub.test-support.ts` and `addresses` from `GitHubLive.test-support.ts`,
as S1 does. Each class is built once per draw, never the cross product. New lists go in `GitHubLive.test-support.ts`
beside `goodAddresses` and `badAddresses`, the one home of address classes.

- **(a)** texts drawn from `ApiUrl`'s own pattern: `Arbitrary.sampleEffect(Arbitrary.schema(GitHubSettings.ApiUrl),
  { count: 500, seed: SEED, size: 100 })`. Probed: 20,000 draws reach dotted IPv4 hosts (about 9%), ports (66%),
  paths (82%), `%` escapes (40%) and many-label hosts (76%). A1 counts that each of IPv4, port, path and `%` is
  reached at least once.
- **(k)** and **(l)**: `goodAddresses(host, port)` as today: GitHub's own, a drawn host, with and without `/`, a path
  prefix, a port.
- **(p)** more addresses the rule takes, new: a dotted IPv4 host from four drawn octets 0 to 255 (with and without
  port and path); ports `1`, `443`, `65535`; a path with `%2F` and with `:@!$&'()*+,;=~`; a punycode label
  `xn--bcher-kva`; the drawn host in capitals; a single label `localhost`; `/api/../v3`; `//x`.
- **(m)**: `badAddresses(host, marker)` as today: the five rules, each with the marker in it.
- **(e)** odd spellings today's check takes and the pattern refuses, new: every bold row of the table above, with the
  drawn host and the marker where a host or a path goes (for example `HTTPS://${marker}.${host}`,
  ` https://${host}/${marker}`, `https://${host}/${marker} b`). Each one passes today's check: A3 asserts that, so
  each reaches the pattern.

The oracle for (a) and (e) is today's `isAddress`, moved into `GitHubLive.test-support.ts` as `parsedRule`, plus
"the parsed host is the written host, lowercased". It holds the five rules in the parser's own words.

## Laws

| Law                                                                                                                                                                                                                                                                                                             | Kind | Inputs                    | Plant (wrong product code that turns it red)                                                                                                                                                                                                                                                      | File                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| A1, every address the pattern takes is safe: each text drawn from `ApiUrl`'s own pattern parses as `https:` with no user, password, query or fragment, on the host as written (lowercased), and today's check takes it; IPv4, port, path and `%` are each reached                                               | test | (a)                       | host as `[^/?#]+`: a user `@` is drawn, red (191 of 200 draws, probed); IPv4 as `\d{1,3}(\.\d{1,3}){3}`: `999...` fails to parse, red (10/200); last label may be all digits: `x.5` fails, red (10/200); `?` among path characters, red (14/200); port as `\d{1,6}`: `546576` fails, red (15/200) | kalfa/github/src/Settings.test.ts         |
| A2, the addresses it must take: each of (k), (l) and (p) is taken                                                                                                                                                                                                                                               | test | (k) (l) (p)               | drop the port branch: (l) refused, red; drop the IPv4 branch: (p) refused, red; host as `[a-z0-9]`: the capital host in (p) refused, red                                                                                                                                                          | kalfa/github/src/Settings.test.ts         |
| A3, the odd spellings are refused by name: each of (e) is taken by today's check and refused by `ApiUrl`, and the message holds no part of the text                                                                                                                                                             | test | (e)                       | the `i` flag on the pattern: `HTTPS://` taken (and `jsonSchema` throws), red; `\s*` around the pattern: a leading space taken, red; a host branch `\[[0-9A-Fa-f:.]+\]`: `[::1]` taken, red; `_` among label characters, red                                                                       | kalfa/github/src/Settings.test.ts         |
| A4, the package's group has a JSON Schema: for a group of `GitHubSettings.all`, `SettingGroup.jsonSchema` is written for both files, and the editor read back from it (Effect's reader, patterns applied, as config's `editorFor`) takes `{ github: { "api-url": t } }` exactly when `apiUrl.schema` takes `t`  | test | (k) (l) (p) (m) (e)       | keep today's `makeFilter`: throws, red; a loose pattern `^https:\/\/[^?#]*$` plus today's filter with `toJsonSchema: () => ({})`: written, but the editor takes `https://u@h.example`, red (probed)                                                                                               | kalfa/github/src/Settings.test.ts         |
| S4, scenario: a refused address names the rule: a group given `http://<marker>.<host>` for `github.api-url` in its repo file stops the start, reason `invalid`, at the key's line, the message holding "github.api-url is not an https address." and "no user, password, query or fragment", and not the marker | test | one drawn host and marker | drop `.annotate({ title, description })`: the message says "is not a valid value", red                                                                                                                                                                                                            | kalfa/github/src/Settings.test.ts         |
| S1 (edited plant comment only): api-url's good and bad lists as today                                                                                                                                                                                                                                           | test | as today                  | the old plant "check only that the text parses as a URL" no longer fits; write instead: a pattern with no `@` rule (`https://[^/?#]+`): the user cases pass, red                                                                                                                                  | kalfa/github/src/Settings.test.ts         |
| G1, G2 (edited): their groups are the group of `GitHubSettings.all`; the comment "`apiUrl` stays out of these groups" goes                                                                                                                                                                                      | test | as today                  | as today                                                                                                                                                                                                                                                                                          | kalfa/github/src/Settings.test.ts         |
| T1, the type: `GitHubSettings.ApiUrl.Type` is `string & Brand.Brand<"@kalfa/github/ApiUrl">`                                                                                                                                                                                                                    | type | none: types               | drop the brand: red                                                                                                                                                                                                                                                                               | kalfa/github/src/GitHubLive.types.test.ts |

Lint, type or test: A1 to A4 and S4 read what a schema takes or writes, which no lint rule sees, so they are tests; the
brand is a type fact. The `@ts-expect-error` at `GitHubLive.types.test.ts:51` (a plain text is no `apiUrl`) stays and
already guards `Values`. S2 needs no change: its addresses (`https://<host>/api/v3`, `https://far.<host>`) are clean.
`GitHubLive.test.ts` needs no change: every address it passes comes from `goodAddresses` or `https://${host}`.

A4 copies config's six-line `editorFor` (`kalfa/config/src/SettingGroup.text.test-support.ts:704`), because config's
test support is not exported; it imports `effect/JsonSchema` and `effect/SchemaRepresentation`, both in Effect.

## Files

| File                                        | Product lines expected | What                                                                                                                                                               |
| ------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/github/src/Settings.ts                | about +20 net          | `isAddress` out; `LABEL`, `TOP`, `OCTET`, `PORT`, `PCHAR`, `PATTERN`; `ApiUrl` as a pattern with title and description; doc comment; `Option` import out if unused |
| kalfa/github/src/GitHubLive.test-support.ts | 0 (about 50 test)      | `parsedRule` (today's `isAddress`), `moreAddresses` (p), `oddAddresses` (e)                                                                                        |
| kalfa/github/src/Settings.test.ts           | 0 (about 110 test)     | A1 to A4, S4; G1 and G2 on the group of all; S1's plant comment; header line                                                                                       |
| kalfa/github/src/GitHubLive.types.test.ts   | 0 (about 3 test)       | T1                                                                                                                                                                 |
| kalfa/github/README.md                      | 0 (about 3 prose)      | "The settings": `github.api-url` is `https://`, a host name or IPv4 address, an optional port and path, with no user, password, query or fragment                  |

No changeset (the repo has none). Nothing outside `kalfa/github`.

## Size

1. **One slice: the pattern and its laws.** All five files above. Lands whole: about 20 product lines, 165 test
   lines, under an agent hour. Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run
   kalfa/github/src/Settings.test.ts`, then `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/github`
   (one tsc at a time on a short-memory box).

## New names

None for a glossary. `PATTERN`, `LABEL`, `TOP`, `OCTET`, `PORT` and `PCHAR` are private constants in `Settings.ts`;
`parsedRule`, `moreAddresses` and `oddAddresses` are test support. "An https address" is the title, the same words as
today's `ADDRESS`.

## What this cannot tell us

- A person's own user file that spells the address oddly (`HTTPS://`, a trailing space, `[::1]`) now stops the start.
  The repo holds no such file; machines outside it were not looked at.
- A1 proves soundness against Node 26's URL parser, the one `fetch` uses here. Node takes any `xn--` label (probed:
  `xn--a`, `xn--999`); a stricter parser, such as a browser's, might refuse a malformed punycode label the pattern
  takes. The token is sent from Node, so this does not reach the rule.
- A4 proves Effect's own JSON Schema reader agrees with the start. Another editor's validator was not run; the pattern
  uses no lookaround and no flag but `u`, and is also a valid pattern without `u`.
- The probes ran by hand on a scratch copy of this tree's sources with the installed Effect; the laws are what hold
  them.

## Open questions

None for the owner. Two calls for the lead, at the top: the pattern takes a clean subset of today's spellings (85%),
and a bare IPv6 host is refused (80%).

## Findings

1. **`@kalfa/ci` and `@kalfa/secrets` cannot write their settings group's JSON Schema either.** Run by hand on this
   tree: `SettingGroup.jsonSchema(SettingGroup.make("demo", ...all), file)` throws "A setting's schema cannot be
   written as JSON Schema without loosening it" for both files in each. Both have a bare `Schema.makeFilter` in
   `Settings.ts` (`kalfa/ci/src/Settings.ts:37,40`, `kalfa/secrets/src/Settings.ts:27`). `kalfa/git/src/Settings.ts`
   has two more (`:21`, a duration text check that `Setting.DurationText` now covers, and `:45`); its group was not
   run. None of these packages has a law like A4 or C1. Worth one ticket per package, or one shared law.
2. **The start message of any setting with no title names no rule.** Today `github.api-url` refused at start reads
   "is not a valid value. Its schema names no rule." (probed). This plan fixes it for `api-url`; other settings built
   on a bare `makeFilter` with a text message (Finding 1's) likely read the same, because config's `rule` reads a
   filter's `expected` annotation, not its message (`kalfa/config/src/internal/check.ts:200`). Not checked one by one.
