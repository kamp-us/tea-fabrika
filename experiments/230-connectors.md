# How should a person plug an outside tool into fabrika, and what may a program read with it?

Read 2026-11-06, and 2026-11-07 for [c36], Cmd-K's Ask row and the `@` line. **This is reading, not a measurement,** with one exception: four designs were
built and shot in today's version (`apps/fabrika`), each on a local branch, never pushed and not
kept on main. They ran on a fake with no network, no login and no token. Everything else is what
public docs, two papers and today's code say. It feeds [connectors](../docs/direction/connectors.md),
a proposed note, and a Design canvas, "Connectors guidelines".

**The answer.** The makers agree on one shape. The person asks for something in the middle of real
work. The app shows a picker of real things (a calendar, some pages, some repositories), and the
pick is the grant: no second yes or no box. The grant is the smallest one that does the job. The
login happens on the provider's own page, which the app cannot draw. Afterward one place lists
everything that is connected, says what each one reaches and who it acts as, and removes any of
them in one step. When access is missing or ends, the app says so where the data would have been,
and keeps working. Today's running example, the tracker's GitHub integration, follows half of
this and breaks the other half:

- **It follows:** a narrow read service of its own (`PullRequests`, one call), a fake for tests,
  no token in the program or its window, no write to GitHub, and outside text marked as anyone's
  words.
- **It breaks:** which repositories it reads is a constant in source, the same for every person;
  the service is handed to the whole host, not to the tracker; nothing lists what is connected or
  undoes it; nothing is recorded about a read; and it reads through `gh`, a Node child process
  that a brain on workerd cannot start.

```text
how each tool read does it, one line each
Sandstorm   the app asks for a type; the person picks the thing; the pick is the grant; audit and revoke later
Linear      an admin installs once per workspace; then each person adds a personal connection under Settings > Connected accounts
Slack       any member installs (unless admins restrict); each member connects their own account; revoke per member
Raycast     each extension runs its own OAuth; Raycast draws the overlay, keeps the token, adds a logout setting
Notion      a page picker inside the OAuth screen; picking a parent page grants its children; change it later
GitHub      install = pick repositories ("Only select repositories"); authorize = act as you; the app does only what both may
Zapier      a connection is a saved account link, private by default, shareable without your login
Claude      the owner adds a connector for the org; each member connects their own account; tool switches in the chat
Google      one "linked apps" page per account: review what each app reaches, remove access
Figma       Settings > Security > Connected apps: a list, and "Revoke access" per app
Android     ask in context, "Only this time", reset when unused, degrade without nagging
```

Which version: the tools are outside the repo. "Today's code" means today's version, read on
main. The four designs are today's version too, on local branches. The sketches are for `next/`,
where nothing about connectors is built.

## What was read

36 public sources, tagged [c1] to [c36], read on 2026-11-06 ([c36] on 2026-11-07), plus three vendor pages re-read the
same day, tagged [v1] to [v3]. Every quote is short and was checked against the page as fetched.
A claim found only on a summary page is marked **secondary**; one found nowhere is marked
**guess**. Today's code was read on main.

## The thinkers

| Tag | Who | What they say |
|---|---|---|
| [c1] | Sandstorm, the powerbox | It does not ask "Is it OK for this app to access your calendar? yes/no". It asks "Which calendar should the app use?", and "there is no need for a separate security question." The app asks for "only a type of resource. The user chooses what resource to use." |
| [c2] | Sandstorm, how it works | A capability names a thing and is the permission to it; "you can inspect who has access, and you can revoke that access." |
| [c3] | Ka-Ping Yee, "User Interaction Design for Secure Systems", 2002 | "the natural way to do any task should also be the secure way." Authority moves only "as a result of an explicit action". Visibility, Revocability, and "Expected Ability. The interface must not generate the impression that it is possible to do something that cannot actually be done." And: "The single act of selecting the file should convey both the identity of the chosen file and the authority to read it". |
| [c4] | Miller, Yee and Shapiro, "Capability Myths Demolished", 2003 | "every capability can serve both to designate which resource to access, and to provide the authority to perform that access." The short form "designation is authorization" is the field's, not the paper's: **secondary**. |
| [c5] | NN/g, permission requests | "initiate a permission request when the user selects a feature that requires that permission." "Avoid asking for all permissions upfront". |
| [c6] | Apple HIG, Privacy | "wait to request permission until people actually use an app feature that requires access." "Request access only to data that you actually need." |
| [c7] | Android, runtime permissions | "Ask for a permission in context". "Don't block the user." "persistent nagging to reconsider is not respectful of their choice." "Only this time", and permissions reset for unused apps. |

## Tools people use daily

| Tag | Tool | What its docs say |
|---|---|---|
| [c8] | Linear, Slack | An admin connects the workspace; for personal notifications, "Authenticate to Slack and then choose which notifications to receive." |
| [c9] | Linear, GitHub | "Select All repositories or Only select repositories". Then "people should add their personal connection" under "Settings > Connected accounts", so activity "will be correctly attributed to you". |
| [c10] | Linear, integration directory | "For most integrations, you'll have to be a workspace admin to install them". |
| [c11] | Slack, apps | "Once an app is installed to a workspace, any member can connect their account to use it." |
| [c12] | Slack, removing apps | "Under Authorisations, find Authorised members then click See all and Revoke". |
| [c13] | Raycast, OAuth API | Raycast "shows the OAuth overlay", the consent page opens "in the web browser", and once the token is stored "Raycast will automatically show a logout preference". "Set revocationEndpoint to request provider revocation when the user logs out". |
| [c14] | Raycast, OAuth utils | The button reads "Connect your {PROVIDER_NAME} account". |
| [c15] | Notion, connections | "select specific pages that you want to give permission to the connection to access", and Disconnect from a page's menu. |
| [c16] | Notion, authorization | "a page picker interface opens"; it "only displays pages or databases to which a user has full access"; "Users can return to this view at a later time to update access settings". |
| [c17] | GitHub, installing an app | "select All repositories or Only select repositories." "When you authorize a GitHub App, you also grant the app permission to act on your behalf." |
| [c18] | GitHub, authorizing apps | "The GitHub App can only do things that both you and the app have permission to do." Activity is attributed "to you in conjunction with the app." |
| [c19] | GitHub, revoking | "The authorization can only be revoked by the person who authorized the GitHub App." |
| [c20] | Zapier, sharing connections | "By default, these connections are private", and sharing lets others use one "without needing your login credentials". |
| [c21] | Claude, custom connectors | "users individually connect to and enable that connector", so Claude reaches only what "the individual user has access to, unless the connector uses a shared credential". For research: "Disable any tools that can take write actions". "Malicious MCP servers may include hidden instructions". |
| [c22] | Google, linked apps | "Review the access that the linked app has", "Remove access", and "This may make some features unavailable." |
| [c23] | Figma, account security | Connected apps, and "click Revoke access for that app." |
| [c35] | Notion, link previews | "The first time that you paste a link from one of these platforms, you'll see a button that asks you to connect to the app." And "You can connect multiple accounts either through `Settings` → `My connections`". Read after the four designs, when the owner asked what twenty tools would look like. |
| [c36] | Hermes Agent, tool search | "A connector call that needs an account you haven't linked returns a `CONNECTION_REQUIRED` error." In its desktop app the call "shows a card, blocks until each app is connected or skipped". So a plain question needs no classifier: the agent picks the tool, and a missing account comes back in words. |

Not read: ChatGPT's connectors page. That it has the same shape as Claude's is a **guess**.

## The vendors' own limits

| Tag | Vendor | What its docs say |
|---|---|---|
| [v1] | Linear, MCP server | "Connect to `https://mcp.linear.app/mcp/readonly`, which only ever exposes read tools." Or request the `read` scope: "the underlying token can't reach write APIs." The setup "uses OAuth 2.1 with dynamic client registration." |
| [v2] | GitHub, user tokens | "The user access token expires after eight hours, and the refresh token expires after six months." |
| [v3] | MCP, security best practices | Token passthrough "is explicitly forbidden": "MCP servers **MUST NOT** accept any tokens that were not explicitly issued for the MCP server." On scopes: start with "Minimal initial scope". |

An earlier pass of this study read that HubSpot's MCP scopes cannot be narrowed. It was not
re-read here: **secondary**.

## Accessibility

- **2.2.1 Timing Adjustable** [c24]. A connect step that waits on the browser must not time out
  quietly. GitHub's eight-hour token [v2] is inside the "20 Hour Exception", so an expiry mid-task
  needs the next answer.
- **2.2.5 Re-authenticating** (AAA) [c25]: "the user can continue the activity without loss of
  data after re-authenticating." A reconnect keeps the tile, the pick and the half-done work.
- **3.3.8 Accessible Authentication (Minimum)** [c26]. The login happens in the person's own
  browser, where their password manager works. Never ask them to copy a code by hand.
- **4.1.3 Status Messages** [c27]. "Connected to Linear", "Waiting for the browser" and "Access
  ended" are status messages, read without moving focus.
- **3.3.1 Error Identification** [c28] and **3.3.2 Labels or Instructions** [c29]. A failed
  connect says which one and why, in words; each row in the picker says what it grants.
- **3.2.5 Change on Request** (AAA) [c30] names "launching new windows" as a change. The browser
  opens only on a press, and the button says it will.
- **ARIA APG, dialog** [c31]: "When a dialog closes, focus returns to the element that invoked the
  dialog". After the browser hands back, focus returns where the connect began.
- **1.4.1 Use of Color.** "Only you see this" is said in words, never only as a tint.
- **What needs a real screen reader run:** whether focus and the status survive the trip out to
  another app (the browser) and back. None was run.

## Outside software

- **A car's valet key** [c32] "starts the ignition and opens the driver's side door, but prevents
  the valet from gaining access to valuables". The limit lives in the key, not in the valet's
  honesty. For us: read-only is a weaker credential (Linear's read endpoint [v1]), not a promise a
  program keeps. *Does not carry:* a valet key never expires, cannot be revoked from afar, and
  leaves no record.
- **A hotel keycard** [c33]: "The key could easily be changed for each new guest", and "Logs are
  often kept of which cards unlocked doors at what times." Grants end by default, one desk changes
  them, and every door opened is logged. *Does not carry:* the hotel owns every lock. Here the
  provider owns the lock, and we can only ask it to revoke.
- **A power of attorney** [c34]: "limited to a specified act", can be "temporary", and if the
  principal "does not inform third parties", they "might still be bound by the acts of the
  agent". The sharpest lesson: a disconnect must revoke at the provider [c13], not only delete our
  copy of the token. *Does not carry:* the ceremony, which a person working fast will not sit
  through.

## The plain way they agree on

Written before any lean of ours. Each says where it clashes with a goal here.

1. **Ask in context,** when the person reaches for the feature [c5][c6][c7], and only for the one
   tool that moment needs; the rest live in one list [c35]. With no link, the agent's own call says
   which account is missing [c36]. No clash.
2. **Pick the thing; the pick is the grant** [c1][c3][c4][c16][c17]. No clash: Sandstorm's app asks
   only for a type [c1], as a program here never names a service.
3. **The least that does the job** [c6][c17][c21][v3]. A clash in our favor: most daily tools
   bundle read and write in one connection [c8][c17]. "Outside text never drives an outside write"
   is stricter than they are.
4. **Install once, then each person connects their own account** [c8][c9][c11][c21], and the app
   "can only do things that both you and the app have permission to do" [c18]. **Clash** with the
   lean "everyone on a ledger sees all of it": what one person's login reads, shown to everyone,
   turns a personal connection into what Claude calls "a shared credential" [c21].
5. **Say who it acts as** [c14][c17][c18]. No clash, and our token stays in the app's own code, as
   Zapier's sharing [c20] and MCP's ban on passthrough [v3] also keep it.
6. **One place shows everything connected** [c9][c12][c22][c23][c1][c3]. No clash, though our
   "which program may read what" is a column the daily tools do not have.
7. **Revoke in one step, and mean it** [c12][c19][c22][c23], at the provider [c13][c34]. No clash.
8. **When access is missing or ends, degrade in place, without nagging** [c7][c22][c25][c27][c3].
   No clash.

## Today's GitHub integration

Read on main, today's version. It is the one place today where a program reads an outside tool
through a typed service. The pipeline's reads of `CLAUDE.md`, `AGENTS.md`, `CODEOWNERS` and
`.fabrika/fabrika.toml` are the only file-content reads from GitHub, and they are fixed files.

| What | Today | Where |
|---|---|---|
| The ask | a Cmd, `pull_requests`: "read the open pull requests of the connected repositories" | `programs/tracker/src/machine.ts:38`, `:119` |
| The service | `PullRequests`, one call, `open`; the tracker sees no `CodeHost` and no write | `programs/tracker/src/pull-requests.ts:32-36` |
| The fake | `pullRequestsOf(list)`: "A fixed list, for a test or a host with no integration." | `programs/tracker/src/pull-requests.ts:38-40` |
| Outside text | "A pull request's title is anyone's words" | `programs/tracker/src/pull-requests.ts:13-14` |
| What it may read | a constant: one repository, three folders, the same for every person | `programs/tracker/src/github.ts:37-41` |
| The login | `gh`'s own; "The tracker holds no token, and nothing about the login reaches its window." | `programs/tracker/src/github.ts:10-14`; `packages/pipeline/src/sh.ts:13-19` |
| Who gets it | the whole host: the Layer is built once and provided to every program there | `apps/fabrika/src/host/main.ts:42-56`, `:80` |
| Read apart from write | `CodeHost` and `CodeTree` read; `CodeHostWrites` is its own service | `packages/pipeline/src/services.ts:20-28`, `:78-133` |
| Where the answer goes | the tracker's own state, never the ledger | `programs/tracker/src/machine.ts:408-409` |
| What is recorded | nothing: no row says who read what, or when | none |
| Linear | no code; Linear appears only as a design reference | none |

Checked against the eight principles of the note:

| Principle | Today's integration | Why |
|---|---|---|
| K1 One narrow read service per job, fake first | passes | `PullRequests` has one call and a fake; writes are another service |
| K2 Picking is granting | **breaks** | no pick: a constant in source (`github.ts:37-41`) |
| K3 The app grants, never the program | **breaks** | handed to the whole host (`main.ts:80`), not named for the tracker |
| K4 A login is a weaker key, in its person's store | half | no token in the program; but `gh` holds a full login of whoever runs the host, and `next/`'s brain cannot run it |
| K5 A read keeps the source's own visibility | untested | the answer stays in one window's state; nothing lands on a shared ledger |
| K6 Outside text never drives an outside write | passes, unrecorded | the tracker has no GitHub write; nothing records that it read outside text |
| K7 One place to see and undo | **breaks** | no list of what is connected, and no undo short of editing source |
| K8 Ask at the moment, list in one place | **breaks** | no offer at all: it reads its constant and never says what is missing |

## The four designs, built and shot

Each design is a different answer to the same job, built for real in today's app with the real
tokens and chassis, on one fake `ConnectionManager` (a `SubscriptionRef`), with no network, no
login and no token. Each wrote its tsh pipe line first. Each was pressed through every key and
click its screens take, with Playwright on Electron in a test home of its own, at five layouts
(one tile, two side by side, two stacked, a 2x2 grid, about 1024x700). Each run left nothing
running. They sat beside the closest Linear screens: three images from Linear's public GitHub docs
page [c9], since no public image shows Settings > Connected accounts.

| Design | Pipe line | Branch, against main | States shot | What it showed |
|---|---|---|---|---|
| d1 | `connections \| pick`, and `ask \| connections \| pick` | 17 files, 1,662 lines | 43 | one list passes K7 well; but the person leaves their work to connect |
| d2 | `ask`, connecting in place in a sheet | 19 files, 2,714 lines | 57 | the most in context; alone it fails K7, since each program keeps its own list |
| d3 | `connect --to linear \| pick`, `grants \| revoke` | 21 files, 2,277 lines | 45 | every press is a line one can type and save; `ask` can only show a line to copy |
| d4 | `installed \| reads`, per program | 17 files, 2,308 lines | 57 | "what may this program read" reads well; K7 needed an "All programs" row |

d2 and d4 were built on d1's fake, kit and `ask`. The branches stay local and are not pushed.

**Since 2026-11-07, `ask` is dropped.** [Pickers](../docs/direction/picker-guidelines.md), decided
that day, made Cmd-K's last row Ask, which asks the person's default agent (Q5), and gave `@` to
people and agents (Q4). So d2's offer moves into the answer under that row. Today's palette has no
Ask row, so no shot of d2 there exists yet.

**Later on 2026-11-07, a connector became a name.** The `@` line in
[summon guidelines](../docs/direction/summon-guidelines.md#a5-every-name-is-a-mailbox-address),
decided that day, registers a connector with `summon linear from linear` and reaches it with
`@linear`, through its mailbox, and leaves "the `from` slot's grammar" unwritten. That is d3's
typed line in canon's words, so d2 and d3 stay one design with two doors. The note now proposes the
`from` slot: the summon is the sign-in and the pick, the grant rides on the connector's name, and
only the connector holds the read, so an agent writes it a letter and never holds a key. The glossary
names the word, "connector", decided the same day.

What held across all four, each read on main:

- **A program in today's app cannot open a tile or move tile focus,** and the palette runs only
  the desk's commands (`apps/fabrika/src/desk/keys.ts`, `CommandPalette` in
  `apps/fabrika/src/window/frame.tsx`). So d1's Connect sends the tool down a pipe, and d4's person
  moves focus with `C-b l`.
- **The page's async clipboard is refused:** the app answers no to every permission check
  (`apps/fabrika/src/main.ts:171`). d3 copied from a hidden text box inside the key press.
- **`programs` is a tsh builtin** (`packages/fabrika/src/shell/grammar.ts:79-86`), and a builtin
  never sits in a pipe, so d4's list is `installed`.
- **tsh takes `--flag value`, never a bare word** after a program's name (`grammar.ts:15`), so d3
  is `connect --to linear`, not `connect linear`.
- **Three programs in one package** strains "one package per program that runs on its own"
  (`README.md:251`). A real build gives each its own.

The owner has not picked a design or said yes to the look yet.

## What this tells us for fabrika

- **The known way is plain, and it fits what is decided.** Typed services, the fake first, no key
  in a box, "may" as a grant on the ledger: each decided note already points at the makers' shape.
  Connectors add a picker and one list, not a new idea.
- **The pick and the wiring table are two different facts.** Which program may ever ask for a
  service is the app's (the wiring table, as chaos's `{chaos: Nemesis}` in Tier 1). Which places a
  person lets it read is a pick, on the ledger. The daily tools have only the second, since each is
  one app.
- **Read-only should live in the key.** Linear sells a read-only endpoint [v1]; asking for it is the
  valet key [c32]. A tool with no narrow scope needs the rule in our code.
- **The source already knows who may see a thing.** Linear's Slack rule is the model: public teams
  unfurl, private never [c8]. Copying the source's visibility onto the grant answers the clash in
  point 4 without a new rule of ours.
- **`gh` does not carry to `next/`.** A brain on workerd makes HTTP calls with a token from the
  person's store; GitHub's user token lasts eight hours [v2], so the store must refresh it.
- **Twenty tools must not mean twenty rows.** Design 2 showed a "Not connected" row for every
  tool ask may read. Notion offers a connect only on the first pasted link from a tool [c35]. That
  is K8, found by the owner's question, not by a check.
- **Two facts exist only at the moment:** what the person saw when they picked, and whether a
  writer had read outside text. Both go on the ledger from the first entry.

## Wrong, kept

- Earlier in this study, Meta's Rule of Two for a step that reads untrusted text
  (`docs/direction/the-ledger-goes-to-cloudflare.md:1116`) and "everyone on a ledger sees all of
  it" (`:513`) were called decided. **Wrong:** both sit under "Everything else below is proposed"
  (`:146`), and the first is a 75% lean.
- K5's first wording was "what my login reads is mine until I share it", at 70%. It was replaced
  the same day by "a read keeps the source's own visibility", Linear's own line [c8].

## What it cannot tell us

- No real tool was connected. No OAuth flow, token refresh or provider revoke ran.
- Every source is a maker describing its own design. None measures how fast a person connects or
  how often they revoke.
- No daily tool grants per program inside one app. Sandstorm [c1] is the only precedent for that
  layer, and Notion's per-page connections [c15][c16] the nearest.
- Whether "the pick is the grant" still means something when the pick is a whole Linear team.
- No screen reader was run, so focus and status across the trip to the browser are open.
- Whether a source's visibility fits two values for every tool. Google Drive shares per file,
  which is richer than public or private.
- The designs are today's version on a fake. Nothing in `next/` was built.
- The cost of the agent session that did this reading was not measured.

**Dollars:** $0. No script called a model or a provider; the designs ran on a fake. This leaves out
the agent session that did the reading and building, which was not metered here.

## Links

- [c1] [Sandstorm, Connecting grains via the powerbox](https://docs.sandstorm.io/en/latest/developing/powerbox/)
- [c2] [Sandstorm, How it works](https://sandstorm.io/how-it-works)
- [c3] [Ka-Ping Yee, User Interaction Design for Secure Systems, 2002](http://zesty.ca/pubs/csd-02-1184.pdf)
- [c4] [Miller, Yee, Shapiro, Capability Myths Demolished, 2003](https://papers.agoric.com/assets/pdf/papers/capability-myths-demolished.pdf)
- [c5] [NN/g, Permission requests](https://www.nngroup.com/articles/permission-requests/)
- [c6] [Apple HIG, Privacy](https://developer.apple.com/design/human-interface-guidelines/privacy)
- [c7] [Android, Request runtime permissions](https://developer.android.com/training/permissions/requesting)
- [c8] [Linear, Slack](https://linear.app/docs/slack)
- [c9] [Linear, GitHub](https://linear.app/docs/github)
- [c10] [Linear, Integration directory](https://linear.app/docs/integration-directory)
- [c11] [Slack, Guide to apps in Slack](https://slack.com/help/articles/360001537467-Guide-to-apps-in-Slack)
- [c12] [Slack, Remove apps and customised integrations](https://slack.com/intl/en-gb/help/articles/360003125231-Remove-apps-and-customised-integrations-from-your-workspace)
- [c13] [Raycast, OAuth API](https://developers.raycast.com/api-reference/oauth)
- [c14] [Raycast, OAuth utils](https://developers.raycast.com/utilities/oauth)
- [c15] [Notion, Add and manage connections](https://www.notion.com/help/add-and-manage-connections-with-the-api)
- [c16] [Notion, Authorization](https://developers.notion.com/docs/authorization)
- [c17] [GitHub, Installing a GitHub App from a third party](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party)
- [c18] [GitHub, Authorizing GitHub Apps](https://docs.github.com/en/apps/using-github-apps/authorizing-github-apps)
- [c19] [GitHub, Reviewing and revoking authorization](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps)
- [c20] [Zapier, Share app connections](https://help.zapier.com/hc/en-us/articles/8496326497037)
- [c21] [Claude, Custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp)
- [c22] [Google, Linked apps](https://support.google.com/accounts/answer/13533235)
- [c23] [Figma, How do I keep my account secure](https://help.figma.com/hc/en-us/articles/15021280611607-How-do-I-keep-my-account-secure)
- [c24] [WCAG 2.2, 2.2.1 Timing Adjustable](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable)
- [c25] [WCAG 2.2, 2.2.5 Re-authenticating](https://www.w3.org/WAI/WCAG22/Understanding/re-authenticating)
- [c26] [WCAG 2.2, 3.3.8 Accessible Authentication (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/accessible-authentication-minimum)
- [c27] [WCAG 2.2, 4.1.3 Status Messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages)
- [c28] [WCAG 2.2, 3.3.1 Error Identification](https://www.w3.org/WAI/WCAG22/Understanding/error-identification)
- [c29] [WCAG 2.2, 3.3.2 Labels or Instructions](https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions)
- [c30] [WCAG 2.2, 3.2.5 Change on Request](https://www.w3.org/WAI/WCAG22/Understanding/change-on-request)
- [c31] [ARIA APG, Dialog (Modal) pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- [c32] [Wikipedia, Car key (valet key)](https://en.wikipedia.org/wiki/Car_key)
- [c33] [Wikipedia, Keycard lock](https://en.wikipedia.org/wiki/Keycard_lock)
- [c34] [Wikipedia, Power of attorney](https://en.wikipedia.org/wiki/Power_of_attorney)
- [c35] [Notion, Link previews](https://www.notion.com/help/link-previews)
- [c36] [Hermes Agent, Tool search](https://hermes-agent.nousresearch.com/docs/user-guide/features/tool-search)
- [v1] [Linear, MCP server](https://linear.app/docs/mcp)
- [v2] [GitHub, Refreshing user access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
- [v3] [MCP, Security best practices](https://modelcontextprotocol.io/specification/2025-06-18/basic/security_best_practices)
