# Window

What a person sees and works in: a window on one project, its workspaces, the panes that each show one process's
view, the window manager that lays them out, and the chassis drawn around them. The design covers Fabrika's window and the ops dashboard. How a key reaches an input is Keys'; what a pane draws is Program's view.

The `_Avoid_` lines include the old names from the [retired window](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/tuval).

## Language

### The window

**Window**:
A client a person sees, showing one project's workspaces: an app window, a browser tab, or a headless window.
_Avoid_: frame, screen, app; `WindowMachine`, window parent (retired names)

**Headless window**:
A window with no screen, which tests and programs drive the way a person drives a window.
_Avoid_: program client, fake window; `Headless` (retired name)

**Chassis**:
Everything a window draws that is not a program's view: the top bar, the status bar, each pane's title bar, the
dividers, folded panes, and what opens over the panes. A refusal is said by a pane or by the chassis.
_Avoid_: frame (Transport's), chrome (the browser), shell (fabsh), workbench; frame (retired name)

**Top bar**:
The bar across the top of the window, part of the chassis.
_Avoid_: title bar (a pane's), header, menu bar

**Status bar**:
The one line under the panes, part of the chassis.
_Avoid_: bottom line, footer, status line (a line that says how one thing is)

**Layer**:
One level of what a window stacks, low to high: workspace, sheet, float, popover, palette, tooltip. A program never
picks its own level. **Designed.**
_Avoid_: z-index, overlay, level; desk (retired name for the lowest layer)

**Reconnect**:
A window opening a new connection after its last one ended. Transport never opens an ended connection again.
_Avoid_: redial, rejoin, retry; dial (retired name)

### Workspaces and panes

**Workspace**:
One layout of panes with one focus, as a tmux window is. A window shows one project's workspaces and one at a time.
_Avoid_: desk, tab, session, project (Identity's); `Workspace` (retired name, same word)

**Pane**:
One rectangle of a workspace, showing one process's view.
_Avoid_: tile, cell, window (i3's), widget; `Tile`, `TileId` (retired names)

**Terminal**:
What stands between a terminal program and the pane that shows it: it takes the bytes the program writes, keeps
their rows and their history, and gives the pane the rows to draw. Ghostty's core library is under it. It moves to
its own glossary when it gets a package. **Designed.**
_Avoid_: emulator, tile, terminal core; Effect's `Terminal`, which is what a program uses to talk to the terminal it runs in; a person's own terminal app, which is "a terminal the person already has"

**Layout**:
A workspace's tree of splits and panes.
_Avoid_: grid, arrangement; `Layout` (retired name, same word)

**Split**:
Dividing a pane in two, and the part of a layout that holds panes side by side, in a row or a column.
_Avoid_: container, part, stack, box; `Container`, `Part`, `Dir` (retired names)

**Focus**:
The pane that keys go to. Each workspace has one.
_Avoid_: active pane, selected pane, current

**Fold**:
To shrink a pane to a thin bar with its name, in its place, when a person asks or the window is too small. A split
whose panes are all folded is a folded split. The last open pane cannot fold. A run of rows in a **Terminal** folds
too, to one row in its place, and nothing in the terminal's history changes; that part is **designed**.
_Avoid_: strip, band, minimize, collapse, tab; strip, band (retired names)

**Remain on exit**:
Whether a pane stays after its process ends: never, when it failed, or always. As tmux's `remain-on-exit`.
_Avoid_: keep, persist, sticky; `Keep` (retired name)

**View state**:
What a pane remembers of its view for one person, where focus was and how far it was scrolled, so a return or a
reload lands there. The window manager keeps it.
_Avoid_: cursor (a text caret), scroll position, page; `cursor`, `CursorKey` (retired names)

### The window manager

**Window manager**:
The program that keeps each workspace's layout, focus and view states for one person. It can start and stop its
own processes and show processes owned by a flow. The retired window manager was named tezgah.
_Avoid_: desk, compositor, desktop, tezgah (a name, not the word)

**Flow projection**:
One person's layout of the panes that show a running flow, including flows inside it. The window manager
keeps the person's arrangements as the work changes, and closing the panes leaves the flow running. **Designed.**
_Avoid_: flow graph, process tree

**Follow**:
Show a running process on one's own screen and track its activity. Following a flow uses its **flow projection**. **Designed.**
_Avoid_: start, attach (a window to a workspace)

**Attach**:
A window starting to show a workspace. **Detach** is the window stopping; the workspace and its processes go on.
_Avoid_: open, join (Rooms' and Identity's), connect (Transport's); `attach` (retired name, same word)
