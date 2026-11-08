# Connectors: plugging an outside tool into fabrika

**Proposed 2026-11-06.** Nothing here is decided yet. It builds on points the owner already
decided, each named:

- **Every edge is a typed service,** even with one Layer (decided 2026-10-25,
  [services](./services-and-our-own-ci.md)), and **the fake comes first** (decided 2026-10-04,
  [backend as a library](./backend-as-a-library.md)).
- **The app decides what crosses, never the program, and no real key goes into a box** (decided
  2026-10-24, [programs run in a box](./programs-run-in-a-box.md)). In `next/`, **a program never
  gets a stub for its power;** the wiring holds one table, `{chaos: Nemesis}` (Tier 1, approved
  2026-11-01, [Tier 1's detail](../plan/tier-1-detail.md)).
- **A permission is a grant on the ledger;** a capability only says what a host can do (decided 2026-10-31,
  [brain, hands, window, agent](./brain-hands-window-agent.md)).
- **A secret is `Redacted` to the one line that sends it, and a state holds a secret's name**
  (decided 2026-10-26 and 2026-10-28, [secrets are redacted](./secrets-are-redacted.md)).
- **The team shares the work, never a login** (decided 2026-10-26,
  [agents behind one service](./agents-behind-one-service.md)).
- **GitHub is an integration of the tracker's, on the person's own login; the tracker holds no
  token** (decided 2026-10-26, [tickets start in our tracker](./tickets-start-in-our-tracker.md)).
- **A browser is always a client** (decided 2026-10-30, [the note](./a-browser-is-always-a-client.md)).
- **An agent signs its own writes, never the person's** (direction decided 2026-11-04,
  [inputs carry their sender](./inputs-carry-their-sender.md)).
- **One job per program; programs meet on typed pipes** (G1 and G6, decided 2026-11-03,
  [program guidelines](./program-guidelines.md)).
- **Cmd-K's last row is Ask, and it asks your default agent;** the answer streams under it, and `@`
  means people and agents, `#` rooms, `>` fabsh and `?` help (Q4 and Q5, decided 2026-11-07,
  [pickers](./picker-guidelines.md)). So connectors add no program to ask with and no symbol of
  their own. An earlier draft of this note had its own `ask` program; the Ask row does that job.
- **A connector is a name, like an agent or a person** (the `@` line, decided 2026-11-07,
  [summon guidelines](./summon-guidelines.md#a5-every-name-is-a-mailbox-address)): "A connector is
  registered under a name by `summon linear from linear`, then `@linear` reaches it like any name;
  the `from` slot's grammar is not written yet." Every `@name` is a mailbox; people, agents and
  connectors share one list of names; a later `@name` on a line hands the first one a handle (A4);
  names belong to a person, and permissions ride on the alias. This note proposes the `from` slot.

Built from [experiment 230](../../experiments/230-connectors.md), which read 39 makers, vendors and
WCAG pages and checked today's GitHub integration against them, and a Design canvas, "Connectors
guidelines". Neither is a measurement. Four designs were built and shot in today's app on local
branches, on a fake with no network; they are not on main. Tags such as [c1] and [v1] are the
experiment's, with their links there.

```ts
// A sketch, next/. Not built, not typechecked. Today's tracker GitHub integration, rethought,
// with Linear beside it. A connector is a name with a mailbox (summon guidelines, A5); this note
// proposes what `summon linear from linear` does. The agent never reads Linear itself: it sends
// a letter to `linear`, and only the connector holds the read.

// The `from` slot, proposed: it names a connector the wiring knows. The summon is the moment to
// sign in and pick, once; `summon support from linear` would be a second, narrower name.
const From = Schema.Literals(["linear", "github"]); // Slack, Google Drive, HubSpot later

// K1: one narrow read service per job, and its fake written first.
class LinearIssues extends Context.Service<
	LinearIssues,
	{readonly list: (team: TeamId) => Effect.Effect<ReadonlyArray<Issue>, ConnectorError>}
>()("@kampus/libfabrika/LinearIssues") {}
class RepoFiles extends Context.Service<
	RepoFiles,
	{readonly read: (path: RepoPath) => Effect.Effect<FileText, ConnectorError>}
>()("@kampus/libfabrika/RepoFiles") {}
const linearIssuesOf = (issues: ReadonlyArray<Issue>) =>
	Layer.succeed(LinearIssues, {list: (team) => Effect.succeed(issues.filter((i) => i.team === team))});

// K3: the app grants, in the wiring table. A read Cmd from any other program is refused, bad_cmd.
// Each connector is one program with one read (G1); an agent gets no read service at all.
const reads = {"connector/linear": [LinearIssues], "connector/github": [RepoFiles], tracker: [RepoFiles]} as const;
// K8: a letter to a connector nobody summoned fails in words, so the agent learns a key is
// missing and never sees one.
type ConnectorError = {_tag: "unauthenticated"; tool: Tool} | {_tag: "unavailable"; tool: Tool};

// K2 and K5: a pick writes the grant on the ledger, with the source's own visibility.
const AccessGranted = Schema.TaggedStruct("access.granted", {
	id: GrantId,
	name: Schema.String, // "linear": the connector's name; the grant rides on it, as permissions on an alias
	tool: Schema.Literals(["linear", "github"]),
	resource: Schema.String, // "team:SUP", "repo:acme/web/docs/": OAuth's resource (RFC 8707)
	visibility: Schema.Literals(["public", "private"]), // the source's word, copied at the pick
	token: SecretName, // the name of the person's OAuth token in their own store, never the token
	saw: Hash, // the hash of what the picker showed, as `saw` means on an answer to an ask
});
// The entry's own by (who picked), arrivedAt (the referee's clock) and sentAt (theirs) come with it.
```

```text
one ask, one connect and pick, traced: nobody has summoned linear yet
Cmd-K, Ask row      "what did support say about the export bug?" and Enter; typing ran nothing (Q5)
the agent           sends a letter to linear; the brain answers unauthenticated linear
the answer          streams under the Ask row: "Linear is not connected." [Connect] [Don't ask again]
Connect             runs `summon linear from linear` (one commands row, G7); a press opens Linear's
                    own sign-in in the person's browser (WCAG 3.2.5)
browser returns     the token goes to the person's own store as "linear"; no box and no window sees it
the picker          Platform, public: "The project sees what linear reads."
                    Support, private: "Only you see it. Share one issue to show the project."
Space on Support    one entry: access.granted {name: "linear", resource: "team:SUP", visibility: "private"}
                    and linear joins the person's one list of names, beside their agents
the agent asks      a letter to linear again; the table says connector/linear may read; the brain calls Linear
the answer          lands in your DM with the agent; each cite says "Only you see this"
the ledger          access.read {grant: "g2", count: 3}, where the answer landed
focus               back on the answer, where Connect was; status: "Connected to Linear. Reads Support."
```

```text
the same, typed: the `@` line, in fabsh
fabsh$ @linear what is open in this cycle?   refused: "No one is called linear. summon linear from
                                              linear connects Linear." Nothing starts (A5, OTP)
fabsh$ summon linear from linear             sign-in and picker as above; linear is a name now
fabsh$ @linear what is open in this cycle?   a letter to linear's mailbox, in the background
fabsh$ @scout why is SUP-12 stuck? @linear    scout answers, with a handle to linear (A4)
```

## Which version

- **`next/`:** all of it. No tier names connectors yet (see [which tier](#which-tier)). A Linear
  read needs the person's store, which is Tier 4's Secrets, and the picker needs Tier 2's pipes.
- **Today's version (`programs/tracker`, `apps/fabrika`):** not changed by this note. The `@` line
  says "connectors and other people need the brain", so a connector name is `next/`'s. Its GitHub
  integration is the running example, read on main. Three small fixes are offered at
  [a tryout in today's version](#a-tryout-in-todays-version), none filed.

## The shape

### Two facts for one grant, and five entries

```ts
// A sketch, next/. Not typechecked. Effect Schema writes `_tag`; tags follow the ledger's spelling.
const Tool = Schema.Literals(["linear", "github"]); // Slack, Google Drive, HubSpot later
const Visibility = Schema.Literals(["public", "private"]);
const AccessGranted = Schema.TaggedStruct("access.granted", {id: GrantId, name: Schema.String, tool: Tool, resource: Schema.String, visibility: Visibility, token: SecretName, saw: Hash});
const AccessRevoked = Schema.TaggedStruct("access.revoked", {grant: GrantId, saw: Hash, provider: Schema.Literals(["revoked", "none", "failed"])});
const AccessRead = Schema.TaggedStruct("access.read", {grant: GrantId, asked: Schema.String, count: Schema.Number});
const AccessFailed = Schema.TaggedStruct("access.failed", {grant: GrantId, why: Schema.Literals(["expired", "revoked_upstream", "unavailable"])});
// K8: "Don't ask again" on an offer, written in the person's own object, so only they stop seeing it.
const AccessDenied = Schema.TaggedStruct("access.denied", {tool: Tool});
// And on every entry a program writes, filled by the library, never the program's author:
//   tainted: boolean  (true when the run that wrote it had read text from outside)
```

- **Two places, two facts.** The wiring table is code: which program may ever ask for which
  service. The pick is a fact: which resource a person lets it read. Neither stands in for the other.
- **`visibility`** is GitHub's own field name for a repository and Linear's word for a team's
  privacy. It is copied at the pick, since it can change in the source later.
- **`tainted`** is the industry's word from taint tracking (Perl's taint mode): this writer had read
  text that came from outside. It is short, one meaning, and `rg` finds it nowhere else here.
- **`granted` is taken.** Tier 1's door writes `granted` for a let-in window key. This is a
  different kind of grant, so it gets its own tag, `access.granted`.
- **How it was checked:** not compiled. The four design branches typed a fake `ConnectionManager`
  in today's version with the same fields (`sees` copied from the resource, never from the person),
  which is the nearest check.

## The 8 principles

### K1: one narrow read service per job, fake first

**Lean, 85%.** Kind: law and lint.

- **What it means.** A connector is a typed service for one job, such as `LinearIssues` or
  `RepoFiles`, with its fake Layer written first. A write, if one ever comes, is a second service.
- **Why.** "Every edge fabrika crosses is a typed service, even where only one Layer exists"
  ([services](./services-and-our-own-ci.md)). "Build the fake first"
  ([backend as a library](./backend-as-a-library.md)). Today's `CodeHostWrites` is "kept apart from
  the reads and handed out on purpose" (`packages/pipeline/src/services.ts:97-99`).
- **Linear.** Linear's own integrations are per job: GitHub links pull requests to issues, Slack
  posts notifications. On our pieces: each job one service, and every program's tests get its fake
  for free.
- **Elm.** A service sits behind a Cmd; the program sees only the Msg that comes back, as Elm's
  `Http` does.
- **What holds it.** The service's type: a program given only `LinearIssues` has no write to call.
  A lint that each connector service exports a fake could hold the second half; it is not written.
- **The doubt.** One service per job may split too fine once Slack, Drive and HubSpot arrive. The
  third tool settles it.
- **Cost.** A fake per service, written before the real one.
- **Today's example follows it.** `PullRequests` has one call and a fake
  (`programs/tracker/src/pull-requests.ts:32-40`).

### K2: picking is granting

**Lean, 80%.** Kind: law.

- **What it means.** The person picks the real thing: a Linear team, a repository and folder. The
  pick is the grant, written on the ledger. No second yes or no box.
- **What a resource is, per tool.** The smallest thing the tool itself can lock. Anything narrower
  is a filter only our connector applies, and the note says so rather than letting it look locked.

  ```text
  tool     resource       who holds the limit
  linear   a team         Linear, if the key is an API key limited to the team; with OAuth, only our
                          connector, since "read" is "Read access for the user's account"
  github   a repository   GitHub, through the app's "Only select repositories"
  github   a folder       only our connector: GitHub's permissions stop at the repository
  ```

  Linear: an API key can be limited "to specific teams in your workspace"
  ([Linear, API and webhooks](https://linear.app/docs/api-and-webhooks)), and an OAuth token's
  scopes are `read`, `write` and narrower writes, none per team
  ([Linear, OAuth 2.0](https://linear.app/developers/oauth-2-0-authentication)). GitHub: "the user
  or organization owner who installed the app can decide what repositories the app can access"
  ([GitHub, deciding when to build a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app)),
  with no path. All read 2026-11-07. An organization is never a resource: it is GitHub's "All
  repositories", wider than any job here.
- **Why.** Sandstorm: "there is no need for a separate security question" [c1]. Yee: "The single
  act of selecting the file should convey both the identity of the chosen file and the authority to
  read it" [c3]. Ours: "Whether a client may do something is a grant, on the ledger."
- **Linear.** Linear's GitHub setup: "Select All repositories or Only select repositories" [c9].
  On our pieces, the picker is one program, or a sheet in the program that reads, and its `picked`
  Msg writes the fact.
- **Elm.** The picker is a machine; its `picked` Msg is the only path to an `access.granted`.
- **Accessibility.** Each row says what it grants (WCAG 3.3.2); the pick is told as a status
  (4.1.3).
- **What holds it.** A law: no `access.granted` without a `picked` Msg from a person's own client.
- **The doubt.** No daily tool grants per program inside one app; only Sandstorm does. And a whole
  Linear team may be too wide a pick to mean much. A week of use settles it. Whether a grant should
  record who holds its limit (Linear, GitHub or our connector) is open: the code that knows it today
  can change, and the entries written before would not say.
- **Cost.** One picker per tool, drawing that tool's places.
- **Today's example breaks it.** What it reads is a constant, the same for every person
  (`programs/tracker/src/github.ts:37-41`).

### K3: the app grants, never the program

**Lean, 85%.** Kind: law.

- **What it means.** The wiring table says which program may ask for which service:
  `{"connector/linear": [LinearIssues]}`. A program never names one. A read from any other program
  is refused as `bad_cmd` and writes only the refusal. An agent reads nothing outside itself: it
  sends a letter to a connector's name (A5), so the only program that ever holds `LinearIssues` is
  the connector, one job (G1).
- **Why.** "The app decides what crosses, never the program." And Tier 1: "The wiring
  (`brain.ts`) holds one table: `{chaos: Nemesis}`. A `fire` from any other program is refused".
- **Linear.** No Linear answer: Linear is one app, so its integrations are per workspace. The
  nearest is its per-integration settings page.
- **OTP.** A supervisor's child spec gives a child its start arguments, and the child cannot ask for
  more.
- **What holds it.** The table, and a law that a read Cmd from a program not in it is refused.
  The box keeps `globalOutbound: null` and an empty env.
- **The doubt.** A person may look in one place (the pick) and miss the other (the table). The
  list in K7 shows both.
- **Cost.** One row per program that reads; none for the rest.
- **Today's example breaks it.** The Layer is handed to the whole host
  (`apps/fabrika/src/host/main.ts:42-56`, `:80`).

### K4: a login is a weaker key, in its person's own store

**Lean, 80%.** Kind: law.

- **What it means.** Ask the provider for the narrowest key: Linear's read-only endpoint, or its
  `read` scope [v1]; a GitHub App user token with contents read. It lives in the person's own store,
  is read as `Redacted` on the line that sends it, and never goes into a box, a window or the ledger.
  The store refreshes it.
- **Why.** The valet key: the limit lives in the key, not in the valet's honesty [c32]. Linear's
  endpoint "only ever exposes read tools" [v1]. "Each person's keys live in their own ledger
  object". "No real key goes into a box". MCP: "MCP servers **MUST NOT** accept any tokens that were
  not explicitly issued for the MCP server" [v3].
- **Linear.** Each person adds "their personal connection" under Settings > Connected accounts,
  and activity is "attributed to you" [c9].
- **Elm.** No secret in the model. The state holds the secret's name, `{secret: "linear"}`, and the
  runtime does the call.
- **Accessibility.** The login happens in the person's own browser, where their password manager
  works (WCAG 3.3.8), and opens only on a press (3.2.5).
- **What holds it.** The store answers `Redacted`; the state's type holds a name; the box's empty
  env is a Tier 1 law already.
- **The doubt.** Canon names two stores: "their own ledger object"
  ([secrets](./secrets-are-redacted.md)) and "their own locker on one shared Cloudflare account"
  ([agents behind one service](./agents-behind-one-service.md)). Lean: one store, the locker inside
  the person's own object, 70%. The owner settles it. And GitHub's user token "expires after eight
  hours" [v2], so the store needs `set` as well as `get`, which the secrets note already allows.
- **Cost.** A refresh on the store, and a reconnect path when it fails.
- **Today's example is half.** No token reaches the tracker, but `gh` holds a full login of
  whoever runs the host (`packages/pipeline/src/sh.ts:13-19`), and a brain on workerd cannot start
  it.

### K5: a read keeps the source's own visibility

**Lean, 75%.** Kind: law and taste.

- **What it means.** What is open to the whole company in the source (a public Linear team, a
  repository everyone there can read) may land in the project. What is private there (a private
  team, a deck only the founders see) lands in the reader's own space. Sharing one private item is
  an act, signed by the person, and the screen says who will see it. Once shared, a copy is out:
  the project sees it whether or not they can open the source.
- **Why.** Linear's Slack integration: "we'll show expanded links anytime you post issue, project,
  document, or initiative links from public teams in Slack", and "URLs associated with private
  Linear teams never unfurl" [c8]. Claude's connectors reach only what "the individual user has
  access to, unless the connector uses a shared credential" [c21].
- **Linear.** That rule is Linear's own, so this is the closest match in the note.
- **Elm.** Data: `visibility` is a field on the grant, and the view reads it. No flag elsewhere.
- **Accessibility.** "Only you see this" is said in words, never only as a tint (WCAG 1.4.1).
- **What holds it.** A law: a read on a grant with `visibility: "private"` writes only to the
  person's own object. A shot beside Linear checks the words.
- **The doubt.** "Everyone on a ledger sees all of it" is itself a proposed lean, and so is the
  person's own object, "open to that person only"
  ([the ledger goes to Cloudflare](./the-ledger-goes-to-cloudflare.md)). Google Drive shares per
  file, which two values may not hold. The owner settles the first on the walk; Drive settles the
  second.
- **Cost.** A second place an answer can land, and a Share act.
- **Today's example is untested.** The answer stays in one window's state
  (`programs/tracker/src/machine.ts:408-409`); nothing lands on a shared ledger.

### K6: outside text never drives an outside write

**Lean, 75%.** Kind: law.

- **What it means.** A program whose grants read text written outside the company gets no outside
  write service. It may write on the ledger as itself: reply, or file a ticket. Every entry records
  whether its writer had read outside text, as `tainted`, filled by the library, not the author.
- **Why.** Meta's Rule of Two, as our lean has it: "The step that reads a talk has no [C]. ... It
  may reply on the ledger, or file a ticket as itself." Claude: "Malicious MCP servers may include
  hidden instructions" [c21]. And the data rule: a fact that exists only when something is written
  goes in now.
- **Linear.** No Linear answer: Linear bundles read and write per integration. We are stricter.
- **Erlang.** A process can send only to a pid it was given. A program with no write service has
  nothing to send to.
- **What holds it.** The wiring table refuses, at load, a program given both an outside read and
  an outside write. The library sets `tainted`.
- **The doubt.** If a tool's scopes cannot be narrowed (said of HubSpot's MCP server, **secondary**),
  our code alone holds the rule. Whether `tainted` per run is too coarse is open; per entry is the
  smallest that is honest.
- **Cost.** One flag per entry, and a load check.
- **Today's example follows it, unrecorded.** The tracker reads anyone's words
  (`programs/tracker/src/pull-requests.ts:13-14`) and has no GitHub write; nothing records that it
  read them.

### K7: one place to see and undo

**Lean, 80%.** Kind: taste and law.

- **What it means.** One list shows every connection: what each grant reaches, which program reads
  it, who sees it, and its last read. Disconnect revokes at the provider, not only our copy. Where
  access is missing, the place the data would be says so, with one way to connect.
- **Why.** Settings > Connected accounts [c9], Manage apps [c12], linked apps [c22], Connected apps
  [c23]; Yee's Visibility and Revocability [c3]. A power of attorney binds "third parties" until
  they are told [c34]; Raycast asks the provider to revoke on logout [c13].
- **Linear.** Its Connected accounts page and each integration's settings. On our pieces: one
  program lists all, and each reading program shows its own sources too. The `@` line already puts
  connectors in the person's one list of names, beside agents (A5); proposed: `dismiss linear`
  ends the name and writes `access.revoked` for its grants, and the connections list also ends the
  login itself at the provider.
- **OTP.** A supervisor's `which_children` lists every child, and `terminate_child` ends one.
- **Accessibility.** "Access ended" is a status (4.1.3); a failed connect says which and why
  (3.3.1); a reconnect keeps the work (2.2.5, AAA); focus comes back where Connect was (APG).
- **What holds it.** A law: after `access.revoked`, no read runs on that grant. A shot checks the
  list beside Linear.
- **The doubt.** Not every provider has a revoke call. Then `provider: "none"` is recorded, and the
  screen says the token was deleted here but not ended there (Yee's Expected Ability [c3]).
- **Cost.** One program, and a revoke per tool.
- **Today's example breaks it.** No list, and no undo short of editing source.

### K8: ask at the moment, list in one place

**Lean, 80%.** Kind: law and taste.

```ts
// A sketch, next/. The offers are worked out from the model, never stored.
// Two moments ask for a tool: a pasted link, and a read that came back unauthenticated.
const offers = (m: Answer) =>
	unique([...links(m.question).map(toolOf), ...m.refused.map((e) => e.tool)])
		// "https://linear.app/acme/issue/SUP-12" -> "linear"; {_tag: "unauthenticated", tool: "linear"}
		.filter((t) => wired(t) && !summoned(m.person, t) && !denied(m.person, t));
// Twenty tools wired, no link, every letter answered: offers is empty, and the screen shows none.
// A typed `@linear …` with no linear is not an offer either: an unknown name is refused, and
// the refusal names the summon. Only `summon linear from linear` makes the name.
```

- **What it means.** The agent's answer offers to connect only the one tool the moment needs. It
  shows where the answer lands: under Cmd-K's Ask row, or in a room where the agent was mentioned.
  Two moments count: a pasted link from a tool nobody has summoned for this person, and the agent's
  own letter, chosen from a plain question, to a connector nobody summoned, coming back
  `unauthenticated`. A person who types `@linear …` with no linear gets a refusal, not an offer:
  "No one is called linear. summon linear from linear connects Linear." A name exists only once
  it is summoned, as `Name ! Msg` fails on an unknown name in OTP and IRC answers 401 "No such
  nick" ([the `@` line](./summon-guidelines.md)). `@claude` starting claude is the one exception
  canon names ([shared tiles](./shared-tiles.md)); a connector's summon is a sign-in and a pick,
  too much to start from a typo. Every other tool stays out of sight.
  "Don't ask again" hides that tool's offers for that person. Every tool, summoned or not, sits in K7's
  one list, where a person can connect ahead with `summon linear from linear`.
- **Why.** Notion, with dozens of apps: "The first time that you paste a link from one of these
  platforms, you'll see a button that asks you to connect to the app." and "You can connect
  multiple accounts either through `Settings` → `My connections`"
  ([Notion, link previews](https://www.notion.com/help/link-previews), read 2026-11-06). Hermes
  Agent, for a plain question: "A connector call that needs an account you haven't linked returns
  a `CONNECTION_REQUIRED` error", and in its desktop app the call "shows a card, blocks until each
  app is connected or skipped"
  ([Hermes, tool search](https://hermes-agent.nousresearch.com/docs/user-guide/features/tool-search),
  read 2026-11-07). Found after the four designs: design 2 showed a "Not connected" row for every
  wired tool, which does not survive twenty tools.
- **Linear, on our pieces.** The offer is the answer's, so the agent program's (G1); the list is
  the connections program's. Connect is one command, so G7 gives it a button, a palette row and a
  tsh word ("a program writes `commands` ... it gets ... the action bar's buttons ... palette rows,
  tsh words", [program guidelines](./program-guidelines.md), G7). Its word is the `@` line's own:
  `summon linear from linear`.
- **Elm.** `offers` is a view of the model, worked out in `view`, never a field to keep in step. A
  `unauthenticated` comes back from the read's Cmd as a Msg, like any failure.
- **Accessibility.** The offer comes in the answer's end message ("Scout answered. Linear is not
  connected."), as pickers' two polite messages do (Q5), without moving focus (4.1.3, 3.2.2). It
  names the tool and what connecting gives in words (1.4.1). "Don't ask again" is a real button beside
  Connect.
- **What holds it.** A law: with three tools wired, no link and no refused letter, zero offers; a
  Linear link or a `unauthenticated` letter to linear, one offer, Linear's; after "Don't ask again" on
  Linear, none for Linear and still one for GitHub. The brain, not the agent, writes
  `unauthenticated`, so the agent learns a key is missing and never sees one (K3).
- **The doubt.** The agent picks the tool from each one's description, and two can fit: "what did
  support say?" could be Linear or HubSpot. A wrong pick shows an offer nobody needed. Settle:
  count, in `field/`, how often an offer from a plain question is turned down. And an offer the
  person neither takes nor turns down comes back on the next question that needs the tool; see
  [an offer nobody answered](#an-offer-nobody-answered).
- **Cost.** One worked-out list, one error case on every read service, and one fact,
  `access.denied`. A plain question costs an agent turn, which the Ask row already pays.
- **Today's example has no offer at all.** The tracker reads its constant and never says what is
  missing.

## The smaller calls

### Brain or hands make the outside call

```ts
// A: the brain calls the tool over HTTP, with the person's token from their store. Lean, 70%.
const issues = yield* (yield* LinearIssues).list(team); // a Layer on HttpClient, built at wiring
```

```ts
// B: the hands do it, as a Cmd with needs, on the person's own computer.
{_tag: "cmd", id: "c-52", for: "linear:3", cmd: "linear_list", needs: ["linear"]}
```

- **A, why.** A brain on workerd cannot start `gh`, but it can make an HTTP call. A person with
  only a browser open still gets their reads. It is how Nemesis is built: "`Nemesis`'s live Layer is
  built at wiring".
- **A, cost.** The token is on Cloudflare, in the person's store, and the brain reads it. That
  clashes with the model-login ruling's "Our Worker never sees a real token"
  ([agents behind one service](./agents-behind-one-service.md)); see below.
- **B, why.** The token stays on the person's own computer. **B, cost:** no reads while the laptop
  sleeps, and a browser alone cannot read at all.
- **The doubt** is whether the owner wants an outside login on Cloudflare at all.

### MCP or the tool's own API, per tool

```ts
// Linear: its MCP server's read-only endpoint. The limit is in the key.
const linear = {url: "https://mcp.linear.app/mcp/readonly"};
// GitHub: its own API, with a GitHub App user token that reads contents only.
const github = {api: "https://api.github.com", token: {secret: "github"}};
```

- **Lean, 75%.** Per tool, whichever gives the narrowest key. Linear's read-only MCP endpoint
  "only ever exposes read tools" [v1]. For GitHub, the direct API is what today's code speaks, and a
  file read is one call. That GitHub's MCP server would add nothing here is a **guess**.
- **Cost.** The brain becomes an MCP client, a new edge. Its answers are outside text, so K6 holds.

### The word

**Decided 2026-11-07: connector.** The glossary's row, from the `@` line: "An outside service, such
as Linear, registered under a name by `summon linear from linear`". It adds "What sits behind the
name is not settled", which is what this note proposes.

```text
connector     the tool behind a name: `linear`, from `summon linear from linear`
login         a person's own account with that tool, in their store (K4); Linear calls it a
              connected account
```

Left open, **no lean, the owner picks:** whether the person's login gets a word of its own, as
Linear splits its integration settings from Settings > Connected accounts. This note says "login".

### Which of the person's agents may write to a connector's name

The grant rides on the connector's name (`access.granted {name: "linear"}`), as permissions ride on
an alias. That part follows the `@` line. Open is who may send that name a letter.

```ts
// A: any agent the same person summoned. The Ask row's default agent reaches linear from a plain
// question. Lean, 55%.
const allowed = (from: Name, to: Name) => owner(from) === owner(to);
```

```ts
// B: only an agent handed the name on the line, `@scout … @linear` (A4), for that turn.
const allowed = (from: Name, to: Name, line: At) => line.targets.includes(to);
```

- **A, why.** The Ask row asks the default agent with no `@` at all (pickers, Q5). Under B, "what
  did support say?" could never reach Linear, and K8's offer from a refused letter would never come.
  Names belong to a person, so their agents writing to their connectors stays inside one person.
- **B, why.** It is the narrowest, and the `@` line already writes it: "scout gets a handle to
  researcher and may use it" (A4). A handle is Erlang's pid: a process sends only to one it was given.
- **The doubt.** A4 says what a handle allows, not whether an agent with no handle may write at
  all. The owner settles it on the walk, for agents to agents and to connectors alike.
- **Walked back:** this call first asked whether the agent program or each summoned agent holds the
  grant (lean, the agent program, 60%). The `@` line puts it on the connector's name instead.

### An offer nobody answered

```ts
// A: it comes back on every question that needs the tool, until Connect or "Don't ask again".
const show = (t: Tool) => !summoned(person, t) && !denied(person, t);
```

```ts
// B: shown once; ignored, it goes quiet until the person opens connections. Lean, 60%.
const show = (t: Tool) => !summoned(person, t) && !denied(person, t) && !offeredBefore(person, t);
```

- **A, why.** The person who missed it gets it again, at a moment that needs it.
- **B, why.** Notion asks "the first time that you paste a link" (K8), and an offer on every
  question is noise once twenty tools are wired. The one list (K7) still lets the person connect
  ahead.
- **Cost of B.** One more fact, `access.offered`, in the person's own object.
- **The doubt.** Whether a missed offer is missed or meant. Settle: count, in `field/`, how often a
  second offer is taken.

### How an agent becomes your default

**No lean, the owner picks; outside this note's area.** The Ask row "asks your default agent"
([pickers](./picker-guidelines.md), Q5), and every offer here shows in that answer, but no note says
how an agent becomes the default: the first one a person summons, or one they set. `rg "default
agent"` under `docs/direction/` finds only the pickers note.

### Which tier

**The owner picks.** No tier names connectors. A Linear read needs the person's store (Tier 4's
Secrets) and grants in real use (Tier 5); the picker needs Tier 2's pipes. A tier of its own after
Tier 4 is one answer.

### The four designs

**The owner picks one.** Each is today's version, on a local branch, on a fake.

```sh
connections | pick                    # d1: one list, a picker beside it
pick, its Ask row                     # d2: connect in place, in the agent's answer
connect --to linear | pick            # d3: typed lines; grants | revoke
installed | reads                     # d4: per program, what it may read
```

- **d1** passes K7 well, but the person leaves their work to connect.
- **d2** is the most in context, and alone fails K7: each program keeps its own list.
- **d3** makes every press a line one can save, but an answer can only show a line to copy: a program
  today cannot type into another tile, and the page's clipboard is refused.
- **d4** reads well per program, but needed an "All programs" row for K7, and `programs` is a tsh
  builtin, so its list is `installed`.
- **d2 and d3 are one design with two doors.** Both sign in, pick and grant. Under G7 a `connect`
  command gets its button and its tsh word from one `commands` row, so whichever design wins gets
  d3's typed line too. The real pick is where connect lives: one list (d1), in place (d2) or per
  program (d4).
- **d2, round 2, after K8:** with three tools wired, the `ask` tile showed no offer until a link from an
  unconnected tool was pasted, and then only that tool's, with "Don't ask again" beside Connect.
- **d2 moves to the Ask row (2026-11-07).** Rounds 1 and 2 were built in an `ask` tile of our own,
  in today's app. Pickers made Cmd-K's Ask row the place to ask (Q5), so the `ask` program is
  dropped and the offer shows in the answer under that row, or in a room. Today's palette has no
  Ask row yet ("Today: breaks. No agent in the palette.", pickers Q5), so the deck's prototype
  draws d2 there, and its states get real shots once the Ask row is built on a local branch.
- **d3's typed line is canon's now (2026-11-07).** The `@` line's `summon linear from linear` is
  d3's `connect --to linear`, so the typed door needs no word of ours.
- **The study's lean: d2's connect in place, plus d1's one list, about 60%.** In context where the
  work is, and one place to see and undo. The doubt is two places to remove a source.

## What the ledger records

Data shape first: what fact is lost forever if it is not recorded now?

- **The grant,** `access.granted`, with who picked (`by`), when (`arrivedAt`, and their `sentAt`), the hash of
  what the picker showed (`saw`, its glossary meaning), and the source's `visibility` at that moment. The visibility can change in
  the source later; without it, nobody can say whether a copy landed in the right place.
- **Each revoke,** `access.revoked`, with whether the provider ended it too.
- **Each read,** `access.read`: which grant, what was asked, how many came back, and the referee's
  time. It is written where the answer landed, so a private read's record stays private.
- **Each failure,** `access.failed`: expired, revoked upstream, or unavailable.
- **Each "Don't ask again",** `access.denied`, in the person's own object. Without it, an offer the
  person turned down comes back, and nobody can count how often offers are turned down.
- **`tainted` on every entry a program writes,** filled by the library. Which runs read outside
  text is gone once the run ends, so this cannot be rebuilt later.
- **Never recorded:** the token, and a private read's content on the shared ledger.
- **Rebuilt later:** the last read per grant, counts, which grants went unused.

## A tryout in today's version

Not filed. Three fixes the owner may pick, each small, on the tracker's GitHub integration:

- Let the person pick the repositories and folders in the tracker, saved as their own setting,
  instead of the `GITHUB` constant (`programs/tracker/src/github.ts:37-41`). K2.
- Provide `PullRequests` to the tracker alone, not to the whole host
  (`apps/fabrika/src/host/main.ts:80`). K3.
- Write one row per read, with the repositories and the time. K7, and record wide.

**Size:** about 150 to 250 lines with tests, about 2 to 3 agent hours. An estimate from reading the
code. What it would teach `next/`: whether people change the pick often, and whether a per-program
grant is felt at all with one reader.

## Where this differs from settled notes

- **[Tickets start in our tracker](./tickets-start-in-our-tracker.md)** reads on "the person's own
  `gh` login" with "no new token". In `next/`, the brain cannot start `gh`, so the app holds a token
  in the person's store. The program still holds none. The same note's lean for a watcher already
  accepts "a read-only GitHub token where the watcher runs"; the two were never reconciled, and this
  note sides with the token, kept in the person's store.
- **[Agents behind one service](./agents-behind-one-service.md)** ruled, for the model login, "Our
  Worker never sees a real token." Lean A above has the brain read a connector's token. Either the
  ruling stays the model login's alone, or connector calls go to the hands (B). The owner picks.
- **[The ledger goes to Cloudflare](./the-ledger-goes-to-cloudflare.md)**, a proposed lean:
  "everyone on a ledger sees all of it." K5 sends a private source's read to the person's own
  object instead.
- **The same note's Rule of Two,** a 75% lean for "the step that reads a talk", is widened by K6 to
  any program that reads outside text, and adds `tainted`.
- **[We use the tools we build](./we-use-the-tools-we-build.md):** "The tracker takes Linear's place
  first." Reading Linear fits a company that still runs on it while its team works in fabrika. It
  does not fit as a way for us to keep using Linear. The owner names which.
- **[Programs run in a box](./programs-run-in-a-box.md):** what crosses "comes from the app's own
  config". K3 keeps that for the wiring table; K2 adds the pick as a ledger fact beside it.
- **Tier 1's `granted`** is the door's word for a let-in key. This note uses `access.granted`.
- **[Pickers](./picker-guidelines.md)' Q4** has `@` list "people and summoned agents". The `@`
  line, decided later the same day, puts connectors in the same one list of names, so this note
  has `@` list summoned connectors too.

### Wrong, kept

- Earlier in this study, the Rule of Two (`the-ledger-goes-to-cloudflare.md:1116`) and "everyone on
  a ledger sees all of it" (`:513`) were called decided. **Wrong:** both sit under "Everything else
  below is proposed" (`:146`).
- K5 first read "what my login reads is mine until I share it", 70%. Replaced the same day by the
  source's own visibility, Linear's rule.
- K8 first said "there is no `@linear`: Q4 gives `@` to people and agents", and the wiring table
  gave `LinearIssues` to the agent program. **Wrong as of 2026-11-07:** the `@` line made a
  connector a name with its own mailbox, so the connector holds the read and agents write to it.
- K8 then said a typed `@linear` with no linear starts the summon, as `@claude` does. **Wrong as of
  2026-11-07,** the owner asking on the walk whether a name is known before it is summoned: it is
  not. An unknown name is refused, and the refusal names `summon linear from linear`.

## What it costs

- **In `next/`, a guess:** about 900 to 1,400 product lines and 600 to 900 test lines, 8 to 14
  agent hours: two services and their fakes, the wiring rows, the store's refresh, one connect flow
  per tool, the picker, the list program, four facts, `tainted` on entries, and the laws. Sure: 40%;
  a build plan settles it.
- **It moves the architecture:** the brain starts making outside calls with a person's token. The
  one idea behind it: a key is only as narrow as the provider lets it be, so we ask for the
  narrowest and hold the rest in our own table.
- **Money:** no new paid account. Linear's and GitHub's APIs come with the plans their users already
  pay for.

## What it cannot tell us

- No real tool was connected; no OAuth flow, refresh or provider revoke ran.
- No screen reader was run, so focus and status across the trip to the browser are open.
- Whether a whole Linear team is too wide a pick to mean much.
- Whether two values of `visibility` hold for Google Drive, Slack and HubSpot.
- The designs are today's version, on a fake. Nothing in `next/` was built, and the owner has not
  said yes to the look.
