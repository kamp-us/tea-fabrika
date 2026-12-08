---
summary: Whether every collection in flow data (sends after `&`, gate members, join wait lists, gates, rounds) can be an object keyed by a word the author wrote, so a JSON Pointer is the same thing as the route identity and survives normalization and a migrate that adds a route, read from RFC 6901 and 6902, Kubernetes list-map keys, CWL identifier maps, BPMN element ids, Terraform for_each addresses, Helm, Step Functions and JSON Schema, and tried on the prototype's real checker.
---

# Named keys: can a pointer into flow data be an identity?

Read and run on 2026-12-08. Sources are raw RFC, spec, schema and doc files fetched as text (the exceptions are at the
end). The experiment ran on the prototype's real parser and checker, in a scratch copy, with no model: **spent $0.00,
0 model runs**. Every spelling of ours is a placeholder. Earlier files are named by file name. Builds on
[flow-normalform.md](flow-normalform.md) (P2, P6, P8), [flow-diagplace.md](flow-diagplace.md) (P3, trace example 3),
[flow-migratememory.md](flow-migratememory.md) (P1, lesson 1) and [flow-provenance.md](flow-provenance.md) (P2, the
`route` field). The queued `routeid` brief was dropped; its uniqueness half is answered by normalform, and its identity
half is answered here.

## Answer first

**Yes. Every collection that has an identity in flow data can be an object keyed by a word the author already wrote.**
The only arrays left are sequences an author typed on purpose: a list literal, a text template's parts, a field path.
They are values. The rule is one line, and the published schema can check it: **an array may appear only at a value
position, never as structure.**

What that buys:

1. **A pointer through objects only is an identity.** `/steps/c/on/red` means "step `c`, answer `red`" in the bytes an
   agent sent, in the checked data, and in the data after a migrate that adds a route. Nothing in it is a position.
   RFC 6901 already works on this shape with no new syntax.
2. **The tuple identity (D115) and the pointer are the same string.** Route identity is `/steps/c/on/red`. A send's
   identity is `/steps/c/on/red/to/b.fix`, which is source step, case, target step and input. C57 closes.
3. **Normalform's send sort, gate-set sort and "key a join by its sorted wait set" are not needed.** A set written as an
   object has no order to sort, and RFC 8785 already sorts the keys. In my run, 3 of 3 order-only edits (reversed sends,
   reversed wait list, reordered statements) gave identical canonical bytes with no sort code at all. normalform's five
   hash rules shrink to two: RFC 8785, and the plain `-> stopped` drop.
4. **C66 closes in a smaller form.** A `data` place needs the document hash only when the pointer crosses an array (a
   position pointer), and as a stale check. For the common pointer it is optional.

What it needs first. The prototype breaks the first four today (run, details below). The last two are argued from
flow-gates.md's sketch, since the prototype has no gates or rounds:

- **The reader refuses a duplicate key in the bytes it is given.** All 5 hosts I tried (Node, Python, jq, Ruby, Perl)
  keep the last of two equal keys and say nothing. RFC 8259 calls that "unpredictable". RFC 6901 says a pointer into a
  duplicate "is undefined, and evaluation fails".
- **No name is magic to the host.** A step named `__proto__` vanished from the prototype's flow data without an error.
- **A bad key is refused, never dropped.** Effect Schema 4.2.1's `Record` with a refined key silently drops keys that fail
  the refinement, unless the caller passes `onExcessProperty: "error"`.
- **Every join has a name, so every join is a gate.** A join keyed by its wait set loses its identity when a member is
  added (experiment V6). Kubernetes also wants keys to be scalars.
- **One namespace for steps and gates, and `done` and `stopped` are reserved.** The prototype accepts a step named `done`.
- **Rounds hang off the route that opens them.** A top-level `rounds` object keyed by the key field's name collides when
  two routes use the same key field.

Cost, mine and not measured: about 330 lines with tests, in 3 new files and 4 touched, about 5 to 8 agent hours. It is
close to a wash against normalform's own sizing (70 lines of normalizer, 250 of tests), because the sort code and its
shuffle tests go away and the duplicate-key reader and name rules come in.

How sure: **85% that every structural collection can be keyed.** 75% that pointer and tuple become one string. 80% that
C57 closes. 65% that C66 closes in the form below. 60% that agents hand over keyed data as well as they hand over
arrays (nobody has tried; see the end).

Three things the keyed shape does not settle, which I found by trying to break it (the trace section):

- A **retarget** (`unmet -> b.fix max 2` to `unmet -> b.rework max 2`) keeps the route pointer and changes the send
  pointer. Which one carries the cap's `uses`? migratememory P1 says the send tuple, so the count resets. I lean the
  other way (P4 below).
- A **rename** changes every pointer under the old name and every key that embeds it (`b.fix` in other routes). That
  is right (names are identity) and it needs a rename pair, as migratememory already says.
- **An ordered guard would bring arrays back.** Step Functions scans `Choices` "in order". We have no guards, so we have
  no ordered collection. If a guard comes, that one collection is an array and gets a position pointer.

## Every collection in flow data, and its key

"Today" is the prototype's checker (`fabsh/check.ts`, `joins` and `to` as arrays) plus the sketches in
[flow-gates.md](flow-gates.md). The key is a word or a pair of words the author already typed.

| Collection | Key | Why it is unique | What must be written down |
| --- | --- | --- | --- |
| `steps` | the `as` name | "two steps are named `b`" is already an error | `done`, `stopped` reserved; not `__proto__` |
| a step's `on` (its routes) | the answer case | one route per case, no guards | two routes on one case: the prototype lets the second replace the first, silently |
| a route's `to` (sends after `&`) | `step.input`, written as the line writes it | later checkers refuse two sends to one step (`merge-after-split`) | the prototype accepted `r1.check & r1.check` and stored it twice |
| `gates` | the `as` name | the gate grammar requires `as q` | one namespace with `steps` |
| a gate's members (`from`, `of`) | the member step name | a step counts once per round | a set as an object of empty objects |
| a join's wait list `when` | gone: a join is a gate | `&` only splits (flow-gates.md lean, D1 to D8) | every join is named |
| `rounds` | none: put `round: { by: push }` on the opening route | the route is already unique | flow-gates.md's top-level `rounds` keyed by field name can collide |
| `args`, a send's field map | flag name, field name | one value per name | no fixed field beside author keys in one object |
| declaration cases | the tag | normalform P7 | already asked for there |
| list literal, template parts, `each` path | **stay arrays** | they are values | schema allows `type: array` only here |

Arrays outside flow data also stay: a diagnostic's `related`, `trace` and `fix.edits` (the position is the number a
reader sees, or the order edits apply in), a declaration's `examples`, and the record's `heard` log.

## Ranked lessons

Ranked by how much each changes the build. Tags: steal, avoid, open.

1. **steal: a pointer through objects names things, and a pointer through arrays names places.** RFC 6901 evaluates an
   object token as "the object member with the name identified by the reference token", and an array token as a
   zero-based index ([RFC 6901, section 4](https://www.rfc-editor.org/rfc/rfc6901)). RFC 6902 says what a position costs:
   adding to an array shifts "any elements at or above the specified index ... one position to the right", removing
   shifts them left, and "the ordering of members in JSON objects is not significant" ([RFC 6902, sections 3, 4.1,
   4.2](https://www.rfc-editor.org/rfc/rfc6902)). So an index pointer silently changes meaning on an edit, and a name
   pointer cannot.
2. **steal: maps over lists, for the same reason we have.** Helm's chart guide shows `servers[0].port=80` and says it is
   "prone to errors if at some later time the order of the `servers` is changed", then shows `servers.foo.port=80` as
   "much more obvious" ([Helm, Values best practices](https://github.com/helm/helm-www/blob/main/docs/chart_best_practices/values.md)).
   That is a person with a command line. Our person is an agent with a diagnostic, and the cost is the same.
3. **steal: Terraform names instances by key and says which is which.** `count` instances are addressed `[N]`, "a
   0-based numerical index", and `for_each` instances `["INDEX"]`, "a alphanumerical key index"
   ([resource addressing](https://developer.hashicorp.com/terraform/cli/state/resource-addressing)). The docs tell you to
   use `count` for "nearly identical instances" and `for_each` when arguments "can't be directly derived from an integer
   index" ([count](https://developer.hashicorp.com/terraform/language/meta-arguments/count)). Converting a list to a set
   "discards the ordering of the items" ([for_each](https://developer.hashicorp.com/terraform/language/meta-arguments/for_each)).
   A rename is a written pair, `moved { from = x["small"], to = x["tiny"] }`, and a count-to-key switch is a pair per
   index ([refactoring](https://developer.hashicorp.com/terraform/language/modules/develop/refactoring)). That is
   migratememory's "a rename is a pair", seen from another tool. (That removing from the middle of a `count` list renumbers
   the rest is my inference from "identifies instances by index number"; I did not find the sentence.)
4. **steal: Kubernetes marks which lists are maps, and a map list has unique keys and ignores order.** `listType=map`
   means "the key values ... must be unique in the list", `set` and `map` equality "ignores element order, i.e.,
   `[1, 2] == [2, 1]`", and an unmarked custom resource has "all lists ... considered atomic"
   ([server-side apply](https://kubernetes.io/docs/reference/using-api/server-side-apply/),
   [CRD page](https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/)). The
   part that matters for us is identity across versions: a transition rule can compare `self` with `oldSelf` only on a
   "correlatable" part of the schema, one where "all `array` parent schemas are of type
   `x-kubernetes-list-type=map`; any `set` or `atomic` array parent schemas make it impossible to unambiguously correlate"
   (CRD page). That is our migrate in one sentence. The same table says the key fields "must be scalars".
5. **avoid: Kubernetes' own rule goes the other way, and it has a reason.** "There are no maps of subobjects in any API
   objects. Instead, the convention is to use a list of subobjects containing name fields", to keep "the invariant that all
   JSON/YAML keys are fields in API objects" ([API conventions, lists of named subobjects](https://github.com/kubernetes/community/blob/master/contributors/devel/sig-architecture/api-conventions.md)).
   The reason is tooling: if every key is a field name, a schema and a code generator can see the shape. Ours is
   already a map of named steps, so we cannot keep that invariant. The cheap half we can keep: an author-keyed object
   holds only author-keyed entries, under a fixed-name parent (`steps`, `on`, `to`, `from`). No fixed field sits beside
   author keys in one object. JSON Schema says this with `additionalProperties` and `propertyNames`
   ([core, 10.3.2.3 and 10.3.2.4](https://json-schema.org/draft/2020-12/json-schema-core)).
6. **steal the idea, reverse the direction: CWL treats a map as sugar for an array with ids.** A field marked `mapSubject`
   may be written as an object, and "each key-value pair ... is a list item" whose key goes into the id field
   ([Schema Salad, identifier maps](https://github.com/common-workflow-language/schema_salad/blob/main/src/schema_salad/metaschema/map_res.yml)).
   `Workflow.steps` has `mapSubject: id`, a step's `in` has `mapSubject: id, mapPredicate: source`, and `requirements`
   has `mapSubject: class`, so a set keyed by its own tag is already in the standard
   ([Workflow.yml](https://github.com/common-workflow-language/cwl-v1.2/blob/main/Workflow.yml),
   [Process.yml](https://github.com/common-workflow-language/cwl-v1.2/blob/main/Process.yml)). The same file says an
   implementation "may choose to execute the steps in a different order than listed", so CWL's step array has no order
   meaning either. Ids nest into one absolute name, and "it is an error for more than one object in a document to have the
   same absolute URI" ([identifier resolution](https://github.com/common-workflow-language/schema_salad/blob/main/src/schema_salad/metaschema/ident_res.yml)).
   We store the object form, not the array, because ours is the canonical bytes and CWL's is the author's convenience.
7. **steal and avoid: BPMN gives every element an id, edges included.** `BaseElement` has `id` of type `xsd:ID`, which
   XML Schema makes unique in the document, and a sequence flow is an element with its own id and `sourceRef` and
   `targetRef` IDREFs ([BPMN 2.0 Semantic.xsd](https://www.omg.org/spec/BPMN/20100501/Semantic.xsd)). Nodes also carry
   `incoming` and `outgoing` lists, copies of what the flows already say. **Avoid** both: a separate id for an edge
   (ours is already determined by its two ends and the case) and stored copies of derived edges (normalform lesson 11).
   Camunda 8's migration plan maps a `sourceElementId` to a `targetElementId`, and in the parts I read I found no
   instruction that maps a sequence flow ([process instance migration](https://github.com/camunda/camunda-docs/blob/main/docs/components/concepts/process-instance-migration.md)).
   Ours differ: a route carries a count of uses, so an edge needs an identity there and a pointer gives it.
8. **avoid: duplicate keys are where this shape can lie.** RFC 8259: "The names within an object SHOULD be unique",
   and when they are not "the behavior of software that receives such an object is unpredictable. Many implementations
   report the last name/value pair only" ([RFC 8259, section 4](https://www.rfc-editor.org/rfc/rfc8259)). RFC 6902
   says the same in its appendix about a doubled `op`: "there is no standard error handling for duplicates". An array
   could repeat an element too, but an object's repeat *erases* one. The reader must refuse, at the byte level, with
   its own scan; `JSON.parse` cannot tell it.
9. **avoid: a name that means something to the host.** In the prototype a step named `__proto__` is accepted and then
   missing: `flowSteps[name] = ...` on a plain `{}` sets the prototype, and `steps` came out with only `r1`. `JSON.parse`
   keeps `__proto__` as an own key, and `Object.assign({}, steps)` then drops it (both run). Names like `toString` and
   `constructor` work as own keys but are truthy on any plain object (`"constructor" in {}`). One rule fixes it for
   every host: names start with a letter. The prototype's word pattern allows a leading `_`.
10. **avoid: a key built from a set.** The prototype's join has no name, so normalform P2(c) keyed it by its sorted wait
    set. Experiment V6 breaks that: adding a third member makes a new key, so the join cannot be called "the same join
    with one more member". A named gate does it in one operation. Kubernetes agrees from the other side: its list-map
    keys "must be scalars". Name the gate.
11. **open: arrays that stay need a position pointer, and RFC 9535 says what that means.** "A Normalized Path represents
    the identity of a node _in a specific value_" ([RFC 9535, section 2.7](https://www.rfc-editor.org/rfc/rfc9535)), with
    array elements by index. Kubernetes' own field-path format has `k:<keys>` for a list-map element and keeps
    `i:<index>`, "position of a item in a list", as the fallback
    ([FieldsV1 comment](https://github.com/kubernetes/apimachinery/blob/master/pkg/apis/meta/v1/generated.proto)).
    So both tools that need identity keep a position form for lists with no key. Ours: a pointer that crosses an array is
    valid only with the document hash.
12. **avoid: order as meaning.** Step Functions names every state by object key, "unique within the scope of the entire state
    machine", and still has an array where order decides: "The interpreter scans the Choice Rules in order and chooses the
    first Choice Rule whose "Condition" field evaluates to true" ([States Language](https://states-language.net/spec.html)). That is the cost of a guard. We took
    guards out on purpose, and this is why the keyed shape works.

## What I ran

**Setup.** A scratch copy of the prototype's parser and checker (`parse.ts`, `check.ts`, `declarations.ts`), run with
Node 26.13.0. Its flow data today is `steps` keyed by name, `on` keyed by case, `to` an array of `step.input` strings
and `joins` an array. I wrote a converter to the keyed shape (sends and wait sets as objects) and a naive diff that
counts RFC 6902 operations (objects by key, arrays by index). For each edit I took every thing with an identity in h1
that also exists in h2 (route, send, join), and asked: does the same pointer string name the same thing in h2?

| Edit (text) | Things carried | Array shape: pointers that now name another thing | Keyed shape | Same bytes, array / keyed | Patch ops, array / keyed |
| --- | --- | --- | --- | --- | --- |
| V1 sends after `&` reversed | 12 | 2 | 0 | no / yes | 2 / 0 |
| V2 join wait list reversed | 12 | 0 | 0 | no / yes | 2 / 0 |
| V3 statements 2 to n reordered | 12 | 0 | 0 | yes / yes | 0 / 0 |
| V4 add reviewer `r3` first in the split | 12 | 2 | 0 | no / no | 4 / 2 |
| V5 add a second join before the first | 12 | 1 | 0 | no / no | 3 / 1 |
| V6 the join also waits for `r3` | 14 | 0 | 0 | no / no | 1 / 2 |
| V7 add a route `green` where only `red` existed | 6 | 0 | 0 | no / no | 1 / 1 |
| **All** | **80** | **5** | **0** | | |

How to read it. The keyed zero is by construction: the key is the identity, so the pointer cannot move. What the run
adds is what the array shape lost and what it costs:

- **V1, V2:** the two normalform sorts have no work left. The bytes are equal with no sort code.
- **V4, V5:** the array shape's `/steps/b/on/pushed/to/0` names `r3.check` after the edit and named `r1.check` before.
  A stored pointer in a record would have lit the wrong edge.
- **V6 is the break.** Keyed by wait set, the join in h1 and the join in h2 have different keys, so the remove and add
  are 2 operations and no pointer says "same join". The array shape's `/joins/0` still points at it, but only because it
  is still first (V5 shows the same position naming a different join). With a named gate it is 1 operation:
  `add /gates/q/from/r0`, against 3 for a sorted-array member list (hand-built, same diff).
- **V3, V7:** no change. Statement order and added routes were already free in the prototype, because `steps` and `on`
  are objects. The keyed shape extends that to the two collections that were still arrays.

**Four prototype findings, each run:**

1. `build ... { pushed -> r1.check & r1.check }` is accepted and stored as `["r1.check","r1.check"]`. As an object the
   repeat would vanish unless the lowering reports it first. A keyed shape needs a `duplicate-send` check, because the
   object cannot hold the evidence.
2. `review ... { changes -> b.fix, changes -> c.check }` is accepted, and only `c.check` is left. This is already the
   silent last-wins that the object form has everywhere. It needs a `duplicate-route` code.
3. `as __proto__` is accepted, `start` becomes `"__proto__"`, and `steps` has no such entry. `as done` is also accepted.
4. Five hosts parsed `{"steps":{"b":{"run":"build"},"b":{"run":"ci"}}}` to the same value, the second `b`, with no error.
   So hosts agree here by habit, not by rule, and the first step is gone with no sign.

**Effect Schema 4.2.1** (the installed copy in the prototype checkout). `Schema.Record(Name, Step)` with `Name` a
pattern-refined string decoded `{"bad/key": ...}` to `{}`: no failure. With `{ onExcessProperty: "error" }` it failed,
and a whole-record filter also failed. So the reader must pick one of those on purpose. The key refinement alone is a
`patternProperties`, not a `propertyNames`.

## Per source area

### RFC 6901, RFC 6902, RFC 9535, RFC 7396, RFC 8259

- RFC 6901 read raw. Syntax, evaluation, errors. "No Unicode character normalization is performed", and a pointer into
  a non-unique member name "is undefined, and evaluation fails". `~0` and `~1` are the only escapes. Our author words
  never contain `/` or `~` (the prototype's word pattern is `[A-Za-z_][A-Za-z0-9_-]*`, and `.` is not a word character), so a flow-data pointer
  never needs an escape. A key that comes from data (a family instance, a round key) can, and it lives in run memory,
  where `~1` is the rule.
- RFC 6902 read raw: `add`, `remove`, `test`, the shift rules, the atomic failure rule. Two objects are equal when
  they "have the same set of members" "by comparing their keys", and arrays when values match "in the same order". A
  migrate from h1 to h2 is, in this shape, a small patch.
- RFC 7396 (JSON Merge Patch) read in part: "it is not possible to patch part of a target that is not an object, such as
  to replace just some of the values in an array". Arrays are all-or-nothing there. A route added through a merge patch
  is one member. This is the same fact as Kubernetes' `atomic`.
- RFC 9535 read in part (definition and section 2.7): a Normalized Path is the identity of a node "in a specific
  value", and an index is positional.
- RFC 8259 read in part (section 4).

### Kubernetes

- Server-side apply, the CRD page and the API conventions read raw. Lists are `atomic`, `set` or `map`. A map list's
  key fields are scalars and unique. `managedFields` records ownership by path, and the path format for a list-map
  element names the keys (`k:`). We read the comment for it, not the merge library. Kubernetes' own rule is to prefer
  lists of named objects over maps (lesson 5). Our answer to that rule is in lesson 5.

### CWL

- Schema Salad's map and identifier pages and the v1.2 `Workflow.yml` and `Process.yml` read raw. CWL gives ids to every
  step and parameter, lets authors write the map form, and requires ids unique in a document. Its id of a step's input
  is the step id plus the input name, a path of names, which is the same idea as our `/steps/b/on/pushed`.
- It has no ids on edges: a step's `in` names its source (`source: other/out`), so the edge is "this input's source".
  Ours: the edge is "this case's targets".

### BPMN and Camunda

- Semantic.xsd read raw (`tBaseElement`, `tFlowNode`, `tSequenceFlow`), and Camunda 8's migration page (searched and read in
  part). Ids are unique by schema type. Sequence flows have ids, and nodes repeat them as `incoming` and `outgoing`.
  Migration instructions name elements; I saw none for flows. I did not read how a modeler picks ids, so I make no claim about generated ids.

### Terraform

- The four pages (addressing, count, for_each, refactoring) read raw as source from the docs repository. Instance
  address: `type.name[N]` or `type.name["key"]`. `for_each` keys must be known before apply. `moved` is how a rename
  or an index-to-key change keeps the object. I did not read the state file format.

### Helm, Step Functions, JSON Schema

- Helm's values guide read in the part on maps. Step Functions' language spec read raw (HTML turned to text): `States`
  by name, and `Choices` scanned in order. JSON Schema core read through the same conversion for `additionalProperties`
  and `propertyNames`; `propertyNames` fails on a bad key, while `patternProperties` only ignores a non-matching one
  (the same split as Effect's record above).

## A trace that tries to break it

All spellings are placeholders. The flow is a build, two reviewers, an all-of gate with a cap, and a CI step:

```
build --ticket 7 as b { pushed by push -> r1.check & r2.check }
review --by @scout as r1
review --by @umut as r2
all of (r1, r2).approved as q { met -> c.check, unmet -> b.fix max 2 }
ci as c { green -> done, red -> b.fix max 3 }
```

Its data (shortened):

```json
{ "flow": 1, "start": "b",
  "steps": { "b": { "run": "build", "args": { "ticket": 7 },
                    "on": { "pushed": { "round": { "by": "push" }, "to": { "r1.check": {}, "r2.check": {} } } } },
             "r1": { "run": "review", "args": { "by": "@scout" }, "on": {} },
             "r2": { "run": "review", "args": { "by": "@umut" }, "on": {} },
             "c":  { "run": "ci", "args": {},
                     "on": { "green": { "to": { "done": {} } }, "red": { "max": 3, "to": { "b.fix": {} } } } } },
  "gates": { "q": { "need": "all", "case": "approved", "from": { "r1": {}, "r2": {} },
                    "on": { "met": { "to": { "c.check": {} } }, "unmet": { "max": 2, "to": { "b.fix": {} } } } } } }
```

| Step | What happens | What it shows |
| --- | --- | --- |
| 1 | The run starts. The record's first entries say `/steps/b/on/pushed` routed, then `/gates/q/on/unmet` raised, `uses 1 of 2`. | provenance P3's `routes[0]`, `routes[1]`, `routes[2]` become three pointers a person can read. |
| 2 | The checker finds `unmet` carries no `notes`. The `data` place is `/gates/q/on/unmet/to/b.fix`, with `related` at `/gates/q`. | diagplace example 3 had `/routes/1/to/0` and `/steps/c`. The new pointers say which edge in words. |
| 3 | The agent sends the same bytes again with `steps` and `from` keys in another order. | Same pointers, same canonical bytes, same hash. No sort ran. |
| 4 | **Migrate adds reviewer `r0`**: `/steps/r0`, `/steps/b/on/pushed/to/r0.check`, `/gates/q/from/r0`. | 3 `add`s. Every old pointer still means what it meant. With `from` as a sorted array, `/gates/q/from/0` would now be `r0` and `r1` would move to 1. The open round refuses it anyway (migratememory P3, roster edit); that is a different rule. |
| 5 | **Awkward: retarget.** `unmet -> b.fix max 2` becomes `unmet -> b.rework max 2`. | `/gates/q/on/unmet` is unchanged and `/gates/q/on/unmet/to/b.fix` is gone. The run has used the cap once. If uses key on the route, the count carries. If they key on the send tuple (migratememory P1), it resets and an edit is a budget escape. Needs a ruling (P4). |
| 6 | **Awkward: rename `b` to `build`.** | `/steps/b` and every `to` key `b.fix` change. By design: a name is the identity, so a rename is a written pair. A pointer cannot guess it. |
| 7 | **Awkward: duplicate key.** An agent sends `"from": { "r1": {}, "r1": {} }`. | `JSON.parse` gives one `r1` and no error. The byte reader refuses with a code at `/gates/q/from` and `document` set. It never builds a pointer to "the second r1". |
| 8 | **Awkward: a step named `__proto__`.** | Refused by the name rule. Without it, the step is lost in a plain-object reader. |
| 9 | **Awkward: a family key from data.** A review per owner, one owner is `a/b`. | Flow data holds `r[found.owners]` once, as a path. The instance `r[a/b]` exists only in run memory, whose pointer is `.../r~1...`. RFC 6901's escape does the job. |
| 10 | **Awkward: two edits in one migrate**, rename `r2` to `r3` and add `r2`. | Pointer `/steps/r2` now names a different step. A migrate with a pair must say `r2 -> r3` before it says "new `r2`", or refuse. A pointer is identity per hash, and a rename pair is the only thing that carries it between hashes. |

What step 10 breaks in the first draft: I thought "the same pointer in two hashes is the same thing" was enough. It is
true only for the keys that were not reused for something else. So the cross-hash claim is "the pointer is the identity
unless a pair or a drop says otherwise", and the migrate refuses a pair list that makes a name mean two things.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees or conflicts with an earlier file.

**P1. One shape rule: structure is objects, values are arrays.** Every collection in the table above is an object keyed by
the author's word. The published JSON Schema allows `type: array` only under a value definition, and a test walks the
schema and fails on any other array. The one rule decides the pointer kind: a pointer that never crosses an array is
an **identity pointer**; one that does is a **position pointer** and carries `document`. *Agrees with*
flow-normalform.md P2(a) and extends it from `steps`, `on` and `gates` to `to` and gate members. *Replaces* P2(b) and
P2(c). About 120 lines of schema and test, 3 hours. Sure: 85%.

**P2. Sends are `to: { "b.fix": { ...map, max... } }`.** The key is the target as the line writes it, `step.input`.
Terminal targets `done` and `stopped` are keys with no `.`. The runner sends in sorted key order, so the record's `sent` is
deterministic, and "one sender, one name, in order" holds trivially because each target appears once. *Replaces*
normalform P2(b) (the stable send sort) and removes the guard it kept "in case the rule is later relaxed to per input":
a per-input rule keys on `step.input` and is already covered. *Conflicts with* flow-gates.md's sketch (`to` as an array
of `{ step, input }` objects) and the prototype's `to` strings. A dotted key costs one quote in `jq` (`.["b.fix"]`).
About 60 lines in the lowering with a `duplicate-send` code, 2 hours. Sure: 80%.

**P3. Every join is a gate, and a gate's members are an object.** `from: { "r1": {}, "r2": {} }`. A family member is
the family's step name, and the step says it is a family. The unnamed `joins` array is deleted. *Resolves*
normalform P2(c), which keyed a join by its sorted wait set "since a join has no name": the experiment shows that key
loses the join when a member changes (V6). *Agrees with* flow-gates.md's lean "`&` only splits, and every join is a
gate" and with D140. *Conflicts with* flow-spec.md's ABNF, which still has `joins` as a statement. Sure: 75%.

**P4. Identity levels, and a ruling the owner should make.** Route = `/steps/c/on/red` (source step and case). Send =
`/steps/c/on/red/to/b.fix` (the tuple). Gate = `/gates/q`. Round = its opening route. The cap's `uses` belong to the
**route**, since one fire is one use and `max` sits on the route. A retarget then carries the count and the migrate
adds a warning `migrate/route-retargeted`. *Conflicts with* migratememory.md P1 and its memory table, which key route
uses on "source step and case, target step and input". My reason: with the tuple, renaming a target in an edit resets a
budget, which migratememory itself calls a budget escape for spent money. Against: a new target is arguably a new
decision. Sure: 60%. **Open for the owner.**

**P5. Reader rules, in one place.** (a) A byte-level scan refuses a duplicate member name in any object, code
`fabsh/duplicate-key` (placeholder), place `data` with `document`. (b) Names start with a letter and use only
`[A-Za-z0-9_-]`; no leading `_`. (c) `done` and `stopped` are reserved; one namespace for steps and gates. (d) A key
that fails the name rule is an error, never dropped: in Effect, `onExcessProperty: "error"` or a whole-record filter, and
in the JSON Schema `propertyNames` (not `patternProperties`). (e) Readers in other languages use a map type or a
null-prototype object. *Extends* normalform P6, "the checker is the only door that normalizes" and "an unknown field is
an error (D25)": a bad key is an unknown field. About 100 lines with tests, 3 hours. Sure: 85% on (a), (b), (d). The
prototype fails (a) to (d) today.

**P6. The `data` place gets an identity form.** In `@kalfa/diagnostics`, a `data` place is `pointer` plus an optional
`document`. `document` is **required only when the pointer crosses an array**, and is otherwise a stale check the
sender may use. Its value is `sha256:` of the RFC 8785 bytes of the value *as given* (after the duplicate-key refusal),
not the normalized data, so the sender can recompute it. *Relaxes* diagplace.md P3, "never store a pointer without
`document`", and answers C66: "every collection keyed by name" wins for structure, "pointer plus the hash of the input as
given" stays for the array case. A stored record's `route` needs no `document` of its own, because the run's first entry
holds the flow hash and each `migrated` entry the next. *Agrees with* provenance.md P2 and changes its example
`/routes/2` to `/steps/b/on/pushed`. About 20 lines in the place type, 1 hour. Sure: 70%.

**P7. Normalform's hash rules shrink from five to two.** Keep: RFC 8785 for the bytes, and "a plain `-> stopped` leaves the
hash" as normalform decided (the rest of its rules, an explicit `start` and "store no derived text", are not hash
rules and stay). Drop: the send sort, the gate and wait-set sorts, the join `key`. The `-> stopped` drop is untouched here, and under the error arm it was already harmless but useless (C16).
*Changes* normalform.md's table rows for sends, gate members and join lists, and the cost line. Net code is a wash
(P1 to P5). The shuffle test in normalform P9 still holds and gets stronger: shuffle every object's key order and the
hash must not move. Sure: 80%.

**P8. Rounds live on the route.** `"round": { "by": "push" }` on the route that opens it, and a gate reads the round
from its members' split. No top-level `rounds`. *Conflicts with* flow-gates.md's `rounds` sketch and *agrees with*
migratememory's "Round: opening route, key field". About 30 lines. Sure: 65%.

**P9. Tests.** (1) Walk the schema: an array only at a value position. (2) Shuffle every object key; bytes and hash
unchanged. (3) Duplicate key at every depth refused, with the pointer to the parent. (4) A name from a list of magic
names (`__proto__`, `constructor`, `done`, a leading `_`) refused. (5) A bad key refused, never dropped, in the Effect
reader and in a JSON Schema validator. (6) For every checked flow and every one-route edit, the old identity pointers
still resolve to the same thing, except those a pair or drop names. (7) A diagnostic's pointer resolves in the given
bytes and in the checked data. About 200 lines.

**P10. Order of work.** First P5 (it fixes three silent drops that exist today, whatever shape wins), then P1 and P2 with
the schema test, then P3 with the gate grammar, then P6 with the diagnostics change. Add `x-flow-list` marks
(normalform P8) only if a second list type shows up.

## What this cannot tell us

- **Whether agents hand over keyed data as well as arrays.** I ran no model. Models write arrays of named objects by
  default (that is what tool schemas look like), and the only keyed shape in the prototype is `steps`. Nobody has
  tested a model on the keyed `to` and `from`. The first-contact pilot should include an agent-hands-data arm.
- **Whether the keyed zero means anything outside this prototype.** The pointer stability in the table is true by
  construction. What the run shows is the cost of the array shape (5 of 80 pointers wrong) and the one place a key can
  fail (V6).
- **Gates and rounds.** The prototype's checker has no gates or rounds. I hand-built the gate data for V6 and the trace
  from flow-gates.md's sketch, and I did not run a gate through a checker. P3 and P8 are argued, not run.
- **A guard or a first-match rule.** If one is added, one collection becomes an ordered array. I did not design it.
- **Other host languages.** I ran five parsers on a duplicate key and none on the full reader. Rust's `serde_json` and
  Go's `encoding/json` into structs behave differently on duplicates in structs; not run.
- **Script `args` order in help text.** An object has no order, so the usage line sorts or follows the declaration.
  Not decided.
- **The size numbers.** Mine, from scratch code (about 90 lines for the converter and diff), not from a build.
- **Whether "the cap belongs to the route" is right.** P4 is a judgment about budgets, not a finding.

### Sources not read, or read only through a conversion

Read raw (the file itself fetched with `curl`): RFC 6901, RFC 6902, RFC 7396 (the paragraphs on arrays), RFC 8259
(section 4), RFC 9535 (the definition and section 2.7), Kubernetes' server-side apply page, CRD page, API conventions and
the strategic merge patch page (its first part only), `generated.proto` in `kubernetes/apimachinery` (the `FieldsV1`
comment), Schema Salad's `map_res.yml` and `ident_res.yml`, CWL v1.2 `Workflow.yml` and `Process.yml` (searched for
`mapSubject` and the id text), BPMN's `Semantic.xsd`, Camunda 8's migration page, Terraform's four pages (as source files in
`hashicorp/web-unified-docs`, version 1.12; the links above are the public pages for the same text), Helm's values guide.

Read through a text conversion (HTML with the tags stripped by a script, which can drop formatting): the Step Functions
States Language spec and JSON Schema 2020-12 core (sections 10.3.2.x only).

Read by running: the prototype's parser and checker, Node's `JSON.parse` and `Object.assign`, Python, jq, Ruby and Perl on a
duplicate key, and Effect Schema 4.2.1 (the installed copy in the prototype checkout).

Not read: the merge library behind Kubernetes' path format (`structured-merge-diff`), Terraform's state file format and its
core address code, how a BPMN modeler generates ids, Camunda's rules on id characters, the Step Functions interpreter,
CWL's reference runner, XState's and GitHub Actions' handling of named collections, RFC 8785 again (cited through
flow-normalform.md), and any study of how models write keyed or array JSON. The `fieldsV1` claim that `k:` and `i:` are
how Kubernetes names list items rests on one source comment, not on the merge code.
