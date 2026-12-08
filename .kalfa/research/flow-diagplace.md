---
summary: What is the smallest change to the @kalfa/diagnostics Place and Reported shapes that gives a typed fabsh line a span with an end, flows handed over as data a path, one diagnostic several labeled places, and a fix marked safe or not, from SARIF 2.1.0, LSP 3.17, rustc's JSON diagnostics, ESLint fixes and the JSON Pointer family.
---

# Places in diagnostics: spans, a path in flow data, related places and fixes

The question: what is the smallest change to `@kalfa/diagnostics` that gives (1) a typed fabsh line a span with an end,
(2) a flow handed over as data a place that is a path, (3) one diagnostic several labeled places, and (4) a fix an
agent may or may not apply unread, while the settled "a line typed into fabsh, with a column" stays true? Every new
spelling below is a placeholder. The settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Earlier files in
this folder are cited by file name.

## Answer first

Four small additions, in this order. Every diagnostic that is valid today stays valid.

1. **An end on a range.** Add `endLine` and `endColumn` (placeholders) next to `line` and `column`. The end is
   exclusive. An empty range is an insertion point. SARIF, LSP and rustc all agree on both.
2. **Two new kinds of place.** `typed` (placeholder): a line typed into fabsh, with `line`, `column` and the new end.
   This is the settled place, and it holds no text. `data` (placeholder): a JSON Pointer into flow data, plus an
   optional hash of the document it points into.
3. **Labels.** One optional `label` for the primary place and an optional list `related` of `{ place, label }`.
   The number a reader sees is the position in that list. No ids, no links in text.
4. **Fixes, by structure and not by a flag.** An optional `fix` (at most one, safe to apply) and an optional `suggest`
   (a list, check before applying, and two or more means choose one). Each is a sentence plus edits, an edit being
   a range and a replacement. "Safe" gets one checkable meaning: applying it leaves the flow data's hash unchanged.

What it costs, mine and not measured: 5 pieces, about 620 lines with tests and docs, about 17 agent hours. Pieces 1
and 2 (what the settled place needs) are about 320 lines and 9 hours. `flow-parsing.md` P8 said "about 60 lines"; that
counted the two kinds without the property tests this package writes for every kind (a generator and a list of
breaks each, `kalfa/diagnostics/src/Diagnostic.test-support.ts`).

How sure: 70% for the whole set. Per piece: end 80%, `typed` 85%, `data` 75%, labels 75%, fixes 60%.

Four things I found that you may not expect.

- **Safe fixes will be rare.** If "safe" means "same flow data afterward", only warnings and style can have one,
  since an error has no flow data to keep. Most fixes will be `suggest`. The shape still needs both.
- **Adding kinds breaks two callers.** `Place.match` is exhaustive. It is used in `kalfa/config/src/internal/check.ts`
  and `kalfa/config/src/internal/error.ts`. Both stop compiling until they handle the new kinds.
- **`carry` would drop the new fields.** It copies exactly `message`, `place` and `hint`
  (`kalfa/diagnostics/src/Diagnostic.ts`, `carry`). A typed error would lose its labels and fixes without a word.
- **The three units of a column differ on one emoji.** I ran it: the same spot is column 46 in UTF-16 units, 45 in code
  points and 48 in UTF-8 bytes. So the unit must be written down, once.

## Ranked lessons

1. **steal: a range is a start and an end, the end is exclusive, and an empty range is an insertion point.** LSP says
   "the end position is exclusive" and an insert is a range where start equals end
   ([LSP 3.17, Range and TextEdit](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/)).
   rustc's JSON has `column_end` as "1-based, exclusive"
   ([rustc JSON output](https://doc.rust-lang.org/rustc/json.html)). SARIF says a region "does not include the
   character specified by endColumn" and calls a zero-length region an insertion point
   ([SARIF 2.1.0, 3.30.2](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html)). Three independent
   specs, one rule. Python's `end_offset` is "where the error occurred finishes" and does not say whether the last
   character is in, so do not copy that wording
   ([Python, SyntaxError](https://docs.python.org/3/library/exceptions.html#SyntaxError)). A parser that inserts a
   missing token (`flow-parsing.md`) needs the empty range.

2. **avoid: SARIF's two ways to say one range, and its defaults.** A region may be line and column or offset and
   length, and a binary form too. Missing parts default: `startColumn` to 1, `endLine` to `startLine`, and
   `{ "startLine": 2 }` means the whole line (SARIF 3.30.2). Two spellings for one range break "compare two authors'
   output" ([flow-spec.md](flow-spec.md) P4). Our rule: one form, no defaults, and one canonical way to write a
   one-line range (omit `endLine`; the schema refuses an `endLine` equal to `line`).

3. **steal: a place in JSON is a JSON Pointer string.** RFC 6901 gives the syntax, `""` for the whole document and
   `~0`, `~1` for `~` and `/`
   ([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901)). JSON Schema's own error output names the failing data by a
   pointer in `instanceLocation`
   ([JSON Schema 2020-12 core, 12.3](https://json-schema.org/draft/2020-12/json-schema-core)). SARIF's own example
   for a JSON file uses pointers like `/orders/0/productIds/1` as a logical location (SARIF 3.33). A pointer also goes
   straight into a JSON Patch path ([RFC 6902](https://www.rfc-editor.org/rfc/rfc6902)). One string compares by
   equality in a conformance corpus.

4. **open: pointer string or array of keys.** Standard Schema's issue `path` is `ReadonlyArray<PropertyKey | PathSegment>`
   ([Standard Schema spec source](https://github.com/standard-schema/standard-schema/blob/main/packages/spec/src/index.ts)),
   and effect 4.2.1's `SchemaIssue.Pointer` holds `path: ReadonlyArray<PropertyKey>` (read from the repo's installed
   copy). An array keeps the number `0` apart from the key `"0"`; a pointer does not, and needs the document to
   tell them apart. I pick the string for other host languages and for equality, and a 5-line converter covers the
   Effect side. 70%.

5. **steal: one primary place with a label that makes sense alone, plus secondary labeled places.** rustc's guide wants
   a primary label "enough text to describe the problem" that still makes sense "if it were the only thing being
   displayed", and prefers "secondary labels in the main diagnostic" over sub-diagnostics when the order of the
   explanation can be free ([rustc dev guide, Diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html)).
   rustc's JSON marks one span `is_primary` and gives each a `label`. LSP's `relatedInformation` is `{ location, message }`
   (LSP 3.17, Diagnostic) and SARIF's `relatedLocations` is a list of locations with messages
   (SARIF 3.27.22). All three match "labels with places" in [flow-usability.md](flow-usability.md) P5.

6. **avoid: SARIF's way of tying a label to a message.** A location gets an integer `id` and the message holds a
   Markdown link `[declared here](0)` (SARIF 3.28.2 and 3.11.6). That is two things to keep in step and a link grammar
   inside a message. The number a reader sees can simply be the position in the list. It needs no color
   ([flow-usability.md](flow-usability.md) P5 rule 2).

7. **steal: safe or not is a property the producer states, and the guide says "be conservative".** rustc marks every
   suggestion with one of four levels and says "Be conservative when choosing the level"
   ([rustc dev guide, Suggestions](https://rustc-dev-guide.rust-lang.org/diagnostics.html)). The source says a
   machine-applicable one is "definitely what the user intended, or maintains the exact meaning of the code"
   ([rustc_lint_defs, Applicability](https://github.com/rust-lang/rust/blob/master/compiler/rustc_lint_defs/src/lib.rs)).
   **avoid:** SARIF has no such flag. A `fix` is a description and edits (3.55 to 3.57), and I searched the whole text
   for "applicab": the only hits are about rules and a `notApplicable` result kind. LSP's `isPreferred` says which
   action is the best one, not which is safe, and `needsConfirmation` on a change annotation is its nearest thing
   (LSP 3.17, CodeAction and ChangeAnnotation).

8. **steal: put the flag in the structure.** ESLint has `fix` (one per message, must not "change the runtime
   behavior", applied by `--fix`) and `suggest` (a list, never auto-applied, each with a description)
   ([ESLint, custom rules](https://eslint.org/docs/latest/extend/custom-rules)). Two safe fixes on one message cannot
   be written, and "choose one" is just a list of two. rustc's one list plus an enum can hold three conflicting
   "safe" fixes. Our three words in [flow-usability.md](flow-usability.md) P5 rule 7 fall out: `fix` is safe to apply,
   one `suggest` is check before applying, two are choose one, and none is shape only
   ([flow-shells.md](flow-shells.md) P1).

9. **steal: edits are in the coordinates of the text that was checked, and never overlap.** LSP: ranges "refer to
   positions in the document they are computed on", "must never overlap", and inserts at one point keep array order
   (LSP 3.17, TextEdit). ESLint runs again after fixes, up to 10 times, and applies only one of two conflicting fixes
   (ESLint custom rules). So a consumer applies a batch at once, from the end backward, or re-checks after each edit.

10. **open: the unit of a column.** rustc's JSON says offsets are "Unicode Scalar Values" (rustc JSON output). LSP is
    zero-based and UTF-16 by default and negotiates UTF-8 or UTF-32 (LSP 3.17, Position). SARIF makes each run declare
    `columnKind` as UTF-16 units or code points and tells a consumer to recompute (SARIF 3.14.27). A one-language tool
    can pick one; three friends in maybe three languages cannot negotiate. I would fix **code points**, one-based,
    in the place (Python strings and Rust's `char` count code points too; general knowledge, not read for this file), and keep UTF-16 offsets inside the parser as
    [flow-parsing.md](flow-parsing.md) P8 has them. 65%. Also LSP counts from 0 and every compiler prints from 1,
    so an editor bridge must add or subtract one.

11. **steal: compare code, severity and start; leave ends, labels and fixes out of the test claim.** rustc's own UI tests
    attach an expected error to a source line with `//~ ERROR ...` and never to a column
    ([rustc dev guide, UI tests](https://rustc-dev-guide.rust-lang.org/tests/ui.html)), and they replace line and
    column numbers in paths it does not control (the standard library's) with `LL:COL`. Ends are where two correct recovering parsers differ.
    This answers the open end in [flow-spec.md](flow-spec.md) P4.

12. **avoid: the rest of a SARIF result.** It carries `fingerprints`, `partialFingerprints`, `baselineState`,
    `suppressions`, `rank`, `occurrenceCount`, `codeFlows`, `graphs`, `stacks`, `webRequest`, `attachments`,
    `workItemUris`, `hostedViewerUri` and `provenance` (SARIF 3.27), plus run-level tables that locations point into by
    index (`artifacts`, `logicalLocations`). Its logical location is a list of alternative names with about 20 `kind`
    strings (3.33). We have a ledger for identity and history. Copy none of it now.

## What each source area says

### SARIF 2.1.0

Read raw (a converted HTML; sections 3.14.27, 3.27.22 and 3.27.30, 3.28, 3.30, 3.33, 3.55 to 3.57, plus the result
field list). Facts that matter:

- A `location` is a physical location, a logical location, both, or in rare cases neither with a message (3.28.1).
  `relatedLocations` is "a location relevant to understanding the result" (3.27.22).
- A region is text (lines and columns, or `charOffset` and `charLength`) or binary (`byteOffset`). Lines and columns
  count from 1. The end is exclusive. A multi-line region "SHALL include the newline sequences of all but the last line".
- The unit of a column is a per-run property, `columnKind`, `utf16CodeUnits` or `unicodeCodePoints` (3.14.27).
- A fix is `description` plus `artifactChanges`, each a file and `replacements` of `deletedRegion` and
  `insertedContent` (3.55 to 3.57). All deleted regions are "in the unmodified artifact". It has no safety flag.
- A message may hold embedded links to location ids (3.11.6).

### LSP 3.17

Read raw (converted HTML; `Position`, `Range`, `TextEdit`, `Diagnostic`, `DiagnosticRelatedInformation`, `CodeAction`).

- A diagnostic holds `range`, `severity`, `code`, `source`, `message`, `tags`, `relatedInformation` and `data`. It holds
  no fix. Fixes come later, from a separate `textDocument/codeAction` request that gets the diagnostics back and may
  use `data` to find its way. That suits an editor that publishes first and asks later. Our agent gets one reply and
  has one round, so the fix rides in the reply ([flow-usability.md](flow-usability.md) P5).
- `isPreferred` marks the best of several actions. `disabled.reason` says why an action cannot run now. Neither
  says "safe to apply unread".

### rustc

Read raw (the JSON chapter, the diagnostics chapter, the UI test chapter, and the `Applicability` source comment).

- A span has bytes, lines, columns, `is_primary`, `text`, a `label`, `suggested_replacement` and
  `suggestion_applicability`. The suggestion rides on the span it replaces.
- Sub-diagnostics are `note` and `help` children, "not nested", used when "the order of the explanation might not
  correspond with the order of the code". That is the distinction between labels (order of code) and a trace
  (order of explanation) that [flow-patterns.md](flow-patterns.md) lesson 7 needs.
- Suggestions "should not be a question". "Did you mean" is out. Matches [flow-usability.md](flow-usability.md) P5
  rule 7.

### ESLint

Read raw (the custom rules page). Section "Applying Fixes" and "Providing Suggestions". The split into `fix` and
`suggest` is the only source I read that makes the safe and unsafe classes two fields.

### JSON Pointer, JSON Patch, JSON Schema output, Standard Schema, Effect

RFC 6901 and 6902 read raw. JSON Schema core's output section read through a text conversion. Standard Schema's
source read raw. One thing the JSON Schema output adds: two pointers, one into the data (`instanceLocation`) and one into
the schema (`keywordLocation`). Our analogue is the primary place plus a related place that points at the
declaration.

### The repo today

`kalfa/diagnostics/docs/reference/Diagnostic.md` and `src/Diagnostic.ts`, read whole.

- `Place` has four kinds. `repo` and `home` carry `path` and optional `line` and `column`. A column needs a line.
  Nothing says what unit a column is in.
- `Reported` has five required fields. `carry` copies three. `formatPlace` prints `path:line:col`.
- The glossary lists "span" among the words to avoid for Place, and "fix" and "suggestion" among the words to avoid
  for Hint. Both lists need a note, since we add an end and a `fix`. I keep the word "place" and keep "span" in the
  parser, where [flow-parsing.md](flow-parsing.md) uses it.
- The CLI prints one line per diagnostic and escapes control, format and surrogate characters in it
  (`kalfa/cli/src/internal/print.ts`). It has no JSON output yet. The underlined multi-line view needs the text, which
  only fabsh holds, so that renderer belongs to `@kalfa/flow`, not to `@kalfa/diagnostics`
  ([0088](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0088-a-diagnostics-place-says-what-kind-of-place-it-is.md)
  says printing stays in the CLI).

## A trace that tries to break it

All spellings are placeholders. Columns were computed by script on the exact strings, not by eye.

**Example 1. Three marks, one suggestion** (the line from `flow-types.md` (d)):

```
build --ticket 7 as b | ci.check as c { red -> b.fix }
```

```json
{
  "code": "flow/route-does-not-fit",
  "severity": "error",
  "message": "`c.red` gives no `notes`, and `b.fix` needs them",
  "place": { "_tag": "typed", "line": 1, "column": 41, "endColumn": 53 },
  "label": "the route sends no `notes`",
  "related": [
    { "place": { "_tag": "typed", "line": 1, "column": 25, "endColumn": 33 }, "label": "`c` is `ci.check`; `red` gives { head, failed }" },
    { "place": { "_tag": "typed", "line": 1, "column": 1, "endColumn": 6 }, "label": "`b` is `build`; `fix` needs { head, notes }" }
  ],
  "hint": "send notes on the route",
  "suggest": [
    {
      "text": "send a note on the route",
      "edits": [{ "place": { "_tag": "typed", "line": 1, "column": 53, "endColumn": 53 }, "replacement": " { notes: [\"CI is red\"] }" }]
    }
  ]
}
```

fabsh's own renderer, which holds the line, draws it. The numbers are array order: the primary first, then `related`.
The number comes from the author, not from the column.

```
  build --ticket 7 as b | ci.check as c { red -> b.fix }
  -----                   --------        ^^^^^^^^^^^^
  (3)                     (2)             (1)
  (1) the route sends no `notes`
  (2) `c` is `ci.check`; `red` gives { head, failed }
  (3) `b` is `build`; `fix` needs { head, notes }
check before applying: send a note on the route
```

The edit has an empty range at column 53, so it inserts after `b.fix`. It is a `suggest`, not a `fix`, because the
note text is invented. The message `formatPlace` prints stays `line 1, column 41` (start only, as `file:line:col` is
today).

**Example 2. A safe fix** (a warning, so flow data exists). Line:
`... { changes -> b.fix, } | ...`, comma at column 62.

```json
{
  "code": "fabsh/trailing-comma",
  "severity": "warning",
  "message": "a comma before `}` does nothing",
  "place": { "_tag": "typed", "line": 1, "column": 62, "endColumn": 63 },
  "hint": "remove the comma",
  "fix": { "text": "remove the comma", "edits": [{ "place": { "_tag": "typed", "line": 1, "column": 62, "endColumn": 63 }, "replacement": "" }] }
}
```

It is safe by the rule in proposal 6: lowering the line before and after the edit gives the same flow data hash.

**Example 3. Flow data handed over by an agent.**

```json
{
  "code": "flow/route-does-not-fit",
  "severity": "error",
  "message": "`c.red` gives no `notes`, and `b.fix` needs them",
  "place": { "_tag": "data", "pointer": "/routes/1/to/0", "document": "sha256:9a07..." },
  "label": "the route sends no `notes`",
  "related": [{ "place": { "_tag": "data", "pointer": "/steps/c" }, "label": "`c` is `ci.check`" }],
  "hint": "send notes on the route"
}
```

No `suggest`: a data edit needs JSON Patch operations, not text edits, and I leave that for later (proposal 5).
The flow data's own shape (`/steps`, `/routes`) is a placeholder from [flow-gates.md](flow-gates.md).

**Over time, with the awkward cases.** The agent sends this line (97 characters):

```
build --ticket 7 as b | review.check as r1 { chnages -> b.fix, } | ci.check as c { red -> b.fix }
```

| Step | What happens | What it shows |
| --- | --- | --- |
| 1 | Reply: warning `trailing-comma` at 1:62 with a `fix` (delete). Error `unknown-case` at 1:46 to 53 with one `suggest` (`changes`). Error `route-does-not-fit` at 1:84 to 96 with one `suggest` (insert at 1:96). | Three diagnostics, three non-overlapping edit ranges. |
| 2 | The agent applies all three edits at once, last position first. | Gives `... { changes -> b.fix } | ... { red -> b.fix { notes: ["CI is red"] } }`. Coordinates of the checked text, applied back to front, work. |
| 3 | Instead the agent applies the comma fix first, then the insertion at its original column 96. | The note lands one character early: `b.fix  { notes: [...] }}`. A stale coordinate is a wrong edit, not an error. Rule: apply a reply's edits as one batch, or re-check after each (ESLint's passes). |
| 4 | The agent resends the fixed line. | `red -> b.fix` is now at column 83, not 84. Same mistake, new column. So a typed place is a view, never an identity. A stored record names a pointer plus `document`, never a typed column. |
| 5 | The agent sends the same line twice. | Same reply both times. The checker is a pure function of the text, so nothing is stateful here. |
| 6 | A string holds an emoji before the error: `build --ticket "🚀 7" as b \| ...`. | The same spot is column 46 (UTF-16 units), 45 (code points), 48 (bytes). I ran this in Node 26.13.0. The doc must say code points. |
| 7 | Someone adds a space before `{` in the corpus. | Every column in that case moves. The conformance corpus claims code, severity and place start. If it claimed ends, an unrelated whitespace edit would break every case: another reason to keep ends out of the claim (lesson 11). |
| 8 | A producer marks a fix `fix` that, once applied, makes a new error. | The rule in proposal 6 catches it in a corpus law: apply, re-check, compare hashes. The corpus fails, so the code must move its fix to `suggest`. |

What step 3 breaks in the first draft: I first thought the fix needed a version field like LSP's versioned document
identifier. It does not, because the reply is for the text just sent. The editor case needs the analysis version
from `flow-interactive.md` P1, which already exists.

## Proposals for our language

Every spelling is a placeholder. Costs are mine: files, lines with tests and docs, agent hours.

**1. Ranges get an end.** Fields `endLine` and `endColumn` on `repo`, `home` and the new `typed`. Rules, all refused by
the schema:

- the end is exclusive, and an empty range (`endColumn` equal to `column` on one line) is an insertion point;
- `endColumn` needs `column`;
- `endLine`, when present, is greater than `line` and needs `endColumn`; a one-line range omits `endLine`;
- on one line, `endColumn` is at least `column`;
- lines and columns count from 1, and a column counts Unicode code points (placeholder wording for the doc).

About 4 files (`Diagnostic.ts`, its test, its test-support generators, `Diagnostic.md`), 110 lines, 3 hours. 80%.
**Agrees** with [flow-parsing.md](flow-parsing.md) P8 on exclusive ends. **Conflicts** with it on the unit: P8 says UTF-16
offsets. I keep UTF-16 inside the parser's tree and convert once at the edge, about 10 lines. **Answers** its open
non-BMP question, with 65% confidence.

**2. A `typed` kind.** Fields `line`, `column`, `endLine`, `endColumn`, all optional as in `repo`. No `line` means the
whole text typed. `line` counts inside the one text that was sent, not a history number. It holds no text, no file name
and no session id. The text may hold a secret, so the reader holds the text. The name is generic on purpose:
"Diagnostics should serve every diagnostic need of the ecosystem" (settled notes), so a friend's shell uses it too.
`formatPlace` prints `line 1, column 41`, start only. About 90 lines including the two `Place.match` callers in
`kalfa/config`, 3 hours. 85%. **Agrees** with the settled ruling and with [flow-types.md](flow-types.md) (d) and
[flow-shells.md](flow-shells.md) P1 (`line 1, column 18`). **Costs**: a stored diagnostic with a `typed` place cannot be
underlined later, since the text is gone. That is by design.

**3. A `data` kind.** `pointer` (RFC 6901, placeholder field name) and optional `document` (a flow data hash, an opaque
word with no whitespace). The pointer refuses a bad `~` escape and the same hidden characters a flag name refuses
(control, format, lone surrogate). `""` is the whole document. `formatPlace` prints `flow data /routes/1/to/0`, or
`flow data (whole)`, and never the `document` (short form hides hashes,
[flow-usability.md](flow-usability.md) P5 rule 6). About 120 lines, 3 hours. 75%. **Agrees** with
[flow-parsing.md](flow-parsing.md) P8 ("another that holds a path in flow data"). **Touches** C57 in
[flow-language-index.md](flow-language-index.md): a pointer is positional (`/routes/1`). That does not break "nothing
goes by position", because a diagnostic points into the one document the checker was given. Rule: never store a
pointer without `document`. If flow data keys steps by their `as` name, step pointers are name-based for free; that is
for [flow-spec.md](flow-spec.md) to settle.

**4. Labels.** `label?: string` on the diagnostic (the primary place's) and `related?: ReadonlyArray<{ place, label }>`.
Text is "not blank", like `message`. A related place may be any kind, and the renderer draws only those it can (a
`repo` place from another file prints as its own line). The `carry` function must copy the new fields (a test for it),
and `Fields` follows from the schema. `report`'s span attribute stays the place kind only. About 100 lines, 3 hours.
75%. **Agrees** with [flow-usability.md](flow-usability.md) P5 rules 2 and 8 and [flow-types.md](flow-types.md) (d).
**Conflicts mildly** with flow-types (d), whose sketch has three unlabeled marks; ours numbers each. **Extends**
[flow-patterns.md](flow-patterns.md) lesson 7: its ordered `trace` can reuse `{ text, place? }`, and I would write
one shared element type, with `place` required in `related` and optional in `trace`. The trace itself stays that file's
ticket.

**5. Fixes.** `fix?: Fix` and `suggest?: ReadonlyArray<Fix>` (non-empty when present), where
`Fix = { text, edits }` and an edit is `{ place, replacement }` (SARIF says `insertedContent`, rustc
`suggested_replacement`, LSP `newText`). Schema rules, in the order the package already writes them:

- `text` is a statement, "not a question" (rustc);
- `edits` is non-empty; each `place` has a full range (start and end both given); all edits of one fix are in the same
  place kind and the same path;
- edits are sorted by start and never overlap; two inserts at one point keep array order (LSP);
- edits are in the coordinates of the text that was checked, and the doc says so;
- a replacement is built from the grammar and the declarations, never from a value the author typed (a value may be
  private; the CLI already escapes printed text for this reason).

v1 has text edits only. A data fix would use JSON Patch operations ([RFC 6902](https://www.rfc-editor.org/rfc/rfc6902)),
and I would add it when a case needs it. The `hint` stays required text, and a fix repeats it; I accept the repeat.
About 200 lines, 5 hours. 60%, the least sure piece. **Agrees** with [flow-usability.md](flow-usability.md) P5 rule 7 and
[flow-types.md](flow-types.md) (d), and **moves** the flag from words in the hint to structure: the printer writes
"safe to apply", "check before applying" or "choose one" from which field holds the fix. **Agrees** with
[flow-shells.md](flow-shells.md) P1, whose "shape only, not applied" is a hint with neither field. **Order of work:**
write the shape and build `suggest` first, and build `fix` when the first safe case exists. Adding an optional field
later does not break anyone.

**6. What "safe" means, and the law that holds it.** A `fix` is allowed only on a diagnostic whose line lowered to flow
data, and applying it must leave that data's hash unchanged (the hash over a normal form that D16 pins). That is
rustc's "maintains the exact meaning of the code", and it drops the half we cannot test, "definitely what the user
intended". A corpus law then runs for every code with a fix: apply it, re-check, require the same hash and no new
diagnostic. The checker may also run that loop before it emits a `fix` (about 65 microseconds a line, measured in
[flow-parsing.md](flow-parsing.md)). About 40 lines in `@kalfa/flow`, 2 hours. 70%. Cost to say aloud: no error can have
a `fix`, only warnings, style and old spellings. The recovery rule that inserts a "missing token"
([flow-parsing.md](flow-parsing.md)) therefore produces a `suggest`.

**7. What the conformance claim compares.** `code`, `severity`, the place's `_tag`, and its start (line and column, or
the pointer). Ends, labels and fixes are never in the claim. **Agrees** with D112 and [flow-spec.md](flow-spec.md) P4
and **settles its open question**: ends do not join the claim. A second implementation may still be asked to give
the same labels in a separate, softer tier.

**8. One place per diagnostic, as the author wrote it.** A checker given text reports `typed` places. One given data
reports `data` places. The front end turns a data place into a typed one with the source map
([flow-parsing.md](flow-parsing.md) P9 and [flow-interactive.md](flow-interactive.md) P1), and drops the pointer.
**Conflicts** with [flow-migratememory.md](flow-migratememory.md) P3, whose refusal list carries "a path in flow data
plus the span when text exists", and with "the checker reports against the path; the front end adds the span"
([flow-parsing.md](flow-parsing.md) lesson 12). Why I differ: an agent that wrote text cannot use a pointer into data it
never saw, and a stored record has no text to point at. If both are wanted, add an optional second place later. 60%.
**Open.**

**9. A `record` kind later.** [flow-provenance.md](flow-provenance.md) P4 wants a place that is a record entry (a
stream and a revision) for `flow/replay-drift`. It is the same pattern as `data`: a kind, two fields, about 80 lines.
Build it when the drift check is built. **Agrees** with that file and with C62.

**10. Order and size.** Three pull requests: (a) ends, `typed`, `data`, with the two `kalfa/config` callers; (b) `label`,
`related` and the `carry` fix; (c) `suggest`, then `fix`. Each is a minor release of `@kalfa/diagnostics` (version
0.1.1 today) with a changeset. Update the glossary: Place gets "range" and loses nothing, Hint gets a pointer to Fix, and
a new entry says what a Fix is. Amend decision 0088, which says four kinds.

## What this cannot tell us

- **Whether agents do better with edits than with a hint sentence.** No source I read tests that. The only evidence in
  our files is that Sonnet fixed `expected an answer name; found }` from a column and the text alone
  ([flow-parsing.md](flow-parsing.md)). The `fix` and `suggest` pieces rest on rustc, ESLint and LSP practice for
  editors and linters, not on agents.
- **How often a safe fix exists.** "Rare" is my judgment from the same-hash rule. I did not count real cases.
- **Whether code points beat UTF-16 for real flows.** I ran one emoji line. I did not measure how often lines hold
  non-BMP characters.
- **Costs.** Lines and hours are my estimates, not measured. Nothing was written, type-checked or run in the repo. The
  schema rules above were not compiled.
- **How a person reads the numbered marks.** That is the first-contact trial in [flow-usability.md](flow-usability.md).
- **Whether a pointer or an array is better for the Effect side.** I chose by reasoning, not by trying both.
- **GitHub code scanning's SARIF subset.** If we ever export SARIF, what GitHub accepts may decide mapping details. Not read.

### Sources not read, or read only through a conversion

Read raw (the file itself fetched with `curl`; HTML turned to text by a script, which garbled the section sign and
may have dropped formatting): SARIF 2.1.0 (about 21,000 lines of text; I read the sections named above, not the whole),
LSP 3.17 (the sections named above; not `WorkspaceEdit` in full, not code action resolve, not `publishDiagnostics`
versioning), JSON Schema 2020-12 core (the output section only), Python's exceptions page (the `SyntaxError` part).

Read raw as source or Markdown from the default branch, which can change: rustc's `json.md`, the rustc dev guide's
diagnostics and UI test chapters, `rustc_lint_defs/src/lib.rs` (the `Applicability` comment), ESLint's
`custom-rules.md`, Standard Schema's `index.ts`, RFC 6901 and RFC 6902 (headers, syntax and examples; I did not read
the error-handling parts of RFC 6902).

Read in the repo: `kalfa/diagnostics` docs and source, `kalfa/config` and `kalfa/cli` callers (by search), decision
0088, effect 4.2.1's `SchemaIssue.d.ts`. I read the settled notes on 3494 only as far as a search for place and
diagnostic words found (their lines on diagnostics, the new place and the checker as a program), not the whole comment.
Earlier files were read by section (named in the text), not whole.

Not read at all: rustfix and cargo-fix docs (both fetch attempts returned 404, so "tools apply only
`MachineApplicable` automatically" rests on the source comment and the dev guide, not on rustfix), the
codespan-reporting, ariadne and miette docs (how libraries draw several labels), TypeScript's diagnostic and code-fix
types, Roslyn's, Clang's fix-it hints, Elm's JSON report, GCC's SARIF output, and CPython's source for `end_offset`.
A better-read survey would cover them.
