# How to link a person's GitHub account

Your App's device flow asks the person to type a short code on GitHub, then gives you their token. Use the token for
the calls you need, such as reading who they are, then drop it.

## Turn the device flow on

In your App's settings on GitHub, tick "Enable Device Flow". Note the App's client id (it starts with `Iv`). For GitHub
Enterprise Server, set `github.web-url` to `https://<host>` beside `github.api-url`.

## Run the flow

```ts
import * as GitHub from "@kalfa/github";
import { Effect, Schema, Stream } from "effect";

const GetUser = GitHub.route("GET /user", { success: Schema.Struct({ login: Schema.String }) });

export const link = GitHub.Login.deviceFlow({ clientId: "Iv1.0123456789abcdef" }).pipe(
  Stream.runForEach((step) =>
    step._tag === "ShowCode"
      ? Effect.log(`Open ${step.address} and type ${step.userCode}`)
      : GitHub.call(GetUser, {}, { token: step.tokens.accessToken }).pipe(
          Effect.flatMap((user) => Effect.log(`Linked ${user.login}`)),
        ),
  ),
);
```

- **Show the code** from `ShowCode`: the person opens `address` and types `userCode` before `expiresAt`.
- **Use the token** from `LoggedIn` as one call's `token`. It goes to `github.api-url`; your Layer's own login is not
  used for that call.
- **Drop the token** when you are done. If your App's user tokens expire, `tokens` is `Expiring` and holds a refresh
  token; keep it only if you must act for the person later.

## Handle how it ends

```ts
link.pipe(
  Effect.catchTag("DeviceFlowEnded", (ended) =>
    Effect.log(
      ended.reason === "Expired" ? "The code ran out: start again." : "The person said no.",
    ),
  ),
);
```

A `GitHubError` whose reason is a `ClientError` with `errors: "device_flow_disabled"` means the App's device flow is off.

## Test it

Answer the flow with `GitHubTest.answerDeviceFlow` in your fake's list, in GitHub's own JSON, and move `TestClock`, since
the flow waits between polls:

```ts
import * as GitHubTest from "@kalfa/github/test";

let polls = 0;
const layer = GitHubTest.layer([
  GitHubTest.answerDeviceFlow((asked) =>
    asked._tag === "AskCode"
      ? {
          body: {
            device_code: "dc",
            user_code: "WDJB-MJHT",
            verification_uri: "https://github.com/login/device",
            expires_in: 900,
            interval: 5,
          },
        }
      : ++polls < 2
        ? { body: { error: "authorization_pending" } }
        : { body: { access_token: "ghu_test", token_type: "bearer", scope: "" } },
  ),
]);
```
