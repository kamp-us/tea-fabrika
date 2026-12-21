/**
 * The settings `@kalfa/github` reads: where GitHub's API answers, where its web pages answer for the device flow, how often a
 * watch asks again, how many redirects one call follows, how long one request may wait out GitHub's rate limits, and how many
 * GET answers the live client remembers.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its
 * file and line. `GitHubLive.layer` takes only a value that passed, so it makes its URL and its length of time with no failure of
 * its own.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Schema } from "effect";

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

// The whole rule as one pattern; the `u` flag is what gives it a JSON Schema form. No `@` can come before the path, so there is no
// user or password; no `?` or `#` anywhere, so no query or fragment.
const PATTERN = new RegExp(
  String.raw`^https://(?:(?:${LABEL}\.)*${TOP}|${OCTET}(?:\.${OCTET}){3})(?::${PORT})?(?:/${PCHAR}*)*$`,
  "u",
);

/**
 * Where GitHub's REST API answers: an https address with no user, password, query or fragment.
 *
 * **Details**
 *
 * The token goes to this address, so `http:` is refused, and a user or password part would be a second secret in a plain
 * setting. It is one pattern, so the editor's JSON Schema checks it exactly: a host name or an IPv4 address, a port from 1 to
 * 65535, and a path of plain characters and `%` escapes. Every text it takes, the URL parser reads as https on the host as
 * written, with no user, password, query or fragment. The refusal's message names the rule and holds no part of the text.
 *
 * @category models
 */
export const ApiUrl = Schema.String.check(
  Schema.isPattern(PATTERN, { message: `Expected ${ADDRESS}.` }),
)
  .annotate({
    title: "an https address",
    description:
      "Write it as https://, a host, and an optional port and path, with no user, password, query or fragment, such as https://api.github.com or https://<host>/api/v3.",
  })
  .pipe(Schema.brand("@kalfa/github/ApiUrl"));

/**
 * Where GitHub's web pages answer, for the device flow: an https address with no user, password, query or fragment.
 *
 * **Details**
 *
 * The same pattern as {@link ApiUrl}, so it takes exactly the texts that one takes, and its editor's JSON Schema checks it
 * exactly. The device code goes to this address, so `http:` is refused. The refusal's message names the rule and holds no part
 * of the text.
 *
 * @category models
 */
export const WebUrl = Schema.String.check(
  Schema.isPattern(PATTERN, {
    message:
      "Expected an https address with no user, password, query or fragment, as https://github.com.",
  }),
)
  .annotate({
    title: "an https address",
    description:
      "Write it as https://, a host, and an optional port and path, with no user, password, query or fragment, such as https://github.com or https://<host>.",
  })
  .pipe(Schema.brand("@kalfa/github/WebUrl"));

/**
 * A length of time above zero, as `30 seconds`: config's duration text, branded.
 *
 * @category models
 */
export const PollInterval = Setting.DurationText.pipe(Schema.brand("@kalfa/github/PollInterval"));

// The units config's duration text reads, nanos included.
const UNITS = "nanos?|micros?|millis?|seconds?|minutes?|hours?|days?|weeks?";

// Never wait: a whole zero and a unit, as `0 seconds`. One pattern, so it has a JSON Schema form; the `u` flag gives it one.
const NoWait = Schema.String.check(
  Schema.isPattern(new RegExp(String.raw`^0+\s+(?:${UNITS})$`, "u")),
);

/**
 * A length of time from 0 up, as `15 minutes`: `0 seconds` never waits, and any other length is config's duration text.
 *
 * **Details**
 *
 * A request must never wait for ever, so `Infinity` and a negative length are refused, and so is a text Effect reads as zero by
 * rounding or sign, as `0.4 nanos` or `-0 seconds`: zero is written as a whole zero. The refusal's message names the rule and holds
 * no part of the text.
 *
 * @category models
 */
export const LongestWait = Schema.Union([NoWait, Setting.DurationText])
  .annotate({
    title: "a length of time from 0 up",
    description:
      "Write it as text: 0 seconds to never wait, or a length above zero, such as 15 minutes.",
  })
  .pipe(Schema.brand("@kalfa/github/LongestWait"));

/**
 * How many redirects one call follows: from 0 to 20, the most `fetch` follows by itself.
 *
 * @category models
 */
export const Redirects = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 })).pipe(
  Schema.brand("@kalfa/github/Redirects"),
);

/**
 * `github.api-url`, GitHub's own address unless an Enterprise Server's is set.
 *
 * @category settings
 */
export const apiUrl = Setting.make("github.api-url", ApiUrl).pipe(
  Setting.withDefault(ApiUrl.make("https://api.github.com")),
  Setting.withDescription(
    "Where GitHub's REST API answers: https://api.github.com, or https://<host>/api/v3 for GitHub Enterprise Server.",
  ),
);

/**
 * `github.web-url`, GitHub's own web address unless an Enterprise Server's is set: the device flow's two requests go there.
 *
 * @category settings
 */
export const webUrl = Setting.make("github.web-url", WebUrl).pipe(
  Setting.withDefault(WebUrl.make("https://github.com")),
  Setting.withDescription(
    "Where GitHub's web pages answer, for the device flow: https://github.com, or https://<host> for GitHub Enterprise Server.",
  ),
);

/**
 * `github.poll-interval`, how long a watch waits before it asks GitHub again.
 *
 * @category settings
 */
export const pollInterval = Setting.make("github.poll-interval", PollInterval).pipe(
  Setting.withDefault(PollInterval.make("30 seconds")),
  Setting.withDescription("How long a watch waits before it asks GitHub again."),
);

/**
 * `github.redirects`, how many redirects one call follows before it gives up.
 *
 * @category settings
 */
export const redirects = Setting.make("github.redirects", Redirects).pipe(
  Setting.withDefault(Redirects.make(20)),
  Setting.withDescription(
    "How many redirects one call follows before it gives up: 20, as fetch does, or fewer.",
  ),
);

/**
 * `github.longest-wait`, how long one request may wait out GitHub's rate limits, in all, before it fails with `RateLimited`.
 *
 * @category settings
 */
export const longestWait = Setting.make("github.longest-wait", LongestWait).pipe(
  Setting.withDefault(LongestWait.make("15 minutes")),
  Setting.withDescription(
    "How long one request may wait out GitHub's rate limits, in all, before it fails with RateLimited: 15 minutes, or 0 seconds to never wait.",
  ),
);

/**
 * How many GET answers one live client remembers: a whole number from 0 up.
 *
 * @category models
 */
export const RememberedAnswers = Schema.Natural.pipe(
  Schema.brand("@kalfa/github/RememberedAnswers"),
);

/**
 * `github.remembered-answers`, how many GET answers the live client keeps to ask GitHub whether they changed: 500, or 0 for none.
 *
 * @category settings
 */
export const rememberedAnswers = Setting.make("github.remembered-answers", RememberedAnswers).pipe(
  Setting.withDefault(RememberedAnswers.make(500)),
  Setting.withDescription(
    "How many GET answers the live client keeps to ask GitHub whether they changed. 0 keeps none.",
  ),
);

/**
 * Every setting of the package, to join into an app's own group.
 *
 * @category settings
 */
export const all = [
  apiUrl,
  webUrl,
  pollInterval,
  redirects,
  longestWait,
  rememberedAnswers,
] as const;

/**
 * What the live Layer reads: the app's own values, or any record with these fields. A plain text or number does not compile, so
 * only a value that passed its setting's check reaches the Layer.
 *
 * @category models
 */
export type Values = Pick<
  SettingGroup.Values<typeof all>,
  "apiUrl" | "webUrl" | "pollInterval" | "redirects" | "longestWait" | "rememberedAnswers"
>;
