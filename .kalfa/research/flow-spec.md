---
summary: What the fabsh spec should hold (grammar, syntax tree, static rules, run rules, diagnostic codes) and how a conformance suite lets other host languages implement it, from the WebAssembly spec and its tests, CommonMark, test262, the JSON Schema test suite, SQLite's testing, Dhall, CEL, SCXML, Gherkin and the grammar notations (ABNF, EBNF, PEG).
---

# Specifying a small language properly

The question: how do small languages get specified so a second implementation in another host language can exist and
be checked? What should the fabsh spec hold, and what should its conformance suite look like? Every spelling below is a
placeholder. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). The running index is
[flow-language-index.md](flow-language-index.md).

## Answer first

Write the spec as five things, not one document: numbered rules in prose, a grammar in ABNF, JSON Schemas for the
syntax tree and the flow data, a registry of diagnostic codes, and a suite of conformance cases written as plain JSON.
Every rule has an id. Every case names the rule ids it tests. A script checks that no rule and no code is without a case.
A case that expects an error names the code, the severity and the place, never the message. Our own checker (`fabsh/check`,
already a program that takes text or flow data in and gives diagnostics out) is the runner's contract, so another language
needs no new protocol: it ships a program with the same declaration.

A host language makes separate claims: it reads text, it checks flow data, it checks with exact diagnostics, it runs the
step function. Cases that are not stable live in a `staging/` folder and count for no claim.

The spec is done when a second implementation passes, not when the text reads well. The cheapest second implementation
is an agent that gets only the spec and the cases and writes a checker in another language; each case it fails is a hole
in the spec. WebAssembly and SCXML use the same gate (two implementations before the standard).

**Cost** (my estimate, not measured). About 45 files: prose (about 700 lines), grammar (about 90), three generated
schemas, the code registry (exported from the code's own declarations), about 30 case files (about 400 cases, 5,600 lines
of JSON, mostly agent-written), a runner and a coverage script (about 330 lines with tests). About 50 to 60 agent hours.
Parse and check cases alone are about 60% of that, since run rules are still moving (index, rounds 8 to 10). The
second-implementation trial is 4 to 6 agent hours plus a model run I cannot price; try three cases first.
**How sure:** 80% on the layout and on comparing codes, not messages. 70% on ABNF. 60% on the four claims. 50% on totals.

## Ranked lessons

Ranked by how much each changes the design, then by how many sources reach it on their own.

1. **steal: examples in the spec are the tests, and every normative sentence has an id and a test.** CommonMark's
   side-by-side examples "are intended to double as conformance tests", run by a script against any program
   ([spec.txt](https://github.com/commonmark/commonmark-spec/blob/master/spec.txt); 655 examples in 0.31.2, my count).
   SCXML's manifest gives each assertion an id, a section, the sentence with its MUST, and links to tests marked
   `optional` or `manual` ([report plan](https://www.w3.org/Voice/2013/scxml-irp/), Appendix A). Only this makes "is every
   rule tested?" a question a script answers. Ours: rule ids, `rules` on each case, a coverage check (P2).
2. **steal: the text is normative, the tests bind in practice, the reference implementation is for clarity.** Dhall's tests
   "are not part of the standard per se", yet a failure has three causes: the implementation, an underspecified standard, or
   a bug in the tests ([tests README](https://github.com/dhall-lang/dhall-lang/blob/master/tests/README.md)).
   WebAssembly's interpreter is "written for clarity and simplicity, not speed"
   ([README](https://github.com/WebAssembly/spec/blob/main/interpreter/README.md)). Ours: the TypeScript package is the
   reference, never the authority.
3. **steal: a failing input is named by phase and kind, never by message text.** test262's `negative` is a phase (`parse`,
   `resolution`, `runtime`) and an error type ([INTERPRETING.md](https://github.com/tc39/test262/blob/main/INTERPRETING.md)).
   In WebAssembly the failure string "exists for documentation purposes" and its interpreter checks only a prefix
   ([README](https://github.com/WebAssembly/spec/blob/main/interpreter/README.md), Scripts). CEL matches a value, an error
   set or an unknown set ([simple.proto](https://github.com/cel-expr/cel-conformance/blob/main/proto/cel/expr/conformance/test/simple.proto)).
   toml-test passes an invalid case by a non-zero exit ([README](https://github.com/toml-lang/toml-test)). **avoid:**
   Gherkin's bad-input files compare the whole message, down to `expected: #EOF, #Language, ...`
   ([bad cases](https://github.com/cucumber/gherkin/tree/main/testdata/bad)). That works only because all its parsers come
   from one generated grammar ([gherkin.berp](https://github.com/cucumber/gherkin/blob/main/gherkin.berp)); a hand-written
   second implementation cannot match it. Ours: compare code, severity and place.
4. **steal: claims in levels.** JSON Schema has four output formats, and an implementation that offers a detailed one MUST
   also offer `flag`, a bare boolean ([2020-12 core, section 12](https://json-schema.org/draft/2020-12/json-schema-core)).
   CEL: "a file is the unit of granularity for selecting conformance tests, so tests of optional features should be
   segregated into separate files", then a matrix per runtime and section with skips counted
   ([conformance.md](https://github.com/cel-expr/cel-conformance/blob/main/doc/conformance.md)). Ours: P5.
5. **steal: case data that needs only a JSON parser, and a runner that talks to an implementation as a program.** The JSON
   Schema suite "is meant to be language agnostic and should require only a JSON parser"
   ([README](https://github.com/json-schema-org/JSON-Schema-Test-Suite)); Bowtie runs each implementation in a container
   through a protocol and reports which tests it fails ([docs](https://docs.bowtie.report/en/stable/), a summarizing
   fetch); toml-test runs a decoder that reads stdin and prints JSON; Gherkin's expected trees are ndjson next to each
   input ([testdata](https://github.com/cucumber/gherkin/tree/main/testdata)). Ours: the runner calls `fabsh/check` (P7).
6. **steal: cases carry the version they apply to, and the suite is pinned by tag.** JSON Schema cases have a
   `compatibility` range and `optional/` and `proposals/` folders
   ([validation README](https://github.com/json-schema-org/JSON-Schema-Test-Suite/blob/main/validation/README.md));
   toml-test advises "a tagged release if you build from source especially in CI environments"; test262 raises its
   `version` when its interpreting rules change. Dhall's "breaking" means anything that parsed, resolved, type-checked and
   normalized before must still do so, and no run mixes two releases
   ([versioning](https://github.com/dhall-lang/dhall-lang/blob/master/standard/versioning.md)). Ours: P9.
7. **steal: define the test host, and keep tests free of any real program.** WebAssembly predefines a `spectest` host
   module; test262 defines `$262`; SCXML tests are statecharts that end in a `pass` or `fail` state, in a neutral markup each
   tester translates ([report plan](https://www.w3.org/Voice/2013/scxml-irp/), 3.3). Ours: a fixed set of fake program
   declarations shipped with the suite, and run cases that feed scripted answers to the step function (P6).
8. **steal: a bug is not fixed until a case exists; add properties and a second engine.** SQLite: "that bug is not
   considered fixed until new test cases that would exhibit the bug have been added"; one harness compares answers with
   other database engines; test code is 590 times the size of the library
   ([How SQLite Is Tested](https://sqlite.org/testing.html)). Cedar tests its Rust code against a Lean model, and the
   property that "a pretty-printed Cedar abstract syntax tree parses back to itself"; it found "nearly two dozen bugs"
   ([Cedar paper](https://arxiv.org/abs/2403.04651), 3.6). Ours: P8.
9. **steal: a change lands with all its artifacts, and gates need tests and two implementations.** WebAssembly phase 3 needs
   the test suite updated; phase 4 needs two VMs passing, the spec and the interpreter updated
   ([phases](https://github.com/WebAssembly/meetings/blob/main/process/phases.md)). SCXML asks for "at least two
   independently developed" platforms. test262 has a `staging/` folder held to fewer rules "to get tests running across more
   than one implementation as early as possible" ([CONTRIBUTING](https://github.com/tc39/test262/blob/main/CONTRIBUTING.md)).
   Ours: a change checklist, `staging/`, one independent implementation before version 1 (P9, P11).
10. **steal: say what is not specified.** Dhall "does not specify how a language binding marshals" a value
    ([standard README](https://github.com/dhall-lang/dhall-lang/blob/master/standard/README.md)); CommonMark says "not every
    feature of the HTML samples is mandated by the spec"; test262 refuses tests that "restrict potentially valid
    extensions". Ours: P10.
11. **steal: ABNF with notes for implementers; avoid PEG as the normative form.** RFC 5234 is defined in itself and has
    incremental alternatives (`=/`) ([RFC 5234](https://www.rfc-editor.org/rfc/rfc5234.txt)); its strings are
    case-insensitive and [RFC 7405](https://www.rfc-editor.org/rfc/rfc7405.txt) adds a case-sensitive form. Dhall's ABNF opens
    with notes: no lexer, the grammar assumes backtracking, "if there are multiple valid parses then prefer the first parse"
    ([dhall.abnf](https://github.com/dhall-lang/dhall-lang/blob/master/standard/dhall.abnf)). Go defines its small EBNF at
    the top of its spec ([Go spec](https://go.dev/ref/spec)). In a PEG, order is meaning: whether two alternatives can be
    swapped "is undecidable in general"
    ([POPL 2004 paper](https://bford.info/pub/lang/peg.pdf), 2.3). A PEG is fine as an implementation, not as the spec.
12. **open: one source that generates prose, formal rules, interpreter and tests.** WebAssembly needs all four per
    feature, and found writing them by hand "repetitive and tedious labor"; SpecTec generates them from one definition
    ([arXiv](https://arxiv.org/abs/2311.07223), [README](https://github.com/WebAssembly/spec/blob/main/spectec/README.md)).
    That is a research team's tool for a language much bigger than ours. At our size, tables as data (code registry, rule
    list, grammar file) is the small version. Open: how big we get before hand-kept prose and code drift (P1, P8).

## Source areas, one short section each

Only what the lessons do not already say.

### WebAssembly spec, reference interpreter and test suite

- The core spec runs in this order: abstract syntax, validation, execution, then the binary and text formats; a decoded
  module "has to be valid" before it runs ([overview](https://webassembly.github.io/spec/core/intro/overview.html)).
  Ours: tree, check, run.
- Tests are `.wast` scripts. Commands run in order; the assertions are `assert_return`, `assert_trap`, `assert_invalid`,
  `assert_malformed`, `assert_unlinkable`
  ([interpreter README](https://github.com/WebAssembly/spec/blob/main/interpreter/README.md)). The failure kinds are
  phases: cannot decode, cannot validate, cannot link, traps at run. 97 `.wast` files in `test/core` (a directory
  listing). A typical bad case is a module plus `"type mismatch"`
  ([block.wast](https://github.com/WebAssembly/spec/blob/main/test/core/block.wast)). Scripts convert to JavaScript and then
  browser tests, so one source feeds three harnesses ([test README](https://github.com/WebAssembly/spec/blob/main/test/README.md)).
- SpecTec writes typing rules as `rule Instr_ok/nop` and execution steps as `relation Step: config ~> config`
  ([README](https://github.com/WebAssembly/spec/blob/main/spectec/README.md)). Our run rules fit the second shape: the
  working notes lean to one plain function from the flow, its memory and one heard output to a move
  ([working notes](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)).

### CommonMark and test262

- CommonMark's `spec_tests.py` reads the spec, collects every fenced `example` block and reports "Example N (lines a-b)
  Section" on a failure ([script](https://github.com/commonmark/commonmark-spec/blob/master/test/spec_tests.py)). The tests
  compare HTML because that "makes it possible to run the tests against an implementation without writing an abstract
  syntax tree renderer". Choose the comparison every implementation already has: for us the diagnostics list.
- Why it exists: "implementations have diverged considerably", and "because nothing in Markdown counts as a 'syntax
  error,' the divergence often isn't discovered right away". fabsh is the opposite, since every mistake is a loud
  diagnostic, so negative cases will be most of our suite.
- test262 is one test per file with YAML front matter (`description`, `esid`, `info`, `features`, `flags`, `includes`,
  `negative`) ([CONTRIBUTING](https://github.com/tc39/test262/blob/main/CONTRIBUTING.md)). It moved from section numbers to
  `esid` anchors, so rule ids must survive a rewrite of the prose. Each test runs in a fresh realm, so each run case needs
  fresh memory. Early errors count as the `parse` phase, so the spec must say where `parse` ends and `check` starts.

### JSON Schema, SQLite

- Core and Validation are two documents. Unknown keywords "SHOULD be treated as annotations"
  ([core 4.3.1](https://json-schema.org/draft/2020-12/json-schema-core)): a reader ignores what it does not know. Flow data
  wants closed objects, so the spec must say which kind each object is. The suite compares only `valid`; no message is in it.
  Its output formats (section 12) give each result a `keywordLocation` and `instanceLocation`, the nearest published form
  of "a diagnostic with a place". "The test suite exists to verify specified behavior ... and should not be confused with a
  style guide" ([validation README](https://github.com/json-schema-org/JSON-Schema-Test-Suite/blob/main/validation/README.md)).
- SQLite's page is about quality and not about a spec: four independent harnesses, 100% branch coverage of the deployed
  build, fuzzers, anomaly tests, and boundary tests: "Additional tests go beyond the defined limits and verify that SQLite
  correctly returns errors" ([How SQLite Is Tested](https://sqlite.org/testing.html)). Ours: every cap, count and width in the
  spec gets a case at the limit, one past it, and with the limit missing ([flow-budgets.md](flow-budgets.md),
  [flow-familycutoff.md](flow-familycutoff.md)).

### Grammar notations

- tree-sitter's test file is the best-known grammar test format: a name between `===` lines, the input, `---`, then the
  expected tree as an S-expression with optional field names
  ([writing tests](https://github.com/tree-sitter/tree-sitter/blob/master/docs/src/creating-parsers/5-writing-tests.md)).
- Gherkin generates parsers for the eleven host languages its README lists from one grammar file, and its CONTRIBUTING says
  "please don't start a new implementation that does not use Berp" (its generator)
  ([CONTRIBUTING](https://github.com/cucumber/gherkin/blob/main/CONTRIBUTING.md)). Our grammar must read without any tool,
  since a friend's Python checker should not need ours.

### Dhall, CEL, SCXML and Rust UI tests

- Dhall has a spec of judgments in text, an ABNF grammar with implementer notes, and an acceptance suite split by feature,
  then `success` and `failure` folders ([standard](https://github.com/dhall-lang/dhall-lang/tree/master/standard)). A
  `failure` case only needs the interpreter to "error out". Versions are `X.Y.Z` (major breaking, minor new feature, patch no
  semantic change; 23.1.0 when I read it); an implementation MUST support the latest and MAY support older ones, "as a
  whole" per run. Syntax trees travel as CBOR with a readable `.diag` file beside each, kept current by CI.
- CEL's cases are text protocol buffers: `name`, `expr`, flags like `disable_check` and `check_only`, a type environment,
  bindings, one result matcher. Each runtime pins a spec commit; the matrix is "derived from each runtime's checked-in
  conformance configuration, not from executed test results", a caveat we should print too. The AST is a published protobuf,
  wire-compatible "in perpetuity" ([cel-spec](https://github.com/google/cel-spec/blob/master/README.md)): the same idea as
  publishing our schemas.
- SCXML is a statechart language, our nearest kin for run rules. Its plan "does not attempt conformance testing", only to
  show the spec is implementable and interoperable: a fair limit on what a suite proves.
- Rust's UI tests keep an expected-output file and also annotate errors in the source (`//~ ERROR cannot find value ...
  [E0425]`); the double bookkeeping "helps avoid mistakes since the `.stderr` files are usually auto-generated" and ensures
  "no additional unexpected errors are generated" ([UI tests](https://github.com/rust-lang/rustc-dev-guide/blob/master/src/tests/ui.md)).
  Every code needs an explanation whose examples run as tests
  ([error codes](https://github.com/rust-lang/rustc-dev-guide/blob/master/src/diagnostics/error-codes.md)).
  `@kalfa/diagnostics` already declares each code once with its long text (GLOSSARY, "Code"), so half of that exists.

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

### P1. What the spec is made of

```text
spec/                           placeholder path, inside @kalfa/flow
  README.md                     how to claim conformance; the four claims; the language version
  language.md                   numbered rules, MUST and SHOULD as in RFC 2119
  grammar.abnf                  normative grammar, text front end only
  schemas/                      tree, flow data, declaration: JSON Schema, generated from the code, checked in
  codes.json                    the diagnostic registry, exported from the code's declarations
  cases/
    parse/  lower/  check/  run/  print/
    staging/                    same layout, counts for no claim
```

- `language.md` has these parts, in the WebAssembly order: source text and tokens; the tree; lowering (tree to flow
  data); declarations and the fit rule; static rules (one per checker mistake, each with its code); run rules (the step
  function); the reserved answers; diagnostics; versions; what is not specified.
- Use RFC 2119's words only (MUST, SHOULD, MAY), with its boilerplate line ([RFC 2119](https://www.rfc-editor.org/rfc/rfc2119.txt)).
- Agrees with the working notes (tree and flow data publish JSON Schema; the language part imports nothing from the runner)
  and with [flow-parsing.md](flow-parsing.md): the grammar file is normative, the parser stays hand-written, cases tie them.

### P2. Rule ids, and one coverage check

- Each rule is one paragraph with a stable id that never encodes a section number (test262's renumbering lesson), for
  example `check.route.4`. A retired rule keeps its id and is marked `retired`; ids are never reused.
- Each case lists `rules: [...]`. One script (about 80 lines, run by vitest) fails when a rule has no case, a case names
  an unknown rule, a code in `codes.json` has no case that expects it, or a case expects an unknown code.
- A rule may be marked `no-case` only with a stated reason, the way SCXML marks a test `manual`.
- Agrees with [flow-enduser.md](flow-enduser.md) (the written semantics is the corpus). Refines it: cases show only what
  they show, so rules are the text and the corpus is the examples.

### P3. The grammar

- ABNF (RFC 5234) with `%s"..."` for case-sensitive keywords (RFC 7405), lexical and syntactic rules in one file, and a
  header of notes for implementers as in Dhall: a lexer is allowed (no nested comments, no interpolation); `//` runs to the
  end of the line; `#` is for rooms only; every alternative is chosen by at most two tokens of lookahead (the figure
  [flow-parsing.md](flow-parsing.md) found); no ordered choice anywhere.
- A sketch from the comment grammar in the prototype's
  [parse.ts](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/fabsh/parse.ts)
  (read locally; the only grammar so far; untested in any ABNF tool):

```abnf
line      = statement *( ";" statement )
statement = chain / joins
chain     = step *( "|" step )
step      = program [ "." input ] *( "--" name value ) [ "as" name ] [ "{" [ route *( "," route ) ] "}" ]
route     = case [ "max" nat ] "->" target *( "&" target )
target    = ( "done" / "stopped" / step-ref "." input ) [ mapping ]
```

- Keeps [flow-parsing.md](flow-parsing.md) lesson 10 (no generated parser as the source of truth). The price, seen in
  Gherkin: nothing keeps a hand parser and the grammar in step except cases. The `parse` cases and P8's properties do that.

### P4. The tree, flow data and a case's shape

- Three published shapes: the lossless tree (tokens and trivia, for editors), the abstract tree (no trivia), and flow
  data. Conformance compares the abstract tree and flow data, and compares the canonical printed text. The lossless tree
  gets only the one property: join all token texts and get the input back
  ([flow-parsing.md](flow-parsing.md) lesson 2).
- A case file is JSON, with the case format itself given as a JSON Schema in the suite (as JSON Schema's suite does):

```json
{
  "suite": "check/routes",
  "since": 1,
  "declarations": "spectest-1",
  "cases": [
    {
      "id": "check-unrouted-answer-01",
      "rules": ["check.route.4"],
      "text": "build --ticket 7 as b { pushed -> r.check }",
      "expect": {
        "diagnostics": [
          { "code": "fabsh/unrouted-answer", "severity": "warning", "place": { "line": 1, "column": 1 } }
        ]
      }
    }
  ]
}
```

- `text` or `flow` (flow data) is the input; `declarations` names a set shipped in the suite, or lists them inline.
  `expect` is `diagnostics` (check), `tree` (parse), `flow` (lower), `printed` (print) or `trace` (run, P6).
- A place is compared at its start (line and column, or a flow data path), not its end: the diagnostics GLOSSARY gives a
  place a line and a column "when known" and nothing more. Open: ends join the claim once the new place kind for a typed
  line exists (working notes).
- Agrees with [flow-cwl.md](flow-cwl.md) P8 on JSON, code and place, and the 28 route cases as the first rows. **Conflicts
  on one point**: that file proposes one JSON file. Lean many files by area (CEL selects by file, small files review
  better), tags kept, plus ids and rule links. 65%.

### P5. Four claims, and optional features

| Claim | A host implements | Cases it must pass |
| --- | --- | --- |
| `read` | text to tree to flow data, and back to canonical text | `parse`, `lower`, `print` |
| `check` | flow data in, "ok or not" and the first error's code | `check` at verdict level |
| `check-all` | flow data in, every diagnostic with code, severity, place | `check` at full level |
| `run` | the step function: flow, memory, one heard answer, to sends and an end | `run` |

- `check` is JSON Schema's `flag`; `check-all` is `basic`. A claim reads `fabsh 1: read, check-all`, and means a pass over
  the named cases of a named suite tag, never a vague "supports".
- Optional features get a tag and their own files (`family`, `count-gate`, `money`, `migrate`); a host without one skips
  those files and says so, as CEL's matrix does.
- Agrees with [flow-language-index.md](flow-language-index.md) (checker tiers, D5 to D8). Splits text from data on
  purpose: a friend's Python checker for flow data needs no parser, and the later split of the package stays cheap.
- Open, **C44** in the index: the code prefix. The settled notes use `fabsh/unknown-program`. Lean keep `fabsh/` for
  every code, but give each code a `layer` column in `codes.json` (`text` or `data`), so a data-only implementation can
  tell which codes it owes. 65%.

### P6. Run cases are the step function and nothing else

The working notes lean toward the flow's logic being a pure function from (flow, memory, heard answer) to a move. A run case
is then a table, not a concurrency test:

```json
{
  "id": "run-fix-cap-02",
  "rules": ["run.cycle.2"],
  "text": "build --ticket 7 as b { pushed -> r.check } ; review as r { changes max 2 -> b.fix }",
  "declarations": "spectest-1",
  "heard": [
    { "step": "b", "case": "pushed", "value": { "head": "a1" } },
    { "step": "r", "case": "changes", "value": { "notes": ["x"] } },
    { "step": "r", "case": "changes", "value": { "notes": ["y"] } },
    { "step": "r", "case": "changes", "value": { "notes": ["z"] } }
  ],
  "expect": [
    { "sends": [{ "to": "r.check", "value": { "head": "a1" } }] },
    { "sends": [{ "to": "b.fix", "value": { "notes": ["x"] } }] },
    { "sends": [{ "to": "b.fix", "value": { "notes": ["y"] } }] },
    { "sends": [], "answers": ["b.limit"] }
  ]
}
```

- This case is invented to show the shape; it has not been run, and the cap words follow
  [flow-budgets.md](flow-budgets.md) (a cap ends in a named answer), not a settled ruling.
- Compared per call: the set of sends (parallel sends are a set; index lesson 19), reserved answers raised, and the end
  (`done`, `stopped`, `stalled`). Memory is never compared, as CommonMark leaves renderer detail free.
- Restarts, facts-stream reads and races between lives (the `down` rules, D93) are not pure cases. They are laws on
  `@kalfa/program` ([flow-programlife.md](flow-programlife.md), D94), and the host-side closing test
  ([flow-hostgrant.md](flow-hostgrant.md), D104) is outside this suite too. test262 draws the same line with `$262`.
- Run cases arrive last and start in `staging/`: the run rules changed in rounds 8, 9 and 10.

### P7. The runner is our checker's own declaration

- `fabsh/check` already takes "a line or script in, diagnostics and flow data out" (working notes). The suite runner sends
  each case's input and declarations to a program named by a flag, and compares. A friend's Python checker passes by
  shipping a program with that declaration, with no protocol to learn; toml-test and Bowtie also cross a process boundary.
- About 150 lines. It prints a matrix like CEL's, with a line saying it comes from the run it just did. Agrees with
  [flow-shells.md](flow-shells.md) (the waist is published JSON).

### P8. Diagnostics rules, and the properties

- `codes.json` row: code, layer, phase (`parse`, `check`, `run`), default severity, rule id, path to its long text.
  Messages and hints are not in it and are never compared, so wording changes freely. Renaming a code is breaking in
  Dhall's sense: a code a person grepped for does not vanish without a `retired` entry.
- Every code has a case. Every long text has an example that is itself a case (Rust runs error-code examples as tests).
- A `parse` case that wants the expected set lists token kinds as data, never as text. Agrees with
  [flow-parsing.md](flow-parsing.md) (one expected set).
- Properties, run by the existing test runner: `print(parse(x))` is a fixed point; `parse(print(tree))` equals the tree
  (Cedar's round trip); joined token texts equal the input; the checker never throws on text the parser accepts. About 120
  lines. A generator driven by the ABNF is the natural fuzzer; I did not check whether a ready one exists, and writing one
  is custom tooling that needs a reason under AGENTS.md "standard tools first".
- A fix lands with its case first (SQLite's rule). Whether that is a team rule worth a decision record is the owner's call.

### P9. Versions, staging and the change checklist

- One integer language version in flow data and declarations (placeholder `flow: 1`); a checker refuses a major it does
  not know; no run mixes two. Agrees with [flow-cwl.md](flow-cwl.md) P6 and [flow-versioning.md](flow-versioning.md). Adds
  a third version those files do not name: the suite revision, a git tag that a host's claim names. "Breaking" is Dhall's
  definition, written into the spec; cases carry `since`. Dhall's three-part number is more than we need. 70%.
- A language change lands with rule text, grammar if it changes, cases (one that passes, one that fails, one at a
  boundary), code entries with long text, and a passing reference implementation. That is WebAssembly's four artifacts
  with the formal rules dropped at our size.
- `staging/` cases run in CI and on the reference, count for no claim, and each names an owner and a reason.

### P10. What the spec leaves open

Say it in the spec: how a host starts or restarts a process; how inputs reach a step (the cursor and doorbell of
[flow-delivery.md](flow-delivery.md) belong to `@kalfa/program`); message and hint wording; the TypeScript builder API;
editor behavior; how a host closes a child's world ([flow-hostgrant.md](flow-hostgrant.md)); speed. A host may add
fields to flow data only under a reserved prefix; the suite never forbids an extension the spec does not forbid.

### P11. The second implementation is the spec's acceptance test

- Give an agent the spec, the schemas and the cases, and nothing from our code. Ask for a flow data checker in another
  language. Each failing case is one of Dhall's three causes; file it as that. Do it before calling version 1 done, as
  WebAssembly and SCXML need two implementations before they close.
- Related result in hand: two small models wrote correct lines from a 29-line rule sheet (composition test). Whether one
  can build a checker from a spec is untested; try three cases and one area first. Cost: 4 to 6 agent hours plus a model
  run I cannot price; estimate before scaling, as the repo rule says.

### P12. Order of work

1. Rule ids, case format, schemas and the coverage script (about 300 lines; makes the rest measurable). 2. Grammar and
`parse`, `lower`, `print` cases (stable first). 3. `check` cases: the 28 route cases and the 42 lines of
[flow-tryout2.md](flow-tryout2.md), then one per code. 4. The second implementation on `read` and `check`. 5. `run`
cases once the step function stops moving. Agrees with [flow-cwl.md](flow-cwl.md) P8's "do it after the first trial",
but starts the skeleton now, since ids and the case format do not depend on spelling.

## What this cannot tell us

- Nothing here ran. No grammar was fed to an ABNF tool; no case was run; the sketch grammar and the run case are shapes,
  not tested. All counts of files, lines and hours are my estimates.
- Whether an agent can build a checker from our spec is untested (P11). Whether four claims is the right number is a
  guess; the sources show levels, not our levels.
- Whether the run rules can be a pure step function is the notes' lean and the index's working assumption, not a ruling.
  If the real runner needs memory the cases cannot hide, P6 changes.
- Spec size: I did not count how many rules and codes the settled checker has. The 130 rules and about 400 cases behind my
  totals are a guess from earlier files (43 patterns, 3 checker tiers), not a measured figure.
- Whether a small language gains from SpecTec-style generation at our size is open (lesson 12).

### Sources I could not read, or read only partly

- **Read through a summarizing fetch:** Bowtie's docs ([docs.bowtie.report](https://docs.bowtie.report/en/stable/)). Facts
  from the PLDI 2024 SpecTec paper ([PLDI 2024 entry](https://pldi24.sigplan.org/details/pldi-2024-papers/64/Bringing-the-WebAssembly-Standard-up-to-Speed-with-SpecTec))
  came from a search summary only; I read the 2023 SpecTec abstract and the SpecTec README directly.
- **Could not read:** SQLite's sqllogictest page (a robot check blocked it), so only the summary in "How SQLite Is
  Tested" is used. ISO/IEC 14977 (not fetched). The WebAssembly formal rules and the soundness appendix. CommonMark's
  appendix on its parsing strategy.
- **Read in part** (stripped page text or raw file, searched for the words I cite, not top to bottom): the WebAssembly
  overview page and repo files; test262's INTERPRETING.md and CONTRIBUTING.md; JSON Schema 2020-12 core (sections 4.3 and
  12) and the validation README; the Cedar paper (abstract and section 3.6); the PEG paper (abstract, 2.3 and analysis);
  Dhall's standard README, versioning, tests README and ABNF head; CEL's README, `simple.proto` and matrix header; Gherkin's
  README, grammar file, CONTRIBUTING and two bad cases; toml-test up to its JSON encoding; Rust's UI test and error code
  guides; the SCXML report plan sections 1 to 3 and Appendix A; RFC 5234.
- The CommonMark example count (655) and the Gherkin implementation count (eleven) are my own counts of the files I read,
  and the `.wast` count (97) is from a directory listing; each can drift.
