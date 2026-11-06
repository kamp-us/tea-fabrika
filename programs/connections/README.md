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
