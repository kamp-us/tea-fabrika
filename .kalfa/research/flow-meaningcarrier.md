---
summary: Should a meaning word such as git.commit ride on JSON Schema `format` or on a custom keyword, judged by what Ajv, Effect, Zod, pydantic, TypeBox and the Claude, OpenAI and MCP tool schemas do to it, and does the composition test's S5 checker still read it.
---

# Carrying meaning words: `format` or a custom keyword

Question: a declaration says a field is `git.commit`. Which spelling in the published JSON survives the tools an author
and a host will really put it through, and still lets the S5 checker read it? Two carriers were tried: `format:
"git.commit"` and a custom keyword (placeholder `x-meaning: "git.commit"`). A third, a full custom vocabulary with its
own meta-schema, was tried as the spec's own recommendation. Today is 2026-12-08. Settles contradiction C20 and the 55%
half of decision 24 and D35 in [flow-language-index.md](flow-language-index.md), as far as it can be settled without
live calls (see the end).

## Answer first

**No carrier survives every validator and every strict agent API untouched. Keep `format` for the published contract,
and derive two views from it: one for validators, one for agent tool schemas.** The contract keeps the words. The views
strip or fold them, so nothing downstream ever errors.

- **Why `format`.** Both carriers fail the same way in a strict Ajv (compile error, same default). The difference is
  where each is lost *quietly*. Effect, our main authoring path, keeps `format` by default and drops `x-meaning`
  unless the author passes `includeAnnotationKey` on both import and export. A quiet drop turns S5 into S4: in my run
  three more of the 28 routes went silent. A loud failure (Ajv, TypeBox) gets fixed the same day; a quiet drop never
  shows. Zod 4, pydantic and TypeBox keep both carriers.
- **The spec allows it.** JSON Schema says custom formats are for "agreement between parties", and the meaning-word
  dictionary is that agreement. Its advice to use a custom vocabulary is "if interoperability is desired" with
  validators. Our checker reads the JSON itself, so that advice does not bind it, and the vocabulary route costs
  consumers more than either carrier (lesson 4).
- **S5 reads either.** I changed the carrier in a copy of the composition test: 28 routes, byte-identical
  `results.md`. The change is 4 lines in the checker and the publisher, plus the friends' own spelling. A reader that looks for the wrong carrier
  falls back to S4's row silently (lesson 6).
- **Cost.** The reader needs nothing new. The two views are about 80 lines and 100 lines of tests in `@kalfa/flow`
  (2 files, about 2 agent hours). A generated `meaning-words.json` is about 20 lines. One live check of the agent APIs
  is about 40 lines of script (included below), 20 requests, under 5 cents, half an agent hour once keys are at hand.
- **How sure.** `format` as the contract's carrier: 55% to **75%**. Not higher, because I did not call the Claude or
  OpenAI APIs (no key in this environment, and I did not go looking for one). The agent-API half rests on docs, SDK
  source and third-party bug reports. If a live call shows an API rejecting `format` even outside strict mode, the
  carrier stays and the derived view gets stricter; the carrier would change only if an author-side tool drops
  `format` on export, and I found none.

## What I ran

All versions are from the install of 2026-12-08: Ajv 8.20.0 with ajv-formats 3.0.1, Effect 4.2.1, Zod 4.6.7, pydantic
2.14.4, python jsonschema 4.26.0, Hyperjump 1.18.1, `@cfworker/json-schema` 4.1.8, TypeBox 0.34.52, the TypeScript
SDKs of Anthropic (1.18.0) and OpenAI (7.71.0). `S` is a declaration with `{type: string, format: git.commit}`; `K`
the same with `x-meaning` in its place; `V` is `K` with `$schema` pointing at a custom meta-schema.

| Consumer | `format` word | `x-meaning` keyword | custom `$schema` (V) |
| --- | --- | --- | --- |
| Ajv 8, defaults (draft-07 and 2020) | throws at compile | throws at compile | throws: no schema for the URL |
| Ajv, `strict: "log"` | still throws | works, warns | |
| Ajv, `strictSchema: false` | works, warns | works | |
| Ajv, `validateFormats: false` | works | still throws | |
| Ajv, registered | `addFormat(word, true)` per word | `addKeyword` once | `addMetaSchema` and `addKeyword` |
| Ajv, format on a number | throws too | throws too | |
| Hyperjump (2020-12) | works | works | throws "unknown dialect"; works once registered with the vocabulary flag `false`; throws on `true` |
| `@cfworker/json-schema` | works | works | works (ignored) |
| python jsonschema, with and without a format checker | works | works | works when the class is chosen by hand |
| TypeBox `Value.Check` | **false for every value** until `FormatRegistry.Set` | true | |
| Zod 4 `toJSONSchema` via `.meta()` | kept | kept | |
| pydantic `json_schema_extra` | kept | kept | |
| Effect 4.2.1 `toJsonSchemaDocument`, defaults | kept | **dropped** | |
| Effect, with `includeAnnotationKey` on import and export | kept | kept | |
| Effect `Schema.brand` and `identifier` | brand dropped; `identifier` becomes a `$ref` name | | |
| Anthropic SDK `transformJSONSchema` | folded into `description` as `{format: "git.commit"}` | folded as `{x-meaning: "git.commit"}` | |
| OpenAI SDK strict helper | passes through, no filter | passes through | |
| OpenAI strict API, per its docs | 9 formats only, others are an error | not stated; `examples` was refused in 2025 | |
| Claude API, strict | 10 formats listed; "400 error" for unsupported features | same sentence | |
| Claude API, plain tool, MCP | not run | not run | |

Decoders: Effect's decoder and pydantic's do not check an unknown `format` (they accepted `"not a sha"`). Effect
exports a checked number's format wrapped as `allOf: [{ format }]`, which the S5 reader already unwraps.

The composition test, copied to scratch and run three ways (28 route ideas; the S5 row, ok / ok-warned / caught /
warned / false-no / silent):

| Run | S5 row |
| --- | --- |
| As published: friends write `format`, reader reads `format` | 13 / 3 / 10 / 1 / 0 / 1 |
| Everything on `x-meaning`: friends, Effect export with `includeAnnotationKey`, reader | 13 / 3 / 10 / 1 / 0 / 1, `results.md` byte-identical |
| Friends still write `format`, reader reads only `x-meaning` | 12 / 2 / 8 / 1 / 1 / 4 (the S4 row) |

## Ranked lessons

1. **steal: fold what an API will not take into `description`.** The Anthropic SDK does it for any unsupported format
   and any unknown keyword, for both carriers, and I ran it: `{"type":"string","description":"{format:
   \"git.commit\"}"}`. A number's format goes the same way. It is the one carrier no API refuses, since every API
   keeps `description`. Source: the SDK's `src/lib/transform-json-schema.ts` and the doc section "How SDK
   transformation works" in [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).
2. **steal: `format` is the right carrier for the contract.** [Validation 2020-12, section 7.2.3](https://json-schema.org/draft/2020-12/json-schema-validation):
   "Save for agreement between parties, schema authors SHALL NOT expect a peer implementation to support such custom
   format attributes. An implementation MUST NOT fail to collect unknown formats as annotations." OpenAPI does the
   same: its [format registry](https://spec.openapis.org/registry/format/index.html) says a registered format "DOES NOT
   require tools to implement it", and [OAS 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) lets "tools that do not
   recognize a specific format ... default back to the type alone". Our dictionary is that registry with a different
   owner (flow-ecosystem.md P4).
3. **avoid: turning on format assertion, or naming a custom `$schema`, in a declaration.** The spec: with the
   format-assertion vocabulary, "implementations MUST fail upon encountering unknown formats" (same section). Ajv and
   Hyperjump also refuse an unknown dialect URL. A declaration with neither is read by every validator I tried that
   does not run Ajv's strict mode. This is a rule for authors, so the checker should flag it (proposal 5).
4. **avoid: a real custom vocabulary as the published carrier.** It is what the spec recommends, and it costs the
   consumer most. In Ajv I needed `addMetaSchema` and `addKeyword`; registering the meta-schema alone still threw
   `unknown keyword`. In Hyperjump the vocabulary flag must be `false` or the consumer must define the vocabulary. The
   core spec says it itself: "it is not currently possible to distinguish between unrecognized keywords that are
   defined in vocabularies from those that are not part of any vocabulary"
   ([core, 8.1.2](https://json-schema.org/draft/2020-12/json-schema-core)). So a bare keyword gets what the vocabulary
   gets, minus the meta-schema.
5. **open: strict agent APIs, live calls not run.** OpenAI's [guide](https://developers.openai.com/api/docs/guides/structured-outputs)
   lists the only formats a string may have (date-time, time, date, duration, email, hostname, ipv4, ipv6, uuid) and
   says "you will receive an error" for an unsupported schema. Three public reports match: `uri` gets
   "'uri' is not a valid format" ([report 1](https://github.com/reactive-resume/reactive-resume/issues/2542),
   [report 2](https://github.com/cinatra-ai/list-curator-agent/issues/59)), and an unknown keyword gets
   "'examples' is not permitted" ([report 3](https://github.com/openai/openai-python/issues/2274), closed as stale, not
   reproduced). So I expect `git.commit` and `x-meaning` both to be refused by OpenAI strict, and I have not shown it.
   Claude's list adds `uri` and drops nothing else; its doc says an unsupported feature is a 400.
6. **avoid: a carrier an author's tool drops without a word.** Effect 4.2.1 keeps `format`, `title`, `description`,
   `default`, `examples`, `contentEncoding`, `contentMediaType`, `readOnly`, `writeOnly` and drops every other annotation, `x-*` included,
   unless `includeAnnotationKey` is given. Its own doc comment lists "vendor extensions (`x-*`)" as the use. A reader
   on the wrong carrier is not an error: it is S4 (table above). Silent is worse than loud for a guard, which is why
   flow-security.md's sink rule (a tainted text may not enter a field with a meaning word) needs the word to arrive.
7. **avoid: Effect brands as the carrier.** Re-run on 4.2.1: `Schema.brand("Commit")` exports as a plain string,
   `identifier` exports as a `$ref` name. This confirms the composition README (finding 9) and flow-types.md (b) 3.
8. **open: validators that reject on a word they were never told.** TypeBox's `Value.Check` returns `false` when a
   schema has a `format` that is not in `FormatRegistry`, so a receiving program checked by TypeBox refuses every
   value (source: `build/esm/value/check/check.mjs`, lines 325 to 331 of 0.34.52). Ajv does the same at compile time.
   Both are loud and both are fixed by listing the words. Neither has a wildcard. So the words must be available as a
   list (proposal 3).
9. **steal: ship the word list as data.** The OpenAPI registry is one Markdown file per word. A generated
   `meaning-words.json` lets a host run `addFormat(word, true)` for each word, and TypeBox `FormatRegistry.Set` the
   same. Unlisted prefixed words (`acme.ticket`, flow-ecosystem.md P4) are still not registrable, so the validator view
   (proposal 2) is the real answer and the list is the convenience.
10. **open: a list of words.** A `format` value "MUST be a string" (7.1), so flow-cwl.md P2's receiver list is
    `anyOf` of formats. A keyword could carry a list directly. This is the one thing the keyword does better. Claude's
    strict mode caps parameters that use `anyOf` at 16 across a request, and the derived agent view should fold the
    list into text anyway.
11. **steal: a format may sit on a number.** 7.1: "a format attribute can be specified to apply to any instance types".
    `money.usd` on a number is legal. A validator that does not know the word still has to ignore it, and Ajv does not
    (it throws for numbers too). Effect wraps it in `allOf`; the reader unwraps it.
12. **avoid: an `x-` spelling if we ever add a keyword.** [RFC 6648](https://www.rfc-editor.org/rfc/rfc6648) deprecates
    "X-" for new parameters: the benefits "have been outweighed by the costs associated with the leakage of
    unstandardized parameters into the standards space". OpenAPI keeps `x-` for extensions and reserves `x-oai-` and
    `x-oas-` ([OAS 3.1.1, 4.9](https://spec.openapis.org/oas/v3.1.1.html)). A future keyword needs a name of our own.

## Source areas

### JSON Schema 2020-12 (core and validation)

- Unknown keywords: "SHOULD be treated as annotations" (core 6.5). Unknown formats: collected, never a failure, unless
  the assertion vocabulary is on (validation 7.2.1 to 7.2.3). Format checking "MUST be disabled by default" (7.2.1).
- The spec is blunt that formats are a weak tool: "This matches the current reality of implementations, which provide
  widely varying levels of validation". It recommends application-level semantic checks. That is our S5.
- `$vocabulary` lives only in a meta-schema, "MUST be ignored" in an ordinary schema (core 8.1.2), and a `true` flag
  makes an implementation that does not know the vocabulary "MUST refuse". Hyperjump does exactly that; Ajv ignores
  the flags and cares only about registered keywords.
- Annotation versus assertion is the whole point: `format` as annotation is the safe default and the one the OpenAPI
  registry assumes.

### Ajv (strict mode, formats)

- [Strict mode](https://ajv.js.org/strict-mode.html): "By default Ajv fails schema compilation when unknown keywords
  are used", and "By default unknown formats throw exception during schema compilation". Confirmed in the source
  (`lib/vocabularies/format/format.ts`, `unknownFormat`): only `strictSchema: false` lets an unknown format through.
  `strict: "log"` does not. The docs hide that difference; a keyword has the gentler escape, a format has
  `validateFormats: false`.
- Ajv 8 has no wildcard for formats. Words are registered one at a time with `addFormat`
  ([formats](https://ajv.js.org/guide/formats.html)).
- Ajv also warns that format checks on untrusted data may use unsafe regular expressions (ReDoS). Another reason to keep
  declarations in the annotation vocabulary.

### Effect Schema (4.2.1)

- `format` is a first-class annotation and "always included" in the export. Other annotations need
  `includeAnnotationKey`, on import (`SchemaRepresentation.fromJsonSchemaDocument`) and on export. Both ways were
  needed in my round trip; either one alone dropped the keyword.
- The decoder never checks a custom `format`. The word is data, not a guard.

### Zod, pydantic, TypeBox

- Zod 4 `.meta({...})` and pydantic `json_schema_extra`
  ([docs](https://docs.pydantic.dev/latest/concepts/json_schema/)) keep any key, so both carriers survive. Pydantic also
  writes standard `format` words for its own types (its docs show `email`), so a Python author gets some bare words free.
- TypeBox keeps both in the schema and rejects on the unknown format (lesson 8).

### Agent APIs and MCP

- Anthropic: the schema keywords it takes are listed in the strict section of
  [structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs); formats are date-time,
  time, date, duration, email, hostname, uri, ipv4, ipv6, uuid; "If you use an unsupported feature, you'll receive a 400
  error". The doc for [plain tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) only says
  `input_schema` is "a JSON Schema object", with no statement on unknown words.
- OpenAI: see lesson 5. All fields must be required; `additionalProperties: false` always; the SDK's strict helper
  rewrites those and leaves `format` alone.
- MCP: schemas "default to 2020-12", and "Implementations MUST support at least 2020-12"
  ([basic spec, JSON Schema usage](https://modelcontextprotocol.io/specification/draft/basic),
  [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)). Nothing says what a client does with
  an unknown format or keyword before it reaches a model API. It inherits that API's rule.

### Composition test

- Reader code: one line (`meaning = s.format`) and one allow-list (`allOf` parts that only annotate). A keyword
  carrier changes both and the publisher call. See lesson 6 and the table above.

## Proposals for our language

Every spelling below is a placeholder.

1. **The meaning word stays `format`.** The declaration spec says: a leaf's `format` is its meaning; bare words are
   JSON Schema's own, prefixed words come from the dictionary or are the author's by use. Agrees with the composition
   README (S5) and flow-ecosystem.md P4, which keeps declarations in the annotation vocabulary and says the same. It
   settles C20 for the contract and moves decision 24's `format` half from 55% to 75%.
2. **`forValidator(declaration, known)`: a view that removes any `format` the validator does not know.** Output of this
   view goes to Ajv, TypeBox, Hyperjump and any host that checks values. Pure function on JSON, about 25 lines and 40
   of tests. The checker never reads this view, so the sink guard in flow-security.md reads the contract and cannot be
   switched off by the strip. Extends flow-ecosystem.md P4's "derived view" from agents to validators.
3. **`meaning-words.json`, generated from the dictionary folder.** One list of every listed word, with its JSON type.
   A helper registers all of them in Ajv (`addFormat(word, true)`) and TypeBox (`FormatRegistry.Set`). About 20 lines.
   Agrees with flow-ecosystem.md P4 (one small file per word); adds the generated list.
4. **`forAgent(declaration, api)`: a view per agent API.** Keeps a `format` only if that API's list has it (Claude: ten
   words; OpenAI: nine, no `uri`), and folds every other word into `description` as `{format: "git.commit"}`, the spelling
   Anthropic's own SDK uses. Also makes optional fields nullable and every field required for OpenAI, and turns a
   word list (`anyOf` of formats) into text. About 50 lines and 60 of tests. Agrees with flow-ecosystem.md P4's view and
   its "the prompt already tells agents the meaning word". Conflicts with nothing; sharpens it.
5. **A diagnostic `program/custom-dialect`, a warning (placeholder).** Fires when a declaration sets a `$schema` other
   than 2020-12, a `$vocabulary`, or the format-assertion vocabulary (lesson 3). About 15 lines. Uses
   `@kalfa/diagnostics` fields: code, severity, message, place, hint (the hint says "remove `$schema`; meaning words go
   in `format`").
6. **A publisher check, not a new carrier.** `@kalfa/program`'s publish helper re-reads its own export and warns
   `program/meaning-lost` when an Effect annotation `format` had a word the export does not hold. Effect keeps `format`
   today, so this is a tripwire for a future Effect that changes, and for authors who annotate with `x-meaning` by habit
   (lesson 6). About 20 lines.
7. **Reserve the keyword for later, do not read it now.** Only if a word list ever needs a native list (lesson 10) or a
   host needs a field to carry more than a name. Never an `x-` spelling (lesson 12). If a second reader spelling
   appears, the reader takes it first and `format` second, both stated in the declaration spec, so the run above
   (identical results) holds.
8. **Run the live check once, before the carrier is called settled.** The script below is a dry run unless `--go`;
   models and keys come from the environment.

```js
// 4 carriers x 5 API modes = 20 tiny requests; compare status codes across carriers.
const carriers = { control: {}, format: { format: "git.commit" }, keyword: { "x-meaning": "git.commit" },
                   both: { format: "git.commit", "x-meaning": "git.commit" } };
const schemaFor = (extra) => ({ type: "object", additionalProperties: false, required: ["head"],
  properties: { head: { type: "string", description: "A commit id.", ...extra } } });
for (const [name, extra] of Object.entries(carriers)) {
  const schema = schemaFor(extra), tool = { name: "report", description: "Report a pushed commit.", input_schema: schema };
  jobs.push({ api: "anthropic", mode: "tool", name, body: { tools: [tool], tool_choice: { type: "tool", name: "report" } } });
  jobs.push({ api: "anthropic", mode: "strict-tool", name, body: { tools: [{ ...tool, strict: true }] } });
  jobs.push({ api: "anthropic", mode: "output_config", name, body: { output_config: { format: { type: "json_schema", schema } } } });
  jobs.push({ api: "openai", mode: "function-strict", name, body: { tools: [{ type: "function", name: "report",
    description: "Report a pushed commit.", parameters: schema, strict: true }] } });
  jobs.push({ api: "openai", mode: "text.format-strict", name, body: { text: { format: { type: "json_schema",
    name: "report", strict: true, schema } } } });
}
// POST each to /v1/messages (max_tokens 100) or /v1/responses (max_output_tokens 100); print status and 220 chars.
```

   Cost, from token counts: about 300 input and at most 100 output tokens per request. At Claude Sonnet 5.5's list price
   ($2 input, $10 output per million tokens, [pricing](https://platform.claude.com/docs/en/about-claude/pricing))
   the 12 Claude requests are about 2 cents; the 8 OpenAI requests on a small model are about the same or less. Under 5
   cents in all. Read the result as: a 200 on `format` or `keyword` in a plain tool settles the plain-tool half; a 400 in
   the strict modes confirms lesson 5 and needs no change beyond proposal 4.

Size in total: 4 files (two views, the word list, the diagnostics), about 250 lines with tests, about 3.5 agent hours,
plus 0.5 hours for the live check.

## What this cannot tell us

- **The live APIs.** I made no call to the Claude or OpenAI APIs. No key was in the environment and I did not search
  config files for one. The OpenAI half rests on its guide and three third-party reports (the first two are from 2026,
  the keyword one from 2025 and closed as stale). The Claude half rests on its docs and SDK source. Plain (non-strict)
  Claude tools, OpenAI non-strict tools and every MCP client path are unmeasured.
- **Validators I did not run.** Go, Java, .NET and Rust validators. Some default to checking formats and some to
  ignoring them; I only know the six above (Ajv, Hyperjump, cfworker, python jsonschema, TypeBox, plus the Effect and
  pydantic decoders).
- **Author tools beyond five.** I tested Effect, Zod, pydantic, TypeBox and the SDK helpers. Other generators (a Rust
  or Go struct-to-schema crate) may drop custom words; the `program/meaning-lost` check cannot see a non-Effect author.
- **Whether authors write the word at all.** Same open as the composition README: S5 is as good as the words declared.
  This file only shows the word, once written, is not lost.
- **Scale.** One declaration shape per carrier; the composition run is 28 route ideas and 13 programs, a sample.
- **Cost of the dictionary's owner.** Who keeps `meaning-words.json` is flow-ecosystem.md P4's answer, unchanged.

## Sources I could not read, or read in part

- Every web page was fetched by direct download and a text-stripping script of mine. I used no summarizing fetch tool,
  so quotes were checked against the stripped text. Pages that build text in the browser may have lost content.
- The OpenAI guide and pricing page came as large rendered pages; I read the "Supported schemas" and "all fields must be
  required" sections, not the whole guide. The Gemini structured-output page was downloaded and not used.
- The MCP basic spec I read is the draft; the tools page is the 2025-11-25 version. I did not read how any one MCP
  client rewrites schemas.
- Effect's rules come from the installed package's source (`src/Schema.ts`,
  `src/internal/schema/toJsonSchemaDocument.ts`) and from runs, not from a docs page. Ajv, TypeBox and the Anthropic
  SDK were read the same way, from installed source.
- The three third-party issue reports were read as text; I did not reproduce them.
- Python jsonschema, Zod and Hyperjump docs were not read; I ran each.
