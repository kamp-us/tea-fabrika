# connections: `@tea-fabrika/connections` (a design study, design 1)

```sh
connections | pick
ask | connections | pick
```

A design branch of the connectors guidelines study, never shipped. Today's version. Design 1:
"Connections" is its own program, beside the program that reads. Everything is a fake: no
network, no login, no token.

- `connections` lists every tool (Linear, GitHub; Slack, Google Drive and HubSpot under "More
  tools", not connected), each with its state, and each grant under its tool: what it reaches,
  which program reads it, and who sees it. Choosing a row sends its tool down the pipe.
- `pick` follows that tool. Not signed in: a stand-in sign-in that says it is one. Signed in: the
  places to pick, a Linear team or a GitHub repository's folder. Picking is granting; picking
  again ends it.
- `ask` answers one question from what it was granted. A missing source says, in the answer's own
  place, what would be there, with one Connect: sent on as the tool wanted, so `connections`
  selects it and `pick` opens it.

All three read one `ConnectionManager` (`src/manager.ts`), a fake on one `SubscriptionRef`, made
once in the host (`apps/fabrika/src/tsh.ts`), so a grant made in `pick` shows in `connections` and
`ask` at once.

| Program | Keys | Mouse |
|---|---|---|
| connections | `j` `k` move, Enter open, `d` disconnect or remove, `q` quit | a row opens it; Disconnect or Remove on the row selected or hovered |
| pick | Enter on the sign-in; Space or Enter pick or unpick, open a repository; `j` `k`; Esc or `h` back; `q` | Continue as owner; a row picks or opens; the tool's name goes back |
| ask | `c` connect the first missing source, `q` quit | Connect |

Each window's keys and its keys line come from one `commands` table (`src/kit.tsx`), so a key and
its word cannot drift (G7).

## Made up

The teams Platform and Support and their issue counts, the repositories `acme/docs` and
`acme/web` and their folders and file counts, the login name `owner`, the question, the answer's
sentences and its cites (SUP-41, SUP-44, SUP-47, PLA-208, `docs/sign-in.md`), and the seed: GitHub
signed in with `acme/docs/docs/` granted to `ask`.

## Design 2: connect in context, inside the program that reads

```sh
ask
```

One program. No connections program in the main flow. On this branch the app runs design 2's
`ask` (`src/ask-in-place.ts`, `src/ask-in-place-window.tsx`); design 1's `ask` stays in the
package, unregistered.

Round 2 wires three tools (Linear, GitHub, HubSpot) and follows K8, ask at the moment, list in one
place. It is the known way, Notion's link previews
(https://www.notion.com/help/link-previews): "The first time that you paste a link from one of these
platforms, you'll see a button that asks you to connect to the app." and "You can connect multiple
accounts either through `Settings` → `My connections`". Round 1 showed a Connect row for every tool
not connected, every time ask opened; with 20 tools wired that is a wall of rows.

```ts
linksIn("What does https://linear.app/acme/issue/SUP-12 say?")   // ["linear"]
// three tools wired, none connected:
//   asked "Why did sign-in tickets grow last week?"   no offer
//   asked the Linear link above                      one offer: "Your question links a Linear
//                                                    issue. Connect Linear to let ask read the
//                                                    issues you pick."  [Connect Linear] [Not for me]
//   Not for me, then another Linear link              no offer
//   a GitHub link                                     one offer: GitHub's
```

- Ask offers to connect only the tool the moment needs, and nothing for the rest. In this round the
  moment is plain to see: the question holds a link from a wired tool this person cannot read yet
  (`linear.app`, `github.com`, `app.hubspot.com`, or a subdomain of one). Not signed in, the offer
  says "Connect Linear"; signed in with nothing picked, it says "Pick a team". Each tool's host and
  words are one row of one table in `src/ask-in-place.ts` (`satisfies Record<ReadTool, …>`).
- Out of scope: a plain question that needs a tool but links none ("what did support say this
  week?"). Telling which tool it needs takes a classifier, so this round offers nothing for it.
- The offer names the tool and says what connecting gives, in words (WCAG 1.4.1: never color
  alone), as a group labelled by that line. Beside Connect is "Not for me". It records the no in the
  manager (`decline`: who, when on the referee's clock, by key or click), and ask offers that tool no
  more, for this person. The fake has one person. By key (`n`) focus stays where it was; by click the
  button goes with its offer, so focus goes back to the question field.
- Design 2 leans on design 1 for the one place to browse every tool: `connections` lists them all,
  and after "Not for me" the status line says so ("Connections lists every tool"). This branch does
  not register both side by side in one flow, and "Not for me" has no undo here: connecting the tool
  from `connections` is the way back. A real build needs that list.
- The question field sits under the question asked. Its draft stays in the field until ↵ or Ask sends
  it, so no key typed is a round trip to the host. The fake's answer does not read the question's
  words: it is the same made-up reads, whatever is asked.
- Connect opens a sheet in ask's own tile (layers L4: a sheet belongs to one tile). It replaces
  the answer and "Reads from"; the question stays above it, inert. Not signed in: the stand-in
  sign-in, which says it is one. Then the places, each with who will see what is read.
- Picking is granting (K2). The sheet closes, focus goes back to where Connect was pressed (the
  answer's new text when Connect is gone, the list when it was a key), and the answer fills in.
- A read keeps the source's own visibility (K5). Platform (a public team) and `acme/docs` (open to
  the company) say "The project sees what ask reads." Support (private) and `acme/web` (private)
  say "Only you see it. Share one issue to show the project.", and their cites end with "Only you
  see this". The manager copies `sees` from the place (`seesOf`); the program never says it.
- "Reads from", under the answer, is the see and undo place (K7) for this one program: each source,
  what it reaches, who sees it, and Disconnect. "Add source" opens the same sheet, asking which tool
  first.

| State | Keys | Mouse |
|---|---|---|
| answer | `/` the question field (↵ asks, Esc back to the list), `c` connect the offer shown, `n` not for me, `a` add source, `j` `k` move under Reads from, `d` disconnect, `q` quit | the field and Ask, Connect, Not for me, Add source, a source row selects, Disconnect on the row selected or hovered |
| sheet | ↵ or Space pick or open, `j` `k` move, Esc back a step or cancel; ↵ on the sign-in | a row picks or opens, Cancel or Back, the tool's name goes back |

Made up for design 2, beyond the list above: which places are public and which private, the read
from `acme/web/docs/` (`docs/login.md` and its sentence), and every line on the sheet. Made up for
round 2: all of HubSpot's data: the objects Tickets (86, shared with every user) and Contacts (1,204,
owned by the person), the read from Tickets (#4410, #4415 and its sentence), and the links in the
questions (`linear.app/acme/issue/SUP-12`, `github.com/acme/web/blob/main/README.md`,
`app.hubspot.com/contacts/…`).
