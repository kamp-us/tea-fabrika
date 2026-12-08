---
summary: Do independent authors really write meaning words (non-standard `format`, x- keys, units) on plain string and number fields in public JSON Schema and OpenAPI corpora and MCP tool schemas, do same-name-different-meaning mismatches bite, and should a plain sender into a word receiver be an error, a warning or a silent pass.
---

# Do authors write the meaning word, and does a missing one bite?

Gap read for q01. Today is 2026-12-08. Builds on [flow-meaningcarrier.md](flow-meaningcarrier.md),
[flow-cwl.md](flow-cwl.md) and the
[composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md).
Nothing here overrules a settled ruling. One conflict between earlier files is listed for the owner at the end.

## Answer first

**Unprompted, independent authors almost never write a meaning word. Plan on a word being absent.**
Across 1.70 million string and number fields in three public corpora, a non-standard `format` sits on 0.02% to 1.0% of
fields. A `unit`, `semanticType`, `rdfType` or `ontology` key sits on 0 of them. Standard names (`date-time`, `uuid`,
`uri`, `email`) are far more common: 2% to 20% of fields. So S5's meaning rule has free coverage only where the word is
already a standard name.

- **How sure: high** on "rarely written". Three corpora I counted myself (grade B) agree with each other, and with an
  earlier measurement of about 30,000 GitHub schemas (grade C, `format` on 4.44% of strings, top five formats all standard
  or near-standard). Every count below was checked against the source file with an independent `jq` count on six APIs.guru files.
- **Same word, many spellings.** In APIs.guru, 38 non-standard spellings of "a date or time" appear across 55 providers.
  Of 224 non-standard words, 188 are used by one provider only. No shared dictionary formed on its own.
  **How sure: moderate.** The grouping into kinds is my reading, one reader, no second coder.
- **Same name, same shape, different meaning is real.** Among providers that state a unit, `timeout` is seconds for 13
  and milliseconds for 3; `timestamp` is seconds for 7 and milliseconds for 4; `amount` is minor units for 14 and major
  units for 4. And 32% to 79% of providers state none. **How sure: moderate** that it exists and costs
  (one A-to-C study plus one official incident report plus my counts). **Low** on how often it causes a real bug in JSON
  interfaces: I found no study that measures it. The nearest study measures code, not interfaces, and says itself that no
  authoritative estimate exists.
- **Plain sender into word receiver: warn.** Checked in cwltool (run), Galaxy (source) and Nushell (source). Nobody
  errors statically when the sender merely says nothing. cwltool passes the static check and then fails at run time,
  after the sender has already run. A hard error would block most routes between independent authors. A silent pass is
  S4. **How sure: moderate (75%)**, up from the index's 70%. The measured silence of authors is the main reason: an
  error rule would fire on nearly every cross-author route into a word receiver.

## Evidence table

Grades: A spec or proof, B source read or a run, C measured study, D official docs, E practitioner report.
Stance: steal, avoid, open.

| Claim | Source | Grade | Stance |
| --- | --- | --- | --- |
| Non-standard `format` is on 0.99% of fields in APIs.guru, 0.16% in SchemaStore, 0.02% in MCP tool schemas | my counts, below | B | open |
| Leaf keys `unit`, `semanticType`, `rdfType`, `ontology`: 0 hits in 1.70M fields | my counts, below | B | open |
| `format` is on 4.44% of strings in about 30,000 GitHub schemas; top five are standard | [Empirical Analysis of JSON Schema Use](https://cs.rit.edu/~dataunitylab/uploads/publications/Alsulami2021.pdf) | C | open |
| 38 spellings of a date or time, 224 words, 188 used by one provider | my counts, below | B | avoid |
| Same-named `timeout`, `duration`, `timestamp`, `amount` carry different stated units across providers | my counts, below | B | open |
| A custom scalar is for "additional semantic meaning"; the spec only says services "should" give a `@specifiedBy` URL | [GraphQL spec](https://spec.graphql.org/September2025/) | A | avoid |
| Apollo composition does nothing for scalars: "we have nothing specific to do for scalars" | [merge.ts](https://github.com/apollographql/federation/blob/main/composition-js/src/merging/merge.ts) | B | avoid |
| Federation identifies an entity by type name plus `@key` fields | [entities docs](https://www.apollographql.com/docs/graphos/schema-design/federated-schemas/entities/intro) | D | avoid |
| Table Schema `rdfType` "MAY be provided"; nothing says a consumer checks it | [Table Schema](https://datapackage.org/standard/table-schema/) | A | avoid |
| schema.org checkers "are not obliged to treat unexpected structures as errors"; `unitCode` takes a UN/CEFACT code or URL | [data model](https://schema.org/docs/datamodel.html), [unitCode](https://schema.org/unitCode) | D | steal (warn tier) |
| Dimension types: a well-typed program has no dimension errors; plain numbers are dimensionless | [Programming languages and dimensions](https://www.cl.cam.ac.uk/techreports/UCAM-CL-TR-391.html) | A | open |
| F#: units are erased at run time; a plain value into a unit slot is a compile error with an explicit escape | [Units of Measure docs](https://github.com/dotnet/docs/blob/main/docs/fsharp/language-reference/units-of-measure.md) | D | steal (escape) |
| 213 ROS systems: unit inconsistencies in 11%, 87% true positive when high confidence; "no authoritative estimate" of frequency | [Lightweight Detection of Physical Unit Inconsistencies without Program Annotations](https://par.nsf.gov/servlets/purl/10059721) | C | open |
| Many flagged unit mismatches are intentional; reporting all as errors costs trust; tier them | [Is it a Bug? Understanding Physical Unit Mismatches in Robot Software](https://clairelegoues.com/assets/papers/canelas2024physunits.pdf) | C | steal (tiers) |
| One mixed-unit file lost a spacecraft | [Mars Climate Orbiter Mishap Investigation Board Phase I Report](https://llis.nasa.gov/llis_lib/pdf/1009464main1_0641-mr.pdf) | D | open |
| cwltool: plain File into a format-requiring step passes `--validate`, fails at run time | run, cwltool 3.3.20261106131234 | B | avoid (late) |
| cwltool: named File into a different named step also passes `--validate`, fails at run time | same run | B | avoid (late) |
| Galaxy editor: sender with unknown format (`input`, `_sniff_`) is accepted; a known other format is refused | [terminals.ts](https://github.com/galaxyproject/galaxy/blob/dev/client/src/components/Workflow/Editor/modules/terminals.ts) | B | steal (unknown vs wrong) |
| Nushell: unrelated static types are a parse error; an `any` sender passes parse | [ty.rs](https://github.com/nushell/nushell/blob/main/crates/nu-protocol/src/ty.rs), [type_check.rs](https://github.com/nushell/nushell/blob/main/crates/nu-parser/src/type_check.rs) | B | steal (error only when both known) |

## How I measured (sampling rules)

All three corpora were downloaded whole or sampled by a stated, seeded rule, then walked by one script. The whole
count runs in about 3 seconds per corpus once downloaded. The MCP probe is the slow part (233 seconds).

- **A field** ("leaf") is any JSON object that has `type` string, number or integer (or a list holding one), or has a
  string `format` and only schema keywords. I skipped the contents of `example`, `examples`, `default`, `enum` and
  `const`. APIs.guru's own `x-origin` entries (`{format: "swagger"}`) are not fields; the first pass counted them by
  mistake and I fixed the rule.
- **Standard name** is any value in JSON Schema 2020-12 section 7.3 (19 names), the OpenAPI spec (`int32 int64 float
  double byte binary password`), the [OpenAPI format registry](https://spec.openapis.org/registry/format/index.html)
  (53 values), or the draft-03 legacy list (12). Everything else is **non-standard**.
- **Independent unit** (a "group"): APIs.guru provider; SchemaStore repository owner and name (or host, or the
  schema's own file for those served by SchemaStore); MCP registry namespace, with one URL per host.
- **Dedupe:** two files with the same size and the same field tally count once (APIs.guru 19, SchemaStore 13, MCP 331).
- **Kinds of word** (my rule, fixed before counting; first match wins): *type-echo* repeats a machine type (`string`,
  `uint`); *time* is a date, time or duration under a non-standard spelling; *syntax* says how a value is written
  (`url`, `guid`, `cron`, `path`); *meaning* says what a value is in a domain (`money`, `iso-country-code`,
  `phone-number`, `user-id`); *prose* is a sentence pasted into `format`. The whole word list is reproducible from the
  rule; I did not keep the scripts in this repo.
- **Meaning-bearing x- key** (also fixed first): a key whose job is to say what a value denotes or how sensitive it is
  (`x-is-money`, `x-currency-field`, `x-secret`, `x-ms-secret`, `x-jdx-personal-data`, `x-logical-reference`,
  `x-is-msdate`, `x-mimetype`, `x-format`, `x-type`, and 12 more). Editor, layout, codegen and docs keys do not count.

## Counts

| Measure | APIs.guru | SchemaStore | MCP registry |
| --- | --- | --- | --- |
| Files read with fields (of listed) | 2,497 of 2,529 | 1,552 of 1,653 | 2,927 of 3,278 reached |
| Independent groups | 666 | 1,288 | 2,700 |
| String and number fields | 1,029,215 | 412,111 | 262,757 |
| Any `format` | 21.2% | 2.16% | 2.49% |
| Standard-name `format` | 20.2% | 2.0% | 2.47% |
| **Non-standard `format`** | **10,235 = 0.99%** | **674 = 0.16%** | **64 = 0.024%** |
| Files with at least one | 465 = 18.6% | 77 = 5.0% | 7 = 0.24% |
| Groups with at least one | 157 = 23.6% (CI 20.5 to 26.9) | 68 = 5.3% (CI 4.2 to 6.6) | 7 = 0.26% (CI 0.13 to 0.53) |
| "Meaning" kind only: fields | 1,028 = 0.10% | 78 = 0.02% | 2 |
| "Meaning" kind only: groups | 28 = 4.2% | 5 = 0.39% | 1 |
| Any x- key on a field | 2.09% | 0.64% | 0.30% |
| Meaning-bearing x- key: fields (groups) | 402 (10) | 392 (5) | 10 (2) |
| `unit`, `semanticType`, `rdfType`, `ontology`, `entity` on a field | 0 | 0 | 0 |
| Description names a unit or code in words (heuristic) | 0.99% | 0.46% | 1.58% |
| `pattern` (a meaning hidden in a regex) | 2.06% | 16.1% | 3.85% |

CIs are Wilson 95%. APIs.guru without the four giant providers (Azure, AWS, Google, Microsoft; 1,219 files) gives
1.00% of fields and 23.4% of providers, so the giants do not drive the result. Zero hits in 1.70 million fields puts
the upper 95% bound for `unit` and friends below 0.0002% (rule of three).

Word kinds, non-standard fields (APIs.guru): time 5,554; type-echo 2,303; syntax 1,037; meaning 1,028; empty string
222; prose 63; other 28. So most non-standard words are not meaning words: they are date spellings and type names.

## One section per source

### SchemaStore (catalog and schemas)

- Rule: every one of the 1,653 catalog entries, from the
  [catalog](https://www.schemastore.org/api/json/catalog.json). 701 are served from the
  [repo](https://github.com/SchemaStore/schemastore) (cloned today); 952 live on authors' own hosts and I fetched each.
  45 could not be read as JSON (YAML, an HTML error page, comments in the file).
- Result: the lowest word rate of the three. 674 non-standard fields. The biggest word is `uint` (182 fields, 27 groups)
  and then path words (`path`, `file-path`, `url`). Only 5 groups use a "meaning" word. Its x- keys are mostly editor
  hints (`x-intellij-*`, `x-taplo`) and layout (`x-order`, `x-category`). The meaning ones: `x-secret` (323 fields, 2
  groups), `x-jdx-ref` and `x-jdx-personal-data`.
- `pattern` is on 16.1% of fields, 100 times the non-standard `format` rate. In config files authors encode meaning as a
  regex, not as a word.

### APIs.guru OpenAPI directory

- Rule: all 2,529 APIs, the preferred version of each, from the [list](https://api.apis.guru/v2/list.json) (the
  [directory](https://github.com/APIs-guru/openapi-directory) holds 3,992 specs). 8 downloads were 404 pages.
- Result: 1.03 million fields, the largest corpus. 157 of 666 providers use at least one non-standard word.
- Spelling drift, with provider counts: date and time `date-time` (248), `dateTime` (16), `datetime` (12),
  `google-datetime` (3), `date-time-rfc1123` (2) and 13 more in that family; currency `currency` (2), `iso-currency-code`, `iso4217`,
  `ISO4217`; phone `phone-number`, `e164`, `e164_phone_number`, `+E.164`; country `iso-country-code` (2),
  `country-code-2`, `country-code-3`, `countrycode`. The most shared meaning words reach only 2 or 3 providers
  (`slug`, `mask`, `iso-country-code`, `currency`, `timezone`).
- Some authors put prose or a type name where a word belongs: `format: "string"` (41 providers), `format: ""` (222
  fields), and sentences.
- Same-name table (stated units in descriptions, my heuristic regex; a provider can state two units):

  | Field name | Providers | State a unit | Units stated (providers) |
  | --- | --- | --- | --- |
  | `timeout` | 25 | 17 | seconds 13, milliseconds 3, minutes 1 |
  | `duration` | 58 | 35 | seconds 27, minutes 7, milliseconds 6, hours 3, days 2 |
  | `timestamp` | 32 | 8 | seconds 7, milliseconds 4 |
  | `expires_in` | 25 | 17 | seconds 16, hours 2, milliseconds 1 |
  | `amount` | 80 | 17 | minor units 14, major units 4 |

  The MCP schemas agree in shape: `amount` (156 providers) states major units 12 times and minor units 4 times.
  This shows the clash exists across independent authors. It does not show any caller got it wrong.

### MCP registry tool schemas

- The [registry](https://registry.modelcontextprotocol.io/v0/servers) holds no tool schemas, only where a server lives.
  I paged all of it: 86,168 server names; 60,061 list a remote, 31,285 list a package, 5,710 both, 532 neither.
- Rule: keep latest versions; keep `streamable-http` remotes with no URL template and no required header (53,758 URLs
  on 41,981 hosts); take one random URL per host; draw 6,000 hosts with seed 20261208; send `initialize`,
  `notifications/initialized` and `tools/list`. No tool was ever called. One identifying user agent; about 4 requests
  per host.
- Reached: 3,278 of 6,000 (54.6%) gave a tool list: 40,323 tools, 11,630 with an `outputSchema` (28.8%). 1,783 needed
  credentials; 606 gave an HTTP error (206 not found, 258 rate limited); 262 network errors.
- Result: the quietest corpus. 64 non-standard fields: `google-duration` 35, `uint` 23, `starts_with` 4,
  `google-fieldmask` 2. Only 7 servers carry any. Authors name units in prose far more: 1.58% of fields, 60 times the
  non-standard `format` rate. For an agent reading a tool, the meaning is already there as English.
- Not reached: stdio servers (packages), servers behind a login, and rate-limited hosts. I did not run any package; that
  would execute code from the registry. So this corpus is public hosted servers only.

### JSON Schema usage study (earlier measurement)

- [Empirical Analysis of JSON Schema Use](https://cs.rit.edu/~dataunitylab/uploads/publications/Alsulami2021.pdf) is a
  student capstone, not peer reviewed. It takes about 30,000 valid schemas from GitHub through BigQuery. `format`: 10,617 of
  239,044 string types (4.44%); `date-time` 39.6%, `uri` 27.4%, `ipv4` 4.0%, `ipv6` 3.6%, `duration` 3.5%. Under Ajv
  strict mode two thirds of the schemas failed to compile, mainly on unknown keywords or formats. This fits the
  [meaning-carrier finding](flow-meaningcarrier.md) that a word on `format` can break a strict validator.

### Frictionless Table Schema

- A field has `type` and `format`, plus an optional `rdfType`: "A richer, 'semantic', description of the 'type' of data
  in a given column MAY be provided". No rule makes a consumer check it. Foreign keys are "directly modelled on the
  concept of foreign keys in SQL": a reference by value. I read the field and foreign-key text and found no rule that
  compares meaning, so same-shape-different-meaning is left to the author. I found no study of how often it bites.

### GraphQL custom scalars, Apollo Federation `@key`

- The spec says custom scalars exist to "introduce additional semantic meaning" and that a service "should" give a
  `@specifiedBy` URL. The URL is documentation, not a check.
- The composition code, for a scalar of the same name in two subgraphs: "Since we don't handle applied directives yet,
  we have nothing specific to do for scalars." Two `scalar Money` with different meanings merge silently.
- `@key` identifies an entity by its type name and key fields. That is a nominal rule: a name is trusted. The
  composition test README (finding 4) already shows names fail both ways.
- No measured bug rate in either project's docs.

### schema.org and units

- `unitCode` on `QuantitativeValue` takes a UN/CEFACT code "or a URL"; `unitText` takes free text "if you cannot
  provide a standard unit code". Ranges are pragmatic hints. Checkers may "warn about published data that may be
  difficult or ambiguous" but "are not obliged to treat unexpected structures as errors". A deliberate warn tier.
- I did not find a measure of how many publishers write `unitCode`. The Web Data Commons page I read gives corpus sizes,
  not a unit adoption rate.

### Dimension types and F# units

- The thesis proves: a well-typed program cannot produce a dimension error, and a plain number is dimensionless.
  F# says the same in practice, and its escape is to multiply by an annotated `1.0<m>`. The units are erased at run time.
- Key difference from us: in F#, plain means "dimensionless" (a declared type). In our case plain means "the author did
  not say". Treating unknown as wrong would be a different rule from F#'s.
- I could not read the ESOP 1994 paper itself (publisher page only), so I rely on the 1996 report for the claims.

### Measured unit-bug studies

- The ISSTA study: 213 systems, 11% with an inconsistency, 87% true positive for the high-confidence class. It states
  that there "does not seem to exist, however, an authoritative estimate of how frequently unit inconsistencies occur".
  It covers code that uses ROS message types, not JSON interfaces.
- The 2024 study re-reads 180 reports from a unit checker and finds three kinds: unintentional, avoidable-but-chosen
  and unavoidable in the domain. Its figure counts 11 and 23 in the two unintentional groups (read from PDF text, which
  garbles figures). Its message: a checker that errors on every mismatch loses developers' trust.
- The orbiter loss is one case with a known cost, root cause "failure to use metric units in the coding of a ground
  software file". It shows the harm is real, not how often it happens.

### cwltool (run)

I ran four tiny workflows (`--validate`, then a real run). Step 1 writes a File; step 2 needs
`format: http://edamontology.org/format_2330`.

| Sender | Receiver | `--validate` | Run |
| --- | --- | --- | --- |
| no format | wants format A | valid, no warning | step 2 fails: `File has no 'format' defined` |
| format B | wants format A | valid, no warning | step 2 fails: `File has an incompatible format` |
| format A | wants A | valid | success |
| format A | no format | valid | success |

The static checker never compares formats (its source has no format code). The check lives in `builder.py`, which calls
`check_format` when a value is bound, so the sender has already run. Spec text: formats "may be tested by exact match"
when no ontology is loaded. Grade B for the run, A for the spec.

### Galaxy `format_source` and the workflow editor

- `producesAcceptableDatatype` in the editor: a receiver of type `input` accepts anything; a sender typed `input` (a
  workflow input with no declared format, which is how `format_source` outputs are typed) or `_sniff_` is accepted
  against any receiver; otherwise the sender must be a subtype of a receiver type, else the connection is refused with
  "do not appear to match input type(s)". So Galaxy separates **unknown** (silent pass) from **wrong** (refused,
  at edit time). The generic `data` type is not unknown: it is refused into `bam`.
- I did not read the run-time dataset selection filter in depth (`basic.py`), only that formats feed an extension filter.

### Nushell (source only)

- `type_compatible(dst, src)` is `src.is_assignable_to(dst)`. Unrelated pairs (`string` into `filesize`, `datetime`)
  fail; `string` into `glob` is the one named coercion; an `any` source is related to everything, so it passes parse
  and is checked against the real value at run time (the closure-argument code shows `CantConvert`). I downloaded the
  0.117.0 binary but the permission system refused to run it, so I did not test any command myself.

## What this means for our language

Every spelling below is a placeholder.

1. **Words are scarce, so S5 must earn its coverage from standard names.** The dictionary should start with the names
   JSON Schema and OpenAPI already define (`date-time`, `uuid`, `uri`, `email`), which carry 2% to 20% of fields with no
   author effort (placeholder: no new spelling needed, the bare words stay as `format`). A field that tooling
   prompts for does better: 121 of 353 nf-core file fields are filled where the template has the slot, against 0.02% to
   1.0% where nothing asks. So the declaration publisher should ask.
2. **Plain sender into word receiver: warn, never error, never silent.** Code `flow/unstated-meaning` (already
   a placeholder in flow-cwl.md). The message names the route, the field, the receiver's word, and says the sender
   states none. The hint offers two fixes: add the word at the sender, or state it at the line.
3. **Let the line state the word** (placeholder: `{ head: sha is git.commit }`). Like F#'s `1.0<m>` and Nushell's
   `into filesize`, it is the explicit escape. The warning goes away; the flow data records "asserted at the line"; the
   receiver's decoder still checks pattern and range on arrival.
4. **Strictness is the host's switch, not the language's.** CI and this repo already fail on any warning, so a host can
   turn the warning into a failure with no language change (placeholder: `--strict`). One tier per diagnostic follows
   the 2024 unit study and the schema.org stance.
5. **Two different words: error only when both words are in the dictionary.** Dates alone have 38 spellings across 55
   providers. An error on any differing words would fire on spelling drift. If either word is unlisted, warn
   (placeholder: `flow/unknown-meaning`). A receiver that lists the words it accepts (flow-cwl.md P2) is the fix for drift.
6. **Start the word list where the clashes are.** The same-name table points at time units (seconds, milliseconds),
   money (minor, major) and size (bytes). Placeholder starter words: `duration.seconds`, `duration.ms`,
   `time.unix.seconds`, `time.unix.ms`, `money.minor`, `money.major`, `size.bytes`. These are 7 names, about 7 small
   files in the dictionary folder; not a new mechanism.
7. **For agents, prose is already the carrier.** MCP authors name a unit in 1.58% of descriptions. The agent view that
   folds a word into `description` (flow-meaningcarrier.md, proposal 4) matches what authors do, so it costs nothing
   and the other direction is worth a lint: a field named like a key or an amount, no word, gets an info hint
   (placeholder: `program/field-unworded`).
8. **Cost.** Items 2 to 5 are about 60 lines in the checker plus 80 lines of tests, one agent hour. Items 1, 6 and 7 are
   about 7 dictionary files and one publisher hint, about one more hour. No new package.

### Conflict for the owner

- The composition README (finding list and "cannot tell us") says a real author who skips the word "gets S3,
  silently". The index lists `unstated-meaning` as a warning at 70%, and flow-cwl.md P3 specifies it. This read
  supports the warning and raises it to 75%. The README's S5 row should say "warn", not "silent". Owner to confirm.

## What this cannot tell us

- **Fields that cross programs.** My denominators are all string and number fields. Fields that join programs (ids,
  money, times) probably carry words more often than the average field. No corpus separates them. The rate in our
  flows may be higher than 0.02% to 1.0%; I would not guess how much.
- **Words that live in a custom vocabulary.** A published declaration with its own keyword set could be common in a
  corner I did not sample. I counted `x-` keys and four named semantic keys, not every unknown keyword.
- **Authors' reasons.** The counts show silence, not why. A schema generated from code (OpenAPI from a framework) says
  little about what a person chose to write. APIs.guru has many generated specs.
- **The kinds are one reader's call.** Whether `slug` or `path` is "meaning" or "syntax" is a judgment. The reported
  groups of non-standard words (157, 68, 7) do not depend on it; the "meaning only" figures do.
- **Unit mentions in prose** use a heuristic regex (`seconds`, `bytes`, `USD`, `ISO 4217` and similar). It over-counts
  words like "day" in rate limits and under-counts any other phrasing. Treat the same-name table as a floor on
  disagreement and a rough count of who states a unit.
- **How often a mismatch breaks a caller.** No measured study of same-shape-different-meaning in JSON interfaces. The
  orbiter report is one case; the ROS studies measure code. I could not find a rate for APIs, GraphQL or Table Schema.
- **MCP coverage.** Stdio servers, servers behind login and rate-limited hosts are missing. 54.6% of the sampled hosts
  answered. A one-URL-per-host rule gives a platform with 1,900 servers the same weight as a one-server host.
- **Nushell** was read, not run (the permission system blocked the downloaded binary). Galaxy was read, not run; I did
  not stand up a server. cwltool is one version, 3.3.20261106131234.
- **Frictionless and schema.org** adoption of `rdfType` and `unitCode` is not measured here.
- **Hardware and PLC gates** were not read, as instructed.

## Sources I could not read, or read in part

- **No summarizing fetch tool.** Every page and file was downloaded directly and read as text. A web search was used
  only to find titles, and its summaries were not used as evidence.
- **PDFs** (the two unit studies, the orbiter report, the JSON Schema study, the thesis) were converted to text.
  Figures and tables may be garbled. I trusted only sentences and numbers that appear in running text, except the
  two figure counts called out above.
- **Dimension Types (ESOP 1994, [publisher page](https://link.springer.com/doi/10.1007/3-540-57880-3_23))**: not read.
  Only the 1996 thesis was read.
- **Apollo docs** came as 12,000 to 20,000 characters of page text; the composition rules page had no scalar rule, so
  the claim rests on the source file instead. I read the `mergeType` and type-sorting parts of `merge.ts`, not all of it.
- **Web Data Commons** page: read for corpus sizes only. The JSONSchemaBench paper: its format chart is an image, not read.
- **Two other unit studies** (ISSTA 2017 tool demo, the 2018 follow-up) were found but not read.
- **Galaxy**: `terminals.ts` and `modules.py` read at the dev branch of 2026-12-08; run-time selection code only in part.
- **nf-core numbers** (121 of 353) come from flow-cwl.md, which I did not recount.
