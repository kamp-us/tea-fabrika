# How-to guides

Each guide gets one job done, for someone who has made a call before. If you have not, start with the
[tutorial](../tutorials/first-call.md). For every field and rule, see the [reference](../reference/index.md).

## Reaching GitHub

- [How to build the live Layer on your app's own HTTP client](./use-your-own-http-client.md): join GitHub's settings
  into your group, send through the client your app already has, and check what that client must leave alone.
- [How to call GitHub through a proxy that adds the credential](./call-github-through-a-proxy.md): log in with
  `Login.Injected`, so your code holds no token, and name the person a background job acts for.

## Logging in as an App

- [How to log in as a GitHub App](./log-in-as-an-app.md): convert the key, log in as the App or one installation, and
  call a route only the App may call.
- [How to ask for a narrowed installation token](./ask-for-a-narrowed-token.md): ask for a token of your own for some
  repositories and permissions, read GitHub's answer, and end the token.

## Linking a person's account

- [How to link a person's GitHub account](./link-a-user-with-the-device-flow.md): run the device flow, show the code,
  call `GET /user` with the person's token, and drop it.

## Calling and testing

- [How to read a long list](./read-a-long-list.md): read a list route page by page as a Stream, and bound the read.
- [How to watch a read](./watch-a-read.md): follow one GET as a Stream of its changes, set how often it reads, and stop
  it.
- [How to test code that calls GitHub](./test-a-caller.md): answer calls with a fake service, test a rate limit, a
  paged list and a watch, and test below the login with a fake HTTP client.
