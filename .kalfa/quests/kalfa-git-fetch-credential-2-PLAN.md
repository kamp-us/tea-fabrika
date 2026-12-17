Approved by the lead agent, builds ticket 1938 slice 2, a credential helper fed by descriptor 3, over the cache daemon; body 862a715a2fe9
Plancheck-Version: 3

# Plan: @kalfa/git, slice 2 of ticket 1938: the credential reaches git for one fetch, through a credential helper

This is the kalfa packages (`kalfa/`), new work: `@kalfa/git`, at `kalfa/git`. It is not today's frozen version and not
`next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/1938, under Source control's protocol
(https://github.com/kamp-us/tea-fabrika/issues/1750). Slice 1 landed as https://github.com/kamp-us/tea-fabrika/pull/2365,
and https://github.com/kamp-us/tea-fabrika/pull/2386 (the stow) landed after it. This is the last slice, so its pull
request says `Closes #1938`, with no `fabrika close ticket` line. It branches from main at 600830856.

The lead answered slice 1's open question 1: git's credential helper (`credential.helper`, our own helper for the one
fetch), not `GIT_ASKPASS`. This plan is written to that answer. Slice 1's laws stay as they are; this plan adds laws
and changes none.

```ts
// The whole idea, a sketch. The call, the slot and `make` are as slice 1 left them. Only the git adapter's transfer changes.
const [main] =
  yield * repo.fetch({ remote: Remote.named(origin), under: refName("refs/heads/main") });
// with a filler that answers Some(new Credential({ username: "bot", password: Redacted.make("s3cret") }))

// What /process now runs, when the slot gave a credential (and exactly what slice 1 runs when it gave none):
//   git --git-dir=<fresh> <slice 1's pins> -c protocol.http.allow=always
//       -c credential.helper= -c 'credential.helper=<HELPER, a fixed text>'
//       fetch <slice 1's flags> -- <url> <refspec>
//   file descriptor 3 of that one child: "https\n<host>\nusername=bot\npassword=s3cret\n", then closed
// git runs HELPER when the remote asks for a login. HELPER reads git's request on its stdin, reads the first two lines
// of descriptor 3, and only if git asks with that protocol and that host does it print the rest to git.
// After the child ends, the bytes handed to descriptor 3 are zeroed, and git's stderr is scrubbed of both values.
```

## Doubts, read first

- **Which credential helper, 80%: our own fixed helper fed by an extra pipe (descriptor 3), over git's own
  `credential-cache` daemon.** Both keep the credential out of every command line, the environment and the disk, and
  both ran green here on git 2.40.1 (Records). The pipe dies with the one `git fetch` child and needs no process or
  socket that outlives it. The cache daemon is git's own code end to end, but it is a second process that listens on
  a socket for the whole fetch, and when our process is killed hard it keeps the credential in memory until its
  timeout, then lives on for a while after (measured: it was still up 12 seconds after a 2 second timeout). The
  doubt: the pipe relies on git passing descriptor 3 down to `git-remote-https` and to the helper, which POSIX does by
  default and git does not undo, but git does not promise it. What would settle it: the lead preferring git's own
  code over the shorter lifetime. The cache is then a drop-in swap inside `ProcessRepository.ts` (two more commands,
  `credential-cache store` before the transfer and `credential-cache exit` in the folder's release), and every law
  but F22's descriptor checks stays.
- **The lead's answer says the credential "reaches git on stdin".** In this design it reaches the helper on an extra
  input pipe, and git on the helper's stdout, never argv or env. With the cache daemon, it would reach
  `git credential-cache store` on its stdin. Either fits "not argv or env"; the first doubt picks between them.
- **The ticket's acceptance line still says "an askpass helper".** The lead rewords it on
  https://github.com/kamp-us/tea-fabrika/issues/1938 to "a credential helper" before the review; nothing else in the
  ticket changes. Findings 1.
- **Plain `http://` to loopback only, 85%.** Slice 1's plan said slice 2 lets `http://` through to a loopback host, for
  the HTTP test server and a local mirror. This plan narrows its list to `127.0.0.1` and `[::1]`: `localhost` is left
  out, since a hosts file can point it at another machine.

## Records read

- `AGENTS.md`, `kalfa/AGENTS.md` (Source control imports no kalfa package), `kalfa/git/README.md` ("Fetch"),
  `kalfa/git/GLOSSARY.md` (Credential, Credential slot, Filler, Stow), and the package manifest.
- Slice 1's approved plan, `.kalfa/quests/kalfa-git-fetch-credential-PLAN.md` on branch
  `fabrikalfa/kalfa-git-fetch-credential`: its "Slice 2" section, its scrub, its classes (e), (g), (o), (s), (t), (v),
  (y), its F18 to F20 (renumbered here, since https://github.com/kamp-us/tea-fabrika/pull/2386 took F18 to F21), and
  open question 1.
- Code on main: `kalfa/git/src/ProcessRepository.ts` (`PINNED`, `start`, `child`, `runner`, `firstBytes`,
  `TRANSFER_PINS`, `TRANSFER_FLAGS`, `calls.fetch`, `layer`'s `runIn`), `kalfa/git/src/Credentials.ts` (`Credential`,
  whose fields are one line each, no CR, LF or NUL), `kalfa/git/src/Remote.ts` (`isWebOrFile`, `HIDDEN`, `FetchFailed`),
  `kalfa/git/src/Repository.ts` (`make`'s `fetch`, `Raw["fetch"]`, which already hands the adapter the credential and
  `/process` ignores it), `kalfa/git/src/StandIn.test-support.ts` (records args, env and stdin bytes, no other
  descriptor), `kalfa/git/src/ProcessFetch.test.ts` (F10 checks the transfer's pins with `toContain`, its flags and
  env exactly), `kalfa/git/src/Remote.test.ts` ((y) draws only hosts that are not this machine),
  `kalfa/git/src/ProcessRepository.integration.test.ts` (F12 says the helper and ask-pass keys "only act over HTTP").
- The ticket and its comments, https://github.com/kamp-us/tea-fabrika/pull/2365's and
  https://github.com/kamp-us/tea-fabrika/pull/2386's bodies, and the open pull requests
  https://github.com/kamp-us/tea-fabrika/pull/2378 (kalfa/config) and https://github.com/kamp-us/tea-fabrika/pull/2390
  (a remote's own time limit, plan only so far).
- Decisions: 1712, 1715, 1746 ("a GitHub remote is plain git with a credential"). `rg -il` for `credential`,
  `askpass`, `credential helper|credential.helper` and `credential-cache|credential cache` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `docs`: only 1746 and the glossary map name a
  credential, and nothing says how git gets one.
- Installed versions from the lockfile: `effect` 4.1.3 (patched; the patch touches `TestConsole` and the arbitrary
  model only), `@effect/platform-node` 4.1.3, vitest 5.0.5. Read in the installed source: `ChildProcess`'s
  `additionalFds: { fd3: { type: "input", stream } }`, and `@effect/platform-node-shared`'s `NodeChildProcessSpawner`,
  which sets that descriptor to `"pipe"`, runs the stream into it and ends it when the stream ends; a spawn error names
  the command's arguments, never what the stream held.
- Run by hand by this plan step on the laptop's git 2.40.1, in scratch folders, with the env slice 1 pins (no user or
  system config, `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS=""`), against a small Node HTTP server in front of
  `git http-backend` that asks Basic auth for the user name `u s$(x)` and the password ``p `a` *x``:
  - **The pipe helper, from a shell and from a Node `spawn` with `stdio[3] = "pipe"`:** a fresh bare directory fetched
    with the fixed helper below and `-c protocol.http.allow=always` answered the remote's ref, exit 0. A wrong
    password failed exit 128 with `fatal: Authentication failed for 'http://127.0.0.1:<port>/x.git/'`, which holds no
    user name or password. With no helper, exit 128, `could not read Username ... terminal prompts disabled`. Without
    `protocol.http.allow`, exit 128, `transport 'http' not allowed`.
  - **git's cache daemon:** `git credential-cache --socket=<0700 folder>/sock --timeout=30 store` took the credential
    on stdin and started `git credential-cache--daemon <socket>`, whose argv holds only the socket path. `credential
    fill` with `-c credential.helper=cache --socket=...` gave it back for the stored host and refused another host. A
    folder of mode 0755 was refused ("permissions on your socket directory are too loose"). A socket path of about
    140 bytes worked, past the 104 bytes macOS allows a socket path. `credential-cache exit` ended the daemon. With
    `--timeout=2` and no `exit`, the daemon was still up 12 seconds later, and gone some minutes after.

## How others do it

- **git itself.** `gitcredentials(7)`: a credential helper is a program git runs with `get`, `store` or `erase`, feeds
  `protocol=`, `host=` and (with `credential.useHttpPath`) `path=` lines on stdin ending in a blank line, and reads
  `username=` and `password=` lines from its stdout. A helper value that starts with `!` runs in the shell. An empty
  `credential.helper` value clears the list above it. git ships `cache` (memory, over a socket) and `store` (a plain
  file). git asks a helper only when the server answers 401. (From memory, not fetched; the tryouts above saw each of
  these.)
- **GitHub CLI:** `gh auth setup-git` writes `credential.helper=!gh auth git-credential`, a helper that answers from
  `gh`'s own store. **Git Credential Manager:** a helper program. **VS Code:** `GIT_ASKPASS` pointing at a script that
  asks the editor over a local socket. **actions/checkout:** `http.extraheader` in the repository's config for the
  job. (All from memory, not fetched.)
- **Effect:** `Redacted` for the password; `ChildProcess` takes extra input descriptors with a stream, the shape a
  secret needs to reach one child only (read in the installed source).
- **Elm and Erlang/OTP:** nothing to borrow; neither runs git or holds a login for it.

The plain way, and the lead's answer, is a credential helper. What is ours is only how the credential reaches the
helper: a pipe that one child holds, in place of `gh`'s store or git's cache daemon.

## The shape

### The helper and the scrub (`kalfa/git/src/internal/credential.ts`, new, not an entry point)

```ts
// A sketch.
/**
 * The credential helper a fetch runs, as git's `credential.helper` value: fixed text, holding no secret, the same on
 * every fetch. git runs it in `sh` with the action as `$1`. For `get` it reads git's request from stdin up to the blank
 * line, then the first two lines of descriptor 3 (the protocol and the host the fetch was given), and prints the rest of
 * descriptor 3 only when git asked with both. Any other action reads its input and prints nothing. Descriptor 3 is read
 * once, so a second ask gets nothing.
 */
export const HELPER =
  '!f() { if [ "$1" != get ]; then cat >/dev/null; return 0; fi; ' +
  "rp=; rh=; " +
  'while IFS= read -r l && [ -n "$l" ]; do case $l in protocol=*) rp=${l#protocol=} ;; host=*) rh=${l#host=} ;; esac; done; ' +
  'IFS= read -r p <&3 && IFS= read -r h <&3 && [ "$rp" = "$p" ] && [ "$rh" = "$h" ] && cat <&3; }; f';

/**
 * What descriptor 3 carries: the URL's protocol and host as git names them in a request, then the credential in git's
 * helper format. The host is the URL's authority text as written (`Remote.Url` makes it the parsed host), since git
 * sends that text, port included. No line can break, since `Credential`'s fields hold no CR, LF or NUL.
 */
export const piped = (url: Remote.Url, credential: Credential): Uint8Array;
//   "https\nexample.com:8443\nusername=<u>\npassword=<p>\n", as UTF-8

/**
 * git's stderr with every occurrence of each non-empty secret replaced by `<redacted>`, in one pass of one alternation,
 * longest secret first, then cut to `most` bytes. The caller reads `most` plus the longest secret's UTF-8 length, so a
 * secret that the cut would split is whole when it is scrubbed.
 */
export const scrub = (stderr: string, secrets: ReadonlyArray<string>, most: number): string;
```

### The transfer (`kalfa/git/src/ProcessRepository.ts`)

```ts
// A sketch. `child` gains one optional input: bytes for descriptor 3, as an `additionalFds` input stream.
//   additionalFds: fd3 === undefined ? undefined : { fd3: { type: "input", stream: Stream.make(fd3) } }
// `Disk` gains `transfer`, a runner for the fresh directory that takes those bytes and how much stderr to keep.
interface Disk {
  readonly fs: FileSystem.FileSystem;
  readonly runIn: (path: string, extra?: Record<string, string>) => Run;
  readonly transfer: (path: string, fd3: Uint8Array | undefined, most: number) => Run; // env as runIn(path, { GIT_ASKPASS: "" })
  readonly kill: Duration.Duration;
}

const TRANSFER_PINS = [...slice1, "protocol.http.allow=always"]; // `Remote.Url` lets `http` through to 127.0.0.1 and [::1] only

// In calls.fetch, a sketch: only the transfer changes.
fetch: ({ url, under, credential }) =>
  Effect.gen(function* () {
    // ...probe, folder, init, alternates: as slice 1...
    const secret = Option.map(credential, (each) => ({
      bytes: piped(url, each),
      values: [each.username, Redacted.value(each.password)],
    }));
    const longest = Option.match(secret, { onNone: () => 0, onSome: (s) => Math.max(...s.values.map(utf8Length)) });
    const helper = Option.isSome(secret) ? ["-c", "credential.helper=", "-c", `credential.helper=${HELPER}`] : [];

    const moved = yield* disk
      .transfer(fresh, Option.getOrUndefined(Option.map(secret, (s) => s.bytes)), limits.bytes + longest)([
        ...TRANSFER_PINS, ...helper, ...TRANSFER_FLAGS, "--", url, `+${under}*:${SCRATCH}${under}*`,
      ])
      // The bytes are zeroed when the child is gone, after every ending.
      .pipe(Effect.ensuring(Effect.sync(() => Option.map(secret, (s) => s.bytes.fill(0)))));

    if (moved.code !== 0) {
      const stderr = Option.match(secret, {
        onNone: () => moved.stderr, // slice 1 already keeps it within limits.bytes
        onSome: (s) => scrub(moved.stderr, s.values, limits.bytes),
      });
      return yield* new Remote.FetchFailed({ url, code: moved.code, stderr });
    }
    // ...as slice 1: shallow check, for-each-ref, TooMany, { refs, stow }...
  }),
```

- **With `none`, the transfer is slice 1's, byte for byte:** no helper pin, no descriptor 3, the same env and the same
  stderr limit. Only the pin list gains `protocol.http.allow=always`, which F10 already reads with `toContain`.
- **Why the helper is reset first:** `-c credential.helper=` clears any helper above it. The fresh directory, the
  null user and system config and the pins already leave none; the reset keeps it so if a later git adds a source.
- **Why the protocol and the host ride in descriptor 3, not in the helper text:** the helper value is shell code. A
  host in it would be code too, and `Remote.Url` lets `$`, `(` and `` ` `` through in a host. In descriptor 3 they
  are data that `[ = ]` compares.
- **What a redirect does:** git follows an initial redirect (`http.followRedirects` defaults to `initial`), clears its
  credential, and asks the helper again with the new host. The helper has given descriptor 3 already, and it checks
  the host, so a redirect to another host or port gets no credential. curl, under git, drops a login on a change of
  host. F28 checks it on real git.
- **`/memory` does not change.** It needs no login, as slice 1 decided; its laws already check the slot is asked once,
  with the URL.

### The URL (`kalfa/git/src/Remote.ts`)

`isWebOrFile` takes `http://` when the authority is `127.0.0.1` or `[::1]`, with or without a port, with every other
rule of `https` (the parsed host equals the authority text, no user, query or fragment). The doc line and README say
so. Anything else under `http://` stays refused, `localhost`, `127.0.0.2`, `127.1`, `2130706433` and
`[::ffff:127.0.0.1]` included: the parser reads several of those as `127.0.0.1`, but the text is not that, so the
host check already refuses them.

### Where the credential lives, and for how long

| Where                                                            | How long                                                   | Reaches                                                                                       |
| ---------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| The filler's answer, a `Credential` whose password is `Redacted` | from `ask` to the end of the one call                      | `make`, then `raw.fetch` as an argument; nothing stores it                                    |
| The bytes for descriptor 3                                       | from `piped` until the transfer child is gone, then zeroed | the transfer's descriptor 3 only: a pipe that the `git fetch` child and its own children hold |
| The helper's output                                              | the one `get`                                              | git, over the helper's stdout pipe                                                            |

It never reaches a command line, the environment, a file, a socket, a config, stdin of any command, a span, a log or
an error. The JavaScript strings it was built from (the filler's own, `Redacted.value`'s) stay in memory until the
garbage collector takes them; JavaScript gives no way to wipe a string.

### What the README and the glossary gain

- `kalfa/git/README.md`, "Fetch": the slot item loses "In this version the git adapter does not hand a credential to
  git" and says how it does (the helper, descriptor 3, the host check, the zeroing, the scrub); the remote item says
  `http://` to `127.0.0.1` and `[::1]` is taken.
- `kalfa/git/GLOSSARY.md`: no change. "Credential helper" is git's own term and this plan coins no domain word.

## One value traced through

1. A filler answers `Some(Credential { username: "bot", password: <redacted "s3cret"> })` for
   `https://example.com:8443/r.git`, a named remote's configured URL.
2. `make` hands it to `raw.fetch` with the URL, as slice 1 does.
3. The probe, the folder, `init` and the alternates file run as in slice 1.
4. `piped` builds `https\nexample.com:8443\nusername=bot\npassword=s3cret\n`. `longest` is 6.
5. The transfer runs with slice 1's pins, `protocol.http.allow=always`, `-c credential.helper=`, `-c
   credential.helper=<HELPER>`, slice 1's flags, `--`, the URL and the refspec; env as slice 1's; descriptor 3 gets the
   bytes and is closed; stderr is read up to `limits.bytes + 6`.
6. The server answers 401. git runs `sh -c '<HELPER> "$@"' ... get` with `protocol=https`, `host=example.com:8443` and a
   blank line on its stdin. The helper reads `https` and `example.com:8443` from descriptor 3, both match, and it
   prints `username=bot` and `password=s3cret`. git retries with Basic auth and gets the pack. It runs the helper with
   `store`, which reads its input and prints nothing.
7. The child exits 0; the bytes from step 4 are zeroed. The call goes on as slice 1: the shallow check, `for-each-ref`,
   the answer and the stow.

With the password wrong, step 6 ends in a 401 again, git runs the helper with `erase`, and exits 128 with
`fatal: Authentication failed for 'https://example.com:8443/r.git/'`. The scrub finds neither value, and the call fails
`FetchFailed { url, code: 128, stderr }`. With `Credentials.none`, steps 4 and 5 add nothing to slice 1's transfer.

## Generators

`credentialArb` (slice 1's, in `Fetch.test-support.ts`) draws the credentials; this plan's laws add the classes below.

- (o) a drawn credential with canaries in both fields, 12 or more characters: spaces (leading and trailing too), `'`,
  `"`, `$()`, backticks, `%s`, `*`, `\`, `-`, `=`, `#` and non-ASCII text.
- (e) a password that holds the user name inside it, and a user name that holds the password.
- (g) stderr in which a secret starts a few bytes before `limits.bytes`, so a cut first would split it.
- (s) an empty user name, and an empty password, beside a non-empty other field.
- (v) a transfer that exits 1 or 128 with stderr that says both values, whole, inside each other and across the
  `limits.bytes` mark.
- (k) the slot answers `none`.
- (h) the helper asked for another host, the same host with another port, or another protocol.
- (a) the helper run with `store` and with `erase`, after a `get`.
- (w) a remote that asks no login while the slot gave a credential: descriptor 3 is never read.
- (r) a server that redirects to another loopback port.
- (t) a repository config that holds a way in over HTTP: `http.<url>.extraHeader` with a canary, `http.<url>.proxy` at a
  closed port, `http.<url>.sslVerify=false`, `credential.helper` and `core.askPass` that touch a file.
- (y) `http://127.0.0.1`, `http://127.0.0.1:<port>/p`, `http://[::1]:<port>/p`, which pass, beside `http://localhost/p`,
  `http://127.0.0.2/p`, `http://127.1/p`, `http://2130706433/p`, `http://[::ffff:127.0.0.1]/p` and `http://<user>@127.0.0.1/p`,
  which stay refused.
- (z) every ending of the call after the transfer started: an answer, `FetchFailed`, `TooMany`, `HistoryTooShort`,
  `RefNotCommit`, `TimedOut` (a hang, with `TestClock`) and an interrupt from outside.

## Laws

New laws only, F22 to F28, after the F21 that https://github.com/kamp-us/tea-fabrika/pull/2386 took. F1 to F21 stay as
they are, and run as they do: each provides `Credentials.none` or the recorder, so none of them reaches the new code
but the pin list. The stand-in gains a record of what each extra descriptor was given (its bytes, and the chunks
themselves, so F26 can see them zeroed). Seed 119120.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Kind                                                 | Generator                       | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Test file                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| F22, the credential reaches the transfer only, on the stand-in: with (o), the `fetch` command's pins hold `credential.helper=` and then `credential.helper=<HELPER>` (imported), after slice 1's pins and before the flags; its descriptor 3 got exactly `piped(url, credential)`; no other command got a descriptor 3; its env is slice 1's exactly (`GIT_ASKPASS: ""`); with (k), no helper pin and no descriptor 3; 50 runs                                                                                                                                                                                                                                                                                                                                                                                                           | test (`it.effect.prop`)                              | Effect Arbitrary: credentialArb | (o) put the password in the env as `Redacted`: the env differs from slice 1's, red; give descriptor 3 to every command of the call: red; put the helper pins before `credential.helper=`: the reset clears ours, red; (k) add the helper pins with `none` too: red                                                                                                                                                                                                                                                      | kalfa/git/src/ProcessFetch.test.ts                  |
| F23, `piped` and `scrub`, pure: `piped` is the URL's scheme, its authority text, then `username=` and `password=` lines, for `https`, loopback `http` with and without a port, and `[::1]`; `scrub` over (e), (g), (s) and (v) leaves no part of either non-empty value, puts `<redacted>` where each was, keeps every other byte in order, and answers at most `most` bytes; 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                   | test (`it.prop`)                                     | Effect Arbitrary: credentialArb | (e) replace the user name first, one value at a time: the rest of the password stays, red; (g) cut to `most`, then scrub: half the secret stays, red; (s) keep empty values in the alternation: every gap matches, red; (v) leave the values unescaped in the pattern: a `*` or `$()` value is read as a pattern, red; use the parsed host (`new URL(url).host`) in `piped`: a written capital letter no longer matches what git sends, red                                                                             | kalfa/git/src/internal/credential.test.ts           |
| F24, the scrub is wired: with (o), (e), (g), (s) and (v) on the stand-in, `FetchFailed.stderr` equals `scrub` of what git said, read with `limits.bytes` plus the longest value's UTF-8 length; with (k), stderr is as slice 1 keeps it; 50 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test (`it.effect.prop`)                              | Effect Arbitrary: credentialArb | (v) drop the scrub: red; (g) read stderr with `limits.bytes` only: a secret across the mark leaves its first half, red; (k) scrub with an empty list for `none`, through a pattern that matches the empty text: red                                                                                                                                                                                                                                                                                                     | kalfa/git/src/ProcessFetch.test.ts                  |
| F25, [secrets] every `/process` output: with (o) and each ending of (z), neither value is in any recorded argument, env value, stdin byte, file the recorder saw written, span name, attribute or event, log line or annotation, failure (`JSON.stringify`, `String`, `Cause.pretty` and each field) or the answer; the only place either appears is the transfer's descriptor 3; 50 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                | test (`it.effect.prop`)                              | Effect Arbitrary: credentialArb | (o) put the credential in the URL (`https://u:p@...`): red; write the credential to a file in the folder for the helper to read: red; hand it on the transfer's stdin: red; `Effect.logDebug` the password in the adapter: red; (z) put the stderr unscrubbed in `TimedOut`'s cause: red                                                                                                                                                                                                                                | kalfa/git/src/ProcessFetch.test.ts                  |
| F26, scrubbed after: for each ending of (z), once the call has ended, every byte of every chunk the transfer's descriptor 3 was given is 0; with (k) there is no such chunk; 50 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | test (`it.effect.prop`)                              | Effect Arbitrary: credentialArb | (z) zero only after an answer: a `FetchFailed` leaves the bytes, red; zero before the child ends: F22's descriptor bytes are zeros, red; drop the zeroing: red                                                                                                                                                                                                                                                                                                                                                          | kalfa/git/src/ProcessFetch.test.ts                  |
| F27, the URL: every passing text of (y) decodes to itself, and every refused one fails; slice 1's (y) cases (`http` to a host that is not this machine) still fail; 200 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | test (`it.prop`)                                     | Effect Arbitrary: urlArb        | (y) take `http` when the parsed host is `127.0.0.1`, with no text check: `127.1` and `2130706433` pass, red; take `localhost`: red; take `http` with a user: red                                                                                                                                                                                                                                                                                                                                                        | kalfa/git/src/Remote.test.ts                        |
| F28, real git and real `sh` over HTTP, CI only: a loopback server in front of `git http-backend` asks Basic auth for a drawn credential (o); with it the answer equals the remote's refs; with (k), and with another password, `FetchFailed`, whose stderr holds neither value; (w) a server that asks no login answers with a credential given; (r) a redirect to a second loopback server on another port: the second server saw no `Authorization` header and the call fails `FetchFailed`; (t) with each key in the repository's config, no request carried the canary header, nothing reached the proxy port, no touched file exists, and the fetch still answers; the helper alone under `sh`, with (h) and (a): it prints nothing for a mismatch and for `store` and `erase`, and the two lines byte for byte for a match; 5 runs | test (`it.effect.prop`), real git, `sh` and a socket | Effect Arbitrary: credentialArb | (o) `read` without `-r`: a `\` in a value is lost and the login is refused, red; drop `IFS=`: a leading space is lost, red; (h) drop the host check: the helper answers another port, red; (a) answer every action: `store` prints the credential, red; (r) compare only the protocol: the redirect target is asked and answered, red; (w) wait for descriptor 3 to be read before the child may end: the public fetch hangs to `TimedOut`, red; (t) run the transfer in the repository: the canary header arrives, red | kalfa/git/src/ProcessRepository.integration.test.ts |

Lint, type or test? All seven are behavior, so tests. No type changes: `Raw["fetch"]` already takes the credential, and
F17's type laws stand. No lint rule: the one shape rule a lint could hold ("no `Redacted.value` outside the transfer")
would fire in a filler, which must build the value, so it stays F25's plant.

**Host-only and CI-only laws.** No law needs launchd, a signal or the Electron app. F28 runs real git, a real `sh` and
real sockets, so it sits in `ProcessRepository.integration.test.ts`, which the laptop refuses by name: it runs in CI
and in a proof run the lead starts, never narrowly here. Why no stand-in will do: the stand-in proves what the adapter
hands git (F22, F24 to F26); only a real `sh` proves the helper reads and compares as written (CI's `sh` is `dash`, the
laptop's is `bash` as `sh`, and the tryout covered the second), and only a real git proves it passes descriptor 3 down,
asks the helper with the host, and drops the login on a redirect.

## Files

| File                                                | Owner | Product lines expected | Change                                                                                                                                                                                                                                     |
| --------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/git/src/internal/credential.ts                | build | 45                     | new: `HELPER`, `piped`, `scrub`                                                                                                                                                                                                            |
| kalfa/git/src/ProcessRepository.ts                  | build | 40                     | `child` and a `transfer` runner take descriptor 3 bytes and a stderr limit; `TRANSFER_PINS` gains `protocol.http.allow=always`; the helper pins, the zeroing and the scrub in `calls.fetch`; `layer` builds `transfer`; the header comment |
| kalfa/git/src/Remote.ts                             | build | 12                     | `http://` to `127.0.0.1` and `[::1]`, and the doc lines                                                                                                                                                                                    |
| kalfa/git/README.md                                 | build | docs                   | "Fetch": how the credential reaches git, where it lives, loopback `http`                                                                                                                                                                   |
| kalfa/git/src/StandIn.test-support.ts               | tests | tests                  | records each extra descriptor's bytes and keeps its chunks                                                                                                                                                                                 |
| kalfa/git/src/internal/credential.test.ts           | tests | tests                  | new: F23                                                                                                                                                                                                                                   |
| kalfa/git/src/ProcessFetch.test.ts                  | tests | tests                  | F22, F24, F25, F26; classes (e), (g), (k), (o), (s), (v), (z)                                                                                                                                                                              |
| kalfa/git/src/Remote.test.ts                        | tests | tests                  | F27, class (y)                                                                                                                                                                                                                             |
| kalfa/git/src/Fetch.test-support.ts                 | tests | tests                  | `credentialArb` gains (o)'s leading and trailing spaces and `#`, if it lacks them                                                                                                                                                          |
| kalfa/git/src/HttpRemote.test-support.ts            | tests | tests                  | new: the loopback server over `git http-backend` with Basic auth, a header log, a redirect and a proxy port, for F28                                                                                                                       |
| kalfa/git/src/ProcessRepository.integration.test.ts | tests | tests                  | F28, classes (a), (h), (r), (t), (w)                                                                                                                                                                                                       |
| .kalfa/quests/kalfa-git-fetch-credential-2-PLAN.md  | lead  | docs                   | this plan                                                                                                                                                                                                                                  |

No new workspace package, so no lockfile change. No new layer rule. No setting changes. No new entry point, so
the package's export law keeps its list.

## Who lands first, and the pull requests in flight

- https://github.com/kamp-us/tea-fabrika/pull/2390 (a call that reaches a remote has its own time limit) holds only
  its plan. Its build will touch `Settings.ts`, `make`'s fetch in `Repository.ts`, and perhaps how `/process` bounds the
  transfer. This plan touches neither of the first two, and in `ProcessRepository.ts` only the transfer's runner and
  its arguments. Whichever lands second takes main in; the meeting point is the one `disk.transfer(...)` line.
- https://github.com/kamp-us/tea-fabrika/pull/2378 is `kalfa/config`, with no shared file.

## Existing tools

- `kalfa/git/src/internal/credential.ts`: searched the package and `kalfa/` for a helper text, a scrubber or a
  credential encoder (`rg -n "credential.helper|scrub|redact" kalfa`) and found none; `Redacted` hides a value but
  cannot find it inside text. The helper is git's own protocol (`gitcredentials(7)`), written as `sh`; npm's
  credential helper packages speak to a keychain, not to one pipe. `scrub` is one `RegExp` of the escaped values; the
  escaping uses no package: `RegExp.escape` is in Node 26, which the package manifest's `engines` asks for, and if the
  package's TypeScript lib does not type it yet, a one-line escape of the regex characters does the job.
- The descriptor: Effect's own `ChildProcess` `additionalFds` input, read in the installed 4.1.3 source; no Node
  import.
- The transfer runner reuses `child`, `runner`'s reading and `firstBytes` with a wider limit, beside slice 1's `runIn`.
- The cache daemon was the other existing tool, git's `credential-cache`; the first doubt says why it is the
  runner-up.
- Tests: the stand-in as it is plus the descriptor record; `traced`, `credentialArb`, `urlArb`, `seedEach`. F28's
  server: `@effect/platform-node`'s HTTP server (already a dev dependency) or `node:http`, the tests step's pick, with
  `git http-backend`, git's own CGI server; searched the repo for an HTTP git test server and found none.

## Is this a setting?

- **The helper, descriptor 3, the reset:** no. Each closes a way the credential could reach a place other than git or
  a host other than the URL's.
- **Loopback `http`:** no, 85%. A setting to allow `http` elsewhere would send a password in the clear.
- **The scrub:** no. A failure that holds a secret is never wanted.
- **Following redirects:** no new pin. git's default follows the first redirect; the helper's host check and curl keep
  the login on the URL's host, and F28 shows it. Pinning `http.followRedirects=false` would break a renamed GitHub
  repository's redirect for no gain the check does not give.

## New names

- `credential helper`, `credential.helper`: git's own (https://git-scm.com/docs/gitcredentials).
- `HELPER`, `piped`, `scrub`: module-private code names inside `internal/`, not domain words. `piped` says what the
  bytes are for; `scrub` is the usual word for taking secrets out of text.
- No new glossary word.

## Validation

- tests step: each new or changed law file alone, such as
  `nice -n 15 pnpm exec vitest run kalfa/git/src/internal/credential.test.ts`, then `ProcessFetch.test.ts` and
  `Remote.test.ts`, each red for the reason its row says before the build. Each plant by hand, undone. The
  integration file is not run here.
- build step: the same files green, then `pnpm format` and `pnpm lint`.
- The lead runs the changed set, the typecheck and a proof run of F28 and slice 1's real-git fetch laws before the
  review.

## Size

1. Slice 2, the credential reaches git through the helper: 97 lines (`internal/credential.ts` 45,
   `ProcessRepository.ts` 40, `Remote.ts` 12), the README, and about 600 lines of laws and the HTTP test server. It
   lands whole: a remote that needs a login fetches on `/process`, and ticket 1938 closes.

About 97 product lines, 80% sure: the doubt is the transfer runner, which may need more lines to carry descriptor 3
through `child` than sketched. About 4 agent hours. Steps: tests, build, one review and one likely send-back, at about
$12 a step on list prices as slice 1 priced them: tests and build on Sonnet, the review on Opus.

Estimate: 4 steps, $48

## What this cannot tell us

- That every git from 2.38 passes descriptor 3 down to `git-remote-https` and to the helper. It did on 2.40.1 here;
  F28 on CI's git is the proof for that version only.
- That the helper reads the same under every `sh`. It ran under the laptop's `sh` (`bash`); F28 runs it under CI's
  `dash`. A system whose `sh` is neither is not seen.
- That a same-user process cannot read the credential. While the fetch runs, a process of the same user could read
  descriptor 3 through the system's process tools, as it could read an environment; that user is one trust zone.
- That the password leaves our memory. The zeroing covers the bytes we built; the strings stay until the garbage
  collector takes them.
- How Windows behaves: Effect calls extra descriptors on Windows unverified, and the helper needs `sh`. This package
  states no Windows support, and nothing here tries it.
- That a server cannot learn the credential and echo it. A server that asks for the login gets it; the scrub only keeps
  its echo out of our failure.
- That the cache daemon, the runner-up, would end on its timeout soon enough after a hard kill: it was still up 12
  seconds after a 2 second timeout, and the exact time was not measured.

## Calls taken

- A credential helper fed by descriptor 3, over git's cache daemon: 80% (the first doubt).
- The protocol and host ride in descriptor 3 and the helper text is fixed: 95%. A host in shell text is code.
- The host compared is the URL's authority text, as git sends it: 90%. `Remote.Url` already makes it the parsed host
  but for capital letters, and git sends the text.
- The helper answers only `get`, once: 90%. git's `store` and `erase` need nothing back.
- With `none`, the transfer is slice 1's but for one pin: 95%. F10 stays green as written.
- Loopback `http` is `127.0.0.1` and `[::1]` only, `localhost` left out: 85% (the last doubt).
- The scrub is slice 1's approved rule, now a pure function: 90%.
- The bytes are zeroed after every ending: 85%. It is cheap and testable; it does not reach the strings, which this
  plan says.
- No `http.followRedirects` pin: 80%. F28's redirect case is what would show it wrong.

## Open questions

None.

## Findings

1. **The ticket's acceptance line still names askpass.** https://github.com/kamp-us/tea-fabrika/issues/1938 says
   "`/process` hands the credential to git through an askpass helper, never in a command line or a URL", and the parent
   ruling on https://github.com/kamp-us/tea-fabrika/issues/1750 says the same. The lead's answer replaces it with a
   credential helper. Proof: the ticket body as read on 2026-11-28. The lead edits the acceptance line; the review
   checks against the edited one.
2. **F12's title will be half wrong after this lands.** `kalfa/git/src/ProcessRepository.integration.test.ts` says the
   helper and ask-pass keys "only act over HTTP ... which this file does not reach". After F28, the file reaches HTTP.
   The tests step rewords that title when it adds F28; it is listed so the review checks it.
