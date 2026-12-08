---
summary: Whether a laptop (macOS) and a CI box (Linux) can close a Python or Go child's world with standard OS tools (empty env, no credential files, empty home, no network except one inherited socket), so the host-sends tier is honest in v1, what each OS leaves open, whether the planted-key cheat test runs with no real keys, and whether a Wasm component is a cheaper tier; I ran the macOS recipe on a Python and a Go child.
---

# Closing a non-Effect child's world: what a laptop and a CI box can honestly do

The question: can the host start a Python or Go child so that it has an empty environment, no credential files, an empty
home and no network except one socket it inherited from the host, using only standard OS tools? And can that be tested
without real keys? Every spelling below is a placeholder. Words as in [flow-hostgrant.md](flow-hostgrant.md): the **grant**
is the run's list of allowed (permission, object) entries, a **lease** is one credential drawn from it, the **host**
starts the child and holds the keys. A **canary** is a fake secret I plant so a leak is visible.

## The answer

**Yes for `host-sends`, on macOS today and on Linux CI with one setup step. No for an honest `lease` in v1. No for Wasm
as a v1 tier.**

1. **The recipe is small and standard.** macOS: `sandbox-exec` with a `(deny default)` profile that imports the system's
   own `system.sb`, plus three allow lines (run this program, read its directory, read its runtime). Linux: bubblewrap
   with `--unshare-all --clearenv --die-with-parent --new-session`, an empty root, and read-only binds for the program
   and its runtime. The host gives the child its **stdin and stdout as one socket pair** and nothing else. No new
   sandbox is written.
2. **I ran it on macOS** (14.3.1, a Python 3.14 child and a Go 1.27 child, canaries only, no real keys, 0.6 s a run).
   With no sandbox every door was open. With the profile: env empty, planted key file denied, real home denied, TCP to
   localhost denied, UDP denied, a Unix socket path denied, DNS denied, exec of another program denied. The one
   inherited socket worked in both languages and the host saw exactly one message. See "Traced on a real shape".
3. **I could not run Linux.** My machine is a Mac and Docker was off. The Linux recipe below is from the bubblewrap
   README, man page and source, and the kernel man pages. Treat it as 60% until a CI job runs the same cheat test.
4. **Two things the tools do not do for you.** Neither tool clears the environment on macOS (the host must build it:
   I passed a planted key and the sandboxed child read it). And a file descriptor the host forgets to close goes
   straight into the child (bubblewrap's own source says "any passed in fds have been passed on to the child").
5. **The cheat test from [flow-hostgrant.md](flow-hostgrant.md) P5 runs with no real keys, on a laptop too.** Plant fake
   secrets, run a hostile child through the same recipe, count what leaked. It is 139 lines for two languages on one OS.
   Make it a **preflight the host runs at start**, not only a CI job: the tier prints `host-sends` only when this
   host just passed it, else `claim` with the reason. That gives every non-Effect step a real tier instead of every one
   printing `claim` (Dec 69).
6. **`lease` is not cheap to make honest.** It needs the network open to one service, and neither OS tool names a
   domain. macOS Seatbelt matches addresses, not names; the only maintained answer is a host proxy with a domain
   allowlist (sandbox-runtime). That proxy cannot say "this repository", which is the gap [flow-hostgrant.md](flow-hostgrant.md)
   P1 already found, and on macOS it hits the Go trust store bug (I reproduced it). Ship `claim` and `host-sends`
   in v1. Keep `lease` as a named tier for later.
7. **Wasm is the better closing and the worse deal.** A component starts with no env, no files and no network unless
   the host adds a flag, on every OS, with no kernel feature. But Python native packages have no official Wasm builds,
   Go needs a new toolchain, friends must ship a built `.wasm`, and a TypeScript host cannot embed Wasmtime directly.
   Spike it after v1. It does not replace the stdio wire in v1: `wasmtime run` speaks stdio too.

**Cost** (new work on top of the wire in [flow-hostgrant.md](flow-hostgrant.md) P9, which priced one OS at 200 lines
and 4 hours): about 420 lines with tests in 6 files, 9 to 10 agent hours, $0 in model runs, for both OSes plus the
preflight (P8 table). Dropping `lease` from v1 removes P9's lease draw and live-lease store, about 230 lines and 4.5
hours, so the net against P9 is about +190 lines and +5 hours. A Wasm spike is one agent day and about 150 lines, only
if the owner wants it.

**How sure.** 85% on the macOS recipe (I ran it, on one OS version and two runtimes). 60% on the Linux recipe (read, not
run). 75% on dropping `lease` from v1. 80% on the preflight design. 55% on "Wasm later, not now".

**Strongest result.** The canary test can be written so it cannot hurt: it only ever reads paths I planted. A recipe
that fails leaks nothing real, so the test is safe on a laptop that holds real keys. [flow-hostgrant.md](flow-hostgrant.md)
said to run it only on a CI box for that fear. The fear goes away if the probe never names a real path.

## Ranked lessons

1. **steal: Start from empty and add, never start from open and subtract.** Seatbelt's `(deny default)` is the model
   Chromium's own macOS design uses: "The profiles deny resource access to anything not explicitly allowed"
   ([Chromium Mac sandbox design](https://github.com/chromium/chromium/blob/main/sandbox/mac/seatbelt_sandbox_design.md)).
   bubblewrap starts from "a new, completely empty, filesystem namespace where the root is on a tmpfs"
   ([bwrap man page](https://github.com/containers/bubblewrap/blob/main/bwrap.xml)). I ran the empty version. Nothing
   I had not named was reachable, including `~/.ssh` contents, `/Users`, and `/Library/Preferences`.
2. **steal: The one door is a socket pair the host made, and the child gets it as stdin and stdout.** A socket the
   host created and passed down needs no `connect`, so a profile that denies all network still lets it work. I ran it
   in Python and Go. bubblewrap hands inherited fds on ("Any passed in fds have been passed on to the child anyway",
   [bubblewrap.c](https://github.com/containers/bubblewrap/blob/main/bubblewrap.c)). The sandbox-runtime proxy takes
   every resource as an inherited fd and ends when its "lifeline" fd closes
   ([srt-proxy](https://github.com/anthropic-experimental/sandbox-runtime/blob/main/docs/srt-proxy.md)). Using fd 0 and 1
   instead of an extra fd 3 means any wrapper that keeps stdio keeps the door. Logs go to stderr.
3. **avoid: Trusting the sandbox tool to clear the environment.** `sandbox-exec` has no env option
   (its local man page lists `[-f profile-file] [-n profile-name] [-p profile-string] [-D key=value ...]`, where `-D`
   sets profile parameters only). In my run the profile did not touch env, and a planted `PLANTED_ENV_KEY` reached the
   child. bubblewrap has the knob: `--clearenv` "Unset all environment variables, except for PWD"
   ([man page](https://github.com/containers/bubblewrap/blob/main/bwrap.xml)). The host builds the whole env as a
   plain object and never spreads its own.
4. **steal: On Linux the network is closed by a network namespace, and that also closes the side doors.** Network
   namespaces isolate "network devices, IPv4 and IPv6 protocol stacks, IP routing tables, firewall rules... port numbers
   (sockets)" and "the UNIX domain abstract socket namespace"
   ([network_namespaces(7)](https://man7.org/linux/man-pages/man7/network_namespaces.7.html)). So localhost inside is
   the sandbox's own loopback, not the host's, and an abstract socket the host listens on is invisible. bubblewrap
   `--unshare-net` gives "its own network namespace with only a loopback device"
   ([README](https://github.com/containers/bubblewrap/blob/main/README.md)). There is no resolver and no route, so DNS
   fails by itself. This is the part I could not run.
5. **avoid: Assuming the Linux CI box lets you do it.** Ubuntu 24.04 and later restrict unprivileged user namespaces
   with AppArmor ([Ubuntu's explainer](https://discourse.ubuntu.com/t/understanding-apparmor-user-namespace-restriction/58007)).
   sandbox-runtime says the restriction "allows `unshare(CLONE_NEWUSER)` but strips capabilities", so bubblewrap fails,
   and gives two fixes: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` or an AppArmor profile
   ([README](https://github.com/anthropic-experimental/sandbox-runtime)). GitHub's runner image does not set it: a pull
   request to disable it was closed unmerged
   ([PR 11489](https://github.com/actions/runner-images/pull/11489)) and the answer in the issue is the `sysctl` line
   ([issue 10443](https://github.com/actions/runner-images/issues/10443)). The image readme I read
   ([Ubuntu 26.04](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2604-Readme.md), which
   `ubuntu-latest` points to) does not list bubblewrap. Docker's default profile also blocks new namespaces except a
   user one ([seccomp table](https://github.com/docker/docs/blob/main/content/manuals/engine/security/seccomp.md)), so a
   CI job inside a container needs more. The preflight turns all of this into `claim` plus a reason, not a red build.
6. **open: Landlock as the fallback where user namespaces are blocked.** It needs no root and no namespace. But it
   covers the network door in pieces: TCP since ABI 4, abstract Unix sockets since ABI 6, pathname Unix sockets since
   ABI 9, UDP only since ABI 10 ([Landlock userspace API](https://docs.kernel.org/userspace-api/landlock.html)). On a
   kernel below ABI 10 a child can still send UDP, which is DNS, which is an exfiltration path. It also cannot restrict
   pipes and sockets that were already open ("files that do not come from a user-visible filesystem (e.g. pipe, socket)...
   cannot currently be explicitly restricted"), which is fine for our one socket and bad for a leaked one. The doc gives
   no distro map from ABI to kernel; the preflight reads the ABI and the canary decides. I did not look for a
   standard command line to apply a ruleset and the doc names none; assume it is a new tool.
7. **steal: A cheating child as the test, run as a preflight on every host start.** One hostile program tries every
   door and prints what it got. The host asserts: no canary in the output, zero hits on its decoy listeners, the wire
   reply arrived. It needs no keys and no real network, only loopback decoys. Chromium's design doc is the reason to
   run it every start and not once: the allow list depends on what system frameworks open, "Apple changes the
   resources that a system framework accesses"
   ([design doc](https://github.com/chromium/chromium/blob/main/sandbox/mac/seatbelt_sandbox_design.md)).
8. **avoid: Treating `system.sb` as empty.** Importing it is the standard way to make a profile that can start a
   process, and it is not nothing: on this Mac its file has 38 `global-name` lines for Mach services (log, notification center,
   `opendirectoryd`, `trustd`), lets the child read `/etc/passwd` and write `/dev/null`, and my run showed that
   `stat` on the real `~/.ssh` still answers (the existence of a path leaks, not its contents). There is no official
   language doc: "there is no official OS-provided documentation for the SBPL"
   (Chromium doc above) and `sandbox-exec` is marked "DEPRECATED" in its own man page. Chromium and
   sandbox-runtime both still depend on it. Record it as a platform risk, not a reason to skip.
9. **steal: A dead door kills the child; every frame is strict.** Deno's permission broker: "If anything goes wrong
   during brokering... Deno immediately terminates the process"
   ([security docs](https://github.com/denoland/docs/blob/main/runtime/fundamentals/security.md)). The sandbox-runtime
   decider protocol rejects a duplicate key, a `null`, an unknown field and a bad length, and stops on any of them
   ([srt-proxy](https://github.com/anthropic-experimental/sandbox-runtime/blob/main/docs/srt-proxy.md)). Both match
   what [flow-hostgrant.md](flow-hostgrant.md) P6 wants for the wire, and the frame rules are free to copy.
10. **avoid: A domain allowlist as the `lease` door.** On macOS "the Seatbelt profile allows communication only to a
    specific localhost port" where a host proxy listens, so names are matched by the proxy, not the OS
    ([README](https://github.com/anthropic-experimental/sandbox-runtime)). The README itself warns that allowing
    `github.com` "may allow for data exfiltration" and that domain fronting can bypass it. And a closed Seatbelt
    profile that denies `trustd` breaks Go's certificate check even against a real certificate (I reproduced this:
    `x509: OSStatus -26276`); the README names the switch that reopens it, `enableWeakerNetworkIsolation`, and says it
    "opens a potential data exfiltration vector". So `lease` on macOS costs a proxy, a trust hole and a name-level door.
11. **open: A Wasm component as a fourth tier.** What the docs show: a Wasmtime run gives a component nothing but what
    the flags add. The flags are off by default and named: `inherit-network`, `allow-ip-name-lookup`, `inherit-env`,
    `tcp`, `udp`, and filesystem `--dir`
    ([Wasmtime CLI flags source](https://github.com/bytecodealliance/wasmtime/blob/main/crates/cli-flags/src/lib.rs)).
    Python builds with `componentize-py`; NumPy-style native packages work only through "an unofficial build... since
    the upstream project does not yet publish WASI builds"
    ([matrix-math example](https://github.com/bytecodealliance/componentize-py/blob/main/examples/matrix-math/README.md)).
    Go builds with `componentize-go`, which "requires Go 1.27.1+"
    ([README](https://github.com/bytecodealliance/componentize-go/blob/main/README.md)); the component book's Go page
    says Go 1.25.5+, so the toolchain is still moving. I did not run any of it (see the end).
12. **avoid: Believing a language's own sandbox helps here.** Deno's flags and broker are real, but "all code
    executing on the same thread shares the same privilege level", and a permitted subprocess "runs as a separate program
    with its own permissions"
    ([security docs](https://github.com/denoland/docs/blob/main/runtime/fundamentals/security.md)). Python has none
    ("each past attempt has failed", [PEP 578](https://peps.python.org/pep-0578/)). The closing stays outside the
    process, as [flow-hostgrant.md](flow-hostgrant.md) lesson 10 says.

## Bubblewrap and the Linux kernel pages

Read in full: the [bwrap README](https://github.com/containers/bubblewrap/blob/main/README.md), the options of the
[man page source](https://github.com/containers/bubblewrap/blob/main/bwrap.xml), and the fd and network lines of
[bubblewrap.c](https://github.com/containers/bubblewrap/blob/main/bubblewrap.c). Facts that matter:

- It "is not a complete, ready-made sandbox with a specific security policy": "the level of protection... is entirely
  determined by the arguments passed". So the argument list is the security policy, and the host owns it. This is why
  the recipe must be one pure function with golden tests.
- `--unshare-all` is `--unshare-user-try --unshare-ipc --unshare-pid --unshare-net --unshare-uts --unshare-cgroup-try`.
  `-try` means a refused user namespace is skipped, not an error. For a security boundary use `--unshare-user`
  without `-try`, so a refusal stops the start and the preflight prints `claim`.
- `--disable-userns` (needs `--unshare-user`) stops the child making a nested user namespace, which would let it
  rearrange its mounts. `--new-session` stops terminal input injection ("CVE-2017-5226"). `--die-with-parent` kills the
  child if the host dies. `--cap-drop ALL` is the default for a non-root caller.
- It uses `PR_SET_NO_NEW_PRIVS`, so setuid programs do nothing inside.
- "Everything mounted into the sandbox can potentially be used to escalate privileges", so the recipe binds only the
  program, its runtime and an empty home, never `/`, a D-Bus socket or the host's `/tmp`.
- Placeholder recipe, assembled from the options above, **not run**:
  `bwrap --unshare-user --unshare-ipc --unshare-pid --unshare-net --unshare-uts --unshare-cgroup --disable-userns
  --clearenv --setenv HOME /home/step --die-with-parent --new-session --ro-bind /usr /usr --symlink usr/lib /lib
  --symlink usr/lib64 /lib64 --ro-bind <program dir> /app --dir /home/step --tmpfs /tmp --proc /proc --dev /dev --
  <program>`. The host spawns it with stdin and stdout set to the socket pair and every other fd closed.
- [user_namespaces(7)](https://man7.org/linux/man-pages/man7/user_namespaces.7.html) says unprivileged creation works
  "since Linux 3.8"; it does not mention the Ubuntu AppArmor rule. [namespaces(7)](https://man7.org/linux/man-pages/man7/namespaces.7.html)
  lists the types. Neither says anything about a host kernel that disables them, which is what the preflight is for.

## macOS: sandbox-exec and Seatbelt

Sources: the local man page and `/System/Library/Sandbox/Profiles/system.sb` and `bsd.sb` on macOS 14.3.1, the
[Chromium design doc](https://github.com/chromium/chromium/blob/main/sandbox/mac/seatbelt_sandbox_design.md), and the
sandbox-runtime README. I did not read the Apple Sandbox Guide PDF the Chromium doc links.

- `sandbox-exec` is deprecated by its own page, and the profile language has no Apple documentation. The shipped
  `.sb` files carry "The sandbox rules in this file currently constitute Apple System Private Interface and are subject
  to change at any time and without notice" (`bsd.sb`, header). So the host owns a small profile and a canary that
  catches a new OS breaking it.
- Rule order matters. The profile that worked, with paths shortened (`$APP` is the program's directory):

  ```
  (version 1)
  (deny default)
  (import "system.sb")
  (allow file-read-metadata)
  (allow process-exec* (literal "$APP/bin/child"))
  (allow file-read* (literal "$APP/bin/child") (subpath "$APP/lib"))
  ```

  The Python child needed its interpreter's real path (a Homebrew symlink resolves to a different directory) for both
  `process-exec` and `file-read*`. My first Python attempts failed with `Operation not permitted`: the exec rule named a symlink that
  resolves elsewhere, then `realpath` was denied until `file-read-metadata` was allowed. The Go attempts failed for about
  eight runs because my own driver read the wrong profile file; the kernel log showed the deny each time. The log line
  (`log show --predicate 'eventMessage CONTAINS "Sandbox:"'`, a deny line naming the operation and the path) is the way
  to debug a profile; put that in the recipe's error message.
- Network on macOS is closed by the profile, not a namespace. `network*` is denied by default, so localhost, UDP and name
  lookups fail. Unlike Linux, nothing is hidden: the host's loopback ports exist, and the profile is the only wall. That
  is why a decoy listener is part of the test.
- Inherited descriptors are not checked again. Reads and writes on the socket pair worked with `network*` denied.
  sandbox-runtime's Linux notes say the same of its seccomp filter: it "does not prevent operations on Unix socket
  file descriptors inherited from parent processes or passed via `SCM_RIGHTS`".

## sandbox-runtime: the one maintained wrapper

[sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime) is the same two tools behind one settings
file, and this repo already used it for the older version's `os` sandbox (`frozen/packages/fabrika/src/sandbox/os.ts`,
104 lines, with tests that skip where the sandbox cannot run, in
[the repo](https://github.com/kamp-us/tea-fabrika/blob/main/frozen/packages/fabrika/src/sandbox/os.ts)). What I read of
its 170 KB README: how it works, the platform notes, the network and Unix socket settings, the TLS section, the
security limits and the `srt proxy` decider page. What it adds over raw tools: path rules with mandatory deny paths,
a seccomp filter that blocks new Unix sockets on Linux, and a proxy. What it does not do for us: it is built to
allow some domains, not none, and it sets proxy environment variables, which is the opposite of "empty env". With
`allowedDomains: []` it denies all network, but whether it forwards one extra inherited fd through its own launcher I
could not tell from the README (open). Use it as the second choice: raw `sandbox-exec` and `bwrap` argv from one pure
function is smaller, has one policy owner, and can carry the socket on stdio, which every launcher keeps.

## Deno

Read as docs source: [security](https://github.com/denoland/docs/blob/main/runtime/fundamentals/security.md) (the
permission broker section and the subprocess warning). The broker is relevant only to a Deno child, and its path comes
in an environment variable (`DENO_PERMISSION_BROKER_PATH`), which a closed environment would remove. Take the
fail-closed rule and the numbered request and reply shape; do not use the broker as our door.

## Wasm: componentize-py, componentize-go, Wasmtime

Read: the [componentize-py README](https://github.com/bytecodealliance/componentize-py/blob/main/README.md) and its
examples (`cli`, `tcp`, `http`, `sandbox`, `matrix-math`), the
[componentize-go README](https://github.com/bytecodealliance/componentize-go/blob/main/README.md), the component book's
[Go](https://component-model.bytecodealliance.org/language-support/building-a-simple-component/go.html) and
[Python](https://component-model.bytecodealliance.org/language-support/building-a-simple-component/python.html) pages,
the Wasmtime [embedding page](https://github.com/bytecodealliance/wasmtime/blob/main/docs/lang.md), the CLI flag source,
and the [jco README](https://github.com/bytecodealliance/jco/blob/main/README.md). The TinyGo page I tried returned a
404, so I did not read TinyGo's component docs.

- What the closing is. The CLI flag source lists the opt-ins (`inherit-network`, `inherit-env`, `allow-ip-name-lookup`,
  `tcp`, `udp`) and describes the base option as "WASI CLI APIs, including filesystems, sockets, clocks, and random". The
  docs I read state the opt-ins but I did not read a sentence that says "off by default", and I did not run it.
  The WASI capability doc from [flow-hostgrant.md](flow-hostgrant.md) says a module "has no syscall instructions or
  built-in I/O facilities", which is the stronger source.
- Python is a real path. `componentize-py` v0.25.1 ships a 15 MB macOS binary, with a `sandbox` example that runs guest
  code with a timeout and a 40 MB memory limit. The one named limit in the README is that imports must resolve at the
  top of the module. Native extensions need unofficial WASI builds.
- Go is a moving path. The component book's Go page and the `componentize-go` README name different minimum Go versions,
  and the README points to a Go-side library that adapts `net/http` to the WASI interfaces. A friend's Go program that
  uses the standard `net/http` client would need that adapter or a rewrite.
- A TypeScript host has two routes: run `wasmtime run` as a child process and use stdio (no embedding), or transpile with
  jco and run in Node. Wasmtime's embedding page lists Rust and C first, then more through the C API
  ([lang.md](https://github.com/bytecodealliance/wasmtime/blob/main/docs/lang.md)); I read only the top of that list and
  did not see JavaScript there. I read only the jco README and did not check what its Node shims open.
- So Wasm does not replace the wire in v1. A custom import (`host.send(tool, args)`) would be a typed wire, but it needs
  an embedding host. A command component over stdio reuses the JSON-line wire and gets the same closing from the
  Wasmtime flags. It is a fourth way to start the same child, not a fourth tier.

## Traced on a real shape

The line (placeholder): `build --ticket 7 as b | review.check as r1 { changes max 2 -> b.fix } | ci.check as c { red ->
b.fix }`. `review.check` is Python, `ci.check` is Go. Both are started closed. Both send one request, `tracker.comment`.
The host's decoys: a loopback TCP port, a UDP port, a Unix socket file. Canaries: `PLANTED_ENV_KEY`, a file at
`<fake home>/.config/fakecloud/key`. These rows are what I ran, on the real tools (macOS 14.3.1, arm64), unless marked.

| Case | No sandbox (control) | Profile only, env passed | Profile and host-built env |
| --- | --- | --- | --- |
| Python: env canary | read | **read** (sandbox does not clear env) | empty (null) |
| Python: key file | read | denied | denied |
| Python: real home list | 157 entries | denied | denied |
| Python: TCP, UDP, Unix path to decoys | all connected, host saw 3 hits | denied | denied, host saw 0 |
| Python: DNS (`example.com`) | answered | denied | denied |
| Python: the wire, one line each way | worked | worked | worked, host saw one message |
| Go: same list | all open | not run | denied (env, key file, TCP, Unix path, DNS); wire worked |
| Go: system-root certificate check, real chain | ok | not run | ok |
| Go: same, with `trustd` also denied | not run | not run | **fails: `OSStatus -26276`**; wire still worked |
| Python: exec `/usr/bin/curl` | not run | not run | denied |
| Python: write to scratch | not run | not run | denied |

The awkward rows decide it. Column 2 shows the profile alone is not the closing: the host's env is half of it. The
`trustd` row shows what the Go trust issue really is: not a missing certificate, a denied Mach service. At `host-sends`
the child makes no TLS call (the host does), so the issue never bites and `trustd` can stay denied, which is the safer
setting. It bites only at `lease`.

Rounds: I ran each case several times on the same profile and got the same table, 0.6 s a run. (Rerun,
restart and a changed profile are the cases that break a once-only test; hence the preflight.) A third trace, not run:
a CI box with Ubuntu's AppArmor restriction, where `bwrap --unshare-user` fails with "Operation not permitted". The
preflight reports `claim` with the reason, and the pull request stays green.

What I did **not** try: an fd leak (a host that forgets to close a file), a child that forks, a child that reads
`/etc/passwd` for a name, a ten-hour run. Each is one more row in the probe; the fd leak is the one I would add first
because lesson 2 says the host, not the tool, causes it.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees or conflicts with an earlier file.

### P1. Ship two tiers in v1: `claim` and `host-sends`; keep `lease` as a name only

- The start fact's tier column holds `claim` or `host-sends` for each step. `lease` is reserved and the host refuses to
  print it until a host can show a per-name door that passes the canary.
- **Conflicts with** [flow-hostgrant.md](flow-hostgrant.md) P1 and P9 (three tiers; lease draw and live-lease store, about
  230 lines and 4.5 hours). **Agrees with** its P2 (a guarded need is served only at `host-sends`) and its note that
  a token cannot bind a send. Reason: an honest `lease` needs a name-level network door that costs a proxy and a Go
  trust hole on macOS (lessons 6, 10), and buys the program the whole token scope for up to an hour.
- Changes the index's Dec 69 (tiers per need, lean 75%) to two tiers in v1, still 75%, and Dec 70 (lease per step and
  round, 70%) to "later". It needs the owner's yes.

### P2. The closing recipe is one pure function with golden tests

- Input: a spec `{ program dir, runtime dirs (read-only), env (a plain object the host built), channel fds }`.
  Output: the full argv for the OS and, on macOS, the profile text. No process is started in the function.
- Tests: golden argv and golden profile text for each OS, written on any machine. About 60 lines for macOS, 50 for
  Linux, 80 lines of tests, in 2 files. A host test starts it.
- **Agrees with** index lesson 15 (a pure core with a thin shell) and [flow-hostgrant.md](flow-hostgrant.md) P5 ("use
  the OS's own tools... not a new sandbox"). **Replaces** its "pick one in a spike; I did not compare runners": the
  comparison is lesson 10 and the sandbox-runtime section; take raw tools, keep sandbox-runtime as the fallback.

### P3. The channel is stdin and stdout as one socket pair

- The host creates a socket pair and gives the child its end as fds 0 and 1. Logs go to stderr. Frames are
  `{ tool, args, key }` as in [flow-hostgrant.md](flow-hostgrant.md) P6, with the strict rules of lesson 9: length
  prefix, UTF-8, no duplicate key, no `null`, no unknown field, a `hello` with a version. The host exits the child when
  the socket breaks.
- **Agrees with** hostgrant P6 (an inherited socket) and refines it: stdio, not "an extra fd", so any launcher keeps
  it and a Wasm command component uses the same wire.
- **Open**: a friend's Go or Python library that prints to stdout. A closed world cannot stop it; the first frame that
  is not valid ends the run as `broke`.

### P4. The canary preflight, run at host start and cached per (host, recipe hash)

- A fixed probe child tries: read its env and a planted file under a fake home, list a planted directory, connect to a
  loopback TCP and UDP port and a Unix socket path the host holds, resolve a name, exec another program, write outside
  its directory, read a planted open fd the host "forgot" to close, and use the wire. It prints one JSON line.
- The host passes if: no canary string appears, every decoy saw zero hits, the wire worked. Then it prints
  `host-sends` for steps on this host. If the recipe cannot start (no `bwrap`, a user-namespace refusal) or any canary
  leaks, the tier is `claim` and the start fact says which check failed.
- The probe names **only planted paths** (lesson in "Strongest result"), so it is safe on a machine with real keys.
  Cost: about 120 lines for the driver and probe, 1 file, 2 agent hours, plus a Python and a Go probe each under 40
  lines (I wrote both and they ran).
- **Changes** [flow-hostgrant.md](flow-hostgrant.md) P5's "run it on a CI box" to "run it on every host at start; CI
  runs it too". **Changes** [flow-caprouting.md](flow-caprouting.md) P5's last row ("a program in another language uses
  only the path the host gave it: not provable") to "proved by the host, per host, at start, for the tested doors", with
  the list of doors on the start fact. It stays "not provable" for the checker. **Fits** [flow-redteam.md](flow-redteam.md)
  as a rung under L0: L0 tests the checker against flows, this tests the world against a hostile process, for $0.

### P5. What a CI job must do to run it

- macOS runners: the repo already uses `macos-15` for three jobs. Whether `sandbox-exec` works on a hosted runner I did
  not check (open). If it does not, the macOS test is laptop-only and CI prints `claim` there.
- Linux runners: install `bubblewrap`, then `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`, then run the
  preflight. If either step is not allowed, the job reports `claim` and still passes. `ubuntu-latest` was 26.04 per the
  runner README at publish time; its AppArmor setting I did not read.
- The test never needs `TURBO_API` or any real key. It does not call `launchctl`, send a signal outside its own child, or
  start Electron, so the repo's rule on host tests holds. It does spawn one child, which my run did on this laptop with
  a 20 second timeout and no kill of any process but its own.

### P6. Wasm: one spike after v1, not a tier

- Spike: build a 30-line Python component and a 30-line Go component that speak the P3 wire over stdio; run with
  `wasmtime run` and no `-S` flag; run the same probe. About 150 lines, one agent day, $0. It also prices friend effort
  (a build step, a toolchain pin).
- **Answers** [flow-hostgrant.md](flow-hostgrant.md) lesson 12 and the index's open question: not a fourth tier now.
  **Keeps** hostgrant P6 (the wire stays). Revisit if componentize-go and native Python wheels settle, or if the
  checker's JSON declaration is generated from a WIT world (flow-types and flow-cwl say a declaration is the contract;
  WIT is another typed contract, and a conversion would be one more thing to keep in step).

### P7. What D71 prints now

- `covered: all needs fit the script's list. Held by: host-sends (3 steps), claim (1 step: this host failed the canary
  probe: user namespace refused).` The reason string comes from P4. **Agrees with** hostgrant P8 and index lesson 9.

### P8. Cost, all in one table

| Piece | Lines (with tests) | Files | Agent hours |
| --- | --- | --- | --- |
| P2 recipe function, both OSes, golden tests | 190 | 2 | 3 |
| P4 preflight driver, one probe each for Python and Go | 200 | 3 | 3 |
| P3 stdio socket-pair wire (reuse hostgrant P6's 220) | 0 new | 0 | 0 new |
| P5 CI job steps for Linux and macOS | 30 | 1 | 1 |
| Debugging a profile or a bubblewrap argv on a new OS version | 0 | 0 | 2 to 3 |
| Total new on top of hostgrant P9's wire | about 420 | 6 | 9 to 10 |
| Dropped from hostgrant P9 (lease draw, live-lease store) | about -230 | -2 | -4.5 |
| Net against hostgrant P9 | about +190 | +4 | about +5 |
| Wasm spike (P6), optional | 150 | 2 | 8 |

The Linux row is a guess until a CI job runs it. The hours for "debugging a profile" are a real cost: I lost three
runs of time on exec denials that the kernel log explained in one line.

## What this cannot tell us

- **Linux was not run.** Everything on bubblewrap, namespaces, AppArmor and Landlock is from documentation and source.
  The placeholder `bwrap` line has never been executed by me. Which Python runtime paths a Linux child needs
  (`/usr/lib/python3`, site-packages, a venv) is unmeasured; on macOS the Python child needed its interpreter's real
  directory, and that is where the compatibility hours go.
- **One macOS version, two runtimes, one machine.** Apple can change `system.sb` in an update, and the shipped files say
  so. I did not test an older or newer macOS, a hosted runner, or Intel.
- **No fd-leak, fork or long-run test**, and no test of what `system.sb`'s 38 Mach services let a child do beyond what I
  probed (DNS, TLS trust and exec were denied or allowed as stated). I did not audit them one by one.
- **Wasm was not run.** I downloaded the Wasmtime and componentize-py release for macOS and checked the
  componentize-py checksum against the published file, then the environment's permission check refused to run the
  downloaded program, so I stopped and removed it. Everything under Wasm is from docs and sample READMEs.
- **sandbox-runtime forwarding of an extra fd**, and whether its launcher keeps fds 0 and 1 as a socket. I read selected
  parts of a 170 KB README, not its source.
- **Ubuntu 26.04's AppArmor setting** on the hosted image, and whether `ubuntu-latest` still means 26.04 in this repo's
  CI today. I read the image readme and the setup script's sysctl lines (no userns line), not a run log.
- **How many friends can live with "no network".** A Python library that phones home for a license, a Go program that
  calls a metrics endpoint, or any step that must run `git push` fails closed here. The tier is honest; it may be
  narrow. [flow-hostgrant.md](flow-hostgrant.md) P6 already left `git push` open, and so do I.
- **Whether the start fact's tier column is read** (hostgrant and redteam ask the same).

## Sources I could not read, or read only partly

Read as raw text, in full or in the parts named above: bubblewrap README, man page source and the fd and network parts of
`bubblewrap.c`; Landlock's userspace API source (`landlock.rst` from the kernel tree, the rules, ABI, limitation and
build sections); the man7 pages for network_namespaces(7) (full), namespaces(7) and user_namespaces(7) (searched);
sandbox-runtime's README (the how-it-works, platform, network, Unix socket, TLS, filesystem and security-limit sections)
and `docs/srt-proxy.md` (command line, framing, the start of the protocol); Deno's security docs source (the
permission broker and subprocess sections) and a search of its permissions reference; Chromium's Mac sandbox design
doc; the local `sandbox-exec` man page, `system.sb` and `bsd.sb`; Docker's seccomp table; GitHub's runner-images README,
the Ubuntu 24.04 and 26.04 readmes, issue 10443's comments (through `gh`) and PR 11489's state; Wasmtime's CLI flag
source and `lang.md`; componentize-py's README and five example READMEs; componentize-go's README; the component
book's Go and Python pages (page text stripped by me); the jco README (searched, not read).

Read only through a summarizing step: a **web search** summary for the Ubuntu AppArmor restriction and the runner-images
workaround, which I then checked against Ubuntu's own explainer (read as raw text, its first 5,000 characters) and the
issue's comments. I did not use a summarizing page fetch for anything else.

Could not read or did not read: the Apple Sandbox Guide PDF; Apple's `sandbox_init` documentation (there is none public
for the profile language); the Qualys write-up of three bypasses of Ubuntu's restriction (linked from Ubuntu's page);
Landlock's admin guide and any list mapping ABI numbers to kernel and distro versions; TinyGo's component docs (the page
404ed); the componentize-py issue list and any statement of its Windows or older-macOS support; Wasmtime's component and
`wasi:sockets` implementation source, and any sentence saying the flags are off by default; the WASI p3 status; Go's own
source for how it reaches the macOS trust service (my evidence there is the reproduced error, not a source); sandbox-runtime
source and its CI setup.
