---
summary: What the host must do so a program in another language (Python, Go) can reach an outside service only through access the run minted, and how fine GitHub can mint per send, read from WASI and the Component Model, Deno, GitHub App tokens, Fuchsia and this repo's grants.
---

# Making a program's declared needs binding when it is written in another language

The question: a friend writes a program in Python or Go. It shares no package with us and ships a JSON declaration with
`needs`. What must the host do so that program reaches an outside service only through access the run minted? Is it
enough that the program holds no key and the host passes a token scoped to the minted grant? What is the finest scope
GitHub can mint per send? Every spelling below is a placeholder. I say **grant** for the run's list of allowed
(permission, object) entries, minted once at start (flow-caprouting.md P4). I say **lease** for one credential the host
draws from a grant entry and hands to a program. I say **host** for the party that starts the program and holds the keys.

## The answer

The field agrees on this: **authority is what a process was handed at start plus what its door lets through. A
declaration is a request for that, never the thing itself.** Four parts follow.

1. **A key-less program with a scoped token is not enough.** It is a good second wall and a bad only wall. Three holes:
   the program may have other doors (its own key in the image, an inherited env var, a home directory, open network);
   the token is coarser than the grant (GitHub's grain is repository, then permission category, then read or write);
   and a token works for any call inside its scope for up to an hour, not only the sends the flow routed. So "a send
   outside the grant is denied" (flow-caprouting.md P4 rule 3) cannot be enforced by a token alone.
2. **The host must close the world, then keep one door.** Close: empty environment, no credential files, no network
   except one channel to the host. Door: the host receives the program's tool request, checks it against the grant and
   the live permission check, then makes the call itself with a token the program never sees. Python and Go have no
   in-process sandbox, so the closing must happen outside the process (OS, container, or Wasm).
3. **Finest GitHub mint per send:** a list of repositories (up to 500) times named permission categories at `read` or
   `write` (`admin` for a few), valid for one hour, revocable. There is no field for branch, path, pull request,
   endpoint, method or single use. One token per send is possible, but it still opens everything its category opens.
   `contents: write` alone covers merging a pull request, merging branches, deleting refs and sending a repository
   dispatch: 30 of its 38 write routes in GitHub's own table need no other permission (corrected in cross-check: the
   count was 32, and creating a ref or a release is listed with an extra permission).
4. **What this does to our earlier claims.** D71's coverage proof still means something outside Effect, but only as
   "the most the host will mint", and only when the host closes the world. Otherwise it is a claim, and the start line
   must say so. Patterns in `needs` (C40) stay out of version 1: the token cannot hold them, so they would be advice.
   Narrower-than-token limits belong in the host's own send check and in standing rules on the host (branch rules).

**Recommendation.** Add three enforcement tiers, printed per step on the start fact: `claim`, `lease`, `host-sends`.
Make `host-sends` the only tier a guarded need may use. Split Dec 50: the **grant** is minted at start, a **lease** is
drawn from it at use and revoked at step end. Keep Dec 49 (a need's object is one whole value, no pattern).

**Cost.** About 700 lines with tests in 6 files, 12 to 16 agent hours, $0 in model runs. About 150 of those lines
overlap flow-caprouting.md P9's mint and send code (subtract them if built together).

**How sure.** 90% that a scoped token alone does not bind (it follows from GitHub's own grain). 85% on GitHub's finest
scope as stated (read from its OpenAPI description and docs; I ran no call). 75% that `host-sends` is the right tier
for guarded needs. 65% on keeping patterns out of `needs`. 55% on the exact closing recipe: I read one open source
sandbox runner and Deno's docs, not the kernel features.

**Strongest result.** The coverage proof and the enforcement are two different claims, and they hold on two different
machines. The checker proves the flow's bound fits the script's ceiling. Only the host can prove the program stays
inside the bound. An Effect program does not change this: as I read the Program glossary, a Tool is code the program's own process runs, so raw
`fetch` in an Effect program bypasses its `needs` just as a Python `requests` call does. Effect makes the honest path
easy and typed. It does not make the dishonest path hard.

## Ranked lessons

1. **steal: Authority comes from the channel and the handle, never from a name the program writes.** WASI says
   "All access to external resources is provided by capabilities", that handles are "unforgeable, meaning there's no
   way for an instance to acquire access to a handle other than to have another instance explicitly pass one to it",
   and that "WASI has no ambient authorities" ([Design Principles](https://github.com/WebAssembly/WASI/blob/main/docs/DesignPrinciples.md)).
   Fuchsia: "you can only access objects that are reachable from the ones you already have access to. There is no
   ambient authority" ([Namespaces](https://fuchsia.dev/fuchsia-src/concepts/process/namespaces)). For us: the host
   finds the grant by which process and which channel a message arrived on, never by a field in the message. A sandbox
   runner's own docs show the failure: its per-command allow list is keyed by an id the client presents, so "this is
   attribution, not a boundary between concurrent commands" ([sandbox-runtime README](https://github.com/anthropic-experimental/sandbox-runtime)).
2. **steal: Close the ambient doors first. The token is the second wall.** Fuchsia: "a newly created process is
   empty. It cannot access any kernel objects" and "configuring the sandbox in which a process runs amounts to
   configuring the process's namespace" ([Sandboxing](https://fuchsia.dev/fuchsia-src/concepts/process/sandboxing)).
   The sandbox runner says it plainly: "Both filesystem and network isolation are required for effective sandboxing.
   Without file isolation, a compromised process could exfiltrate SSH keys... Without network isolation, a process could
   escape the sandbox". A scoped token in an open process is a lock on a door in a house with no walls.
3. **steal: Let the host make the call, so the program holds no secret at all.** WASI's outgoing HTTP function is a
   host-implemented import that "may return an error if the `outgoing-request` is invalid or not allowed to be made"
   ([wasi-http handler.wit](https://github.com/WebAssembly/wasi-http/blob/main/wit/handler.wit)), and WASI says
   interposition lets a wrapper provide "filtered access to the underlying host-provided functionality"
   ([Design Principles](https://github.com/WebAssembly/WASI/blob/main/docs/DesignPrinciples.md)). The sandbox runner
   can hold the real secret outside, put a placeholder inside, and substitute it only on requests to listed hosts
   ([README, `credentials`](https://github.com/anthropic-experimental/sandbox-runtime)). Our Program already has the
   shape: a Tool use has a key and a saved answer ([Program glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/GLOSSARY.md)).
   A non-Effect program emits the same request as data; the host does the work and journals the answer.
4. **avoid: Read the leased token as the per-send bound.** A token is a bound on a category, not on a send. GitHub
   documents three body fields: `repositories`, `repository_ids` and `permissions`
   ([create an installation access token](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app);
   [OpenAPI schema](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json)).
   "The installation access token cannot be granted permissions that the app was not granted." Nothing narrows below a
   category, and the token "will expire after 1 hour"
   ([generating an installation access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)).
5. **steal: Know the real grain and say it at start.** GitHub's table of which operations each permission opens
   ([server-to-server permissions data](https://github.com/github/docs/blob/main/src/github-apps/data/fpt-2022-11-28/server-to-server-permissions.json))
   puts "merge a pull request" under `contents: write`, "open a pull request" under `pull_requests: write`, and
   "submit a review" (the `event` field takes `APPROVE`, `REQUEST_CHANGES` or `COMMENT`, per the OpenAPI description) under `pull_requests: write` too. So a step leased `pull_requests: write` to comment
   can also approve. This is decision 0104's `gives` seen from the program's side
   ([0104](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0104-a-grant-records-what-the-host-really-opens.md)).
   0104 makes the asker hold all of `gives`. It does not stop the program using all of `gives`. Only `host-sends` does.
6. **avoid: A host or domain allowlist as a repository scope.** The sandbox runner warns: "allowing `github.com` lets a
   process push to any repository" ([README](https://github.com/anthropic-experimental/sandbox-runtime)). Deno's
   finest network scope is `host[:port]` ([permissions reference](https://github.com/denoland/docs/blob/main/runtime/reference/permissions.md)).
   Neither knows a repository, a method or a path. A closed network gives "only the host's door", not "only repo X".
7. **steal: Print what was asked, what is opened, and what holds the line.** AWS's session policy gives "the
   intersection of the role's identity-based policy and the session policies" and is accepted as a mint-time inline
   JSON policy of up to 2,048 characters ([AssumeRole](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html)).
   Google's Credential Access Boundary takes up to 10 rules and can add a condition on which Cloud Storage objects
   a rule covers ([downscoping](https://cloud.google.com/iam/docs/downscoping-short-lived-credentials)). So a finer
   host exists, GitHub is not one, and `opened` can equal `asked` on one and not the other. The start fact must show
   which. (Agrees with flow-caprouting.md's "Where this still breaks", third bullet.)
8. **open: Where a narrower-than-token limit lives.** Fuchsia narrows because the framework owns the tree: an `offer`
   may carry `rights` that "must be a subset" and a `subdir` ([directory capabilities](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities/directory)).
   GitHub has the nearest thing as a standing rule: branch restrictions say "only users, teams, or apps that have been
   given permission can push to the protected branch" ([protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)).
   That binds every token of the App, not one mint. So a limit like "this step pushes only `fix-*`" is either a host
   send check (the host parses the ref in a REST call), or a standing rule per App, never a field in a mint.
9. **steal: Mint late, keep short, revoke at step end.** GitHub gives `DELETE /installation/token`, which "revokes the
   installation token you're using", so the host must hold each token it wants to revoke (OpenAPI description above;
   [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app):
   "you can also revoke tokens as soon as you no longer need them"). The same page tells apps to cache tokens, and the
   primary limit is "the installation's minimum rate limit of 5,000 requests per hour" shared by the installation
   ([rate limit text](https://github.com/github/docs/blob/main/data/reusables/rest-api/primary-rate-limit-github-app-installations.md)).
   So a token per run buys no quota of its own, and a token per send costs one extra call each.
10. **avoid: Believe the declaration describes behavior.** A declaration is a request. A program that declares more
    than it uses gets more than it needs, and nothing sees it. A program that declares less fails closed when the host
    is the only door. In-process enforcement for Python does not exist: "Sandboxing CPython has been attempted many
    times in the past, and each past attempt has failed" ([PEP 578](https://peps.python.org/pep-0578/)). Deno shows
    that even a runtime built for it has holes where it hands over a subprocess or native code
    ([security](https://github.com/denoland/docs/blob/main/runtime/fundamentals/security.md)).
11. **steal: Treat money the same way.** A model API key given to a program is a lease whose only scope is a ceiling
    (flow-budgets.md P8). The same four conditions apply: no other key, no other route, one door, a ceiling set by the
    minter. This file adds nothing new there except that `host-sends` is the tier in which the host can count.
12. **open: A Wasm component as a fourth tier.** A component imports only what the host links, so the closing is free:
    Wasm itself "has no syscall instructions or built-in I/O facilities" ([Capabilities.md](https://github.com/WebAssembly/WASI/blob/main/docs/Capabilities.md)).
    Python and Go can compile to components, but I read no toolchain docs and priced nothing. Worth a spike, not a
    plan.

## WASI and the Component Model

What I read in full: [Capabilities.md](https://github.com/WebAssembly/WASI/blob/main/docs/Capabilities.md) and
[DesignPrinciples.md](https://github.com/WebAssembly/WASI/blob/main/docs/DesignPrinciples.md) (raw files, 72 and 78
lines), the Explainer's resource and handle section
([Explainer.md](https://github.com/WebAssembly/component-model/blob/main/design/mvp/Explainer.md)), and the WIT for
outgoing HTTP and for sockets ([handler.wit](https://github.com/WebAssembly/wasi-http/blob/main/wit/handler.wit),
[network.wit](https://github.com/WebAssembly/wasi-sockets/blob/main/wit/network.wit)).

- Two kinds of capability. A **link-time** one is "a function you can import". A **runtime** one is a handle that
  "can flow anywhere at runtime" and is "unforgeable". The choice rule: many distinct resources alive at once means
  handles (many open files); one typical resource means an import (one clock).
- Handles are `own` or `borrow` of a resource type. The runtime keeps them in a per-instance table, the guest sees
  only `i32` indexes, and using a bad index "is a trap". The unforgeability comes from the runtime, not from secrecy.
- The destination of destruction is up to whoever defined the resource, "the host or... another component". So the
  author of a resource decides what a method means. That is the exact shape of a Tool: the program holds a handle, the
  host defines the methods.
- Outgoing HTTP is an import with **no handle argument**: `handle: func(request, options)`. It is a link-time
  capability, so it is all-or-nothing unless the host interposes. The host sees the whole request. A sockets
  connect takes a `network` handle, "an opaque resource that represents access to (a subset of) the network", which
  "enables context-based security for networking". But over sockets the host sees addresses and bytes, not a repository.
- Wasmtime's HTTP layer has a hook trait whose `send_request` takes the whole request, plus
  `forbidden_header_filter` and `is_supported_scheme`
  ([WasiHttpHooks](https://docs.wasmtime.dev/api/wasmtime_wasi_http/trait.WasiHttpHooks.html), read only through a
  summarizing fetch). So per-request allow, deny and header injection are normal for a Wasm host.
- WASI says the term differs from "Linux capabilities or the withdrawn POSIX capabilities, which are per-process rather
  than per-resource". Our grants are per-resource. Keep that word difference in the docs.

What it tells us: the unit of authority is a handle to one resource whose methods the host implements. For a
non-Wasm friend the nearest copy is a per-run channel (a socket the host opens and hands to the child at start) over
which the child names a tool, not a URL.

## Deno

Read raw: [security](https://github.com/denoland/docs/blob/main/runtime/fundamentals/security.md) and the
[permissions reference](https://github.com/denoland/docs/blob/main/runtime/reference/permissions.md).

- Default is no I/O: no files, network, env or subprocess. Flags scope by value: `--allow-net=host:port`,
  `--allow-read=path`, `--allow-env=NAME`. `--deny-*` wins over `--allow-*`.
- It names its own holes: `--allow-run` and `--allow-ffi` "grant access to things Deno cannot sandbox... Treat both as
  equivalent to `--allow-all`". A permitted subprocess "runs as a separate program with its own permissions".
- "All code executing on the same thread shares the same privilege level." One dependency inherits the whole set.
- For untrusted code it recommends layers: limited flags, a worker with fewer permissions, OS tools ("chroot,
  cgroups, seccomp") and a VM or microVM.
- A **permission broker** can replace flags: every check goes to an external process over a Unix socket, and "if anything
  goes wrong during brokering... Deno immediately terminates the process". Fail closed on a broken door.

What it tells us: the scoping language people actually use is a flag per category with a value, and it stops at
`host:port`. It is useful for the child's own runtime (a Deno or Node child), not for Python or Go. The broker is the
best precedent for our door: one external decider, one reply per request, a dead decider kills the child.

Also read: Python's audit hooks are, in the PEP's words, "not sandboxing", and "each past attempt has failed"
([PEP 578](https://peps.python.org/pep-0578/)), which is why Python cannot be closed from inside.

## GitHub App installation tokens

Read raw from GitHub's published API description and docs source (not through a summarizer):
[REST API description](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json),
the docs repo pages on [generating an installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app),
[best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app),
[protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches),
and the [permission table data file](https://github.com/github/docs/blob/main/src/github-apps/data/fpt-2022-11-28/server-to-server-permissions.json).

- **The ask.** `POST /app/installations/{installation_id}/access_tokens`, sent with the App's JWT. Body: `repositories`
  (names, up to 500), `repository_ids`, `permissions` (an object of category to level). Leave a field out and the token
  has everything the installation has. The token cannot exceed the installation. This repo's `@kalfa/github/AccessToken`
  already does exactly this call and sends a field only when given (`kalfa/github/src/AccessToken.ts`).
- **The levels.** The schema lists 57 permission names. Almost all take `read` or `write`; a few add `admin`; `workflows`
  takes only `write`. A pull request is one category and so is a ref.
- **Time.** Fixed at one hour. The request schema has no duration field. Revoke with `DELETE /installation/token`,
  which works only with the token itself.
- **Operations per permission.** From GitHub's own table: `contents: write` opens 38 distinct write routes (44 rows),
  30 of them with no other permission needed: among those, merge a pull request, merge branches, delete a ref and send a
  repository dispatch. Create or move a ref, write a file and create a release are listed with an extra permission.
  `pull_requests: write` opens 19 write routes on `pulls`, none needing another permission, among them open, edit,
  review (approve included) and dismiss (corrected in cross-check: the counts were 32 and 18). Counted from the file
  as fetched on 2026-12-08; the page may change.
- **Not in the body.** Branch, path, pull request number, endpoint, method, single use. This is read from the three-field
  request schema, not from a sentence that says "cannot". There is a `single_file` permission, with its paths held on
  the installation, not on the mint. I did not read what it covers beyond that.
- **Standing narrowing.** Branch restrictions and rulesets can limit which apps may push to a branch, and rulesets have
  a bypass list that may hold apps. They apply to the App's every token. They are the closest thing GitHub has to
  "this step only fix branches", and they are set by a repository admin, not by a mint.
- **Shared limit.** The primary rate limit belongs to the installation (5,000 an hour minimum), so leases do not
  separate runs' quota. A noisy program starves the rest.
- **One more fact for the door.** The REST API groups the same permission over many endpoints, but GraphQL goes to one
  path with the query in the body, and a git push over HTTPS carries ref names inside the pack stream. A proxy that
  checks method and path sees little there. The host-sends tier should use REST routes (as `@kalfa/github` does), not
  tunnel git or GraphQL. Open for a program that needs `git push` itself (see proposal P6).

This repo already picked the GitHub grain in decision 0104: a grant is "one repository and some actions", and `gives`
lists every action GitHub opens with it. This file adds that a lease carries all of `gives` to the program.

## Fuchsia

Read from the docs source mirror ([Namespaces](https://fuchsia.dev/fuchsia-src/concepts/process/namespaces),
[Sandboxing](https://fuchsia.dev/fuchsia-src/concepts/process/sandboxing),
[Capabilities](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities),
[Directory capabilities](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities/directory)). I did not
read the route analyzer's source.

- A new process "is empty". It starts with "a set of initial handles", and its namespace is "a table that maps one or
  more namespace path prefixes to object handles". There is no global root and no ambient authority.
- `use` says what a component needs, `offer` passes it to a child, `expose` makes it visible to a parent. "A component
  can interact with the system and other components only through the discoverable capabilities." Parents "define the
  sandboxes for their child components".
- Narrowing is real because the framework serves the handle: a directory `offer` may lower `rights` and pick a `subdir`.
- What we cannot copy: Fuchsia's door is the kernel and the framework, so a program cannot find another. A Python child on
  a laptop has a kernel that offers it every door. The Fuchsia rule becomes "the host builds the child's world the way
  Fuchsia's framework does": nothing in it but the handles the host chose.

## Other hosts that mint finer

Read as page text, not through a summarizer: [AWS AssumeRole](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html)
(inline session policy, intersection with the role, 2,048 characters, session at least 900 seconds) and
[Google downscoped credentials](https://cloud.google.com/iam/docs/downscoping-short-lived-credentials) (up to 10 rules, an
optional condition on which Cloud Storage objects). They show what "the host mints exactly what was asked" looks like.
They do not change the GitHub answer. They say the host profile needs a per-host field: whether `opened` can equal
`asked`. For the sandbox runner I read the README ([sandbox-runtime](https://github.com/anthropic-experimental/sandbox-runtime)):
no network namespace on Linux so traffic goes over a Unix socket to a proxy on the host, a Seatbelt rule on macOS that
allows one localhost port, a `filterRequest` hook that may set headers and refuse per request, credential masking, and a
note that Go programs on macOS need a TLS trust service to accept a proxy's certificate. It is a working example of the
closing recipe, not a standard.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees with or conflicts with an earlier file.

### P1. Three tiers, printed per step on the start fact

| Tier | What holds the line | The program has | Fits |
| --- | --- | --- | --- |
| `claim` | nothing; the declaration is a request | its own keys and network | a laptop, a trusted friend, a first trial |
| `lease` | the token's scope (`gives`), for at most an hour | one token, no other key, network cut to the service | a program that must run its own client or `git` |
| `host-sends` | the host's check on every request, plus the token | no token, one channel | any program that can emit a tool request |

- The tier is **chosen by the host and the caller**, never by the program. A program's declaration says only which ways
  it can be served (`access: ["send", "lease"]`, placeholder). The host picks the strictest it can close.
- The start fact lists, for each step and each need: `asked`, `opened` (from the host profile's `gives`) and `tier`.
  The end line of a run repeats the lowest tier any step held. Proved, assumed and left to the run (flow-caprouting.md P5)
  gets a column for tier.
- **Agrees with** flow-caprouting.md P5's last row ("a program in another language uses only the path the host gave it:
  not provable"). **Changes it:** at `lease` and `host-sends`, with a closed world, that row becomes "enforced by the
  host, at the stated tier". At `claim` it stays "not provable".

### P2. A guarded need never leases

- A need the host marks guarded (flow-security.md P4) is served only at `host-sends`. Reason: the vouch proof covers one
  message by its hash (decision 0073, as flow-security.md says), and a token cannot be tied to one message. Only the
  host, holding the message, can check proof against it.
- **Agrees with** flow-security.md P4 (the vouch step) and its laws. **Strengthens** flow-security.md's note that a
  captured token cannot be re-checked at use: the lease is the one place "check at use" does not hold. P4 below covers it.

### P3. The grant is minted at start; a lease is drawn at use

- Split Dec 50: the **grant** (every step's needs with args filled, met with what the caller holds) is built once and
  never grows (flow-caprouting.md P4 rule 1, unchanged). A **lease** is one credential drawn from one grant entry when
  a step starts and revoked when it ends, stops, or the run stops.
- A lease body for GitHub: `repositories` = the entry's repository, `permissions` = the host profile's map for the
  entry's word (for `code.merge`, `contents: write`). One lease per (run, step, round). The mint call is `AccessToken`
  in `@kalfa/github`; the permission check and record stay at the grant step (decision 0103).
- **Conflicts with** nothing, **refines** flow-caprouting.md P4 rule 3 ("each send is allowed only if in the run's
  grant"): it holds at `host-sends`; at `lease` the program's sends are free inside `gives`, and the rule is only
  "the lease was drawn from an entry in the grant".

### P4. Check at use needs a revoke path

- At `host-sends`, every request re-runs the permission check (flow-security.md P2 law 1). Revoking the caller's key
  makes the next send `denied`. Nothing to add.
- At `lease`, a revoked caller still holds a live token for up to the rest of the hour. To keep law 1 the host must
  track outstanding leases and revoke them when the relationship that backs them changes. Cost: a store of live
  leases, a hook on changes, and a revoke call each. If the host cannot, the start fact must say "no revoke on
  change". **Conflicts with** flow-security.md P2's wording that check-at-use is a property of the design: it is a
  property of `host-sends` only.

### P5. The closing recipe is a host feature, with a test that tries to cheat

- The host starts a child with: an empty environment but its channel's fd, no inherited credentials, a home that is
  empty, no network except the one door, a read-only program directory, and a short life (the host owns its process).
- A conformance test starts a child that tries every other door: reads a planted key from env, from `~/.config`, opens
  a direct socket to the service. The tier may print `lease` or `host-sends` only if this test passes on that host.
  A laptop that cannot pass it prints `claim`.
- Use the OS's own tools (bubblewrap and network namespaces on Linux, the Seatbelt profile on macOS) or an existing
  runner, not a new sandbox ("standard tools first", AGENTS.md). Pick one in a spike; I did not compare runners.

### P6. The tool request is a message, on a channel the child inherits

- Placeholder wire: the child writes one JSON message per request to an inherited socket: `{ tool, args, key }`. The
  host replies with the Tool's answer, typed as the declaration says. This is the Program glossary's Tool use, with
  its `key`, made to cross a process boundary. It can ride on `@kalfa/transport`'s JSON-RPC format layer.
- The tool names are the host's: `code.push`, `code.merge`, `tracker.comment` (flow-caprouting.md P6 host profile). A
  tool's arguments are typed fields, so "this branch" is a field the host can compare to the grant's object and to a
  rule, not text inside a pack stream.
- A program that must run `git push` itself gets a `lease` for `code.push` on one repository and never a guarded need
  (P2). The host can also offer `git` as a tool that takes a ref, and run it on the host side. Open (lesson 12).

### P7. C40: patterns stay out of `needs` in version 1

- Reason: a pattern is only as binding as the finest door. At `lease` GitHub cannot hold it, so a pattern would print
  as a promise nobody keeps. At `host-sends` the host can check a typed `branch` field against a rule, but that rule is
  the host's, set once, not the program's per call.
- Where narrower limits go: (a) the host profile may list **standing limits** it enforces (`push: fix-* only`, backed by a
  branch rule on the host) and the start fact prints them; (b) the host's send check may enforce a literal that the
  flow wrote on the route (the line says which branch), because "everything that wires the flow is a literal" (the
  index's shape rule). Both are open; neither is a field in `needs`.
- **Agrees with** flow-caprouting.md P1 and the index's Dec 49 (a need is one whole value). **Answers** its closing
  question ("whether equality only is enough once a flow needs this repo, only fix branches"): not as a language
  feature; it is a property of the host's door.
- Revisit if a host is added whose mint takes a policy (AWS session policy, Google access boundary). The profile field
  would then be `mint-narrowing: policy`, and a pattern could compile into it.

### P8. What D71 now claims, in words a person can read

- Old: "needs coverage" (every step's need is in the script's needs).
- New, one line on the start fact: `covered: all needs fit the script's list. Held by: host-sends (3 steps), lease (1 step).`
  and for `claim`: `covered by claim only: this host cannot close the program's world.` A person sees the strength.
- **Changes** flow-caprouting.md P5's verdict column from three values to three values plus a tier on the last two
  rows. **Agrees with** index lesson 9 ("a guarantee comes from the grammar or the host, never from a claim the
  author writes") and lesson 10 (say what was proved, assumed and left).

### P9. Cost

| Piece | Lines (with tests) | Files | Agent hours |
| --- | --- | --- | --- |
| Tier and `asked` / `opened` / `tier` on the start fact; guarded needs only at `host-sends` | 90 | 1 | 1.5 |
| Lease draw and revoke at step end and run stop (uses the existing `AccessToken`) | 130 | 1 | 2.5 |
| Tool request channel: schema, dispatcher to host tools, check against grant per request | 220 | 2 | 4 |
| Closing recipe for one OS plus the cheating test (no real network on the laptop; CI box only) | 200 | 1 | 4 |
| Live-lease store and revoke on change (only if `lease` ships) | 100 | 1 | 2 |
| Total | about 740 | 6 | about 14 |

About 150 lines overlap flow-caprouting.md P9's "mint at start, send bound to grant". No model runs. The cheating test
must not run on the laptop's real keys or start a real signal (AGENTS.md checks): run it on a CI box.

## Traced on a real shape

Line (placeholder): `build --ticket 7 as b | review.check --by @scout as r1 { changes max 2 -> b.fix } | ci.check as c
{ red -> b.fix } ... then merge`. Authors: `build` is Effect. `review.check` is a Python program that comments on the
pull request and uses GitHub's own SDK. `merge` is Go and merges. Caller holds `code.read`, `code.push`, `code.merge`
and `tracker.comment` on `repo:acme/site`. I did not run this; it is my reasoning over the sources, except the
operation counts, which come from the fetched data file.

| Round | What happens | `claim` | `lease` | `host-sends` |
| --- | --- | --- | --- | --- |
| 0. Start | Grant minted: four entries on `repo:acme/site`. Start fact prints asked and opened. | covered by claim only | opened: `contents: write` (38 write routes) for `code.merge` | same opened list, plus "sends checked one by one" |
| 0. Awkward A | The Go program's CI image has a personal key in env. | the program may use it and merge anywhere that key reaches | env is emptied by the closing recipe; the key never arrives | same |
| 0. Awkward B | `review.check` calls "approve review" (inside `pull_requests: write`). | allowed | allowed: the token cannot tell a comment from an approval | `denied`: no tool `pr.approve`, and `tracker.comment` maps to a comment call only |
| 1. First `changes` answer, `b.fix` runs | `review.check` runs again. | no new check | a new lease for round 2; revoke the old at step end | one more checked send; no token seen |
| 1. Awkward C | Python program declares only `tracker.comment` but also reads code. | reads freely | on a private repository GitHub returns 403: the lease has no `contents: read` | `denied` with a name of the missing need |
| 2. Restart, the caller's merge right is revoked while the vouch waits | `m.go` goes out. | still works if the program holds any key | a lease drawn before the revoke is live up to an hour unless the host revokes it | `denied` at the next send; run `stopped` |
| 2. Awkward D | The program crashes after the lease was drawn. | n/a | the host revokes on stop; if the host dies too, the token ends within the hour | n/a |
| 3. Hand-over: an agent rewrites the flow to hand `merge` the guarded need without a vouch | `merge` is guarded. | `claim` allowed | refused: a guarded need never leases (P2) | the send has no proof for that message, `denied` |

What the trace shows. The row that decides the question is 0, awkward B: the same declared need, honest by the token's
rules, and a different outcome by tier. Round 2 shows lease and `host-sends` differ on revoke as well as on scope.
Awkward A shows that "holds no key" depends on the host emptying the child's world, not on the child's good manners.

## What this cannot tell us

- Whether the closing recipe works on a laptop. I read one runner's README and Deno's docs. I read no Linux
  namespace, seccomp, Landlock or macOS sandbox documentation, and ran nothing. Go on macOS needs a trust service to
  accept a proxy certificate, per that README; I did not test it.
- Whether friends will write a tool request channel at all, or will insist on their own SDK. The compose test showed
  authors follow a 29-line sheet for lines. No one has written a channel client. Proposal P6's wire is a guess.
- Whether `git push` can be a host tool without surprise. GitHub's git protocol carries refs in the push body, and I
  read no protocol documentation.
- Whether a GitHub App per trust level (so standing branch rules differ) is practical. I did not read App limits.
- What `single_file` covers, and whether it narrows anything useful.
- Cost of one permission check per send on a busy flow (flow-security.md leaves it unsized, and so do I).
- Whether a person reads a start fact with a tier column or clicks past it (flow-redteam.md asks the same of a vouch
  page).
- Whether Wasm components are a real fourth tier for Python and Go. Not read.
- Counts from GitHub's data file (38 and 19 write routes, recounted in cross-check) are as of 2026-12-08 and may change; they came from my own
  counting script over that file, not a published sentence.

## Sources I could not read, or read only through a summarizing fetch

Read in full from raw text: WASI [Capabilities.md](https://github.com/WebAssembly/WASI/blob/main/docs/Capabilities.md) and
[DesignPrinciples.md](https://github.com/WebAssembly/WASI/blob/main/docs/DesignPrinciples.md); the Component Model
Explainer's resource and handle passage and its WASI paragraph; [wasi-http handler.wit](https://github.com/WebAssembly/wasi-http/blob/main/wit/handler.wit);
parts of wasi-sockets (`network.wit`, `start-connect`, `resolve-addresses`); Deno's security and permissions pages
(docs source); PEP 578's "Why Not A Sandbox"; the sandbox runner README (relevant parts, by search); Fuchsia's
namespace, sandboxing, capabilities and directory pages (docs source from the Fuchsia repository mirror); GitHub's
OpenAPI description (the token route, the permissions schema, the revoke route), the docs source for token generation,
best practices, protected branches (one paragraph), rulesets (the opening), rate limits (the reusable text) and the
server-to-server permission data file; AWS AssumeRole and Google downscoping as page text (relevant parameters only).

Read only through a summarizing fetch: the first pass of WASI Capabilities and Design Principles, Deno's security page,
the Fuchsia namespaces and capabilities pages (each then re-read as raw text and quoted from that), and Wasmtime's
`WasiHttpHooks` page. A direct link for the HTTP view trait returned 404, so I cannot say how an older release phrased
its hook.

Could not read, or not read in the part I needed: the Component Model binary and canonical ABI specs for resource
rules; wasi-http's types for what a request exposes; the Wasmtime hook source; Fuchsia's route analyzer source and
`fuchsia.io` rights; GitHub's rulesets bypass semantics beyond the opening paragraph; GitHub's fine-grained personal
access token docs (the same grain, but unread here); the git smart HTTP protocol; Linux namespace, seccomp and Landlock
documentation; the macOS Seatbelt documentation; any Python or Go componentize toolchain.
