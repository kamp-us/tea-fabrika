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

- Where ask lacks access, the place the data would be says so, with one Connect: "Linear issues
  would show here. Linear is not connected." Signed in with nothing picked, it says "Pick a team".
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
| answer | `c` connect the first missing source, `a` add source, `j` `k` move under Reads from, `d` disconnect, `q` quit | Connect, Add source, a source row selects, Disconnect on the row selected or hovered |
| sheet | ↵ or Space pick or open, `j` `k` move, Esc back a step or cancel; ↵ on the sign-in | a row picks or opens, Cancel or Back, the tool's name goes back |

Made up for design 2, beyond the list above: which places are public and which private, the read
from `acme/web/docs/` (`docs/login.md` and its sentence), and every line on the sheet.
