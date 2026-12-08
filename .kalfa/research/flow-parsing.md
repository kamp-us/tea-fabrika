---
summary: How fabsh should read a line, keep going after a mistake, and write a line back after a graph edit, from resilient LL parsing, tree-sitter, Roslyn and rust-analyzer trees, Pratt parsing, error-recovery research, the parsers of interactive shells and REPLs, and pretty printing.
---

# Parsing and error recovery for an interactive language

The question: how should fabsh's parser be built so one bad route does not hide the rest, a person gets a useful
message on every keystroke, an agent gets every mistake in one round, and a line can be written back after the graph
changes? Every spelling below is a placeholder. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431).

## Answer first

Write the parser by hand, as recursive descent that never fails. It returns a lossless tree plus a list of
diagnostics, always. Keep the tree flat and untyped, with a typed view on top whose fields are all optional. Recover
inside `{ }` blocks, using `,` `}` `|` `;` as the places to resume, and insert a missing token when one is
obviously absent. Record, at each failed check, the set of tokens the parser expected, and use that one set for the
message, for tab completion and for "this line is not finished yet". Reparse the whole line on every keystroke. Edit
a line by turning a graph edit into text edits on spans, so unchanged text stays byte for byte. Print a graph that has
no text with a small width-aware printer (group, indent, line).

Why this and not a generated parser: the grammar is tiny and needs two tokens of lookahead, so a generated GLR parser
buys nothing. What we lack today is control over errors, and 7 of 13 checker messages already fail on cause and fix
([flow-tryout2.md](flow-tryout2.md)). Control is what a hand-written parser gives.

What I measured: the prototype's parser (no recovery yet) takes 65 microseconds for the settled 114-character line
and 2.7 milliseconds for a 5,017-character script, on one laptop, warm. So incremental parsing and red-green trees
are not needed.

What I found in the prototype: on a line with four separate mistakes it reports one. On a line with a missing arg
value it points at the wrong word (see "A trace that tries to break it" below).

**Cost** (my estimate, not measured). About 9 files: lexer, tree, parser, habit table, lowering to flow data, printer,
text edits, completion hook, test corpus. About 1,200 lines of source and 1,000 lines of tests, about 28 agent hours.
Stage 1 (lexer, tree, parser with expected set, lowering, canonical printer) is about 650 lines and 14 hours.
**How sure:** 80% on the shape, 70% on edit-by-text-edits, 55% on repair-search hints (lesson 6), 60% on the width and
layout defaults.

## Ranked lessons

Ranked by how much each changes the design, then by how many sources reach it on their own.

1. **steal: the parse never fails. It returns a tree and a list of errors, together.** rust-analyzer's tree "represents
   it exactly" even for invalid input and keeps errors out of the tree
   ([syntax tree design](https://github.com/rust-lang/rust-analyzer/blob/master/docs/book/src/contributing/syntax.md),
   read raw). Roslyn exposes "a full syntax tree that is round-trippable to the source" for bad code
   ([syntax model](https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/work-with-syntax)). PowerShell's
   `ParseInput` returns the tree, the tokens and the errors in one call
   ([ParseInput](https://learn.microsoft.com/en-us/dotnet/api/system.management.automation.language.parser.parseinput)).
   Elvish's `Parse` returns a tree alongside its error value (a summarizing fetch's reading of
   [parse.go](https://raw.githubusercontent.com/elves/elvish/master/pkg/parse/parse.go), not a doc comment). Today's prototype
   throws on the first error. Cost: the whole design below.
2. **steal: the tree is lossless, and one rule says who owns a comment.** Roslyn: the tree holds "every piece of
   information found in the source text" and a token owns trivia after it "on the same line up to the next token";
   the rest goes to the next token
   ([syntax model](https://learn.microsoft.com/en-us/dotnet/csharp/roslyn-sdk/work-with-syntax)). rust-analyzer:
   "The original text can be recovered by concatenating the texts of all tokens in order." The lossless check is one
   test: parse, join the tokens, compare with the input (the shell Oils calls it `lossless-cat`; the blog post that
   names the idea is [here](https://www.oilshell.org/blog/2017/02/11.html)). Needed because `//` comments exist and
   because we edit lines (lesson 8).
3. **steal: resilient recursive descent with recovery sets and a fuel counter.** Every loop does one of three things:
   parse an item, skip a token into an error node, or break so a parent can recover. Recovery sets come from FOLLOW
   sets plus the ancestors' sets, and a counter "replenished every time the parser makes progress" stops a stuck
   parser ([resilient LL parsing tutorial](https://matklad.github.io/2023/05/21/resilient-ll-parsing-tutorial.html),
   read raw). The tutorial admits it is "descriptive, rather than prescriptive" and that choosing the sets is a
   judgment call ("I don't know the answer to this question"). For us the sets are small and fixed (proposal 3).
4. **steal: recover on bracket blocks, and keep brackets paired.** rust-analyzer reparses one `{}` block because "even
   for invalid code, curly braces are always paired correctly" (same page, read raw). tree-sitter's two recovery
   strategies are the same idea: pop back to an earlier state where the next token is valid and wrap what was popped
   in an error node, or wrap the one token in an error node and move on
   ([`parser.c`](https://github.com/tree-sitter/tree-sitter/blob/master/lib/src/parser.c), comment in
   `ts_parser__recover`, read raw). This is what keeps one bad route from hiding the other routes in a `{ }` block.
5. **steal: record what the parser expected, as a bitset, and use it three ways.** rustc keeps
   `expected_token_types` as a bitset because it is "very hot", and builds "expected one of ..." from it
   ([`token_type.rs`](https://github.com/rust-lang/rust/blob/master/compiler/rustc_parse/src/parser/token_type.rs),
   read raw). tree-sitter exposes the same idea as a lookahead iterator over a parse state
   ([`api.h`](https://github.com/tree-sitter/tree-sitter/blob/master/lib/include/tree_sitter/api.h), read raw). One
   set gives the message, tab completion and "incomplete". [flow-shells.md](flow-shells.md) already asks for this
   set; this says how.
6. **avoid: panic mode alone. open: a small repair search for hints.** Skipping input until something parses "often
   leads to a cascading chain of errors", and a repair search that reports minimum-cost fixes cut error locations from
   981,628 to 435,812 on 200,000 broken Java files, repairing 98.37% within 0.5 s, in "under 500 lines of Rust"
   ([Don't Panic! Better, Fewer, Syntax Errors for LR Parsers](https://arxiv.org/abs/1804.07133), read through a
   summarizing fetch of the HTML). Chevrotain's cheaper version has three moves, tried in order: insert one expected
   token, delete one unexpected token, skip to a resync point
   ([fault tolerance](https://chevrotain.io/docs/tutorial/step4_fault_tolerance.html)). We take the cheap moves for
   recovery. Whether to run a repair search to write the hint is open (proposal 6).
7. **steal: tell "incomplete" from "invalid".** Python's `codeop.compile_command` returns `None` for source that "is a
   prefix of valid Python code" ([codeop](https://docs.python.org/3/library/codeop.html)). Jupyter's
   `is_complete_reply` has four values: complete, incomplete, invalid, unknown
   ([messaging](https://jupyter-client.readthedocs.io/en/stable/messaging.html#code-completeness)). A shell that
   shows an error for `build --ticket 7 |` and then waits for the rest is wrong in a way a file parser never is.
8. **steal: change a line by editing its text on spans, and reprint only what changed.** recast "reprints only those
   parts of the syntax tree that you modify" and returns the input unchanged if nothing changed
   ([recast](https://github.com/benjamn/recast)). Roslyn says a tree "can be used as a way to construct and edit source
   text". Tree surgery is "possible, but annoying" on immutable trees (rust-analyzer, same page). So an edit is a list
   of `(span, replacement)` and a reparse.
9. **steal: a small width-aware printer for fragments that have no text yet.** The prettier-printer paper builds a
   printer from six operators (join, empty, text, line, nest, layout), then adds `group` so a document has a flat
   layout and a broken one, with the flat one chosen if it fits
   ([A prettier printer](https://homepages.inf.ed.ac.uk/wadler/papers/prettier/prettier.pdf), read as text, section 3).
   Prettier's builders are the same set plus `hardline` and `breakParent`, which "always break parent groups"
   ([commands](https://github.com/prettier/prettier/blob/main/commands.md)). A `//` comment needs exactly that, or it
   swallows the rest of a flattened line.
10. **avoid: a generated GLR parser as the source of truth. steal: its test corpus.** tree-sitter needs "a C/C++
    compiler" to test a grammar
    ([getting started](https://tree-sitter.github.io/tree-sitter/creating-parsers/1-getting-started.html)), and its
    error output is `ERROR` and `MISSING` nodes with no message, so the habit table and nearest-form messages would
    live outside it. Its test file (name, input, `---`, expected tree)
    ([writing tests](https://tree-sitter.github.io/tree-sitter/creating-parsers/5-writing-tests.html)) and
    rust-analyzer's `err/` folder of input plus expected tree plus numbered errors (113 files, listed through the
    [GitHub API](https://github.com/rust-lang/rust-analyzer/tree/master/crates/parser/test_data/parser/err)) are the
    right shape for our conformance cases ([flow-cwl.md](flow-cwl.md) P8).
11. **avoid: red-green trees and incremental reparse, for now.** Roslyn's two-tree scheme exists so re-parsing "only the
    portions of the tree that were affected" is cheap, and it costs "up to twice as many small objects"
    ([red-green trees](https://ericlippert.com/2012/06/08/red-green-trees/), through a summarizing fetch). rust-analyzer
    itself says "parsing from scratch seems to be fast enough" (same raw page). Our lines are short and I measured 65
    microseconds.
12. **open: how a checker that works on flow data points back at text.** The checker works on flow data (settled, since
    an agent may hand data over). Flow data is hashed and pinned, so it cannot hold spans. So the front end keeps a
    side table from a path in the flow data to a span, and a diagnostic carries the path first and the span second.
    This is my design, not a source's. The closest source idea is rustc's `ErrorGuaranteed`: a value that can be held
    only after an error was reported, so "an error code path leads to failure"
    ([diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics/error-guaranteed.html)). We use the same idea
    for lowering: flow data can come only from a tree with no error in it.

One more, folded into lesson 3. The tutorial says clear syntax messages matter "relatively lower" in a language
server, because the editor shows the red mark at once. That is true for editors and false for us: an agent reads the
message text and nothing else, and has one feedback round ([flow-usability.md](flow-usability.md) P5 and
[flow-tryout2.md](flow-tryout2.md)). Copy the tree and the recovery; do not copy the weight on messages.

## By source area

### Resilient LL parsing

- The tutorial's tree is one `Tree { kind, children }` shape with error kinds, because "it naturally accommodates
  errors anywhere". It builds the tree from a flat list of events (`Open`, `Close`, `Advance`) in a second pass, and
  `open_before` wraps an already-parsed node, which a Pratt loop needs. It calls the vector insertion "an O(N)
  operation worst-case" and does not mind.
- It says LL suits incomplete code: "Top-down (LL) parsing paradigm makes it harder to recognize valid small
  fragments, but naturally allows for incomplete large nodes", where a GLR parser does the reverse. A flow line is
  written left to right, so the half-typed thing is always the end. That fits.
- Resilience is not repair. Repair guesses what the user meant. Resilience keeps what was written. We want the
  second for the tree and a careful, flagged version of the first only for the hint.
- Read raw: [tutorial](https://matklad.github.io/2023/05/21/resilient-ll-parsing-tutorial.html).

### tree-sitter

- Error recovery lives in `ts_parser__recover` and is cost based: constants for a recovery (500), a missing tree
  (110), a skipped tree (100), a skipped line (30) and a skipped character (1)
  ([`error_costs.h`](https://github.com/tree-sitter/tree-sitter/blob/master/lib/src/error_costs.h), read raw). It
  runs several parse versions at once and keeps the cheap ones. That is GLR machinery we would carry for a grammar
  with no ambiguity.
- The docs I fetched do not describe error recovery at all (the grammar-writing and basic-parsing pages have no such
  section). Everything I know about it comes from the C source. A tree-sitter grammar for editor highlighting is
  still worth having later, tested against our corpus.
- `node-types.json` is a published description of every node, field and child with `required` and `multiple`
  ([static node types](https://tree-sitter.github.io/tree-sitter/using-parsers/6-static-node-types.html)). It is a
  model for the JSON Schema of our tree that the settled notes promise.

### Roslyn and rust-analyzer trees

- Both: a lossless tree with kinds, a typed view over it, and errors as missing tokens or skipped tokens. Roslyn
  inserts "a missing token" with an empty span and `IsMissing`, and attaches skipped tokens as trivia
  (`SkippedTokensTrivia`). rust-analyzer wraps extra input in an `ERROR` node and leaves absent required pieces out,
  so "All 'fields' are optional" in the typed view.
- Each node has a `Span` (without trivia) and a `FullSpan` (with it). We need both: the underline uses the first, an
  edit that deletes a step uses the second, so its comment goes with it.
- Red-green (green nodes know only widths, red nodes add parents and positions) is an answer to editing large files
  in memory. We have neither the size nor the need. See lesson 11.

### Pratt parsing

- Pratt parsing gives each operator a left and a right binding power and handles prefix, postfix and infix in one
  loop ([Simple but Powerful Pratt Parsing](https://matklad.github.io/2020/04/13/simple-but-powerful-pratt-parsing.html),
  through a summarizing fetch). The article says "these 40 lines _are_ the Pratt parsing algorithm". It does not
  cover errors or lossless trees.
- Our grammar has no arithmetic and, settled, no expression in a route. The operators `|`, `&`, `,`, `;` sit in
  separate places, so plain loops do it. Pratt matters only if we ever allow nesting such as `(a | b) & c`. Then add
  the loop; it is 40 lines. Today: skip it.

### Error recovery research

- CPCT+ ([paper](https://arxiv.org/abs/1804.07133)) is an LR method. It needs a parse table, which a hand-written
  parser does not have. The idea that carries over is the one the paper names: report the whole set of cheapest
  repairs and let the reader pick. It lists as threats that all numbers come from one Java grammar and from student
  code.
- Labeled failures for parsing expression grammars annotate a grammar with error labels and recovery expressions.
  Automatic labeling gave "acceptable recovery for at least 70% of files" after manual cleanup, and 41% to 76% with
  no manual work, on Titan, C, Pascal and Java
  ([paper](https://arxiv.org/abs/1905.02145), abstract only). Not our tool; it shows that automatic labeling alone is
  not enough.
- Lezer, the JavaScript parser system for editors, tries "ignoring the current token or skipping ahead" in parallel
  and keeps the better result
  ([guide](https://lezer.codemirror.net/docs/guide/), through a summarizing fetch). Closer to us in language
  (TypeScript) than tree-sitter, and a real alternative if hand-writing recovery fails the corpus.
- Chevrotain: in-rule insertion and deletion first, then repetition resync, then general resync, and a recovered
  node "may not have all its contents filled" (see lesson 6 link). Same shape as the typed view with optional
  fields.

### Interactive shells and REPLs

- Elvish's parser is hand-written recursive descent ("Internally, this package uses a handwritten recursive-descent
  parser"), continues after an error, and returns every error packed in one value.
- PowerShell has `ErrorStatementAst`, "a placeholder statement used when there are syntactic errors", with a
  `NestedAst` list of "valid ast parsed successfully within the extent" of the error
  ([ErrorStatementAst](https://learn.microsoft.com/en-us/dotnet/api/system.management.automation.language.errorstatementast)).
  That is the shape we want for a damaged route: keep the good pieces inside it.
- Nushell has an `Expr::Garbage` variant with no comment
  ([expr.rs](https://raw.githubusercontent.com/nushell/nushell/main/crates/nu-protocol/src/ast/expr.rs)).
- Oils moved from an AST to a "Lossless Syntax Tree", which is "not an AST" because it keeps irrelevant detail and
  "isn't a parse tree / concrete syntax tree either, because it has fewer nodes"
  ([post](https://www.oilshell.org/blog/2017/02/11.html)). The author wrote that formatting from it is possible and
  "hasn't written that code yet", so I found no shell that formats from its own tree (see "cannot tell").
- Python and Jupyter give the incomplete state (lesson 7).

### Pretty printing and printing back

- The paper's trick: `group x = flatten x <|> x`, and the printer picks the first layout whose first line fits the
  width. That is one choice per group, found in one left-to-right pass, so the printer is linear.
- Prettier keeps blank lines "the way they were" and says comments are placed "roughly where they were", and keeps
  an object multi-line if the source had a newline after the brace, which it calls "a workaround, not a feature"
  ([rationale](https://prettier.io/docs/rationale)). Lesson: a canonical printer that also respects layout in the
  input needs a stated rule for each such memory. We avoid it with edit-in-place (lesson 8).
- `@effect/printer` exists, but its latest tag (0.51.0) peers `effect ^3.22.1` (read from the
  [npm registry](https://registry.npmjs.org/@effect/printer)), and this repo builds on effect 4.2.x
  (`pnpm-workspace.yaml`). So write our own, about 100 lines.

### Spans and diagnostics

- LSP positions are zero-based line and character, counted in UTF-16 code units unless the client and server agree
  on another encoding in 3.17; a range's end is exclusive
  ([specification 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/),
  first 100,000 characters only). JavaScript strings are UTF-16, so offsets as the string sees them are the LSP
  default for free.
- A rustc diagnostic has a primary span, secondary labeled spans, and suggestions with an applicability level
  (`MachineApplicable`, `HasPlaceholders`, `MaybeIncorrect`, `Unspecified`), and asks authors to "be conservative when
  choosing the level"
  ([diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html)). That is the model for the hint flag in
  [flow-usability.md](flow-usability.md) P5 rule 7 (`safe to apply`, `check before applying`).
- Today's `@kalfa/diagnostics` Place has `line` and `column` from 1 and no end
  (`kalfa/diagnostics/docs/reference/Diagnostic.md`). Underlines and edits need an end, and numbered labels
  ([flow-usability.md](flow-usability.md) P5 rule 2) need several places on one diagnostic.

## A trace that tries to break it

The prototype parser ([parse.ts](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/fabsh/parse.ts),
no recovery) run on six bad lines, by me, on Node 26.13.0:

| Line, shortened | Real mistakes | Prototype reports |
| --- | --- | --- |
| `... { changes max -> b.fix, approved -> , stuck -> } \| ci.check as c { red b.fix }` | 4 | 1: "expected a number after `max`" |
| `review.check --by as r1 { ... }` (arg value missing) | 1 | "expected `\|`, `;` or the end of the line, found `r1`", pointing at `r1`, not at the empty value |
| `... as r1 { changes max 2 -> b.fix` (no closing brace) | 0 (unfinished) | "expected `}`, found the end of the line" as an error |
| `build --ticket 7 as b \| ` | 0 (unfinished) | "expected a program name, found the end of the line" as an error |
| `build --ticket 7 && review.check` | 1 (bash habit) | "expected `\|`, `;` or the end of the line, found `&`", cut at one `&` |
| `... ; deploy -> x` | 1 | "found `->`" with no hint what starts a statement |

Three things break the first draft of any design here.

1. **A word that is also a keyword.** `as` lexes as an ordinary word, so `--by as` takes `as` as the value. The
   message then lands one word late. Fix in the lexer table: reserved words ([flow-shells.md](flow-shells.md) P4
   already refuses them as program names) are not values unless quoted. Then the message is "`--by` needs a value;
   found `as`", at the right place.
2. **Unfinished is not wrong.** The second and third cases above are what someone types on the way to a good line.
   The interactive shell must say `incomplete` and wait. An agent that submits a whole line gets the same text as an
   error. So the parser reports one fact, "ran out of input here, after this open thing", and the caller decides.
3. **One damaged route must not make the others look unrouted.** If the parser drops `approved ->` and `stuck ->`,
   the checker would add two `unrouted answer` errors on top, both caused by the first problem. The rule: a damaged
   route still counts as a route for its case name, with a hole where the target was. Checks that need the hole are
   skipped; checks that do not (unknown answer name) still run.

What the proposed parser gives for line 1 of the table, as placeholder text, in one round:

```
error fabsh/missing-number col 69: `max` needs a number; found `->`           hint: max 2
error fabsh/missing-target col 96: `approved ->` needs a step.input or `done`; found `,`
error fabsh/missing-target col 107: `stuck ->` needs a step.input or `done`; found `}`
error fabsh/missing-arrow col 129: `red` needs `->` before its target; found `b`   hint: red -> b.fix
```

Four errors, no cascade, and the four route blocks around them still lower to routes, so semantic errors in clean
routes would show in the same round.

## Proposals for our language

All spellings are placeholders. Costs are files, lines and agent hours, mine.

1. **Hand-written resilient recursive descent in `@kalfa/flow`; a grammar sheet beside it; a corpus ties them.**
   One file for the lexer (about 120 lines), one for the parser (about 350), a grammar of about 10 lines of EBNF in
   the docs (the prototype's header is already that), and a corpus of about 60 cases (lesson 10) that both the
   parser and any later tree-sitter or other-language parser must pass. About 4 files, 600 lines with tests, 12
   agent hours. 80% sure. **Agrees** with [flow-shells.md](flow-shells.md) P2 ("the risk is the parser's recovery");
   this bounds that risk to one block at a time. **Agrees** with the settled "the language part imports nothing from
   the runner".
2. **A total lexer.** Never throws; a bad character is an `Error` token; an unterminated string is one `Error` token
   to the end, flagged `unterminated` so the parser can say "incomplete". Comments and spaces are trivia on tokens,
   by Roslyn's rule (a token owns trivia to the end of its line; the rest goes to the next token). About 120 lines.
   85% sure. **Changes** [flow-tryout2.md](flow-tryout2.md)'s remark that the prototype "does not read comments":
   the real lexer does, and columns include them.
3. **Recovery rules, as data.** The tree is a flat `Node { kind, children }` with tokens as leaves, plus `Error`
   (skipped tokens) and `missing` (zero-width, inserted) kinds. Recovery sets: inside a route block, `,` and `}`;
   inside a chain, `|`, `;` and `{`; at statement level, `;` and, as a recovery-only rule, a word at the start of a
   line at brace depth 0. A pre-pass pairs `{}` and `[]`, so a stray `}` is skipped as an `Error` token and never
   closes an outer block. Insert one missing token when the next token is in the FOLLOW set (`->`, a number after
   `max`, a target, a closing brace); otherwise skip one token into an `Error` node. A fuel counter stops a stuck
   loop. About 150 of the parser's lines. 70% sure on the sets, which the corpus will tune. **Open:** the
   newline-as-statement-end rule. The prototype says "a newline is a space"; with only `;` to resync on, a missing
   `;` in a script swallows the next line. This touches C3 in [flow-language-index.md](flow-language-index.md); I do
   not freeze it.
4. **The expected set.** The parser keeps a small bitset of token kinds, cleared on each advance and filled on each
   failed check, plus the name of the rule it is inside. The message, `complete(declarations, text, cursor)` and
   "incomplete" all read it, so they cannot disagree. Completion parses the text up to the cursor and reads the set at
   the end, with the innermost open node for context (which step is to the left of `as b {`). About 60 lines in the
   parser; the completion function is the 350 lines already costed in [flow-shells.md](flow-shells.md) P2.
   85% sure. **Agrees** with that file; adds the rule name, which the "nearest sheet form" messages need.
5. **Messages by rule and habit.** A table keyed by (rule being parsed, token found) gives the sheet form: in a route,
   "a route is `<answer> -> <step>.<input>`". A second table maps habit tokens (`&&`, `||`, `:` at column 1, `if`,
   `for`) to the replacement ([flow-shells.md](flow-shells.md) P1, [flow-tryout2.md](flow-tryout2.md) proposal 1).
   A habit token is skipped into an `Error` node and treated like `;`, so the rest still parses. About 80 lines and
   60 of tests. 80% sure. **Agrees** with D28 and generalizes it, as tryout2 asks. **Slight tension:**
   [flow-usability.md](flow-usability.md) P5 rule 4 bans the word "expected" for roles; syntax errors say "found X,
   needs Y" for tokens, and reserve `gives` and `needs` for types. Using "needs" in both places may be the simplest
   fix; the trial should decide.
6. **Repair-search hints (open, 55%).** On the first error only, try each token in the expected set as an insertion
   and each next token as a deletion, parse ahead a few tokens, and keep the cheapest that gets furthest. The result
   fills the `hint` line and carries a flag: one unique single-token repair is `check before applying`, never
   `safe to apply` ([rustc's rule](https://rustc-dev-guide.rust-lang.org/diagnostics.html): "be conservative"). By my
   arithmetic it costs about 20 reparses, 1.3 ms, on a 114-character line. Not measured with recovery in place. About
   100 lines, 4 agent hours. Do it after the corpus shows how many first-try hints are wrong. **Agrees** with
   [flow-tryout2.md](flow-tryout2.md) P2 (a fix in the hint), and with D9's hint safety.
7. **Errors in one round, warnings after.** Print every syntax error, then semantic errors only for nodes with no
   error inside (a `has_error` flag on each node, as tree-sitter has), in position order, one diagnostic per mistake.
   A route with a hole is "routed, damaged": no `unrouted-answer` for its case. Warnings wait until there are no
   errors. About 40 lines, plus the checker's cooperation. 75% sure. **Agrees** with D50 on warnings
   ([flow-tryout2.md](flow-tryout2.md) proposal 4) and with [flow-usability.md](flow-usability.md) P5 rule 8
   ("later routes that depend on it become holes, not new errors"). **Extends** both: semantic errors on clean
   routes show even when another route has a syntax error, so an agent fixes all of it in one round.
8. **Spans are UTF-16 offsets `[from, to)`. Line and column are derived.** Every node and token has `span` (no
   trivia) and `fullSpan`. The diagnostics package needs a new place kind for a typed line, as settled, with a start
   and an end and a line, and another that holds a path in flow data for lines that came as data, plus several
   labeled places per diagnostic (D9). State the encoding in the tree's JSON Schema, as LSP does. About 60 lines in
   `@kalfa/diagnostics` plus its tests. 75% sure. **Open:** whether a column counts UTF-16 units or code points for
   people; it only differs outside the basic plane.
9. **The source map.** Lowering returns flow data and a side table: path in the data (a step, a route, a name use)
   to span. The checker reports against the path; the front end adds the span. Flow data holds no span, so its hash
   does not change when someone adds a space. Lowering takes only a tree with no error in it; its type makes that
   unrepresentable otherwise. About 200 lines with tests. 70% sure. **Agrees** with the settled "the checker works
   on flow data, so the parser is a thin front end". **Touches** D16 (pin the flow data hash): the hash must be over a
   normal form. If route order is not meaning, sort routes before hashing, so two orders pin the same. Open, for the
   ticket.
10. **Printing back, in two ways.**
    - `edit(tree, graphEdit)` returns text edits. Each edit replaces the smallest node that changed (a route block,
      a step's args) with the printer's output for that node, and copies the neighbor's separator and indent. The rest
      is byte for byte. It refuses a tree with errors. Edits to try: add a route, remove a step with its own comments
      (use `fullSpan`), rename a step everywhere (the source map lists every use), set a cap `max 3`. About 200 lines
      and 200 of tests.
    - `print(flowData)` writes a line from a graph with no text: from an agent's data, from a TypeScript builder, for
      `describe` and `explain` ([flow-shells.md](flow-shells.md) P3). One spelling per graph element (settled: "one
      syntax, the most explicit one, with no shortcuts"), so the only choices left are step order and layout. Step
      order: first mention in a depth-first walk from the entry. Layout: `group` and `nest` so a route block is flat
      if it fits in 100 columns and one route per line if not; width is a placeholder. A line comment is followed by
      `breakParent`. About 200 lines and 200 of tests. 70% sure.
    - Properties to test, which is where the awkward cases are: `join(tokens) == text` for every corpus text (lossless);
      `lower(parse(print(g))) == g` for generated graphs (print is total, because names in flow data are the same
      brand the lexer accepts); `apply(edit(t, noop)) == text`; applying the same edit twice is the same as once;
      `lower(parse(apply(edit(t, op)))) == applyOp(lower(t), op)`; a `//` comment survives an edit to its neighbor;
      a route with a trailing comment stays flat only if the comment fits (it never does, so it breaks).
    - **Agrees** with [flow-agents.md](flow-agents.md)'s graph-as-data. **Conflicts with nothing.** The cost is
      higher if D16 forces canonical order, because then `print` must match the hash's order.
11. **Do not add: incremental parsing, a red tree, a second tree for the typed layer, Pratt, a generated parser.**
    Each has a sentence above on when to reconsider it. Reconsider incremental parsing when a script passes about
    500 KB (2.7 ms per 5 KB, linear, would be about 270 ms; my extrapolation, not a measure).
12. **Publish the tree's JSON Schema and the corpus.** The settled notes promise a JSON Schema for the syntax tree so
    "any language can write or read" it. Model it on `node-types.json`: kinds, fields, `required`, `multiple`. A
    parser in another language passes if its trees and diagnostic codes match the corpus. About 150 lines.
    **Agrees** with [flow-cwl.md](flow-cwl.md) P8; **differs in shape**: that file asks for one JSON file of cases for
    flow data and declarations. Syntax cases are text files with expected trees, so I suggest both: the JSON file
    after lowering, the text corpus before it.

### Build order

1. Lexer, tree and `join(tokens) == text` test, with 20 corpus texts. 3 hours.
2. Parser with fuel, expected set, recovery on blocks, and the four-error trace above as a test. 8 hours.
3. Lowering with the source map, plus the checker's "route with a hole" rule. 4 hours.
4. Printer and edits with the property tests. 8 hours.
5. Habit table and repair hints, after the first-contact trial in [flow-usability.md](flow-usability.md). 5 hours.

Stages 1 to 3 give the owner's first interactive line: highlight, one-round errors, completion, `incomplete`.

## What this cannot tell us

- **Whether the recovery sets are right.** Nobody has typed bad lines into a recovering fabsh parser. The sets are
  from the grammar and the tutorial's advice, tuned by nothing. The corpus is where they get tuned. The one number I
  have is the prototype's, with no recovery.
- **Speed with recovery on.** 65 microseconds and 2.7 milliseconds are from the prototype's regex lexer and a parser
  that throws on the first error, on one laptop, warm, Node 26.13.0, no controlled conditions. A recovering parser
  with a tree and an expected set will be slower. I would guess under 10 times; that is a guess.
- **Whether error messages from this parser help agents.** The 7 of 13 failing messages in
  [flow-tryout2.md](flow-tryout2.md) are the best evidence, and no model has run on the new messages.
- **Whether a person can read the printed form of a graph.** No source I read tests that.
- **Whether any shell formats from its own lossless tree.** Oils' author says he has not written that code. recast
  and Roslyn edit trees, but JavaScript and C#, not a shell or a flow language. The edit-by-text-edit design rests on
  recast's and Roslyn's reports, not on a flow-shaped example.
- **Newline rules, nesting with parentheses, escapes in strings, and non-BMP columns.** Each is named above as open.
- **Whether `@effect/printer` has an Effect 4 build.** I only read the npm `latest` tag, which peers Effect 3. A
  newer tag may exist.
- **Whether tree-sitter's lookahead iterator can list expected tokens after recovery.** `api.h` says the parse state
  of a missing node "does not necessarily include every symbol that could be recovered by inserting a missing node".
  I did not test it.

### Sources not read, or read only through a summary

Read raw (the page or file itself, by `curl` or a PDF-to-text tool): the rust-analyzer syntax page and test folder
listing, the resilient LL parsing tutorial, tree-sitter's `parser.c`, `error_costs.h` and `api.h`, rustc's
`token_type.rs`, and the prettier-printer paper (a PDF converted to text; I read sections 1 to 3 closely, not the
library listing at the end).

Read only through a summarizing fetch, which can drop or bend detail: Roslyn's syntax model page (long quotes came
back whole, so I trust it most), the red-green trees article, the Pratt article, the Don't Panic paper (HTML
version, first 100,000 of 128,772 characters, so its last 28,772 are unread, and the PDF would not convert), the
labeled failures paper (abstract only), the Lezer guide, Chevrotain's fault tolerance page (it says recovery is
"disabled" by default and also that `recoveryEnabled` defaults to true; I did not settle which), the Oils blog post,
the Oils parser architecture page (it does not use the word "lossless", so the lossless claim rests on the blog
post alone), Elvish's `parse.go`, PowerShell's pages, Nushell's `expr.rs` (one variant), Python's `codeop`,
Jupyter's messaging page, the LSP specification (first 100,000 of 406,823 characters), rustc's diagnostics and
`ErrorGuaranteed` pages (the second does not discuss cascades, so I used it only for the type idea), Prettier's
rationale and commands, recast's README, tree-sitter's test and static-node-types pages.

Not read at all: Roslyn's parser source, Lezer's source, tree-sitter's grammar DSL docs beyond one page, Burke-Fisher
and other classic repair papers, the Oppen printer paper, the "Strictly Pretty" family, ANTLR's recovery,
Python's PEG parser, TypeScript's parser, `gofmt`. A better-read survey would cover them.
