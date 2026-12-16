# The screen study's drawn pages, throwaway prototypes

Not product code. These are the pages drawn for the screen study
([How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570)) so the owner could compare
looks. Nothing imports them, and this branch is never merged.

Open `gallery/index.html` in a browser. It has five tabs, newest first:

| Page | What it is |
|---|---|
| `gallery/grid-r2/v5.html` | Round 5, the cleanup round of the terminal look. The newest page. |
| `gallery/ears-grid/v4.html` | Round 4, the terminal look on a strict character grid, with a font switch. |
| `gallery/ears-chat/v4.html` | Round 4, the same room drawn as a chat. |
| `gallery/combo-ears/v3.html` | Round 3, the base the owner picked: the room with ears. |
| `gallery/shots/` | Screenshots of each page in a quiet morning and a busy afternoon. |

`principles-draft.md` is the study's running example and its draft principles. Every lean in it is the designer's.
What the owner has ruled is on the ticket, in its progress notes.

The pages name fonts that are already on a machine (`local(...)`) and ship no font file. A page falls back to the
system's monospace font when a named font is missing. The earlier, dropped rounds are not here.

## The theme lab

`theme-lab/index.html` is one page, with no dependencies. It draws one room on the fabsh screen from design tokens
alone, and a hover on any word names the token it reads. It answers two questions: how is the fabsh screen cut into
tokens, and how does a person write or bring a theme?

- **Three layers.** A raw step, a semantic token that a theme sets, and fabsh's own tokens that each point at a
  semantic one. The page lists 26 semantic tokens (the sixteen the themes have, six flow colors and four name colors)
  and a draft of fourteen tokens of fabsh's own.
- **A theme file.** An editor holds a theme as TOML, shaped like the `Theme` type in `fabrika-design`, and the
  screen repaints on each edit. A file with a missing or unknown color is not applied.
- **A brought theme.** A Ghostty theme can be pasted and imported. The page maps its 16 colors onto the tokens,
  moves the lightness of a text color that reads under 4.5:1, and writes a `[repaired]` table. Gruvbox dark is the
  example: five colors move.
- **Drafts, not decisions.** The theme file's keys, the import mapping, the repair's limit and fabsh's own tokens
  are the designer's drafts. The page says so in its last section.

Its contrast numbers match the real token build where both were run: teal 11 reads 4.45 on the light ground in both.

**One list or two.** A switch on the page gives the ten new colors as two lists (four for names, six for flows) or
as one list for every actor, `actor-1` to `actor-10` or `actor-1` to `actor-6`. A second switch adds a busy day: six
people and agents and five flows. A line under the screen names who holds which color and flags two actors that
share one or look alike.

`theme-lab/dist.mjs` measures how far apart the ten colors are, in OKLab times 100 (`node dist.mjs`). In the dark
look, mint and teal are 2.9 apart, cyan and sky 3.8, purple and plum 3.9, purple and violet 4.0, and violet is 4.3
from the color that says "your turn". So about six of the ten stand apart. What the page counts:

| Room | Two lists | One list of ten | One list of six |
| --- | --- | --- | --- |
| land-7: 7 actors | 2 pairs look alike | 1 pair looks alike | 1 pair shares a color |
| a busy day: 11 actors | 8 to fix | 7 to fix | 5 pairs share a color |

No option keeps seven actors apart. The limit of 5 for "looks alike" is a guess that nobody tested with eyes.

**A family per person.** A fourth pick on the same switch colors an actor by who started it: a person holds a hue, and
everything they started wears a shade of it. This is the owner's idea of 2026-12-16, shown as a tryout and not ruled.
It rests on a fact the records already hold: every process has a starter (Program's glossary), and a thing nobody
started stays plain. A third room has one person alone.

Each family has four shades: the person's own, a deeper one, a paler one and a neighbor. Three scripts beside the page
picked and measured them from the Radix scales (`node pick-families.mjs <path to @radix-ui/colors>`, then
`check-families.mjs`; `families.mjs` lists every scale's hue, contrast and nearest state color).

| Look | Family 1 | Family 2 | Family 3 | Family 4 |
| --- | --- | --- | --- | --- |
| dark | pink 11, pink 10, pink 12, purple 11 | sky 11, blue 9, sky 12, teal 9 | orange 11, orange 9, orange 12, brown 9 | lime 11, yellow 9, lime 12, lime 10 |
| light | pink 11, pink 12, purple 9, violet 12 | sky 11, sky 12, mint 11, blue 11 | brown 11, bronze 11, gold 11 | lime 11 |

In the dark look all sixteen pass 4.5:1 (the worst reads 4.90). Inside a family the closest two are 7.6 apart, two
families are never closer than 7.2, and none is closer than 5.3 to a state color, to "your turn" or to plain text.
The paler shades are the weak ones: they are the closest pairs between families and the closest to plain text.

The light look has room for two families. A dark orange or a dark lime turns brown or olive, close to plain text and
to the state words, so no four shades of them pass. A third person gets three earth shades about 2 apart, and a fourth
gets one shade.

| Room | A family per person, dark look |
| --- | --- |
| land-7: 2 people, 7 actors | Every name has a color of its own, and no two look alike. |
| a busy day: 3 people, 11 actors | The same. |
| one person alone: 6 actors | Every name is a pink. Five things share three shades, so two pairs share one. |

Two limits. A row does not say who started a flow, so this color has no second cue on the row. And a person with more
than three things of their own runs out of shades.

The terminal program that followed these pages is in [`../fabsh-try`](../fabsh-try).
