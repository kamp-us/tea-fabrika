# Guidelines study, steps 3 and 4: the running example and the principles (draft)

Area: fabsh's own view inside one pane (the room's log, the line you type, a question, a notice, a refusal, an
ended step, the process list, a typing or working sign). Written 2026-12-14. Every lean here is the designer's
and the owner has ruled none of it.

Sources: `step-1.md` in this folder (what is settled, 26 decided points), and the makers research
`.kalfa/research/fabsh-screen-makers.md` on branch `research/fabsh-screen-makers` at `7f34c35b8` (21 makers, read
whole).

## Step 3: the running example

Ticket 7's run in room `land-7`, started by Ada with `land --ticket 7 as t7`: the script `land.fab` (25 lines)
and its trace on branch `umut/prototype-program-entity` at `36f6ef706`, `kalfa/program/prototype/flow-run/`.

- On main: the rules (decisions 0122 to 0144) and the words (`kalfa/fabsh/GLOSSARY.md`). No flow code.
- Made up: ticket 7, the programs `build`, `ci`, `review`, `merge` (fakes), the people Ada and Noor, the agent
  `scout`.
- The trace is older than 0139, so its screen under today's rules has never been printed. Every design writes
  those lines by hand from 0139 to 0144.
- The skill asks for a real case from code on main. There is none for this area, and this is said on every page.

## Step 4: eight principles

Each has: where the example follows or breaks it, Linear as the builder, the Elm or OTP answer, accessibility,
a kind, and a lean.

### S1. Three levels, three looks

A question stops and asks. A notice tells and blocks nobody. A refusal is for one person. Each has its own mark
and its own word, so no two can be mistaken, with or without color.

- Makers: ARIA has `log`, `status`, `alert` and `alertdialog`. The FAA sorts every alert into warning, caution
  and advisory. Chat tools add the private message. systemd pairs each state's color with a shape.
- The example breaks it: trace lines 58, 975 and 1254 print a success, a refusal and an ended step all as
  `-> ?`.
- Linear as the builder: an agent's activity has five kinds (thought, elicitation, action, response, error) and
  each is drawn its own way. We differ: ours are a room's lines for many readers, not one agent's session.
- OTP: a message, an exit signal and a call's reply are three different things to a process.
- Accessibility: WCAG 1.4.1 (color is not the only cue), 4.1.3 (status messages). A burst of notices needs a
  real screen reader run.
- Kind: law (each kind of line carries a mark and a word).
- Lean, 85%. Doubt: four marks plus the sender's own mark may be too many signs per line.

### S2. A question is a named state with one place to answer, and it never takes focus

While a flow waits on a person, the room says so in words: what waits, since when, and who may answer. It is
answered where it was asked. Nothing opens and focus never moves.

- Makers: "The pipeline shows a status of blocked" (GitLab), `awaitingInput` (Linear), one answer is enough and
  a named set may give it (GitHub, Buildkite), a wait has a clock (Buildkite, WCAG 2.2.1).
- Settled already: a new question is a count in the top bar, the accent goes on at most one control and only
  while something waits on you, and questions a person owes are one queue (Approved pages).
- The example: `@reviewer: changes -> ?` after two fixes. The prototype says neither who may answer nor since
  when.
- Linear as the builder: a session in `awaitingInput`, shown in the Inbox. We differ: the answer is typed in the
  room, as an input to the flow.
- OTP: a process waiting in `receive` is healthy, and `waiting` is a state the list shows.
- Accessibility: WCAG 2.2.4 (interruptions can be put off), 4.1.3. A polite status, not an alert dialog, since
  focus does not move.
- Kind: law (no focus move, one accent, a count).
- Lean, 80%. Open for the owner: whether a flow's question is the same thing as the inbox's question.

### S3. A no stays with the line it answers, and it stays

A refusal sits right under the refused line, on its sender's screen only. It says which name failed and what
would work. It is still there after a reload.

- Makers: Discord and Slack make the refusal private by a flag. Slack's vanishes on reload, which NN/g's
  "preserve the user's input" argues against. NN/g: "offer constructive advice".
- Settled already: 0139 (to its sender alone, the room prints nothing, the log keeps it), 0143 (it says which
  name failed).
- The example breaks it: trace lines 972 to 975 print the refusal to the room.
- Linear as the builder: no answer, Linear has no refusal of a command.
- Elm: the refusal is one page's own memory, which `kalfa/program/src/ViewPage.ts` already keeps per page.
- Accessibility: WCAG 4.1.3 (the existence of errors), 3.3.1 and 3.3.3 (error is identified, a fix is
  suggested). Said once, politely, to its sender.
- Kind: law.
- Lean, 85%. Open: whether an accepted line is shown to everyone with its sender, and only a refused one stays
  private. Lean yes, 70%.

### S4. Quiet when fine: the log says what happened, once, and a state says what is true now

A line that works prints nothing of its own. Nothing is said twice. What is true now (who is here, what runs,
what waits) is somewhere a person can glance at without scrolling the log.

- Makers: the quiet, dark cockpit shows only what is abnormal. Apple: "avoid sending multiple notifications for
  the same thing". NN/g warns that a command line shows no state. The FAA puts advisory information "where the
  flightcrew is expected to periodically scan". The research's caution: with many agent steps, a dark screen can
  lie, so quiet needs a state that is always true.
- Settled already: nothing shows twice (Approved), a taken line prints nothing (decided), and the prototype
  verdict (9 lines became 3).
- The example follows it in the calm prototype. Where the state lives is what the designs differ on.
- Linear as the builder: the issue's fields are the state, the activity feed is the log.
- Elm: the state is the view of the model, the log is the list of messages.
- Accessibility: WCAG 2.2.2 (auto-updating content can be paused or hidden), 4.1.3.
- Kind: taste, with one law (no fact is printed twice).
- Lean, 80%.

### S5. A process has three names, and the list never lets two be mixed up

The list shows the name you type first, then the id that lasts, then which life it is on. Its state is one word
from a short fixed list, with a shape. It also says who started it.

- Makers: systemd (unit name, Main PID, invocation id), Temporal (Workflow Id, Run Id), GitHub (id, run number,
  run attempt). Erlang: "a Pid of a terminated process may be reused". State is a short list everywhere. No
  maker's list says who asked for the process.
- Settled already: name, id and pid (0140), flat `/proc` by id with the name as label (0123), the state is the
  runner's to know (0131), a process acts as its starter (0142).
- The example: `ps` in the calm prototype has no id or pid and a column named `by`.
- Linear as the builder: no answer, Linear lists no processes.
- OTP: observer lists name first, then pid, state and queue length.
- Accessibility: a real table with headers, tabular digits (Approved), state as a word.
- Kind: law.
- Lean, 80%. A life drawn as a count after the id (`m07.3`), as GitHub's run attempt: 65%. Open: whether a
  process that ended badly stays listed until someone looks (systemd keeps it, Erlang drops it).

### S6. A working or typing sign passes: it expires by itself, is never in the log, and does not move

A sign that someone is typing or working is words that go away. It is not an event and leaves no line.

- Makers: Discord's typing sign "expires after 10 seconds", Slack's agent status has a two minute timeout,
  Linear's is "replaced when the next activity arrives", Apple: "all progress indicators are transient".
- Settled already: an agent sends whole lines with no typing animation, and gets a presence label on what it is
  writing (Approved). Every animation has a still twin (Approved). The owner called a typing indicator a must.
- The example has no sign at all.
- Linear as the builder: an ephemeral activity under the session.
- Elm: a value in the view only, never in the model's history.
- Accessibility: WCAG 2.2.2 (moving content), 2.3.3 (motion from interaction). Typing says nothing to a screen
  reader (Approved).
- Kind: law (no log line, it expires).
- Lean, 75%, for still words for both a person and an agent, with a clock for an agent ("scout thinking, 12s"),
  as today's app does. Open for the owner: whether still words meet the must.

### S7. Who is behind a line is always said

Every line names its sender. When two are behind it, both are named, and an agent's name carries its mark.

- Makers: only Linear speaks to it: "the assignee remains responsible for the work, while the agent contributes
  on their behalf."
- Settled already: a message carries everyone behind it (0143), each line belongs to whoever sent it, and an
  agent has a mark and a name (Approved).
- The example: the prototype's message carried one sender.
- Linear as the builder: assignee and delegate shown together.
- OTP: no answer, a message carries no sender unless the sender puts one in.
- Accessibility: the names are text, and the mark has a text twin.
- Kind: law.
- Lean, 80%.

### S8. An ending is a state with a reason, and a restart is said

Ended well and ended badly differ by word and mark. The reason is kept and shown. A step that restarts says so,
once.

- Makers: Erlang: a process "always terminates with an exit reason". systemd has a special `failed` state and
  logs the cause. systemd and Temporal retry on their own and say so.
- Settled already: `ended` carries the exit reason and a gone step is never silent (0139), a flow gone for good
  takes its steps with it (0141), `released` is shown (0140).
- The example: trace line 1254 prints an ended step as a question.
- Linear as the builder: a session in `error`, with the error as an activity.
- OTP: an exit reason, and a supervisor's restart is a report.
- Accessibility: 1.4.1, 4.1.3.
- Kind: law for the ending, taste for how loud a restart is.
- Lean, 80% for the ending. A restart as one notice line: 60%, since a restart that only shows in a state can
  be missed.

## The owner's calls, not leans

1. The scope: fabsh's own view inside one pane, with "what a pane is for a room" and "is the state its own
   pane" as separate questions.
2. Whether still words meet "a typing indicator is a must" (S6).
3. The clash between `patterns/shared-panes.md` lines 43 to 46 (an agent may answer a question if granted) and
   0139 (never). The page needs a note.
4. Whether a flow's question and the inbox's question are one thing (S2).
