---
summary: How a program states its needs as plain data, how a parent narrows a child's grant along a route, and how far a checker can prove a grant is enough before the run, when three authors share no package, read from Fuchsia, WASI and WIT, UCAN, OAuth and Android.
---

# Capability routing between independently authored components

The question: three friends write programs with no shared package. How does a program say what it needs, how does a
parent narrow what a child gets, and can the checker prove a grant is enough before the run, as Fuchsia does at build
time? Are opaque strings enough, or do we need a hierarchy? Every spelling below is a placeholder. The repo's own words
are in `kalfa/permissions/GLOSSARY.md` (Permission, Reference, Proof, Check, Denied). I say "need" for one entry in a
program's list of permissions it uses, and "grant" for what a run holds.

## The answer

The field agrees on five things, and most of our design already has them.

1. **A need is two plain words: what, and on what.** One permission word and one object reference (`type:id`, the
   repo's Reference shape), with the id filled from the program's own args. It sits in the published declaration JSON,
   so it is data any host language can write. A need that may be skipped goes in a second list, `hints`. This is
   OpenAPI's security requirement, OAuth's scope plus resource, and Fuchsia's `use`, in the repo's words.
2. **Compare words by equality. No hierarchy in the names.** OAuth scopes, Fuchsia capability names and WIT names are
   all exact strings. Implication ("edit includes read") belongs to the host's model, which already has it (decision
   0056: union and arrow). UCAN's path order is the one source that puts it in the name, and its own text shows the
   cost: a new subpath widens every holder of the parent.
3. **The parent narrows by one rule: a step's grant is its declared needs, filled from args, meet what the caller
   holds, minted once at start.** A send outside the run's grant is denied even when the caller holds it. A route
   never carries authority. This is Fuchsia's `offer` and WIT's rule that a child's import is satisfied only through
   its parent, and it needs no new word on page 1.
4. **The checker can prove coverage, narrowing and guarded paths. It cannot prove holding or honesty.** Before the run
   it proves: every step's need is covered by the script's needs; no need's object comes from an answer; every path to
   a guarded step passes a person. At start the runner proves: the caller holds every required need. Nothing proves:
   that a program in another language uses only the access path the host gave it.
5. **Decision 11: infer a script's needs, show them, and make a `needs` line an optional ceiling.** Android merges
   library permissions into the app and WIT adds transitive imports; both infer, then show. Fuchsia infers nothing,
   and every hop is hand-written, which only suits a tree of tens of components.

**Cost.** About 460 new lines with tests in 5 files, about 7.5 agent hours, $0 in model runs. It sits on top of
flow-security.md's 1,300 lines and partly overlaps them. Detail in proposal P9.

**How sure.** 85% that the checker's claim should be limited to coverage, narrowing and guarded paths. 80% on a need
shaped as a word plus one object with args. 75% on equality only, no hierarchy, in version 1. 70% on inferring a
script's needs. 65% on a host profile with synonyms. Nobody has tried it on friends who do not know each other: the
$0 paper trace below agrees with itself, which is a weak test.

**Strongest result.** The question "can the checker prove the grant is enough" splits in two, and the sources split it
the same way. Fuchsia's analyzer proves a *route exists* from every `use` to a source, over names it compares by
equality, in a closed set of manifests. It never proves the provider answers, or that anyone holds the right. We can do the
same, at flow-check time, in about 120 lines, because our tree is also closed: the programs on the line, each pinned
by digest. The part that is not provable is the caller's rights, which live in a store that changes (0057, 0070).

## Ranked lessons

Ranked by how much each changes the design. Each is tagged steal, avoid or open.

1. **steal: Declare the need; let the parent route it; no ambient authority.** In Fuchsia, `use` says what a component
   needs, `offer` passes it to a child, `expose` passes it up, and "for capabilities to be available at runtime, there
   must also be a valid route from the consuming component to a provider"
   ([Capabilities](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities)). A new program "does not have
   the ability to do anything" and "relies on its creator to provide the capabilities"
   ([Introduction](https://fuchsia.dev/fuchsia-src/concepts/components/v2/introduction)). WIT says the same at link
   time: a child's import "is not implicitly satisfied directly by the host or grandparent", and a missing one is "a
   validation error"; this "provides a foundation for implementing link-time and run-time capability-based security"
   ([Component Model Explainer](https://github.com/WebAssembly/component-model/blob/main/design/mvp/Explainer.md)).
   Our flow is the parent; a step gets only what the flow hands it. Agrees with 0029 and flow-security.md P2 law 2.
2. **steal: A static route check with a closed set of manifests, an error that names the using step, the word and the
   missing hop.** `ffx scrutiny verify routes` walks every `use` of a directory or protocol "to its source via a chain
   of valid `offer` and `expose` declarations". An error holds the moniker of the user, "the name of the capability as
   stated in the `use` declaration" and the problem with where it was found
   ([Troubleshooting components](https://fuchsia.googlesource.com/fuchsia/+/5e786c3/docs/development/components/v2/troubleshooting.md),
   an older revision; the command is in the [ffx reference](https://fuchsia.dev/reference/tools/sdk/ffx)). It also
   reports "a directory with broader rights than were offered", naming the first component that narrowed. Its limits
   are plain: only two capability types in that snapshot, and a route through a component not in the build is ignored,
   not failed. The same page says it "will soon also run in CQ", and RFC-0155 talks of allowlist entries teams can
   remove, so it grew into blocking with exceptions, not all at once.
3. **steal: Names are opaque strings compared by equality, a route may rename them, and narrowing lives in separate
   typed fields.** CML names allow `A-Z a-z 0-9 _ . -`, up to 255 characters. `offer` and `expose` carry `as` to
   rename for the target, `rights` for the most a directory may do, and `subdir` for the part routed; `use` carries
   none of them
   ([CML reference](https://fuchsia.dev/reference/cml)). OAuth does the same: scope is "a list of space-delimited,
   case-sensitive strings", "defined by the authorization server", order irrelevant
   ([RFC 6749 section 3.3](https://www.rfc-editor.org/rfc/rfc6749#section-3.3)). Two author-chosen words never have
   to match; the party that wires them renames.
4. **avoid: Put the grant order in the name (UCAN command paths) in version 1.** In UCAN "shorter Commands prove
   longer paths": `/crypto` proves `/crypto/sign`, not `/cryptocurrency`
   ([UCAN spec](https://github.com/ucan-wg/spec), Command). The same text says "Backwards-compatible capabilities MAY
   be introduced as command subpaths" ([UCAN Delegation](https://github.com/ucan-wg/delegation)). So a holder of
   `/crypto` silently gains every command added under it later. Android shows the other form of the same trap:
   permissions "can change groups without notice, so don't assume that a particular permission is grouped with any
   other"
   ([Permissions overview](https://developer.android.com/guide/topics/permissions/overview)). UCAN also leaves policy
   narrowing undefined: "Each direct delegation MUST either directly restate or attenuate (diminish) its
   capabilities", with no order given for `pol`.
5. **steal: Split what from where.** OAuth scope values typically "convey only the type of access and not the location or
   identity" ([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)), so it added a `resource` parameter, an absolute URI, so the
   server can restrict the token to one place. Rich Authorization Requests go further: a typed object whose `type`
   "determines the allowable contents", and the server "MUST refuse" an unknown type or an unknown field
   ([RFC 9396](https://www.rfc-editor.org/rfc/rfc9396), sections 2 and 5). Its fields combine as a product, so
   "read and write" on "contacts and photos" asks for all four pairs. That is a trap for a list of needs: one entry
   should hold one permission and one object. This is our `permission` plus `on`.
6. **steal: Narrow only; never grant what you do not hold; say what was actually granted.** A refresh request "MUST NOT
   include any scope not originally granted" (RFC 6749, section 6). A server "MAY fully or partially ignore the scope
   requested" and "MUST include the scope response parameter" when the result differs (section 3.3). Kubernetes
   refuses to let you create a role unless "you already have all the permissions contained in the role", or hold the
   explicit `escalate` verb, and the same for a binding with `bind`
   ([RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#privilege-escalation-prevention-and-bootstrapping)).
   Our start says which needs it granted and which it dropped.
7. **steal: Two strengths, downgrade only, and a build-time lint.** Fuchsia's `availability` is `required`, `optional`
   or `transitional`; a user may downgrade along a chain, and "it is a routing error to *upgrade* the availability"
   ([Availability](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities/availability)). At run time
   "`availability` has no effect": a broken route fails the same way either way. This is flow-cwl.md's `needs` versus
   `hints`. **My addition:** a hint that the caller holds is still *granted*, so a new hint widens a step silently.
   Count a new hint as a change that stops a pin, as a new need does.
8. **steal: A composite's needs are computed from its parts, then shown.** Android: "When you include a library, you
   also inherit its permission requirements", so be aware of what each one needs and why
   (Permissions overview). WIT: a `use shared.{metadata}` makes the component "additionally import a
   `local:demo/shared` interface" although the world did not list it
   ([WIT](https://github.com/WebAssembly/component-model/blob/main/design/mvp/WIT.md), Transitive imports). A world is
   "a complete description of both imports and exports". Our script is a world: its needs are its steps' needs, its
   exports are its end answers.
9. **steal: Who may grant a permission is set by whoever defines it, not by who asks.** Android gives each permission
   a `protectionLevel`: `normal` is granted on install, `dangerous` "might be displayed to the user and require
   confirmation", `signature` only to an app "signed with the same certificate as the application that declared the
   permission" ([permission element](https://developer.android.com/guide/topics/manifest/permission-element)). The
   requester cannot pick its own level. That is our guarded (a person's passkey proof) and `self` (the program's own
   duties), as flow-security.md P2 and P4 have them, and it must live in the host's model, never in the program's
   declaration.
10. **steal: Keep the narrowing language small enough that containment is a short function.** Cedar was built so "access
    invariants can be proved automatically" by reduction to SMT, and can answer "do two (sets of) policies evaluate to
    true on the same set of requests"
    ([Cedar](https://arxiv.org/abs/2403.04651)). That is the ceiling of what is provable, and it needs a typed schema
    and a language designed for it. UCAN's `like` allows one special character, `*`. With equality on words and
    on references, our containment is a set test. Do not buy a solver.
11. **open: The enforcement point sets how fine a narrowing can be.** Fuchsia enforces rights inside the framework.
    Decision 0104 says a host may open more than was asked (`gives`), and the check covers all of it. A narrowing to
    one branch is advice if the host token is repo-wide. What the checker should say about this is open.
12. **open: Who owns a word when authors share no package.** Android: the first package to declare a name owns it,
    and "the system doesn't allow multiple packages to declare a permission with the same name unless all the
    packages are signed with the same certificate"; reverse-domain prefixes are advice. WIT: a namespace "intended to
    disambiguate between registries, top-level organizations". We have the prefix rule from flow-ecosystem.md P4 and
    no signer. A squatted word is a refusal, not an attack, but it is a nuisance.

## Fuchsia: use, offer, expose, and the route check

- Components "interact only through capabilities", declared in the manifest, which the framework uses "to populate each
  component's namespace" ([Capabilities](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities)).
  Nothing leaves a realm "unless explicitly allowed to by an expose declaration"
  ([Topology](https://fuchsia.dev/fuchsia-src/concepts/components/v2/topology)).
- The manifest is plain data. `cmc` checks one manifest at a time, such as an offer to a child that does not exist.
  "Does this `use` have a route" is Scrutiny's question, over the whole product
  ([Build](https://fuchsia.dev/fuchsia-src/development/components/build)). Two layers: per file, then whole set.
- Directory rights only narrow: "Any rights specified in a `use`, `offer`, or `expose` must be a subset of what is
  declared here" ([Directory](https://fuchsia.dev/fuchsia-src/concepts/components/v2/capabilities/directory)).
- `verify route-sources` checks that "routes to designated components are routed from designated sources"
  ([ffx reference](https://fuchsia.dev/reference/tools/sdk/ffx)). Our guarded-path rule is the same idea.
- An optional use may end in an offer from `void`
  ([RFC-0155](https://fuchsia.dev/docs/contribute/governance/rfcs/0155_optional_capability_routes)): a missing hint is a
  named nothing, not a silent gap.

What it does not give us. Nothing is inferred; each hop is hand-written, which the 15-minute bar rules out for
scripts. Its closed world is the whole build; ours is the programs on one line, each with a digest, and a handed-over
flow may name a program with no declaration, which is "unknown program", never "ok" (flow-ecosystem.md `uses` table).
I did not find how it treats dynamic children (collections); our family steps are the same case. It proves a route
exists, not that the provider answers.

## WASI and the component model: worlds, link time and run time

- WASI splits capabilities in two. **Link-time**: imports chosen "when the program is linked". **Runtime**: unforgeable
  handles passed around, for when "multiple distinct resources must be live at once"
  ([Capabilities](https://github.com/WebAssembly/WASI/blob/main/docs/Capabilities.md)). Our `needs` are link time. A
  Proof for one object is a handle. Wrapping a host API with a narrower one is "interposition"
  ([Design Principles](https://github.com/WebAssembly/WASI/blob/main/docs/DesignPrinciples.md)); a parent narrowing a
  child's grant is an interposer.
- A WIT world lists imports and exports, and "the same name can *not* be imported twice"
  ([WIT](https://github.com/WebAssembly/component-model/blob/main/design/mvp/WIT.md)). One entry per word and object
  is our rule too.
- Names are `namespace:package/interface@version`, matched by name and version. `include` unions worlds and "does not
  imply any subtyping". Even the most typed source here does not guess that one name implies another. I did not find
  the component model's type-matching rule (the Subtyping page was 404).

## UCAN: command paths and policy

- A capability is "subject x command x policy". A command is a `/`-separated lowercase path, and `/` "can be used as a
  proof of _any_ other Command" and "SHOULD be handled with care" ([UCAN spec](https://github.com/ucan-wg/spec)).
- The policy is a small predicate language over the invocation's `args`: `==`, order, `like` (with `*` the only
  wildcard), `and`, `or`, `not`, `all`, `any`, and selectors. "Any arguments MUST be taken verbatim and MUST NOT be
  further adjusted" ([UCAN Delegation](https://github.com/ucan-wg/delegation)).
- Take: plain data a host language can write, and a policy that reads the call's args. Leave: the path order (lesson
  4), the DID chain and signatures (our grant is a live check, 0070), and the policy language. The spec says how to
  evaluate a policy, and I found no rule for when one is narrower than another. We would write that rule ourselves.
- One hazard to carry over: a value filled into a pattern becomes part of the pattern. If `$repo` were `*`, a `like`
  would match every repo. With equality on whole references, `*` is a strange id that nothing holds.

## OAuth and OpenAPI: scope, resource and published requirements

- Scope is a list of opaque strings, documented by each server (RFC 6749, 3.3). No registry, no hierarchy. Deployments
  add `read:pets` by habit, and the spec gives those colons no meaning.
- Resource indicators (RFC 8707) separate where from what. A server "SHOULD audience-restrict issued access tokens to
  the resource(s) indicated", and an unknown one is `invalid_target`.
- Token exchange (RFC 8693) takes "the Cartesian product of all the scopes at all the target services": one more
  reason never to put two objects in one entry.
- OpenAPI states needs as plain data in a published description. A security requirement maps a scheme name to a list of
  scope names, every name in one requirement must hold, and with several requirements "only one ... needs to be
  satisfied" ([OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html), Security Requirement Object). We want the
  AND and none of the OR: an alternative is a flow's `{ case -> route }` choice, not a need.

## Android: levels and names

- Three levels decide how a grant happens: `normal` (automatic), `dangerous` (a prompt), `signature` (same signer).
  Whoever declares the permission sets the level, so a requester cannot lower it
  ([permission element](https://developer.android.com/guide/topics/manifest/permission-element)).
- `permission-tree` declares a namespace: "The application takes ownership of all names within the tree", and its base
  name needs more than two segments, so `com.example` is refused
  ([permission-tree](https://developer.android.com/guide/topics/manifest/permission-tree-element)). A cheap anti-squat
  rule: a prefix must be deep enough to belong to someone.
- For a suite of apps Android advises defining each permission once, and signature checks where one author controls
  both sides ([defining permissions](https://developer.android.com/guide/topics/permissions/defining)). Our three
  friends are the case where nobody controls both sides.

## Kubernetes and Cedar: two sources outside the brief

RBAC is the cleanest statement of "narrow only": a plain set check over small lists. Cedar shows what provability
costs. Both keep our model to equality over small lists. I read the RBAC source file, and the Cedar paper's
introduction and policy-analysis opening, not its proofs.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees with or conflicts with an earlier file.

### P1. A need is a word, one object, and the arg that fills it

```jsonc
// in a program's published declaration (placeholder names)
"needs": [
  { "permission": "code.push",    "on": { "type": "repo", "id": { "arg": "repo" } } }
],
"hints": [
  { "permission": "tracker.comment", "on": { "type": "repo", "id": { "arg": "repo" } } }
]
```

- One entry holds one permission and one object. No list of words, no list of objects (lessons 5 and 6).
- `on.type` and `on.id` follow Permissions' Reference, `type:id`. An id is filled from one arg or one literal, as a
  whole value, never inside a pattern. No wildcard, no path, no `like`.
- The arg that fills the id already carries a meaning word (`git.repo`) from the compose test. So the object's kind is
  checked by the route-fit rule that stops `git.commit` going where `git.branch` is needed. No new type system.
- Effect programs get the list from their Tools (the Program glossary says a Tool is declared "with what it takes, what
  it answers and how it can fail"; add: what it needs). Programs in other languages write it by hand.
- `needs` joins the declaration digest. Adding a need or a hint moves the digest and stops a pinned flow with
  `needs-grew`. Removing one is safe.
- **Agrees with** flow-security.md P1 (inferred from Tools, `needs` in the declaration, a new need is breaking) and
  flow-cwl.md P5 (`needs` and `hints`). **Conflicts with** flow-security.md P1 and its P2 sample in one detail: they
  write `on` as a pattern over the program's args, and the sample shows `repo:$repo/branch:fix-*`. I drop patterns
  (reasons in P4). The Reference type has no pattern today (`kalfa/permissions/src/Reference.ts`: an id is non-empty and
  has no space, `#` or `:`).

### P2. Words compare by equality; the host owns implication

- The checker compares permission words as exact strings. It never reads a hierarchy, and a word never implies another.
- "Edit includes read" is the host model's union (0056). The runner's Check applies it. The checker does not.
- Word spelling: bare words copied from a registry where one exists, otherwise a prefixed word (`git.merge`,
  `acme.deploy`), which flow-ecosystem.md P4 already lists for meaning words. Same folder, new entry kind
  `permission`. The checker still does not read the folder.
- **Answers** flow-security.md's open question on a shared word list: equality plus a prefix, no shared package. It
  guesses the same ("opaque strings compared by equality ... is the likely answer"). This file adds the reasons: lessons 3
  and 4.

### P3. The object comes from args and literals only

- A need's `on.id` may be filled from a script arg or a literal. It may not be filled from an answer field.
  Placeholder error: `fabsh/needs-object-from-answer`, tier 1. A family step may fill it from its key only if the
  family's list is an arg (open, with C26 and Dec 29).
- Why this is an error, not "left to the run": the first draft of this rule said an answer-filled object is checked at
  the send. The trace below broke it. A caller who holds `code.merge` on two repos lets a reviewer's answer name the
  second one, and the send passes. The grant has to be minted at start from values nobody outside the run wrote.
- Agrees with the shape rule in the index ("a value may pick a route, fill an arg, or name an instance in a family with
  a ceiling. Nothing else") and with flow-security.md P3 and P4 (tainted text may not enter a field with a meaning
  word). It also gives that sink rule a place to bite at start.

### P4. The narrowing rule

1. **Mint.** At start the runner builds the run's grant: for every step, its `needs` with args filled, meet what the
   caller holds. A missing required need refuses the start, and the refusal lists every missing need at once
   (`fabsh/needs-not-held`, runner). A missing hint is dropped and listed on the `started` fact.
2. **Carry.** A step receives only its own entries. A flow that starts another flow passes a subset (flow-security.md
   P2 law 2).
3. **Send.** Each send is allowed only if its (permission, object) is in the run's grant and the host's Check passes
   now. A send outside the grant is `denied` even if the caller holds it. This is stricter than flow-security.md P2
   law 1 (a subset of what the caller holds, re-checked at each send); it adds "and a subset of what was minted".
4. **Narrow at start, by the caller.** `fabsh run ... --allow <need>` (placeholder) may shrink the grant. It may not add.
   Shill, Deno's flags and OAuth's partial grant do the same. The reply says what was granted.
5. **No per-step narrowing clause in version 1.** The arg-filled object already narrows to one repo, and a program
   declares only what it uses. A clause such as "this step, only this branch" needs an object model with nesting that
   Permissions has only by arrow, and the host may not enforce it (lesson 11). Add it when a real flow needs it.
6. **A route never carries authority.** An answer field with a secret meaning word is refused (flow-security.md P5). A
   Proof moves only by the host (the vouch step), bound to one object and one message (0057, 0073).

This keeps flow-security.md's three laws and adds one (the send is bound to the minted grant). It does not change
0029: a hand-over gets at most its caller's rights.

### P5. What the checker proves before the run, and what it leaves

| Claim | By | Verdict |
| --- | --- | --- |
| Every step's required need is in the script's needs (ceiling, when one is written) | equality over words and filled objects | proven or `fabsh/needs-undeclared` |
| No need's object comes from an answer | where each arg is bound | proven or `fabsh/needs-object-from-answer` |
| Every word is one the host knows | an optional host profile (P6) | proven, or "unchecked" with no profile |
| Every path to a guarded step passes a step a person answers | graph search (flow-security.md P4) | proven or `fabsh/tainted-route` |
| A required need is never met by a hint, or downgraded by a ceiling | Fuchsia's no-upgrade rule | proven or error |
| The caller holds each need | the store, at start | not provable here; `fabsh/needs-not-held` |
| The object exists and the host opens only what `gives` says | the host | not provable here; `denied` |
| A program in another language uses only the path the host gave it | nothing | not provable; see the end |

Three verdicts, as flow-algebra.md prints them: proven, refused with a fix, or left to the run with the reason named.
Codes use the settled `fabsh/` spelling; flow-types.md and the index write `flow/`. Pick one before any code ships.

### P6. A host profile, and synonyms kept by the host

- The host publishes one JSON file: the permission words it understands, a table of synonyms (`git.merge` means
  `code.merge`), and which words are guarded. The checker takes it as an optional input, the way Fuchsia's checker
  takes a component tree config. With none, the checker still proves coverage by equality and prints "words unchecked".
- Why the host and not the flow author: a rename decides what authority a program gets. If a script author could map
  `git.merge` to a broader word, the script would widen a program. The wall is the caller's own rights, but the host is
  the party that knows what its model means. A per-flow rename in the `uses` table is open.
- Agrees with flow-ecosystem.md P4 (the checker never reads the dictionary; this is a different, smaller file, owned by
  the host, not the dictionary) and with flow-types.md's rule that independent authors need a renaming layer.

### P7. Decision 11: infer, show, and let a ceiling be optional

- The checker computes a script's needs from its steps and writes them into the script's derived declaration, with
  hints marked. The caller sees them before start.
- A `needs` line in a script is a ceiling, not a requirement. If written, the checker errors on a use not in it. A
  hand-over from an agent may carry one.
- **Supports** the index's lean on Decision 11 (65% to 70%). The sources split: Fuchsia writes every hop, Android and WIT
  infer and show. Inference with a visible result is the one that survives the 15-minute bar.

### P8. Levels live in the host's model; hints widen too

- Three levels: ordinary, guarded (a person's passkey proof), `self` (the program's own duties; a flow cannot ask for
  it). A declaration never states a level; the host's model does (Android's rule). Agrees with flow-security.md P2 and
  P4, and adds only "never in the declaration", so a program cannot call its own need ordinary.
- Adding a hint changes the digest and stops a pin, like a need (lesson 7), and the start fact lists granted hints
  beside dropped ones. flow-cwl.md P5 does not say what happens when a hint is later granted; this fills it.

### P9. Cost

| Piece | Lines (with tests) | Files | Agent hours |
| --- | --- | --- | --- |
| Coverage over words and filled objects, object-source rule, hint and need matching | 200 | 2 | 3 |
| Host profile read, unknown word, synonyms | 100 | 1 | 1.5 |
| Mint at start, all misses in one list, hints reported, send bound to grant | 160 | 2 | 3 |
| Total beyond flow-security.md's 1,300 | about 460 | 5 | about 7.5 |

The runner half partly overlaps flow-security.md's 400 lines for grant carry and re-check; subtract about 100 if
built together. No model runs. The unit tests are the traces below.

## Traced on the land-from-issue flow

Three authors. One writes `triage` and `review.check` (Effect, needs from Tools). One writes `fix` (Effect, an agent).
One writes `merge` in Python, by hand, using a word of their own, `git.merge`. The script is the one in
flow-security.md P7, placeholder spelling. Caller holds, on `repo:acme/site`: `tracker.read`, `code.read`, `code.push`, `code.merge`. It
does not hold `tracker.comment`.

I ran a throwaway script (about 150 lines, kept in the session's scratch folder and not saved here) that encodes P1 to
P5 and the host profile. Rows 0, 1, 5 and the need-added half of row 4 ran. Row 2, row 3 and the hint rows of row 4
are my reasoning, not a run. It is my own rules checking my own rules: it shows they agree on this flow, not that
three authors would write them.

| Round | What happens | Result |
| --- | --- | --- |
| 0. Check, no subject | Host profile maps `git.merge` to `code.merge`. | Clean. One note: `git.merge` read as `code.merge`. |
| 0. | Script's inferred needs. | `tracker.read`, `code.read`, `code.push`, `code.merge`, all on `repo:$repo`; hint `tracker.comment` on `repo:$repo`. |
| 0, awkward A. | A written ceiling forgot `code.merge`. | `fabsh/needs-undeclared`: step `m` uses `code.merge on repo:$repo`. |
| 0, awkward B. | `merge --repo` is filled from the reviewer's answer. | `fabsh/needs-object-from-answer`. This is the case that broke the first draft. |
| 0, awkward C. | An agent hands over the same flow with a route `r1 -> m`, skipping the vouch. | `fabsh/tainted-route`: a path reaches `m` with no vouch step. |
| 1. Start as the owner (`--repo acme/site`). | Mint. | Grant: 4 needs on `repo:acme/site`. Hint `tracker.comment` dropped and listed. |
| 1. Start as an agent that lacks `code.merge`. | Mint. | Refused, naming `code.merge on repo:acme/site`. One list, not one miss at a time. |
| 1. Hostile arg `--repo '*'` or `acme/site/../other`. | Mint. | Refused on all four. Equality sees a repo nobody holds. A `like`-style match would have matched. |
| 2. The `changes` loop runs twice. | Same needs, same grant. | No second ask. Each send re-checks. The grant is part of the run, so a cycle does not grow it. |
| 3. Restart, key revoked while the vouch waits. | `m.go` is sent. | `denied`, no route takes it, run `stopped` (as flow-security.md P7 round 2). |
| 4. Friend B ships `fix` 2 with a new required need `tracker.write`. | The pinned digest moves. | `needs-grew` at start. A hint added instead: also a stop (P8). A hint removed: safe. |
| 5. Awkward: caller holds `code.merge` on `acme/site` and `acme/other`. An answer names `acme/other`. | Send `code.merge` on it. | Denied: "caller holds it, the run's grant does not". |

What round 5 shows. Without the minted grant, the send passes, because the caller's rights are enough. The grant is
what makes P3 hold at run time even when the checker is skipped, so it is not decoration.

Where this still breaks, said whole.

- **A program with its own credentials.** Friend C's Python code may call GitHub with a token it holds. No `needs` list
  stops that. Fuchsia has no gap here because the namespace is the only way out. Ours holds only if the host mints the
  access (the repo's grants with `gives`, 0104) and the program has no key. Hand-written JSON that lies is a claim
  until enforcement says otherwise.
- **Text-to-text attacks and secrecy** are not touched, as in flow-security.md.
- **A grant wider than the ask.** If the host opens more than `needs` (0104's `gives`), the minted grant covers it.
  The start fact should print `asked` beside `opened`. I did not trace a real host.
- **Families.** A fan-out over a list of repos must enumerate the objects at start. I traced no family.
- **Hints.** The trace drops a hint the caller lacks. The agent that wrote the `fix` step probably behaves differently
  without it. A dropped hint should be an answer the program can see (flow-gates.md: every failure is a routable
  answer), and I have not designed that.

## What this cannot tell us

- Whether three authors who never meet will write the same words for the same need. The compose test showed authors
  wrote `format` where the sheet told them to. No test has done this for permissions. The first-contact trial
  (flow-usability.md) needs a round where someone writes a `needs` list from the sheet.
- Whether equality only is enough once a flow needs "this repo, only fix branches". That is the question that would
  bring patterns back, and it depends on the host's token granularity (0104), not on language design.
- What a person sees: whether a list of five needs before the first start is read or clicked through (flow-redteam.md
  asks the same of a vouch page).
- How the analyzer in Fuchsia handles collections and `as` chains. I did not read its source, only docs and a
  troubleshooting page. Its current list of capability types may be longer than the old snapshot says.
- Whether a host profile can be kept small. It adds a file to publish and a place to be wrong.
- Cost of one Check per send on a busy flow (flow-security.md leaves it unsized).
- Whether UCAN's chain and signature model matters for flows that cross hosts. I read only its structure.

## Sources I could not read, or read only through a summarizing fetch

Read from the primary text, in full or in the parts cited: RFC 6749 (section 3.3 and the refresh request text),
RFC 8707 (introduction and section 2), RFC 9396 (sections 2 and 5, in part), RFC 8693 (scope parts), the WIT
document (package names, worlds, includes, transitive imports), the Component Model Explainer (linking passage and
name sections, by search), the UCAN spec (Command, Attenuation, Metadata), UCAN Delegation (policy, validation, time
bounds), the OpenAPI 3.1.1 source (Security Requirement Object), the Kubernetes RBAC source (escalation section), the
Fuchsia `ffx` reference text (`verify routes` and `route-sources`), the older Fuchsia troubleshooting page (static
analyzer section), the Cedar paper (abstract, contributions, policy analysis opening), and `kalfa/permissions`'
README, glossary and `Reference.ts`.

Read through a summarizing fetch, so the wording is the tool's and quotes are limited to what the tool returned:
Fuchsia's Capabilities, Directory, Availability, Protocol, Topology, Introduction, component manifests and
`development/components/build` pages, the CML reference, RFC-0155, `verify routes` build integration page; WASI's
Capabilities and Design Principles pages; the Android permissions overview, `<permission>`, `<permission-tree>`,
`<uses-permission>` and defining-permissions pages (the last two came back close to whole).

Could not read or did not: Scrutiny's source code and its route-source configuration format; how it treats collections
and renamed offers; the component model's type-matching rules (the Subtyping page returned 404); the UCAN Invocation
and Revocation specs (I downloaded Invocation and did not read it); RFC 9396's token and introspection sections;
Android's `protectionLevel` flag reference; Fuchsia's `fidl` naming rules; Biscuit and macaroon caveat algebra beyond
flow-security.md's notes; the Kubernetes `can-i` command.
