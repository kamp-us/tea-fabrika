# connections: `@tea-fabrika/connections` (a design study, design 3)

```sh
connect --to linear | pick
connect --to github | pick
connect --to github | pick --folder acme/web/docs/    # the same pick, typed and saved
grants                                                # every grant; d removes one
grants | revoke                                       # ↵ in grants ends the grant
revoke --grant g2
disconnect --from linear
ask
```

A design branch of the connectors guidelines study, never shipped. Today's version. Design 3:
connect from the line, typed like a command. Everything a person can click is also a line they
could type and save; each window shows the line for what it just did, and `y` copies it. Everything
is a fake: no network, no login, no token.

tsh has no bare word after a program's name (`packages/fabrika/src/shell/grammar.ts`: "part
--flag value | --flag=value | input=value"), so the tool is a flag: `connect --to linear`, not
`connect linear`.

- `connect --to linear` signs in (a stand-in sign-in that says it is one), sends the account down
  the pipe and ends, so its tile shows the typed line again. Signed in already, it sends at once.
  Alone, it prints `Signed in to Linear as owner.`
- `pick` takes the account and shows the teams, or the repositories and their folders. Picking is
  granting (K2). `--team` or `--folder` picks one as the line runs. Each row says the source's own
  visibility, and under the list, for the row under the cursor: "The project sees what it reads
  from Platform" or "Only you see it from Support. Share one item to show the project" (K5).
- `grants` lists every grant by tool: what it reaches, which program reads it, who sees it. `d` or
  Remove ends one at once; ↵ sends it down the pipe, so `grants | revoke` ends it.
- `revoke` and `disconnect` have no window: each prints what it ended, or why it could not.
- `ask` answers one question from what it was granted. A missing source says, in the answer's own
  place, "Linear issues would show here. Not connected. Run:" and the line, with Copy line and `y`.
  A paragraph read from a private place says "Only you see this".

Why ask copies the line and does not run it: today's app gives a program no way to type into
another tile's prompt or to open a tile, and the palette runs only the desk's commands (`Does` in
`apps/fabrika/src/desk/keys.ts`; `CommandPalette` in `apps/fabrika/src/window/frame.tsx`). A
copied line pasted at a prompt is the one path that works today, and it is the design's point: the
person sees and keeps the line.

All of them read one `ConnectionManager` (`src/manager.ts`), a fake on one `SubscriptionRef`, made
once in the host (`apps/fabrika/src/tsh.ts`). The lines live once, in `src/lines.ts`.

| Program | Keys | Mouse |
|---|---|---|
| connect | Enter continue, `q` or Esc cancel | Continue as owner |
| pick | Space or Enter pick, unpick, open a repository; `j` `k`; Esc or `h` back; `y` copy line; `q` | a row picks or opens; the tool's name goes back |
| grants | `j` `k`; `d` remove; Enter send on; `y` copy line; `q` | a row selects; Remove on the row selected or hovered |
| ask | `y` copy the first missing line, `q` | Copy line |

Each window's keys and its keys line come from one `commands` table (`src/kit.tsx`), so a key and
its word cannot drift (G7).

## Made up

The teams Platform (public) and Support (private) and their issue counts, the repositories
`acme/docs` (everyone at acme reads it) and `acme/web` (private) and their folders and file counts,
the login name `owner`, the question, the answer's sentences and its cites (SUP-41, SUP-44, SUP-47,
PLA-208, `docs/sign-in.md`), the grant ids `g1`... and the seed: GitHub signed in with
`acme/docs/docs/` granted to `ask`.
