# `@kalfa/github/Settings`

GitHub's five settings, declared with `@kalfa/config`. Your app joins them into its own settings group, which checks
each value when the app starts, so a wrong value stops the start with its file and line.

```ts
import * as GitHubSettings from "@kalfa/github/Settings";
```

## The settings

| Setting                     | Export              | Default                  | What it is                                                                                                                   |
| --------------------------- | ------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `github.api-url`            | `apiUrl`            | `https://api.github.com` | Where GitHub's REST API answers. `https://<host>/api/v3` for GitHub Enterprise Server.                                       |
| `github.web-url`            | `webUrl`            | `https://github.com`     | Where GitHub's web pages answer: the device flow's two requests go there. `https://<host>` for GitHub Enterprise Server.     |
| `github.poll-interval`      | `pollInterval`      | `30 seconds`             | How long a watch waits before it asks GitHub again.                                                                          |
| `github.redirects`          | `redirects`         | `20`                     | How many redirects one call follows before it gives up.                                                                      |
| `github.longest-wait`       | `longestWait`       | `15 minutes`             | How long one request may wait out GitHub's rate limits, in all, before it fails with `RateLimited`. `0 seconds` never waits. |
| `github.remembered-answers` | `rememberedAnswers` | `500`                    | How many GET answers the live client keeps to ask GitHub whether they changed. `0` keeps none.                               |

## `all`

```ts
all: readonly[(apiUrl, webUrl, pollInterval, redirects, longestWait, rememberedAnswers)];
```

Every setting of the package, to spread into an app's own group:

```ts
import { SettingGroup } from "@kalfa/config";
import * as GitHubSettings from "@kalfa/github/Settings";

const group = SettingGroup.make("demo", ...GitHubSettings.all);
```

## The value Schemas

Each is a branded Schema, so only a value that passed it reaches the live Layer. A refusal's message names the rule
and holds no part of the text.

- **`ApiUrl`**: `https://`, a host name or an IPv4 address, an optional port from 1 to 65535, and an optional path of
  plain characters and `%` escapes. No user, password, query or fragment. It is one pattern, so the editor's JSON Schema
  checks it exactly. An odd spelling the URL parser would rewrite, such as `HTTPS://` or a space around it, and a bare
  IPv6 host are refused.
- **`WebUrl`**: the same pattern as `ApiUrl`, so it takes exactly the texts `ApiUrl` takes.
- **`PollInterval`**: a length of time above zero, in `@kalfa/config`'s duration text, such as `30 seconds`. Zero, a
  negative length and `Infinity` are refused.
- **`Redirects`**: a whole number from 0 to 20.
- **`LongestWait`**: `0 seconds` (a whole zero with any unit), or a length above zero in duration text. A negative
  length, `Infinity`, and a zero written any other way, such as `0.4 nanos` or `-0 seconds`, are refused.
- **`RememberedAnswers`**: a whole number from 0 up, no larger than `Number.MAX_SAFE_INTEGER`.

## `Values`

```ts
type Values = {
  apiUrl: ApiUrl;
  webUrl: WebUrl;
  pollInterval: PollInterval;
  redirects: Redirects;
  longestWait: LongestWait;
  rememberedAnswers: RememberedAnswers;
};
```

What `GitHubLive.layer` takes as `settings`: the values a group gives for these five settings, or any record with these
fields. A plain text or number does not compile.
