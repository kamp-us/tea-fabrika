# Keys

How a key a person presses becomes one input sent to one process. Any place that reads keys uses it: a window, and a
pane's own program, such as fabsh's line editor. It names no input of its own: a key only ever sends a program's
input, as a palette pick, a typed word or an agent's tool call can.

The `_Avoid_` lines include the old names from the [retired window](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/tuval).

## Language

**Key**:
One press of a key with its modifiers, written modifiers first, as `ctrl+b`.
_Avoid_: keystroke, chord, shortcut, hotkey

**Binding**:
Keys that send one input to one program, written `<program>.<input>` with its keys. A program's key rows are the
first bindings; a person's own bindings lay over them, and a binding with no keys unbinds.
_Avoid_: shortcut, hotkey, keymap entry, command (CLI's); `Binding`, `does` (retired names)

**Key table**:
One program's bindings, as a window has loaded them.
_Avoid_: keymap, layer (Window's), key layer; `Table` (retired name)

**Prefix key**:
The key that sends the next key to the window manager's key table, as tmux's `ctrl+b`. It is a setting, not a
binding, and a binding writes it as `<prefix>`.
_Avoid_: leader, escape key, meta key; `Prefix` (retired name)

**Global binding**:
A binding that works whatever pane has focus, such as the one that opens the palette. **Designed.**
_Avoid_: app key, system key

**Mode**:
A state of a pane's own machine, named in words, that turns some of its program's bindings on. It is per window and
per person, never the shared program's. No mode is the default. **Designed.**
_Avoid_: submode, layer, input mode

**Platform key**:
A key the platform keeps, such as `cmd+q`, or F6 in a browser. No binding can take it.
_Avoid_: reserved key, system shortcut; `Backend` keys (retired name)

**Key order**:
The order a key is checked in, first match wins: platform keys, then the prefix key and F6, then bindings of a mode
that is on, then the focused pane's bindings, then global bindings, then the pane's own content. A pane's binding beats
a global one while it has focus; the prefix key and F6 always reach the window manager. The mode and global steps are
designed.
_Avoid_: key stack, key layers, routing table
