# About keeping a token out of sight

A GitHub token is a key to someone's code. The package treats every place a token could leak as a place it must not
be: a URL, a span, a log line, an error, a header sent to another host. Several of its odd-looking choices come from
that one rule.

## An error with no message of its own

`GitHubError` has an `operation` and a `reason`, and no `message` or `cause`. That is unusual. The reason is tracing: a
failed span shows its error's message and cause, and spans are often shipped to a third party. GitHub's error text, the
caller's input, and the answer's values can all hold something private. With no message and no cause, nothing under
`reason` reaches a trace. Your code still reads every detail through `reason`.

The same thinking runs through the reasons. An `Undecodable` message names the path and what was expected, never the
value. A login failure drops the decode failure under it, because that failure would hold the token. `Unavailable`
keeps what `fetch` raised and never the HTTP client's own error, which holds the request's headers.

## Redirects followed by hand

`fetch` follows a redirect by itself, under its own rules about which headers go along. The live Layer turns that off
and follows each redirect itself, so the rule is its own and stricter: once a hop leaves GitHub's address, it drops the
token, the proxy credential and any cookie for the rest of the chain, even if a later hop comes back to GitHub. For the same reason,
`pages` reads only the query of GitHub's next link and sends it on the route's own path: the token never goes to an
address GitHub wrote.

## Spans without paths

A path holds owner and repository names, and a query may hold anything. The span of a call holds the route text, which
is the same for every caller, and never the filled path or the query. The live Layer turns off Effect's own client span
for its requests, since that span records the full URL and sends a trace header to GitHub.

## A token checked before it is sent

A token with a character no header can carry makes Node's `fetch` throw an error that quotes the header, and so the
token. The live Layer checks the token's shape first and fails without sending, naming no part of it.

## The device flow's codes and user tokens

The device code GitHub gives is worth a token to whoever holds it, so it is a `Redacted` from the moment it is read,
never handed to your code, and sent only to `github.web-url`, with no redirect followed. The person's tokens come back as
`Redacted` too. The user code is shown to the person, so it is plain text, but it goes on no span and into no error.
An answer that does not read fails with a fixed message and no cause, since the answer holds the codes and the token.

## What this costs

Debugging is harder. A trace shows which route failed or was slow, but not GitHub's words about it, and not for
which repository. The package takes that trade: what is missing from a trace can be
found by reading `reason` in your own code, where you choose what to show; a leaked token cannot be taken back.
