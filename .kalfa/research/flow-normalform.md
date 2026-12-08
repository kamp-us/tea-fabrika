---
summary: What a run's pin hash must drop, sort or keep so that two lines with the same meaning pin the same flow data hash (route order, order of sends after `&`, `as` names, comments and spacing, a plain `-> stopped`, derived fields), read from RFC 8785, Nix, Unison, Bazel and its remote execution API, Dhall, Kubernetes list types and SCXML, and tried on the 13 tryout3 reference lines with reordered routes, reordered sends, renamed steps and 2,600 random shuffles.
---

# A normal form for flow data: what a run's hash covers

Read and run on 2026-12-08. Sources are raw RFC, spec, doc and source files fetched as text (the exceptions are listed at
the end). The experiment ran on the prototype's real parser and checker, in a scratch copy, with no model: **spent
$0.00, 0 model runs**. Every spelling of ours is a placeholder. Earlier files are named by file name. Builds on
[flow-parsing.md](flow-parsing.md) P9 and P10, [flow-tryout3.md](flow-tryout3.md)'s grader,
[flow-ecosystem.md](flow-ecosystem.md) P2 and [flow-agents.md](flow-agents.md) P1.

## Answer first

**Hash the flow data after the check, in a normal form that drops only what the language already says and sorts only
what has no order.** Then print the bytes with RFC 8785 and hash them with SHA-256. Rules:

1. **Route order is outside the hash, and costs nothing.** Routes live in an object keyed by case, and RFC 8785 sorts
   object keys. 13 of 13 reference lines kept their hash with the routes reversed, with no custom code.
2. **The order of sends after `&` is outside the hash, with one rule:** sort stable by target step. Sends to one step
   keep their written order, because the runtime promises "one sender, one name, in order"
   ([flow-delivery.md](flow-delivery.md) item 3). Today's checker refuses two sends to one step anyway.
3. **`as` names are inside the hash.** A step name is seen outside the hash: it names the process, the record entries,
   `migrate` identity and `answers/<name>`. Nix keeps a derivation's name in its hash for the same reason. A rename is a
   different run. Unison and Dhall erase local names because nothing can see them. Ours can be seen.
4. **Comments and spacing are outside the hash because flow data holds no spans.** 13 of 13 lines kept their hash, and
   their raw JSON, with a comment before every statement.
5. **A plain `-> stopped` is dropped from the hash, not from the data.** It only says out loud what an unrouted answer
   does. The drop needs no declaration, so the hash stays a function of flow data alone (flow-versioning.md P1 needs
   that). A `-> stopped` with a map, a cap or a family key stays.
6. **Derived fields never go in flow data.** The prototype stores a join's `key` text, built from the order of its wait
   list. It leaked order into the data and needed its own rule.
7. **`print(flowData)` need not match the normal order.** It needs one law: the hash survives
   `print`, `parse` and `lower`. Under the error arm of D14, printing the dropped form would print lines the checker
   refuses (11 of 11 here), so print takes the stored data, never the hash form.
8. **The checker is the only door that normalizes.** It returns normal data. The hub stores those bytes, hashes them, and
   its reader refuses any other spelling, as Nix's reader does.

Two findings that change earlier files:

- **flow-tryout3.md's grader is not name-proof for 6 of the 13 reference lines** (T3, T6, T13, T14, T15, T17). A gate's
  label embeds the length of a string that holds the raw step names. A model that names the reviewers `kit1` to `kit3`
  gets a false `silent-wrong`. A second flaw: it breaks ties between steps with the same program and args by written
  order, so two valid flows that differ only by a swapped pair of names grade differently. Fix both before the pilot
  (decision 27).
- **The first statement is the entry, and it is the one leftover where position means something.** Reversing the
  statement order changed the start step in 13 of 13 lines, with no error. The settled "nothing goes by position"
  needs a ruling here (P4).

Cost: about 70 lines for the normalizer, 15 for RFC 8785 (or a library), 30 for the strict reader, 250 for tests. About
6 to 8 agent hours. A second, names-out `shape` hash for tools adds about 100 lines and 3 hours.

How sure: **85% that the pin is over a normal form** (decision 37 said 70%; the experiment is the difference). 80% that
names stay inside. 70% on dropping a plain `-> stopped`. 75% on the stable send sort. 85% that print need not match. 55%
that the `shape` hash is worth v1.

## What is in the hash, field by field

Tried on the prototype's flow data. "Check" says what held on the 13 lines.

| Part of flow data | In the hash? | Rule | Check |
| --- | --- | --- | --- |
| Step name (`as`) | In | Name is the key of `steps` | Rename changed 13 of 13, as meant |
| `steps` order, `on` order (route order) | Out | Objects keyed by name and by case; RFC 8785 sorts | 13 of 13 same |
| Order of statements 2 to n | Out | Same | 11 of 11 same (2 lines have only two statements) |
| `start` (first statement) | In | An explicit field | Reversing the statements changed it 13 of 13 |
| Sends after `&` | Out | Stable sort by target step | 5 of 5 same, 0 of 5 without the sort |
| A send's map, args, `max`, `each` | In | `max` is a cap, it is meaning | Cap 2 to 3 changed 4 of 4 |
| Field order inside a map or args | Out | Object keys | Free |
| A list literal, a path, an `each` path | In, in order | Sequences, not sets | Not tried, by rule |
| Gate member list `of`, gate order | Out | Sort the set; gates keyed by name | 3 of 3 same |
| A join's wait list `when`, join order | Out | Sort the set; drop the derived `key` | 2 of 2 same, only with both |
| Plain `-> stopped` | Out | Drop it | 11 of 11 same, 0 of 11 without |
| `-> stopped { reason: ... }` | In | It sends a value | Not droppable, 2 lines |
| Comments, spacing, line breaks | Out | Never reach flow data | 13 of 13 same |
| Language version (`flow: 1` in flow-spec.md) | In | A rule change bumps it | By rule |
| Declaration digests | Out | They live in the lock | flow-versioning.md P1 |

## Lessons

Ranked by how much each changes the build. Tags: steal, avoid, open.

1. **steal: say what two things may differ in, and drop exactly that.** Nix's manual calls its masking "a quotient",
   and says what it drops "is exactly what we want two derivations to be allowed to differ in". It also says each
   derivation has "exactly one" encoding, "because the bytes are hashed", so "two spellings of the same derivation would
   be two different derivations" ([derivation ATerm, canonical form](https://github.com/NixOS/nix/blob/master/doc/manual/source/protocols/derivation-aterm.md),
   [input addressing](https://github.com/NixOS/nix/blob/master/doc/manual/source/store/derivation/outputs/input-address.md),
   raw). Here: the quotient is route order, send order, trivia and a plain `-> stopped`. Nothing else.
2. **steal: a name stays in the hash when anything outside can see it.** The Nix fingerprint is
   `type ":sha256:" inner-digest ":" store ":" name`, with a note that it "includes ... the name to make sure that
   changes to either of those are reflected in the hash" ([store path protocol](https://github.com/NixOS/nix/blob/master/doc/manual/source/protocols/store-path.md),
   raw). Unison's hash is "excluding all names" ([Hashes](https://www.unison-lang.org/docs/language-reference/hashes),
   raw page text). The two agree once you ask who can see the name. A Unison local variable is invisible. A Nix name is
   a path. Our `as` name is an address.
3. **steal: the producer sorts, the hash function trusts the bytes.** The remote execution API says "In order to ensure
   that equivalent Commands always hash to the same value, the environment variables MUST be lexicographically sorted by
   name", and output paths "MUST be deduplicated and sorted"; `arguments` stay in order
   ([remote_execution.proto](https://github.com/bazelbuild/remote-apis/blob/main/build/bazel/remote/execution/v2/remote_execution.proto),
   raw). Bazel's side makes the sorted type do the work: `executionInfo` is an `ImmutableSortedMap`, and
   `Fingerprint.addStringMap` walks the map as given, with no sort of its own
   ([SpawnAction.java](https://github.com/bazelbuild/bazel/blob/master/src/main/java/com/google/devtools/build/lib/analysis/actions/SpawnAction.java),
   [Fingerprint.java](https://github.com/bazelbuild/bazel/blob/master/src/main/java/com/google/devtools/build/lib/util/Fingerprint.java),
   raw). Here: `fabsh/check` emits normal data, and the hub hashes stored bytes.
4. **steal: a cap is part of the identity; a description is not.** The same proto says "two `Actions` with different
   timeouts are different, even if they are otherwise identical", so a short timeout cannot hit a result made with a long
   one. Bazel's `computeKey` takes a fixed GUID, the command lines, the mnemonic, the environment and the execution info;
   the progress message appears only in `describeKey`. Here: `max N` is in. A note a person writes goes in a side table,
   never in flow data. The GUID and the API's `salt` are our `flow: 1`.
5. **steal: say per field whether order is meaning, in the schema, and default to "meaning".** Kubernetes marks a list
   `atomic`, `set` or `map`, and says that for a custom resource without markers "all lists are considered atomic". It
   also says equality on `set` and `map` lists "ignores element order, i.e., `[1, 2] == [2, 1]`"
   ([server-side apply](https://github.com/kubernetes/website/blob/main/content/en/docs/reference/using-api/server-side-apply.md),
   [custom resources](https://github.com/kubernetes/website/blob/main/content/en/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions.md),
   raw). JSON Schema has `uniqueItems` and says nothing about order
   ([validation, 6.4.3](https://json-schema.org/draft/2020-12/json-schema-validation), page text). Here: a list nobody
   marked stays in order, and the sets get a mark (P8).
6. **steal: RFC 8785 for the bytes, with its limits written down.** It sorts keys "as arrays of UTF-16 code units",
   keeps array order ("array element order MUST NOT be changed"), restricts data to I-JSON, and "MUST preserve Unicode
   string data 'as is'", with no normalization ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.txt), raw). It is an
   Independent Submission, "not on the IETF standards track". Nix says why it avoids JSON canonical forms: they differ on
   "key ordering, number representation, and Unicode escaping", and without hex floats "number representation is barely
   tractable" (ATerm page above). So flow data stays small: ASCII names, integers, strings (P10). I checked a
   15-line TypeScript version against the RFC's own sorting sample (3.2.3): same order, including the emoji before U+FB33.
7. **avoid: document order as meaning.** SCXML takes the first matching transition "in document order", enters "the
   first child state in document order" by default, and says it uses "priorities (based on document order) to resolve
   situations which other state machine frameworks would allow to remain under-specified"
   ([SCXML 1.0](https://www.w3.org/TR/scxml/), raw page text). Our routes are free of order only because each case has one
   route and no guard. Add a guard or a "first match" and the normal form breaks. Our one leftover is `start`.
8. **steal: refuse the second spelling when reading.** Nix's reader "holds the parser to" the canonical form and a path
   with a needless escape "is rejected rather than accepted as a second spelling of the same path" (ATerm page). The
   one exception is a verbatim JSON blob, kept because "whatever encoding a derivation happens to carry is part of its
   identity". So: every byte the runner reads must be inside the hash, and an unknown field is an error (D25), never
   dropped.
9. **open: hashing modulo renaming needs a canonical order, and Unison admits that part is unsolved.** Unison sorts the
   members of a cycle "by their individual hashes (with the cycle removed)". Its source returns an
   `IncompleteElementOrderingError` for members that "can not be completely ordered", and says this "happens when
   multiple definitions in a mutually recursive cycle have a very similar structure"
   ([Hashes](https://www.unison-lang.org/docs/language-reference/hashes),
   [ABT.hs](https://github.com/unisonweb/unison/blob/trunk/unison-hashing-v2/src/Unison/Hashing/V2/ABT.hs), raw).
   Our fix rounds are cycles. I built the Unison idea with color refinement and a try-every-order tie break. It worked on
   all 13 lines. The tie case did not show up in a valid flow (the experiment, below).
10. **steal: the hash is over the normal form, not over text.** Dhall alpha-normalizes (every bound variable becomes `_`
    with an index), beta-normalizes, encodes to binary, and hashes: "the import's normal form is encoded to a binary
    representation", then SHA-256; its encoder sorts record fields ("the record fields should be sorted before
    translating them to CBOR maps")
    ([alpha-normalization](https://github.com/dhall-lang/dhall-lang/blob/master/standard/alpha-normalization.md),
    [imports](https://github.com/dhall-lang/dhall-lang/blob/master/standard/imports.md),
    [binary](https://github.com/dhall-lang/dhall-lang/blob/master/standard/binary.md), raw). Sort at encode time, hash the
    encoding. We do the same, minus evaluation, because flow data has nothing to evaluate.
11. **avoid: a stored field built from an ordered list.** The prototype's join `key` is `"r1.commit = r2.commit = c.sha"`,
    built from the order of `when`. Neither Nix nor Bazel stores derived text in what it hashes. Drop it, or compute it
    from the sorted set.

## The experiment

I ran the prototype's parser and checker on the 13 reference lines of flow-tryout3.md (12 tasks plus T17, warning arm,
all with 0 errors). Each variant was made by changing the line's text with a depth-aware splitter, so the parser and
lowering ran each time. Hashes are 12 hex digits of SHA-256 over the RFC 8785 bytes of the normalized data.

| Variant of the line | Lines changed | Same hash, RFC 8785 only | Same hash, all five rules |
| --- | --- | --- | --- |
| Routes in the reverse order | 13 | 13 | 13 |
| Sends after `&` reversed | 5 | 0 | 5 |
| Gate member list reversed | 3 | 0 | 3 |
| Join wait list reversed | 2 | 0 | 2 |
| Plain `-> stopped` removed | 11 | 0 | 11 |
| Statements 2 to n reversed | 11 | 11 | 11 |
| Comment before every statement | 13 | 13 (raw JSON also equal) | 13 |
| Every `as` name renamed | 13 | 0 | 0 (as meant) |
| First statement moved | 13 | 0 | 0 (start changed) |
| Control: `max 2` to `max 3` | 4 | 0 | 0 (as meant) |

The five rules: sort sends by target step, drop a plain `-> stopped`, sort gate and join sets, drop the join `key`, plus
RFC 8785. The join row needs the sort and the `key` drop together; either one alone gave 0 of 2.

Also: 2,600 random shuffles (200 per line) of object key order, send lists, gate lists, join lists and wait lists gave
the same hash 2,600 times, while 2,562 of them changed the raw JSON. The normalizer is idempotent on 13 of 13.

**The error arm.** With unrouted answers an error (the D14 lean), the 11 lines without `-> stopped` are refused with
`flow/unrouted-answer` (11 of 11). The checker still returns their flow data, and its hash equals the explicit
form's. So: the pin must be minted only from data with 0 errors, and the drop rule is harmless but also useless under the
error arm. Printing the dropped form there prints refused lines.

**The send order, in the checker.** Three tries with two sends to one step (`r.check & r.drop`, the reverse, and
`r.check & r.check`) all got `flow/merge-after-split`: "two routes into one step run it twice". So in checked data, the
stable part of the sort never fires. It stays as a guard in case the rule is later relaxed to "per input".

**The grader.** `canon` was not invariant under renaming for T3, T6, T13, T14, T15 and T17. The gate label is
`gate#0:<length of a key built from the raw member names>`: `gate#0:39` for `k1 k2 k3` and `gate#0:45` for `kit1 kit2
kit3`. A rename with names of the same length passed, which confirms the cause. Second, I wrote a valid pair: two
`review --by @kit` steps, one routing `changes` to the fix and one routing `approved` to the merge, then the same graph
with the two names swapped and the two statements swapped. Identity hash: different (right). Grader `canon`: different
(wrong for "same job"). Refinement `shape` hash: same. Two interchangeable twins with the same routes were refused by
`merge-after-split` (both reach `b.fix`, and in a second try both end the run), so I found no valid flow with a tie that
refinement cannot split. That is weak evidence: two tries.

## Per source area

### RFC 8785 and I-JSON

- Four steps: primitives by ECMAScript rules, object keys sorted by UTF-16 code units, arrays left alone, output as
  UTF-8. The sort is not UTF-8 byte order: for U+1F600 and U+FB33 the two orders disagree (checked). "In practice,
  property names are rarely defined outside of 7-bit ASCII", the RFC says, so a port may sort bytes only when keys are
  ASCII.
- I-JSON allows no duplicate keys, only Unicode strings, and numbers as IEEE doubles; "it is RECOMMENDED to represent"
  bigger numbers "as JSON strings" ([RFC 7493](https://www.rfc-editor.org/rfc/rfc7493.txt), raw).
- A JavaScript trap I hit: parsing the output and listing keys puts integer-like keys first (`"1"` before `"\r"`). Print
  from the string, never from a parsed object. Our case names could be digits.
- CBOR's deterministic form sorts keys "in the bytewise lexicographic order of their deterministic encodings"
  ([RFC 8949, 4.2.1](https://www.rfc-editor.org/rfc/rfc8949.txt), raw). That is a third order. Pick one and write it in the
  spec. The RFC lists open source implementations in its Appendix G, and flow-ecosystem.md P2 already uses it.

### Nix

- A derivation has one byte form; keys sort and repeat never; a reader rejects other spellings. Masking drops what two
  derivations may differ in. The name stays in. A verbatim JSON field is hashed as written, because no canonical JSON is
  settled.
- Cost seen: masking needed a written equivalence relation and a proof-style section. Ours is five lines of rules.

### Unison

- Names are metadata and local variables become indices. A cycle is sorted by hashes with the cycle abstracted, and ties
  are a known open case. The hash ignores annotations ("these should never affect the meaning of the term"), our spans.
- We differ on purpose: Unison hashes a dependency by its hash. We pin a step's declaration by a separate soft pin
  (flow-versioning.md P1), so a doc fix does not move the flow's hash.
- [Hashing Modulo Alpha-Equivalence](https://arxiv.org/abs/2105.02856) (abstract only) gives O(n (log n)^2) for hashing
  every subtree modulo renaming. Our flows have tens of nodes; refinement is enough.

### Bazel and the remote execution API

- Fixed salt, ordered argument list, sorted and deduplicated paths, timeouts inside, progress text outside. The two-level
  shape (a small `Command` digest inside an `Action`) is the same idea as our flow hash inside a run pin.

### Dhall

- Hash over a normal form, not over text, so comments and layout cannot matter. Its normal form also evaluates, which
  ours never does. I did not find a version tag inside its hash input.

### Kubernetes list types

- Order is per field and declared. The unmarked default is "atomic", meaning order is meaning. This is the only source
  here that puts the answer in a published schema, which is what our flow data needs, because other host languages read
  that schema.

### SCXML

- Four places where order decides: transition priority, the default initial state, entry handlers, transition content.
  It is what we avoid, and it shows `start` is the same kind of leftover.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees or conflicts with an earlier file.

**P1. One pin: `sha256` of the RFC 8785 bytes of checked, normalized flow data, with the language version inside.** Rule
changes bump the version, as flow-versioning.md says any change to a recorded move does, so an old pin never changes
meaning. The pin string says its algorithm (`sha256:<hex>`). *Agrees with* flow-parsing.md P9 (hash over a normal form),
flow-versioning.md P1 (no digests inside), flow-ecosystem.md P2 (same bytes rule for declarations). *Conflicts with*
flow-agents.md P1 on one point: its hash also covers declarations, which flow-versioning.md already moved to the lock.
About 90 lines. Sure: 85%.

**P2. Five rules, no more.** (a) Unordered parts are objects keyed by name: `steps`, `on`, `args`, maps, and `gates`
(today an array; key it by gate name). (b) Sort sends stably by target step. (c) Sort set lists: gate `of` and join
`when`; key joins by their sorted wait set, since a join has no name (placeholder; flow-migratememory.md P1 calls
for identity by name, and a wait set is the nearest thing). (d) Drop a plain `-> stopped` in the hash only. (e) Store no
derived text: drop `key`. *Agrees with* flow-algebra.md lesson 12 (order of parallel parts has no meaning) and the
tryout3 grader's sorted sends. About 70 lines. Sure: 80%.

**P3. Names in, and a second `shape` hash with names out, for tools only.** The pin is the identity hash. The `shape`
hash renames steps and gates by color refinement and tries every order inside a tie, then hashes. Uses: the grader,
"this edit is only a rename" in the diff view, and suggesting the pairs for `migrate` (flow-migratememory.md P2 takes
pairs as input). A run never pins it. *Conflicts mildly with* flow-algebra.md lesson 12, which says "equal up to renaming
steps" is "a harder question we do not need": for tools we do need it, and it took about 95 lines. *Fixes*
flow-tryout3.md's grader. About 100 lines and 3 hours, 55% sure it is worth v1.

**P4. Keep `start` explicit in flow data, in the hash, and chosen by the first statement.** Statements 2 to n are free
(11 of 11 above). Moving the first changes the hash and the run, with no warning today. Options: (a) keep the rule and
say so on page 1 (bash and SCXML do); (b) a spelled entry. This touches the settled "nothing goes by position" and is
for the owner. My lean is (a), 55%, because (b) adds a word the 15-minute bar has no room for. A cheap middle path: the
checker warns when a step other than the first has no route into it, since that step looks like an entry. *Open
question*, not decided here.

**P5. `print` need not match the normal order.** The law: `hash(lower(parse(print(g)))) == hash(g)` for every checked
`g`. Restate flow-parsing.md P10's property `lower(parse(print(g))) == g` as the hash law, since stored data may be in
any order. Print from the stored data, in this order: case order of the program's declaration when the declaration is at
hand, else sorted. Never print the hash form (it drops routes the error arm needs). `edit` on spans keeps a person's
order, so a pure reorder is a text edit with no hash change (flow-interactive.md P4). This removes the extra cost
flow-parsing.md P10 feared. Sure: 85%.

**P6. One door, one reader.** `fabsh/check` accepts any spelling and returns normal data and diagnostics. The hub stores
the normal bytes and the hash. The runner's step function reads only those bytes, so send order is the same in every run
with one hash, and a replay compare (flow-provenance.md P4) cannot report a false drift from send order. A strict reader
refuses a non-normal input with one code (placeholder `fabsh/not-normal`), and the pin is minted only from data with
0 errors. *Touches* flow-provenance.md P2: an explicit `-> stopped` and an unrouted answer now record the same
`unrouted` outcome, because the data has no route to point at. The source map then has a path that no longer exists in
the data, so it must key on pre-normal paths. Sure: 75%.

**P7. Apply the same rules to declarations.** flow-ecosystem.md P2 digests a declaration with RFC 8785, which keeps array
order. A union's cases or an answer list written in two orders by two authors then makes two digests of one contract.
Make those lists objects keyed by case or tag (RFC 8785 sorts them), and keep examples as a sequence. *Extends*
flow-ecosystem.md P2. About 30 lines in the publish command. Sure: 75%.

**P8. Mark each array in the published JSON Schema of flow data** (placeholder keyword `x-flow-list` with `set`, `map`
or `atomic`, atomic when missing), and generate the normalizer's sort step from it, after Kubernetes. It lets a second
implementation in another language build the same normal form from the schema alone (flow-spec.md's second-build test,
decision 76). About 40 lines. Sure: 55%; a hand-written normalizer plus a schema test is the fallback.

**P9. Tests.** (1) Idempotence. (2) Shuffle invariance: all keys, sets and sends. (3) The hash law of P5. (4) Trivia: a
comment or space never changes the raw JSON. (5) Negative controls that must change the hash: rename, `max`, a map, the
first statement. (6) `unknown-field` never silently dropped. (7) RFC 8785's own vectors (the 3.2.3 sort sample and the
Appendix B number table). (8) The 13 reference lines with route, send and rename variants as golden cases in flow-spec.md's
case files. About 250 lines.

**P10. Narrow the values.** Names are ASCII in the lexer's brand, so key order is the same in every port. No floats in
flow data: counts are integers; money and anything over 2^53 are strings (C46 stays open). Text literals are kept
as typed, with no NFC pass, because the step receives exactly those bytes; two authors who type an accented letter two
ways get two hashes, and that is true. Lean 65%; the alternative is NFC at lowering.

## What this cannot tell us

- **Whether the drop of `-> stopped` matches a real runner.** There is none. I rely on the checker's own warning text
  ("when it comes, the run stops there", flow-tryout2.md W1) and on flow-budgets.md P1 (an unrouted `limit` stops the flow). A test must
  fold the step function over both forms for every recorded input, as flow-provenance.md P4 plans.
- **Whether the entry rule bites.** The 13 lines are the prototype's own; nobody has typed statements in a bad order. 13
  of 13 moved `start` when I forced it, which says the rule is silent, not that people hit it.
- **How often a tie shows up in a valid flow.** I found none in two tries, because the multi-merge rule refuses twins
  with equal routes. A family step is the intended twin. Larger flows may tie.
- **Gates and joins in the `shape` hash.** I handled them in the scratch code with a thin rule: gates as nodes, members
  as edges. Joins got no node of their own. Nothing on the 13 lines exercised a join rename beyond T1 and T7.
- **Other host languages.** I tested only in TypeScript. The RFC's number rules lean on ECMAScript output; a second
  implementation must pass the RFC's Appendix B table. I did not run one.
- **Whether text literals should be NFC.** Neither a source nor a test settles it.
- **Cost figures** are from my scratch size (about 230 lines for hash, normalizer and mutators, 95 for the shape code), not
  from a build with tests.
- **A hash of the whole record, not only the flow.** Out of scope; see flow-provenance.md.

### Sources not read, or read only through a summary

Read raw (the file or page itself, by `curl`, with tags stripped for HTML): RFC 8785, RFC 7493, RFC 8949 (4.2.1 only),
Nix's derivation ATerm, input addressing, derivation and store path pages and `derivations.cc` (searched, not studied),
Dhall's alpha-normalization, binary and imports pages (read in part), the remote execution proto, Bazel's
`SpawnAction.java`, `Fingerprint.java` and `ActionEnvironment.java` (searched for the lines cited), Unison's Hashes page
and `Hashing/V2/ABT.hs` (read in part), Kubernetes' server-side apply and custom resource pages (the list-type parts),
the JSON Schema validation page (6.4.3 only), SCXML 1.0 (searched for "document order", not read whole).

Read only through a summary: [Hashing Modulo Alpha-Equivalence](https://arxiv.org/abs/2105.02856) (abstract through a
summarizing fetch), and trace-monoid normal forms (Foata and lexicographic; a web search snippet only, so the stable
send sort is argued from the delivery guarantee, not from that theory). One Unison claim, that variables become de Bruijn
indices, I confirmed in the source (`Var'` looks up an index), but the meetup article that states it I saw only as a
search snippet.

Not read: Nix's thesis on hash compression and `hashDerivationModulo` source, Unison's other hashing modules, Dhall's
beta-normalization page, Bazel's action cache and remote cache internals beyond the proto, the RFC 8785 test files and
other-language libraries, and any source on canonical forms for statecharts or Petri nets.
