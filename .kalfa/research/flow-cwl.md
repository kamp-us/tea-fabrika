---
summary: What typed scientific workflow languages (Common Workflow Language, WDL, Nextflow, Snakemake, Galaxy tool definitions, and the EDAM ontology they share) tell the flow language about typing steps written by other people, carrying meaning on fields, declaring a step, pinning versions and containers, and what went wrong in practice, from specs, source code and the registries themselves.
---

# Typed scientific workflow languages and the flow language

Question: scientists already join tools from independent authors, in different languages, with no shared package. The
flow language (`@kalfa/flow`, whose shell is fabsh) must do the same for programs. How do CWL, WDL, Nextflow,
Snakemake and Galaxy type a step someone else wrote? How do their formats carry meaning (CWL points at EDAM terms,
which is our meaning-word idea)? How do they pin versions and containers? What failed? What should we copy for meaning
words and step declarations? The bar is the one on
[issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431): type safe, excellent errors,
learnable in 15 minutes by a person and from one prompt by an agent. **Every spelling below is a placeholder.** The
shapes are the proposal.

This builds on [flow-types.md](flow-types.md), [flow-ecosystem.md](flow-ecosystem.md) and the composition test
([README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md)).
It does not repeat them.

**Method.** I read the primary pages myself: the CWL 1.2 and 1.3-dev specs, the WDL 1.3 spec, Nextflow's docs, the
Snakemake docs, Galaxy's tool schema, the EDAM guides, and the source of `cwltool` and `cwl-utils`. Pages were fetched
as raw HTML or text and read as text, not through a summarizing fetch. Web search was used only to find pages. I also
counted the meaning fields in a sample of nf-core module files (below). What I could not read is at the end.

---

## The answer

**Copy the declaration layer of these systems, not their run model, and fix the one hole all of them leave open:
meaning on plain values.**

1. **Steal the receiver-lists-words rule.** CWL lets an input list the formats it accepts, and Galaxy writes
   `format="sam,bam"`. Match is exact unless an ontology file is loaded. No ontology reasoning in v1: a receiver lists
   the words it accepts, a sender states one.
2. **Go further than CWL on scope.** CWL's `format` is legal only on `File`. WDL has no format at all. Our worst
   mistake (a commit where a branch is needed) is two plain strings. So a word goes on any field, and a word says
   what a value *is* (`git.commit`), never how it is written (EDAM keeps those two apart: Data and Format).
3. **Do not let the word stay optional and silent.** In a sample of 73 nf-core modules, 232 of 353 file fields carry
   an empty `ontologies: []`. CWL's own guide says to skip the format at first, and `cwltool` checks formats only when
   a file is bound at run time. Our checker should warn when a receiver states a word and the sender states none.
4. **Steal five small things:** `requirements` (must) versus `hints` (may), a language version in every declaration,
   a three-result shape check (pass, warn, error) that lists the receiver's real names, failure classes in the
   declaration, and a conformance file of cases so other host languages can build a checker.
5. **Refuse four things:** expressions in wiring (CWL's `valueFrom` turns the type check off for that field), three
   spellings of one thing, a flag per feature, and an open `meta` bag that carries identity.

**What it costs.** About 450 lines in 5 to 7 files plus tests, roughly 12 to 18 agent hours. Over half of it is the
conformance file and its runner (about 250 lines, 6 to 8 hours). The meaning rules are about 80 lines on top of the
S5 checker that already exists in the prototype. Mostly sized against the 330-line prototype checker; a guess.

**How sure.** 85% on receiver-lists-words and on meaning-on-every-field-with-two-questions-apart (three systems and
the ontology's own guide agree, and none argues against). 75% on the unstated-meaning warning (cwltool's own
three-result checker is the precedent, but it can nag). 80% on `requirements` versus `hints` and the language version.
65% on the conformance file being worth 250 lines before a second host language exists.

---

## Lessons, ranked by how much they change the design

1. **steal: a word goes on every field, and it says what the value is, not how it is written.** CWL's `format` is
   "Only valid when type: File" ([CommandLineTool](https://www.commonwl.org/v1.2/CommandLineTool.html), input
   `format`), and `cwltool` warns that "'format' is only valid for 'File' type parameters ... will be ignored" for
   anything else ([process.py](https://github.com/common-workflow-language/cwltool/blob/main/src/cwltool/process.py)).
   WDL's `File` has no format ([WDL 1.3](https://github.com/openwdl/wdl/blob/wdl-1.3/SPEC.md)). EDAM, which CWL
   points at, has a branch for Data and another for Format ("Format is_format_of Data"), and says a Data concept
   MUST have a Format concept ([editors guide](https://edamontologydocs.readthedocs.io/en/latest/editors_guide.html)).
   Practice follows the easy half: of 138 EDAM terms in my nf-core sample, 130 are `format_` terms and 7 are `data_`
   terms. Both mistakes in the composition test (a commit where a branch is wanted, dollars where cents are wanted) are
   plain strings and numbers that no file format would catch.
2. **steal: the receiver lists the words it accepts; match is exact.** CWL: an input's `format` is "one or more IRIs"
   and "If no ontology is available, file formats may be tested by exact match"
   ([CommandLineTool](https://www.commonwl.org/v1.2/CommandLineTool.html)). The subclass walk lives in
   [cwl-utils](https://github.com/common-workflow-language/cwl-utils/blob/main/src/cwl_utils/file_formats.py)
   (`formatSubclassOf`) and needs the ontology loaded through `$schemas`. Galaxy lists formats too
   (`format="sam,bam"`) and lets a subclass fit, as in "fasta may be an aligned fasta that subclasses Fasta"
   ([tool schema](https://docs.galaxyproject.org/en/latest/dev/schema.html)). A list on the receiving side is the cheap
   half of an ontology. It needs no file fetched and no reasoner, and JSON Schema already writes it as `anyOf`.
3. **avoid: a meaning field that may stay empty will stay empty, and the check stays silent.** nf-core's schema lets
   `ontologies` be omitted (`required` is only `type` and `description`,
   [meta-schema.json](https://github.com/nf-core/modules/blob/master/modules/meta-schema.json)). In my sample the key
   is on 353 of 356 file fields and empty on 232 of them. CWL's user guide says "do not add a file format initially for
   quick development" ([file formats](https://www.commonwl.org/user_guide/topics/file-formats.html)). And `cwltool`
   compares formats only when a value is bound (`builder.py` calls `check_format`; `checker.py` never mentions
   format), where a file with no format going to an input that wants one is "File has no 'format' defined". Do the
   check before run, and say so when one side is silent.
4. **steal: check from the receiver's side, with three results, and list the real names.** `cwltool` compares records
   by looking only at the sink's fields, so extra source fields pass, and it returns pass, warning or exception: strict
   (every source type fits) passes, non-strict ("at least one source type must match") warns "may be incompatible",
   and none fits is an error ([checker.py](https://github.com/common-workflow-language/cwltool/blob/main/src/cwltool/checker.py)).
   For a name the process does not have it says "'x' is not an input parameter of <process>, expected a, b, c". Agrees
   with the S3 rule in flow-types.md; adds the warn tier and the "expected" list.
5. **steal: the declaration stands alone, and a slot can be a declaration with no program behind it.** CWL's
   `Operation` "specifies an input and output signature, but does not provide enough information to be executed", and
   a tool "with a compatible signature" can be bound to it
   ([Workflow spec](https://www.commonwl.org/v1.2/Workflow.html), Operation). This confirms the settled design. It
   names one use: the same route rule, run on two whole declarations, says whether program Y can stand in for X.
   No new code; flow-types.md's evolution rules already do it.
6. **avoid: wiring by expression, and operators that cannot be typed.** In `cwltool`, `check_types` starts with
   `if valueFrom is not None: return "pass"`, so any step input with an expression is not checked at all
   ([checker.py](https://github.com/common-workflow-language/cwltool/blob/main/src/cwltool/checker.py)). Nextflow's
   `|` and `&` operators are "not supported when static typing is enabled"
   ([workflow](https://docs.seqera.io/nextflow/workflow)). Our line stays a thin front end over flow data, every route
   names its fields, and no field holds code. Agrees with flow-security.md and flow-shells.md (no `eval`).
7. **steal: `requirements` must be met or the run is refused; `hints` may be ignored.** CWL: "a requirement is listed
   which is not recognized ... it is a fatal error and the implementation must not attempt to run the process"; hints
   only warn ([Workflow spec](https://www.commonwl.org/v1.2/Workflow.html), section 3.3). WDL 1.2 and later split the
   same way: "A task execution never fails due to the inability of the execution engine to recognize or satisfy a
   hint" ([WDL 1.3](https://github.com/openwdl/wdl/blob/wdl-1.3/SPEC.md)). CWL adds a rule for new fields: extras
   "must use a namespace prefix", and an extension "which modifies execution semantics must be listed in the
   requirements field". That is how three authors extend a declaration without breaking each other.
8. **steal: every document names the language version it was written for.** CWL: every document "must declare the
   cwlVersion", and "An implementation must not expose a newer feature when executing a document that specifies an
   older version". WDL starts every file with `version 1.3`, and an import must have "the same major version and a
   minor version less than or equal" to the importer. Galaxy's `profile` is the proof you need it: its list has
   six behavior changes at 16.04 alone, among them "Use non zero exit code as default stdio error condition (before
   non-empty stderr)" ([tool schema](https://docs.galaxyproject.org/en/latest/dev/schema.html)). Versioning the
   language is a second axis beside flow-ecosystem.md's pins on programs.
9. **steal, with a gap to close: pin what runs and what describes it.** CWL pins the environment well: `dockerPull`
   "Can contain the immutable digest", and a hidden `ENTRYPOINT` is "discouraged due to reproducibility concerns"
   ([CommandLineTool](https://www.commonwl.org/v1.2/CommandLineTool.html), DockerRequirement). WDL recommends "the
   digest or a specific version tag rather than `latest`". Snakemake pins wrappers and modules by tag or commit and
   conda environments by `*.pin.txt`
   ([modularization](https://snakemake.readthedocs.io/en/stable/snakefiles/modularization.html),
   [deployment](https://snakemake.readthedocs.io/en/stable/snakefiles/deployment.html)). But a CWL tool has no
   version field of its own (its fields are `id`, `label`, `doc`, `cwlVersion`, `intent` and the rest), so the
   description is not pinned, only the software. flow-ecosystem.md pins the description by digest; this says to pin
   the runtime too, where a program wraps one.
10. **steal: put the failure classes in the declaration, and never make an ignored failure a success.** CWL has three
    exit-code lists, `successCodes`, `temporaryFailCodes` and `permanentFailCodes`, and an engine "may choose to retry"
    a temporary one ([CommandLineTool](https://www.commonwl.org/v1.2/CommandLineTool.html)). Galaxy maps exit ranges to
    levels `log`, `qc`, `warning`, `fatal`, `fatal_oom`, and `fatal_oom` "might be resubmitted"
    ([tool schema](https://docs.galaxyproject.org/en/latest/dev/schema.html), stdio). Nextflow's `errorStrategy` has
    `terminate` (default), `finish`, `ignore`, `retry`, and `ignore` ends the run "successfully" with exit 0 unless
    `failOnIgnore` is set ([errorStrategy](https://docs.seqera.io/nextflow/reference/process/directives/error-strategy)).
    None of them lets a flow route on a failure, and in CWL any permanent failure fails the whole workflow. Ours
    routes failures as reserved answers, so the useful part to copy is the temporary-versus-permanent split.
11. **avoid: an open bag that carries identity.** CWL says input metadata "may be represented ... using input
    parameters which are explicitly propagated to output" and leaves better facilities to later versions
    ([Workflow spec](https://www.commonwl.org/v1.2/Workflow.html), 2.5). nf-core's answer was the `meta` map, "a Groovy
    unordered key-value list" with two standard keys
    ([meta maps](https://nf-co.re/docs/developing/components/meta-map.html)). Its 2026 guideline update moves the
    required keys to the top of a typed record so a module "will no longer have a silent requirement on meta fields"
    ([types and records](https://nf-co.re/blog/2026/types-and-records/)). Our keys (`about`, round, subject) are
    declared fields from the first day. Agrees with flow-delivery.md and flow-gates.md (keyed rounds).
12. **steal: a conformance file of cases.** The CWL 1.2 suite is one YAML file of 287 entries, each a tool, a job and
    an expected output or `should_fail: true` (22 of them), and 82 carry the tag `required`
    ([conformance_tests.yaml](https://github.com/common-workflow-language/cwl-v1.2/blob/main/conformance_tests.yaml)).
    It is how independent implementations in different languages agree. The composition test already has 28 route
    cases. Published as JSON next to the flow data schema, they are the contract for a checker in another language.

**Also noted (cycles).** CWL 1.2 refuses a cycle ("The following steps have circular dependency"). The 1.3 draft adds
a `loop` step whose `when` field "is mandatory", and `cwltool` rejects a loop without one
([1.3-dev](https://www.commonwl.org/v1.3/Workflow.html),
[checker.py](https://github.com/common-workflow-language/cwltool/blob/main/src/cwltool/checker.py)). Nextflow's
preview recursion has `.until { }` and `.times(n)`, a condition and a cap
([workflow](https://docs.seqera.io/nextflow/workflow)). Ours are always capped. Agrees with flow-patterns.md.

---

## CWL

**What a step is.** A process is a function from an input object to an output object, validated at both ends
([Workflow spec](https://www.commonwl.org/v1.2/Workflow.html), 3.2). A `CommandLineTool` is a non-interactive program
that "is invoked on some input, produces output, and then terminates"; the 2021 paper lists what CWL cannot do:
"Safe interaction with stateful (web) services", "Real-time communication between workflow steps", "Advanced
control-flow techniques beyond conditional steps", "Runtime workflow graph manipulations" and "Workflows that contain
cycles" ([paper](https://arxiv.org/abs/2105.07028), section 3.2). Our steps are long-lived, answer people, and loop.
That is outside CWL's scope, so we copy its declarations and its checker's habits, not its runner.

**Types.** Schema Salad, "Semantic Annotations for Linked Avro Data", gives Avro-style types: null, scalars, `File`,
`Directory`, record, enum, array, union, with `T?` for nullable and `T[]` for arrays
([Schema Salad](https://www.commonwl.org/v1.2/SchemaSalad.html)). Its reason to exist: otherwise one keeps a JSON
schema, a JSON-LD context, an RDF schema and human docs in step by hand. One file does all four jobs. That is our
"the declaration is the single source" (flow-shells.md).

**Three spellings.** A list of inputs can be a verbose array, a map to full objects, or a map to just the type, and
"Consumers of CWL must support all three options" ([CommandLineTool](https://www.commonwl.org/v1.2/CommandLineTool.html),
2.2.1). A learner meets all three in other people's files. Our settled rule (one syntax, the most explicit) is right.

**Meaning.** `format` is an IRI "of a concept node ... preferably defined within an ontology", checked as "the same,
owl:equivalentClass or rdfs:subClassOf the format required". A document lists ontologies in `$schemas`, and
`$namespaces` gives short prefixes, so `edam:format_2572` expands to a full IRI. `intent` names what the process does
(EDAM Operation concepts such as Alignment). Three of the required conformance tests are about format checking (exact,
subclass, equivalent class), so every conforming engine must do the reasoning. In `cwltool` the check runs when a file
is bound, and the user guide says it "can do some basic reasoning based on file formats and warn you if there seem to
be some obvious mismatches"; I could not find that warning in `checker.py`, where only types and `secondaryFiles` are
compared.

**Wiring.** A step input has `source` (one or a list), `default`, `valueFrom` (an expression) and a merge rule.
"A workflow step can only begin execution when every data link connected to a step has been fulfilled", so the only
join is the AND join. For skipped steps (`when` false gives nulls) `pickValue` offers `first_non_null`,
`all_non_null` and `the_only_non_null`. The last is a runtime error if more than one value arrives, meant for "Switch
type patterns where developer considers more than one active code path as a workflow error". That is our
two-writers defect (flow-gates.md, flow-patterns.md), caught at run time. Our checker catches it before the run
(D6 in flow-language-index.md), which is better where the shape allows it. `scatter` wraps input types in arrays and
output types in arrays; an empty list does no work and gives empty outputs. This lines up with flow-gates.md's family
steps. Multiple links, scatter, expressions and sub-workflows each need their own `...FeatureRequirement` declared
first. That is ceremony per feature; I found no evidence either way on whether people trip on it.

**Version and environment.** `cwlVersion` is required at the root, and "minor versions do not alter the required
features of the major version" ([paper](https://arxiv.org/abs/2105.07028), section 3). `SoftwareRequirement` lists a
package with versions and IRIs such as a bioconda page. A packed document (`$graph`) holds a workflow with all its steps
in one file, a bundle for sharing.

## WDL

Typed, and strict about shapes: two structs are compatible when they have "the same number of members", identical
names and coercible member types, so unlike `cwltool`'s record check and Nextflow records, extra members do not fit
(["Struct-to-Struct Coercion"](https://github.com/openwdl/wdl/blob/wdl-1.3/SPEC.md) in WDL 1.3). Enums arrived in 1.3 and match
only if "the choices exactly match, including the order": an order that matters in a closed set is a trap we avoid
(our cases are a set, keyed by name). `requirements` has `container` (a URI or a list of equivalent URIs, default
`"*"` meaning any environment), `max_retries` (default 0) and `return_codes`. The old `runtime` section "is mutually
exclusive with `requirements` and `hints`", a sign of how a split lands in a living language: both forms stay for a
version. Imports are by URI with no digest in the spec. A file with no `container` runs wherever the engine likes, and
the spec only "strongly suggested" one.

## Nextflow and nf-core

**Typing arrived late and opt in.** Static typing is a preview in 25.10 and 26.04, turned on per script by
`nextflow.enable.types = true` plus the strict parser, and "A script with nextflow.enable.types = true cannot also
contain legacy process or workflow definitions" ([static typing](https://docs.seqera.io/nextflow/static-typing)).
Typed processes take records: "If the incoming record has additional fields not declared by the process input, they
are ignored", a missing field "will fail", and a null fails the task unless the type ends in `?`
([typed processes](https://docs.seqera.io/nextflow/process-typed)). That is width subtyping, the same rule as S3. Typed
workflows check `take:` and `emit:` at the call, and a whole pipeline can be called as one workflow with a record of
params (26.10, marked experimental) ([typed workflows](https://docs.seqera.io/nextflow/workflow-typed)). The lesson for
us is the order of events: the untyped language came first, and the typed mode is a second language that cannot mix with
the first. We are typed from day one.

**What carried data before records.** The `meta` map, with the cost in lesson 11. The 2026 guideline update also
records two bugs that are really identity bugs: "Any records returned by a typed function ... have a different hash on
every run, causing processes to never resume" (fixed in 26.10.4), and staged script files "weren't being accounted for
in the process hash" (fixed in 26.10.6) ([types and records](https://nf-co.re/blog/2026/types-and-records/)). A digest
must be the same on every run and must cover everything that changes behavior. flow-ecosystem.md already asks for
canonical JSON; add two tests (same digest across two runs and across two host languages; a changed description
changes the digest).

**What nf-core module files say.** Each module has a `meta.yml` with typed inputs and outputs, a file `pattern`, and an
optional `ontologies` list of EDAM IRIs. The rule that every module report each tool's version is stated as MUST
([module spec](https://nf-co.re/docs/guidelines/components/modules), section 9): a version is declared and also
reported by the running thing. That is flow-ecosystem.md's D37 (the `started` fact carries the digest) from another
direction. My count, 2026-12-08, on `master`: 2,178 module `meta.yml` files; every 30th taken (73 files, by path
order, no other selection). They hold 356 file fields and 353 `ontologies` keys, 232 of them empty (`[]`), so
121 carry at least one term. 42 of the 73 modules (58%) carry a term somewhere. The 138 terms split 130 `format_`,
7 `data_`, 1 `topic_`. A GitHub code search the same day finds 1,670 of 2,436 `meta.yml` files naming
`edamontology` (an estimate, and it includes subworkflows), which agrees on the module level.

**Pipes.** DSL2's `|` chains and `&` forks ("call multiple processes in parallel with the same channel(s)") exist
only in the legacy syntax. The page does not say why; the plain reading is that they could not be typed.

**Containers and cache.** A container is set per process, and the task hash includes the container image
([container](https://docs.seqera.io/nextflow/container), [cache](https://docs.seqera.io/nextflow/cache-and-resume)).
Registry modules (26.04) pin a version with "automatic integrity checking via checksums"
([modules](https://docs.seqera.io/nextflow/modules)).

## Snakemake

A rule's types are file paths: named inputs and outputs with wildcards, and the graph is inferred from which rule
makes which file. There are no types on values. Where independent authors meet it behaves like our problem in
miniature. "When two rules can produce the same output file, snakemake cannot decide ... an AmbiguousRuleException is
thrown", and the way out is an explicit `ruleorder` ([rules](https://snakemake.readthedocs.io/en/stable/snakefiles/rules.html)).
That is the two-writers defect again, refused and left to the author, never guessed. A module is imported with
`use rule * from other_workflow as other_*`, the `as` prefix exists "to avoid rule name conflicts", the module "is
evaluated in a separate namespace", and information goes in only through an explicit `config`
([modularization](https://snakemake.readthedocs.io/en/stable/snakefiles/modularization.html)). That supports
flow-ecosystem.md's `uses` table (names are local, imports are explicit). A rule can run a CWL tool by URL, and the
docs advise a URL "that includes the commit": a CWL declaration pinned by commit is the contract across two engines.
Checkpoints re-read the graph after a step runs, which is the dynamic part we leave to families and gates.

## Galaxy

A tool is one XML file with typed `<param>`s, `<outputs>`, `<requirements>`, `<tests>` and `profile`
([tool schema](https://docs.galaxyproject.org/en/latest/dev/schema.html)). Four details matter. First, formats are
server vocabulary: "The valid values for format can be found in /config/datatypes_conf.xml.sample", and for discovered
datasets "Extensions that are not datatypes on the Galaxy server are set to data". An unknown word turns into the
catch-all, quietly. Second, `format_source="input1"` makes an output's format "the same as that of an input dataset":
a relation between an output's word and an input's word, with no new word. Third, `<conversion>` asks Galaxy to run a
registered converter when a tool wants another format. Fourth, tests live in the tool file. The `version` of the tool
"should be increased with each new version" and the wrapper's version "can be independent of the underlying tool",
which matches our program versus the thing it wraps. Its `edam_topics` and `edam_operations` tags are the same
`intent` idea as CWL's.

## EDAM

EDAM is "divided into 4 main sections: Topic, Operation, Data (incl. Identifier), and Format"
([README](https://github.com/edamontology/edamontology)). The guide reads like a dictionary policy: a format needs a
comprehensive description and a link to it, "MUST NOT include formats which are specific to single tools only, unless
heavily used", and an Identifier "SHOULD specify a regular expression pattern". Editors and developers run it, with a
leader "having the final say where necessary", and new terms are requested through GitHub
([governance](https://edamontologydocs.readthedocs.io/en/latest/governance.html),
[FAQ](https://edamontologydocs.readthedocs.io/en/latest/faq.html)). That is the opposite of first come first served
and shows the price of a curated list: staff and a queue. For a dictionary of a few dozen words
(flow-ecosystem.md) a curated gate is too heavy; a one-line "link to what it means" rule is not.

## The reproduction study

A 2023 study re-ran workflows from the Snakemake workflow catalog (SWC) and the nf-core registry: "only 51% of nf-core
workflows and 11% of SWC workflows have even crash-free reproducibility"
([paper](https://par.nsf.gov/servlets/purl/10465273), [doi](https://doi.org/10.1145/3589806.3600037)). Its
background names unpinned environments ("retrieving the 'latest' dependency may stop working at some point"), and its
discussion finds the Snakemake catalog has no place for "an example invocation", advises "example data that runs out of
the box", and says opaque container images "may be reproducible but are not ideal". I could not read its findings
pages (see the end), so its failure-mode table is not used. What it supports without them: pin what runs, and ship an
example with every declaration (the Galaxy `<tests>` idea; our conformance file).

---

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

### P1. A word on any field; a word says what, never how

- A word may sit on any leaf: strings, numbers, ids. (Placeholder: the S5 `format` carrier from the composition test.
  Lesson 1 does not settle C20 in flow-language-index.md; CWL uses its own `format` key, not JSON Schema's.)
- The sheet gets one rule: a word names the thing (`git.commit`), not its encoding. Encodings stay in the JSON type,
  `pattern` and range. One word per field. If a value has two real meanings, split the field.
- Cost: 3 lines on the agent sheet, 1 check in the dictionary lint (a word that names an encoding such as `hex` or
  `json` is flagged). About 25 lines.
- Agrees with the composition test (S5) and flow-ecosystem.md P4. Extends flow-types.md (b) 3 from "names for important
  types" to "any field".

### P2. A receiver may list several words; no subclass reasoning in v1

- A receiver field lists the words it takes (JSON Schema `anyOf` of `format`s, which needs no new keyword). A sender
  states one. Match is string equality against the list.
- Why not subclasses: CWL's reasoning needs the ontology fetched and loaded, and the checker would have to read the
  dictionary. flow-ecosystem.md P4 says the checker never reads it; this keeps that true.
- Tripwire: if two words are always listed together in more than three published declarations, that is a subclass
  waiting. Revisit then, with the data.
- Cost: about 30 lines in the checker, 20 in tests. Agrees with flow-ecosystem.md P4 (equality only).

### P3. Unstated meaning is a warning, not silence

Three results, as in `cwltool`: **pass**, **warn**, **error**.

| Sender states | Receiver states | Result |
| --- | --- | --- |
| word A | word A, or a list holding A | pass |
| word A | word B, no A in its list | error, names both ends |
| none | a word | warn `flow/unstated-meaning` (placeholder code), hint "the sender does not say what `head` is" |
| a word | none | pass (the receiver asked for nothing) |
| none | none | pass |

- Why: the composition README says a missing word "quietly falls back to S3". In nf-core, missing is the common case
  (232 of 353). The warn row costs the receiver's author nothing and shows only where a receiver cared enough to
  write a word.
- Risk: noise. Mitigation: it fires only for fields whose receiver names a word, and C17 in flow-language-index.md
  (quiet once per flow, never behind a flag) applies.
- Also: when a mapped field is not on the receiver, list the receiver's fields, as `cwltool` does ("expected a, b,
  c"). Agrees with flow-usability.md (errors stand alone).
- Cost: about 35 lines plus 15 in tests. Conflicts mildly with the composition README (silent fallback); agrees with
  flow-patterns.md's tiers (a warning that names a fix).

### P4. Words evolve like fields

- Output gains a word: safe. Output loses or renames a word: re-check warns or errors at every saved line that read it.
  Input gains a word: breaking (the receiver got stricter). Input loses a word: safe.
- Which is flow-types.md's "opposite evolution rules for inputs and outputs", stated for words. No new code beyond the
  evolution check; 4 test cases.

### P5. `needs` versus `hints`, and prefixed extensions

- A declaration has `needs` (a flow refuses to start if the runner cannot meet one) and `hints` (ignored, may warn).
  An unknown field is allowed only if it carries a prefix (`acme.x`), and a prefixed field that changes behavior must
  be under `needs`.
- Why: three authors, different host languages, a field one has and another has not heard of.
- Agrees with flow-security.md (D19, `needs` and `reads`). Adds `hints` and the prefix rule. About 40 lines.

### P6. A language version in every declaration

- A declaration carries the language version it was written for (placeholder: `flow: 1`). The checker never turns on a
  newer rule for an older declaration, and refuses a declaration newer than itself, naming both versions.
- Galaxy's `profile` list (more than twenty behavior changes since 2016) shows it will be needed. About 20 lines.
- Agrees with flow-ecosystem.md (programs are pinned by digest); this is a different axis.

### P7. Failure kinds in the declaration

- A program that wraps a command can publish which exit codes are `ok`, `temporary` and `permanent` (CWL's three
  lists). A `temporary` failure may be retried within the caps; a `permanent` one goes out as the reserved `error`
  answer with its kind. A retry route on a permanent kind is a checker warning.
- Open: whether this belongs to a connector adapter and not the core declaration. Agrees with flow-patterns.md (caps
  end in a named answer) and flow-delivery.md (reserved answers). About 30 lines.

### P8. A conformance file

- One JSON file of cases: flow data, declarations, and the expected diagnostics (`should_fail`, code and place). The
  28 route cases from the composition test are the first 28 rows. Any host-language checker runs it.
- Cost: about 250 lines (data plus a runner), 6 to 8 agent hours. Conflicts with nothing. Do after the first trial in
  decision 7 of flow-language-index.md, since the cases will change.

### A trace that tries to break P1 to P4

Four authors, no shared package. Words are placeholders. `[x]` is the word on a field.

```text
build  pushed  { head: string [git.commit] }        author A (output)
build  fix     { head: string [git.commit] }        author A (input)
ci     red     { sha:  string [git.commit] }        author C (output)
deploy ship    { head: string [git.branch] }        author B (input)
lint   clean   { head: string }                     author D (output, no word)
notify ping    { ref:  string }                     author B (input, no word yet)
```

| Round | Change | Result |
| --- | --- | --- |
| 1 | `build.pushed -> deploy.ship { head }` | error: `git.commit` against `git.branch`, both ends named |
| 1 | `ci.red -> build.fix { head: sha }` | pass |
| 1 | `lint.clean -> build.fix { head }` | warn `flow/unstated-meaning` (today: silent pass) |
| 1 | `build.pushed -> notify.ping { ref: head }` | pass (the receiver asked for nothing) |
| 2 | C publishes v2: `sha` loses its word | the saved `ci.red` line re-checks: pass becomes warn |
| 3 | C publishes v3: the word becomes `git.rev` | re-check: error, both ends named. Nothing can say `git.rev` means the same |
| 4 | C publishes v4: description text only | digest changes, re-check passes with no message, lock updates |
| 5 | D publishes v2: `head` gains `[git.commit]` | the round 1 warn goes away (an output gained a word: safe) |
| 6 | B publishes `notify` v2: `ref` gains `[git.branch]` | the saved `build.pushed -> notify.ping` line now errors (`git.commit` against `git.branch`) |

Where it holds: every row gives one answer without reading a dictionary. Where it nearly breaks: round 3 is a rename
that nobody can tell from a different meaning. Only the author can say, so the dictionary file for `git.commit` would
carry a `replaced-by` line (flow-ecosystem.md P4 has `deprecated`), which only the hint reads, never the checker. Round
6 is the sharp one: adding a word to an input breaks other people's saved flows, so it is the same kind of change as
adding a required field. Advice for authors: put a word on an input only when a wrong bind has really happened.

---

## What this cannot tell us

- **Whether people will write words.** The one measurement I have (nf-core, 73 modules) says that when a word is
  optional about two thirds stay empty and the words that get written are encodings. It cannot tell if a one-line word
  on a string behaves differently, or if a warning moves it. That needs the first-contact trial.
- **Whether the warn tier is worth its noise.** There is a precedent for three results but no data on warnings
  ignored. Count them in the trial.
- **How often CWL or Galaxy users hit a format mismatch in practice.** I found no study. The cwltool user guide claims
  format warnings I could not find in source.
- **Whether subclass reasoning is ever needed.** CWL, Galaxy and EDAM have it; I found no usage numbers. P2's tripwire
  is a guess at a trigger.
- **Anything about long-lived steps, people or cycles.** These systems run batch jobs to completion (CWL's paper says so).
  Their typing carries over; their run model does not.
- **Cost figures** are estimates from the line counts of the existing prototype, not measured.

## Sources not read, or read only in part

- The reproduction study's findings pages (4 to 7 of the PDF) have no text layer and I had no OCR. I read the
  abstract, the method, the discussion and the validity section only; the failure-mode table and survival figures are
  not used. The paper's 51% and 11% figure is from the validity section. Not read: its tables.
- The Nature Methods perspective on workflow managers (paywalled): not read.
- The CWL, WDL, Galaxy and Snakemake specs are long. I read the sections named above in full and searched the rest by
  keyword (the WDL 1.3 spec is about 14,000 lines; Snakemake's rules page about 3,200). A claim that something is
  "absent" (for example, no version field on a CWL tool) rests on the field table I read, not on the whole spec.
- Galaxy: I read the tool schema page. I did not read the datatype registry source or Tool Shed documents, so "formats
  are server vocabulary" rests on the schema page's text.
- Nextflow: I did not read the "Strict syntax" page or the typed-operators page, and the migration tutorial only as
  search titles. The docs label static typing both "Added in version 26.10" and "preview in 25.10 and 26.04"; I
  report the preview line.
- EDAM: I read the README, editors guide, governance and FAQ, not the ontology file or the deprecation guidelines.
- `cwltool`: I read `checker.py`, and the format code in `builder.py` and `process.py`. I did not read the rest, so
  "formats are not checked statically" means "not in `checker.py` or the places I searched".
- nf-core counts: GitHub code search totals are estimates. The 73-file sample is every 30th module by path, and I
  counted by pattern (`ontologies:` keys, `[]`, `edamontology.org`), not with a YAML parser.
- Not read at all: Dockstore, WorkflowHub, BioContainers, `cwl-upgrader`, the WDL compliance tests.
- Web search only found pages. No summarizing fetch tool was used for any claim.
