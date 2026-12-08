---
summary: How a program name on a flow line resolves to a published JSON declaration across independent authors, how a flow pins versions, who keeps the list of meaning words, and how a search by data type ("which programs take a git.commit?") works, from Go, Nix, Deno, Unison, npm, semver, MCP, OpenAPI, A2A, WIT and JSON Schema.
---

# Naming, versions and discovery across authors

Question: on the line `build --ticket 7 as b | review.check --by @scout as r1 { changes max 2 -> b.fix }`, who is
`review`? Three friends in three repos, maybe three languages, each publish programs. How does a name on a line become
one exact declaration, how does a saved flow keep meaning the same thing, who keeps the list of meaning words
(`git.commit`), and how does anyone find "the programs that take a `git.commit`"?

This builds on [flow-types.md](flow-types.md) (compatibility rules, hash pins, owner-prefixed names) and the composition
test ([README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md)),
where the published JSON is the contract. It does not repeat them. Every spelling below is a placeholder.

**Method.** I read the primary pages myself: specs, official docs, schema files and source. Pages were fetched as raw
HTML or Markdown and turned into text by a small script, not by a summarizing fetch. Search results were used only to
find pages, never as a source. What I could not read is at the end.

---

## The answer

**Resolve a name in three steps, pin by the digest of the declaration, keep the meaning-word list as a dictionary
and never as a gate, and answer "which programs take X" by running the route checker with one end left open.**

In plain steps:

1. **A line names programs by short names. A short name means something only through a table the flow carries.**
   `review` is looked up in the flow's own `uses` table (project, then user, then the built-in `kalfa/*` set). Nothing
   else. A table entry says: short name, full name, a floor version. This is Nix's registry id, Deno's import map, and
   Arazzo's `sourceDescriptions` name, in one habit.
2. **A full name is shaped like a location and owned by whoever controls the location.** `github.com/alice/review`,
   `example.com/ci`. The declaration must say the same name it was fetched under. This is Go's module path and the MCP
   registry's reverse-DNS names, minus a central server.
3. **A flow pins what it was checked against: full name, exact version, and the sha256 of the declaration's canonical
   JSON.** The version is a label for people. The digest is the identity for machines. When a program's declaration
   changes, the flow checks the old and new declarations with the evolution rules from flow-types.md, and stops only
   on a break. This is Go's `go.sum`, Nix's `flake.lock` and Deno's `deno.lock`.
4. **A program publishes one self-contained JSON file per version, never changed after.** Put it anywhere a URL or
   path reaches. A publisher may list all its programs in one catalog file on a well-known path. A running program
   reports its digest at start but is never the source of its own contract.
5. **Meaning words are plain strings compared for equality.** The dictionary of known words is a folder of small files
   anyone can add to by pull request. The checker never reads it. Only completion, hints and search do.
6. **Type search is the checker with a hole.** `find --takes git.commit` lists inputs with a required `git.commit`
   field. `find --from c.red` lists inputs the answer `red` fits, with the field map each one needs.

**Cost.** About 900 lines in 8 to 10 files plus tests, roughly 25 to 35 agent hours (a guess, sized against the 330-line
prototype checker and flow-types.md's 1,500-line estimate, of which about 400 lines overlap and are not counted here):
resolution, table and lock (about 250 lines), canonical digest (about 80), publish command with the compatibility gate
(about 150), the dictionary format and its lint (about 60), `find` (about 300), diagnostics (about 60).

**How sure.** 85% on the table plus lock plus digest pins: six systems agree and none needs a central server. 80% on
the dictionary as a non-gate, since the checker only compares strings. 75% on "breaking change is a new name". 70% on
type search being worth its 300 lines: every code-search tool that has it is liked, but nothing here measures
agents or the 15-minute bar. 55% on `format` as the carrier of meaning words: it works in the composition test, but
JSON Schema itself advises against custom formats, and one agent API documents a closed list (see lesson 10).

---

## Top 11 lessons, ranked by how much they change the design

1. **steal: pin by the digest of the contract, and call the version a label.** Go: "A version identifies an immutable
   snapshot of a module", and each downloaded file is hashed and compared with `go.sum`, falling back to a "global
   source of hashes" ([modules reference](https://go.dev/ref/mod)). Nix pins every flake input in `flake.lock`
   ([nix flake](https://nix.dev/manual/nix/stable/command-ref/new-cli/nix3-flake.html)). Deno stores "subresource
   integrity" per remote module in a lock file
   ([old manual](https://raw.githubusercontent.com/denoland/deno/v1.8.2/docs/linking_to_external_code/integrity_checking.md))
   and now says to commit `deno.lock` and run frozen in CI
   ([supply chain](https://docs.deno.com/runtime/packages/supply_chain.md)). Unison goes furthest: "Each Unison
   definition is identified by a hash of its syntax tree" and names "are just separately stored metadata"
   ([the big idea](https://www.unison-lang.org/docs/the-big-idea/)). Agrees with flow-types.md (c) 1; adds the name,
   the floor and where the lock lives.
2. **steal: a short name resolves through a table the author carries, and the compiled flow records the result.**
   Nix: registries let you "refer to flakes using symbolic identifiers such as `nixpkgs`, rather than full URLs", and
   the result is "recorded in the flake's `flake.lock` file"
   ([nix registry](https://nix.dev/manual/nix/stable/command-ref/new-cli/nix3-registry.html)). Deno's `imports` map
   turns `@luca/cases` into `jsr:@luca/cases@^1.0.0`
   ([modules](https://docs.deno.com/runtime/fundamentals/modules/)). Arazzo workflows name each source by a local
   `name` plus a `url`, and refer to it as `$sourceDescriptions.<name>`
   ([Arazzo](https://spec.openapis.org/arazzo/latest.html)). WIT's `wasm-pkg` config maps a namespace to a registry
   ([config](https://raw.githubusercontent.com/bytecodealliance/wasm-pkg-tools/main/docs/configuration.md)). All five keep
   the short name out of the saved artifact.
3. **steal: a name is an owner prefix plus a local name, and the owner is whoever the fetch location proves.** Go: "A
   module path should describe both what the module does and where to find it"; paths without a dot in the first
   element are kept for the standard library ([modules reference](https://go.dev/ref/mod)). The MCP registry requires
   names like `io.github.alice/weather` or `com.example/x`, proven by GitHub login or a DNS TXT record
   ([authentication](https://modelcontextprotocol.io/registry/authentication.md)). npm and JSR scopes let two owners
   use one local name "without conflict" ([npm scopes](https://docs.npmjs.com/about-scopes),
   [JSR scopes](https://jsr.io/docs/scopes)). WIT puts `namespace:package@version` first
   ([WIT](https://raw.githubusercontent.com/WebAssembly/component-model/main/design/mvp/WIT.md)).
4. **steal: a breaking change gets a new name, and a tool computes the bump.** Go's "import compatibility rule": "If an
   old package and a new package have the same import path, the new package must be backwards compatible", so v2 gets
   `/v2` ([modules reference](https://go.dev/ref/mod)). Elm "automatically enforces semantic versioning by comparing
   API changes" ([Elm package docs](https://raw.githubusercontent.com/elm/compiler/master/docs/elm.json/package.md)).
   Same idea as flow-types.md (c) 4 (CloudEvents: a new case name beside the old). Two majors can then run in one flow
   at once, which a library linker cannot allow.
5. **avoid: trusting a version number to say what changed.** semver itself says "you first need to declare a public
   API" ([semver 2.0.0](https://semver.org/)). A replication study of 119,879 Maven Central upgrades found 83.4% comply
   with semver, so one in six does not; it also found that most breaking changes touch code no client uses, and only 7.9%
   of clients were hit ([Ochoa et al.](https://arxiv.org/abs/2110.07889)). Cargo calls its own rules "only guidelines"
   ([SemVer compatibility](https://doc.rust-lang.org/cargo/reference/semver.html)). "All observable behaviors of your
   system will be depended on by somebody" ([Hyrum's Law](https://www.hyrumslaw.com/)). Our flows read a declared set of
   fields, so the diff can be exact and usage-aware. The version number may stay as a label.
6. **steal: choose the lowest version that satisfies, and never "newest" by itself.** Minimal version selection reads
   each requirement as "only a minimum version, never a maximum version or a list of incompatible later versions" and
   "does not solve general Boolean satisfiability"
   ([Minimal Version Selection](https://research.swtch.com/vgo-mvs)). It gives "high-fidelity builds, in which the
   dependencies a user builds are as close as possible to the ones the author developed against". The MCP registry
   goes further and bans version ranges in what a server publishes
   ([versioning](https://modelcontextprotocol.io/registry/versioning.md)). Deno now refuses versions younger than 24
   hours by default ([supply chain](https://docs.deno.com/runtime/packages/supply_chain.md)). We link no code, so the
   solver half never arises. The "floor, lock, update on request" habit is the part to take.
7. **steal: a published version never changes; a mistake gets a new version, and a bad one gets a retraction.** JSR:
   "once you publish a package version, you can't change it"; use yank ([immutability](https://jsr.io/docs/immutability)).
   MCP registry: "Once published, the version string (and other metadata) cannot be changed"
   ([versioning](https://modelcontextprotocol.io/registry/versioning.md)). Go's `retract` says a version "should not be
   depended upon" yet "should remain available", so old builds still work
   ([modules reference](https://go.dev/ref/mod)). Go even warns that version lists and `.info` answers "are not
   authenticated and may change over time".
8. **avoid: the running program as the source of its own contract.** MCP clients learn tools from `tools/list`, can be
   told the list changed (`listChanged`), and must treat annotations as untrusted unless the server is trusted
   ([tools](https://modelcontextprotocol.io/specification/latest/server/tools)). The "rug pull" follows: "a malicious
   server can change the tool description after the client has already approved it", and the fix offered is to "use a
   hash or checksum to verify the integrity of the tool description"
   ([Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks)). The registry's
   own `server.json` has no tool schemas at all (name, description, version, packages, remotes, repository), so you
   must start a server to see its shapes
   ([schema](https://raw.githubusercontent.com/modelcontextprotocol/registry/main/docs/reference/server-json/draft/server.schema.json)).
   Publish a static file and pin its digest. Descriptions are text an agent reads, so they belong in the digest.
9. **steal: a light dictionary, in files, that the type check never reads.** The OpenAPI Format Registry: add one
   Markdown file by pull request; "The existence of a format in this registry DOES NOT require tools to implement it";
   "SHOULD NOT contain two entries that have the same meaning, unless all but one have been deprecated"
   ([registry](https://spec.openapis.org/registry/format/index.html)). IANA names the dial: First Come First Served has
   "no substantive review ... other than to ensure that it is well-formed and doesn't duplicate"; Specification Required
   needs a permanent public spec ([RFC 8126](https://www.rfc-editor.org/rfc/rfc8126.txt)). Pick First Come First Served
   with a duplicate check, since a wrong word costs a hint, not a wrong bind.
10. **open: `format` carries meaning words, and two outside rules push back.** JSON Schema: custom formats are for
    "agreement between parties", unknown ones must still be collected as annotations, and it is "RECOMMENDED to define
    additional keywords in a custom vocabulary rather than additional format attributes if interoperability is desired"
    ([validation 2020-12](https://json-schema.org/draft/2020-12/json-schema-validation)). OpenAI's strict structured
    outputs list the `format` values they accept: date-time, time, date, duration, email, hostname, ipv4, ipv6, uuid; and
    require every field to be required ([guide](https://platform.openai.com/docs/guides/structured-outputs)). I did not
    run an unknown value against that API. The composition test used `format` and agents wrote right lines, so keep it,
    and make the agent-facing tool schema a derived view that folds unknown words into `description`.
11. **steal, with a new input: search by data type.** Hoogle searches "by approximate type signature"
    ([README](https://raw.githubusercontent.com/ndmitchell/hoogle/master/README.md)); the 1995 signature-matching work
    defines relaxed matches as a relation `R` between the two types plus a transformation on each
    ([Zaremski and Wing](https://www.cs.cmu.edu/~wing/publications/ZaremskiWing95.pdf)); Unison lists "type-based
    search" as a gain of storing code as a database ([the big idea](https://www.unison-lang.org/docs/the-big-idea/)). The
    agent tool catalogs I read search text: the MCP registry's `search` is a "substring match" on the name
    ([OpenAPI](https://raw.githubusercontent.com/modelcontextprotocol/registry/main/docs/reference/api/openapi.yaml)),
    and Claude's tool search matches "tool names, descriptions, argument names, and argument descriptions", added
    because Claude's "ability to pick the right tool degrades once you exceed 30–50 available tools"
    ([tool search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)). Nothing I read
    searches by what data a tool takes. Our declarations make that cheap.

---

## Go modules and minimal version selection

- A module path is the name and the address: "describe both what the module does and where to find it". The proxy
  protocol is tiny: `@v/list`, `@v/<version>.info`, `.mod`, `.zip`
  ([reference](https://go.dev/ref/mod)). The checksum database exists because a name plus a version is not enough: the
  first time anyone sees a file, a shared log says what everyone else saw.
- Major in the name makes two majors two different things, so a diamond (A needs v1, B needs v2) is two nodes, not a
  conflict. On a line, `review` and `review/v2` are two programs. MVS needs "a few hundred lines"
  ([post](https://research.swtch.com/vgo-mvs)); we need less, since a flow pins exactly. Take the stance: a floor, no
  ceiling, upgrading is an act.
- **What does not carry over.** Go links code, so one version of each module must win. A flow starts separate
  processes and sends messages, so two processes of two versions may live side by side. Only the declaration needs
  agreement, and the evolution rules already give that.

## Nix and content addressing

- Registry id to URL to lock entry, in that order. The manual notes that system and user registries only resolve
  command-line references, not those inside `flake.nix` ([registry](https://nix.dev/manual/nix/stable/command-ref/new-cli/nix3-registry.html)),
  so a saved file never depends on one machine's table. That is the property we want for a saved flow.
- A fixed-output derivation is "carefully controlled impurity": the builder may use the network, but the result's hash is
  fixed in advance, so it "cannot influence downstream builds in unanticipated ways"
  ([content-addressed outputs](https://nix.dev/manual/nix/stable/store/derivation/outputs/content-address.html)). Fetching
  a declaration by URL is the same trade: a network read, then a digest check.
- Content addressing makes a store object's address depend only on what it is, not how it was made
  ([store objects](https://nix.dev/manual/nix/stable/store/store-object/content-address.html)). Two programs with the same
  declaration are the same contract, whoever wrote them. That is what lets a friend's rewrite drop in.

## Deno, JSR and npm

- Early Deno used the URL as name and version: "Specify the version in the URL", with a lock file of hashes, and a
  central re-export file to avoid "URLs everywhere"
  ([manual, v1.8](https://raw.githubusercontent.com/denoland/deno/v1.8.2/docs/linking_to_external_code.md)). The current
  docs steer to `jsr:` and `npm:` specifiers behind an import map
  ([modules](https://docs.deno.com/runtime/fundamentals/modules/)). The move away from raw URLs is the lesson: a URL is
  an address, not an identity, so give it a name and a pin.
- JSR is immutable, has globally unique scopes with several admins, and makes authors write explicit public types so
  tools can read the API without running a compiler ([why](https://jsr.io/docs/why),
  [slow types](https://jsr.io/docs/about-slow-types)). Our matching rule: a declaration must stand alone, with every
  schema bundled inside it. JSON Schema defines this as a "Compound Schema Document"
  ([core 2020-12](https://json-schema.org/draft/2020-12/json-schema-core)). A remote `$ref` would make the digest
  depend on something else that can change.
- npm: "A scope allows you to create a package with the same name as a package created by another user or organization
  without conflict" ([scopes](https://docs.npmjs.com/about-scopes)). The `@scope/name` spelling cannot be borrowed:
  `@name` is already a person or agent on a line (settled).

## Semantic versioning and where it fails

- semver needs a declared public API to mean anything ([semver](https://semver.org/)). We have one, as data. The
  measured failure rate is real (83.4% compliant) and the measured impact is small (7.9% of clients hit)
  ([Ochoa et al.](https://arxiv.org/abs/2110.07889)). Both point to one fix: judge compatibility from what the consumer
  reads, not from a number. flow-types.md (c) 2 already checks "every version a saved flow still pins". Add: only
  against the routes the flow has, so a change in a case nobody routes never stops a run.

## MCP, the MCP registry, and agent tool discovery

- Tool names are "unique within a server" only, and aggregators "SHOULD implement a disambiguation strategy such as
  prefixing tool names with a server identifier"; the server name "is not guaranteed to be unique"
  ([tools](https://modelcontextprotocol.io/specification/latest/server/tools)). That is the name collision problem of
  many authors, left to each client. Our fix is owner-prefixed full names plus a per-flow table.
- Tool shapes are JSON Schema, 2020-12 by default; `outputSchema` is optional
  ([tools](https://modelcontextprotocol.io/specification/latest/server/tools)). Optional output shapes are why a
  flow cannot type-check across MCP tools today: the declaration is what we require and MCP does not.
- The newest revision adds `server/discover`, which returns versions, capabilities and identity, with a cache time
  ([discovery](https://modelcontextprotocol.io/specification/2026-07-28/server/discover.md)). It is for a client that
  is connected already. It is not a catalog.
- The registry is deliberately thin: "metadata that points to those packages", namespaces proven by DNS or GitHub,
  downstream "aggregators" for curation, no private servers
  ([about](https://modelcontextprotocol.io/registry/about.md)). Its entry points at an npm or PyPI package and can carry
  `fileSha256` for integrity. The split to copy: a small, boring directory of names and pointers; curation, ratings
  and search belong to whoever builds on top.
- Failure modes to design against: description changes after approval (lesson 8), and name squatting inside a free
  namespace. The registry's answer to the second is proof of namespace control.

## OpenAPI, Arazzo and agent-facing catalogs

- OpenAPI `operationId` is "unique among all operations described in the API" and "Tools and libraries MAY use the
  operationId to uniquely identify an operation" ([OAS](https://spec.openapis.org/oas/latest.html)). Uniqueness is scoped
  to one document, again.
- Arazzo, the OpenAPI Initiative's workflow format, is the closest cousin to a flow: steps call named operations of
  named source descriptions, with local names and URLs; `dependsOn` links workflows by `workflowId`
  ([Arazzo](https://spec.openapis.org/arazzo/latest.html)). In the fields I read there is a name, a url and a type, and no
  digest. That is the gap a pin fills, and it supports lesson 2 as a habit another group reached.
- RFC 9727 defines `/.well-known/api-catalog`, a document an API publisher serves to list its APIs
  ([RFC 9727](https://www.rfc-editor.org/rfc/rfc9727.txt)). A2A does the same for agents at
  `/.well-known/agent-card.json`, lets a client find cards through "Registries/Catalogs", signs a card with a JWS over
  its RFC 8785 canonical JSON, and derives its `ETag` from the card's version or a hash
  ([A2A](https://a2a-protocol.org/latest/specification/)). Take all three: well-known path, canonical JSON for the
  digest, an optional signature. The A2A skill fields (`id`, `name`, `description`, `tags`, `examples`) are the text
  half; flow-agents.md P8 already asks for it.

## WebAssembly components and OCI

- WIT is the nearest "other host languages" precedent: a package `foo:bar@1.0.0` holds `interface` and `world`
  definitions, and a world is "a complete description of both imports and exports of a component"
  ([WIT](https://raw.githubusercontent.com/WebAssembly/component-model/main/design/mvp/WIT.md)). A program's declaration
  is a world in all but name. Distribution rides on OCI: `wkg oci pull ...:0.2.1` by tag, or `@sha256:...` "to pin an
  exact immutable artifact", and a `.well-known/wasm-pkg/registry.json` tells tools which registry holds a namespace
  ([wasm-pkg-tools](https://raw.githubusercontent.com/bytecodealliance/wasm-pkg-tools/main/README.md),
  [registry metadata](https://raw.githubusercontent.com/bytecodealliance/wasm-pkg-tools/main/docs/registry-metadata.md)).
  Its older registry project is no longer actively developed
  ([warg](https://raw.githubusercontent.com/bytecodealliance/registry/main/README.md)), a warning against building
  a new registry protocol.
- OCI: a tag is "a custom, human-readable pointer to a manifest"; clients "SHOULD verify the returned manifest matches"
  a digest they asked for; a `subject` link lets signatures and notes hang off a digest without changing it
  ([distribution spec](https://raw.githubusercontent.com/opencontainers/distribution-spec/main/spec.md)). The `uses`
  version is a tag; the lock digest is the digest. Notes that hang off a digest is where a "who vouches for this" record
  could go later (open).

## Meaning words: who keeps the list

- OpenAPI's registry and RFC 8126's policies are above (lesson 9). The OpenAPI registry lists 53 formats today,
  mostly numeric widths and RFC 3339 names, each with the JSON type it applies to and a "Deprecated" column
  ([registry](https://spec.openapis.org/registry/format/index.html)). It has no `git.*` or `money.*`: our words are
  domain meanings, which no outside list holds. Bare names (`uri`, `duration`, `date-time`, `uuid`) are therefore
  copied from there, never minted.
- The composition test used `git.commit`, `git.branch`, `money.usd`, `money.cents`, plus `uri`, `path` and `duration`:
  seven words for 13 programs
  ([friends](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/compose/friends)).
  A dictionary this small fits in one folder.
- JSON Schema's default is the annotation vocabulary: unknown formats "MUST NOT fail" to be collected, while the
  assertion vocabulary "MUST fail upon encountering unknown formats"
  ([validation](https://json-schema.org/draft/2020-12/json-schema-validation)). So a declaration must never turn on the
  assertion vocabulary, or every unknown meaning word becomes an error in a third party's validator.

## Type-directed search

- Hoogle searches by approximate type. Signature matching defines the ladder: exact,
  then relaxed by changing the relation (a partial order instead of equality) or the transformation (reordering
  parameters) ([Zaremski and Wing](https://www.cs.cmu.edu/~wing/publications/ZaremskiWing95.pdf)). Our route rule has
  the same two knobs: width and depth subtyping is the relation, and the field map is the transformation.
- A weakness carries over too. Hoogle's `a -> a` matches too much, and `{ head: string }` would match half the
  catalog. Meaning words are what make a query narrow, which is one more reason for authors to write them.

---

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

### P1. Three kinds of name, each with one job

| Kind | Where it appears | Resolves how |
| --- | --- | --- |
| Short program name `review` | a line | only through the flow's `uses` table |
| Full program name `github.com/alice/review` | the table, flow data, the lock | by the location it names |
| Step name `r1` | a line, after `as` | the step list of this flow (settled, unchanged) |

- Full names are location-shaped. A name whose first element has no dot (`kalfa/build`) is reserved for programs that
  ship with kalfa (Go's rule). A script's full name is where it is saved or published.
- A breaking change to a declaration is a new full name: `github.com/alice/review/v2`. Same name always means "still
  accepted by every flow checked against an earlier version", by the rules in flow-types.md (c) 2.
- `@` is taken (people, agents, connectors) and `#` is rooms, so the npm spelling `@scope/name` is out. The line's `.`
  already joins a step to an input (`b.fix`), so a full name never appears on a line, only in the table.
- Agrees with flow-shells.md (a word in program position "is looked up in the program registry and nowhere else", names
  are literals) and flow-security.md (a line names only what its caller may start). Changes one word: the Program
  glossary already uses **Registry** for the list of live processes
  ([GLOSSARY](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/GLOSSARY.md)), so call the list of
  declarations a **catalog** to avoid two meanings. flow-shells.md and flow-security.md both say "program registry".

### P2. The `uses` table and the lock

```text
// in a script, or one per project (placeholder spelling)
uses review = github.com/alice/review 1.4     // floor: 1.4 or later in this name
uses ci     = example.com/ci 1                 // floor: any 1.x
```

```text
// generated by `fabsh lock`, committed, never hand-edited (placeholder)
review  github.com/alice/review  1.4.2  sha256:9a07...  https://github.com/alice/review/raw/v1.4.2/review.json
ci      example.com/ci           1.0.0  sha256:4f1c...  https://example.com/.well-known/flow/ci.json
```

- Page 1 of the guide uses no `uses` line. The built-in `kalfa/*` programs resolve by short name, so the first 15
  minutes stay as short as flow-usability.md wants. `uses` appears when a friend's program first does.
- `fabsh lock` fetches each name once, checks that the declaration says the name it was fetched under
  (`flow/name-mismatch`), checks the file is self-contained, and writes the digest. Later runs fetch nothing: they read
  the lock, and a missing local copy is fetched by digest, not by name (Go's first-use rule, kept local).
- `fabsh update review` is the only thing that moves a pin. It chooses the lowest version at or above the floor that
  the author published as newest in the line, shows the declaration diff, and writes the new digest. No version range
  is solved: this is MVS without the solver.
- Flow data records full name, version and digest per step, never the short name. A handed-over flow (0029) carries the
  same, so text from an agent never picks a program by a name that your table could change. Agrees with
  flow-security.md P3 and index D20; agrees with flow-agents.md P1 (pin the graph) and index D16.

**Trace, with the awkward cases** (three friends: A wrote `build`, B wrote `review`, C wrote `ci`; one saved flow):

| Step | What happens | Result |
| --- | --- | --- |
| 1 | `fabsh lock` pins `review` 1.4.2 `sha256:9a07` | the flow runs |
| 2 | B publishes 1.5.0: a new optional field on the answer `approved` | digest changes; the check against the pin passes (outputs may add); the lock moves only on `update` |
| 3 | B re-publishes 1.4.2 with changed bytes | fetch by digest fails: `flow/declaration-changed`, names both digests; B is blamed, not the flow |
| 4 | B publishes 2.0.0, renaming `changes.commit` to `changes.sha` | new full name `.../review/v2`; the old name still works for old flows; the new one needs a new line |
| 5 | C copies the flow's line to a chat; a friend pastes it | `review` resolves in the friend's table, maybe to another author; fabsh prints the resolution once on first check; saved scripts carry their own `uses` |
| 6 | B's 1.4.2 description changes in a patch, shape the same | the shape check passes; the text digest differs; see P8 |
| 7 | A's `build` is restarted while the flow waits | the new process's `started` fact carries its declaration digest; same: go on; different: re-check |

Step 3 is the case that matters: a lock by name and version alone cannot catch it. Step 5 is the one the table makes
possible and the pin does not fix, so only a visible resolution can.

### P3. Publishing a declaration

- One JSON file per program version, in the shape of the prototype's `published.ts`: name, version, `by`, host, args,
  inputs, outputs, `answers`. Add `description` and `examples` (A2A skill style) and the `needs` and `reads` fields from
  flow-security.md. Schemas are bundled inside; no remote `$ref`.
- The digest is sha256 of the file's RFC 8785 canonical JSON. The same canonical form signs an A2A card, so a signer
  already exists for it.
- A publisher may serve a catalog file listing its programs, at a well-known path (placeholder:
  `/.well-known/flow/catalog.json`), the way RFC 9727 and A2A do. A local Fabrika can build the same file from the
  programs it has installed. A repo can commit the files and be fetched by raw URL. No server is required.
- `kalfa program publish` (placeholder) does four things: bundles, canonicalizes, runs the compatibility diff from
  flow-types.md (c) 2 against the previous published version and computes the bump (Elm's `bump`), then refuses a
  version number that understates the change. Effect programs get the schemas from `Schema.toJsonSchemaDocument`; other
  languages write the file by hand or from pydantic, as friend C did in the composition test.
- A published version is never changed. A bad one is named in a `retract` list in the catalog (Go): it stays fetchable,
  so a saved flow still runs, and any new `lock` warns.
- Agrees with flow-types.md (b) 1 and (c) 1; adds the file's place and the publish gate. Conflicts with nothing.

### P4. The meaning-word dictionary

- Three kinds of word. **Bare**: a name from JSON Schema or the OpenAPI Format Registry, copied (`uri`, `duration`).
  **Prefixed and listed**: `git.commit`, `money.cents`, kept in a folder of small files, one per word, each with a
  one-line meaning, the JSON type it applies to, an example, and `status: stable | deprecated`. **Prefixed and
  unlisted**: `acme.ticket`, free to use. All three compare by string equality.
- Who keeps it: the `@kalfa/flow` package, by pull request, with a duplicate check (First Come First Served). A
  pull request is refused only for a same-meaning duplicate, a reused meaning (never: a word keeps its meaning
  forever, flow-types.md (c) 4) or a malformed name. Prefixes `git` and `money` are kalfa's; everything else is the
  author's by use, like `vnd.` media types.
- The checker never reads the dictionary. Completion, `explain`, `find` and hints do. A word that is deprecated shows
  `use git.commit instead` as a hint (flagged unsafe to apply unread, as flow-types.md (d) asks).
- Declarations stay in the annotation vocabulary: never the format-assertion vocabulary.
- The agent-facing tool schema is a derived view. It folds unknown words into `description` ("commit id: git.commit")
  and marks optional fields as nullable, since OpenAI's strict mode lists its accepted formats and wants every field
  required. Untested: whether that API rejects an unknown `format`. The compose prompt already tells agents the meaning
  word, so the derived view need not carry it as a keyword.
- Agrees with flow-types.md (b) 3 ("a list of common names may grow by use; nobody must import it") and answers its
  "whether optional type names get used". **Conflicts** with one detail of flow-types.md: it carries the name by Effect's
  `identifier` annotation; the composition test found brands do not survive the export and `format` does, so `format`
  it is. Answers the composition README's open "who keeps the word list".

### P5. Search by data type

```text
fabsh find --takes git.commit      # inputs with a required field meaning git.commit
fabsh find --gives git.commit      # answers that carry a git.commit
fabsh find --from c.red            # inputs the answer red of step c fits, each with the map it needs
fabsh find --to b.fix              # answers that fit the input fix
fabsh find "review a commit"       # text over names, descriptions, tags, examples
```

- One function. `--from` and `--to` run route rule (a) of flow-types.md with one end open, over every declaration in
  the catalogs in scope. The result per row is one of: **fits**; **fits with a map** (and the map, found by meaning
  the way the composition test found `c.sha`); **needs an adapter** (and which fields are missing). That is the
  signature-matching ladder with our two knobs.
- Rank: meaning match, then name match, then shape only. A field with no meaning word adds a "shape only" mark and a hint
  to write one.
- `--takes` and `--gives` are an inverted index from meaning word to (program, input or answer, field path). Built from
  the digests in scope; rebuilt when a digest changes. At 13 programs a scan is enough; the index is for the day
  there are thousands.
- It is a program of its own, like `fabsh/check`, with its own declaration, so an agent can call it as a tool and the
  Claude-style text search can sit beside it. It answers in `@kalfa/diagnostics` shape for misses: `flow/no-match`
  with the nearest rows.
- Search sees only what you point it at: your tables, your catalogs. No global index; an aggregator can build one (the
  MCP registry's model).
- Agrees with flow-shells.md P2 and D14 (completion reads the declarations). New: nothing in files I read does it.

### P6. Errors for names and pins

Codes are placeholders. All stand alone, name both ends, and show full name and digest only in the long form (index C4).

- `flow/unknown-program`: `review` is in no table. Hint: the nearest short names in the table and the catalogs.
- `flow/ambiguous-name`: two tables give two full names. Say which tables, never pick one.
- `flow/name-mismatch`: the file at the URL says another name.
- `flow/declaration-changed`: the digest differs from the lock. Show the evolution verdict: compatible (go on, offer
  `update`) or breaking (stop, name the field).
- `flow/not-self-contained`: a remote `$ref` in a declaration.
- `flow/retracted`: the pinned version is on its catalog's retract list. A warning on a saved flow, an error on a new
  lock.
- `flow/uses-unused`: a table entry no step uses.

### P7. Pasted lines and agents

- A pasted bare line resolves through your table. On the first check fabsh prints each resolution once, as
  `review = github.com/alice/review 1.4.2`, and says when it came from the user table instead of the project's.
- A script carries its own `uses`. A script with a short name the project table does not know is an error, so a
  script cannot quietly mean different things on two machines.
- An agent writes either a line (resolved through the caller's table, showing the same print) or flow data (full
  names and digests, checked against the caller's rights). It cannot name a program the caller may not start.
- Touches index C15 (where a script's args come from): a script's full name comes from where it is saved. No conflict
  with the settled "a script is a flow with a name and args".

### P8. Open: one digest or two

Descriptions are text another author wrote and an agent reads. A changed description is the MCP rug pull, and it
changes nothing the checker reads. Option: two digests, `shape` (everything the checker and the evolution rules read)
and `text` (the whole file). A flow pins `shape` and keeps running. An agent session pins `text` and, on a change,
shows the text diff and asks. 55% sure: it separates a harmless wording fix from an agent-facing change. It adds one
more concept to a first page that has none, so keep it off page 1. Touches flow-security.md (text never selects a
route): a changed description is text from outside, and the flow still never reads it.

### P9. The `started` fact carries the declaration digest

The Program glossary's process fact `started` has pid, process name, program name, parent, place and journal key
([GLOSSARY](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/GLOSSARY.md)). Add the digest of the
declaration the process runs. The flow compares it with its pin when a step's process comes back, which is what
flow-types.md (c) 1 and index D16 ask for. About 20 lines. Needs a ruling in the Program package, so list it for
the Program ticket.

---

## Decisions this adds for the owner

Each is yes or no. None is decided here.

1. **Is a breaking change to a program's declaration a new full name (`.../v2`), as in Go?** Yes, about 75%. Why: two
   majors can then run in one flow, and the name itself says what the checker can promise. Cost: authors who rename
   a program lose their old flows' names. Alternative: same name, digest pin only, and the evolution check is the
   only gate.
2. **Does a flow's saved form hold full names plus digests, with short names only in a table?** Yes, about 85%.
3. **Is the meaning-word dictionary a pull-request folder with no gate in the checker?** Yes, about 80%.
4. **Is `find` part of the first build, or after the first trial?** After, about 65%. It is useful only once there are
   more than a dozen programs; the table, lock and digest are needed on day one.
5. **Call the declaration list a catalog, since Registry already means live processes?** Yes, about 90%.

---

## What this cannot tell us

- **Whether people learn `uses` and the lock in the 15-minute bar.** No one was tested. The plan keeps both off page 1
  by giving built-in programs short names. Only a first-contact trial (index D10) can say.
- **Whether authors will write meaning words, and whether a prefix collision ever happens.** The dictionary has seven
  words from one test. Nothing here shows a free prefix space staying clean at three friends or at three hundred.
- **The size of the cost.** The 900 lines and 25 to 35 hours are estimates from the prototype and the earlier file,
  not from a build.
- **Whether location-shaped names suit programs that run only on a local machine** with no repo or domain. A local
  catalog could use a path name (`./programs/ci.json`); I did not work out what its name is when moved.
- **Whether a type search helps an agent more than text search.** Anthropic's tool search is text over descriptions
  and argument names; I found no measurement of search by data type for agents. Hoogle's and Unison's users like it for
  people writing code, not for agents composing flows.
- **Trust.** A digest says the bytes are the ones you locked. It does not say the first fetch was honest. Go answers
  with a shared log, the MCP registry with namespace proof, A2A with signatures. How much of that to build is for the
  security file and its red-team trial, not decided here.
- **`format` in agent APIs.** I read OpenAI's documented list and did not call the API with an unknown format. I did
  not read how Anthropic's or MCP clients treat an unknown `format` in a tool schema.
- **Absence is not proof.** "Nothing I read searches by data type" means none of the catalogs and tool-search pages I
  read does.

## Sources not read, or read only in part

- Every page above came by direct download and a text-stripping script of mine, so page furniture is gone but content
  can be lost where a page builds text with JavaScript. Quotes were checked against the stripped text.
- The "dependency confusion" write-up (a public name beating a private one): its site returned 403 and I did not look for
  another copy, so the risk of one short name resolving to two places is argued here from Go's and npm's own docs.
- cargo-semver-checks: the project goals page returned almost nothing. A search summary gave a lint count; I did not use
  it.
- The Elm bump rules: I read one paragraph of the Elm compiler docs. The rules for what counts as major were not read.
- Go checksum database design (the transparency log paper) and the `sum.golang.org` protocol: not read; only the
  reference's description.
- Dolstra's thesis and the Nix content-addressed derivation RFCs: not read. The manual pages above were. Nix's
  content-addressed derivations may be marked experimental; I did not check.
- JSR's provenance, yank and governance pages: only immutability, scopes and slow types were read.
- Arazzo: I read the sections on versions, source descriptions and workflow ids, not the whole 87k-character page, and I
  looked for a digest field only in the source description object.
- A2A: read the Agent Card sections, signing and canonicalization. Not read: the discovery guide it links to.
- The MCP specification: read the tools page (long, so skimmed for names, schemas and list changes), the versioning
  page's first half and the discovery page. Not read: authorization, transports.
- OCI: read the distribution spec's terms and the referrers lines; not the image spec's descriptor rules.
- Hoogle's own paper and its type-matching rules: not read. Hoogle claims rest on its README.
- Zaremski and Wing: the PDF text is layout-extracted and noisy; I used the definition and the match ladder, not
  the paper's evaluation.
- Unison Share's type search page returned 404; the "type-based search" claim rests on one sentence of the big-idea page.
- Everything in other files of this run (flow-types.md, flow-security.md, flow-agents.md, flow-shells.md,
  flow-usability.md, flow-tryout.md, the running index) was read for the points cited and not re-verified.
