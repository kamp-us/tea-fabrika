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

The terminal program that followed these pages is in [`../fabsh-try`](../fabsh-try).
