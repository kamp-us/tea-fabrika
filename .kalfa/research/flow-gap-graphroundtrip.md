---
summary: Whether graph operations (addStep, addRoute, rename, setCap, fillHole) can be span edits on the text that obey the two lens laws, keep comments and the entry step, and survive an edit made outside the editor, read from edit lens theory, origin tracking and layout-preserving refactoring, Enso, Roslyn, Node-RED and n8n, and run as property tests on the 13 tryout3 reference lines.
---

# Graph edits as text edits: laws, comments, the entry step, and edits from outside

Read and run on 2026-12-08. Every spelling of ours below is a placeholder. The settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431); nothing here overrules one
(conflicts are listed in "What this means"). Builds on [flow-parsing.md](flow-parsing.md) P9 and P10,
[flow-interactive.md](flow-interactive.md) P4 and P5, [flow-normalform.md](flow-normalform.md) P4 and P5,
[flow-namedkeys.md](flow-namedkeys.md) and [flow-diagplace.md](flow-diagplace.md). No model ran: **spent $0.00**.

## Answer first

**Yes for the laws, with three conditions. Yes for comments, if one ownership rule is written down. Not yet for the entry
step. Yes for an outside edit, if the editor's notes are found again by a diff and checked by name, never by offset.**

1. **The two laws hold for span edits on a flow line.** Over the 13 reference lines, in 5 text shapes each (plain, odd
   spacing, a comment at every spot, both, a comment at the end of the file), 1,315 accepted graph edits gave 0 failures of
   `lower(parse(apply(edit(t, op)))) == applyOp(lower(t), op)`, 0 failures of "apply twice equals apply once", and 945 no-op
   instances gave 0 edits. Conditions: (a) an op may be **refused**, and the checker is the last gate (70 of 435 `addRoute`
   candidates, 16%, were rejected by it, all in the two scripts or on a made-up answer name); (b) ops are written as **set**
   edits keyed by name ("ensure this send exists", "cap is 3"), not as "insert one more"; (c) the data side must know what the
   text side gets for free (a cap is written once on a route but stored on every send).
2. **Comments survive if the edit lands after the comment, not before it.** A comment stays on the same token in 789 of 789
   cases when an insert goes after the trailing comment of its neighbor ("bound"), and in only 634 of 789 when it goes right
   after the neighbor's last token ("tight"). Removing a node takes the comments it owns and no others (123 of 123). A
   comment at the end of the file with no newline **swallows** an appended statement (13 of 13 lost, no error).
3. **The entry step is the weak spot, and the weakness is in the language, not the op.** A careful `reorder` never moved it
   (670 of 670 moves, 390 more refused). A naive one moved it in 390 of 1,060. Deleting the entry statement by hand left the
   checker silent on 9 of 13 lines, and pasting a statement on top changed the entry on 13 of 13.
4. **Outside edits: keep notes by name, find them by diff.** Keyed by (start, length), the way Enso stores ids at rest, 0 of
   134 notes were found again after a re-spacing or a one-line header comment. A character diff (the steps of Enso's live
   sync) found 134 of 134. Name keys are exact until a name moves to another step (10 wrong of 45 when two reviewers swap
   names), and lose the renamed step's 42 notes on a rename. Agreeing on both, and asking when they differ, was never wrong
   in 9 of 10 edit kinds, and wrong on 2 of 134 in the other (with comments at every spot).

**How sure.** Laws: **high** (two formal sources, A, and a run, B, that agree). Comments: **moderate** (source code of one
mature editor library, B, and my run, B; the Spoofax paper says its own comment rules are heuristics). Entry step:
**low** (my run only; no outside source tests an entry rule). Outside-edit recovery: **moderate** (Enso's source, B, and one
run; 13 short lines by one author). In numbers: 90% that span edits with set-shaped ops satisfy both laws on our real
grammar, 75% on comment rules (the ownership rule is a convention, not a theorem), 55% on diff-first recovery holding on
long scripts with repeated parts, 70% that the entry rule needs an owner ruling.

**What the run found that the sources did not say**, each reproducible (first-run failures are in "What I ran"):

- A `;` that separates statements makes the **last** statement special in 3 of my 8 ops (add, remove, move), and a `//`
  comment that runs to the end of a line eats whatever is appended after it. A trailing `;` is already legal in the
  prototype's parser; writing it after every statement would remove the special case (untested guess).
- Printing a node again instead of editing its span loses every comment: every comment kept in 0 of 39 commented texts, and 0 of 52
  non-plain texts stay byte for byte, while meaning is kept 65 of 65. This is the whole case for span edits.
- A hole spelled `_` (placeholder) round-trips byte for byte: 445 of 445.

## Evidence table

| Claim | Source | Grade | Stance |
| --- | --- | --- | --- |
| An edit lens maps the "change nothing" edit to "change nothing", keeps edit order, and keeps both sides consistent after any edit that applies | [Edit Lenses](https://repository.upenn.edu/cis_papers/677) (read a preprint from a mirror), 3.4 to 3.7 | A | steal |
| What one side does not share (tags, order) lives in a **complement**, so an edit can be translated without the whole other side | same, section 2 and Figure 2 | A | steal: comments, spacing, order are our complement |
| An edit may fail where it does not apply, and "there is no way of catching undefinedness"; making it a no-op is wrong when edits have equations | same, 3.2 and footnote 3 | A | steal: refusal is a first-class result |
| In the overwrite monoid `inr(x) · e = inr(x)`, so a set-edit repeated is the same edit; an insert is not | same, section 3 and section 7 (`xx = x`) | A | steal: write ops as set edits |
| A text diff can be turned into an edit (a "differ" with `dif(x, x) = 1`), which keeps finding an edit apart from passing it on | same, section 7 and 8 | A | steal for outside edits |
| Parse then rebuild text is a well-behaved lens: `GET(PUTBACK(t, s)) = t` and `PUTBACK(GET(s), s) = s`; rebuilding from the tree alone cannot keep layout | [An Algorithm for Layout Preservation in Refactoring Transformations](https://eelcovisser.org/publications/2011/JongeV11.pdf), section 2 | A | steal |
| Tree changes become text patches through an origin link from new terms to old terms to text positions; the whitespace at the ends of a patch is then adjusted | same, sections 1 and 4 (theorems stated; proofs not read) | A | steal |
| A comment binds to a node by a layout pattern; a removed or moved node takes the comments that bind to it, others stay; the authors say no rule handles all cases | same, section 5 | A | steal, with its limit |
| In 23 hand-judged cases their tool is marked bad in 2, an IDE refactoring in 7 (in 3 a comment vanished, in 1 it was not moved) | same, Table 1 | E | open: authors' own set |
| Origin tracking keeps one origin per term; terms may have none or several; Stratego's version works only through generic traversals | [Origin Tracking (Spoofax docs)](https://spoofax.dev/background/stratego/origin-tracking/) (its author read only the first and last parts of the paper) | D | avoid as the only identity |
| Enso stores node ids after a marker line, keyed by byte `(index, size)` | [metadata.rs](https://github.com/enso-org/enso/blob/develop/lib/rust/parser/src/metadata.rs) | B | avoid: offset keys |
| Enso reapplies stored ids only where a new node has exactly that key | [parse.ts `setExternalIds`](https://github.com/enso-org/enso/blob/develop/app/ydoc-shared/src/ast/parse.ts) | B | avoid |
| Enso's live sync diffs the text, maps old spans through the diff, then matches moved equal subtrees by a hash, then takes the smallest container | [syncToCode.ts](https://github.com/enso-org/enso/blob/develop/app/ydoc-shared/src/ast/syncToCode.ts), [text.ts](https://github.com/enso-org/enso/blob/develop/app/ydoc-shared/src/util/data/text.ts) | B | steal |
| A token owns the whitespace and comment after it up to and including the first end of line; the rest leads the next token | [Roslyn `Lexer.cs`](https://github.com/dotnet/roslyn/blob/main/src/Compilers/CSharp/Portable/Parser/Lexer.cs) (about 30 lines read) | B | steal |
| Remove drops the node's own comments unless the caller opts in with `KeepLeadingTrivia` or `KeepTrailingTrivia`; the default keeps neither | [SyntaxGenerator.cs](https://github.com/dotnet/roslyn/blob/main/src/Workspaces/Core/Portable/Editing/SyntaxGenerator.cs), [SyntaxRemoveOptions.cs](https://github.com/dotnet/roslyn/blob/main/src/Compilers/Core/Portable/Syntax/SyntaxRemoveOptions.cs), [SyntaxNodeRemover.cs](https://github.com/dotnet/roslyn/blob/main/src/Compilers/CSharp/Portable/Syntax/SyntaxNodeRemover.cs) | B | steal |
| A batch of edits finds each node again by an annotation, in order; a parent change before a child change throws | [SyntaxEditor.cs](https://github.com/dotnet/roslyn/blob/main/src/Workspaces/Core/Portable/Editing/SyntaxEditor.cs) | B | open |
| Node-RED identifies a node by id, asks "replace" or "copy" on a clash, and stores wires as arrays per output port | [editor `nodes.js`](https://github.com/node-red/node-red/blob/master/packages/node_modules/%40node-red/editor-client/src/js/nodes.js) | B | avoid: position wires |
| Node-RED writes the whole flows array from memory on save, pretty or compact by a setting; it has no patch path | [storage `projects/index.js`](https://github.com/node-red/node-red/blob/master/packages/node_modules/%40node-red/runtime/lib/storage/localfilesystem/projects/index.js) | B | avoid |
| n8n keys connections by node name; one function renames the node, its connections, and the names inside expressions and code, and refuses `__proto__` and similar | [workflow.ts `renameNode`](https://github.com/n8n-io/n8n/blob/master/packages/workflow/src/workflow.ts) | B | steal |
| 1,315 accepted edits: both laws and idempotence hold; comments stay with their token under "bound" | my run, tables below | B | steal |
| An edit before the neighbor's trailing comment moves that comment to the new node (155 of 789) | my run | B | avoid "tight" |
| The entry step moves silently in 9 of 13 deletions and 13 of 13 pastes | my run | B | open: owner |
| A diff finds every note again in 10 of 10 kinds of outside edit on plain text (2 wrong of 134 in two kinds with comments); offsets find none after a re-space | my run, and Enso's source above | B | steal |

## One short section per source

**Edit Lenses (preprint).** An edit lens works on **edits**, not whole states. Its laws are about the edit monoid: the empty
edit goes to the empty edit, and putting two edits through at once equals putting them one after the other. It also asks
that every edit which applies on one side keeps both replicas consistent (3.5 to 3.7). It does not name GetPut and PutGet;
those are the older state-based laws, and the paper shows each state lens becomes an edit lens and back (section 7). For us
the useful parts are the **complement** (comments and spacing are exactly what the graph does not share), the allowance for
**partial** edits (our refusal), and the remark that overwrite-style edits repeat harmlessly. It says nothing of text,
parsing or comments. I read sections 1 to 3, 7, 8 and part of 4; not the container constructions (5) or the monoid
equations (6). The file is a draft dated 2011/11/12, not the proceedings text.

**Layout Preservation in Refactoring.** The closest match to our question. It states the same two laws for parse and rebuild
("correctness" and "preservation"), proves them for its algorithm (I read the statements, not the proofs), and turns tree
changes into patches on the original text through origin links. Comments get a small pattern table (a comment above a node,
after it, beside a separator), and a moved node carries the comments that bind to it. Its table of 23 cases shows what goes
wrong without that: an IDE refactoring made a comment vanish in 3 cases and left it behind in 1. The authors write that no rule handles every comment.

**Origin tracking.** The original report (CWI CS-R9230) would not give readable text (the PDF's fonts came out as garbage), so
I rely on the Spoofax page, whose author says he read only the first and last sections of the paper, and on the layout paper's
use of it. What the page shows: an origin link is one-to-one to the original tree and can be missing or doubled. That is why I
do not use origins as the identity of an element; a name does that better. The idea is still the right way to say what an
edit touches.

**Enso.** Two layers. At rest the file holds ids keyed by `(index, size)` after a marker line, and a loader only reuses an id
whose key matches a new node exactly. In a live session, `syncToCode` diffs the old and new text, maps each old node span
through the diff, matches nodes whose retained code fits one new node exactly, then pairs equal unmatched subtrees by a hash,
then takes the smallest container. The two layers are why an outside edit loses ids at rest but not in a session. I did not
read how the loader handles an id that no new node matches.

**Roslyn.** Comment ownership is a lexer rule (trailing trivia ends after the first end of line). Removal is explicit about
trivia: the default options keep none, and the caller opts in. A syntax editor tracks every node it was asked to change by an
annotation so a later change still finds it, which is the same job a name does for us. I read the lexer part, the remover
options, the generator default and the editor's header; not any code fix provider.

**Node-RED and n8n.** Both treat the flow as data, not text, so the question of comments does not arise (JSON has none).
Node-RED's ids are random and stable; an import with a known id asks "replace or copy", and the runtime writes the whole
flows array on save, so an outside re-spacing or reorder is lost at the next deploy (my reading of the write path, not a test).
n8n names nodes by a name, and its rename is one function that fixes the node, its connections and the names inside
expressions and code text. That is our `rename`, and it is also the place a miss hides (below). I ran neither tool.

## What I ran

**Setup.** A scratch copy of the prototype's parser and checker (Node 26.13.0, one laptop). I added to the copy: a lexer that
keeps comments, and a `_` target for a hole. Five files, about 1,100 lines besides the parser copy, **6 seconds in total**
for every grid below; they live outside the repo and are not committed. The 13 lines are the tryout3 reference lines
(T1, T3, T4, T5a, T5b, T6, T7, T9, T12 to T15, T17), all 0 errors. Each is run in five text shapes: plain (V0), odd spacing
(V2), a `//` comment before and after every statement and route (V3), both (V4), and plain with a comment at the end of the
file and no final newline (V5). Comment text in V3 to V5 is unique, so a comment can be followed.

**Ops, each in two versions that must agree.** Text side: spans and edits. Data side: the same change on the prototype's
flow data. `addRoute` (ensure a send exists), `removeRoute`, `setCap`, `rename` (the `as` name, every `step.input` target,
every gate member, every join `step.case`, and the root of a mapping path inside a join), `addStep`, `removeStep`,
`reorder` (move a statement), `fillHole` and its inverse. Not built: `setMap`. Insert policies: **bound** (after the
neighbor's trailing comment), **tight** (right after its last token), **naive** (end of text).

**Checks.** `lower` is the prototype checker's flow data. Equality is raw (keys sorted, arrays as they come) and also under
the normal form of flow-normalform.md (sends, gates and joins sorted). Comment ownership is Roslyn's rule on the token list.

| Law (source of the property) | Cases | Failures | Notes |
| --- | --- | --- | --- |
| Trivia never reaches data (parsing P10) | 65 | 0 | raw JSON equal across 5 text shapes |
| No-op op makes no edit (GetPut; parsing P10, interactive P4) | 945 | 0 | setCap to its value, an existing send, rename x to x, absent route or step, reorder i to i, fill a filled route |
| Same op twice equals once (parsing P10) | 1,315 | 0 | second call is empty or a refusal, text equal |
| `lower(parse(apply(edit(t, op)))) == applyOp(lower(t), op)` (PutGet) | 1,315 | 0 raw, 0 normal | per policy; only edits the checker accepts |
| Checker accepts the edited line | 1,385 | 70 | per policy; all `addRoute`; 60 in T5a and T17 (a new `-> stopped` has no `reason`, `flow/end-shape`), 10 in T12 (an answer name its program does not have) |
| A comment set is the same before and after, less what the removed node owned | 789 | 0 | both insert policies |
| Each comment stays on the token it was on | 789 | **155 (tight)** | 0 for bound; tight fails `addRoute` 116 of 219 and `addStep` 39 of 39 |
| Appended statement is not swallowed by an end-of-file comment | 13 | **13 (naive)** | no error; the data is unchanged and the edit looks applied |
| Undo: `removeStep(addStep(t)) == t` byte for byte | 65 | 13 bound, 39 tight, 39 naive | bound fails only V5, by one newline; equal up to final space 65 of 65 |
| Undo: `removeRoute(addRoute(t)) == t` byte for byte | 175 | 0 | both policies, steps that had a block |
| Careful `reorder`: entry kept, checker accepts, data equal under normal form | 670 applied | 0 | 390 more moves refused (first statement, or one that would put another step first) |
| Careful `reorder`: each comment on the same statement | 268 | 0 | |
| Naive `reorder`: entry kept and data equal | 1,060 | **390** | the same 390 the careful op refuses |
| `fillHole(holeify(t)) == t` byte for byte; fill twice equals once | 445 | 0 | |
| `removeStep(entry)` refused by the careful op | 13 | 0 | |
| Naive delete of the entry statement: the checker complains | 13 | **9** | silently starts at another step (T3 starts at `k1`) |
| Reprint arm: print the whole tree again, same text | 65 | 52 | exact only for V0 (13 of 13); meaning kept 65 of 65; comments kept in 0 of 39 commented texts |

**Failures I found on the way, in the order I found them (all fixed except where the table says so).**

1. First run, removing a route that was alone in its block took the route but not its comments: 32 of 82 comment cases
   failed. Cause: it used the token span, not the span with trailing and leading comments. Fixed; 123 of 123 now.
2. Adding the V5 shape (comment, no final newline) broke my "careful" `addStep`: 13 of 65 swallowed. Fixed by starting a new
   line when the file ends inside a comment.
3. The same V5 shape broke `reorder` when the last statement moved to the middle: 48 moves rejected by the checker, 60
   with different data. Fixed the same way (and 2 entry changes with it).
4. One of my own tests was wrong (a no-op probe used a case name the line did not have); fixed, not counted.
5. **Test the tests.** I broke the ops on purpose three times: a cap off by one (20 PutGet failures), a data side that forgot
   to copy a route's cap to a new send (10 failures), and a `rename` that skipped the path root inside a join block (10, caught
   by the checker as `flow/mapping-path`, not by the law). All three were caught. That is three faults, not a proof.

**Outside edits.** Ten ways a file changes without the editor. For each, every step and route of the 13 lines is an element
with a note. Cells are right/wrong/lost over 134 elements per edit (plain text shape). S1 = key is (start, length). S2 = my
reimplementation of Enso's live steps: character diff, retained-code match, equal-subtree hash, smallest container. S3 = key is
the name. S5 = take the name only if S2 says the same element, take S2 if the name is gone, otherwise report a conflict.

| Edit made by hand or another tool | S1 offset | S2 diff | S3 name | S5 agree |
| --- | --- | --- | --- | --- |
| E1 file re-spaced | 0/0/134 | 134/0/0 | 134/0/0 | 134/0/0 |
| E2 header comment added on top | 0/0/134 | 134/0/0 | 134/0/0 | 134/0/0 |
| E3 a route added inside a block | 29/4/101 | 134/0/0 | 134/0/0 | 134/0/0 |
| E4 entry step renamed by search and replace | 0/0/134 | 134/0/0 | 92/0/42 | 134/0/0 |
| E5 two routes swapped in a block | 108/0/26 | 134/0/0 | 134/0/0 | 134/0/0 |
| E6 a new statement pasted on top (entry changes, 13 of 13) | 0/0/134 | 134/0/0 | 134/0/0 | 134/0/0 |
| E7 a middle statement moved to the end (116 elements) | 27/1/88 | 116/0/0 | 116/0/0 | 116/0/0 |
| E8 rename plus re-space | 0/0/134 | 134/0/0 | 92/0/42 | 134/0/0 |
| E9 rename, swap routes, paste on top | 0/0/134 | 134/0/0 | 92/0/42 | 134/0/0 |
| E10 two same-program steps swap names (45 elements) | 45/0/0 | 45/0/0 | 34/10/1 | 35/0/10 |

With a comment at every spot (V3) the cells are the same except: E5 and E9, where S2 is wrong on 2 elements (132/2/0) and S5
shows 132/0/2 for E5; S5 stays 132/2/0 for E9. S1 is right 45 of 45 on E10 only because the swapped names have the same length.
So: **offsets lose everything on any edit that moves text; the diff finds it all**; names are exact except when a rename is
involved (lost) or a name moves to another element (wrong, the worse failure, because nothing says so). Agreeing, and
asking when they differ, turns the 10 wrong into 10 questions.

## What this means for our language

All spellings here are placeholders.

1. **Graph ops are pairs: a text edit on spans and a data op, and the checker is the last gate.** An op returns edits or a
   refusal. A refusal covers: unknown name, a name that would clash, the entry step, a step something still routes to, and
   any result the checker rejects (flow-interactive.md P4 already says the last one). The 16% rejection rate here, all from
   a new `-> stopped` in a script, says the diagnostic must show on the edge, not as a failure of the editor.
   *Agrees with* flow-interactive.md P4 and flow-parsing.md P10. About 360 lines for the text side of the 8 ops and 95 for the
   data side as I wrote them; about 6 agent hours for a first version with tests, my guess from this scratch.
2. **Write ops as set edits keyed by name.** `addRoute` is "make sure this send exists" and `setCap` is "the cap is N". Then
   idempotence is not a test to pass but a property of the op (the overwrite remark in Edit Lenses). *Agrees with*
   flow-namedkeys.md P1 and P2: a send is a key, so a repeat cannot be written.
3. **One ownership rule for comments, copied from Roslyn.** A token owns the whitespace and a comment after it up to the end
   of its line; the rest leads the next token. A removed node takes what its tokens own. An insert goes **after** the
   trailing comment of its neighbor, on a new line if that comment ends the file. Cost: about 40 lines. *Extends*
   flow-parsing.md P2, whose lexer already owns trivia by this rule; this says what edits do with it.
4. **Keep the cap on the route.** `max` is text on a route and data on every send; a data op that forgets this fails 10 of 175
   cases. *Agrees with* flow-namedkeys.md P4 (the cap belongs to the route) and gives it a second reason.
5. **The entry step needs a ruling.** It is "the first statement", which is a position, and the settled notes say nothing goes
   by position. Careful ops can refuse to move it, but an outside edit cannot be refused: deleting it left 9 of 13 lines
   silent, pasting above it 13 of 13. Options: (a) keep the rule, say it on page one, and warn when a diff of the new text
   against the pinned flow data shows the first step changed; (b) a spelled entry (placeholder `start`). I lean (a), 55%,
   because (b) adds a word the 15 minute bar has no room for and (a) catches the silent case. **Conflicts with** the settled
   "nothing goes by position" (flow-normalform.md P4 raised this too); **listed for the owner, not decided.**
6. **Keep editor notes by name, and find them after an outside edit by a diff.** v1 stores no node positions (flow-interactive.md
   lesson 7). If notes or pins come later, the key is the pointer from flow-namedkeys.md, never an offset. On load, run the
   diff, then check the name: agreement keeps the note, a missing name takes the diff's answer (this finds renames with no
   written pair), a disagreement asks. *Agrees with* flow-namedkeys.md ("a rename is a written pair"): the diff proposes the
   pair. *Costs* about 120 lines (the diff and the matching), 4 agent hours.
7. **Fix the edit-side spelling of a separator.** If `;` stays a separator, every op needs a last-statement branch and an
   end-of-file branch. Letting an edit write `;` after every statement (legal today) is my untested guess for removing both.
   This touches the open newline rule in flow-parsing.md P3; I do not freeze it.
8. **A hole `_` round-trips; spell it only if the owner agrees.** It is one new spelling against "no shortcuts, one explicit
   syntax". The run shows the mechanics work (445 of 445), not that the word is right. *Same open point as*
   flow-interactive.md P3.
9. **Ship these tests with the ops.** The table above is the list: trivia invariance, no-op, twice-equals-once, the PutGet
   law, comment set and binding, undo of add, the entry step under every move, hole round trip, plus **three deliberate
   faults** that must fail them. The five text shapes are the generator; V5 (comment at the end, no newline) found two real
   bugs by itself. About 650 lines and 6 seconds for the version I wrote.
10. **Do not reprint a node to edit it.** Print is for graphs that have no text (flow-parsing.md P10 already says so); the
    reprint arm lost every comment.

**Conflicts for the owner.** (1) Entry as first statement against "nothing goes by position". (2) `_` against "one syntax,
no shortcuts". (3) Whether the checker may be silent about a changed entry when a person edits outside the editor.

## What this cannot tell us

- **Whether people's edits look like mine.** The 13 lines are one author's references, short (about 100 to 600 characters),
  with mostly unique names. Comments sit at two places per node. The outside edits are machine made (E4 by a regex). Nobody
  with a real script, a real editor and real haste has tried any of it. A long script with repeated parts, where S2's
  diff can tie, is the case I most expect to break it; E10 is the first sign (names alone tie, the diff does not, here).
- **Whether my data-side ops are an independent check.** I wrote both sides and the checker was the third voice. The three
  deliberate faults were found, which says the grid has some power. It does not say which faults it would miss.
- **Whether "stays on its token" means a comment still reads right.** It is a mechanical measure. A comment such as "why this
  cap" can stay on its token and still be about the old value. The layout paper says the same about its own rules.
- **Enso's real behavior.** S2 is my reading of `syncToCode.ts` rebuilt on our tree, not Enso's code run. Enso's tree is
  nested and its diff library is a package I did not read.
- **Round trips in Node-RED or n8n.** I read how they identify, rename and write, and ran neither. No claim about byte
  exact export and import.
- **Edit lens theory beyond the definitions.** I read the laws, not the container constructions or the monoid equations.
  Whether our op list forms an edit monoid (two ops equal one) is untested; `reorder` plus `rename` in one batch is not in the
  grid at all (Roslyn's editor warns about parent and child order, and I only test one op at a time).
- **Several things not built:** `setMap`; a multi-op batch; two editors at once; non-ASCII names and string columns;
  tabs in comments; the width-aware printer.
- **Cost figures** are my guesses from scratch code, not from a build with a review.

### Sources not read, or read through something else

Read as raw files or raw page text: the Enso files (`metadata.rs`, `idMap.ts`, `syncToCode.ts` whole; `parse.ts` and
`text.ts` in part), the Roslyn files (remover, remove options, generator default line, editor header, about 30 lines of the
lexer), Node-RED `nodes.js` (import options and export function, not the whole 140 KB) and `projects/index.js` (the save
function only), n8n `workflow.ts` (`renameNode`), the Spoofax origin tracking page (whole), the layout paper (sections 1, 2,
5 and 6, the Table; not the algorithm sections' proofs) and the edit lenses preprint (sections 1 to 3, 7 and 8, by PDF text).

Found through a web search summary only: where the papers live, and the abstract of the origin tracking report. **Could not
read:** the origin tracking report itself (PDF text unreadable), and the thesis that extends edit lenses (certificate error on
the host). **Read second-hand:** the two state-based lens laws, through the layout paper's quote of the original lens paper,
not from that paper. **Not read at all:** Roslyn code fix providers and the C# formatter, recast's source (only its README
was used elsewhere), Spoofax's pretty printer and layout code, Node-RED's flow import code beyond options, n8n's import code
and docs, the later edit lens papers (modular edit lenses), and any study of how people edit scripts by hand.
