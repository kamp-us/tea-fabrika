# CI

Running builds of commits, and choosing which builds start first when there is not room for all of them. CI knows
commits, never change requests, incidents or tests.

## Language

**Build**:
One CI execution for one commit. CI does not know whether the commit is a change candidate, a patch set or main's
head; it knows only the commit.
_Avoid_: run, workflow run, pipeline, CI run

**Job**:
One piece of a build that passes or fails on its own. Which jobs a build has is a setting, or the asker's choice.
_Avoid_: leg, shard, step, check

**Build request**:
An ask for one build: one commit and one priority class, and the jobs to run when the asker picks them. Every build
starts from one. A build the host starts by itself, such as on a push to main, is turned into a build request whose
class comes from triage, unless triage answers not needed.
_Avoid_: trigger, event, dispatch

**Request id**:
The asker's own name for one build request. Asking again with the same request id gives the same build; a new
request id is a new build.
_Avoid_: build key, idempotency key, token

**Passed**:
The build ended and every job that counts passed. Which jobs count is a setting.
_Avoid_: green, success, ok

**Failed**:
The build ended and a job that counts failed, or ran past its time limit.
_Avoid_: red, failure, broken

**Canceled**:
The build was stopped because something chose to stop it: its asker, a person, a preempt, the floor, or triage. A canceled
build keeps which one stopped it, and CI does not start it again. Running past a time limit is failed, never canceled.
_Avoid_: aborted, killed, cut off, timed out

**Verdict**:
A build's answer: passed or failed. A canceled build, or one still going, has no verdict, and never counts as either.
_Avoid_: status, result, conclusion, outcome

**Nothing counts**:
A build request that names only jobs that do not count. CI refuses it before the build exists, since such a build
could never pass or fail. This is a call taken for now, and the owner may overturn it for letting the build run and
answering failed.
_Avoid_: empty build, no-op build

**Ending**:
How a build is over: passed, failed or canceled. An ending never changes.
_Avoid_: result, conclusion, final status

**Ending number**:
An ending's place among one repository's endings, counting up from 1 with no gaps. A reader saves the last one it read
and asks for the endings after it.
_Avoid_: offset, cursor, sequence, revision (the Ledger's word, which counts every entry)

**Canceler**:
What stopped a canceled build: a person, and with later tickets the asker, a preempt, the floor or triage. The asker is
the canceler once it is gone for good: CI then cancels its build, and keeps the build across the asker's crash and
restart. Today CI sends no cancel of its own, so a cancel the host reports is a person's. A person's cancel may carry the
host account the host confirms, and carries none when the host cannot say.
_Avoid_: by, canceled by, source; actor, which is anything `@` reaches (fabsh)

**Watch**:
Following a read: its answer now, then each answer that differs from the last.
_Avoid_: subscribe, poll, listen, stream (as the word)

**Place**:
Where a build stands among all the builds the host heard of. The host gives it when CI tells it of the ask, and it never
changes. The build of a commit with the highest place is its newest, whatever started or ended first.
_Avoid_: position (of a row in the host's file), rank (of a priority class), sequence

**New build**:
Running the same commit again makes a new build; it never adds an attempt to the old one. Both builds stay on record,
each with its own ending.
_Avoid_: retry, attempt, rerun

### Choosing what starts first

**Priority class**:
The rank a build request carries, such as fix, main or normal. The asker picks the class; CI's setting ranks the
classes, and a higher class starts first. A build's class never changes; to change it, the asker cancels the build
and asks again.
_Avoid_: priority level, lane, urgency

**Triage**:
Answering a build the host started by itself: it gets a priority class, or it is not needed. Every triage rule is
asked. Any not needed wins; otherwise the highest class a rule gave; otherwise a setting answers.
_Avoid_: classifier, class rule

**Triage rule**:
One answer to triage that an app adds, such as a fix's build gets the fix class. A rule answers a class, not
needed, or nothing. The order the rules are listed in means nothing, and a rule that cannot read its facts answers
nothing.
_Avoid_: triager, classifier, handler

**Not needed**:
Triage's answer for a build whose commit already has its verdict, such as the build a host starts when a landed
change request's branch is moved. CI cancels the build on arrival, with triage as what stopped it and the rule's
reason kept. The answer is for the push, so the host running that build again is canceled again; a build request
is never triaged.
_Avoid_: skipped, duplicate, wasted, ignored

**Slot**:
Room for one build to run. How many slots there are is a setting. A build the host started by itself runs and is
counted even when no slot is free.
_Avoid_: runner, worker, concurrency

**Seating**:
A waiting build takes a free slot and starts; CI seats it. A waiting build of a higher class is seated before one of a
lower class.
_Avoid_: admission, admit (the Ledger's word), queue, schedule, enqueue

**Preempt**:
A waiting build of a higher class cancels a running build of a lower class to take its slot. Whether a class may
preempt is a setting.
_Avoid_: kill, abort, bump

**Floor**:
A priority class the app sets and lifts. While it is set, no build below it is seated, and setting it cancels every
waiting and running build below it.
_Avoid_: freeze, flush, drain, hold, cancel below a class

### What CI keeps

**Fact**:
One thing that happened to a build, as CI keeps it, each one Ledger entry: a build request came, a build was seated,
the host said a build ended, a build was canceled.
_Avoid_: event, record, entry (the Ledger's word for where it is kept)

**Build id**:
CI's own name for one build, built from its request id, by which the host finds or starts it. It names one build only
inside one host.
_Avoid_: run id, build key, job id

**Build host**:
What runs builds for one repository: it finds or starts a build by its build id, ends it, and says how it stands. Two
repositories never share one.
_Avoid_: runner, provider, backend, CI vendor

**Unrecorded build**:
A host build of a commit that no fact on CI's record names. CI never says a commit is unchecked while the host holds
one.
_Avoid_: orphan, stray (a build whose asker is gone), lost build, foreign build

**CI's branch**:
The branch the GitHub host makes at a build's commit so GitHub starts the build, named from the build id and deleted
after the build ends.
_Avoid_: build branch, temp branch, trigger ref

**No branch**:
CI's answer to a build request of a commit the host knows and found on no branch or candidate ref of the repository: no build is made and
nothing is kept.
_Avoid_: failed build, unknown commit (the host does not know that one)

**First run**:
The first run GitHub made on CI's branch. It is the build. A later run on that name says nothing.
_Avoid_: latest run, attempt (the same run again)

**Ordinary run**:
A run the repository started by itself on a commit, by a push or its merge queue, and not on CI's branch.
_Avoid_: real run, external run, foreign build

**Look-back**:
How far before the time asked about the GitHub host reads runs when it lists what changed, so a run started earlier and
still changing is not missed.
_Avoid_: window, grace, buffer

**Host build**:
What the host says about one build now. A build can wait at a host gate or in the host's own queue, run, end with each job's verdict, or be
canceled. A build CI already admitted keeps its slot while it waits. A host-started build can wait there
before admission. A running build carries the time it started, which
does not move while it runs.
_Avoid_: run, workflow run, host status, queued (for a hold at the host), last seen, updated time (for a running build's time)

**Job verdict**:
Whether one job passed or failed. Only the jobs that count decide the build's verdict.
_Avoid_: job result, job status, conclusion

**Job notes**:
The short lines a host pins to one job, each with a file, a line and a message. A failed build's why is made from them,
or from the log tail when the host pins none.
_Avoid_: annotations, problems, diagnostics

**Job runner**:
What gives each job of a local build a place of its own, starts it there, and says later how it ended. The installed one
makes a container for each job.
_Avoid_: executor, worker, agent

**Build note**:
Why a running build does not go on: a job could not start yet, has no command or was killed by a signal, or nobody can say
how it stands or ended. A build that goes on has none, and it is never a verdict.
_Avoid_: warning, reason, error

**Log tail**:
The last part of what one job printed, both outputs together, that the host keeps when the job ends. A
name in code may say log alone, as `logs` and `ci.local.log-bytes` do, since the host keeps no whole one.
_Avoid_: output, excerpt

**Report**:
What the host said of each job of one build when it ended: each job's name with its job verdict. CI keeps the whole
report, and only the jobs that count decide the build's verdict.
_Avoid_: results, summary, check runs

**Work**:
What CI must ask of the host after a fact is kept, such as starting a build.
_Avoid_: command, effect, action, task

**Catch-up**:
What CI does when it starts, and again after it lost the host's changes: it asks the host what changed since the
oldest running build was seated, starts each running build the host does not have, and keeps each ending it missed.
_Avoid_: resync, reconcile, backfill, replay (the Ledger's word for reading a stream again)

**Copy**:
One running CI for a repository. Two copies keep their facts on the same Ledger stream, and the expected revision on
each seat puts them in order, so they never both fill the last slot.
_Avoid_: instance, replica, node, worker, leader
