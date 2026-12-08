---
summary: How programs written by independent authors can route answers to each other safely in the flow language, with a typing rule for routes, compatibility rules and error reports, from primary sources.
---

# Typing routes between independent programs

Question: the flow language (`@kalfa/flow`, whose shell program is fabsh) routes one program's output case to another
program's input: `ci.check as c { red -> b.fix }`. How do programs written by different, independent authors compose
safely, when they share no types package and may not share a host language? What rule decides that a route type-checks,
how does a program change without breaking flows, and how are errors typed and reported?

The failure that started it: CI's `red` gives `{ head, failed: number }`, and build's `fix` wants
`{ head, notes: string[] }`. The prototype checker on [the ticket](https://github.com/kamp-us/tea-fabrika/issues/3494)
matched fields by name and kind, and refused it with no way forward.

This builds on the earlier [prior-art survey for the flow line](https://github.com/kamp-us/tea-fabrika/blob/research/flow-line-prior-art/.kalfa/research/flow-line-prior-art.md),
which covered shells, jq, state machines as data, Arrows and node editors. It does not repeat them. Its lesson 1 (answers
are a closed, declared set per program, and a route block is a checked sum eliminator) is taken as given here.

**Method.** Four helper agents each read two areas from primary sources (papers, specs, official docs, source code),
and ran small checks where they could: rustc 1.97.1, tsc 7.0.2, Gleam 1.2.1, and the repo's installed effect 4.2.1.
Quotes that came through a fetch tool that summarizes are marked "(fetch extract)" and may be trimmed. Tags: **steal**
(take it), **avoid** (a known trap), **open** (we must decide).

---

## The answer

**Recommended discipline: structural fit, checked at the route from published declarations, with an explicit, total
field map where the two ends differ, optional owner-prefixed names for meaning, opposite compatibility rules for inputs
and outputs, and a check at run time that blames one named side.**

In plain steps:

1. Each program publishes its declaration (args, inputs, outputs) as data: a JSON Schema document. fabsh reads only that,
   so no author imports another's package or even shares a language.
2. fabsh checks every route from the two declarations before anything runs. Every field the input needs must be found in
   the answer by the same name, with a type that fits. Extra fields are dropped. This is width and depth subtyping, and
   it is safe here because a message is an immutable copy.
3. Where the ends differ, the line author writes the missing fields on the route, in a tiny map that cannot fail, or puts
   an adapter program between the two steps. Nothing is guessed: the checker writes each route's full field map into the
   flow data.
4. A field's type may carry an optional name with an owner's prefix (`git.sha`). Two named types fit only when the names
   match.
5. A program evolves under opposite rules: inputs may only accept more, and outputs may only promise more. A machine diff
   checks each new version, and every flow pins the declarations it was checked against by hash.
6. At run time, the flow checks what it reads against the writer's declaration. A failure names one side to blame, and
   becomes an answer a route can take. Nothing is dropped in silence.

For the example: `red -> b.fix` does not compile. The error sits on the route and names both ends. The line author fixes
it with `red -> b.fix(notes: ["CI is red: {failed} checks failed"])` or with an adapter step. (The map's spelling here is
a placeholder.)

**Why this and not the alternatives.** One shared types package (nominal typing) needs every author to import it, which
three friends in three repos will not do. A global vocabulary (JSON-LD, schema.org) makes every author keep a mapping
file, or makes the types loose on purpose. Guessing by name (PowerShell's ByPropertyName) was ruled out by the earlier
survey. Gradual and set-theoretic types are the right theory for a program that declares nothing, but every program here
declares. Multiparty session types would need every author to declare a behavior, which message comes when, on top of the set of messages.

**What it costs.** About 1,500 lines across 6 to 8 files plus tests, roughly 20 to 30 agent hours: the fit rule and the
map (about 400 lines), the compatibility diff (graphql-js's equivalent is about 670 lines), hashing and recheck on start
(about 150), blame at run time in the flow program (about 150), and two additions to `@kalfa/diagnostics` (secondary
places and a hint's safety flag, about 150). This is a guess, sized against the prototype checker (about 330 lines).
Each program author pays one thing: publishing the declaration, which an Effect program gets from
`Schema.toJsonSchemaDocument`.

**How sure.** High, about 85%, on structural fit plus explicit maps plus blame at run time: every system built for
independent authors lands there (Go, Nushell, Avro, CUE, Akka Typed, Typed Racket, Scribble), and none needs a shared
package. Medium, about 60%, on the optional type names: they fix "same name, different meaning", but no source shows them
at our scale, and they add one rule to learn. Medium, about 65%, on the rule for a new output case (closed by default,
`open` fields need an `else` route).

---

## Top 12 lessons, ranked by how much they would change the design

1. **steal: check each route structurally from both declarations, before anything runs.** A record type is a subtype of
   another "if A has all the attributes (fields) of B, and possibly more, and the types of the common attributes are
   respectively in the subtype relation"
   ([Cardelli and Wegner 1985](https://cs.unc.edu/~stotts/COMP590-059-f21/FUNC/Lambda/cardelliWegner85.pdf)). Go gets
   independent authors to compose this way with no declaration of intent ([Go FAQ](https://go.dev/doc/faq)), and Nushell
   checks record pipelines the same way at parse time
   ([`collection_columns.rs`](https://github.com/nushell/nushell/blob/main/crates/nu-protocol/src/collection_columns.rs)).
   Depth subtyping is safe only because our messages are immutable copies
   ([lecture notes](https://groups.seas.harvard.edu/courses/cs152/2011sp/lec13.pdf): "Depth subtyping is unsound in the
   presence of mutation").
2. **steal: bridge a mismatch with an explicit map that the line owns, local and total.** Akka Typed bridges two
   protocols with an explicit `messageAdapter`, never by field names
   ([interaction patterns](https://doc.akka.io/libraries/akka-core/current/typed/interaction-patterns.html), fetch
   extract). Rust's orphan rule shows why a map must stay local: a global one lets two crates "implement the same trait
   for the same type in incompatible ways" ([reference](https://doc.rust-lang.org/reference/items/implementations.html)).
   Dhall shows why it must be total: "If an expression type-checks then evaluating that expression always succeeds"
   ([safety guarantees](https://docs.dhall-lang.org/discussions/Safety-guarantees.html)). Step Functions shows the
   opposite: its JSONata maps can fail at run time with `States.QueryEvaluationError`
   ([transforming data](https://docs.aws.amazon.com/step-functions/latest/dg/transforming-data.html)).
3. **steal: a route is a cast with a label, so a checked line cannot be blamed.** "When a program integrating less-typed
   and more-typed components goes wrong, the blame must lie with the less-typed component"
   ([Wadler and Findler 2009](https://homepages.inf.ed.ac.uk/wadler/papers/blame/blame.pdf)). Scribble checks each
   message at the sender and at the receiver, so "each conversation monitor is able to protect the local endpoint within
   an untrusted network" ([Scribble](https://mrg.cs.ox.ac.uk/publications/the-scribble-protocol-language/invited.pdf)).
   Our messages carry no functions, so only the sender can be blamed at run time.
4. **steal: opposite compatibility rules for inputs and outputs, checked by a machine diff.** BACKWARD means a consumer
   on `X` reads data written with `X-1`; FORWARD means data written with `X` is read by consumers on `X-1`
   ([Confluent](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html)).
   graphql-js's `findBreakingChanges` applies opposite rules to input and output fields
   ([source](https://github.com/graphql/graphql-js/blob/16.x.x/src/utilities/findBreakingChanges.ts)), and CUE uses one
   relation for both "is this value OK" and "is the new API compatible": "a new version may not forbid what was allowed
   in the older version" ([logic of CUE](https://cuelang.org/docs/concept/the-logic-of-cue/)).
5. **open: what a new output case does to old flows.** Elm wants no wildcard, so "the compiler points out all the places
   that need to be updated" ([missing patterns](https://raw.githubusercontent.com/elm/compiler/master/hints/missing-patterns.md)).
   Rust's `#[non_exhaustive]` forces other crates to write `_` so old code still compiles
   ([reference](https://doc.rust-lang.org/reference/attributes/type_system.html)), and the lint that would name the
   missed case is still unstable. Protobuf moved to open enums "because of the unexpected behavior that closed enums
   cause" ([enums](https://protobuf.dev/programming-guides/enum/)). The proposal takes both: closed by default, `open`
   per field with a required `else`, and fabsh names any new case that lands in `else`.
6. **avoid: failure names as free strings, and a catch-all that is not total.** In Step Functions "Errors are identified
   by case-sensitive strings", nothing checks `ErrorEquals` against what a task raises, and `States.ALL` "cannot catch
   the `States.DataLimitExceeded` terminal error or `Runtime` error types"
   ([error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html)). Temporal's
   failure `type` is a class name string, so a rename changes it ([failures](https://docs.temporal.io/references/failures)).
   Effect is the model to copy: `catchTag` accepts only a tag the effect can fail with, and removes it from the type
   ([expected errors](https://effect.website/docs/error-management/expected-errors/)).
7. **avoid: silent openness.** Every open system has a silent typo: OCaml's misspelled tag "the compiler has no way to
   see" ([polymorphic variants](https://ocaml.org/manual/5.2/polyvariant.html)), CUE's `feild1` landing in an open struct
   ([spec](https://cuelang.org/docs/reference/spec/)). Effect's decode drops unknown keys by default, and both Effect and
   TypeScript accept `red` into a `fix` whose `notes` is optional, with no error (run by a reader with effect 4.2.1 and tsc
   7.0.2). So programs declare closed case sets, a route block has no wildcard, and a map the line author writes gets an
   excess-field check, as TypeScript does for object literals
   ([object types](https://www.typescriptlang.org/docs/handbook/2/objects.html)).
8. **steal: pin each declaration by a hash of its canonical form.** Dhall imports carry `sha256:` of "a canonical
   encoding of the program's syntax tree", so "you will never get the wrong import"
   ([safety guarantees](https://docs.dhall-lang.org/discussions/Safety-guarantees.html)). Unison names every definition
   by "a hash of its syntax tree" ([the big idea](https://www.unison-lang.org/docs/the-big-idea/)). A flow pins what it
   was checked against, and a changed program is rechecked at start, not found out mid-run.
9. **steal: put the error on the route, label both ends, and say whether the fix is safe to apply.** rustc: "reduce the
   span to the smallest amount possible", secondary labels over extra notes, and a suggestion's applicability
   (`MachineApplicable` or not) ([rustc dev guide](https://rustc-dev-guide.rust-lang.org/diagnostics.html)). Elm: show
   "the code exactly as you wrote it", "every message has a useful hint", and a type diff that "hides information that is
   not directly relevant" ([errors for humans](https://raw.githubusercontent.com/elm/elm-lang.org/master/pages/news/compiler-errors-for-humans.elm),
   [compilers as assistants](https://raw.githubusercontent.com/elm/elm-lang.org/master/pages/news/compilers-as-assistants.elm)).
   tjq: name where a value is wanted and where it came from as two separate things
   ([tjq](https://github.com/alpaylan/tjq)).
10. **steal: a bad route becomes a hole, and the rest of the line still checks.** Hazel gives "every editor state ... a
    static meaning" ([POPL 2019](https://arxiv.org/pdf/1805.00155v2)), and localizes errors so "localization decisions
    are systematically predictable" ([POPL 2024](https://popl24.sigplan.org/details/POPL-2024-popl-research-papers/70/Total-Type-Error-Localization-and-Recovery-with-Holes)).
    An agent that writes half a line gets every other route checked.
11. **steal: names are optional, owner-prefixed and permanent; avoid a central vocabulary.** Media types let anyone mint
    a name under `vnd.` or `prs.` ([RFC 6838](https://www.rfc-editor.org/rfc/rfc6838.html)); CloudEvents' `type` "SHOULD
    be prefixed with a reverse-DNS name" ([spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)); the
    `X-` prefix failed because "unstandardized parameters have a tendency to leak into the protected space"
    ([RFC 6648](https://www.rfc-editor.org/rfc/rfc6648.html)). schema.org's types are "closer to 'guidelines' than to
    formal rules" ([data model](https://schema.org/docs/datamodel.html)), which is fine for a search engine and wrong for
    a program that acts.
12. **avoid: promising deadlock freedom, or adopting full multiparty session types.** Progress needs processes that do
    not interleave sessions ([Honda, Yoshida, Carbone 2008](https://www.doc.ic.ac.uk/~yoshida/multiparty/multiparty.pdf)),
    and our programs are long-lived and join many flows. Take the bottom-up part instead: check properties on the local
    types the parts publish, with no global type
    ([Less Is More, 2019](https://mrg.cs.ox.ac.uk/publications/less-is-more-multiparty-session-types-revisited/preprint.pdf)).
    Keep `timeout` on every step.

---

## 1. Structural and nominal typing, subtyping, rows, open variants

- **The record rule** is old and settled: width (more fields is fine) plus depth (a field's type may be narrower)
  ([Cardelli and Wegner 1985](https://cs.unc.edu/~stotts/COMP590-059-f21/FUNC/Lambda/cardelliWegner85.pdf)). They also
  name a trap: passing a richer record through a function typed on a poorer one means "we lose type information".
  **open:** a pass-through step (log, tee) drops fields it does not know, unless it is typed with a row.
- **Depth subtyping needs immutable fields.** "Soundness of this rule depends crucially on fields being immutable!"
  ([lecture notes](https://groups.seas.harvard.edu/courses/cs152/2011sp/lec13.pdf)). Java's covariant arrays pay for this
  with a run-time `ArrayStoreException` ([JLS 10.5](https://docs.oracle.com/javase/specs/jls/se21/html/jls-10.html)).
  **steal:** our payloads are copies, so depth is safe; keep it that way.
- **Record concatenation breaks inference.** Wand's goal is ours ("we will never get a message such as 'can't find
  field'"), but "Concatenation poses severe problems for typing systems"
  ([Wand 1989](https://www.cs.tufts.edu/~nr/cs257/archive/mitch-wand/types-simple-objects.pdf)). Elm dropped field
  addition and deletion because "Pretty much no one ever used" them
  ([compilers as assistants](https://elm-lang.org/blog/compilers-as-assistants)). **avoid:** record merge operators on a
  line.
- **Rows give must, may and must-not.** Rémy's sum fields say whether a value "must ... may ... or must not ... be
  injected into this field" ([Rémy 1989](https://www.cs.tufts.edu/~nr/cs257/archive/didier-remy/type-checking-records.pdf)).
  PureScript's open rows (`{ foo :: Int | r }`) let a generic step keep fields it does not know
  ([types](https://github.com/purescript/documentation/blob/master/language/Types.md)). **steal** the words for "a
  program may give" versus "a route must take".
- **OCaml polymorphic variants are our answers.** `[> a | b]` means "you should at least be able to match" them; `[< a |
  b]` means a function "may be applied to" only them ([manual](https://ocaml.org/manual/5.2/polyvariant.html)). A route
  is well typed when the cases the writer declares are a subset of the cases the block takes. Tags need no shared
  declaration: Garrigue's design hashes "tag names", because numbering tags globally failed as "Separate compilation
  breaks it" ([1998](https://www.kurims.kyoto-u.ac.jp/~garrigue/papers/variants.ps.gz)). The cost: "the typing
  introduced by this construct is weak ... if we misspell `apple into `aple" nothing catches it, and "trading safety for
  more reuse also means weaker help from the type system"
  ([2000](https://www.kurims.kyoto-u.ac.jp/~garrigue/papers/variant-reuse.ps.gz)). **steal:** declare closed case sets
  ("annotating the definition itself", per the manual), and check the block against the declared set.
- **OCaml objects never drop fields implicitly.** "Subtyping is never implicit", and forgetting fields takes
  `(x :> t)` ([objects](https://ocaml.org/manual/objectexamples.html), read from the manual's source). **open:** whether
  dropping `failed` should be silent. The proposal makes it visible in the compiled map, not in the line.
- **TypeScript** is structural because JavaScript "widely uses anonymous objects", but checks fresh object literals for
  excess properties because "there's probably a bug in this code"
  ([compatibility](https://www.typescriptlang.org/docs/handbook/type-compatibility.html),
  [objects](https://www.typescriptlang.org/docs/handbook/2/objects.html)). **steal** that split: a passed-through answer
  gets width; a map the line author writes gets an excess check.
- **Go and Swift.** Go: a type implements an interface "by implementing the methods of that interface, nothing more",
  which lets interfaces "be added after the fact" ([FAQ](https://go.dev/doc/faq)). Go's named types still need an explicit
  conversion: a value is assignable when the types are identical, or have identical underlying types "and at least one
  of V or T is not a named type" ([spec](https://go.dev/ref/spec)). Swift: conformance is explicit, but a third party can
  "extend an existing type to adopt ... a new protocol"
  ([protocols](https://raw.githubusercontent.com/swiftlang/swift-book/main/TSPL.docc/LanguageGuide/Protocols.md)).
  **steal:** the consumer says what it needs; the line author, a third party, can bridge without touching either
  program.

## 2. Gradual and set-theoretic types: what "type safe" can mean at a boundary

- **When both ends are declared, everything is caught statically.** "For fully-annotated programs all type errors are
  caught at compile-time"; with an unknown type `?`, a cast goes on the argument
  ([Siek and Taha 2006](https://www.schemeworkshop.org/2006/13-siek.pdf)). **avoid:** an undeclared step in the middle
  (`red -> script -> fix`) makes both checks `?`, and consistency "is not transitive", so the error moves to run time.
- **Blame.** Each cast carries a label; positive blame goes to the term, negative to the context
  ([Wadler and Findler 2009](https://homepages.inf.ed.ac.uk/wadler/papers/blame/blame.pdf)). With first-order messages
  (no functions, no reply channels) only positive blame can happen: the sender. **steal** the slogan as our promise.
- **Typed Racket** puts the importer's stated type at the boundary: "`require/typed` ... expands into contracts, which are
  enforced as values cross module boundaries". Its errors say who "broke its own contract", what was "promised", what was
  "produced" and whom it is "blaming" ([guide](https://docs.racket-lang.org/ts-guide/typed-untyped-interaction.html),
  fetch extract; [paper](https://arxiv.org/pdf/1106.2575)). **steal** the four parts. **steal** also `require/typed` for a
  program that publishes nothing: the line author states its type, and the run checks it.
- **The cost of checking at boundaries is wrappers, which we do not have.** Sound gradual typing slowed some programs
  "up to 105x", because higher-order values "become contracts that wrap the imported value"
  ([Takikawa et al. 2016](https://www2.ccs.neu.edu/racket/pubs/popl16-tfgnvf.pdf)). One first-order message per answer is
  cheap to check deeply.
- **Elixir's set-theoretic types.** `dynamic()` is "both a supertype and subtype of every other type", unlike `term()`; a
  "strong" function either returns in its codomain or fails a dynamic check; maps are closed unless written with `...`
  ([Castagna, Duboc, Valim 2024](https://arxiv.org/pdf/2306.06391)). The checker warns only "where all combinations of a
  type *will* fail" ([docs](https://elixir.hexdocs.pm/gradual-set-theoretic-types.html), fetch extract). **steal:** a
  reader that decodes at its door is a strong arrow. **open:** for an undeclared end, warn only on a sure failure.
- **TypeScript gives up soundness on purpose.** A non-goal is to "Apply a sound or 'provably correct' type system", and
  another is to rely on "run-time type information"
  ([design goals](https://github.com/Microsoft/TypeScript/wiki/TypeScript-Design-Goals)). Types are erased, and a fabsh
  line is JSON, so TypeScript never sees a route between two packages. **avoid** trusting TypeScript types across
  authors. **steal** its message shape: "Property 'notes' is missing in type 'Red' but required in type 'Fix'" (tsc run
  by a reader).
- **Parse, don't validate.** "The difference between validation and parsing lies almost entirely in how information is
  preserved", and it should "happen at the boundary"
  ([essay](https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/), fetch extract). Effect 4.2.1's decode is
  this, but its error names a path inside the value and nothing else: `Missing key at ["notes"]`, with no route, sender or
  line (run in this repo). **open:** wrap the issue in a route error that carries the blame.

What "type safe" can mean here: a line fabsh accepted never sends a message its reader's declaration refuses,
provided each program keeps its own declaration. When a program does not, the first check after it catches the value
and names that program. It cannot mean more, since another author's program is code we do not run through our compiler.

## 3. Schema evolution across independent teams

- **Protobuf.** Fields are known by number, which "cannot be changed once your message type is in use" and "should never
  be reused"; removed numbers are `reserved`; proto3 "preserve[s] unknown fields"
  ([proto3 guide](https://protobuf.dev/programming-guides/proto3/)). "Required" is the lesson: "`required` must not be
  used for new fields", and "It is nearly impossible to safely change a field from `required` to `optional`"
  ([proto2 guide](https://protobuf.dev/programming-guides/proto2/)). Cap'n Proto calls it "a horrible mistake": a deep
  field turned optional made "the whole message [fail] to parse, envelope and all", and "Low-level infrastructure that
  doesn't care about message content should not validate it at all" ([FAQ](https://capnproto.org/faq.html)).
  **steal:** the flow program checks only what it reads (the case tag and the fields its maps read), never the whole
  payload; the reader checks the rest. **steal:** names are tombstoned, never reused.
- **Cap'n Proto unions** may grow, since readers "should already know to check the union's tag ... (although they may or
  may not behave reasonably when the tag has a value they don't recognize)" ([language](https://capnproto.org/language.html)).
  **avoid** "may or may not": a new case needs a decided path.
- **Avro** is the cleanest model: reading always uses the writer's schema and the reader's; fields match by name; a
  writer field the reader lacks is ignored; a reader field the writer lacks takes the reader's default, else "an error is
  signalled"; renames go through the reader's aliases; and stored data "should always include the writer's schema"
  ([spec](https://avro.apache.org/docs/1.12.0/specification/)). **steal:** fit is a function of two declarations, known
  before any data exists.
- **Schema registries** name the directions. BACKWARD: "consumer using schema `X` can process data produced with schema
  `X` or `X-1`"; FORWARD: "data produced using schema `X` can be read by consumers with schema `X` or `X-1`"; `_TRANSITIVE`
  checks "against all previous versions"
  ([Confluent](https://docs.confluent.io/platform/current/schema-registry/fundamentals/schema-evolution.html)). A registry
  only compares versions of one subject; it never says whether `red` fits `fix`. Its JSON Schema notes warn that an open
  writer may already have sent a name with another type, so adding that property to a reader is unsafe
  ([JSON serdes](https://docs.confluent.io/platform/current/schema-registry/fundamentals/serdes-develop/serdes-json.html)).
  **steal:** the flow sends only declared fields, which closes that trap without closing every schema.
- **GraphQL** evolves without versions, since it "only returns the data that's explicitly requested"
  ([schema design](https://graphql.org/learn/schema-design/)). graphql-js lists breaking changes (`FIELD_REMOVED`,
  `REQUIRED_INPUT_FIELD_ADDED`) and "dangerous" ones (`TYPE_ADDED_TO_UNION`), with opposite rules for output and input
  nullability ([source](https://github.com/graphql/graphql-js/blob/16.x.x/src/utilities/findBreakingChanges.ts)).
  **steal:** a route names exactly the cases and fields it uses, so a diff knows which flows a change touches.
- **Apollo Federation** composes separately owned subgraphs in a build step that works "like a compiler error that
  prevents you from running invalid code"; output types merge by union, inputs by intersection, and a type used both ways
  must "match exactly" ([composition rules](https://www.apollographql.com/docs/graphos/reference/federation/composition-rules)).
  **steal:** fabsh compiling a line is this step. **open:** whether `head` should be a declared join key, like `@key`.
- **JSON Schema** is open by default ("By default any additional properties are allowed"), and closing composed schemas
  needs `unevaluatedProperties`, not `additionalProperties: false`
  ([object reference](https://json-schema.org/understanding-json-schema/reference/object)). Effect 4.2.1's
  `toJsonSchemaDocument` writes `"additionalProperties": true` (run in this repo).
- **CloudEvents** asks for a different `dataschema` URI on an incompatible change, and its primer says the `type` should
  change too, with the producer "encouraged to produce both the old event and the new event for some time"
  ([spec](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md),
  [primer](https://github.com/cloudevents/spec/blob/main/cloudevents/primer.md)). **steal:** an incompatible change to a
  case is a new case name, given beside the old one for a while.

## 4. Shared vocabularies that worked or failed

- **Media types** work because anyone can mint a name without a central owner: the vendor tree (`vnd.`) and personal tree
  (`prs.`) register with light review, and `+json` names the underlying syntax so a generic tool can read a type it does
  not know ([RFC 6838](https://www.rfc-editor.org/rfc/rfc6838.html)). The `x.` tree "cannot be registered". RFC 6648
  retired `X-` because such names leak into the standard and then live twice ("x-gzip" and "gzip"), and advises names
  that "incorporate the organization's name or primary domain name" ([RFC 6648](https://www.rfc-editor.org/rfc/rfc6648.html)).
  **steal:** owner-prefixed names. **avoid:** `x-`, `experimental` or `v0-` names on cases and fields.
- **JSON-LD** fixes name clashes with "unambiguous identifiers": a context maps short terms to IRIs, and keys that do not
  map "are not Linked Data and thus ignored" ([JSON-LD 1.1](https://www.w3.org/TR/json-ld11/)). It names things; it does
  not check shapes. **avoid:** a mapping file per author fails the 15-minute bar, and silently ignoring unmapped keys is a
  trap.
- **schema.org** is loose on purpose: tools are "not obliged to treat unexpected structures as errors", "In the spirit of
  'some data is better than none'" ([data model](https://schema.org/docs/datamodel.html)). **avoid** for programs that act
  on data.
- **LSP** shares one language-neutral model: "Since 3.17 there is a meta model describing the LSP protocol", from which
  code can be generated; features are negotiated by "capability flags"; and "the using side of an enumeration shouldn't
  fail on an enumeration value it doesn't know"
  ([LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/)). **steal:** a
  declaration as language-neutral data, which is how a program in another language joins.
- **Nushell plugins** in any language send their signatures as data, and record types fit by width: "extra fields in
  `self` are irrelevant" ([plugin protocol](https://www.nushell.sh/contributor-book/plugin_protocol_reference.html),
  [source](https://github.com/nushell/nushell/blob/main/crates/nu-protocol/src/collection_columns.rs)). The protocol page
  says nothing about a plugin whose output breaks its declared type. **avoid:** trusting a foreign program's declared
  output unchecked.
- **PowerShell across remoting** sends a list of type names with no checked shape, and "Mapping type names to concrete
  types is outside the scope of the protocol"; the receiver prefixes `Deserialized.`, so every view lists two names
  ([MS-PSRP](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-psrp/2784bd9c-267d-4297-b603-722c727f85f1),
  [source](https://github.com/PowerShell/PowerShell/blob/master/src/System.Management.Automation/engine/serialization.cs)).
  **avoid:** a type name with no shape is only a label.

Across all of them: **no system makes two different types compatible through evolution rules.** Those rules cover one
type over time. Between two authors' types, every system either refuses at the boundary (Avro, Nushell, Federation) or
needs an explicit map (an Avro alias, a JSON-LD context, a Federation resolver).

## 5. Identity by hash, and types as values

- **Unison** identifies each definition by "a hash of its syntax tree", and names are metadata
  ([the big idea](https://www.unison-lang.org/docs/the-big-idea/)). A structural type is hashed "with all identifiers
  removed", so `Suit` and `Direction` become one type, and "Unison will not stop us providing a Direction where a Suit is
  expected"; unique types are the default and get "a universally unique identifier"
  ([unique and structural types](https://unison-lang.org/docs/fundamentals/data-types/unique-and-structural-types)). There
  is no subtyping, so both of our examples need a conversion. **steal:** a shared type can be a hash anyone fetches, not
  a package everyone installs. **avoid:** a shape hash that drops labels; our field and case names carry the meaning.
- **Dhall** needs exact type equivalence on application ("If the inferred input type of the function does not match ...
  that is a type error"), narrows explicitly with `e.(s)`, pins imports by hash, and is total
  ([language tour](https://docs.dhall-lang.org/tutorials/Language-Tour.html),
  [type inference](https://raw.githubusercontent.com/dhall-lang/dhall-lang/master/standard/type-inference.md)). **steal:**
  pin by semantic hash; a map sublanguage that cannot loop or fail.
- **CUE** puts every value, types included, in one order; "if a is an instance of b it may have fields with labels that
  are not defined for b"; a definition is closed unless it has `...`; and "a new version may not forbid what was allowed in
  the older version" ([spec](https://cuelang.org/docs/reference/spec/),
  [logic of CUE](https://cuelang.org/docs/concept/the-logic-of-cue/)). The Go API's `Subsume` "reports nil when w is an
  instance of v" ([cue package](https://pkg.go.dev/cuelang.org/go/cue)). **steal:** one relation, instance-of, for three
  jobs: a route fits, a value passes the door, a new version is safe.
- **In this repo.** Effect 4.2.1 keeps an `identifier` annotation in the JSON Schema export as a named definition
  (`"$ref": "#/$defs/git.sha"`), while `Schema.brand` "only narrows the TypeScript output type" and "Schema
  representations and generated schema code omit the brand" (source comment in `effect/src/Schema.ts`, and a run). So an
  identifier, not a brand, is the carrier for a type name that crosses languages.

## 6. Session types and typed actors

- **Session types** make the two ends of one channel dual: "Compatibility means each common channel k is associated with
  complementary behaviours" ([Honda, Vasconcelos, Kubo 1998](https://filipendule.github.io/mgs/honda.vasconcelos.kubo.pdf)).
  That assumes both ends were designed against one channel type. Ours were not.
- **Multiparty session types** give "communication safety", "progress" and "session fidelity" from a global type and its
  projection to each peer, designed top-down: "First, we design a global type G" ([Honda, Yoshida, Carbone 2008](https://www.doc.ic.ac.uk/~yoshida/multiparty/multiparty.pdf)).
  Progress needs processes that do not interleave sessions. **avoid** promising it.
- **Bottom-up fits independent authors.** "Less Is More" needs no "global multiparty session types nor binary session type
  duality", and checks properties of the collected local types
  ([Scalas and Yoshida 2019](https://mrg.cs.ox.ac.uk/publications/less-is-more-multiparty-session-types-revisited/preprint.pdf)).
  Each program's declaration is its local type; the line names which ones meet.
- **Scribble** projects a protocol to each role and, in Java and Python, monitors at run time: "if every endpoint is
  monitored to be correct, the same communication-safety property is guaranteed"
  ([Scribble](https://mrg.cs.ox.ac.uk/publications/the-scribble-protocol-language/invited.pdf)).
- **Typed actors.** Akka Typed's `ActorRef[T]` ensures "only the right kind of messages can be sent", and "the sending
  actor does not, and should not, support receiving the response messages of another actor", so a `messageAdapter`
  translates ([interaction patterns](https://doc.akka.io/libraries/akka-core/current/typed/interaction-patterns.html),
  fetch extract). Mailbox types are "most commonly variant types detailing all of the messages that can be received", and
  a sender must wrap its value in the receiver's type ([Fowler, Lindley, Wadler 2017](https://arxiv.org/pdf/1611.06276)):
  our route does that wrapping, so a sender never imports the receiver's types. Gleam's typed `Subject` checks sends, but
  an actor that gets an unmatched message will "discard it and log a warning"
  ([actor](https://gleam-otp.hexdocs.pm/gleam/otp/actor.html), fetch extract). **avoid** discard. eqWAlizer gives a
  received message `dynamic()` ([gradual](https://github.com/WhatsApp/eqwalizer/blob/main/docs/reference/gradual.md)),
  and Gradualizer does nothing without specs ([repo](https://github.com/josefs/Gradualizer)): the Erlang checkers give up
  exactly at our boundary.

**Are our routes a session-typed protocol?** Partly. A route is one interaction plus a relabel and a map, which plain
session types do not have. A fix round with `max 2` is bounded recursion, which adds termination they do not give. `&`
is fork and join; joins need global graphs ([Lange, Tuosto, Yoshida 2015](https://www.doc.ic.ac.uk/~jlange/papers/lty15.pdf),
abstract only). Three properties come cheaply from flow data plus declarations: each payload fits (communication safety
per route), each target is a declared input (no unexpected message), and each answer is routed (no orphan output).
Deadlock freedom would need every program to declare its behavior as a state machine, and no interleaving across flows.
Not worth it now; keep `timeout` and `limit`.

## 7. Errors as types

- **Elm** treats "errors as data": an HTTP result comes back as `Result Http.Error String` and `update` must handle both;
  `BadBody` means "the body of the response was something unexpected"
  ([error handling](https://guide.elm-lang.org/error_handling/), [Http.elm](https://raw.githubusercontent.com/elm/http/master/src/Http.elm)).
  **steal:** a value refused at a door becomes a named case, like `BadBody`, not a crash or a log line.
- **Rust.** `Result` is `#[must_use]`, so ignoring one warns; `?` converts errors through `From`, written once
  ([std result](https://doc.rust-lang.org/std/result/index.html),
  [book](https://doc.rust-lang.org/book/ch09-02-recoverable-errors-with-result.html)). `#[non_exhaustive]` makes other
  crates add `_`, and a reader's run gave "`Check` is marked as non-exhaustive, so a wildcard `_` is necessary to match
  exhaustively" ([reference](https://doc.rust-lang.org/reference/attributes/type_system.html)).
- **Koka** tracks "the effect of every function in its type", and a handler "discharged the raise effect"
  ([book](https://koka-lang.github.io/koka/doc/book.html)). **steal:** a route block is a handler; each route removes a
  case from what a step can still answer.
- **Effect** tracks expected errors in the `E` channel, not defects
  ([two error types](https://effect.website/docs/error-management/two-error-types/)). In the v4 source, `catchTag`
  requires `K extends Tags<E>`, so naming a tag the effect cannot fail with is a compile error (`effect/src/Effect.ts`,
  read by a reader). Program's glossary already splits a typed **Error** (the process goes on) from a **Defect** (it
  stops) ([Program glossary](../../kalfa/program/GLOSSARY.md)).
- **Exhaustiveness wording.** rustc names the missing case and offers the arm to paste
  (`non-exhaustive patterns: Verdict::Changes { .. } not covered`); Elm says "This `case` does not have branches for all
  possibilities" and lists them; OCaml gives an example value; TypeScript's `never` trick reads
  "Type 'Triangle' is not assignable to type 'never'", which names no route
  ([narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)). **steal** rustc and Elm; **avoid** the
  `never` wording.
- **Step Functions** and **Temporal** name failures with unchecked strings (lesson 6). An uncaught Step Functions error
  "fail[s] the whole state machine" ([error handling](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html)).
  In Temporal, other exceptions fail the Workflow Task and it "is retried", "until the Workflow Execution Timeout, which
  is unlimited by default" ([TypeScript failure detection](https://docs.temporal.io/develop/typescript/failure-detection)),
  so a plain bug looks like a hang. **avoid:** a type bug that turns into a silent retry.

## 8. Learnability and error messages

- **Elm**: show "the code exactly as you wrote it"; "Every message has a useful hint"; "General context is *above* the
  code ... more specific hints are *below*"; a JSON report for tools
  ([errors for humans](https://raw.githubusercontent.com/elm/elm-lang.org/master/pages/news/compiler-errors-for-humans.elm)).
  "Compilers should be assistants, not adversaries"; "this expected vs actual dichotomy does not *really* make sense in a
  lot of cases"; "No More Cascading Errors"
  ([compilers as assistants](https://raw.githubusercontent.com/elm/elm-lang.org/master/pages/news/compilers-as-assistants.elm)).
  A route has two ends and neither is "expected", so the roles are "gives" and "needs". **avoid** one of Elm's habits:
  with one field missing on each side it always suggests a typo, whether or not the names look alike
  ([Type.hs](https://raw.githubusercontent.com/elm/compiler/master/compiler/src/Reporting/Error/Type.hs)).
- **rustc**: a primary span that makes sense alone, secondary labels over extra notes, "Try not to emit multiple error
  messages for the same error", suggestions that are statements and carry an applicability, and an error code with a long
  explanation only when it adds something ([dev guide](https://rustc-dev-guide.rust-lang.org/diagnostics.html)).
- **Gleam** is "possible to learn in an afternoon", wants "only one way of doing things", and left out type classes
  because they "tend to have confusing error messages"
  ([FAQ](https://gleam.run/frequently-asked-questions/)). **steal:** no feature whose errors we cannot explain.
- **Go** wants a program to "grow organically without predetermined contracts", and keeps errors as values because
  "Exceptions make it too easy to ignore them" ([Go at Google](https://go.dev/talks/2012/splash.article)).
- **Hazel** gives every incomplete program a meaning, and its 2024 work makes error marking total, deterministic and local
  ([POPL 2019](https://arxiv.org/pdf/1805.00155v2), [POPL 2024 abstract](https://popl24.sigplan.org/details/POPL-2024-popl-research-papers/70/Total-Type-Error-Localization-and-Recovery-with-Holes),
  [formalism](https://github.com/hazelgrove/error-localization-artifact)). A follow-up feeds the type at a hole to a
  language model, and "contextualization with type definitions is particularly impactful"
  ([OOPSLA 2024](https://arxiv.org/abs/2409.00921)). **steal:** give an agent the needed input type of the other end.
- **tjq** (a typed jq prototype, no paper found) says jq's "local errors ... fail to inform us of the *why*", and splits
  the question into where a value is used (a property of the program) and where it comes from (a property of the input)
  ([tjq](https://github.com/alpaylan/tjq)). This is the "report at the route, name both ends" lesson.

---

## The proposal

The example, all the way down: CI's `red { head, failed: number }`, build's `fix { head, notes: string[] }`, on the line
`build --ticket 7 as b | ci.check as c { red -> b.fix }`. Spellings marked "placeholder" are not proposals.

### (a) When a route type-checks

A route joins one answer (a case of one output field of the writer) to one input (a tag of the reader's input union).
fabsh checks it from the two declarations alone. It fits when all of these hold:

1. **Both ends exist.** The writer declares that case on that field, and the reader declares that input. Tag names never
   have to match: the route says `red` goes to `fix`.
2. **Every field the input needs is given.** For each field of the input, in order: the route's map gives it; or the
   answer has a field of that name whose type fits; or the field is optional and its default is used. Otherwise the route
   does not fit.
3. **Extra fields are dropped, and only declared fields are ever sent.** Fields the answer has and the input does not
   take are not sent. The flow builds the message from declared fields only, so an undeclared field a writer slipped in
   can never reach a reader.
4. **Types fit field by field.** Every value the writer may put in the field is one the reader accepts: a literal fits a
   wider set of literals, a list fits by its element, a struct by these same rules, a tagged union when each case the
   writer may give is one the reader takes. Named types follow (b) 3.
5. **The checker writes the whole map down.** Each edge in the flow data holds the full field map it will send, name
   matches and defaults included, so nothing is guessed at run time and the graph can show it:
   `"on": { "red": { "to": ["b.fix"], "with": { "head": { "field": "head" }, "notes": { "default": [] } } } }`.
6. **Every answer is covered.** Each case of a field the line reads is routed, ends the flow, or falls to that field's
   `else` route (only `open` fields have one, see (c)). Cases the program marks as progress need no route. A case with no
   route is an error, not a warning.

On the example, rule 2 fails: `notes` is required, `red` has no `notes`, and the route gives none.

### (b) How independent authors' types meet: a mix, each part with one rule

1. **A declaration is plain data.** Each program publishes its args, inputs, outputs, progress cases and `open` fields as
   a JSON Schema 2020-12 document. An Effect program gets it from `Schema.toJsonSchemaDocument`; a program in another
   language writes the same JSON. fabsh reads only this.
2. **Fields meet by name and shape.** That is (a) 2 to 4. It costs nothing when two authors happen to agree, which is
   most of the time for small fields such as `head`.
3. **Meaning travels by an optional type name, not by a package.** A field's type may carry a name, an Effect
   `identifier` annotation, which the export keeps. The rule: a named type fits a reader of the same name; a named type
   fits a plain reader of its shape (the reader asked for no meaning); a plain type does not fit a named reader unless the
   route's map gives that field by hand, which is the line author vouching for it, like a conversion in Go. Two different
   names never fit. A name starts with a prefix its owner controls, such as the package name (`git.sha`,
   `@kalfa/tracker.ticket`), so no registry is needed. A list of common names may grow by use; nobody must import it.
4. **When the ends differ, the line author maps on the route** (spelling is a placeholder:
   `red -> b.fix(notes: [...])`). A map entry gives one input field from: a field of the answer, an arg of the flow
   (`$ticket`), a constant, a text template over the answer's fields (`"CI is red: {failed} checks failed"`), or a list of
   these. Nothing else: no functions, no arithmetic, no lookups. It may read only fields the answer always has. Such a map
   cannot fail once it type-checks. A map key that is not a field of the input is an error.
5. **Anything harder is an adapter program.** A real conversion (read CI's log and write notes) is a small program on the
   line with its own declaration, checked like any other.
6. **A program that publishes nothing** may be given a declaration by the line author, as Typed Racket's `require/typed`
   does. Its values are then checked at run time, and blame lands on that program. Without one, fabsh refuses the step.

The example then has two fixes, both checked:

```
ci.check as c { red -> b.fix(notes: ["CI is red: {failed} checks failed"]) }
ci.check as c { red -> n.read } | ci-notes as n | b.fix
```

The second puts an adapter, `ci-notes`, between them: `red` in, `fix`'s shape out. (Both spellings are placeholders.)

A script is a flow with a name and args, so it gets a declaration the same way: its args from its `args` line, and each
end (`done`, `stopped`) an output case whose type is the union of what the routes into it send, the way Federation merges
output types by union.

### (c) How a program evolves without breaking flows

1. **Each declaration has a hash** of its canonical JSON. Flow data records the hash of every declaration it was checked
   against, as Dhall pins an import. When a flow starts, and when a step's process comes back on a new version, the flow
   program compares hashes. Same: go on. Different: check the line again. If it still fits, record the new hash and go
   on. If not, the flow does not start, or that route stops, with a diagnostic that names what changed.
2. **A program author runs a compatibility check before publishing**, old declaration against new, like `buf breaking`
   ([buf rules](https://buf.build/docs/breaking/rules/)) or a schema registry. The rules follow who reads:
   - **Inputs and args only widen (backward compatible).** The program reads them; old flows wrote them. Allowed: add an
     input tag, add an optional field with a default, accept more values. Breaking: remove or rename a tag or field, add a
     required field, accept fewer values, change a type name.
   - **Outputs only narrow (forward compatible).** The program writes them; old flows read them. Allowed: add a field to a
     case, give fewer values in a field, stop giving a case (old routes on it go dead, a warning). Breaking: remove or
     rename a field or case, give more values in a field, change a type name.
   - **Why that is enough:** if last month's line checked `P0.out ≤ C0.in`, then `P1.out ≤ P0.out ≤ C0.in ≤ C1.in`, so
     every mix of old and new versions still checks. A named type used in both an input and an output must change under
     both rules at once: only optional fields may be added or removed.
   - **Check against every version a saved flow still pins** (the registries' `_TRANSITIVE`), not just the last one.
3. **A new output case is breaking, unless the field is declared `open`.** An `open` field is Rust's
   `#[non_exhaustive]` and protobuf's open enum: every flow that reads it must route `else` on it, so a new case lands
   there. fabsh then names each case that reaches `else` and has no route of its own, as a warning: the lint Rust never
   shipped. A closed field stays closed, and a new case there fails every flow that reads it, loudly, as Elm wants.
4. **Never reuse a name for a new meaning.** Deprecate a case or field instead of deleting it, and tombstone a removed
   name (protobuf `reserved`). An incompatible change to a case gets a new case name, given beside the old one for a
   while (CloudEvents).

### (d) How errors and unrouted answers are typed and reported

**At compile time, every mistake is one diagnostic** through `@kalfa/diagnostics`: a code, a place (the line and the
column of the route, the new kind of place the ticket already asked for), a message, a hint and a long text
([Diagnostics glossary](../../kalfa/diagnostics/GLOSSARY.md)). Every problem is reported at its own place, a bad route
becomes a hole, and the rest of the line still checks. A sketch, in rustc's shape and Elm's words:

```
error flow/route-does-not-fit: c.red does not fit b.fix
  line 1, column 41
  build --ticket 7 as b | ci.check as c { red -> b.fix }
                      -               -   ^^^^^^^^^^^^ red has no notes, and the route gives none
                      |               c is ci.check (sha256:4f1c...)
                      b is build (sha256:9a07...)
  c.red  gives { head: string, failed: number }
  b.fix  needs { head: string, notes: string[] }
         head matches; only c.red has failed; only b.fix needs notes
hint (has a placeholder, check before applying): give notes on the route:
  red -> b.fix(notes: ["CI is red: {failed} checks failed"])
```

Codes: `flow/route-does-not-fit`, `flow/unrouted-answer`, `flow/open-field-needs-else`, `flow/name-does-not-fit`
(`git.sha` meets `git.branch`), `flow/unknown-case`, `flow/unknown-input`, `flow/map-unknown-field`. A "did you mean"
appears only when two names are close by edit distance (the prototype already does this). This needs two small things
`@kalfa/diagnostics` does not have yet: secondary places with labels (the two ends), and a flag on a hint that says
whether an agent may apply it unread (rustc's applicability).

**Every way a step can end is a case.** A typed error a program wants a flow to see is a case of an output field,
declared like any answer. On top, the flow program gives every step reserved answers: `down` (the process stopped on a
defect and was not restarted), `timeout`, `limit`, and `error`, whose reason is a closed set (`bad-answer`,
`bad-input`). An unrouted reserved answer fails the flow and names the step, as an uncaught error fails a Step Functions
run. Nothing is dropped in silence, and no failure name is a free string.

**At run time, a value is checked where it is read, and blame names one side.**

1. When the flow hears an answer, it checks the case tag and the fields its maps read against the writer's declaration
   (by hash). It checks nothing else, so the middle never refuses a message over a field it does not use. If the check
   fails, the writer broke its own declaration: routes on that answer do not fire, and the step gets `error` with reason
   `bad-answer`, naming the writer, the field and the hash.
2. The map is total, so building the message cannot fail. The flow checks the built message against the reader's
   declaration it pinned, which can fail only if the checker has a bug.
3. The reader decodes at its door, as today. A refusal there means the reader runs a version the flow did not pin: blame
   the route, stop it, and name both hashes. Today a refusal at the door never reaches the sender: `Process.send` answers
   only `NoProcess`, and "the message is not checked against the target's inputs at the call"
   ([`Process.ts`](../../kalfa/program/src/Process.ts), header comment). The flow needs it back, as the reader step's
   `error` with reason `bad-input`.

The promise, in the blame papers' words: a checked line cannot be blamed. When a boundary breaks, the report names a
program that broke its own declaration, or a declaration that changed under a flow.

### The whole typing story, as a person learns it

1. A program says what it takes (args, inputs) and what it answers (output cases), as data.
2. A route sends one answer to one input. Fields are matched by name. Extra fields are dropped.
3. If a field the input needs is missing or has another type, say where it comes from on the route, or put a small
   program in between.
4. A field may carry a name such as `git.sha`. Named fields only meet the same name, unless you give them by hand.
5. Every answer of a field you read must go somewhere: a route, an end, or `else` on an `open` field.
6. Every step can also answer `down`, `timeout`, `limit` and `error`. If you route none of them, the flow stops there and
   says which step.
7. A program may take more and promise more over time, never less. A flow pins what it was checked against and checks
   again when that changes.

Seven rules, each one sentence or two. That is the 15-minute bar, untested.

---

## Open questions this leaves

- The map's spelling on a line, and whether `|` may carry a map too.
- Whether a route that fills every input field from defaults, using nothing from the answer, should warn.
- Whether `head` and similar fields should be declared join keys, like Federation's `@key`, for `&` joins.
- How a refusal at a reader's door gets back to the flow, since `Process.send` does not report it today.
- Whether renames get aliases (Avro) or are always a remove plus an add.
- Whether a pass-through program (log, tee) gets a row type so it keeps fields it does not know.

## What this cannot tell us

- **Whether people and agents learn the seven rules fast.** No source measures a typed one-line flow language. Only a
  tryout can: hand people and agents a handful of lines with mismatched routes, and count fixes that are right.
- **Whether optional type names get used.** They help only if authors pick the same names. Nothing here shows a name list
  growing by use without a registry at our scale; media types did it with a registry.
- **What the double check costs at run time.** Every source says one first-order check per message is cheap. Nobody
  measured it on the Ledger.
- **Whether closed-by-default output fields annoy authors** into marking everything `open`, which would bring back
  Rust's silent `_`. Only use will show it.
- **Absence is not proof.** "No system makes two different types compatible through evolution rules" means none of the
  systems read here does.

## Sources not read, or read only in part

- Pierce, *Types and Programming Languages*, chapter 15: no free copy. The record rule rests on Cardelli and Wegner, and
  the mutation point on lecture notes.
- Cardelli and Wegner at the UChicago mirror came back empty; the UNC mirror was read.
- Rémy's 1994 book chapter: the download returned HTML. The 1989 POPL paper was read instead.
- Garrigue 1998 and 2000: PostScript only, text pulled out by script, spaces restored by hand in quotes.
- Swift's protocols page renders in the browser only; the book's Markdown source was read.
- The OCaml manual pages came through a summarizing fetch; verbatim quotes are from the manual's source files.
- Unison: no page states why unique types are the default; the Author and Book example implies it.
- Honda 1993: only a garbled OCR scan; low weight. The MPST JACM 2016 version: paywalled; POPL 2008 read instead.
- Tobin-Hochstadt and Felleisen, DLS 2006: no free copy; the 2011 Typed Scheme paper and the guide were read.
- Hu and Yoshida, FASE 2016: no PDF found. scribble.org itself was not tried.
- Castagna's original semantic subtyping papers: not read; section 2.2 of the Elixir paper was used.
- Lange, Tuosto, Yoshida 2015: abstract only.
- Akka interaction patterns: the last 22k of 122k characters not read, and two bullets came back paraphrased.
- effect.website serves v3 docs. v4 claims rest on the effect 4.2.1 source in this repo and small runs.
- protobuf's old dos-and-don'ts URL redirected; the new one was read. graphql.org best practices returned only an index;
  the schema design page was read. The GraphQL spec's last third (introspection, execution) was not read.
- Apollo's composition page has no merge rules; the composition rules and sharing types pages were read. How input field
  nullability merges was not stated.
- JSON-LD 1.1: the first 400k of 576k characters read.
- The Nushell plugin protocol says nothing on a plugin whose output breaks its declared type; the source was read.
- The Elm posts render with JavaScript; their source on GitHub was read, and their sample errors are images, so Elm's
  wording comes from the compiler source.
- Koka's book: read through local text extraction after the fetch cut off.
- Hazel POPL 2024: the paper body was not read (403 from the ACM library); the abstract and the artifact's formalism were.
- tjq: no paper found; the author's post returned 404. The repo's docs were read.
- states-language.net: Appendix A cut off; the AWS error handling page was read instead.
- Gleam's error output is from a local 1.2.1, which is old; current wording may differ.
- Claims from memory, not re-read: protobuf's handling of a wire-type mismatch; TypeScript's exact "Property is missing"
  wording in the handbook (the wording quoted above is from a tsc run).
