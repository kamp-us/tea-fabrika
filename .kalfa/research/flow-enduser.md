---
summary: What Apple Shortcuts, Zapier, Make, IFTTT, n8n, Node-RED, Power Automate and spreadsheets (plus the research on trigger-action rules and end-user debugging) show about how strangers' actions meet in the hands of non-programmers, which of their habits the flow line, its field renaming and its graph should copy or refuse, and what users get wrong most.
---

# End-user composition tools: what millions of non-programmers show a typed flow line

Question: the flow line, its field map and its graph must work for people who are not programmers and for agents,
composing programs written by strangers. Eight families of tools have done this at scale. How do independent authors'
actions meet in them, what fails, how do users find out why, how do they show branches, loops and waits, and what do
users get wrong most? What should we copy and what should we refuse?

Today is 2026-12-08. Method: I read the vendor pages, specs and papers below as raw text (fetched with `curl`, HTML
stripped, PDFs run through `pdftotext`), not through a summarizing fetch tool. The end lists every page I could only
see through a search summary, every page that failed, and every claim that rests on documentation and not on a run. No
tool was run; every behavior below is what its own documentation says. Every spelling in the proposals is a
placeholder. Earlier files are named by file name; see [flow-language-index.md](flow-language-index.md) for the
running index.

## The answer

**What this field tells us to do.**

1. **Copy sample data in the declaration.** Every tool that works for non-programmers shows real example data at the
   step being mapped. Our declarations are already JSON Schema; add `examples` to every case and check them. Cheapest,
   strongest copy (lesson 1).
2. **Refuse silent conversion.** The worst real failures are quiet: Zapier fills an unreadable date with the run time,
   Make turns the number `0` into "Yes", Excel turned gene names into dates in about one paper in five. Our S5 rule
   already refuses; let the checker suggest a converter program instead (lessons 2, 3).
3. **Copy closed lists the platform acts on.** Make has ten error kinds, Power Automate four run-after outcomes, Zapier
   five run statuses. Keep our reserved answers and `done` / `stopped` / `stalled` closed, and show a handled error in
   the end state (lessons 4 to 6).
4. **Refuse what end-user tools drifted into:** order set by where a box sits on the canvas, a node that quietly runs
   once per row, a merge where one side silently wins, overlapping rules, a loop with no cap, a "success" that hid an
   error (lessons 5, 7, 8, 10).
5. **Teach event versus state on page one.** The biggest measured bug class in trigger-action rules is reading an event
   as a state. Our route "fires when it enters a case" is an event. Put the awkward cases in the 15-minute test
   (lesson 9).
6. **Give every "nothing happened" a reason.** A closed list of reasons read from the trace costs little and has the
   best debugging evidence here (lesson 11).

**What it costs.** About 720 new lines and 22 agent hours, sized by analogy with the tryout harness (740 lines, 10 to
14 hours) in [flow-usability.md](flow-usability.md) and [flow-tryout3.md](flow-tryout3.md). Parts:

| Part | Lines | Agent hours | Files touched |
| --- | --- | --- | --- |
| `examples` on cases and fields, `flow/example-misfit` check | 80 | 3 | declaration schema, checker, sheet |
| Dry run over the examples (`fabsh` placeholder: `check --dry`) | 250 | 8 | runner step function reused, new printer |
| Converter hint from the catalog (type search with a "gives" side) | 150 | 4 | `find` in the catalog |
| `why` and `why not` over the trace, closed reason list | 200 | 5 | trace fold, printer |
| Run-end line with a handled count; sheet and trial changes | 40 | 2 | printer, sheet, trial script |

**How sure.** About 75% that the direction is right, because eight unrelated families converge on points 1 to 4 and
the trigger-action studies back point 5. About 60% on the line counts (nothing here was built). About 55% that a dry
run is worth its 250 lines before the first-contact trial (decision 1 below).

## What users get wrong most

Ranked by how strong the evidence is. None of it is about our language. Most of it is about trigger-action rules, one
learning study and spreadsheet audits; I found no study of the errors Zapier, Make, n8n or Shortcuts users make
(see the end).

| # | Mistake | Evidence |
| --- | --- | --- |
| 1 | Reading an event as a state, or the reverse; expecting a rule to fire again, or to undo itself | [How Users Interpret Bugs in Trigger-Action Programming](https://par.nsf.gov/servlets/purl/10106413) (153 participants, ten bug classes, eight made prediction worse); [Supporting Mental Model Accuracy in Trigger-Action Programming](https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf) |
| 2 | Not seeing what happened, then guessing | [Six Learning Barriers in End-User Programming Systems](https://faculty.washington.edu/ajko/papers/Ko2004LearningBarriers.pdf): 38 of 130 barriers were "understanding", 34 of those 38 were never overcome |
| 3 | Order of near-simultaneous things | Same bug paper: 83.6% correct on fixed rules, 22.4% on rules with ambiguous order; 51.4% of wrong answers assumed an order that made sense to them |
| 4 | Values that quietly change type | [Zapier field types](https://help.zapier.com/hc/en-us/articles/8496259603341); [Make type coercion](https://help.make.com/type-coercion.md); [Gene name errors are widespread in the scientific literature](https://pmc.ncbi.nlm.nih.gov/articles/PMC4994289/) |
| 5 | Formula slips in the one end-user language everyone has | [Spreadsheet Errors: What We Know. What We Think We Can Do](https://arxiv.org/pdf/0802.3457): errors in 24% of 367 audited spreadsheets overall, 91% of 54 audited from 1997 on |
| 6 | The word "and", the word "not", the word "afterwards" | Bug paper above; [flow-usability.md](flow-usability.md) already has the "and" study |

## Lessons

Ranked by how much they change our design and how many families reach them alone.

### 1. steal: sample data in the declaration is how non-programmers map fields

Every no-code tool has the user build one step at a time with real example data on screen. Zapier: sample data "must
be JSON-formatted and use the same field names as your app's API", is shown "to allow users to map fields correctly in
subsequent" steps, and must hold only fields "present every time"
([Sample data and output fields](https://docs.zapier.com/platform/build/sample-data)); a missing field means "re-test the
trigger" ([mapping](https://help.zapier.com/hc/en-us/articles/8496343026701)). n8n lets the user pin or mock data
([Pin and mock data](https://docs.n8n.io/data/data-pinning/)); Make's module run panel shows each operation's input and
output ([View module run data](https://help.make.com/view-module-run-data.md)); Power Automate asks connector authors
to "describe the API" in an OpenAPI file
([custom connector](https://learn.microsoft.com/en-us/connectors/custom-connectors/define-openapi-definition)). JSON
Schema has the slot: `examples` "can be used to provide sample JSON values ... for the purpose of illustrating
usage", and they are RECOMMENDED to be valid
([JSON Schema Validation, 9.5](https://json-schema.org/draft/2020-12/json-schema-validation)). I ran Effect 4.2.1 (the
repo's install): `Schema.toJsonSchemaDocument` keeps `examples` and `description` on a struct case, a string and
`Schema.Int`, and keeps `format`; it dropped `examples` on `Schema.Number` (that type exports as an `anyOf` with
`"Infinity"` and `"NaN"`). The trap is drift, so check each example against its own schema. Checked in cross-check round 7 by running the same export: it holds, and goes further. `Schema.Number` also drops
`description` and `format`, so a meaning word on a plain number is lost; `Schema.Int` and `Schema.Finite` keep all three
but nest them under `allOf`, so a view that reads `format` must look inside `allOf`.

### 2. avoid: silent coercion and silent defaults

The quiet failures are the costly ones. Zapier: "If you enter a date or time that Zapier cannot interpret, the Classic
Zap will default to the date and time the Classic Zap runs. This can cause incorrect data in your app without
triggering an error"; number fields "round the number down"
([Field types](https://help.zapier.com/hc/en-us/articles/8496259603341)). Make: a number converted to boolean is
"logical `Yes`, even if the value is `0`", and coercion "may produce unexpected outputs, which can cause errors later
in the scenario" ([Type coercion](https://help.make.com/type-coercion.md),
[Item data types](https://help.make.com/item-data-types.md)). Apple's engine "assumes what you want to accomplish, and
determines how to get there" ([Content Graph engine](https://support.apple.com/guide/shortcuts/apd4618db957/ios)). Excel
with default settings converts gene symbols such as SEPT2 into dates; of 35,175 supplementary Excel files from 18
journals, about one fifth of the papers with gene lists were affected
([Gene name errors](https://pmc.ncbi.nlm.nih.gov/articles/PMC4994289/)). Our S5 refuses all of this: a route fits or the
checker says why. One place in an earlier file reopens it (P4: text templates).

### 3. steal, with a twist: converters as a step, and the graph as a hint, not a run-time guess

Users fix mismatches with an explicit converter step: Zapier's Formatter, Make's functions, Apple's variable type
switch. Apple alone automates the choice, and then needs a viewer ("add the View Content Graph action to your
workflow"). Apple does not say how the graph is built; the nearest published pieces are typed author declarations.
App Intents "express your app's actions and data in a structured way"
([App Intents](https://developer.apple.com/documentation/appintents)); a file entity carries "its associated name and
uniform type identifier" ([IntentFile](https://developer.apple.com/documentation/appintents/intentfile)); type
identifiers have declared subtype links, `public.png` under `public.image`
([Uniform Type Identifiers](https://developer.apple.com/documentation/uniformtypeidentifiers)). That is our meaning
word plus a lattice we do not have. Keep the word, skip the lattice (D43), and use the converter idea at check time
only: when a route fails on meaning, the hint lists programs that take the sent word and give the wanted one, the same
machinery as `find --takes` (D36).

### 4. steal: authors pick a failure kind from a closed list; the platform has one behavior per kind

Make's app-developer docs list the kinds and what the platform does with each: `RuntimeError` rolls back and counts
toward turning the scenario off (3 in a row by default); `DataError` stores the bundle (when incomplete executions are
on) so the user can fix the data and resume; `RateLimitError` pauses about 20 minutes; `ConnectionError` backs off and
retries; `InvalidAccessTokenError` and `InvalidConfigurationError` deactivate and tell the user; ten kinds in all
([Make developer docs: error](https://developers.make.com/custom-apps-documentation/component-blocks/api/handling-responses/error.md)).
Authors choose the type per HTTP status. Scenario users see only five handlers: Skip, Retry, Resume, Commit, Rollback
([Overview of error handling](https://help.make.com/Overview-of-error-handling.md)). Power Automate has four run-after
outcomes: succeeded, failed, skipped, timed out
([Employ robust error handling](https://learn.microsoft.com/en-us/power-automate/guidance/coding-guidelines/error-handling)).
IFTTT makes the author write the text the user reads: "All errors matching this format will be passed through to users
in their activity feeds" ([Service API requirements](https://ifttt.com/docs/api_reference)). Two things for us. The
vocabulary splits by audience: authors get ten kinds, line writers get five verbs. And an author's message reaches a
stranger, so it must be labeled with whose program said it.

### 5. avoid: a handled error that looks like success, and defaults that lose the failure

Make's Skip "marks the run as successful, even if an error occurs", Resume ends "Success" too, and incomplete
executions (saved failed runs) are "disabled by default"
([Overview of error handling](https://help.make.com/Overview-of-error-handling.md),
[Incomplete executions](https://help.make.com/incomplete-executions.md)). Zapier shows a handled error as a path branch
run with status "Success", though history keeps a separate "Handled error" status
([custom error handling](https://help.zapier.com/hc/en-us/articles/22495436062605),
[troubleshooting](https://help.zapier.com/hc/en-us/articles/8496037690637)). Power Automate's `?` operator gives an
expression that "returns null, rather than the workflow failing"
([Workflow Definition Language](https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-workflow-definition-language));
n8n's `.item` lookup "resolves to null and the node still succeeds"
([Item linking errors](https://docs.n8n.io/data/data-mapping/data-item-linking/item-linking-errors/)). Our rule (index
lessons 3 and 6): a failure is an answer a route takes, or the run ends `stopped` or `stalled` with the reason. Add: the
end line states how many reserved answers a route took, so "done" cannot hide three recoveries.

### 6. steal, open: a small closed set of run states, and what a flow does after repeated failure

Zapier names five unsuccessful or odd states and says which are not bugs: "Errored" (did not complete), "Safely
halted" (stopped on purpose, "will not turn off your Classic Zap"), "On hold" (waiting for a fix, trigger data kept,
can be replayed), "Handled error", "Scheduled" (will be replayed)
([How to troubleshoot errors](https://help.zapier.com/hc/en-us/articles/8496037690637)). That maps well:
`stopped` is Safely halted, `stalled` is On hold, and a handled count is Handled. Zapier turns a Zap off after
repeated errors; Make deactivates after 3 consecutive errors by default; Power Automate turns a flow off that stays
over its limits for 14 days
([Limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config)). Open: should a flow that keeps stalling switch
itself off? A breaker protects; a silent off switch can also hide a flow that matters. No file decides it (decision 3).

### 7. avoid: order drawn on a canvas, or implied

n8n, from version 1.0, "orders the branches based on their position on the canvas, from topmost to bottommost. If two
branches are at the same height, the leftmost branch executes first"; before 1.0 it ran the first node of each branch,
then the second ([Understand execution order](https://docs.n8n.io/flow-logic/execution-order/)). Make runs routes one
after another in an order the user sets ([Router](https://help.make.com/router.md)). The trigger-action study shows why
this bites: when order was ambiguous, correct predictions fell from 83.6% to 22.4%. Our `&` split must say in the sheet
"both start now, no order", and the checker already refuses the case where order would matter (two writers into one
input, D6). The trace shows the order the flow heard answers in (revision numbers), never the order on the page.

### 8. avoid: hidden per-item iteration and item pairing

n8n: nodes "usually run once for each item"; looping is automatic except for "node exceptions"
([Loop](https://docs.n8n.io/flow-logic/looping/)). Items link back to the items that made them, and `.item` fails when
the link is missing or ambiguous; after a Merge in Append mode it works for items from one input and fails for the other
([Item linking errors](https://docs.n8n.io/data/data-mapping/data-item-linking/item-linking-errors/)). The Merge node, by
default, lets Input 2 win a clash of field names
([Merge](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.merge/)). Make's iterator turns an array into
one bundle per item ([Iterator](https://help.make.com/iterator.md)). Excel "auto-lifts" `SUM(A2:A100 + 1)` over a range,
and the researchers who wrote its semantics say it "took us some time to understand the precise rules"
([LAMBDA blog](https://www.microsoft.com/en-us/research/blog/lambda-the-ultimatae-excel-worksheet-function/)). Zapier's
looping step splits text on a comma by default ([Looping](https://help.zapier.com/hc/en-us/articles/8496106701453)).
Each is a hidden fan-out whose pairing breaks later. Our fan-out is a family step keyed by a named subject
(flow-gates.md), and a count gate's `met` carries shared fields plus `answers` (D51), so no side wins quietly. Refuse any
rule where a step runs "once per row".

### 9. open: event versus state, and words that fail

Both trigger-action papers split triggers into events (an instant) and states (true over a period), and actions into
instant, extended and sustained. In the survey, interpretations of the same rule were inconsistent, and whether a
sustained action ("turn the lights on") was expected to end depended on whether the trigger was an event or a state. The bug paper found eight of ten bug classes made prediction worse; the ones
that matter to us are Repeated Triggering (a rule fires many times, or a state stays true), Missing Reversal (users
assume an undo exists; 63.8% correct with the bug against 86.2% without), Nondeterministic Timing, Time-Window
Fallacy and Flipped Triggers. The advice from the data: "We thus advise against supporting 'not' operators", and the
word "afterwards" was misread by 35.1% to 37.1% of the people who got those items wrong. Our route is an event ("fires
when it enters a case", settled), our join is keyed by a round and not a time window (flow-gates.md, D5), and a repeat
of the same answer fires nothing. Good. Still open: the flow has no word for undo, and `stopped` leaves earlier
pushes in place. The sheet must say so.

### 10. steal: loops that stop, waits that show

Power Automate's `Until` has "Default: 60" and "Maximum: 5,000" iterations, and `Apply to each` is capped at 5,000 or
100,000 items ([Limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config)). Node-RED "will allow a
message to loop 9 times before logging another, uncatchable, error"
([Handling errors](https://nodered.org/docs/user-guide/handling-errors)). Apple's guide says there is no "action to
repeatedly run a group of actions forever" but shows how to fake one with Run Shortcut
([Use Repeat actions](https://support.apple.com/guide/shortcuts/apdc11deb2c1/ios)). n8n's loop advice, wire a node back
and add an IF, has no cap. Waits are visible steps: n8n's Wait node "offloads the execution data to the database" and
resumes on a time or on a call to a per-execution `$execution.resumeUrl`
([Wait](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.wait/)); Apple's Choose from Menu "pause[s]
the shortcut" ([Control the flow of actions](https://support.apple.com/guide/shortcuts/apd25a01237e/ios)). Power
Automate's hidden default shows loops need a bound; flow-patterns.md already requires an explicit cap, and we keep "no
default, cap required" because a default is a surprise a user never chose. A wait is a program with a reply door
(flow-hitl.md); no new idea.

### 11. steal: debug by showing data at each step, and by answering "why did it not"

Zapier: a run opens a details page and an HTTP log, and a Paths test says whether the sample data "would or would not
have continued" ([troubleshooting](https://help.zapier.com/hc/en-us/articles/8496037690637),
[Paths](https://help.zapier.com/hc/en-us/articles/8496288555917)). Make: history lists each run's bundles per module
([Scenario history](https://help.make.com/scenario-history.md)). Power Automate: run history columns come from the
trigger's own outputs, and repair tips arrive by email
([Troubleshoot a cloud flow](https://learn.microsoft.com/en-us/power-automate/fix-flow-failures)). n8n loads a past
execution into the editor ([Handle errors gracefully](https://docs.n8n.io/flow-logic/error-handling/)). Apple discards
content after each run ([The flow of content](https://support.apple.com/guide/shortcuts/apd33c8d5c6d/ios)) and tells
the user to add a Quick Look action between steps
([Testing your actions](https://support.apple.com/guide/shortcuts/apda75604f37/ios)). The research says why this
matters. In [Designing the Whyline](https://hci.rwth-aachen.de/materials/conferences/CHI2004/1p151.pdf), programmers
asked "why did" and "why didn't" questions; with a tool that answered them, debugging took nearly one eighth the time
and 40% more tasks were finished (user tests, one small language). In the learning study, 38 of 130 barriers were
understanding what a run did, and 34 of 38 were never overcome. For us this is a fold over the answers stream (D18) plus
a closed list of reasons (P5).

### 12. steal: skilled authors write, everyone calls, and the semantics are written down

"It takes no extra skill to call" a function a skilled author wrote in Excel LAMBDA
([LAMBDA blog](https://www.microsoft.com/en-us/research/blog/lambda-the-ultimatae-excel-worksheet-function/)), and the
same page says the only precise documentation of Excel's meaning was its source, so the researchers wrote a semantics and
a reference implementation to find out. Zapier and Make both split author tools from builder tools
([Zapier Developer Platform](https://docs.zapier.com/platform/build/field-definitions)). Spreadsheets, the one end-user
language everyone has, show cell error rates of 0.38% to 2.5% in the field audits one review covers and at least 1% to
2% in its lab experiments, where 51% of the small spreadsheets had an error
([Spreadsheet Errors: What We Know](https://arxiv.org/pdf/0802.3457)). Our split is stronger: no expression in a route,
all logic in programs, and an error is a routable answer. The written semantics is the conformance corpus (D48): ship
the rules as text with cases, so a second implementation can pass it.

## Sources, one short section each

Only what the lessons do not already say.

- **Apple Shortcuts and App Intents.** Authors declare actions with App Intents, a compiled typed declaration
  ([AppEntity](https://developer.apple.com/documentation/appintents/appentity)). Users pass data by magic variables,
  may change a variable's type, and pick which detail to use
  ([Variable types](https://support.apple.com/guide/shortcuts/apdd2b316022/ios),
  [Adjust variables](https://support.apple.com/guide/shortcuts/apda36b9018b/ios)). The guide says manual variables "tend
  to lengthen shortcuts and make them harder to read". A typed declaration plus a named, visible output serves a very
  large audience; hidden conversion needs a viewer.
- **Zapier.** A wrong-typed value fails at run time with "field will not accept your data"
  ([help](https://help.zapier.com/hc/en-us/articles/8496199127053-Zap-field-won-t-accept-your-data)). Reordering or
  duplicating steps means "you will have to re-map your fields", stale mappings show a yellow warning, a step that errors
  gives later steps no data, and a name with a double underscore is always read as nested
  ([mapping](https://help.zapier.com/hc/en-us/articles/8496343026701)). Paths come with a "Fallback" branch, and the
  docs suggest "two path branches with opposite conditions to ensure your Classic Zap acts correctly in all possible
  scenarios" ([Paths](https://help.zapier.com/hc/en-us/articles/8496288555917)): users write the exhaustiveness check by
  hand, where our closed cases and the unrouted-answer error give it. Next Gen Zaps are built "by describing them to
  your AI tool", hand editing second.
- **Make.** Items have named types, and a bad value stops a module with a `DataError`
  ([Item data types](https://help.make.com/item-data-types.md)). Routers process routes in a user-set order with a
  fallback ([Router](https://help.make.com/router.md)). Two handler names differ between a search result and the current
  page (Break and Ignore against Retry and Skip, which look like renames): a declaration needs a language version (D45).
- **IFTTT and trigger-action research.** A trigger endpoint returns the 50 most recent items every time, and each item has
  a `meta.id` "to prevent Applets from firing more than once on the same item"
  ([Service API requirements](https://ifttt.com/docs/api_reference)): our declared input key (D4), shipped at scale.
  [Trigger-Action Programming in the Wild](https://www.blaseur.com/papers/chi16-ifttt.pdf) scraped 224,590 public recipes
  from 106,452 authors, 68% of whom posted one; adoption is lopsided (mean 52, median 1).
- **n8n.** Items are an array with a `json` key; mapping is dragging a field into an expression such as `{{ $json.fruit }}`
  ([data structure](https://docs.n8n.io/data/data-structure/)), with "an immediate preview of the computed values"
  ([expressions](https://docs.n8n.io/code/expressions/)). Community nodes are "unverified code from a public source" with
  "full access to the machine", and a breaking change "could cause all workflows using the node to break"
  ([Risks](https://docs.n8n.io/integrations/community-nodes/risks/)).
- **Node-RED.** Messages are free objects with a conventional `payload`; the contract is a convention and prose help
  ([Working with messages](https://nodered.org/docs/user-guide/messages),
  [help style guide](https://nodered.org/docs/creating-nodes/help-style-guide)). "If the error is only written to the log
  ... you will not be able to create a flow to handle it"; a Catch node handles errors a node reports to the runtime
  ([Handling errors](https://nodered.org/docs/user-guide/handling-errors)). Even a convention-only world needs a second
  channel a line can route.
- **Power Automate and spreadsheets.** Custom connectors take OpenAPI 2.0 with vendor keys such as `x-ms-summary` next to
  `format`; the vendor owns both ends, so the extra keys survive, which is not our case (flow-meaningcarrier.md, D61).
  A blocked spill range gives `#SPILL!`
  ([Dynamic array formulas](https://support.microsoft.com/en-us/office/dynamic-array-formulas-and-spilled-array-behavior-205c6b06-03ba-4151-89a1-87a7eb36e531)),
  an error that names its cause in one word.

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "conflicts" name the earlier file.

### P1. `examples` on every case and every field, checked against their own schema

A declaration's cases and fields may carry `examples` (the JSON Schema keyword, not a new spelling). The checker adds
`flow/example-misfit` (an example the schema rejects) and, as a tier 3 warning, `flow/no-example` for a case with
none. The sheet shows each program's cards with their examples. Agrees: flow-types.md (JSON Schema declarations),
flow-meaningcarrier.md (what survives export), flow-tryout3.md (cards). Extends D48: the examples are also
conformance cases. Cost 80 lines, 3 hours. Use `Schema.Int` or `Schema.Finite`, not `Schema.Number`, where an
example matters (verified above).

### P2. A dry run over the examples

```text
$ fabsh check --dry 'build --ticket 7 as b | ci.check as c { red max 2 -> b.fix, green -> done }'   // placeholder
c: red { head: "a1b2c3d", failed: 3 }  ->  b.fix { head: "a1b2c3d" }   (route 1 of 2)
c: green { head: "a1b2c3d" }           ->  done
```

It feeds each case's first example through the flow's own step function and prints the route taken and the field map
applied. This is Zapier's filter test ("would have continued") and n8n's pinned data, made for a line. It reuses the
runner's step function (flow-patterns.md lesson 7, flow-choreography.md). Cost 250 lines, 8 hours. Not on page one.

### P3. A converter hint when a route fails on meaning

When S5 refuses `git.commit` into a `git.branch` field, the hint lists catalog programs that take the first and give the
second, found by a type search with a gives side (`find --takes X --gives Y`, placeholder; flow-ecosystem.md P5 has the
takes side). The line is never edited for the user. Agrees: flow-ecosystem.md (D36), flow-types.md (b) 5 (adapter
program). It turns Apple's hidden graph into a visible suggestion. Cost 150 lines, 4 hours. With no adapter in the
catalog, the hint says so and points at "write a small program".

### P4. Text templates may embed only strings and integers

flow-types.md (b) 4 lets a map entry be a text template, `"CI is red: {failed} checks failed"`. That is a number to text
conversion, the coercion Make documents and then warns about. Refine it: a template may embed a string field, an integer
field, or a field whose meaning word is marked `printable` (placeholder); it refuses objects, arrays and fractions.
Dates print by one rule the sheet states (RFC 3339). About 20 lines in the checker. This narrows the wide reading of
flow-types.md (b) 4: a change to a research file's proposal, not to a settled owner ruling.

### P5. `why`, `why not` and an honest end line

```text
$ fabsh why c.red                                   // placeholder
c.red { push: p1 } heard at rev 2 -> b.fix, 1 of 2 uses
$ fabsh why-not c.red@rev4                          // placeholder
c.red { push: p1 } at rev 4: not fired. reason: repeat. Key p1 already answered at rev 2.
```

Reasons (placeholder names): `not-entered`, `repeat` (same key already answered), `late` (round closed), `cap` (route
used up), `gate-unmet`, `withdrawn`; each has one plain line. The evidence is the Whyline result and the 34-of-38
understanding barriers. The end line counts what was handled: `done (handled: error 1, timeout 1)`, `stopped: red max 2`,
`stalled: waiting on @scout, 2 days`, never a bare `done` after a recovery (this refuses Make's Skip-is-success).
Agrees: flow-agents.md (replay as a fold), flow-gates.md (late answers dropped, keyed rounds), flow-choreography.md
(three run ends), D9, D18, D40. Cost 240 lines, 7 hours (the table at the top counts them as two rows).

### P6. Failure kinds: authors see a list, line writers see one word

Programs that wrap the outside world declare `error { kind }` with a kind from a short closed list (placeholder: `data`,
`busy`, `unreachable`, `denied`, `misconfigured`, `bug`), each with one platform default stated once in the sheet
(retry after a pause, wait, stop). A line sees `error` unless it names a kind. Make's ten are the evidence for a list
that is real; its five user handlers are the evidence for hiding it. Agrees: flow-delivery.md (reserved answers),
flow-agents.md (D23, `error { kind: invalid }`). Raises flow-cwl.md D47 (published failure kinds, 50%) from "maybe an
adapter" to a general author rule, about 60% sure. Conflicts a little with index contradiction C10 (page one is
already crowded): so the kinds go on the author page, not page one.

### P7. Trial changes

Add four items to the first-contact trial ([flow-usability.md](flow-usability.md) P1) and the agent matrix. Each
tests a bug the studies found. (a) "CI goes red, runs again, goes red again for the same push. How many times does the
fix start?" (repeated triggering). (b) "Both branches answer in the same second. What runs first?" (order). (c) "The
flow stopped after the cap. Are the three pushes still on the branch?" (missing reversal). (d) "What does `&` wait
for?" (the "and" study). Ban from the sheet: `not`, `after`, `within`, any time window. Cost: 2 hours of trial
script; refreshes decision 7 in the index.

### P8. What to refuse, in one list

A route that converts a type on its own. A default for a value that failed to parse. A null for a missing field. A step
that runs once per row without a keyed family. Order from position on a page. A merge where one side wins by default.
Conditions that can overlap or leave a gap. A `done` that hides a handled error. An unbounded loop. An author's error
text shown without the author's name. Each is a documented failure in at least one tool above.

### A paper trace that tries to break the design

Line (placeholder): `build --ticket 7 as b | ci.check as c { red max 2 -> b.fix, green -> done }`. Rounds keyed by
push (flow-gates.md). This is a paper trace, not a run.

| # | Heard | Flow does | A user might expect | Reason shown |
| --- | --- | --- | --- | --- |
| 1 | b: pushed p1 | starts c.check for p1 | same | |
| 2 | c: running p1 | nothing (progress) | same | `not-entered` |
| 3 | c: red p1 | b.fix, use 1 of 2 | same | |
| 4 | c: running p1 (CI re-run) | nothing | "it will fix again" | `not-entered` |
| 5 | c: red p1, again | nothing | a second fix | `repeat`: key p1 answered at rev 2 |
| 6 | b: pushed p2 | starts c.check for p2 | same | |
| 7 | c: red p2 | b.fix, use 2 of 2 | same | |
| 8 | b: pushed p3, c: red p3 | `limit` answer, no route, ends `stopped: red max 2` | "it reverts p1 to p3" | pushes stay; the end line says so |

Row 5 is the awkward case: the line did the right thing and a user sees "nothing happened". Without `why-not` this is
Zapier's silent date default turned around: correct, but unexplained. Row 8 is Missing Reversal; no mechanism here
undoes a push, so the sheet and the end line must say so. Row 8 also needs a `limit` route, or the checker warns at
check time (D27).

## Where these proposals meet the earlier files

- **Agrees:** flow-types.md (structural fit, map on the route, adapters), flow-meaningcarrier.md (`format`, derived
  views), flow-gates.md (rounds, late answers, count gate), flow-patterns.md (capped cycles, `stalled`),
  flow-delivery.md (keyed inputs, reserved answers), flow-agents.md (trace, replay fold), flow-ecosystem.md (type
  search, language version), flow-hitl.md (waits are programs), flow-usability.md (first contact, "and" is hard).
- **Refines:** flow-types.md (b) 4, text templates (P4); flow-cwl.md D47, failure kinds (P6).
- **Conflicts:** nothing that reverses a ruling. One tension: P6 against index contradiction C10 (too many reserved words
  on page one), resolved by putting kinds on the author page.
- **Settled rulings:** none touched. "No expression in a route" and "named, not positional" are backed by this field.

## Decisions for the owner

1. Add `examples` to declarations and the dry run (P1, P2) before the first-contact trial? Yes for P1, 80%; P2 after the
   trial, 55%. Why: P1 is 80 lines and feeds cards, hints and tests; the dry run is 250 lines and no trial has asked for
   it yet.
2. Refine templates to strings and integers only (P4)? Yes, 70%. Why: it closes the one place our map converts a type.
3. Should a flow that stalls over and over turn itself off (lesson 6)? No lean, 50%. Why: Zapier, Make and Power Automate
   all do; a quiet off switch can also hide a flow that matters.

## What this cannot tell us

- **No study of our users on these tools.** I searched for studies of the errors Zapier, Make, n8n or Shortcuts users
  make and found none (the low-code studies I saw cover developer questions). The user-error evidence is from
  trigger-action rules, one Visual Basic learning study and spreadsheet audits. It points one way; it is not our users.
- **No tool was run.** Every behavior is from documentation read on 2026-12-08, and docs change. I did not try, for
  example, Make's 0-to-Yes rule.
- **The numbers come from different populations.** 83.6% against 22.4% is a 153-person online study of prediction, not
  writing. The spreadsheet rates mix field audits and lab experiments. Do not add them.
- **Nothing here measures a line.** Whether P1 to P8 help a first-time writer is unmeasured; no model has been asked
  ($0.00 spent on this file). Our users write lines, not click, so the evidence about graphical tools may transfer less
  than the evidence about meaning, order and errors.

## Sources I could not read, or read only in part

Read as raw text (fetched with `curl`, HTML stripped, PDFs through `pdftotext`), in full or the parts cited: the Apple
Shortcuts guide pages and App Intents JSON; Zapier help and developer pages; Make help pages (the `.md` copies) and the
app-developer error page; n8n and Node-RED docs; the IFTTT glossary and service API pages; the Power Automate and Logic
Apps pages named; the JSON Schema validation spec; the PDFs of the bug paper, the mental-model paper, the IFTTT recipes
paper, the learning-barriers paper, the Whyline paper and the spreadsheet errors paper; the gene-name paper (PMC page);
the LAMBDA blog post.

Seen only through a search summary, and used for no claim in the lessons: the 2014 smart-home trigger-action paper (its
78% single-rule figure is from a press page); the 24% Enron-spreadsheets figure (the corpus paper I read does not state
it); the 90 and 55 million end-user estimates from a 2005 paper; Zapier's autoreplay article; Make community threads on
router duplicates; iMore and MacStories claims that Shortcuts has no step debugger.

Failed or partly read: the Apple type identifier class page (JSON would not parse; I used the framework page, which
states the subtype link); Apple's "Action connections" and "Intro to how shortcuts work" pages; the Excel `#SPILL!` and
implicit intersection pages (sign-in pages came back; the dynamic arrays page names `#SPILL!`); Power Automate's
approvals page (partial, no claim from it) and its first error-handling URL (404; I used the coding-guidelines page);
IFTTT Pro filter code and query pages (not found); n8n and Node-RED source code; Make's "Fix errors and warnings" page;
whether Zapier Paths branches run in parallel or in order (a search summary said two help articles disagree; I did not
check and claim nothing); research on testing spreadsheets as users edit them; the original paper on user-defined
functions in Excel.
