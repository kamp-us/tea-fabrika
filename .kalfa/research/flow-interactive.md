---
summary: How fabsh's line editor, completion after an arrow, live checking while you type and the node graph should work together, and whether text is the source of truth, from line editors, completion systems, the Language Server Protocol, projectional editors, typed holes, live programming and tools that keep text and graph views in sync.
---

# The interactive shell and two views of one flow

Question ([3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)): fabsh is typed by people
and used by agents, and a flow can also be drawn as a node graph. What do line editors, language servers, structure
editors, typed-hole research and text-plus-graph tools say about how the editor, completion, live checking and the graph
should fit together? Is the text the source of truth? **Every spelling below is a placeholder.** The shapes are the
proposal.

**Method.** I read most pages as raw text (fetched with `curl`, tags stripped) and the papers as PDF text. Pages I only
saw through a search summary or a summarizing fetch are named at the end. I ran one small experiment on graph layout
(section "A small test I ran"). Read on 2026-12-08. No model ran. Cost in dollars: $0.00.

## Answer first

Make the text the source of truth. Make the graph a read-only view first. Let a graph edit exist only as a named
operation that becomes a text edit and passes the checker. Feed the line editor, the checker, completion, ghost text and
the graph from one result, stamped with the text version it was computed from. Cheap checks run on every keystroke.
The costly search runs on a pause, and a late result for old text is dropped.

What the field tells us, in six lines:

1. **Text is the truth, the graph is a view.** The tools that keep both views in sync (Enso, Kestra) keep text at rest
   and send graph edits back as text edits. The tools that treat the graph as truth (structure editors, Stately's
   import) pay in diff, merge and paste ([lessons 1 and 9](#1-steal-text-is-the-truth-and-a-graph-edit-is-a-text-edit)).
2. **One stamped result feeds every surface.** Reedline (Nushell's line editor) already splits a line editor into
   validator, highlighter, hinter and completer, and stamps a completion with the buffer it was computed for
   ([lesson 2](#2-steal-one-result-stamped-with-the-text-version-feeds-every-surface)).
3. **An unfinished line is a legal state, with a name.** Typed holes (Hazel, GHC) and `match`-arm fill-in (rust-analyzer)
   turn "not done" into something the tool can list and fill ([lesson 3](#3-steal-an-unfinished-line-is-a-legal-state-with-a-name)).
4. **Completion after `->` should rank by fit and say why not.** Our route rule (S5 in the compose test) already
   decides what fits; completion only has to ask it ([lesson 5](#5-steal-completion-is-named-typed-and-honest-about-nothing)).
5. **Layout is the hard part of the graph, and it is not free.** My test: after one inserted step, a layered layout
   changed the relative position of 22 of 28 node pairs; keeping the top-to-bottom orientation cut that to 4
   ([lesson 7](#7-open-layout-is-derived-and-the-picture-must-not-flip)).
6. **Do not run a draft.** Hazel runs programs around holes because its programs are pure. Ours push, merge and ask
   people. Live means live checking and a live view of a pinned run, never re-running a draft.

**Cost** (my estimates, not measured). About 12 files, 2,250 lines with tests, 42 agent hours (2,000 lines and 37 hours
without the language-server adapter), on top of what [flow-parsing.md](flow-parsing.md) and
[flow-shells.md](flow-shells.md) already cost. The terminal line editor is the
biggest piece (about 14 hours) and the one I know least. A table is in "Proposals". The graph's drawing code in the
Fabrika window is not costed (I read no graph-drawing library).

**How sure.** 85% on "text is the truth, graph edits are text edits". 80% on "one stamped result". 70% on spelled holes.
60% on derived layout with orientation kept (one small test). 50% on building the terminal editor in house (I read no
editor library). Under 50% on model-written ghost text.

## Lessons, ranked

Ranked by how many systems reach the point on their own, then by how much it changes the design.

### 1. Steal: text is the truth, and a graph edit is a text edit

- **Source:** [Enso's metadata writer](https://github.com/enso-org/enso/blob/develop/lib/rust/parser/src/metadata.rs),
  [Enso's ydoc server notes](https://github.com/enso-org/enso/blob/develop/app/ydoc-server/CLAUDE.md),
  [Kestra's editor page](https://kestra.io/docs/ui/flows),
  [Droplet](https://github.com/droplet-editor/droplet),
  [Adding Interactive Visual Syntax to Textual Code](https://arxiv.org/abs/2010.12695),
  [A Language for Bi-Directional Tree Transformations](https://www.cs.tufts.edu/~nr/cs257/archive/benjamin-pierce/lenses-full.pdf).
- Enso has a text language and a node graph. Its file is text with the graph's extra data after a marker line
  (`#### METADATA ####`). Its server diffs graph edits against the file and "emits `text/applyEdit`" to the language
  server, and its notes say "The LS is authoritative for file contents at rest". (Those are contributor notes in the
  repo, not a design paper.)
- Kestra says "Flow Code, No Code, and AI Copilot all stay in sync" and the YAML is what you export.
- Droplet says it "seeks to re-envision 'block programming' as 'text editing'". The visual-syntax paper stores each
  graphical editor as text in the file so "a plain text editor ... simply displays this text".
- The lens paper gives the two laws a view and its edits must obey. **GetPut:** reading a view and writing it back
  unchanged leaves the source unchanged. **PutGet:** after writing a changed view, reading it gives that view. These
  are the properties [flow-parsing.md](flow-parsing.md) P10 already lists for `edit(tree, op)`.
- **Use:** text (or, when an agent hands it over, flow data) is the truth. The graph is `get`. A graph edit is a named
  operation (`put`) that becomes text edits on spans, and is refused if the checker rejects the result.

### 2. Steal: one result, stamped with the text version, feeds every surface

- **Source:** [reedline README](https://github.com/nushell/reedline), its
  [validator](https://github.com/nushell/reedline/blob/main/src/validator/mod.rs),
  [hinter](https://github.com/nushell/reedline/blob/main/src/hinter/mod.rs) and
  [completer](https://github.com/nushell/reedline/blob/main/src/completion/base.rs) source,
  [LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/).
- Reedline lists its parts: `Validator`, `Highlighter`, `Completer` and `Menu`, `Hinter`, `Prompt`. Its completer
  returns `Fresh`, `Stale` or `Pending`, and a stale result carries the buffer and cursor it was computed for. The
  source says anything else "means the line moved on and results computed against this origin no longer describe it".
  Corrected in review: reedline does not drop a stale result. It calls `Stale` "best-effort results while computation
  is in flight", and its menu code keeps stale values on screen ("stale values beat blanking it on every keystroke")
  but marks them "shown, never decided on"
  ([menu_functions.rs](https://github.com/nushell/reedline/blob/main/src/menu/menu_functions.rs)). So "dropped" below is
  our rule for verdicts and diagnostics, not reedline's; for a menu, reedline's "show, never act on" is the tested shape.
- LSP says the same about time. A server may answer `ContentModified` when a document changed under a request, and a
  client "should cancel the request" if the result is no use any more.
- **Use:** an `Analysis` value with the text version and the declaration digests it was computed from. Highlight,
  validator, hint, menu, diagnostics and graph all read it. A result whose version is not the buffer's is dropped. This
  is the same rule the flow runner uses for late answers (every answer names its subject, index lesson 7).

### 3. Steal: an unfinished line is a legal state, with a name

- **Source:** [Hazel](https://hazel.org/), [Live Functional Programming with Typed Holes](https://arxiv.org/abs/1805.00155),
  [GHC typed holes](https://downloads.haskell.org/ghc/latest/docs/users_guide/exts/typed_holes.html),
  [rust-analyzer assists](https://rust-analyzer.github.io/book/assists.html),
  [MPS editor](https://www.jetbrains.com/help/mps/editor.html).
- Hazel: "There are no meaningless editor states." Its editor inserts holes so "every editor state has some (possibly
  incomplete) type".
- GHC: a hole `_` makes an error that "describes which type is expected at the hole's location" and lists "valid hole
  fits", at most 6 by default.
- rust-analyzer's `add_missing_match_arms` "adds missing clauses to a match expression". That is our closed answer set
  as an editor action: a block for `review.check` can list every declared case with a hole for each target.
- MPS: a value that breaks a constraint turns the cell red, "the model still contains the previous valid value".
- **Avoid:** Hazel's step after that. It runs the program around the holes. That is safe in a pure language. Our steps
  push branches and merge. A flow with a hole must never start. Hazel's idea we keep is only the checking half.

### 4. Steal: three states, and two speeds of checking

- **Source:** [fish interactive docs](https://fishshell.com/docs/current/interactive.html), reedline's validator (above),
  [LSP pull diagnostics](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/),
  [A Perspective on the Evolution of Live Programming](https://homes.cs.washington.edu/~tanimoto/site/wp-content/uploads/2024/10/LiveProgramming2013.pdf).
- fish colors errors as you type ("Non-existing commands", mismatched parentheses). Reedline's validator has two
  results, `Complete` and `Incomplete`, and the editor uses `Incomplete` to keep reading instead of running. A line
  that is unfinished is not an error yet.
- LSP's push model lets the server pick "a server preferred point in time"; pull exists because the server "can't
  prioritize the computation for the file in which the user types".
- Tanimoto's level 4, "fully live", is editing a program while it runs and having the system continue "immediately and
  without noticeable interruption".
- **Use:** `complete`, `incomplete`, `wrong`. Tier 0 and 1 of [flow-patterns.md](flow-patterns.md) (names, types,
  graph pass, milliseconds) run on every keystroke. Tier 2 (the search, budget 250,000 states or 3 seconds) runs on a
  pause or on Enter. Never show red for `incomplete`. Level 4 is refused: an edit never reaches a running flow. It
  makes new flow data with a new hash, and a live run moves to it only by an explicit, logged migrate
  ([flow-agents.md](flow-agents.md) P1, [flow-versioning.md](flow-versioning.md) P5). Corrected in cross-check: the
  earlier text said every edit makes a new run.

### 5. Steal: completion is named, typed, and honest about "nothing"

- **Source:** [zsh completion system](https://zsh.sourceforge.io/Doc/Release/Completion-System.html),
  [Nushell custom completions](https://www.nushell.sh/book/custom_completions.html),
  [LSP completion and snippets](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/),
  [Node readline](https://nodejs.org/api/readline.html).
- zsh builds a context string `:completion:function:completer:command:argument:tag`, where a command argument is
  `argument-n` by number, and "tags are used to discriminate between the types of matches".
- Nushell's completer may return `null`, "I have no answer here", so the next source answers, or an empty list, "there
  is nothing to complete". A completer can ask for a `place` record: `kind` is positional, flag-name, flag-value or
  external-arg, and `target` is the range a suggestion replaces. Completers attach "while it parses the definition", so a
  changed completer needs a reparse.
- LSP snippets have choice placeholders, `${1|one,two,three|}`, which map straight onto a closed answer set.
- Node's `readline` completer returns `[[substr1, ...], originalsubstring]`: strings and the matched part. No
  description, no kind, no ghost text. It is too thin for what we need.
- **Use:** names, not numbers (settled). A `place` of kind `step`, `arg`, `case`, `target`, `field`, `keyword`, `person`,
  `room`. Three results: items, none, unknown (declaration not loaded). Each item carries the one-line description from
  its declaration (flow-shells.md lesson 2).

### 6. Steal: ghost text, one token at a time, with its source shown

- **Source:** [fish autosuggestions](https://fishshell.com/docs/current/interactive.html),
  [PSReadLine predictors](https://learn.microsoft.com/en-us/powershell/scripting/learn/shell/using-predictors?view=powershell-7.5),
  reedline's hinter, [LSP 3.18 inline completion](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.18/specification/).
- fish shows the suggestion "in a muted gray color", accepts it with right arrow, accepts one word with alt-right, and
  "it won't execute unless you accept it". `ctrl-right` accepts "one token of the autosuggestion". Reedline's hinter
  has `complete_hint` and `next_hint_token` for the same split.
- PSReadLine ships an `InlineView` (accept with right arrow) and a `ListView` that "also shows the source of the
  prediction", and since 2.2.2 plug-in predictors give "full commands" beside history.
- LSP 3.18 says inline items "can complete code that might be syntactically or semantically incorrect".
- **Use:** accept one token or one route at a time. Show the source (history, declaration, model). **Avoid** the LSP
  allowance: a suggestion that fails tier 0 and 1 is never shown. **Open:** whether a model may write ghost text at all
  (no source I read tests whether it helps).

### 7. Open: layout is derived, and the picture must not flip

- **Source:** [ELK, "Constraining the Model"](https://eclipse.dev/elk/blog/posts/2023/23-01-09-constraining-the-model.html),
  [Enso's metadata](https://github.com/enso-org/enso/blob/develop/lib/rust/parser/src/metadata.rs),
  [Max patcher file](https://raw.github.com/williamjturkel/Max6/master/patch010.maxpat), and my test below.
- ELK's layered algorithm can use the text order of the nodes ("model order") as a tie-breaker, and it has an
  "interactive" mode that starts from earlier positions.
- Graph tools usually store positions in the file. Enso stores them after the marker, keyed by a node id that
  is mapped from a text offset and size (`id_map` of `index`, `size`). My inference, not a doc claim: an edit made
  outside the editor moves those offsets and can orphan the data. A Max patch stores `patching_rect` for each box in the
  same JSON as the wiring.
- **Use:** v1 stores no positions. Layout is a function of flow data in text order, then picked to match the last
  picture's orientation. This keeps the file clean for diff (nothing but text). It costs the drag-and-keep that graph
  people expect. **Open:** a pins file keyed by step name, if the trial asks.

### 8. Steal: show the flow and the state, not only the picture

- **Source:** [Learnable Programming](https://worrydream.com/LearnableProgramming/),
  [Stately Inspector](https://stately.ai/docs/inspector),
  [flow-line-prior-art.md](flow-line-prior-art.md) section on a live view.
- The page names five jobs. Three matter here: "read the vocabulary", "follow the flow" and "see the state". It says of
  live coding on its own that it "misses the point", and "the number one thing you can do ... is to show the data".
- Stately's inspector connects to a running actor and takes a `filter` and a `serialize` option for events.
- **Use:** each edge shows its answer case, its field map and the meaning words that made it fit (the S5 rule), since
  that is what stops a wrong bind. A run overlay is a fold over the answers stream on the pinned flow data
  ([flow-agents.md](flow-agents.md) D18). A hover is `explain` ([flow-shells.md](flow-shells.md) P3).

### 9. Avoid: a structure editor as the main way to write

- **Source:** [Towards User-Friendly Projectional Editors](http://gsd.uwaterloo.ca/sites/default/files/2014-sle-projectional.pdf)
  (MPS case study), [MPS editor docs](https://www.jetbrains.com/help/mps/editor.html).
- The paper finds 14 usability issues in three groups: entering code, selecting and changing code, and fitting in
  with existing tools. About half can be mitigated, with code completion and similar. Programs are stored as a serialized
  tree, "often as XML", so "special tool support for diff/merge is needed". "Text-based shell scripting tools cannot be
  used", and code in a tree editor cannot always be pasted into a text app. A survey of 21 professional developers found
  it efficient in daily work, with high effort to get used to.
- **Use:** a fabsh line is pasted into issues, records and chats, grepped, and written by agents from a 29-line sheet
  ([compose README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md)).
  Every one of those needs text. Keep structure-editing ideas (holes, fill-in) inside a text editor.

### 10. Steal: label every edit with how safe it is

- **Source:** [LSP code actions and change annotations](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/).
- A code action may be `isPreferred` ("used by the `auto fix` command"), and a `ChangeAnnotation` may set
  `needsConfirmation` ("user confirmation is needed before applying"). Completion `additionalTextEdits` "must not overlap".
- **Use:** this is the hint-safety rule in [flow-usability.md](flow-usability.md) (`safe to apply`, `check before
  applying`) with a standard shape. A graph edit that adds a step or changes a cap asks; a rename does not.

### 11. Avoid: a one-shot import and export as "sync"

- **Source:** [Stately import](https://stately.ai/docs/import-from-code), [export](https://stately.ai/docs/export-as-code).
- Importing code "will overwrite your current or selected machine". Export includes every feature "except for colors
  and notes". So a layout and a note made in the graph tool never reach the code, and a code change replaces the graph.
- **Use:** text edits go through the same spans both ways, and a comment (`//`) on a step is shown in the graph and
  kept by every graph edit ([flow-parsing.md](flow-parsing.md) P10 property: a comment survives a neighbor's edit).

### 12. Open: an LSP adapter, later

- **Source:** [LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/).
- LSP counts positions "in UTF-16 code units" by default, which a JavaScript string already is
  ([flow-parsing.md](flow-parsing.md) P8). A `Diagnostic` has a range, severity, code, related information and tags.
- **Use:** shape our diagnostics so an adapter is a rename (range, code, related places). Build the adapter only when a
  person edits a `.fabsh` script in another editor. Estimate: about 250 lines, 5 hours, not now.

## By source area

### Line editors (fish, zsh, PSReadLine, Nushell and reedline, Node readline)

Every modern line editor separates four jobs: color the text, say whether it is finished, hint the rest, and list
completions. fish does the first three from history and its own completion scripts, "loaded on demand".
PSReadLine adds a plug-in model, so a module can add predictions. Reedline has one trait per job. Node's built-in
`readline` has only a string-list `completer`. So a fabsh terminal editor is either a raw-mode editor we write (my guess
is 600 lines) or a library I did not read. **What it costs us:** the biggest single item. **What it buys:** a fabsh that
runs in any terminal, with no Fabrika, as settled.

### The Language Server Protocol

A server that owns the checker, a client that owns the screen, and a few small shapes between them. Take the shapes
(diagnostic, code action, snippet, text edit, version stamp), not the protocol, until an outside editor needs it.
Incremental sync, semantic tokens and workspace-wide diagnostics are for big projects. A fabsh line is about 114
characters and a script about 5 KB; [flow-parsing.md](flow-parsing.md) measured 65 microseconds and 2.7 ms for those, so
whole-line reparsing is enough. Tree-sitter ([`ts_tree_edit`](https://tree-sitter.github.io/tree-sitter/using-parsers/3-advanced-parsing.html))
and Lezer (a "cache of tree fragments") exist for big files, and we skip both, as flow-parsing.md says. What we copy from
them is keeping error nodes in the tree and parsing on.

### Structure and projectional editing (MPS, Hazel's editor)

MPS shows a node as cells, and its editor docs say a constraint-breaking value turns the cell red while the model keeps
the last valid value. Hazel's edit actions insert holes so no editor state is without a type. Both make "invalid state"
hard to reach by construction. A text line cannot do that by itself, so we do the closest cheap thing: holes in the text
and an `incomplete` state in the validator. The price of full structure editing is in lesson 9.

### Typed holes and live programming (Hazel, GHC, Victor, Tanimoto)

The useful part is that a hole is a question with an answer: what type goes here, and what fits. For fabsh a hole after
`->` asks what may follow that answer. Three of Victor's five jobs map to our view (vocabulary is `describe`, flow is the
run overlay, state is the per-step last answer). Tanimoto's ladder tells us where we stop: informative, significant,
responsive (checks and the graph update as you type) but not level 4 (edit a live run).

### Dual text and graph views (Enso, Kestra, Max, Unreal, Stately, LabVIEW)

- **Enso and Kestra:** text at rest, both views edit it. This is the pattern we copy.
- **Max:** the graph file is the truth and holds layout; it is JSON, but I found no official file specification
  (a forum thread on the subject has no answer from the maker). Each object box holds typed text, which is a small
  version of "type a line, get a node".
- **Unreal Blueprints:** drag from a pin and the menu is filtered to what fits. The cheat sheet lists "Filtered Action
  Menu for Pin"; a 2014 blog (search summary only) says the filter follows pin type and direction. That is
  our completion after `->`, done with the mouse.
- **Stately:** a good diagram tool, but import and export are one-shot (lesson 11).
- **LabVIEW:** I could not read its manuals (the fetch returned page navigation), so I say nothing about it.

## A small test I ran

Question: if layout is derived from the text each time, how much does the picture jump after one edit? **Setup:**
`elkjs` 0.12.2 (ELK layered, direction right), Node 26.13.0, one laptop, an 8-node flow with 10 routes and two back
edges: `b`, two reviewers `r1` and `r2`, a `gate`, `c`, `land`, `done`, `stopped`. Metric (mine, made up): over all 28
pairs of old nodes, count pairs whose left/right or above/below order changed.

| Edit | From scratch, model order | Same, best of as-is or mirrored top to bottom |
| --- | --- | --- |
| add one route (`c` to `stopped`) | 5 of 28 | 5 of 28 |
| insert one step (`lint` after `b`) | 22 of 28 | 4 of 28 |
| remove one route (`r2` to `gate`) | 2 of 28 | 2 of 28 |

Also: default options with no model order, removing one route gave 26 of 28. The same input twice gave identical
positions (deterministic). Median layout time over 5 runs, warm: 7.6 ms for 10 nodes, 16.9 ms for 50, 54.6 ms for
200 (with back edges).

**What it says:** most of the jump after an insert was a mirror flip. Choosing the mirror that agrees most with the last
picture is about 15 lines. **What it does not say:** one flow, one library version, an invented metric, no person
looked at the pictures. I also tried ELK's interactive mode seeded with old positions and it did worse (27 of 28 on adding
a route), probably my setup; I did not chase it. Layout cost is not a problem at our sizes.

## Proposals for our language

Every spelling is a placeholder. Costs are files, lines (with tests) and agent hours, mine.

### P1. One `Analysis`, stamped (lessons 2, 4, 5)

```ts
type Analysis = {
  version: number                 // from the editor's buffer
  declarations: string[]          // digests it was computed against
  state: "complete" | "incomplete" | "wrong"
  tree: SyntaxTree                // lossless, with Error and missing nodes
  expected: Expected              // what may come at the cursor, with the rule name
  diagnostics: Diagnostic[]       // tiers 0 and 1 only
  flowData?: FlowData             // only when no error is inside
  sourceMap: SourceMap            // path in flow data to span
}
```

Tier 2 comes later as a `Verdict` carrying the same `version` and `declarations`. If either differs from the buffer's,
drop it. 2 files, 150 lines, 5 hours, on top of the parser. 80%. **Agrees** with [flow-parsing.md](flow-parsing.md) P4
(one expected set), P9 (source map) and [flow-patterns.md](flow-patterns.md) (three tiers). **Extends** both with the
stamp. The index's D50 ("three tiers through one `visible` function") is the same function.

### P2. `complete`, ranked by fit (lesson 5)

`complete(analysis, cursor)` returns `{ place, from, to, status, items }`, with `status` of `items`, `none` or `unknown`.
After `->` the items are `name.input` for steps in this line, in three groups:

1. **fits:** every field of the answer lands on a field of the input by name or by meaning word.
2. **fits with a map:** a rename makes it fit. Inserting it adds the map as a snippet with the choices.
3. **does not fit:** hidden, with a line "3 more do not fit" and a key to show why (the same text `explain` prints).

Why not show them all: a
[forum thread](https://forums.unrealengine.com/t/the-custom-k2node-does-not-appear-in-the-context-menu-when-dragging-a-pin/1780476)
(search summary only) has a developer puzzled that a node was missing from Unreal's pin-drag menu until the context
filter was turned off, and GHC shows only fits and caps them at 6. Why show the count: so "nothing" is never silent. 1 file, 200 lines, 4 hours. 70%.
**Agrees** with [flow-shells.md](flow-shells.md) P2's table; **changes** its `-> ` row from "every step" to "every step,
grouped by fit". Triggers: `@` people, `#` rooms, `$` args, `--` arg names, `.` inputs, `->` targets.

### P3. A spelled hole, never run (lesson 3)

A route target `_` (placeholder) is a legal draft. It parses, draws as a dashed stub in the graph, and counts as routed
for `unrouted-answer` (so no double error). It is a tier 0 error, `fabsh/hole`, whose message lists what fits, like
GHC's. A block skeleton is one action: "route every case" inserts `approved -> _, changes -> _` for the cases not yet
routed, from the declaration. 60 lines, 2 hours. 70%. **Agrees** with [flow-parsing.md](flow-parsing.md) P7 (a route
with a hole is "routed, damaged") and **adds** a spelled hole beside its zero-width missing token.
**Conflicts with nothing,** but the settled "no shortcuts, one explicit syntax" should be checked: `_` is one new
spelling.

### P4. Graph operations, a short fixed list (lessons 1, 10, 11)

`addStep`, `addRoute`, `removeRoute`, `rename`, `setCap`, `setMap`, `fillHole`, `removeStep`. Each has two
implementations that must agree: `edit(tree, op)` returns text edits on spans, and `applyOp(flowData, op)` is the same
change on plain data (for a flow that came as data). Property tests are the lens laws:
`edit(t, noop)` changes nothing, and `lower(parse(apply(edit(t, op)))) == applyOp(lower(t), op)`. A graph edit the
checker rejects is refused, and the diagnostic is shown on the edge. Each op has a safety label (lesson 10). About 200
lines and 200 of tests on top of parsing P10's own 400, 4 hours extra. 75%. **Agrees** with
[flow-parsing.md](flow-parsing.md) P10 and [flow-agents.md](flow-agents.md) (graph as data). **Touches** index D59:
the flow data hash is over a normal form, so a pure reorder of routes is a text edit with no hash change.

### P5. A read-only graph first (lessons 1, 7, 8)

`view(flowData, sourceMap, runState?) → GraphModel`: nodes, edges with case and map, back edges flagged, gates, holes,
ends (`done`, `stopped`, `stalled`). A run state is a fold over the answers stream on the pinned flow data. Layout is a
separate function: ELK layered in model order, then the mirror that best matches the previous picture. A defect is drawn
where it is: two arrows into one input after an AND split get a red mark on both (the multi-merge bug in
[flow-gates.md](flow-gates.md)). A text projection of the same model (one row per route) is the form for a terminal, a
screen reader and an agent. About 3 files, 350 lines, 8 hours. 75% on the model, 60% on the layout trick.
Not costed: the drawing in the Fabrika window. **Agrees** with [flow-line-prior-art.md](flow-line-prior-art.md) ("the
live graph is that listing drawn"; avoid the OR-join since a live graph cannot explain "could a token still arrive").
**Open against** [flow-enduser.md](flow-enduser.md) D63 (dry run, 55%): a "preview" overlay on examples needs it.

### P6. The terminal editor (lessons 2, 4, 6)

Four slots like reedline's: validator (`complete`, `incomplete`, `wrong`, and Enter on `incomplete` adds a line),
highlighter (colors from the tree and resolved kinds, red only for wrong), hinter (ghost text, accept a token or a
route), menu (items with descriptions, source label). Ghost text sources in order: the single legal next token from
`expected`, the "route every case" skeleton, history. No model source until a trial shows it helps. About 4 files, 600
lines, 14 hours, and I did not read a library that could replace half of it. 50%. **Agrees** with the settled "fabsh runs
without Fabrika". **Open:** names across lines ([flow-shells.md](flow-shells.md) Q1, lean no, 55%): the buffer is one
draft and names live in it.

### P7. Cost by option

| Option | New files | Lines | Agent hours | What breaks | Sure |
| --- | --- | --- | --- | --- | --- |
| A. Text only: P1, P2, P3, P6 | 6 | 1,000 | 25 | no picture | 80% |
| B. A plus a read-only graph: P5 | 3 | 600 | 8 | layout jumps if the mirror trick fails | 70% |
| C. B plus graph edits: P4 | 2 | 400 | 4 (plus parsing P10) | an op and its text edit can disagree | 70% |
| D. A structure editor as the main editor | not costed | | | paste, grep, agents, diff | not recommended |
| E. LSP adapter (lesson 12) | 1 | 250 | 5 | none now | later |

A to E together are the 12 files, 2,250 lines and 42 hours in the answer. Build in order A, B, C. E waits for a first user outside the app.

## A trace that tries to break it

Real shape: the settled example, typed over time, with a reload and an edit from the graph.

| Step | Buffer (v) | What the surfaces show |
| --- | --- | --- |
| 1 | `build --ticket 7 as b \| review.check --by @scout as r1 {` (v1) | state `incomplete`. Ghost: the "route every case" skeleton. Case items name their step (`ci` and `review` can both have a `changes`). Graph: `b` to `r1`, two dashed stubs, `approved` and `changes`. No red. |
| 2 | `... { changes max 2 -> ` (v2) | `place` is `target`. Items: `b.fix` fits (group 1), `r1.check` fits with a map (group 2). |
| 3 | `... { changes max 2 -> b.fix }` (v3) | tier 1: `r1.approved` unrouted, error on the block. Tier 2 starts (budget 3 s). |
| 4 | the user types `x` (v4), tier 2 for v3 arrives | stamp is v3, buffer is v4: dropped, nothing shown. |
| 5 | in the graph, drag `r1.approved` to a new `ci.check as c` | ops `addStep`, `addRoute`. The text edit appends `approved -> c.check` inside the block and `\| ci.check as c` after it. A `//` comment on the line stays. Safety: asks (adds a step). |
| 6 | same drag done twice | the second `addRoute` on an existing route is no change (apply once equals apply twice). |
| 7 | `ci.check` is reloaded with a new case `flaky` | declaration digest changes: the draft is re-analyzed, `c.flaky` is unrouted. A run already started keeps its pinned hash and its old graph. |
| 8 | two reviewers `r1`, `r2` after `&`, both `changes -> b.fix` | `merge-after-split` (tier 1). The graph marks both arrows into `b.fix`; the diagnostic has two places. |

Where it nearly broke. Step 4: without the stamp, a stale "proved" would sit beside text that no longer matches it.
Step 5: the graph's `addRoute` must land inside the route block and not after a trailing comment, so the edit targets
the smallest node, as [flow-parsing.md](flow-parsing.md) P10 says. Step 7: the draft and the run disagree about the
same step, so the graph needs two states, "draft" and "pinned run", never one merged picture. I ran none of this. Steps 4 and 6
follow rules from the sources (the version stamp, an edit that is the same when applied twice); steps 1, 2, 3, 5, 7 and 8
are my design.

## Where this agrees and conflicts with earlier files

- **Agrees:** [flow-parsing.md](flow-parsing.md) (hand-written resilient parser, one expected set, edit by spans, no
  incremental parser), [flow-shells.md](flow-shells.md) (one declaration drives check, completion and hints),
  [flow-patterns.md](flow-patterns.md) (three tiers; budget), [flow-agents.md](flow-agents.md) (flow data pinned by
  hash), [flow-usability.md](flow-usability.md) (hint safety, errors stand alone).
- **Extends:** completion gets a place, fit groups and three results; the checker gets a stamp; the graph gets a fixed
  operation list.
- **Conflicts, mildly:** [flow-shells.md](flow-shells.md) P2's `->` row (every step, unranked). The index's decision 7
  (freeze no spelling before the trial): `_` and the completion triggers are spellings. I think a trial arm with and
  without completion is the cheap way to test them, not a reason to wait.
- **Code prefix:** I use `fabsh/` as the settled notes do. The index's C44 records that some earlier files write `flow/`.

## Decisions for the owner

Each is yes or no with a lean. None is decided here.

1. Text (or agent-handed flow data) is the truth; the graph is a view; graph edits are named operations that become
   text edits: yes, 85%.
2. Spell a hole `_` so an unfinished route is a legal draft that never runs: yes, 70%.
3. No stored node positions in v1; layout derived, orientation kept: yes, 65%.
4. Ghost text only from declarations and history, none from a model until a trial: yes, 70%.
5. Build the terminal editor in house: no lean, 50% (I read no editor library).
6. A read-only graph before any graph editing: yes, 80%.

## What this cannot tell us

- **Whether a person finds the graph or the text easier to learn.** No source I read compares them for a flow language
  with answers and gates. [flow-usability.md](flow-usability.md) says the same about "and". The first-contact trial
  should add the graph as an arm. Nothing here is a measure of learning.
- **Whether completion and ghost text help agents.** No source tests it, and my test is not one. An agent uses
  `fabsh/check`, not an editor.
- **Whether my layout trick holds.** One flow, one library version, an invented metric, no one looked at the pictures,
  and ELK's interactive mode did worse in my one try.
- **How a graph editor works with a keyboard and a screen reader.** I read no source on it. The text projection (P5) is
  my answer; it is a guess.
- **What a terminal editor library would save.** I read none (for Node, only the built-in `readline`).
- **How Hazel's holes behave with side effects.** The paper is about a pure language; my "do not run a draft" is my
  own conclusion.
- **How Enso's offset-keyed ids behave after an outside edit.** I read the file format and the marker, not the
  recovery code. The orphaning is my inference.
- **Real timing of the checker on keystrokes.** The 65 microseconds and 2.7 ms are from [flow-parsing.md](flow-parsing.md),
  a parser without recovery. Tier 2's 3 second budget is a placeholder from [flow-patterns.md](flow-patterns.md).

### Sources read in full, in part, or only through a summary

- **Read as raw page text, then searched and read in part (not every section):** fish interactive and completions docs;
  zsh completion system (the context section only); Nushell custom completions; PSReadLine "using predictors"; Node
  `readline`; LSP 3.17 and 3.18 specifications (searched for the parts above; the pages are 330,000 characters and I did
  not read them whole); tree-sitter advanced parsing and intro; the Lezer guide (searched); MPS editor docs; Hazel's
  home page; GHC typed holes; rust-analyzer assists (one entry); Learnable Programming (the sections named); Kestra's
  flows page; Stately's import, export and inspector pages; ELK's "Constraining the Model" post; Droplet's README (the
  top).
- **Read as PDF text, in part:** Live Functional Programming with Typed Holes (abstract, introduction; not the Agda or
  the calculus); Towards User-Friendly Projectional Editors (abstract, sections 1 and 3, part of the mitigations; not
  the survey tables); A Language for Bi-Directional Tree Transformations (the introduction and the law definitions; not
  the combinators); A Perspective on the Evolution of Live Programming (levels 1 to 4 and the start of 5); Adding
  Interactive Visual Syntax to Textual Code (the editor-form passage).
- **Read as source code or repo files:** reedline's validator, hinter and completer source and README; Enso's
  `metadata.rs`, one sample `.enso` file, and two contributor notes (`CLAUDE.md` files, not design documents).
- **Search summary or summarizing fetch only:** Unreal's 2014 tips blog, the Unreal forum thread above, and the
  Blueprint cheat sheet (summarizing fetch); Total Type Error Localization and Recovery with Holes; Filling Typed Holes with Live GUIs
  (livelits); Layout Adjustment and the Mental Map; Usability Analysis of Visual Programming Environments (the
  cognitive dimensions paper that covers LabVIEW; its PDF would not load). I draw no conclusion from these four.
- **Could not read:** NI's LabVIEW manuals (the fetch returned page navigation only; no LabVIEW claim above); the
  PSReadLine predictor-plug-in page (404); Stately's VS Code page (empty).
- **Not read at all:** Salsa and rust-analyzer's architecture; CodeMirror and Monaco docs (the likely editor in the
  Fabrika window); React Flow or any graph-drawing library; Mermaid, Graphviz and D2 as text-to-picture tools; Blockly,
  Scratch and Node-RED's editor; the Pencil Code paper; Projection Boxes and other inline-value papers; any source on
  accessible node editors; the ELK paper and its dissertations; fish's and zsh's autosuggestion plug-ins beyond fish's
  own docs; Fig and inshellisense completion specs; Warp.
