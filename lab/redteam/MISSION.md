# Mission: be the second opinion on one prototype

Read [`../BRIEF.md`](../BRIEF.md) first. Your session's own message names the prototype, its thesis, your branch and
where its mechanism looks most fragile. Your folder is `lab/redteam/<name>/`.

<your_mission>
You did not build this prototype, and that is the point.

Its builder handed in `lab/contenders/<name>/` on branch `claude/lab-c-<name>` (fetch it, or find it already merged
on the lab's branch): a kernel, Notes, Watch and Brief, a Sequence and an Undo library, tests for the twelve questions
of `lab/SPEC.md`, and a `REPORT.md` that marks each question as holds, breaks or cannot say. Every one of those
verdicts is so far one author's word about their own work.
</your_mission>

<why_it_matters>
The owner asked for counterexamples that someone else reproduced, because a design that only its author has tested has
not been tested. Whatever the study recommends at the end of tonight will rest on the rows you confirm, and it will be
changed by the rows you break. A builder is naturally kind to their own model: they test the path they had in mind,
count storage calls the way their code makes them, and write "holds" when their one case passed. You have no such
stake. If the model is sound, your report is what lets the owner trust it. If it is not, your counterexample is the
most valuable thing this prototype produces.
</why_it_matters>

<what_great_looks_like>
- **The prototype driven from outside by the shared black-box suite.** Write an adapter from it to
  `lab/conformance/driver.ts` (the `README.md` there says what an adapter must settle, and `lab/conformance/reference/`
  is a working example), run `conformance(driver)`, and report each property with the seed of any failure. Where the
  prototype made a different choice than the suite assumes, say which, and whether it is a defensible choice or a
  defect. Count storage calls honestly: an adapter that sees one call where the store makes three hides two crash
  windows.
- **Each "holds" the owner cares most about, checked by a route the builder did not take:** crash at every point (T2),
  concurrency (T4), evolution of saved data (T7), identity (T8) and undo (T9). Read a test before you trust its name.
  A test that passes because it asks an easy question is a finding.
- **A real hunt beyond the list.** Think about what this model's mechanism makes fragile, and go there: a kill between
  two things it believes are one, a second writer it did not expect, a library that behaves badly on purpose, saved
  data from a version it never met, a long history, a slow host, an interrupt at the worst moment, two copies of one
  process alive at once. Try to break the two laws in `.kalfa/guidelines/practice/saved-state.md`. Where you can, use a
  real process and a real kill signal.
- **A stranger's test of the claim that ordinary libraries compose.** Write one small library of your own against the
  prototype's public surface only. Pick something its builder did not: an audit trail, a rate limit, a cache with a
  time limit, a second Undo with a different rule. Say how it went, what you had to reach around, and what the surface
  is missing.
- **An honest reading of the code as a newcomer:** the three things that confused you most in the programs and the
  kernel, and the mistake you came closest to making.
- **A fair verdict.** For each of the twelve questions: confirmed, broken (with the smallest counterexample that runs,
  and its seed or steps), or weaker than claimed. Then the one thing about this model that should survive into
  whatever Kalfa builds, and the one thing that should not.
</what_great_looks_like>

Keep every counterexample as a test that runs from `lab/` with one command, in your folder, so that a third person can
see it fail. Leave the prototype's folder as it is: it is its builder's record. If a failure looks like a shallow bug
and not a property of the model, say so, show the small fix in your report, and keep hunting past it.

Four things the first round's builders found again and again, each on their own. Check whether your prototype has
them, since a pattern across models is worth more than a flaw in one:

1. Two libraries that pick the same state name with the same schema share one state in silence.
2. Old code that meets newer saved data reads it without complaint and drops what it does not know at its next write.
3. Undo and state that only ever counts up do not mix: undoing a sequence, an event counter or a timer's due time
   breaks something else later.
4. Outside work done inside a step is repeated when the step is killed or run again. The models that avoid it make the
   outside call a step of its own.
