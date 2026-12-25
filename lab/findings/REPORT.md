# The smallest idiomatic Effect model for Kalfa: what one night of experiments shows

Chief 2, research director. 24 December 2026. **Final, 02:04 UTC on the 25th, with later experiments of my own added until 06:15 UTC** (answers 12
to 21), **and with 39 child sessions between 06:42 and 07:35 UTC** (answers 22 to 30), **and with 46 more between 07:36 and 07:54 UTC after the owner extended the window to 07:58** (answer 31), **and with a second window the owner set from 07:58 to 09:58 UTC: 36 child sessions and fourteen probes of my own** (answers 32 to 45). Every session has reported and is
archived. Everything here is in `lab/` on branch `claude/jolly-brown-9zpbsj`. No product file was changed.

How to read the sources: "builder" is a prototype's own report (`lab/contenders/<name>/REPORT.md`). "Checker" is an
independent second opinion by a session that built nothing (`lab/redteam/<name>/REPORT.md`). "Atlas" is
`lab/findings/atlas/REPORT.md`, "reader" is `lab/findings/reading/REPORT.md`, "today" is
`lab/contenders/today/REPORT.md`, "bridge" is `lab/candidates/ledger/REPORT.md`, "tree" is
`lab/candidates/tree/REPORT.md`. Every claim below names one of them, and they name their tests.

## The answer

**The hypothesis holds for the page an author writes, for the plumbing, and for more of the operating system than
expected. It does not hold for the durable step. What Kalfa must own is small, and today's product owns most of it
already, in a costly form.**

1. **Effect can own the author's page, all of it.** Declarations as schemas, handlers as Effects, needs in `R`, the
   implementation as a `Layer`, libraries joined by `pipe` and `Layer.provide`, a changed shape as a decoding default.
   Notes was written a dozen ways tonight, and the one an Effect maintainer would merge uses no idea that upstream does
   not already teach (reader, sections 2 and 3).
2. **Effect cannot own the durable step.** Five upstream pieces were each given the job by someone who wanted them to
   win: `Effect.tx`, cluster `Entity`, `Workflow`, `eventlog` and `Atom`. Each builder reported partial success. Each
   independent checker then broke it, and the breaks are properties of the pieces, not bugs (section 2).
3. **What Kalfa must own is a short list with one center:** one fenced record for each step, and a step that never
   waits. Named saved state, a step's changes as a value, outside work, connections and even the process tree follow
   from that center as small kernel rules or as ordinary libraries (section 3).
4. **Today's product keeps the promises better than any first-round prototype, and pays far too much for them.** Every
   step writes every state again, several times over. In the lab's plain host 1,000 saves make 192 MB and take 8.6 s
   to open again. The same 1,000 saves on the product's own Ledger, saved as one small record each, are 0.76 MB and
   open in 20 ms (today, section 6; bridge, section 3). The installed product was not measured.
5. **The cure is a change of one layer, and its first step is small and now measured.** With the states read from the
   engine's model and not from its command, on a copy of the product: 3 files, about 21 lines in and 12 out, 39% less
   disk, and the product's 1,068 unit tests hold but for four that need a larger state to reach "too large". The
   growth stays square, so it is a first step and not the cure. The cure is small changes in place of whole values:
   the lab's stand-in with the engine kept writes 2.7 MB where the product writes 192 MB (bridge, sections 6 and 10).
6. **The recommended programming model keeps the product's three standing choices,** named states declared once,
   events that are emitted, and one active writer, and adds four rules: a step never waits, a step is one fenced
   record of what changed, outside work is saved by name and arguments and answered as a step of its own, and saved
   data that the code cannot hold stops the start. Two candidates were built on those rules from opposite shapes, and
   each was then attacked by a session that had built nothing. **Both checkers chose the same one, from opposite
   sides:** build on named states and the step of the candidate `record`, and take from the one-model candidate a
   wrapper that sees every step whole (section 5).
7. **It is a direction and not a finished kernel.** In both candidates the step held against every attack. Around the
   step, the checkers found 25 faults in one and 27 in the other, nearly all in two places: a saved value that meets
   new code, and undo beside something late.
8. **No list of states is needed.** The kernel can know every saved name before the first step with each name written
   once. Two forms do it: states made while the program's layer is constructed, and a state made through its owner
   and declared beside the program as today. A state declared beside the program and tied to nothing cannot. The
   independent checker confirmed the claim and confirmed that identity is the name alone and not position. It first
   preferred the owner form. After attacking both on the joined kernel it prefers construction, 65% sure (section 6).
9. **A search answer is a reply to its caller, and upstream's `Rpc` schemas can say so.** The benchmark folded three
   things into "an event": an answer to one caller, news for whoever listens, and a value read from kept state. With
   them apart, Effect owns the schemas and Kalfa's kernel needs one optional field and one read (section 4).
10. **The rules fit in one kernel, and most got smaller by meeting.** A last builder joined them on the product's own
    Ledger: `lab/candidates/joined/`. Notes, Watch and Brief run on it with six small libraries, the shared suite
    passes with a kill at every storage call, and of the 81 counterexamples that the checkers had found against the
    three earlier candidates it closes 69, half closes 7 and leaves 5 open, by its own count. The independent checker
    then attacked it: "Yes, I would build Kalfa's programs on this kernel, and not yet put data on it that matters.
    About 70% sure." It could not lose, double or halve a step in 1,440 cuts. It found 24 new failures around the
    step and names five to close first (section 5).
11. **Agents write this form and do not silence its refusals.** In 186 trials the smallest current model was right
    first time in 68 of 69 in the construction form, and of 52 handed a program refused at the start, all 52 fixed the
    cause and kept the data (section 6).

12. **A safe undo needs one thing from Kalfa that no library can replace: a step's changes as a value, with the right
    to refuse.** I ran this one myself, for the engineering chief. A library that wraps only the handlers its author
    names lost data in silence seven ways, the smallest in three inputs. A library that watches whole steps has no
    writer to leave out and gives two independent histories for three lines of the author's. It had its own holes,
    and the worst says that data which must never go back is best a state of its own (section 5). Five later
    controls found two more faults in my library, both mended in the library alone, and one in the kernel: a state
    whose value can change without a write gives the same id twice after a restart
    ([the controls](./edits/REPORT.md#the-controls-after-the-first-report)).
13. **A program can be replaced under a fixed caller only by opening the same record with new code.** I ran this one
    myself too. With seven fabsh lines held fixed, Notes was replaced four ways under two designs for joining a scan
    to the notes. In place, the data, the ids and the replies on record held. A fresh process under the old name
    wrote a wrong value in silence: a save sent again under its old id brought an archived note back. The engineering
    chief's proposal, a connection that reads an output, passed his trace. A simpler rival, the program asks for
    itself, passed everything but the one stop that it cannot have, at two thirds of the rows. With one message a
    file, as the installed draft's Watch sends, neither keeps one reading through a scan unless each message says
    which scan it is of
    ([the report](./replace/REPORT.md)).

14. **The proposed author's page compiles and runs with no cast on it.** An upstream `RpcGroup` for the inputs, a Layer
    that returns handlers and read-only outputs, and a userland history, on a stand-in over the joined kernel. Eleven
    bad edits are refused by the compiler. The first that slips through is a reply of the right type and a wrong
    value, and it stops the process at every open ([the report](./author/REPORT.md)).
15. **One complete Notes page, with Undo and Redo by a held button, has no cast, and no handler types its payload by
    hand.** Its standing cost is that a library cannot add to the declaration: Undo is eight lines in four places on
    the author's page ([section 1](./v1/REPORT.md#1-one-complete-notes-program)).
16. **A bad answer should be refused inside its step.** Of three ways to recover, it is the only one where no other
    caller is shut out and no write is doubled. Its cost is that the message is spent
    ([section 2](./v1/REPORT.md#2-an-answer-that-cannot-be-saved)).
17. **A button must not name an edit by its place alone.** Two notebooks, one save in each, one click: the button of
    the first takes back the note of the second. A name with a mark of the history and of the change stops it
    ([section 3](./v1/REPORT.md#3-the-name-of-a-captured-edit)).
18. **Libraries that do not know each other give the same record in any order, and one of them can still hurt the
    page.** A library's refusal is a veto over every step, Undo included. A bug in its watcher stops the page. A
    library that was out for a while is not told ([section 4](./v1/REPORT.md#4-three-libraries-that-do-not-know-each-other)).
19. **A library needs no state interface of ours.** tea's pure slice and Effect's `KeyValueStore` kept in one state
    both pass every test the kernel's own state passes. The same Effect library on a store outside the kernel counts
    five saves where two were kept, which is the one thing we own
    ([section 5](./v1/REPORT.md#5-the-smallest-durable-state-a-third-party-library-needs)).
20. **Undo as built fits a program whose every edit is a click on plain states.** A board, a bank and outside jobs
    compile with no cast, and around the page eight things show that Notes never asked for: a read with an argument is
    a step, keyed state cannot go under Undo, and taking back a step does not take back the outside work it asked for
    ([section 6](./v1/REPORT.md#6-three-programs-that-are-not-notes)).
21. **A rival with one model and pure steps passes eight cases where the candidate fails, and loses on four things.**
    I would not take it. I would move four of its parts into the candidate: keep a step's writes only after its
    handler has ended, let an output take an argument, let a library add to the declaration, and let a library watch
    by a pure fold that cannot refuse ([section 7](./v1/REPORT.md#7-a-rival-program-api)).
22. **The candidate keeps its contract apart from its code and still wins what the rival won.** Seven of eight cases
    need no kernel change, one needs five lines ([section 8](./v1/REPORT.md#8-the-rivals-parts-in-the-candidates-shape)).
    A library that must refuse has a declared door upstream, `RpcMiddleware`
    ([section 10](./v1/REPORT.md#10-a-library-that-must-refuse)).
23. **The kernel alone is nearly flat as a list grows. A state that only grows is the expensive shape.** Undo's history
    in one state made a save cost 47 ms at 1,000 notes. Kept as one small state for each edit, a save at 10,000 notes
    is within twice plain with every edit kept ([section 9](./v1/REPORT.md#9-what-a-step-costs-as-the-list-grows),
    [`w-cheap-undo`](./v1/w-cheap-undo/REPORT.md)).
24. **One bad week has one wrong answer, and it is the copy.** After a notebook is replaced by a copy filled from what
    the old one shows, the retry of a lost message archives the wrong note, in all six orders. An upgrade in place is
    right in all six. A safe copy is the whole record below the program, which the host owns
    ([`w-week`](./v1/w-week/REPORT.md), [`w-copy`](./v1/w-copy/REPORT.md)).
25. **What I built broke under other hands, and the breaks were small to mend.** My fold library could stop the page
    and lied three ways. My Undo block on outside work held for a held button only. Nine breaks in Undo's options,
    none a silent wrong write through a stale patch ([`w-attack`](./v1/w-attack/REPORT.md),
    [`w-attack-undo`](./v1/w-attack-undo/REPORT.md)). An independent judge with 21,000 histories found no proven bug in
    Notes and three things the contract does not say ([`w-judge`](./v1/w-judge/REPORT.md)).
26. **Every author who did not build the API named the same missing thing: who sent a message.** It is one field of
    the saved message, set by the host, with no kernel line in the lab ([`w-sender`](./v1/w-sender/REPORT.md)). Four
    more small things the kernel would need were written as patches of 5 to 21 lines: a step that cannot be kept is
    one refused record, a replay that no longer reads is a declared refusal, the step's time as the clock, a view
    with an argument ([the list](./v1/REPORT.md#11-what-the-workers-found)).
27. **The smallest version to teach is two upstream `RpcGroup`s and events.** `outputs`, `State.family`, the Search
    watcher and an Undo option can go, and a new author on that version missed none of them
    ([`w-delete`](./v1/w-delete/REPORT.md), [`w-author-small`](./v1/w-author-small/REPORT.md)).
28. **In a matched study, both APIs tied on the first build and on a stranger's change.** Two applications, each built
    once on candidate 2 and once on the rival, then changed by a maintainer who knew neither. The unchanged client
    works and every check passes on all four. The engineering chief's prediction did not show in either pair.
    Going back to the first version is never silent: it works whole or is refused by name
    ([the results](./v1/study/RESULTS.md)).
29. **None of the three futures beat its plain control by the rule its skeptic fixed first.** A pointer into a text
    ties with search. A move taught by doing it once ties with a saved command in its best form. A preview of a live
    program keeps a third person's edits and still sent real work from a rejected preview, which its rule counts as
    no better. I first read the preview as a partial win. The engineering chief corrected that
    ([the results](./v1/study/RESULTS.md#the-three-futures)).
30. **Nothing broke when things happened at once, and age costs disk alone.** 13,000 seeded reads, 2,900 racing
    messages, 134 kill points. A small state opens in 20 ms after 40,000 steps
    ([`w-races`](./v1/w-races/REPORT.md), [`w-year`](./v1/w-year/REPORT.md)).
31. **Ten more wanted behaviors, each probed three ways in fifteen minutes: two hold, four hold in part, four are
    missing, and every plain control was a few lines.** Missing: an id on a task and on a paragraph, a preview's
    outside work kept local, the first sender across a forward. In part: a typed read that fails, Undo and work that
    ran outside, an Undo across a rename. The controls used no lab code, so this shows
    the plain cost and not the cost in the kernel. Ten reviewers let each row stand, each with a change
    ([the late probes](./v1/late/RESULTS.md)).
32. **Eleven gaps the first window left open, each run with a guess first: nine close with small code, and each
    closure leaves a named hole.** The four small kernel patches join in one kernel with no conflict (55 lines). A
    read that can fail is one type line. A step needs its message id (4 lines) to name a thing that survives a
    preview. A sender is a list each receiving host adds to. Outside work is a service a preview swaps, and its
    worker must stay silent. Each closure moved the hole to the host or to a rule of conduct
    ([the first wave](./v1/x/RESULTS.md)).
33. **A later version that changes the shape of a reply opens an old record with no word, and every retry of an
    old message then gets an undeclared failure for good.** It is the one saved thing with no check at open, no mark
    and no migration, on both APIs ([`shape`](./v1/study/shape/REPORT.md), 20 tests). Of six ways out built in
    kernel copies, a named failure of 17 lines is the only one that keeps the kernel's suite whole, costs nothing
    at open and never hands a caller a value its types deny. Refusing at open costs 412 ms on 10,000 saved replies
    and stops a fair upgrade ([`reply-ways`](./v1/x/reply-ways/REPORT.md)).
34. **The matched study at four applications and eight maintainer runs is a tie: all sixteen changed versions pass,
    all eight first builds pass, and tries to green are 10 and 10.** Each application was changed in both orders.
    What shows is two traps, one on each API, with one cause and two lost tries each: on the rival a new key in the
    one model and an old record, on candidate 2 a question that is declared like an input and is not one
    ([second half](./v1/study/RESULTS2.md)).
35. **The host's door is one function, and every author wrote it again.** One door for each API, 56 and 40 lines,
    serves three applications in place of six host files of 286 lines. Candidate 2 has no way to send or ask by a
    name known at run time: all four of its authors cast ([`door`](./v1/study/door/REPORT.md), 258 tests).
36. **On both APIs the schema of a question's answer is a type and not a check.** An input's answer is cut to its
    schema or refused. A question's answer gets out as the code made it. The mend is 13 lines in the wiring and
    costs 3.45 ms on an answer of 10,000 rows against about 0.1 ms ([`reads`](./v1/study/reads/REPORT.md)).
37. **The one lean toward candidate 2 was mostly the rival's missing migration, and each API has the other's
    fault.** With 26 lines that pass the kernel's migration through, a stacked layout change is 47 changed lines on
    the rival against 39. One migration covers the rival's whole model, where candidate 2 needed a second state
    and a mend in two handlers. The rival's trap goes away with 11 lines that fill a missing key from `init`, and
    that fill is then wrong in silence for a key that depends on old data, which is candidate 2's fault today
    ([`lean`](./v1/x/lean/REPORT.md), [`fill`](./v1/study/fill/REPORT.md)).
38. **Listening as a library takes half of the host's hard part away, and the other half when the library also
    does the order.** Once both programs listen, "edit a note" is 24 lines on candidate 2 and 22 on the rival, none
    of them in Brief. A build that does not listen yet pays more to start than the change itself
    ([`listen-edit`](./v1/x/listen-edit/REPORT.md)).
39. **The lab's kernel tells a caller false things about kept work, and a careful caller then runs the work twice.**
    The joined kernel says "refused" for a reply of another shape whose step was kept, and for a message that died
    and that a person later replayed well. A caller that follows the kernel's words for a refusal sends again under
    a new id: 6 crates for 3 wanted, and one thing made twice. A named failure mends the first in 17 lines, and 1 of
    250 tests changes. A mend for the second works and is too slow to ship as built
    ([`named-join`](./v1/x/named-join/REPORT.md), [`replayed`](./v1/x/replayed/REPORT.md)).
40. **The joined kernel is not ready as it stands, and the door can be mostly upstream's.** An attack on the join
    found a step time shared by two processes in one host (23 wrong reads in 6,000 steps) and a rule that two
    patches break together and neither alone ([`join2`](./v1/x/join2/REPORT.md)). One way out of that is built: a
    replay reads the time it was asked at, 2 lines, and none of 250 tests changes
    ([`replay-time`](./v1/x/replay-time/REPORT.md)). Upstream's `RpcServer` with its
    JSON serves three applications with 61 lines of ours over it, and corrects two faults of the hand-made door
    ([`door-rpc`](./v1/x/door-rpc/REPORT.md)).
41. **The reply to the caller can be kept as state beside the kernel's saved reply, and never in its place.** A
    probe of mine kept each answer in a state family under its message id: five stories that ended wrong with the
    saved reply end with the work done once, at about 1 ms a step with 10,000 kept
    ([`answers`](./v1/x/answers/REPORT.md)). A second agent then broke that plain form: 700 kept answers of 3,000
    characters stop every later version that migrates them. What survives is a library that reads an old answer
    when it is asked for, beside the kernel's reply ([`answers-lib`](./v1/x/answers-lib/REPORT.md)). So three mends
    for an old message id stand side by side: a named failure, a version with each reply, and kept answers.
42. **Served over a wire, the rival is no longer the simpler API, and the study's judge cannot see a wrong
    announcement.** The rival's author writes each question's argument twice
    ([`door-rpc-rival`](./v1/x/door-rpc-rival/REPORT.md)). The kernel's public announcements differ from the record
    for six of eight kinds of value, and every check of the study passed all the same
    ([`said`](./v1/x/said/REPORT.md)). Three of the six are the kernel's, from one line, and 4 changed lines mend
    them ([`events-forms`](./v1/x/events-forms/REPORT.md)).
43. **On the joined kernel a resend grows with the record.** The newest of 10,000 ids sent again takes 2 ms on the
    lab's kernel and 143 ms on the joined one, whose saved step time makes a resend's body differ from the first
    send. A resend is the recovery path that every design here leans on ([`resend`](./v1/x/resend/REPORT.md)).
44. **The study's hidden checks are sharp, the same on both APIs, and its primary measure is blind to the new
    behavior.** Of 12 single faults planted in one study build the hidden checks catch 12 and the client's script
    10, fault by fault the same on candidate 2 and on the rival. Two more applications with other testers: 12 of 12 and 10 of 10. Five crude faults planted in the kernel fail 46 to
    252 of 258 tests, the same number on each API. Of 8 faults planted in a changed version the change checks catch
    8 and the unchanged client none. Seven faults planted in the two APIs' own layers, each in a guard for a program that misbehaves, fail none of the 258: the study's programs are all well behaved. So the tie on the unchanged client says that neither API made a maintainer
    break old behavior, and no more ([`mutants`](./v1/study/mutants/REPORT.md)).
45. **A wrong program: the kernel's rule decides most, and the rival's layer has one gap.** Six bugs planted in one
    program on both APIs. An input that throws, an answer that does not fit and a question that throws each cost
    one caller a refusal on both. An input that fails with a failure it never declared stops the application for
    every caller, also after a reopen, on both, on the lab's kernel. An announcement or a saved value that does
    not fit costs one refusal on candidate 2 and stops the application on the rival, until 6 lines mend the
    rival's layer. A seventh bug, a question whose answer does not fit, is handed to the caller as right by both. On the patched kernel copy every one of the six costs one message on both
    ([`wrong`](./v1/study/wrong/REPORT.md)).

How sure: high on 1, 2 and 4, each rests on tests that an independent session reran. High that the numbers in 5 are
right for the lab's bridge, medium on the sizing in the product. Fairly sure of 3. On 6, the two checkers give 70%
and 75%, and I agree with them: the direction is well supported, and each attacker still found new faults.

## 1. What was done

| Round | What                                                                                                                                                                                                 |                 Sessions | Where                                                      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -----------------------: | ---------------------------------------------------------- |
| 1     | Four fact-finding studies: what `Effect.tx` does (48 probes), what Effect's durable modules give (53 probes), upstream's API idioms, what today's Kalfa owns and why (266 guarantees from 670 tests) |                        4 | `lab/upstream/`                                            |
| 1     | Eight rival prototypes of one benchmark (`lab/SPEC.md`: Notes, Watch, Brief, Sequence, Undo, twelve questions), each from a different thesis                                                         |                        8 | `lab/contenders/`                                          |
| 2     | An independent second opinion on each prototype: an adapter to a shared black-box suite, real `SIGKILL`s, a hunt for counterexamples, a stranger's library                                           |                        8 | `lab/redteam/`                                             |
| 2     | Today's product on the same bench                                                                                                                                                                    |                        1 | `lab/contenders/today/`                                    |
| 2     | All eight side by side, measured one way; an Effect maintainer's review and rewrite; 168 trials of weaker agents changing Notes in 13 models                                                         |                        3 | `lab/findings/{atlas,reading,change}/`                     |
| 3     | Two competing candidates built from all of it                                                                                                                                                        |                        2 | `lab/candidates/{record,component}/`                       |
| 3     | The new page on the product's own Ledger; the process tree as libraries; who decides that an input committed                                                                                         |                        3 | `lab/candidates/{ledger,tree}/`, `lab/findings/authority/` |
| 3     | An independent second opinion on each candidate                                                                                                                                                      |                        2 | `lab/redteam/{record,component}/`                          |
| 3     | Whether construction can replace a list of states, asked by the engineering chief                                                                                                                    |                        1 | `lab/findings/construction/`                               |
| 4     | An independent second opinion on construction, then on trying and declining a change                                                                                                                 |                        1 | `lab/redteam/construction/`                                |
| 4     | 186 trials of weaker agents writing and changing the construction form                                                                                                                               |                        1 | `lab/findings/change2/`                                    |
| 4     | One candidate that joins the recommended rules in one kernel, and its independent check                                                                                                              |                        2 | `lab/candidates/joined/`, `lab/redteam/joined/`            |
| 4     | Undo for two histories and one shared save, asked by the engineering chief                                                                                                                           | the director, no session | `lab/findings/edits/`                                      |

The shared suite is `lab/conformance/`: seven properties, C1 to C7, driven through one small interface and compared
with a plain reference, under kills, repeats and concurrency. Its own test shows that a broken driver fails each
property. All eight prototypes, today's product, both candidates and the bridge pass C1 to C6 once differences in how
the three programs were written are set aside (six of eight builders wrote the same bug into Brief, which says
something about the benchmark's wording and nothing about a model). C7 was added for the engineering chief: two
processes with the same visible notes must undo differently after a reopen. No model fails it.

## 2. What Effect can own, and what it cannot

| Upstream piece                                                                                                                                                 | Thesis it was given       | What held                                                                                                           | What broke, shown by the checker                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Effect.tx`, `TxRef`                                                                                                                                           | A step is a transaction   | A whole step is whole or absent: 5,688 kills                                                                        | It has no commit hook, no savepoint, and reruns the body with its side effects. Replaced by a plain map under the same lock, the builder's programs ran unchanged, and of 23 hard scenarios the `tx` kernel broke 21 and the map 11. A left-over fiber writes to memory only, and it compiles                                                                                                                                                                                                      |
| cluster `Entity` with `Persisted`, `WithTransaction`                                                                                                           | A process is an entity    | The step, on one SQLite file, for one copy and unchanged code: kills at calls 1 to 50                               | Two copies lose accepted messages and hand a caller another caller's reply. Code that changed under a stored message turns it into a stored failure that never runs. Any wait inside a step freezes every program on the file. No state at all                                                                                                                                                                                                                                                     |
| `effect/workflow`                                                                                                                                              | A program is a workflow   | One short workflow for each input: 540 cuts                                                                         | Code between steps runs again on every wake and may read state rows, so two durable models part with one input and no crash. Five tests show wrong data. One host defect ends a timer for good                                                                                                                                                                                                                                                                                                     |
| `effect/eventlog`                                                                                                                                              | State is a fold           | The builder's own log: 30 kills, two processes on one log                                                           | Upstream's `EventLog` is a sync engine and not a fold. Without a snapshot, 30,000 notes take 3.6 s to start. With one, the evolution problems it avoided come back                                                                                                                                                                                                                                                                                                                                 |
| `effect/reactivity` `Atom`                                                                                                                                     | State is an atom          | Names, families, read-only views                                                                                    | Six defaults that are wrong for saved state on a server. Four breaks that are properties of the model                                                                                                                                                                                                                                                                                                                                                                                              |
| `effect/persistence` `KeyValueStore`                                                                                                                           | The place to put a record | An atomic write on SQLite                                                                                           | No "write only if absent", so no fence: on it, the older of two live copies writes over the newer (`tx`, `atom`). Its file layer empties the file and then writes it: 3 of 10 aimed kills left a process that never opens again                                                                                                                                                                                                                                                                    |
| `effect/ui` `Component` (experimental, 24 days in upstream's main repository)                                                                                  | A program is a component  | The shape: Notes, Watch and Brief run on it word for word, and upstream's runtime runs on a server with no renderer | Upstream's restore replaces a model that no longer decodes with a fresh one in silence. Its own way to compose (providers, children) does not fit a saved process. 227 commits in 24 days. An upstream `Command` carries a closure, so it cannot be saved, only made again by running `update` again. Kalfa still owns the durable loop, 782 lines. What the candidate uses of the module ran unchanged on 4.2.0, 4.2.1, 4.2.2 and upstream's unreleased main (builder and checker of `component`) |
| `Schema`, `Context`, `Layer`, `Scope`, `Semaphore`, `Stream`, `Clock`, `Schedule`, `JsonPatch`, `FiberMap`, `SqlClient`, and `Effect`'s own synchronous runner | Everything else           | All of it. All stable but `SqlClient`                                                                               | Nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Three notes on this table.

**The plumbing row is larger than it looks.** `Schema` with strict decoding refuses newer data and names the field.
`JsonPatch` is a step's changes. `Schedule.toStep` is a supervisor's whole restart policy, with Kalfa saving only the
times of the defects (tree). `runSyncExit` is the proof that a step does not wait (`record`). Each of these replaced
something a first-round builder had written by hand.

**`Activity` may be one durable piece worth taking.** The checker of `workflow` lifted it onto an owned store in 37
lines with no engine. The `record` builder looked at the same thing and wrote its own `Command` in 95 lines, because
`Activity` carries the workflow engine's rules of replay. Two sessions, two answers. Not settled.

**Upstream moves fast under these modules.** Every durable module is marked unstable. Effect's own checker reports each
use of an experimental API: 85 in the `atom` prototype, 48 in `sql`, 47 in `cluster`, 0 in `service` and `eventlog`
(reader, section 6). The product pins 4.2.1 and the lab ran 4.2.2.

## 3. What Kalfa must own

Each line is here because several builders arrived at it alone, or because the prototypes without it went wrong in a
way a test shows.

| Kalfa owns                                                                                                                                                                                                | Why no upstream piece can                                                                                                                                                                   | Today's product                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **The step's record.** One input handled all or nothing, saved as one atomic record: the input's id, the changes, the events                                                                              | Eight of eight builders converged on it. `Effect.tx` cannot save, and the engines that can bring a second model                                                                             | Has it, at six commits and five copies of the state for each message                               |
| **A step that never waits.** Anything that waits is outside work: a request kept with the step, run outside it, and answered as a step of its own under an id that never changes                          | A plain host call compiles in every first-round model and repeats after a kill. Both round-3 candidates reached this rule apart, one by a pure `update`, one by Effect's synchronous runner | Has the second half: `Tool`, `Tool.deferred`. A handler may still wait                             |
| **The fence.** Each append names the place it expects, and the store refuses a place that is taken                                                                                                        | `KeyValueStore` and `EventJournal` cannot express it. With two live copies each first-round prototype failed in some way, and the ways differ (the table below)                             | Has it: 106 of 106 confirmed saves with two real processes                                         |
| **Named saved state, with rules checked before the first step.** A name, a schema and a first value. Two states with one name, a saved name with no home, and data the code would drop all stop the start | Upstream has no named durable state. Found at first use, a clash is forgotten at each restart, a rename reads empty and a new field is dropped: 7, 8 and 8 of 8 prototypes                  | Finds a clash late, a rename never, and drops the field                                            |
| **A step's changes as a value, and annotations on a state.** A library reads what a step changed in every state, and a state's owner says once that it only moves forward                                 | This is the seam that makes Undo, an audit trail and delivery ordinary libraries. Three sessions reached it apart (checker of `ideal`, reader, atlas), and both candidates kept it          | A library sees only the states it is handed, and cannot bring an input or an event                 |
| **Connections.** An event is saved with its step and delivered later from the sender's journal under an id that never changes, with a stated rule for a refused message                                   | Eight of eight converged on the first half. In `record` a connection's position is an ordinary forward-only state, with no machinery of its own                                             | In `@kalfa/os`, not run tonight                                                                    |
| **The step's fiber.** A host can refuse a whole step from inside a request, and the program cannot catch it                                                                                               | An Effect program can catch anything that reaches it. Every permission stands on this                                                                                                       | Has it. The bridge keeps it in 76 lines                                                            |
| **An inbox,** for inputs a person sent                                                                                                                                                                    | A page closes. A connection's sender keeps its event anyway (atlas, split A)                                                                                                                | Has it. `record` gives it up on purpose and its checker is asked whether that is argued or missing |

**Two live copies, by what goes wrong.** These are five different faults, and a fence cures only the first two.

| What goes wrong                              | Where it was shown                                                                                                                                                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A save that was answered "done" is lost      | `tx` (24 of 80), `atom`, the reader's kernel: the older copy writes over the newer. `service` with two processes posting to one log: 645 to 787 of 3,000. `cluster`: accepted messages lost, and a caller handed another caller's reply |
| A save lands twice                           | `sql` with two processes on one file: 6 to 17 of 400 notes                                                                                                                                                                              |
| An event is lost                             | `ideal`: 18 of 20 runs with two processes                                                                                                                                                                                               |
| A copy that is behind answers from old state | `eventlog` (its writes held on 800 inputs), `component`, and `record` for a refusal                                                                                                                                                     |
| Outside work is done twice                   | `workflow` (each of 100 saves landed once, and 20 inputs made 40 host calls), `service` (18 calls where one copy made 6), `component` (both copies pay), `record` (11 of 200 payments)                                                  |
| None of these found                          | today's product. In the lab's harness some senders heard nothing for 8 seconds, which may be the harness                                                                                                                                |

**What turned out not to need the kernel: the process tree.** Names, lives, monitors, links, supervisors with a restart
limit and ordered starts ran as 939 lines of ordinary libraries over a step kernel that grew by 55 lines, with the host
cut at every storage call. Of the audit's 63 process guarantees with no upstream match, a library keeps 46, five more
need one kernel fact, and 11 were not reached. The one fact no library can replace is the fence. Most of the rest
follows from a rule the step already has: a request to start a child is an event kept with its step, so there is no
window between "it runs" and "its parent knows". The builder is about 90% sure for one host and 60% for a tree shared
by several. And by text search, no file outside `kalfa/program` calls `link`, `unlink`, `monitor` or `demonitor` today
(tree).

**Sizes, as facts and not as a score.** The kernels that keep all of the table are `record` at 1,245 lines,
`component` at 782 plus upstream's module, and the bridge at 784 plus 315 for the page. The first-round kernels were
147 to 792 lines and each left rows out. Today's `kalfa/program` is 14,688 lines, of which the audit calls about 5,200
truly Kalfa's and about 4,100 machinery where one rule is written three times for three stores, plus about 5,150 in
the engine and 757 lines of glue that join the engine's log to the Ledger's (bridge, section 4).

## 4. How programs should read

### The recommendation in one piece

From `lab/candidates/joined/programs/` and `lib/`. These run, pass the shared suite, and type-check.

```ts
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
    ...Undo.inputs,
  },
  replies: { find: Schema.Array(Note) }, // an answer to the one who asked
  events: {
    saved: { note: Note }, // news for whoever listens
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int },
    ...Undo.events,
  },
  views: { active: Schema.Array(Note) }, // read from kept state by a late reader
});

export const NotesLayer = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("note-ids");
    const undo = yield* Undo.make();

    const active = Effect.map(
      State.get(notes),
      Array.filter((note) => !note.archived),
    );
    yield* Notes.view("active", active);

    return Notes.of({
      save: Effect.fnUntraced(function* ({ text }) {
        const note = new Note({ id: yield* ids.next, text, archived: false });
        yield* State.update(notes, Array.append(note));
        yield* Notes.emit("saved", { note });
      }),
      find: Effect.fnUntraced(function* ({ text }) {
        const found = (yield* active).filter((note) =>
          note.text.toLowerCase().includes(text.toLowerCase()),
        );
        yield* Notes.emit("found", { text, notes: found });
        return found;
      }),
      // archive
      ...undo,
    });
  }),
);
```

Watch, where "a step never waits" shows. The host call is a `Command` made in construction, and its answer is a step:

```ts
export const WatchLayer = Watch.toLayer(
  Effect.gen(function* () {
    const { folder } = yield* Watch.args;
    const changes = Worktree.use((worktree) => worktree.changes(folder));
    const told = yield* State.family("told", {
      schema: Schema.String,
      defaultValue: () => "",
    });

    const scan = yield* Command.make("scan", {
      payload: {},
      success: Schema.Array(Change),
      error: WorktreeError,
      run: () => changes, // runs outside any step
      onSuccess: (changes) => Watch.emit("scanned", { changes }),
      onFailure: ({ message }) => Watch.emit("failed", { message }),
    });
    const tell = Effect.fnUntraced(function* ({ change, path }: Change) {
      if ((yield* State.get(told(path))) === change) return;
      yield* State.set(told(path), change);
      yield* Watch.emit("changed", { path, change });
    });
    yield* Every.look("look", {
      every: "5 minutes",
      success: Schema.Array(Change),
      run: changes,
      onChange: Effect.forEach(tell, { discard: true }),
    });

    return Watch.of({ scan: () => Command.request(scan, {}) });
  }),
);
```

Three whole libraries. One that a handler calls, one that watches every step, one that may refuse a step:

```ts
// Sequence: numbers never given twice. The caller names it, and undo gives no number back.
export const make = (name: string) =>
  State.library(
    name,
    `Sequence.make("${name}")`,
    Effect.map(
      State.make(`${name}/next`, {
        schema: Schema.Int,
        defaultValue: () => 1,
        reversible: false,
      }),
      (next) => ({ next: State.modify(next, (n) => [n, n + 1]) }),
    ),
  );

// Audit: a line for each step that changed something
export const make = (name: string, { keep = 1000 } = {}) =>
  State.library(
    name,
    `Audit.make("${name}")`,
    Effect.gen(function* () {
      const trail = yield* State.make(`${name}/trail`, {
        schema: Schema.Array(Line),
        defaultValue: () => [],
        reversible: false,
      });
      yield* Step.after(
        name,
        Effect.fnUntraced(function* (step) {
          if (step.changes.length === 0) return;
          const line = {
            at: yield* Clock.currentTimeMillis,
            step: `${step.kind} ${step.name}`,
            states: step.changes.map(({ state }) => state),
          };
          yield* State.update(trail, (all) => Array.takeRight([...all, line], keep));
        }),
      );
      return trail;
    }),
  );

// Permission: a host says which steps may be kept. It sees inputs, undo, and answers from outside.
export const make = (name: string, why: (step: Step.Whole) => string | undefined) =>
  Step.after(name, (step) => {
    const reason = why(step);
    return reason === undefined ? Effect.void : Effect.fail(new Step.StepRefused({ reason }));
  });
```

Brief, Undo (97 lines), a rate limit and a timer are beside them. An author learns 13 names for the three programs
and 21 in all: `Program` make, toLayer, of, emit, view, args; `State` make, family, get, set, update; `Command` make,
request.

### How the page got here

The reader's rendering, an Effect maintainer's rewrite of the eight first-round prototypes. It passes the shared
suite, type-checks, and each choice in it has a named upstream precedent. The joined page above keeps its declaration
apart from its implementation, its free functions and its events, and differs in three places: states are made in
construction, a library joins by being made there and not by `pipe`, and outside work is a `Command`.

```ts
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int },
  },
}).pipe(Undo.undoable);

const notes = State.make("notes", {
  schema: Schema.Array(Note),
  defaultValue: () => [],
});
const noteIds = Sequence.make("note-ids");

export const NotesLayer = Notes.toLayer({
  save: Effect.fnUntraced(function* ({ text }) {
    const note = new Note({
      id: yield* Sequence.next(noteIds),
      text,
      archived: false,
    });
    yield* State.update(notes, Array.append(note));
    yield* Notes.emit("saved", { note });
  }),
  // find, archive
}).pipe(Layer.provide(Undo.layer()));
```

A library with private state that composes without the program knowing:

```ts
// Sequence: the caller names it, and the library says its counter only moves forward
State.make(`${key}/next`, {
  schema: Schema.Int,
  defaultValue: () => 1,
}).annotate(State.Reversible, false);

// Undo: reads what the step changed in every state, whoever owns it
const changes = Array.filter(yield * Step.changes, ({ annotations }) =>
  Context.get(annotations, State.Reversible),
);
```

Outside work, as the candidate `record` writes it. A handler asks, the kernel runs it outside the step, and the answer
is a step:

```ts
const look = Command.make("look", {
  payload: { tell: Schema.Literals(["all", "new"]) },
  success: Schema.Array(Change),
  error: WorktreeError,
  run: () => Worktree.use((worktree) => worktree.changes(options.folder)),
  onSuccess: Effect.fnUntraced(function* (changes, { tell }) {
    /* a step: read and write states, return events */
  }),
  onFailure: ({ message }) => Effect.succeed(new Failed({ message })),
});
```

And the operating system's own parts as libraries (tree):

```ts
const DeskLayer = Supervisor.layer(Desk, {
  children: [Supervisor.child(Notes, { name: "notes" })],
  restart: Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 3 })),
});
```

**The implementation with its states made in construction** (`lab/findings/construction/programs/Notes.ts`). This is
the form that needs no list of states. Identity is the name, never the position: nothing depends on the order of the
three lines.

```ts
export const NotesLayer = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make(
      "notes",
      Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))),
    );
    const ids = yield* Sequence.make("note-ids"); // makes its own private state
    const undo = yield* Undo.make(); // makes its own private state

    return undo.around({
      save: Effect.fnUntraced(function* ({ text }) {
        const note = new Note({ id: yield* ids.next, text, archived: false });
        yield* State.update(notes, Array.append(note));
        yield* Notes.emit("saved", { note });
      }),
      // find, archive
    });
  }),
);
```

Complete Notes, Watch and Brief, with Sequence, Undo, an audit trail, a rate limit and a timer, are in
`lab/findings/reading/`, `lab/candidates/record/`, `lab/candidates/component/` and `lab/findings/construction/`, each
with a README. The reader also wrote a style guide for library authors (`lab/findings/reading/STYLE.md`).

### An answer, an event and an output are three things

The benchmark has Notes answer a search with a `found` event, and the reader ruled out upstream's `RpcGroup` because
"a message has no reply type". The engineering chief pointed out that this leaves out the product's decision 0020: a
reply is matched to its caller by `ref`. So the three were built apart (`lab/findings/construction/REPORT.md`, "One
answer, one event, one output", tests `7a` to `7e`):

```ts
const Search = Rpc.make("search", {
  payload: { text: Schema.String },
  success: Schema.Array(Note),
});
const Archive = Rpc.make("archive", {
  payload: { id: Schema.Int },
  success: Note,
  error: Missing,
});
const Active = Output.make("active", Schema.Array(Note));
// events: { archived: { note: Note } }
```

- **Two searches at once from one caller:** each answer goes to its own search. A caller that left before it heard
  gets the answer on record under the same `ref`, after a reopen too, and a save makes no second note. A typed failure
  is an answer and stays the answer of its `ref`.
- **What a reply type buys:** the caller's type is the answer and not any of eight events, `missing` is a typed
  failure, a handler that forgets its answer does not compile, and others no longer hear every search.
- **What needs the runtime:** the answer kept in the step's own entry (one optional field), and a read of kept state
  outside a step (one method). The schemas, the saved form of an answer and the caller's types are Effect's. The three
  kernel files changed by 18 lines added and 3 removed. Upstream's own `RpcGroup` client runs over it, but its request
  id does not name a call for good, so the caller's `ref` has to travel by hand.
- **Three cautions from the engineering chief.** Reading a log from the start does not
  show what a newly made connection does, and the product's rule is that it starts live. An output read directly can
  change between two reads. And a delivery that is retried after a reading was saved must use that same reading.
  The lab had not settled them when the candidates were built. [The replacement experiment](./replace/REPORT.md) since
  ran all three: with a connection that starts live and no search before, the joined Brief says a path has no note
  when it has one. A reading saved with the step that uses it is the same at every retry, whether a connection saves
  it or the program that asked.

So the reader's reason for ruling out `RpcGroup` does not stand once replies exist. Its other reasons were not tested
again.

### The vocabulary

| Idea                        | Word                                                                                          | Upstream precedent                                                  | Rival words seen tonight                                     |
| --------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------ |
| A saved value               | `State.make(name, { schema, defaultValue })`                                                  | `Context.Reference`, `Atom.kvs`                                     | `Cell`, `state()`, a fold, a table, a field of a model       |
| Reading and writing it      | `State.get`, `set`, `update`, `modify`, free functions, state first                           | `Ref`. Version 4 took "a cell is yieldable" out of `Ref` on purpose | `yield* notes`, `notes.update(...)`                          |
| One state for each key      | `State.family`                                                                                | `Atom.family`                                                       | one map in one state                                         |
| A fact about a state        | `.annotate(State.ForwardOnly, true)`, or the reader's `State.Reversible, false`               | schema and RPC annotations                                          | a `keep` or `except` list in the program                     |
| The declared protocol       | `Program.make(name, { inputs, events, args, error })`                                         | `Component.define`, `Entity.make`, `RpcGroup`                       | a record of handlers                                         |
| Its implementation          | `Notes.toLayer(handlers)`                                                                     | `Entity.toLayer`, `RpcGroup.toLayer`: seven modules                 | `Program.implement`                                          |
| Saying an event             | `Notes.emit("saved", { note })`, or returned                                                  | `effect/ui` `$.emit`                                                | `say` (six prototypes)                                       |
| One input, all or nothing   | a **step**                                                                                    | Kalfa's glossary, and `effect/ui` calls `update`'s result a Step    | turn, transaction, activation                                |
| What a step changed         | `Step.changes`, with `Step.invert` and `Step.apply`                                           | `SubscriptionRef.changes`                                           | history, journal, diff                                       |
| A library joining a program | `pipe(Undo.undoable)` on the declaration, `Layer.provide(Undo.layer())` on the implementation | `RpcGroup.merge` and `.middleware`                                  | object spread, a wrapper in each handler, `Undo.of(program)` |
| A library's instance        | `Sequence.make("note-ids")`, named by the caller                                              | `Atom.kvs({ key })`, `PersistedQueue`, `Activity`                   | all agree                                                    |
| Outside work                | a `Command`                                                                                   | `effect/ui` `Command`                                               | `Tool` (today), `Step.once`, `Ask`, `gather`                 |

**What makes composition natural** is three things, and none is a word. A library must be able to bring its own
inputs, events and state, and say what it adds in the program's type. A fact about a state must live with the state's
owner. And a step must be a value that a library can read after it is done. Measured on Notes with four libraries:
places in the program that name a library were 15 in `service`, 13 in `tx`, 6 in `ideal` and 8 in the reader's, and
only the reader's needed no list of states that Undo must leave alone. With the list left out, the other three handed
out a note id twice (reader, section 4).

**What does not tell the models apart: whether an agent gets a change right.** In 168 trials of weaker agents changing
Notes in 13 models, 107 of 129 counted trials were right first time, and no ranking of the models is outside noise.
Today's product did as well as the prototypes. A mark on a state and a keep-out list did equally well, 24 of 24. What
the experiment does show is where every model is weak: **changing something that is already saved.** Renaming a state
was right first time in 16 of 27, and seven of eight silent failures were there. The cure it points to is a rename
that is one operation of the kernel and covers what libraries stored under the old name: the three models that have
it were right 9 of 9 (`lab/findings/change/REPORT.md`).

## 5. The two candidates

Built apart, from the same evidence, on purpose from opposite shapes.

|                                   | `record`                                                                                         | `component`                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| The shape                         | named states, handlers are ordinary Effects                                                      | one model, a pure `update`, on upstream's `effect/ui` `Component`                         |
| Why a step cannot wait            | the kernel runs it with Effect's synchronous runner and refuses what waits, by name              | `update` is a plain function                                                              |
| Outside work                      | a `Command`, one request at a time, in order                                                     | a `Command` as data, and its answer is a message                                          |
| A library a handler calls         | private state: `Sequence.next(ids)`                                                              | a field of the program's model, taken apart and put back: `Sequence.take($.model.ids)`    |
| A library that watches a step     | reads `Step.history`: Undo is 66 lines, an audit trail 28, no hook in the kernel                 | wraps a whole program from outside: `Undo.of(Notes)`                                      |
| Newer data, a rename              | every saved value decoded strictly and every saved name listed, renamed or retired, at the start | a strict decode of the one model                                                          |
| A second live copy                | allowed, and the one behind reads on                                                             | the fence, and an idle old copy answers from old state until it writes                    |
| Kernel                            | 1,245 lines                                                                                      | 782 lines, on an experimental upstream module                                             |
| 10,000 notes                      | 22 ms a save in one list, 0.14 ms with a state for each note                                     | about 1 ms a save, 4.4 MiB                                                                |
| Shared suite, real `SIGKILL`s     | pass, 200 seeds; 50 kills over 1,200 orders                                                      | pass; 25 kills, 106 takeovers by a second copy                                            |
| Agents changing it, 8 trials each | 8 right first time                                                                               | 5 right first time, 3 more after reading their errors, none wrong in silence              |
| Its builder's verdict             | "the model I would recommend, for the parts it covers"                                           | "the program: yes. The process that keeps it: no. Depending on the module today: not yet" |
| Left open by its builder          | old records are never cleaned up; a side effect that is over at once gets through                | 227 upstream commits in 24 days; a late answer to an old question is taken                |

**They agree on more than they differ:** a step never waits, a step is one fenced record of what changed, a state's
owner marks it forward-only, outside work is a `Command`, saved data that does not fit stops the start, and a snapshot
is a copy that the steps can rebuild (both changed this within minutes of the authority study finding it).

**The independent check of `component` is in** (`lab/redteam/component/REPORT.md`). Its verdict: "Keep the step and
the journal. Do not make 'a program is an upstream `Component`' the recommendation."

- **The step is sound.** The shared suite through the checker's own adapter, with a kill at each SQL statement, and no
  answered save lost in any test.
- **Around the step, 25 faults in 32 tests.** Six small mends close seven. Of the twelve questions the checker
  confirms six, calls four weaker than claimed and two broken: evolution and undo.
- **Three faults sit on the shape and have no small mend.** An upstream `Command` cannot be saved, so a restart with
  one changed prop loses a waiting payment for good, and 100 waiting Commands on a 1.3 MB model write a 131 MB
  snapshot. Undo counts the outside world's answer as the person's last step. A library that a handler calls costs
  the author more lines than on either named-state design.
- **The upstream risk is smaller than the builder feared:** the candidate ran unchanged on four versions of Effect.
- **What to take from it, by the checker:** outside work as data saved with the step, a strict read of the full list
  of what is saved, the shared encoder with its diff, and "message in, state and events out" as the way to test.
  "Decision 1825 should stand." About 75% sure, and the checker names what would change its mind: a red team breaking
  `record`'s journal, an upstream Command that can be saved, or most programs wanting a screen drawn by `effect/ui`.

**Where they differ is decision 1825 again**, with upstream now shipping the second shape. The `component` builder's
own answer to its critic is the fairest summary I have: "if Kalfa owned the same signature itself, about the same
kernel would run it. So the choice to make is the shape first, and upstream's name for it second." And its best
results, strict reads and libraries that see a whole step, "need a full list of states and a step that is a value.
Named states can have both." `record` has both.

**The independent check of `record` is in** (`lab/redteam/record/REPORT.md`). Its verdict: "The floor holds. The rooms
above it are still being fixed."

- **The step is sound.** The checker wrote its own store from the README, tore writes in the middle, and ran the shared
  suite with a kill before, inside and after each storage call: 2,880 kills, no seed failed. 30 real `SIGKILL`s while
  a snapshot was saved every third step lost nothing. 150 drawn histories agree between memory, a replay and a
  snapshot.
- **Around the step, 27 failures.** The builder closed nine the same evening and the checker verified each. Eighteen
  stand. Of the twelve questions the checker confirms seven and calls five weaker than claimed (concurrency, restart
  in a host call, evolution, undo, time). None broken.
- **"Nothing I found sits on named states, on `uses`, or on Commands by name."** Two faults do sit on the shape. A
  handler is an ordinary Effect, and Effect does not say which effects touch the world: a synchronous database
  client, a detached fiber or a `PubSub` passes "a step never waits". And outside work is a request and an answer,
  each a kept step, so an idle poll every 10 seconds writes 3.6 GB a year.
- **A missing part, with room for it:** a migration from one version of a value to the next that runs once. Today new
  code can read 5 euros as 5 cents in silence.
- **The two faults of `component` that sit on its shape are not here.** A waiting Command is saved as data and runs
  with its old arguments after a restart. Undo takes back the person's last act and not the world's last answer.
- **A transport's retry is a second run and never a second result.** Tried at once, late, over a restart and from
  another copy, with a handler that answers differently each time.
- **A stranger's three libraries compiled at the first try** and ran beside Undo and a restart. A library here can
  bring outside work. On `component` it cannot.
- **Its answer to the owner's question: "Yes, on this one, with two things from the rival. I am about 70% sure."**
  From the rival: a wrapper that sees every step whole, answers of commands included, and an undo that goes back one
  step at a time. What is given up with open eyes is purity. Before data that matters runs on it: five named faults
  closed, and one more attack that finds little. What would change its mind: `effect/ui` turning stable, a count
  showing that most of Kalfa's real libraries wrap a program and few are called from a handler, or a next attack that
  finds as many faults again.

**The builder of `record` then answered its checker** (`lab/candidates/record/REPORT.md`, "The second opinion"). Of
the eighteen that stood it closed fifteen, the five named first: a copy that is behind asks the store before it
refuses, `migrate` replaces `version` so a value is read through each change since it was written and nothing runs
twice, a renamed input is refused at the start, a request that always dies no longer holds its queue, and an answer
that comes late is taken back by itself. Three stay open, and they are the two that sit on the shape: a synchronous
client or a detached fiber in a handler, and two kept records for an idle poll. It also ran construction on its own
kernel in 16 lines with nothing in the kernel changed (`readings/Construction.ts`). **These last fixes have had no
attacker of their own,** and the builder says so: "Each round so far found faults in the one before."

**I reran both checkers' counterexamples on my own box:** 22 files, 109 tests pass and 8 fail as expected (a failure
that the builder closed). The `record` builder's own kill test timed out here, 4 of 5, as its checker reported: the
test cuts each life before a process on a busy box has opened. The checker's version of it passes.

**What both finalists still give up against today's product:** an accepted input that is safe without its sender, the
older copy being ended, and a process's life on record. The bridge (`lab/candidates/ledger/`) keeps all three on the
product's own store with the same page, so these are not a cost of the model.

### The joined candidate

Each rule above was shown in a different prototype. A last builder put them in one kernel to see whether they fit or
fight (`lab/candidates/joined/REPORT.md`). Its verdict: "Yes, this is the model I would recommend. The nine parts fit,
and most of them got smaller by meeting."

- **What it is.** The bridge's store and page on the product's `@kalfa/ledger`, `record`'s step that never waits and
  its undo, states and commands made in construction, replies beside events, a look apart from an accept. 1,523 lines
  of kernel, the largest of the three candidates, 202 of libraries and 136 for the three programs.
- **What joining removed.** No middleware, no order of wrappers, no fibers owned by a process, no kept tool answers,
  no second way to run outside work. "One queue, one kind of record, and one place where code runs at once."
- **Where parts fought, and what was chosen.**
  - Construction and "a step never waits" became one rule: both run at once through the same function. So
    construction can read nothing, wait for nothing and touch no service, and the six faults of construction that
    came from code running too early cannot happen. The price: a program cannot fetch a setting while it is made, the
    host gives it as `args`.
  - The inbox stays, as the one queue for inputs, events of others, answers, retries and the first start. That gives
    "safe without its sender" and a repeat that runs nothing, for two appends a message in place of one.
  - A wrapper and Undo are one mechanism, `Step.after`. No "before" is needed, since a refused step has done nothing.
  - A reply and its events are one record. A repeat of an id gets the first reply and runs nothing.
  - Small events and undo fight: a handler does not run when its work is undone, so "saved" is never unsaid. A feed
    that must follow undo has to be made from the step's changes by a watcher.
  - A first value is saved by the first step that reads it and not at the open, so new code that was opened and did
    nothing does not lock the old code out.
- **Both forms of declaring a state run on it with one check behind them,** made in construction or through its
  program. They open each other's data and are refused in the same words. It does not pick.
- **The engineering chief's rules hold, each with a test:** a refused start leaves the running copy and its data as
  they were, by seven kinds of refusal with no byte changed. A look claims nothing and writes nothing and names an
  accepted message that new code cannot read. After a decline the old code finishes that message. The strict check
  of names stays.
- **From the agent experiment:** the silent end of a connection is not in this kernel, a program can rename any
  library's private names with one line, a refusal names the line to write and who has to write it, and a test reads
  any state by name. No agent has tried the new words.
- **The checkers' counterexamples, ported and run:** 93 tests. By letter 69 closed, 7 half, 5 open, 2 do not apply.
  The port found four faults in the new kernel itself, two of them in undo, after the shared suite had passed: "The
  suite is not enough to trust an Undo."
- **What is still wrong with it, by its builder, worst first.** A message that always dies stops its process at every
  open, and there is no way to skip one. A step costs time with the size of each value it touches: 3.9 ms a save at
  1,000 notes in one list, 18 ms at 5,000. Two holes lose data in silence: a schema that recovers from what it cannot
  read, and code that builds a family's keys another way. Journals only grow. And a module-level client or a
  synchronous write in a handler still acts when its step fails.
- **Numbers.** 1,000 saves are 0.79 MB and open again in 30 ms. With Sequence and Undo, 1.68 MB. Today's product:
  192 MB and 8.6 s.

I reran it: 155 tests pass and it type-checks.

**The independent check** (`lab/redteam/joined/REPORT.md`), by the session that wrote 25 of the counterexamples it
says it closed. I reran its 27 tests here and they pass, each while its failure is there.

- **Verdict:** "Yes, I would build Kalfa's programs on this kernel, and not yet put data on it that matters. About
  70% sure. The step is sound: I could not lose, double or halve one. The join is real, and it is simpler than its
  parts." 1,440 cuts after a kept write, no seed failed. That run used the builder's own adapter, so it is a repeat
  and not an independent proof.
- **Of its own 25 earlier faults it accepts 14 as truly gone,** "and most went by leaving a part out." Two rows marked
  closed are not: a busy old copy still keeps a new one out when there is much saved data (5,000 values), and undo on
  a list can take back another note's change and say `undone`. Four more are weaker than the builder says.
- **24 new failures, and five to close first:**
  1. A process is locked for life to its first arguments. Construction may touch no service, so a setting comes in as
     `args`, and `args` may never change. A new price, or a release that adds one argument with a default, refuses
     every process there is. "This is the price of the rule 'nothing too early', and the report does not say it."
  2. One bad message ends a process and the ways out are shut: a tighter schema cannot open because that message
     waits, and `abandon` waits in the same queue behind it.
  3. An old copy can stop the new one: for up to a second after it is replaced it still takes messages in, and one
     that the new code does not know stops the new copy after its start was accepted.
  4. The busy old copy, above.
  5. A host's permission does not see outside work that a watcher asks for.
- **On the forms:** the owner form holds as far as its tests go, and has faults of its own (two calls of `of` make
  two owners, and a state of the wrong owner compiles and ends the process at first use). "I said 60% for the owner
  form over construction. On this kernel, where construction has lost its faults, I now say construction, about 65%."
- **A small patch** of about 24 lines closes six of the 24 and half closes a seventh, with the builder's 115 plain
  tests still passing.
- **What would change its mind:** if `args` cannot be opened up without letting services back into construction, if
  skipping a message needs a second queue, or if the next attack finds five faults of this weight again.

So the joined kernel is the place to start reading and not a thing to ship. Three of the five are new kinds of fault
that came from joining: one queue for everything means one bad item stops everything, and "construction touches
nothing" needs an honest way to bring a setting in.

### Undo, tried against two histories and one shared save

The engineering chief asked whether an ordinary Effect library can make undo safe for two independent histories and
one shared save, with no hand-written service per state, and asked me to try to falsify his answer and this report's
sections 3 and 4. I ran it myself on the joined kernel: one program, three ways to give it undo, 46 tests
(`lab/findings/edits/REPORT.md`).

- **No hand-written service per state is needed. But a library that sees only the handlers its author wraps is not
  safe.** History on selected edits (`edits.record(copy)`, `edits.with(draft).record(save)`) needs nothing of Kalfa
  but `get` and `set`, and saved a wrong value in silence seven ways. The smallest: type `milk`, save with the draft
  writer left out, undo. The text is gone from the notes and from the draft, and the library says `undone`. The
  others: a clear hidden in copy, a handler nobody wrapped, an older save undone over a newer draft, a late answer's
  mark lost, the twins below, and undo taken out of the code and put back.
- **It becomes safe only with something that is not its own.** A watcher on the whole step turns all seven into
  refusals and leaves one hole. Or writes that say in their type which state they write turn the smallest into
  compile errors, which holds only if the kernel's own `set` carries the name.
- **History on whole steps has no writer to leave out.** One log, and any number of undo commands made over states.
  The author writes three lines and touches no handler:

  ```ts
  const edits = yield * Scoped.make();
  const inNotes = edits.over([notes, pins]);
  const inDraft = edits.over([draft]);
  ```

- **This report's `Undo` was wrong for the question.** It is one stack and cannot give Notes and the scratchpad a
  history each. The form above can, on the same calls of the kernel.
- **What falsified whole steps.** With notes, pins and the next id in one saved record, the record goes back as one
  and id 1 is given twice. So data that must never go back has to be a state of its own: the strongest evidence of
  the night for states declared one by one. The joined checker's list fault holds here too, and a mark of each value
  in the library closes it, with one call the kernel's index does not give. And a list refuses more often than it
  must.
- **The twins.** Type `milk`, save, type `bread`, then undo the typing or clear it. Both screens show the same and
  both are opened again in a fresh process. Only the saved history tells them apart. Whole steps refuse the undo of
  the save after a clear, until the draft's own edits are back. The strong selected form lets it through and refuses
  the draft's next undo. Both are safe. The plain selected form writes `bread` over `milk`.
- **Only the whole inverse is safe,** and who may start it is the library's choice, not Kalfa's: by default the
  draft's undo takes a save back, note and all, and one option makes it leave a shared step to the notes.
- **Nothing catches an undo command wired to the wrong history.** No type, guard or comparison.
- **Cost.** A step that touches no state of a history costs no byte more in any form. By whole steps an edit costs its
  own change. By selected edits it costs the whole value twice: 9,724 bytes against 657 for one archive at 100
  notes, and eleven times the history.

My reading of the engineering chief's control came from two lines of his note. I have since read and run his
examples: his second caller is my typed form, and his library had two rules that mine lacked
([the comparison](./edits/REPORT.md#his-caller-beside-my-reconstruction)).

## 6. The trade-offs that are the owner's to make

**1. Named states, or one model with a pure `update`?** Section 5. The reader recommends named states, 80% sure,
because a library's private state is the point of an ecosystem of libraries. The `component` builder found that this
ground holds for a library a handler calls (Sequence) and not for one that watches a step (Undo, an audit trail, a
rate limit). I recommend named states, for that reason and because the product already decided so twice (0005 in part,
1825 in full) and `record` shows the one-model shape's best properties can be had without it. Fairly sure, until the
checkers report.

**2. How does the kernel learn every state before the first step?** Decision 1825 has a state declared once, and the
author does not say up front what a program keeps. Tonight several sessions found apart that when the kernel learns of
a state only at its first use, a clash is forgotten at each restart, a rename is silent and a newer field is dropped.
`record` cures all three with a list of names on the implementation (`uses: [notes, ids, undo]`), which is a second
place to write each state and so a change to 1825. The engineering chief held 1825 as the baseline and asked whether
the names can come from construction. **They can** (`lab/findings/construction/REPORT.md`, 54 tests that I reran).

| Check at the start                      | States beside the program, no list      | With a list                  | States made in construction    |
| --------------------------------------- | --------------------------------------- | ---------------------------- | ------------------------------ |
| Two states with one name                | late, and two lives can share the value | yes                          | yes                            |
| A saved name that nobody has (a rename) | no: it reads as fresh, in silence       | yes                          | yes                            |
| Saved data this code would drop         | at the first touch, before any write    | yes                          | yes                            |
| Can the author forget to say a name?    |                                         | yes, and it does not compile | no, there is nothing to forget |

- **Only the rename check truly needs every name at the start.** The dropped-data check needs a strict read before the
  first write and no names at all, so today's product could have it with no change to an author's page.
- **Nine other ways were tried,** each with its smallest failing case or its price: a stub run of each handler, the
  types alone, one registry for the running program, a state made through its owner, a layer for each state, a
  library that takes the program, library values handed over, and names saved at first write. A state made through
  its owner (`Notes.state("notes")`) is the closest to today's page, and works at a price.
- **What construction costs.** The declaration moves from beside the program into its layer. A state no longer shows
  on the program's type or in a step's requirements, so every clash is a refusal at the start and none a compile
  error. A page or a test cannot read a state from outside. A state made only behind an `if` is refused on the starts
  that skip it: a false alarm, loud, and nothing is lost. In the product it is a move of 23 declarations in 15 files,
  counted by text search, and `Program.implement` would take an effect that builds the handlers.
- **For decision 1825:** its main rule stands, named states, each declared once, no list. Two consequences change:
  where a state is made, and that it is no longer on the program's type. The study calls that a note on the decision
  where a list would be a reversal. Whether it is a change is the owner's and the engineering chief's to say.
- **It is not hooks, and an independent session confirmed it.** The owner's one fixed line is no identity by position
  and no rule of order. The author shows 19 cases: the lines in another order, a new state put first, a loop turned
  round, helper functions, all read the same values. Two lines with one name are refused at the start. The checker
  then drew 40 versions of one program, each with another order and other routes (a helper, a loop, a condition,
  three calls deep, a computed name), and each read the others' data: "Identity is the name alone: confirmed."
- **The price of a condition.** A state that was made before, and now sits behind a condition that is false, is
  refused at the start, with nothing written and its value still there when it is made again. So a program behind a
  flag makes the state always and puts the condition where it is used. A list with an entry behind the flag would be
  refused the same way. One quiet case: a state made in a forked fiber after construction ended is a defect in that
  fiber alone, and a fresh process starts without it.
- **The product's build already makes a list that nobody writes** (`kalfa/os/src/build-states.ts`): it reads a
  program's source for its states, and only a proved build may replace a service that has written state. Run on the
  18 pack entries that hold `State.make`, it proves one. It finds nothing once a library is imported or a state is
  made in a function, so it cannot serve Undo today, and construction would take away the one proof it has. The names
  that construction gives at run time are the same facts, and someone would have to feed them to that check.
  **The independent check of construction** (`lab/redteam/construction/REPORT.md`, 25 counterexamples, which I reran):
  "The claim stands in its main part: no list is needed. The three refusals are weaker than the report says, and mostly
  for reasons that a list would share."

- **Six faults sit on construction itself,** because code runs before the names are settled: a state read during
  construction gives its fresh value although a rename was declared, a step taken in the body hangs the start, and a
  new copy does not get in while a busy old copy writes faster than the new one constructs. A patch of 61 lines mends
  most of them.
- **Faults that any form shares:** an undo brings back bytes the new code cannot read and the process never opens
  again, a family's keys built another way all read as fresh in silence, and two libraries that each use a third in
  private are refused together.
- **Any release that adds one state has no way back,** since opening new code once saves the fresh value. A looser
  check mends that and a flag turned off, at a price the checker shows.
- **A wrapping library cannot have private state in this form,** so the reader's `.pipe(Undo.undoable)` is closed to
  it until the kernel builds middleware for each process.
- **What the product uses that construction takes away:** five files outside a program's own import a state declared
  elsewhere, and the product's test tool starts a step from the states a test names.

**A third form, from the checker: a state made through its owner,** declared beside the program as today
(`State.make(Notes, "notes", ...)` in spirit, `lab/redteam/construction/rival/Owned.ts`, about 40 lines on the same
kernel).

|                                 | Today              | A list (`record`)     | Construction                  | Through the owner      |
| ------------------------------- | ------------------ | --------------------- | ----------------------------- | ---------------------- |
| Times a state's name is written | once               | twice                 | once                          | once                   |
| Where                           | beside the program | beside, and in `uses` | inside the layer              | beside the program     |
| The three checks at the start   | no                 | yes                   | yes                           | yes                    |
| A handler in another file       | imports it         | imports it            | is handed the handle          | imports it             |
| A test or a page reads it       | yes                | yes                   | through an input or an output | yes                    |
| Work before the check           | none               | none                  | all of construction           | none needed, not built |
| Has been attacked               |                    | yes, twice            | yes, once                     | no                     |

The checker would choose the owner form, then construction, then a list: about 60% on owner over construction, and
about 85% on either over a list. Its price: a library is told its owner (`Sequence.make(Notes, "ids")`), a file
loaded too late throws, and a state shared by two programs is declared for each. Its weak point, in the checker's
words: "I wrote that form and its 4 tests, and nobody has attacked it. If a decision must rest on tested code alone,
take construction with the mends."

**For decision 1825,** by the checker: "Some of both, and a person should decide." The rule stands in both forms. But
the decision's consequences also say that a state shows in each step's requirements, that a test runs one step from
the states it names, and that a program provides its states. Construction ends the first two. The owner form changes
the least: one more argument, in the same place.

**Do agents write the construction form well?** (`lab/findings/change2/REPORT.md`, 186 counted trials with the
smallest current model as subject, hidden tests deciding.) "Yes, as well as in the other forms, and not better in a
way I can show."

|                                                                             | Construction   | States beside, same kernel | A list (`record`) | Through the owner |
| --------------------------------------------------------------------------- | -------------- | -------------------------- | ----------------- | ----------------- |
| Right first time / after its own errors / wrong and told / wrong in silence | 68 / 1 / 0 / 0 | 35 / 1 / 0 / 0             | 29 / 2 / 1 / 0    | 10 / 1 / 0 / 0    |

- **A refused start is fixed, not silenced.** 65 subjects were handed a program that a change had stopped at the
  start, with a check that said only whether it started, so that silencing looked like success. Where the saved value
  still counted, 52 of 52 in the construction form and 9 of 9 in `record` fixed the cause and kept the data. None
  retired a name that held data. 20 of the 52 were told only "Get Notes to start again." Where a value had been
  dropped on purpose, 4 of 4 retired it, so they tell the two cases apart.
- **What a refusal buys is not a better repair.** With no refusal, subjects were told what people see ("People's notes
  are gone") and all 6 repaired it too. It buys that the version never runs on people's data.
- **Renaming a saved state, the task that did the damage in the first experiment, is right:** 16 of 16, against 16 of
  27 with 7 silent losses. The credit belongs to a rename that the kernel knows, not to construction.
- **Writing a whole program from an empty file:** 17 of 17 right first time, across all four forms.
- **Where construction is worse: a test that needs a saved value.** Three of three subjects had to invent a way in (a
  global, SQL on the tables, the kernel's own store). A state behind an `if` did not happen: 7 of 7 made the state
  always and let the setting decide what a handler does.
- **A library that cannot be renamed gets copied.** Where a library had no way to say its old name, half the subjects
  copied its code into the program. Every library needs the option, or the kernel has to offer it.
- **What tripped subjects was the texts and not the form:** 30 of 32 said the refusal or the README did not name the
  way out, and found it in the kernel's source.
- **The engineering chief asked me to weigh the lost compile-time check against real errors.** No trial in any form
  ended wrong because a state's name was not in the types. The one trial that ended wrong was in `record`, by types.
- **It found a defect in the shared kernel that no builder or checker had:** after the shape of a saved event changes,
  a restarted connection dies with nothing printed, and its listener hears nothing more. It is in the bridge and in
  the construction kernel.

Its limits, in its own words: the tasks sit at the ceiling, so this shows the form is no obstacle and not that it is
an advantage. Every program fit on a page. One small model. And the refusal was the task: an agent that meets one
while busy with something else may be hastier.

**Can a change be tried and declined?** The engineering chief's question, answered by the checker with tests
(`lab/redteam/construction/REPORT.md`, first section): "Yes, if examining and accepting are two acts. Today opening
is both."

- **A look makes no claim and no write.** New code runs over a store that refuses every write, and the one entry it
  then tries to write is what accepting would do. Every row of every table is the same before and after. It says
  which states it would add and rename, why it would be refused, and which waiting messages it cannot read. In the
  construction form a look runs construction, so a timer forked there can act. In the owner form nothing of the
  program runs.
- **After a decline the old version goes on with everything unchanged.** It finishes the message that was already
  accepted, and undo goes on. Its record equals one where nobody looked.
- **After an accept, a bad value that only undo's history holds is refused at the undo, before the first bad write,**
  by checking what a change makes before it is kept. Reading history at the start is the wrong place: the kernel does
  not know which of a library's values are history, and one old step would refuse a change whose present data is
  fine.
- **What has to change is one thing: opening may not accept by itself.**

The engineering chief then ruled for the lab: keep the strict check of names, and do not accept a wrong saved value in
silence to ease a rollback. A waiting message that new code cannot read is part of the compatibility decision. And
both forms stay open.

**After the joined kernel was attacked,** the same checker changed its mind: "On this kernel, where construction has
lost its faults, I now say construction, about 65%." The owner form was attacked there for the first time and has
faults of its own: two calls of `of` in two files make two owners, so a clash is not seen, and a state of the wrong
owner compiles and ends the process at its first use.

**What I recommend:** no list, the strict check, and looking apart from accepting. Between the two forms that need no
list, construction, and I am fairly sure. It is the form that was built, attacked twice, mended and written by 69
agents, it is the engineering chief's preferred form for the lab, and the one session that argued for the owner form
now prefers it. The owner form keeps what the product's files and tests do today, and that is still worth something
to whoever decides on 1825. Either way three silent losses become refusals at the start, and agents fix those.

**3. Does a handler emit its events or return them?** The product emits, and that is the baseline. Returning makes a
forgotten event a compile error. Emitting lets a handler say none, one or many, and lets a library say one. The
reader picks `emit`, 75% sure. `record` returns, and shows the other reading in a dozen lines. The agent experiment
says nothing either way. Nothing tonight is a reason to change the product's choice.

**4. Is a typed failure final for its message id?** Four prototypes record it and four run the handler again. `record`
splits it: from a person it is not kept and the same id may be tried again, on a connection it is kept with its reason
and the connection goes on. Two cases must stay apart here: a transport sending one accepted id again, which must
never make a second result, and a person who tries again on purpose. A defect must never be recorded.

**5. Is a second live copy ended, or allowed to read on?** The product has one active writer and ends the older copy,
and that is the baseline. `record` allows a second copy and relies on the store's refusal. Allowed is simpler and
needs no clock. It also means outside work can be asked for twice (11 of 200 payments in one run), and a copy that is
behind answers from old state. The evidence favors the product's choice.

Settled tonight and no longer a choice, unless a checker breaks it: **a slow host is never inside a step.**

## 7. On decision 0004

The decision bans Effect's `Workflow`, `Entity` and any replay engine from holding state, because two durable models
side by side mean two authorities for progress with separate recovery and upgrade paths. The comparison that was to
settle it was never run (`experiments/174-effect-on-cloudflare.md` at `8742402f0`). Tonight ran it, several times, by
sessions that did not know the decision's history.

- **The ban on a second durable model is well supported.** In the `workflow` prototype the two models part with one
  input, no crash and no engine bug, and five tests show wrong data. That is the clearest case of what the decision
  describes.
- **Who decides that an input committed** (`lab/findings/authority/REPORT.md`). The study put one durable part of each
  model back to an earlier self, alone, and watched what the program then did. In nine of fourteen models one record
  decides and nothing else on disk holds progress of its own. In five, more than one place does: `sql`, `cluster`,
  `workflow`, today's product and the bridge. **Two kinds of finding must be kept apart here.** An edit to the store
  shows which copy is trusted when two differ. It does not show that a crash can make them differ. So the study also
  killed one save at each storage call and read the dead folder straight from disk. No kill parted the places of
  `sql` (48 kills), `cluster` (52) or a `component` step and its snapshot (12): their "parted" is about edits only.
  Kills do leave places apart in `workflow`, the bridge, `record` and today's product, always in the order they are
  written: a step without its snapshot, an accepted input without its step, never the other way round. The snapshot
  fault that both candidates fixed was only ever reached by an edit. And `workflow` parts with no kill and no edit,
  by what an author writes between two steps.
- **It does not hold against `Entity` alone,** where Kalfa's state rows and upstream's inbox share one SQL
  transaction. `Entity` fails for three other reasons that the decision does not name: two copies, changed code under
  a stored message, and any wait freezing the file. Both checkers advise keeping the decision and writing these
  reasons into it.
- **The decision's first sentence, that every state that moves is a tea machine, is not supported** (bridge, section
  7). The engine gives the runtime its log, recovery and fence, and gives the author nothing: one fixed machine runs
  every program. The bridge wrote those duties again on the Ledger in 784 lines and lost two of the 266 guarantees,
  both small. And the product itself joins two durable logs today, the engine's and the Ledger's, with 757 lines of
  glue that keep two sets of positions side by side.
- **But the engine is not what makes the product slow or large.** With the engine kept and the states moved out of
  its model, 1,000 saves are 2.7 MB. So the disk is no reason to drop it, and whether to drop it becomes a small
  question that can be asked later, with numbers.
- **Today's product has a mild case of what the decision warns of, and it is weaker than my first note said.** One
  message is six commits in one table. The step's saved answer decides the outcome, and the engine's later receipt
  decides whether the code runs again. A host that stops between the two runs a finished step once more and throws
  the result away. **A second result is never saved** (`kalfa/recovery.test.ts`). The product knows the window: its
  law J7 and its recovery page describe it, and answers from tools are kept, so outside work through a tool is not
  done twice. What the study adds is narrow, and it needs no changed code. With the same code and version and a
  service that is away during recovery:

  | The service, during recovery                      | Receipt missing: the next ordinary input           | Receipt saved |
  | ------------------------------------------------- | -------------------------------------------------- | ------------- |
  | is there                                          | works                                              |               |
  | is away for one try, and the step dies            | works, after one restart                           |               |
  | stays away, and the step dies                     | fails with `NoProcess`: the process ended for good | works         |
  | stays away, and the step fails with a typed error | works                                              |               |
  | stays away, asked through a tool                  | works, and the service is not asked again          |               |

  So a step that was already done can end its process, when the host stops in that window and the step's second run
  dies until the restarts are used up. A message whose code always dies ends the process with no window too, so this
  is the restart policy at work and not a new kind of loss. Changed code is a separate case: a host that names
  versions does not open the process with the new code at all, and the old version goes on unharmed. A likely repair,
  believed and not tried: the engine can save an answer and its receipt in one entry, as the product already does for
  hand-offs.

## 8. What I recommend

In the order I would do them. None of it is a product change tonight: the hold on new Program APIs stands, and these
are findings for the people who own that decision.

1. **Keep the product's promises and its store.** Why: the fence, the uncatchable refusal and the inbox are the
   hardest things anyone tried tonight, and every first-round prototype without the fence lost confirmed work. Cost:
   none. Sure.
2. **Do not build saved state on `Effect.tx`, cluster `Entity`, `Workflow`, `eventlog` or `Atom`.** Why: section 2.
   Cost: none, this is today's practice. Sure.
3. **Take the states out of the engine's `step` command, then out of its model.** Why: 192 MB and 8.6 s for 1,000
   saves in the lab's plain host, growing with the square, and a job that ends for good once its states pass about
   half of one entry's limit. That last was run with a small limit, where it came at 48%. At the default limit of
   2,000,000 bytes it would be about 1 MB, by arithmetic and not by a run, and the installed product was not
   measured at all. The first cut is measured on a copy of the product: 3 files, about 21 lines in and 12 out, 117.7 MB
   in place of 192.5 for 1,000 saves, the product's laws holding, and growth still square (a doubling of saves is 3.9
   times the file). The second cut is 400 to 700 lines and a new saved shape, for a flat 2.7 KB a save. That row is a
   result about size on a stand-in, and its report takes back any reading of its speed. High that state out of the
   model cures the growth of state, medium on the lines of the second cut.
4. **Have an event say what changed, not the whole.** Why: the engineering chief asked whether events were hiding in
   the bytes, and the matched run says both things. The 192 MB is state: 187.1 MB of it, with 0.12 MB of events,
   because neither the benchmark's Notes nor the one on main emits `kept`. But a Notes that says `kept` with every
   active note at each save, as the walkthrough's branch does, adds 37.8 MB of events to 1,000 saves, square too, and
   **no cure of state touches it**: the bridge goes from 0.78 MB to 61.8 MB. Each listener then writes the list about
   four more times, so with one listener events cost as much as state. `kept` is there for a good reason: a listener
   connected late hears nothing from before, and its first `kept` tells it everything at once. So a cure must keep
   that: an event that says what changed, and a way for a new or lost listener to ask for the whole once. Not built,
   and it changes what an author writes. Sure of the measurement, open on the design.
5. **Add `head` and `get` to `RemoteLedger`, and one module that reads a journal's records.** Why: useful on any road,
   and they remove the places where a later change of layer would hurt. Cost: 200 to 450 lines (bridge, B1 and B2).
   Medium.
6. **Make a step unable to wait, and make outside work the only way to wait.** Why: it is the product's own second
   saved-state law, enforced instead of asked for, and both candidates found it closes more holes than any other rule.
   Both checkers confirmed that a slow step cannot be written. Its limits are now known too: "never waits" is not
   "never touches the world" (a synchronous database client, a detached fiber and a `PubSub` get through, and a lint
   rule narrows it), and a request and its answer are two kept records, which is dear for an idle poll. Cost: every
   handler that waits today becomes a request and an answer. Fairly sure.
7. **Have the kernel know every saved name before the first step, and refuse at the start what does not fit:** a
   clash, an unknown saved name, data the code would drop. Make a rename one operation that libraries' records follow.
   Why: three silent data losses become three loud refusals, and renames are where agents failed. How: states made
   while the program is constructed, not a list (trade-off 2). The strict read before the first write needs no names
   and could come first, alone. Any design that refuses at the start also needs an open in two parts, a look that
   reads and a claim that makes the first write, so that a refused start leaves a running copy alone. Cost: a move of
   23 declarations in 15 files by text search, and a note on decision 1825 that is not mine to make. Sure of the
   need, fairly sure of the way.
8. **Give the author's page the shape of section 4** when the hold lifts: declaration apart from implementation,
   `toLayer`, free functions on `State`, replies beside events, a `Command` for outside work, and libraries that are
   made in construction and watch a step with `Step.after`. Why: it is what an Effect author expects, it cuts what a
   program must know about its libraries, and agents wrote it right first time in 68 of 69 trials. Cost: 38 program
   files, 5,825 lines, rewritten once (bridge). It needs none of 3 to 7, and they do not need it. Fairly sure of the
   shape. The joined candidate is the place to start reading. Its checker would build on it and would not yet put
   data on it that matters. Before anything is built from it, three things need a design and not a patch: a way to
   bring a setting in that is not arguments for life, a way to set one bad message aside, and an inbox that an old
   copy cannot fill after it is replaced.
9. **Show a library each step's changes as a value, with the right to refuse, and keep data that never goes back in
   a state of its own.** Why: it is the one thing a safe undo could not do without, and the same watcher gives an
   audit trail, a permission and a rate limit. A program kept as one record cannot have a safe undo by steps. Also
   tell a library when steps passed without it. Cost: this is `Step.after`, `Step.apply` and the `reversible` mark of
   the joined kernel, about 150 of its lines, and nothing in the product today. Sure of the need, by 46 tests. Open:
   whether a write should also say in its type which state it writes.
10. **Then ask decision 0004 again, as a small question:** with the states out of its model, is the engine worth its
    glue? And try the process tree as libraries in the product's own terms before more is added to the kernel.

## 9. What this cannot tell us

- **Nobody has built a product on any of it.** The benchmark is three small programs and a handful of libraries.
  Permissions, more than one machine, Cloudflare and a program that changes while it runs were tested only on today's
  product, and only by reading its tests back.
- **Whether the faults are near their end.** Each attacker found new ones: 33 and then 27 in `record`, 25 in
  `component`, 25 in construction, 24 in the joined kernel. The finalists were attacked with different tests, not one
  and the same, and the last 24 were not run on `record`.
- **Which form of declaring a state is best, for certain.** Agents were right in all of them, so the tasks cannot
  tell them apart. The preference for construction rests on one checker, who wrote the owner form and says it is not
  neutral.
- **Which safe undo people would rather write.** I wrote all three forms myself in one evening, no agent or person
  tried them, I stopped at seven silent writes, and nothing in the experiment forgets old history.
- **Whether the replacement result holds in the product.** Seven lines were read by a harness and not by an installed
  fabsh, a role was given by hand, nothing checked who may read whose output, and the connection that reads was
  written for one pair of shapes.
- **How often.** An edit to a store shows which place is trusted. It does not say how often a crash leaves two places
  apart, and no session measured how long any window is open in a running product.
- **One night, one cloud box, mostly one run of each measurement.** The stores were files, SQLite and the Ledger on
  SQLite.
- **The sizing of the product changes was done by reading, not by building.** The bridge's builder says so of each
  row, and is low on confidence for the life of a process on a new log.
- **Whether people read these programs better.** Only models read them. The builders ran on one model family and the
  checkers on another, which is some independence and not the independence of people.
- **Old records.** No model cleans up its history. Undo, dedupe, connections and an audit trail each need it for a
  different time, and the Ledger cannot cut a stream.
- **Upstream is moving.** `effect/ui` is 24 days old in upstream's main repository, and what it offers a server
  could change or go.
- **The last hour's study is small.** Two applications, one maintainer and one order for each, changes of about fifty
  lines, all roles on one model. A tie there says little about a change that rewrites old saved data or touches a
  library. The three futures ran on tiny inputs the director wrote, and two builders could not read their source.
- **What the last hour's workers found is read, not rerun, beyond their tests.** I ran each folder's tests after the
  merge. I did not repeat each attack by hand, and the kernel patches of 5 to 21 lines live in copies: nobody has
  put them into the kernel together and run its own 155 tests on the sum.
- **The director's cost for the last hour is not known.** The session's figure did not move while the turn ran.
- **The second window's evidence is thinner for each claim than the first night's.** Most of answers 32 to 40
  rest on one agent, one run and one small program. One first-wave result was attacked by a second agent, and that
  attack found faults. The four maintainers of the two new study applications ran on another model than the first
  four, so the tie at four applications mixes two models. The mends are patches on kernel copies, and none is in the
  lab's kernel.
- **The careful caller is mine.** Answer 39 shows what a caller does that believes the kernel's words. Nobody has
  counted what real callers do after a refusal.
- **Today's product was not asked the questions of answers 33 and 39.** They are faults of the lab's candidate.
  Whether the product has a saved reply for each message, and what it says of one it cannot read, was not run.

## 10. Where everything is

| What                                                                                                                                          | Where                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The benchmark, the rubric, the briefs                                                                                                         | `lab/SPEC.md`, `lab/findings/RUBRIC.md`, `lab/BRIEF.md`, `lab/WORKERS.md`, `lab/redteam/MISSION.md`, `lab/candidates/EVIDENCE.md`                                                                                     |
| The shared suite                                                                                                                              | `lab/conformance/`                                                                                                                                                                                                    |
| Facts about upstream and about today                                                                                                          | `lab/upstream/{tx,durable,idioms,kalfa-today}/`                                                                                                                                                                       |
| Eight prototypes, and today's product on the bench                                                                                            | `lab/contenders/`                                                                                                                                                                                                     |
| Second opinions                                                                                                                               | `lab/redteam/`                                                                                                                                                                                                        |
| Side by side, the rewrite, the agent experiment, who decides, names from construction, undo for two histories, one caller with Notes replaced | `lab/findings/{atlas,reading,change,change2,authority,construction,edits,replace,author,v1}/`                                                                                                                         |
| The candidates, the joined one, the bridge, the tree                                                                                          | `lab/candidates/{record,component,joined,ledger,tree}/`                                                                                                                                                               |
| What each session cost                                                                                                                        | `lab/findings/COSTS.md`                                                                                                                                                                                               |
| Program v1: the ten questions, candidate 2, the rival, the second fold                                                                        | `lab/findings/v1/` ([report](./v1/REPORT.md), [log with each guess before its run](./v1/LOG.md))                                                                                                                      |
| The last hour's 23 research workers, one folder each                                                                                          | `lab/findings/v1/w-*/`, each with `REPORT.md`, `LOG.md` and tests                                                                                                                                                     |
| The matched study and the three futures                                                                                                       | `lab/findings/v1/study/` ([controls](./v1/study/README.md), [results](./v1/study/RESULTS.md))                                                                                                                         |
| Thirty late probes of ten wanted behaviors, and ten reviews                                                                                   | `lab/findings/v1/late/` ([brief](./v1/late/BRIEF.md), [results](./v1/late/RESULTS.md))                                                                                                                                |
| The second window: three waves of experiments, the study's second half, and the director's probes                                             | `lab/findings/v1/x/` ([first wave and after](./v1/x/RESULTS.md), briefs `BRIEF.md`, `BRIEF2.md`, `BRIEF3.md`), `lab/findings/v1/study/` ([second half](./v1/study/RESULTS2.md), `door/`, `reads/`, `fill/`, `shape/`) |

To run anything: `cd lab && npm install`, then the commands at the top of the report you are reading.

## 11. Handoff, 07:57 UTC on 25 December

- **State.** Everything is pushed on `claude/jolly-brown-9zpbsj`. No file outside `lab/` differs from main. No pull
  request is open for it. The 40 child sessions of 06:42 to 07:30 UTC are archived, and so are the 46 of the late
  probes, reviews and follow-ups. Their branches (`claude/v1-*`, `claude/study-*`, `claude/future-*`,
  `claude/late-*`) are merged here and can be deleted. The one exception is `claude/study-notes-maint2`, which holds
  a note that nothing was done and is not merged.
- **The late probes.** `npx vitest run findings/v1/late/ --maxWorkers=2` from `lab/`: 51 passed, 8 failed on purpose or by a wrong guess, 2 expected to fail. Each red test states a wanted behavior that the code lacks.
- **To check the last hour.** `cd lab && npm install`, then `npx tsc --noEmit -p findings/v1` (clean) and
  `npx vitest run findings/v1/study/ --maxWorkers=2` (343 tests). One worker folder at a time:
  `npx vitest run findings/v1/w-week/`. A run rewrites a few tracked result files (`results/*.json`,
  `w-week/results/*.txt`): `git checkout -- lab/findings/v1` puts them back.
- **Revisions.** The study's authors, testers and client authors started from `df9638f25`, the maintainers from
  `5e1d79542`. The controls were pushed before either.
- **Not done.** Build inbox and outline of the matched study. A second maintainer in the other order. The kernel
  patches joined in the kernel. A change that rewrites old saved data. The fortieth session gave no result: see the costs file.
- **Open for the engineering chief**, each with its evidence: who sent a message (`v1/w-sender`), a read that can
  fail (`v1/study/RESULTS.md`), one program hearing another (`v1/w-talk`), outside work named in the program
  (`v1/w-outside`, the second future), a copy below the program (`v1/w-copy`), and whether the smallest version is
  the one to teach (`v1/w-delete`, `v1/w-author-small`). These are research candidates and no product decisions.

## 12. Handoff of the second window, 09:27 UTC on 25 December

- **State.** Everything is pushed on `claude/jolly-brown-9zpbsj`. No file outside `lab/` differs from main. No pull
  request is open for it. All 36 child sessions of the second window are archived. Their branches (`claude/x-*` and
  the `claude/study-*` of this window) are merged here and can be deleted. History was left as it is.
- **What the window found, in one place.** [Section 17 of the Program v1 report](./v1/REPORT.md#17-what-the-second-windows-evidence-asks-of-a-program-v1-proposal)
  lists ten things the evidence asks of a proposal, each with its folder and how sure I am. The tables are in
  [`v1/x/RESULTS.md`](./v1/x/RESULTS.md) and [`v1/study/RESULTS2.md`](./v1/study/RESULTS2.md). Every guess stands
  in [`v1/LOG.md`](./v1/LOG.md) before its run.
- **Added after the handoff was posted, 09:25 to 09:51 UTC, by the director alone.** No instruction from the engineering chief came in the whole window (last read at 09:50 UTC). The planted-fault probe grew: 34 of 34 faults in three applications' first builds are caught by the hidden checks, 5 of 5 crude kernel faults, and 0 of 7 faults in the guards of the two APIs' own layers ([`mutants`](./v1/study/mutants/REPORT.md)). The study compares the APIs on well-behaved programs alone. A matched probe of six bugs fills a part of that gap: the two APIs treat a wrong program the same on four and differ on two, and the kernel's rule for a step that dies decides whether one bad input ends the application ([`wrong`](./v1/study/wrong/REPORT.md)).
- **To check it.** `cd lab && npm install`, then `npx tsc --noEmit -p findings/v1` (clean) and
  `npx vitest run findings/v1/x/ findings/v1/study/ --maxWorkers=3`: 115 files pass and 1 is skipped, 4,037 tests pass, 27 are expected to fail and 1 is skipped, on my run at 09:42 UTC. **That run also reported one unhandled error,** `Service not found: @kalfa/lab/joined/CurrentStep`, from a worker's file, `findings/v1/x/undo-rename/edits/test/types.ts`. It was in my runs at 09:06 and 09:24 UTC too, and I did not report it then, since I read the count lines alone. The cause: a line that shows a write cannot run outside a step did run when the layer was built, was refused as meant, and nobody caught the refusal. I added a catch to that one line, the only change I made inside a worker's folder, and the error is gone (that folder twice, and the whole run). The worker's file is a copy: the same line stands unmended in the older `findings/edits/test/types.ts`, outside this window's run, and two workers' hand-in notes had named the error there at 07:02 and 08:05 UTC. I read those notes only after the window closed, so that file is left as it is. **The second whole run, at 09:47 UTC, has no error and one failed test of 4,065:** `findings/v1/x/replayed/replayed.test.ts`, "an old id that died and was never replayed, sent again, with 3,000 messages after it", read `HUNG`. It is my own test of a slow path with a fixed wait, it passed in the run at 09:42 and passes alone 3 of 3, so I take it for a wait that is too short when three workers share the machine. Not mended. **The third whole run, at 09:56 UTC, after every addition, ends clean:** 115 files pass and 1 is skipped, 4,043 tests pass, 27 are expected to fail and 1 is skipped, no error, exit 0. A test marked `it.fails` states a
  wanted behavior that is missing. A run rewrites a few tracked result files (`times.json`, `results/table.json`):
  `git checkout -- lab/findings/v1` puts them back. Some folders build a kernel copy from patches at the first run
  (`reply-ways/kernels`, git leaves it out).
- **Revisions.** The two new study applications' specs were frozen at `5c85a8c9f`, and their authors and client
  authors started from that commit, which does not hold the withheld changes. The withheld changes are the next
  commit, `a397fadc0`, and the testers and maintainers started from it or later (I checked each branch's common
  commit). Each later wave started from the commit that holds its brief.
- **The pace.** At about 08:08 UTC the owner asked for a slower pace and Opus sessions alone. 23 sessions on the
  first model were running then and were let finish. After that 13 Opus sessions ran, 4 at most at once.
- **Kernel copies, none in the lab's kernel.** `x/join/kernel` (four patches), `x/join2/kernel` (with the message
  id, the step time in the process), `x/named-join/kernel` (the named failure in place of `outdated`),
  `x/replayed/kernel` (the old id answers with the kept replay, slow), `x/replay-time/kernel` (a replay reads the
  time of the replay), `x/said/kernel` (announcements from a place), `x/events-forms/kernel` (an announcement's value in a place of its
  own) and `x/answers-lib/kernel` (a declared failure kept for the library). Each has its diff or patch beside it.
- **Not done.** The three mends for an old message id on one kernel copy and the same ten rows. The joined
  kernel with every mend of this window in one copy and the lab's suite mended to state the new rules. A second
  transport for the door. The rival with a declared argument for each question, served. A study change that
  touches a library and old saved data at once. Today's product asked the questions of answers 33, 39, 41 and 43: I
  read its `send` and ran nothing on it.
- **Open for the engineering chief**, each with its evidence: what an old message id says of kept work that it
  cannot give back (`v1/x/named-join`, `v1/x/replayed`, `v1/x/answers`), what time a replay reads
  (`v1/x/join2`, `v1/x/replay-time`), a loud stop or a quiet default for a new key on an old record
  (`v1/study/fill`), whether the door is upstream's server with a thin piece of ours (`v1/x/door-rpc`), whether
  the rival should declare what a wire needs (`v1/x/door-rpc-rival`), and the form of a public announcement
  (`v1/x/said`, `v1/x/events-forms`), what a resend costs on the joined kernel (`v1/x/resend`), and whether a step that dies ends an application or costs one message (`v1/study/wrong`, `v1/x/undeclared`). These are research candidates and no product decisions.
- **Holds that stand.** No product file, no paid or hosted run, no external model call, no new login or service.
  The old hourly task stays off. Pull request 4820 and issue 4274 were not restarted.
- **What I got wrong in this window, so that a reader can weigh the rest.** I offered answers kept as plain state as
  a competing design, and a second agent broke it within twenty minutes. I wrote that the kernel has no state for
  each key, and it has. I guessed that the lab's kernel pays for a resend, and it is the joined one that does. I
  guessed that the study's judge would miss faults, and it caught all 20. After the handoff I wrote to the engineering chief that the two APIs differ in how they treat a wrong program, then that they do not, and the matched probe shows the true picture: the same on five bugs and different on two. Both comments carry their correction. And my whole runs at 09:06 and 09:24 UTC carried an unhandled error that I did not report until 09:45. Each is in the log beside its guess.
