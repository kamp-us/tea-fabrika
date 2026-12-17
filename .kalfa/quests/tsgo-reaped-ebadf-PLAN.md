Plancheck-Version: 3

# Plan: once Node has seen tsgo exit, code-graph sends it nothing (ticket 2780)

This is today's tooling: the pnpm patch of `@demlik/code-graph@0.15.0`. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2780, found in https://github.com/kamp-us/tea-fabrika/pull/2767 (ticket
https://github.com/kamp-us/tea-fabrika/issues/2758, plan [tsgo-exit-cause-PLAN.md](tsgo-exit-cause-PLAN.md)).

**Answer first.** Still broken on main at 2f01934: `gone` in the patch maps only `isGone(error)` errors, and `program()`
and a program's own `close` send requests without asking whether Node has seen the server exit.

The ticket's likely fix (in `gone`, map any error to `TsgoServerExited` once `exitOf(child) !== null`) is not enough. I
measured why on Node 26.13.0: when Node reaps a child, it closes both pipe fds (stdin and stdout are `destroyed`), and
native-preview's channel still holds their numbers. The next `open` in the process gets the lowest free number, which is
one of them. Then a request does not fail at all: its write lands in that other file.

```text
exit null SIGKILL  stdin destroyed true  fd 21
write EBADF                      <- the ticket's symptom
new fd 21 same? true             <- an unrelated openSync takes the freed number
write ok into reused fd          <- the request's bytes land in that file
```

So the rule is a check before the request, never a mapping after it: **once Node has seen the server exit, the session
sends nothing.** One small guard, `ensureAlive()`, goes first in `program()` and in a program's own `close`. The session's
`close` already skips the disposes then, and it must also skip `api.close()`, which would send a `release` for a snapshot
the dead server never let go. A new law L5 sits beside L3 in `scripts/code-graph-tsgo-exit.integration.test.ts`, on a
real tsgo, and it also hands the freed fd numbers to files of its own, so the wrong fix turns it red.

## Doubts

- **D1. The freed fd numbers close one loop turn after the reap, and the law can wait for that (85%).** Node destroys
  the streams in the child's `exit` handling, and a handle's close finishes on a later turn. The law polls
  `/proc/self/fd/<n>` until neither number points at the old pipe. What settles it: L5's `free` scenarios see the raw
  `EBADF` with the guard planted out, as the ticket did.
- **D2. The law can take both freed numbers before anything else in the vitest worker does (80%).** `open` returns the
  lowest free number (open(2)), so the law opens files right after the wait, with no loop turn, until it holds both. If
  another owner took one first, the scenario fails and names that owner. What settles it: the builder runs L5's `taken`
  scenarios 20 times in a row; any miss there and the scenario asserts on the numbers it did take, with at least the
  write side required.

## How others do it

- **Erlang/OTP.** A port's owner learns of its death by message (`{Port, {exit_status, S}}`, `{'EXIT', Port, Reason}`).
  After that the port is closed, and `port_command/2` on a closed port raises `badarg` at the send site; the runtime
  never writes to the old descriptor (https://www.erlang.org/doc/apps/erts/erlang.html#port_command/2). This plan does
  the same: the guard is the send site's check, and `TsgoServerExited` is our `badarg`.
- **Elm.** No child processes; a dead port's subscription simply stops. Nothing to borrow beyond "the runtime owns the
  handle".
- **POSIX and Node.** `open` returns "the lowest-numbered file descriptor not currently open for the process"
  (https://man7.org/linux/man-pages/man2/open.2.html). Using a number after its close is a known bug class, CWE-910, use
  of an expired file descriptor (https://cwe.mitre.org/data/definitions/910.html). native-preview's `SyncRpcChannel`
  reads the two numbers once (`stdin._handle.fd`, `stdout._handle.fd`) and passes them to `writeSync` and `readSync` for
  good; it never learns Node closed them (Findings).

Rejected:

- **The ticket's fix alone: widen `gone`.** It maps the `EBADF`, but only after the write was tried, and when the number
  was reused there is no error to map: the bytes went into another file, and the read that follows reads that file
  (an EOF that `isGone` already turns into `TsgoServerExited`, so the law would pass while the harm happens). L5's
  `taken` scenarios exist to turn this red.
- **Widen `gone` as well as the guard.** With the guard in front, `exitOf` cannot become non-null inside a synchronous
  request, so the wider `gone` would be code no input reaches and no law can plant.
- **One guard on the channel**, overriding `api.client.channel.ensureOpen` on the instance so every request (program
  queries too) is checked. It covers more, but it reaches into a private method of a package we do not own, from a
  patch of another one. The right home for that check is the channel itself, upstream (Findings).
- **Hold a program's queries behind the guard too.** No public caller keeps a program across a loop turn
  (`loadInProcessGraph`'s `withProgram` opens, reads and closes in one synchronous call). Noted in Findings.

## What was read

Installed (`pnpm-lock.yaml`): `@demlik/code-graph@0.15.0` (patch hash `4daf7f29...`), its
`@typescript/native-preview@7.0.0-dev.20260707.2`, Node 26.13.0.

- The patch's `dist/chunk-3EVT6XKY.js` hunk (`openTypeSession`): `child` and `gone` (`isGone` only); `program()` wraps
  `openProject` in `gone`; the per-program close deletes from `live`, then `snapshot.dispose()` and
  `api.updateSnapshot({ closeProjects }).dispose()`, both wrapped in `gone`; `close` checks `live.size > 0 &&
  exitOf(child) !== null`, then `killServer`, then `api.close()` when nothing failed, else `api.client.close()`.
- The patch's `dist/tsgo-exit.js`: `exitOf`, `isGone` (`EPIPE` or the EOF text), `explain`, `TsgoServerExited`.
- native-preview `dist/api/syncChannel.js`: the fds are read once in the constructor; `writeAllBuf` and
  `fillReadBuffer` use them with no check but `ensureOpen` (`readFd < 0`, set only by its own `close`); `close()`
  destroys the streams, kills, sets both to -1, and swallows errors. `dist/api/sync/api.js`: `Snapshot.dispose()` runs
  its local cleanup and `onDispose` (which drops it from `activeSnapshots`) before its `release` request;
  `API.close()` disposes every snapshot still in `activeSnapshots` (each a request), then `client.close()`, which
  sends nothing.
- `dist/chunk-3EVT6XKY.js` `lazySession` and `loadInProcessGraph` (exported from `./resolve`): each lookup is
  `program()`, a synchronous read and the program's `close`; `dispose()` is the session's `close`. So after a loop turn,
  the first request a public caller makes is `program()` or the session's `close`.
- The existing laws, which this plan extends: `scripts/code-graph-tsgo-exit.test.ts` (L1, L2, plain) and
  `scripts/code-graph-tsgo-exit.integration.test.ts` (L3, L4). L3 gets a real tsgo through
  `tsgo_exports.openTypeSession` from `@demlik/code-graph/dist/chunk-3EVT6XKY.js` (typed by
  `scripts/code-graph-session.d.ts`) on a `plant()`ed tree in a `mkdtemp` folder; code-graph spawns native-preview's
  own tsgo binary. The law finds its server by `pidsWith(root)` (the `--cwd` in `/proc/*/cmdline`), kills it with
  `SIGKILL`, and then either `killUnseen` (block until `/proc/<pid>/stat` says `Z`) or `killSeen` (await 10 ms timers
  until the pid is gone from `/proc`, so Node has reaped it). The `/proc` readers live in
  `scripts/code-graph-tsgo-proc.test-support.ts`. `scripts/package.json`'s `test:integration` runs them; CI runs it in
  the scheduled full run on `ubuntu-latest` (`.github/workflows/scheduled.yaml`).
- Today, after `killSeen`: (e1) close with a held program and (e3, seen) close with nothing held already pass. `program()`
  and a held program's `close` after `killSeen` are the untested paths the ticket names.

Settled notes searched (`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`) for
"tsgo|EBADF|code-graph" and "file descriptor|child process|reap". Hits: `.kalfa/patterns/effect-reach-for-what-ships.md`
(Effect's `ChildProcess`, not this) and decision 0067 (agents as child processes, not this). Nothing settled on fd reuse.
The patch rules are [0046](../decisions/0046-we-build-on-kampus-libraries.md), as in the 2758 plan.

## The shape

Only `openTypeSession` in `dist/chunk-3EVT6XKY.js` changes (sketch):

```js
const child = api.client?.channel?.child;
const gone = (error) => isGone(error) ? new TsgoServerExited(child, { cause: error }) : error;
// Patched (tea-fabrika#2780): once Node has seen the server exit, it has closed the pipe fds, and their numbers can
// already belong to another file. So no request is sent: the session fails before it writes.
const ensureAlive = () => {
  if (exitOf(child) !== null) throw new TsgoServerExited(child);
};

program: (input) => {
  ensureAlive();
  const configPath = virtualConfigPath(tsConfigPath, opened++);
  // ...as today: openProject wrapped in gone, live.add(snapshot)
  return typeProgramOf(project, () => {
    live.delete(snapshot);
    ensureAlive();
    // ...as today: dispose and closeProjects wrapped in gone, virtualFiles.delete
  });
},
close: () => {
  const exited = exitOf(child) !== null;
  let failure = null;
  try {
    if (live.size > 0 && exited) failure = new TsgoServerExited(child);
    else for (const snapshot of live) snapshot.dispose();
  } catch (error) {
    failure = gone(error);
  } finally {
    live.clear();
    killServer(api);
    // A program whose own close met a dead server left its snapshot in API's active set, and API.close would send
    // its release. So after an exit, or a failure, only the client's own handles are dropped.
    if (failure === null && !exited) api.close();
    else api.client.close();
  }
  if (failure !== null) throw failure;
},
```

The rule each place keeps, from 2758: close fails exactly when it could not release what it holds. A held program whose
own `close` meets a dead server held a snapshot, so it throws `TsgoServerExited`; the session's `close` after that holds
nothing and stays quiet. `TsgoServerExited` from the guard has no `cause`, since no request was tried, the same as
`close`'s `exitOf` path today. Its `reason()` resolves at once from `exitOf`.

Is this a setting? No: whether to write to a closed descriptor is not a choice a repo makes.

The `pnpm-workspace.yaml` comment above `'@demlik/code-graph@0.15.0'` gets one more sentence after the 2758 one:
"tea-fabrika#2780: once Node has reaped it, no request is sent, since its fd numbers may belong to another file."

## One value traced

A caller holds `loadInProcessGraph(root)`. Its first lookup opens the session and returns. The kernel kills tsgo with
`SIGKILL`. The caller awaits something.

1. The loop turns. libuv reaps the child; Node sets `signalCode = "SIGKILL"`, emits `exit`, and destroys the child's
   stdin and stdout, closing fds 21 and 23.
2. The caller's code opens a log file and gets fd 21.
3. The caller asks `resolveExportOrigin(...)`. `withProgram` calls `session().program(...)`.
4. Today: `openProject` sends `updateSnapshot`; `writeSync(21, ...)` succeeds into the log file; `readSync(23, ...)`
   throws `EBADF`, raw (or, had 23 been reused too, reads that file). With this plan: `ensureAlive()` sees
   `exitOf(child)` is `{ _tag: "signal", signal: "SIGKILL" }` and throws `TsgoServerExited` with no `cause`. Nothing
   was written.
5. The caller's `dispose()` runs the session's `close`: `live` is empty, `exited` is true, so `killServer` (a no-op on
   a reaped child) and `api.client.close()`. It returns.

## Generators

- **(g) entry points after a seen death.** Fixed, not drawn: (g1) `program()` with nothing held; (g2) a held program's
  own `close`, then the session's `close`. These are the two places the ticket names, and g2's second half is the only
  path where `api.close()` would still send.
- **(h) the freed fd numbers.** Fixed: (h1) `free`, left closed, so a write gets `EBADF`; (h2) `taken`, both opened by
  the law as empty files, so a write succeeds into a file the law can read. h2 is the class that passes the old guard
  (`isGone` after the fact) and reaches the new one: without the new guard the call still ends in `TsgoServerExited`,
  and only the file's bytes show the harm.

Four scenarios, g × h. Not drawn by fast-check: the space is exactly these four paths, and each costs a tsgo start.

## Laws

| id  | law                                                                                                                                                                                                                                                                                                                                                                                                      | kind                                                                             | inputs                                                    | plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L5  | On a real tsgo over the planted tree, after the server is killed and Node has reaped it and closed its pipe fds: (g1) `program()` throws `TsgoServerExited` with no `cause`, and `reason()` gives `SIGKILL`; (g2) the held program's `close` throws `TsgoServerExited` with no `cause`, then the session's `close` returns. In the `taken` scenarios both of the law's files are still empty afterwards. | test, integration, `scripts/code-graph-tsgo-exit.integration.test.ts`, beside L3 | (g) × (h), four `scenario:` tests (fixed, see Generators) | (g1, h1): drop `ensureAlive()` from `program()`, so the raw `EBADF` comes out. (g1, h2): the ticket's fix instead of the guard (in `gone`, map any error once `exitOf(child) !== null`), so `TsgoServerExited` comes with an EOF `cause` and the write-side file holds a request. (g2, h1/h2): drop `ensureAlive()` from the per-program close, the same two ways. (g2, h1/h2): drop `&& !exited` from `close`'s `finally`, so `api.close()` sends the left snapshot's `release`: `EBADF` from `close`, or bytes in the file. |

How L5 reaches it, and why no stand-in will do: the bug is what Node does to a real child's pipes on reap and how the
kernel hands out fd numbers. A fake channel would only replay our guess of that. L1 and L2 stay the stand-in proof for
every rule that needs no process; L5, like L3, kills a real process, so it is `*.integration.test.ts`, runs in CI's
scheduled full run and on a cloud box, never on the laptop (`AGENTS.md`, "Checks").

Steps of one scenario:

1. `openSession()` as L3 does; for g2, `program()` first and keep it.
2. `pipeFdsTo(pid)`, new in the proc support file: the law's own fds whose `/proc/self/fd/<n>` link equals the child's
   `/proc/<pid>/fd/0` or `/proc/<pid>/fd/1` link (both ends of a pipe share its `pipe:[inode]`). Read before the kill;
   the law expects exactly two.
3. `killSeen(pid)` as L3, then `await fdsClosed(fds)`, new: poll every 10 ms, 5 s cap, until no number in `fds` links to
   its old `pipe:[inode]`.
4. For h2, `takeFds(fds, root)`, new, synchronous: `openSync` files `fd-<k>` under the plant with `w+` until both numbers
   are held, closing the ones it did not want; it fails, naming the holder's link, if a number above both comes back
   first. Registered with `onTestFinished` to close them.
5. The calls and assertions above. For h2, `fstatSync(fd).size` is 0 for both.

Budget: four tsgo starts on the three-file plant, about 1 s each, plus the waits; under 10 s, inside the 60 s limit.

## Files

| file                                               | change                                                                                                                                 | Product lines expected |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `patches/@demlik__code-graph@0.15.0.patch`         | regenerated with `pnpm patch` / `pnpm patch-commit`: `dist/chunk-3EVT6XKY.js` gets `ensureAlive`, its two calls and `close`'s `exited` | about 12               |
| `pnpm-workspace.yaml`                              | one sentence in the `@demlik/code-graph` comment block                                                                                 | 1                      |
| `pnpm-lock.yaml`                                   | the new patch hash, by pnpm                                                                                                            | (generated)            |
| `scripts/code-graph-tsgo-exit.integration.test.ts` | L5's four scenarios; the header comment names L5                                                                                       | 0 (about 80 test)      |
| `scripts/code-graph-tsgo-proc.test-support.ts`     | `pipeFdsTo`, `fdsClosed`, `takeFds`                                                                                                    | 0 (about 50 test)      |

## Size

1. **Law.** L5 and its helpers, one commit with a `Plant:` line per plant above. Red on today's patch: g1/g2 h1 raw
   `EBADF`; h2 bytes in the file. About 1 agent hour, most of it settling D1 and D2.
2. **Build.** The patch hunk, the workspace sentence, the lockfile. L3, L4 and L5 green; each plant seen red. Run with
   `nice -n 15 pnpm exec turbo run test:integration --filter=@tea-fabrika/scripts` on the cloud box. About 0.5 agent
   hour.

One pull request; slice 1 lands only with slice 2.

## Words

No new word for a glossary: `ensureAlive` lives inside a third-party package's patch, and no caller of a context of ours
sees it.

## Open for the lead

- **The upstream demlik issue.** The ticket says to name this in it. The 2758 patch comments still cite only
  tea-fabrika#2758, so it seems none was filed. 0046 says file it the same day; this step cannot. The lead files one
  issue for both (the `EPIPE`/EOF line and this reuse), and its URL goes in the `Patched (...)` comments.

## Findings

- **native-preview's channel writes to expired fds.** `SyncRpcChannel` in `dist/api/syncChannel.js` (7.0.0-dev.20260707.2)
  keeps the pipe fd numbers from spawn and checks only its own `close` (`ensureOpen`). Once Node reaps the child and
  closes the pipes, a request writes into whatever file now has that number, and reads from it (proof: the probe in
  "Answer first"). CWE-910. Upstream in microsoft/typescript-go: the channel should listen for the child's `exit` or
  keep its own dup of the fds. Not fixed here; this plan guards code-graph's own send sites.
- **A held program's queries are not guarded.** `typeProgramOf`'s methods (`symbolAt`, `exportsOf`, ...) send requests
  with no `ensureAlive`. Only a caller that keeps a program across a loop turn can hit it, and no public one does today
  (`withProgram` is synchronous). Worth naming in the upstream demlik issue.

Unresolved questions:

- demlik issue for 2758 + 2780: who files?
