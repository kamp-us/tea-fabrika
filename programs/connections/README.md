# connections: `@tea-fabrika/connections` (a design study, design 4)

```sh
installed | reads
ask | reads
```

A design branch of the connectors study, never shipped. Today's version. Design 4: per program,
"what may this program read", as Notion's "Add connections" on one page and Android's permissions
on one app. Everything is a fake: no network, no login, no token. Built on design 1's fake, kit
and ask; design 1's `connections` and `pick` are gone from this branch.

The plain name would be `programs | reads`, but `programs` is tsh's own builtin, and a builtin
never sits in a pipe (`packages/fabrika/src/shell/grammar.ts:86`). So the list is `installed`.

- `installed` lists the installed programs: ask, tracker, and two made up that read nothing,
  notes and clock. Each row says what it reads now. Choosing one sends it down the pipe. Its
  first row, All programs, sends every program at once.
- `reads` answers "what can this program see". One row per source the program may read: the
  tool, the team or the repository and folder, and who sees what it reads, in the source's own
  words (K5): "Linear team, open to the company. The project sees what it reads." or "GitHub
  folder, private. Only you see it. Share one item to show the project." The last row is Add a
  source: the tools the program asks for, a stand-in sign-in that says it is one, then the
  places to pick. Picking grants to that program only (K2), and goes back to its list with the
  new row selected. Removing a row ends that grant. A program that asks for nothing says so,
  with no Add row.
- Shown All programs, `reads` lists every program's sources, each with its last read, then each
  sign-in with Sign out, which ends every source made with it, for every program (K7).
- `ask` answers one question from what it may read. A missing source says, in the answer's own
  place, what would be there, and `r` (or the button) opens ask's own reads, adding that tool. A
  line read from a private source says "Only you see this line".

All three read one `ConnectionManager` (`src/manager.ts`), a fake on one `SubscriptionRef`, made
once in the host (`apps/fabrika/src/tsh.ts`), so a grant made in `reads` shows in `installed` and
`ask` at once. Who sees a grant (`sees`) comes from the place picked, never from the person.

| Program | Keys | Mouse |
|---|---|---|
| installed | `j` `k` move, Enter show its reads, `q` quit | a row shows its reads |
| reads, one program | `a` (or Enter on the row) add a source, `d` remove, `j` `k`, Esc back to All programs when opened from it, `q` | Add a source; Remove on the row selected or hovered; the All programs crumb |
| reads, adding | Enter choose, Enter on the sign-in, Space or Enter pick or open a repository, Esc or `h` back | a row picks or opens; the crumb goes back |
| reads, All programs | `j` `k`, Enter open the source's program, `d` remove or sign out, `q` | Remove, Sign out |
| ask | `r` add the missing tool in reads, `q` quit | Add Linear to ask's reads |

Each window's keys and its keys line come from one `commands` table (`src/kit.tsx`), so a key and
its word cannot drift (G7). Today's app has no way for a program to move tile focus or open a
tile, so after choosing in `installed` the person moves focus with `C-b l`.

## Made up

The programs notes and clock and every program's one-line description; which tools each program
asks for (ask: Linear and GitHub; tracker: GitHub); the teams Platform (public) and Support
(private) and their issue counts; the repositories `acme/docs` (everyone in acme reads it) and
`acme/web` (private), their folders and file counts; the login name `owner`; the question, the
answer's sentences and its cites (SUP-41, SUP-44, SUP-47, PLA-208, `docs/sign-in.md`); the last
read date, Nov 6; and the seed: GitHub signed in, ask reads `acme/docs/docs/`, tracker reads
`acme/web/src/`.
