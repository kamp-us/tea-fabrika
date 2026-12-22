---
summary: How a key a person presses becomes one input sent to one process, with bindings, the prefix key, modes, the keys no binding can take and the keys file.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-01, 2026-11-03 and 2026-11-08, in today's words.

How a key a person presses becomes one input sent to one process: bindings, the prefix key, global bindings, modes,
the key order, the keys no binding can take, the keys file and the keys editor. The words are the
[Keys glossary](../../../kalfa/keys/GLOSSARY.md)'s. A key never names an input of its own: a binding sends one input of
one program, written `<program>.<input>`, the same input a palette pick, a fabsh word or an agent's tool call sends
([3427](../../decisions/3427-people-and-agents-are-equal-callers.md)). The rules are designed. [The retired implementation](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/tuval) records the earlier behavior.

```text
one press traced (retired app)
ctrl+b       the window's own prefix key arms this window only; the status bar lists what the next key takes
%            the key table: tezgah.split_right       the window sends one finished input, with how it was given
             tezgah splits; the press never crossed the wire as a key

a rebind traced (designed)
ctrl+b ?     the keys program opens in a pane; focus is in its search
zoom, Down   one row: Zoom · ⌃B Z
Enter, ⌃B |  the row says "Takes it from Split"; Enter saves
             under the list: "Saved to keybindings.toml · Split lost ⌃B |  Undo"
```

## Principles

- **Every binding is data.** The defaults are only the first rows; a person's rows lay over them.
- **A key only sends an input.** Losing a key never loses the input: it stays in the palette and in fabsh.
- **You always get out.** The prefix key and F6 reach the window manager in every mode and under every layer.
- **A mode is the last tool, not the first.**
- **The person's file says where a key works,** so nobody guesses.

## Rules

### Bindings

- **Designed.** A binding is a row: `<program>.<input>` and its keys. A program's key rows are the first bindings; the
  window is handed them as a value and loads one key table. No key is wired into a handler.
- **Designed.** Each of the window manager's rows also carries its fabsh word and its palette label.
- **Designed.** A key is written modifiers first, `ctrl+b`; `mod` means the platform's main modifier (Cmd on a Mac, Ctrl
  elsewhere); a printable key is its own character; a named key is lower case, as `escape` or `f6`. `<prefix>` stands
  for the prefix key.
- **Designed.** Each input the window manager takes records how it was given: a key (with the keys), a click, a word or
  the palette.
- **Designed.** A person's rows lay over the defaults. An empty list unbinds the key, which then reaches the program.
  `ignore` eats a key.
- **Designed.** Pane bindings work only while that program's pane has focus, so two programs cannot clash on one key.
  Global bindings are rare: the window manager's prefix bindings, the palette and the keys program. They load in
  order: the app's, then each pack's, then the person's.
- **Designed.** A pack never takes an app's key, the prefix key or F6. Two packs on one global key both lose it, and
  the keys program names both until the person picks.

### The prefix key

- **Designed.** One prefix key, `ctrl+b`. The window runs it itself, so it arms only the window it was pressed in and
  needs no round trip. It waits with no timer. The prefix key twice sends it on to the pane.
- **Designed.** The prefix key is a setting, not a binding: `prefix = "ctrl+a"` at the top of the keys file. Moving
  it moves every `<prefix>` binding at once.

### Modes

- **Designed.** A mode is for several inputs in a row on one thing, where the same keys would otherwise mean
  something else: copy, select, resize, editing. One input is a binding; one choice is the prefix key or a popover. No
  held letter is a mode.
- **Designed.** A mode is state in the pane's own machine, on the window side, so it is per window and per person: one
  person's copy mode never moves another's view (decided 2026-11-01). It is named in words; no mode is the default and
  is written as none. Nothing outside sets it.
- **Designed.** You always see it in words: the status bar leads with its name, its keys, then the way out; the pane's
  title bar and accessible name say it; a polite status says "Copy mode on. Escape leaves." on entering and once on
  leaving. It shows with the bars hidden. Never color alone.
- **Designed.** Escape leaves every mode, beside any other key the mode picks. The load refuses a mode with no way
  out. Leaving keeps the person's work. A mode has no timer.
- **Designed.** One mode per program, never a stack. Two programs may each be in one; one Escape leaves the window's
  mode first, then the pane's.
- **Designed.** A pane's mode stays when focus moves away, is not in another window, and is gone after a restart. A
  mode no pane owns, such as resize, is the window manager's.
- **Designed.** A popover is not a mode.

### The key order

- **Designed.** The order a press is checked in, first match wins: the platform's keys, then the prefix key and F6, then
  the window's bindings, then the focused pane's own content.
- **Designed.** With modes and global bindings, the full order is: platform keys; the prefix key and F6; bindings of a
  mode that is on; the focused pane's bindings; global bindings; the pane's content. A pane's binding beats a global
  one while it has focus.

### Keys no binding can take

- **Designed.** Each platform says which keys it keeps. A browser tab keeps `mod+w`, `mod+t`, `mod+n` and `mod+q`, and
  on Windows and Linux Chrome keeps F6. The Mac app keeps `cmd+q` and `cmd+h`.
- **Designed.** A row on a kept key fails the whole table's load.
- **Designed.** That binding is off in that window only, and the keys program says so (decided 2026-11-01, replacing the earlier rule that the whole key table fails to load).
- **Designed.** `cmd+q` always quits, whatever has focus. `ctrl+c` in a pane goes to the pane's program. A file that
  leaves neither `<prefix>` nor F6 is refused, since a pane would keep the keys. Screen reader keys get a warning, not
  a refusal. The keys program lists all of these in a group of their own.

### The keys file

- **Designed.** Bindings live in the person's own `~/.fabrika/keybindings.toml`, apart from any repo's settings. It
  holds only what the person changed, as one flat list, binding to keys: `tezgah.split_right = "<prefix>|"`. A mode's
  keys sit in their own section, `[mode.<program>.<mode>.keys]`. `prefix`, `mode` and `ignore` are words the file keeps,
  so no program may take those names.
- **Designed.** The load refuses with a plain reason that names the line: an unknown `<...>` word, one key on two
  bindings in one place, the prefix key also bound alone, a reserved program name, no way out, a bare printable key
  pressed alone, or a bare letter as the prefix key. A bad file keeps the last good table.
- **Designed.** A save reloads at the next key, with no restart; an armed prefix is disarmed by the swap.
- **Designed.** A key matches by the character it types first; Ctrl and Cmd on a non-Latin layout match by the key's
  place.

### The keys editor

- **Designed.** `keys` is a program, opened by `<prefix> ?` or by typing `keys`, in a pane, never over the panes.
- **Designed.** One searchable list of every input, with or without a key, grouped by program and then mode. Each row
  is the input's name in sans, "Changed" when it is the person's, and its keys as keycaps.
- **Designed.** From the search, Down moves into the list. Enter or a double-click makes a row listen; the new key, its
  clash, Save and Cancel all show in the row. Enter saves; Escape cancels.
- **Designed.** Every change says what it took, in words, with Undo: "Takes it from Split" before Save, "Split lost
  ⌃B |" after, and one live region says it in words.
- **Designed.** `keys --map` is the same program drawn as a keyboard map, on the person's own keyboard layout and
  physical layout; the system's layout is only a first guess. A binding with no key on that map is listed under it, in
  words. The same model draws in a full window and a quarter pane.
- **Designed.** The editor paints nothing over its pane's edge, so the focus edge shows all the way round.

## What this page cannot tell us

- No keyboard layout was switched and no screen reader was run. Matching on a non-Latin layout is the least sure rule.
- Whether people rebind at all, and whether "both lose it" annoys more than a silent win, is unknown.
- Whether the file and the keys program race when both write is untested.
- No program in the retired desktop app had a mode, so the mode rules went untried there.
