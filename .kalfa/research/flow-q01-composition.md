---
summary: "q01: a route between independent authors checks from the two published JSON declarations alone: every field the input needs is found by width and depth fit, through an explicit, total field map on the route; meaning rides on `format` words compared by equality, with a missing word a warning, not an error; a real conversion needs an adapter program; never guess by name, never use nominal types or Effect brands."
---

# q01: when a route type-checks between independent authors, and how a mismatch is bridged

## Question

When does a route type-check between programs by independent authors, and how is a mismatch bridged (structural fit,
field renames, meaning words, nominal types, the published JSON declaration as the contract)?

## Answer

Certainty: **moderate** overall. High on the shape check, moderate on meaning words.

1. **The contract is the published JSON declaration.** The checker reads the two ends' JSON and nothing else. No shared
   package, no shared language. High: a formal result, the Avro spec and a 28-route run agree.
2. **A route fits when every field the input needs is found** in the routed answer, with a type that fits by width and
   depth (extras dropped, optional fields may be missing). Safe because a message is an immutable copy. High.
3. **A rename is bridged by a field map the line author writes on the route.** It is local, total and has no
   arithmetic. The checker writes the full map into the flow data. High (all 28 route ideas became writable with it).
4. **A real conversion (dollars to cents, commit to branch) needs an adapter program between the steps.** Never a
   guess by name, never a nominal type, never an Effect brand. High on what to avoid, moderate on adapters being light enough.
5. **Meaning rides on a `format` word, compared by string equality.** Two different known words: error. A sender with
   no word into a receiver with one: a warning, because real authors almost never write words (0.02% to 1.0% of fields
   in three public corpora). Moderate.
6. **At run time the receiver decodes on arrival, and a failure blames the sender, naming the route.** Moderate to high.

## Evidence

Grades as in the brief. "File" is the research file that read it.

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | A record type is a subtype of another if it has all its fields, possibly more, and the common fields' types are subtypes | [On Understanding Types, Data Abstraction, and Polymorphism](https://cs.unc.edu/~stotts/COMP590-059-f21/FUNC/Lambda/cardelliWegner85.pdf) | A | flow-types.md | steal |
| 2 | Depth subtyping is unsound with mutation; messages are immutable copies, so it is safe on a route | [CS152 lecture 13 notes](https://groups.seas.harvard.edu/courses/cs152/2011sp/lec13.pdf) | A | flow-types.md | steal |
| 3 | Fit is a function of writer and reader schemas: fields match by name, extra writer fields are ignored, a missing reader field takes its default or is an error; aliases are optional | [Apache Avro specification, Schema Resolution](https://github.com/apache/avro/blob/main/doc/content/en/docs/%2B%2Bversion%2B%2B/Specification/_index.md) | A | flow-types.md | steal |
| 4 | When typed and less-typed parts meet, blame lies with the less-typed part | [Well-Typed Programs Can't Be Blamed](https://homepages.inf.ed.ac.uk/wadler/papers/blame/blame.pdf) | A | flow-types.md | steal |
| 5 | 28 route ideas, 13 programs, 3 authors, one in Python JSON only: the published JSON was the contract; without a map 7 to 9 ideas cannot be written, with one all 28 can | [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md), findings 1, 2 | B | flow-types.md | steal |
| 6 | Same name, same shape, other meaning is the dangerous case; S5 (meaning words): 13 ok, 3 ok-warned, 10 caught, 1 warned, 0 false no, 1 silent; S4: 5 silent | same README, finding 3 and totals | B | flow-types.md | steal |
| 7 | Nominal typing fails both ways: refuses the same shape from an author without the package, trusts a name across two versions | same README, finding 4 | B | flow-types.md | avoid |
| 8 | Effect 4.2.1 export drops brands; plain `Schema.Number` also drops `format` and `description`; `Int` and `Finite` keep them under `allOf`; strings keep them | run on effect 4.2.1, 2026-12-08 (this review), and flow-meaningcarrier.md | B | flow-meaningcarrier.md, flow-enduser.md | avoid |
| 9 | Custom formats are for "agreement between parties"; a custom vocabulary is RECOMMENDED "if interoperability is desired" | [JSON Schema Validation 2020-12, 7.2.3](https://json-schema.org/draft/2020-12/json-schema-validation) | A | flow-meaningcarrier.md | open |
| 10 | cwltool checks only the sink's fields, lists the receiver's real names, and skips the check for any input with an expression | [cwltool checker.py](https://github.com/common-workflow-language/cwltool/blob/main/src/cwltool/checker.py) | B | flow-cwl.md | steal |
| 11 | cwltool run: a file with no format into a step that needs one passes `--validate` and fails at run time, after the sender ran | run, cwltool 3.3.20261106131234 | B | flow-gap-meaningreal.md | avoid |
| 12 | Galaxy's editor passes a sender of unknown format and refuses a known wrong one | [Galaxy terminals.ts](https://github.com/galaxyproject/galaxy/blob/dev/client/src/components/Workflow/Editor/modules/terminals.ts) | B | flow-gap-meaningreal.md | steal |
| 13 | Nushell: unrelated static types are a parse error; an `any` sender passes and is checked on the value | [Nushell ty.rs](https://github.com/nushell/nushell/blob/main/crates/nu-protocol/src/ty.rs) | B | flow-gap-meaningreal.md | steal |
| 14 | Non-standard `format` is on 0.99%, 0.16% and 0.02% of 1.70M string and number fields; `unit`, `semanticType`, `rdfType`, `ontology` on 0 | counts over [APIs.guru](https://github.com/APIs-guru/openapi-directory), [SchemaStore](https://www.schemastore.org), [MCP registry](https://registry.modelcontextprotocol.io) servers | B | flow-gap-meaningreal.md | open |
| 15 | Same-named fields carry different units across providers: `timeout` seconds for 13, milliseconds for 3; `amount` minor units 14, major 4 | APIs.guru counts, as above | B | flow-gap-meaningreal.md | open |
| 16 | About 30,000 GitHub schemas: `format` on 4.44% of strings, top five standard; two thirds fail Ajv strict mode | [Empirical Analysis of JSON Schema Use](https://cs.rit.edu/~dataunitylab/uploads/publications/Alsulami2021.pdf) | C | flow-gap-meaningreal.md | open |
| 17 | Many flagged unit mismatches are intentional; erroring on all of them costs trust, so tier them | [Is it a Bug? Understanding Physical Unit Mismatches in Robot Software](https://clairelegoues.com/assets/papers/canelas2024physunits.pdf) | C | flow-gap-meaningreal.md | steal |
| 18 | A well-typed program has no dimension errors; a plain number is dimensionless (a declared type, not "unstated") | [Programming languages and dimensions](https://www.cl.cam.ac.uk/techreports/UCAM-CL-TR-391.html) | A | flow-gap-meaningreal.md | open |
| 19 | Two same-named GraphQL scalars merge silently in Apollo composition: "nothing specific to do for scalars" | [Apollo composition merge.ts](https://github.com/apollographql/federation/blob/main/composition-js/src/merging/merge.ts) | B | flow-gap-meaningreal.md | avoid |
| 20 | Binding by property name binds any same-named property; you cannot force a bind; the error only says "can't be bound" | [PowerShell about_pipelines](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipelines) | D | flow-shells.md | avoid |
| 21 | Systems that join independent parts bridge with an explicit local adapter, never a guess | [Akka interaction patterns](https://doc.akka.io/libraries/akka-core/current/typed/interaction-patterns.html), [Mastra control flow](https://github.com/mastra-ai/mastra/blob/main/docs/src/content/en/docs/workflows/control-flow.mdx) | D | flow-agents.md | steal |
| 22 | Opposite compatibility rules for inputs and outputs, checked by a machine diff | [graphql-js findBreakingChanges.ts](https://github.com/graphql/graphql-js/blob/16.x.x/src/utilities/findBreakingChanges.ts), [Confluent schema evolution](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html) | B | flow-types.md | steal |
| 23 | Owner-prefixed names beat a central vocabulary; the `X-` prefix was retired | [RFC 6838](https://www.rfc-editor.org/rfc/rfc6838.html), [RFC 6648](https://www.rfc-editor.org/rfc/rfc6648.html) | A | flow-types.md | steal |
| 24 | Agents on a 29-line prompt: 30 of 30 cross-meaning answers said `cannot` for the right reason; invented lines were refused with a converter hint | flow-tryout.md runs; README scenario 8 | B | flow-tryout.md | steal |
| 25 | An optional meaning field mostly stays empty: 232 of 353 nf-core file fields have an empty `ontologies` list | [nf-core modules](https://github.com/nf-core/modules) | B | flow-cwl.md | avoid |

## What we verified

The three claims the answer leans on most, each checked against its primary source in this review.

- **Record subtyping by width and depth (row 1). Held.** The paper text reads: "a record type A is a subtype of
  another record type B if A has all the attributes (fields) of B, and possibly more, and the types of the common
  attributes are respectively in the subtype relation." Source:
  [On Understanding Types, Data Abstraction, and Polymorphism](https://cs.unc.edu/~stotts/COMP590-059-f21/FUNC/Lambda/cardelliWegner85.pdf),
  section on record types.
- **Avro resolution as fit of two declarations (row 3). Held, with one nuance.** The spec says fields "are matched by
  name"; an extra writer field "is ignored"; a missing reader field uses its default, or "an error is signalled".
  Aliases rewrite the writer's names from the reader's aliases. Two nuances the evidence line did not carry: aliases
  are optional ("An implementation may optionally use aliases"), and two records match only if they have "the same
  (unqualified) name", so Avro mixes a name check into its structural fit. Our route has no record names to compare,
  so the field rules carry over and the name rule does not. Source:
  [Avro specification source](https://github.com/apache/avro/blob/main/doc/content/en/docs/%2B%2Bversion%2B%2B/Specification/_index.md),
  sections Aliases and Schema Resolution.
- **The composition test numbers (rows 5 to 7). Held.** Finding 1 says "the published JSON is the contract" and that
  friend C never wrote TypeScript. Finding 2 says S1 to S3 "cannot write 7 to 9 of the 28 ideas"; S4 and S5 can write
  all. The S5 row is 13, 3, 10, 1, 0 blocked, 0 false no, 0 crash, 1 silent; S4 has 5 silent. Finding 4 matches
  row 7. One flag: the README's own totals table puts 11 in the "cannot write" column for S1 to S3, against 7 to 9 in
  finding 2. The research files quote finding 2 correctly, so nothing was corrected; the README should reconcile the two.
  Source: [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md).

Also run in this review, to settle a conflict (row 8): effect 4.2.1's `Schema.toJsonSchemaDocument` on a number with
`format: "money.cents"`. Plain `Schema.Number` exported as `anyOf [number, string enum Infinity/-Infinity/NaN]` with no
`format` and no `description`, also inside a struct. `Schema.Int` and `Schema.Finite` kept both under `allOf`.
`Schema.String` kept both. No file was corrected for this, because it is a conflict between two files, not one of the
three verified claims; flow-meaningcarrier.md's "keeps `format` by default" is wrong for plain numbers.

## Conflicts

- **A plain (word-less) sender into a word receiver. Resolved: warn.** Four files gave four behaviors: error
  (flow-types.md (b) 3), warn (flow-cwl.md P3), silent pass (the composition README), hold (flow-versioning.md). Why
  warn: authors almost never write words (row 14), so an error would fire on nearly every cross-author route into a
  word receiver; a silent pass is S4, which let 5 of 28 through with the wrong meaning; no system read errors
  statically on "unstated" (rows 11 to 13); the unit study says tier the messages (row 17). The hold rule is not a
  conflict once split by time: at first check it is a warning, and an output that stated a word in the pinned version
  and drops it in a new one has narrowed its promise, which q09's rules already treat as a break. 75%.
- **The meaning carrier. Resolved: `format`.** flow-types.md (b) 3 still says Effect's `identifier`; the export turns
  that into a `$ref` name, and brands are dropped (row 8). flow-q09-evolution.md already resolved this the same way.
  80%.
- **Does Effect keep a `format` on a number. Resolved by a run: only on `Int` and `Finite`.** flow-enduser.md is right,
  flow-meaningcarrier.md is wrong for plain `Schema.Number`. So a `money.cents` word on a plain number vanishes at
  export. High (a direct run, B, reproducing flow-enduser.md's run).
- **Where the pin lives. Resolved as q09 did:** the flow data hash alone, with declaration digests in a separate soft-pin
  table, so a repin does not change the hard hash. See [flow-q09-evolution.md](flow-q09-evolution.md). 75%.
- **Receiver aliases. Open, for the owner (decision 3).** Avro ships them but marks them optional; the lean against them
  rests on one D source (PowerShell), which is about guessing, not about declared aliases.
- **Against the standard's advice. Open, noted.** JSON Schema 7.2.3 recommends a custom vocabulary over custom format
  words for interoperability (row 9). We choose `format` because validators and agent APIs handle an unknown keyword
  worse (flow-meaningcarrier.md runs) and because the composition test showed byte-identical results with either
  carrier. This goes against the spec's advice, and the owner should know it.
- **"No expression in a route" (index C75).** The map has no arithmetic and no templates into meaning fields. The index
  notes this is called settled but is not in the settled notes. Not overruled; listed.

## Rules for @kalfa/flow

Every spelling below is a placeholder. Diagnostic codes use the `fabsh/` prefix from the settled notes' example
(`fabsh/unknown-program`); the research files wrote `flow/`.

1. **The contract is the published JSON declaration.** The checker reads the two ends' JSON Schema documents and the
   line, nothing else. A program written in any language takes part by publishing JSON. High.
2. **Fit is width and depth, per field the input needs.** Extra answer fields are dropped. An optional input field may
   be missing. Case sets are closed. High.
3. **A rename is a field map on the route**, local to the line, total, with paths and literals only, no arithmetic:
   `ci.check as c { red -> b.fix { notes: c.failures[].text } }`. The checker writes each route's full map into the flow
   data, and `fabsh explain` shows it. A field the map names but the input lacks is an error (excess-field check). High.
4. **A same-name field may fit without being written on the line.** Moderate (65%). This touches the settled "One
   syntax, the most explicit one, with no shortcuts for now". Not overruled: decision 1 asks the owner.
5. **Meaning is a `format` word on the field**, a JSON Schema or OpenAPI standard name (`date-time`, `uuid`, `uri`) or
   an owner-prefixed word (`git.commit`, `money.cents`). Compared by string equality. A receiver may list several
   words it accepts. The dictionary is advisory; the checker never reads it to decide fit, only to pick a tier.
   Moderate.
6. **Diagnostic tiers on meaning.** Moderate (75%).
   - Both state a word, they differ, both are in the dictionary: error `fabsh/route-meaning`, with a converter hint.
   - Either word is unlisted: warning `fabsh/unknown-meaning` (dates alone have 38 spellings across 55 providers).
   - The sender states none, the receiver states one: warning `fabsh/unstated-meaning`, naming the route, the field and
     the receiver's word. The hint offers two fixes: add the word at the sender, or assert it on the line
     (`{ head: c.sha is git.commit }`), which the flow data records as asserted at the line.
   - A host can turn warnings into failures (`--strict`); CI already fails on any warning.
7. **A conversion is an adapter program between the steps**, never the map. Dollars to cents, commit to branch, a
   template into a meaning field: all need a step. Moderate on whether a step is too heavy for one multiplication.
8. **Never:** guess a binding by property name, require a shared types package (nominal fit), carry meaning on an
   Effect brand, or let two same-named scalars merge. High.
9. **The publisher checks its own export.** A word stated in the source schema but missing from the exported JSON is a
   publish error (`program/lost-meaning`). Plain `Schema.Number` drops it today; the hint says use `Schema.Finite` or
   `Schema.Int`. High that the loss is real (run), moderate on the remedy.
10. **At run time the receiver decodes on arrival.** Patterns and ranges are checked there, not compared across
    languages. A failure becomes an `error` answer that names the route and blames the sender. Moderate to high.
11. **Over time, inputs only widen and outputs only narrow.** Dropping a word from an output is a narrowing of its
    promise, so a break. Re-checks follow q09's pins and holds. Moderate.
12. **Seed the dictionary where clashes are measured:** the standard names, then `duration.seconds`, `duration.ms`,
    `time.unix.seconds`, `time.unix.ms`, `money.minor`, `money.major`, `size.bytes`, `git.commit`, `git.branch`.
    Prompt for a word in the declaration publisher, since a slot the template asks for gets filled far more often
    (nf-core: 121 of 353 against 0.02% to 1.0% unprompted). Moderate.

## Decisions only the owner can make

1. **Does a field with the same name at both ends fit without being written on the route?** Recommend yes. Why: the
   composition test's S4 and S5 wrote all 28 ideas this way, and the checker still writes the full map into the flow
   data, so nothing in the stored flow is implicit. Cost: it may read as a shortcut against the settled "no shortcuts
   for now"; the alternative is every route spelling every field, which makes lines long. How sure: 65%. If the owner
   reads the ruling as no, rule 4 drops and every field is written.
2. **Does a word-less sender into a word receiver warn, rather than error or pass?** Recommend yes, warn. Why: authors
   write a word on 0.02% to 1.0% of fields, so an error blocks most cross-author routes, and a silent pass let 5 of 28
   routes through with the wrong meaning. Cost: one more warning a person must read or silence with an assert on the
   line. How sure: 75%.
3. **Keep receiver aliases out of v1?** Recommend yes, out. Why: a route map already bridges a rename for one line, and
   the re-check names a rename when a saved line breaks (composition finding 7); Avro itself makes aliases optional.
   Cost: an author who renames a field makes every saved line that reads it repin. How sure: 60%. The `renamealias`
   gap read was not done, and it could move this.

## What would change this answer

- A count of words on fields that actually cross programs (ids, money, times), not all fields. If those carry words
  often, the unstated warning could become an error.
- A timed trial of people writing route maps. If maps take too long to learn in 15 minutes, the same-name default
  matters more, or a map editor does.
- More runs like composition finding 11 (picking the wrong field of the same type). That mistake stays silent under
  every rule here.
- A live call to strict agent APIs with an owner-prefixed `format`. If they refuse it, the agent view must fold words
  into `description` before sending.
- The `bridgeprior` and `renamealias` gap reads (Temporal Nexus, EventBridge input transformers, Avro and Protobuf
  renames), not done for this review. A system that bridges by something other than an explicit map would weaken rule 3.

## Limits

- The composition test is one prototype with friend programs written by one author, so they all wrote words where it
  mattered. The real-author rate comes from public corpora, not from flows.
- The corpus counts use all string and number fields as the base. Fields that join programs may carry words more often.
  No measured study gives a rate of same-shape-different-meaning bugs in JSON interfaces.
- Nushell and Galaxy were read, not run. cwltool was run on one version.
- Agent API behavior on unknown formats is from docs (D), not live calls.
- Two research files still disagree with this review (flow-types.md on `identifier`, flow-meaningcarrier.md on numbers).
  They were not edited, since neither is one of the three verified claims.
- Hardware and PLC gates were not read, as instructed.
