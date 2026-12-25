---
summary: How fabsh draws a room inside one pane, from the log, the prompt and a waiting question to refusals, endings, the process list, colors and completion.
---

**Approved 2026-12-18.**

How fabsh, the shell of kalfa, draws a room inside one pane: the room's log, the line you type, a question that waits on
you, a notice, a refusal, a step that ended, the process list, a sign that someone is working, colors, and completion
at the prompt. This page covers what is inside the pane, not the window's chassis around it. The board of what is true
now is a program of its own and is not on this page. fabsh's language, its words and its lines are on
[fabsh](./fabsh.md). fabsh is the first shell, not the only one: another shell or program may draw the same room in its
own way.

The makers' reading, one question per file:
[the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md),
[how text rooms stay calm](https://github.com/kamp-us/tea-fabrika/blob/61e19a9fd7a27a1ca6f70c51783da3690b582b9a/.kalfa/research/text-rooms.md),
[what each generation of text screens invented](https://github.com/kamp-us/tea-fabrika/blob/4405092b8da08e5615108134a886e3974f63ed6f/.kalfa/research/text-screen-primitives.md),
[terminals with blocks](https://github.com/kamp-us/tea-fabrika/blob/f6e744d33b7d0d18b8f36497d5afd9abfaa13013/.kalfa/research/terminal-blocks-and-libghostty.md),
[color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)
and [completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md).

```text
the room land-7 on ada's screen, from the terminal try (some rows left out; the flows are made up)
01:10  ada      >  land --ticket 7 --builder @forge --reviewer @scout as t7
01:44  t7       ·  ci: failed footer.spec.ts:41, back to builder
01:52  t7       ·  ci: running, try 2
01:58  t7       ·  ci: passed
01:58  noor     #  @scout is the footer fix in c11?
01:59  scout    #  @noor yes, c11 line 41. reviewing it now
02:14  t7       ·  reviewer: done, 2 notes
02:14  t7       ?  ada or noor: fix the 2 notes, or land as is?
02:15  noor     >  land --ticket 8 as t8
02:20  t8       ·  builder: running
02:31  t8       ?  ada: budget is at $20. raise it, or stop?
03:13  ada      >  log t7
03:13  to you   ·  a name carries @. did you mean: log @t7
? <tab> @t7 fix   noor may too   waiting 59m
?       @t8 raise   only you may   waiting 42m
land-7>
```

Ada and noor are people. scout and forge are agents. t7, t8 and t9 are flows, one for each ticket. Two questions wait
on ada in the rows above her prompt. Tab on the empty prompt fills `@t7 fix`, the answer to the top one, and a second
Tab fills `@t8 raise`.

## S1: for the first run, the pane is an old school terminal

- **Means:** For the first run, fabsh's pane is one fixed-width font, one size and one row height. Time, name and a
  one-character sign sit in columns, and the text follows. The font and its size come from the person's own config and
  the fonts on their computer; with nothing set, the system's fixed-width font. No font ships with fabsh. The prompt is
  a prompt, never a message box. It names the pane's room, as in `land-7>`. A row that takes more than one line sets its
  further lines in under its text, with a bar under the sign. When the time, the names and the sign take over half the
  window, the bar stands in the third column instead. On a terminal whose width is known, no line of a message starts at
  the left edge when it is printed ([the owner's choice](https://github.com/kamp-us/tea-fabrika/issues/4788#issuecomment-8021962494)).

  ```text
  21:19  ada + scout  #  Here is the change:
                      │  find: ({ text }) => {
                      │    const words = text.split(" ");
                      │  }
  21:21  noor     #  wait, I have not looked yet
  ```

- **Why:** the UNIX paper says the shell "indicates its readiness to accept another command by typing a prompt
  character"
  ([what each generation of text screens invented](https://github.com/kamp-us/tea-fabrika/blob/4405092b8da08e5615108134a886e3974f63ed6f/.kalfa/research/text-screen-primitives.md)).
- **Example:** every row of the running example puts its time, its name and its sign in the same cells, and the
  prompt waits at the foot. The case that breaks it: a line of wide characters, each two cells, drew the waiting row
  more than once in the try, because the try counted characters and not cells.
- **Linear:** No Linear answer: Linear has no shell, and its views use a sans. We differ because fabsh is a shell and
  has to feel like one.
- **Elm or OTP:** the view is a pure function of the model, as in Elm. We leave Elm at the font: the person's terminal
  picks it, not the program.
- **WCAG:** 1.4.4 Resize Text and 1.4.12 Text Spacing rest on the person's own font and size. 1.4.10 Reflow: the
  room wraps a row at the window's width when it prints it. A printed row is not drawn again (S2), so a window made
  narrower later is not covered: the terminal wraps its rows again in its own way. Look-back and a room that is opened
  again lay every row out at the new width. One VoiceOver run in Apple's Terminal, a stock terminal
  and not fabrika's own pane, read the try's rows as text. Every "VoiceOver run" on this page is that one run. Needs a
  run in fabrika's own pane, which is drawn another way.

## S2: plain lines are the floor, and a printed row never changes

- **Means:** A row of the log prints once and never changes. Only the bottom rows change: the waiting questions and the
  prompt. So any terminal, any log and any ssh session can hold fabsh. In the first run every step of a flow prints as
  its own row, and nothing is folded. A fold that hides earlier steps also hides a failed one, so a fold may come back
  later only in a form that never hides a failure. For the first run, look-back is the full-screen view of the same
  room, and the history above the bottom rows is untouched after it. In the try, PgUp opens it, the arrows move and `q`
  goes back.
- **Why:** Ink's Static part "permanently renders its output above everything else", for things "that don't change
  after they're rendered"; tmux enters copy mode "to copy text or view the history"
  ([terminals with blocks](https://github.com/kamp-us/tea-fabrika/blob/f6e744d33b7d0d18b8f36497d5afd9abfaa13013/.kalfa/research/terminal-blocks-and-libghostty.md)).
- **Example:** t7 prints ten rows before its first question, among them
  `01:44 t7 · ci: failed footer.spec.ts:41, back to builder`, and none changes after it prints. When t7 and t8 work at
  the same time, their steps print in turns, in time order, each with its name. The case that broke the older form: the
  steps folded into `01:58 t7 · ci: passed +7 earlier`, and the failure at 01:44 was on no printed row. With two flows
  in turns the fold also came apart: 19 steps still took 14 rows, some with `+1 earlier` and some without. An earlier
  try repainted a flow's row wherever it stood, and a row stamped 02:14 sat above a row stamped 01:58.
- **Linear:** No Linear answer: Linear's views are web pages that may redraw any part. We differ because a printed
  terminal row cannot be redrawn.
- **Elm or OTP:** the room is an append-only list of events, as Elm's messages are, and each printed row is one of them.
  We leave Elm where a printed row is output the model no longer owns.
- **WCAG:** 2.2.2 Pause, Stop, Hide: no row of the log moves after it prints, and look-back holds still. In the
  VoiceOver run, arriving rows were spoken only as the part of the screen that changed, often cut in the middle of a
  word, such as "aise only you may waiting 5m". Needs a run in fabrika's own pane.

## S3: view source

- **Means:** What fabsh shows is text a person could have typed or can copy, and a flow shows its steps. A typed line
  shows as it was typed. `log @t7` prints the flow's rows again, together, below, and changes nothing above. Text that a
  terminal copies from a row of several lines has the bar in it, and a break wherever the room wrapped. In look-back, `w`
  marks the whole row that is selected, a message without the `#` of the prompt, and `c` copies what is marked, as it
  was sent. The copy goes through the terminal, and fabsh cannot see if the terminal took it. Text export is for reading:
  it gives each row one line, so a line break in a message is `\u000a` there. JSON Lines keep the text for tools. A line
  break is the only control character that is not shown as a code, so code that is set in by tabs shows `\u0009` for
  each tab. A terminal set to draw ambiguous signs two cells wide can cut the end of a full line; `c` still copies the
  whole text.
- **Why:** Oberon's authors: "One simply doesn't type commands! They are usually visible somewhere already."
  ([what each generation of text screens invented](https://github.com/kamp-us/tea-fabrika/blob/4405092b8da08e5615108134a886e3974f63ed6f/.kalfa/research/text-screen-primitives.md)).
- **Example:** the room shows ada's `land --ticket 7 --builder @forge --reviewer @scout as t7` as she typed it, so
  anyone can copy it and run it again. When t7's steps sit between other rows, `log @t7` prints them together, among
  them `builder: done, pushed c10` and CI's first failure. The case that breaks it: the try's `log` picks rows by how
  loud they were, so after ada's answer it left out the answer and the merge.
- **Linear:** No Linear answer: in Linear an act is a click, so there is no typed line to show again.
- **Elm or OTP:** Elm's debugger lists every message a program got, in order; `log` is that list for one flow.
- **WCAG:** 1.3.1 Info and Relationships: the sign and the name are text, not drawing. Needs a run in fabrika's own
  pane.

## S4: quiet when fine

- **Means:** A line that is taken prints nothing of its own; what it starts says what happened. Each thing is said
  once. A run number shows only on a line that was run again, never on every line.
  The one exception: a taken `summon agent` line answers that the agent runs, to the person who typed it alone
  ([the owner's answer](https://github.com/kamp-us/tea-fabrika/issues/4387#issuecomment-7969651577)).
- **Why:** Apple: "Avoid sending multiple notifications for the same thing"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** ada sends `@t7 fix`. Her line shows, and nothing says it was taken. Then t7 speaks, a row for each step,
  from `03:15 t7 · builder: running, fix 2` to `03:23 t7 · merger: merged c12 as 4f2a91c`. The repeat: noor asks
  `@scout how is t9?` at 02:41 and again at 03:06. Both rows print with no count. A count across the whole room would
  also tell a reader that a line hidden from them exists.
- **Linear:** an issue's fields are its state, and its activity is the log.
- **Elm or OTP:** an Elm view shows the model; a message that changes nothing draws nothing new.
- **WCAG:** 4.1.3 Status Messages: a line that was taken needs no status of its own. Needs a run with a screen reader:
  whether silence after Enter reads as taken or as lost.

## S5: a line is as loud as it concerns you

- **Means:** Every line has a loudness, worked out for each reader: a hum (a flow's step, printed quiet), a say (talk
  and typed lines), a tell (told to you alone, with `to you` where a name would stand) and a call (a question that waits
  on you). The room keeps every line for everyone allowed to see it; only how loud a line is differs by reader. Nothing
  is rewritten for anyone.
- **Why:** WeeChat: "Four levels are possible in messages displayed in buffers, from lower to higher:"
  ([how text rooms stay calm](https://github.com/kamp-us/tea-fabrika/blob/61e19a9fd7a27a1ca6f70c51783da3690b582b9a/.kalfa/research/text-rooms.md)).
- **Example:** `02:31 t8 ? ada: budget is at $20. raise it, or stop?` is a call on ada's screen, with its row above
  her prompt. On noor's screen the same row is a plain say, since she may not answer it, though she started t8. That
  view is drawn here, not captured: the try has one reader.
- **Linear:** Linear's Inbox keeps "notifications that need your attention" apart from other updates. We do that for
  each row in one shared room.
- **Elm or OTP:** a row's loudness is a pure function of the row and the reader, as an Elm view is of its model.
- **WCAG:** 4.1.3 Status Messages. One proposal is that a line is told to a screen reader as loud as it is drawn, and
  that each person can change that default. In the VoiceOver run, the terminal spoke a flow's step and a question
  alike, as whatever part of the screen changed. Needs a run in fabrika's own pane.

## S6: four kinds of line, and only a question waits

- **Means:** A question waits for a person, and it is the only row with the `?` sign. A talk row shows the `#` sign, as
  it was typed. A notice is a plain row that blocks no one. A refusal is told only to whoever sent the line (S8). A step
  that ended says so and why (S9). A notice, a flow's step and a refusal can share the `·` sign; the name column
  (`to you` for a refusal) and the words tell them apart, so none passes for another with color off.
- **Why:** ARIA's `status` role is "advisory information for the user but is not important enough to justify an
  alert"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** `02:14 t7 ? ada or noor: fix the 2 notes, or land as is?` waits; `01:58 t7 · ci: passed`
  does not. Noor's talk row `@scout is the footer fix in c11?` ends in a question mark and waits on no one: its sign is
  `#`. The case that broke the rule: an earlier run printed `@t7: done -> ?` and `@builder: ended -> ?`, a success and
  a gone step in the same shape as a question
  ([3606](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060)).
- **Linear:** an agent's activity has five kinds (thought, elicitation, action, response, error), each drawn its own
  way. Ours are the rows of one room, read by many people.
- **Elm or OTP:** to an OTP process, a message, an exit signal and a call's reply are three different things.
- **WCAG:** 1.4.1 Use of Color: the sign, the name column and the words carry the kind. Needs a run in fabrika's own
  pane: whether the sign is heard, or only the words.

## S7: a waiting question is held above the prompt, with a key

- **Means:** A question prints once in the log, and while it waits on you it is also held on a row above the prompt. The
  row says the line that answers it, who else may answer and how long it has waited. When the answer spends money, the
  row says the amount too, and in a narrow pane the amount is the last part of the row to go. At most three waiting
  questions get a row, oldest first, since they are a queue and Tab starts at the top one. When more wait, the last row
  counts the rest. The number is a setting that starts at 3. Tab on an empty prompt steps through the waiting questions:
  each Tab writes the next one's answer into the line and lights its row, Shift+Tab goes back, and past either end the
  line is empty again. Escape clears the line, and Enter sends what is in it. When the lit question has no row, the rows
  slide to keep it in view. An answer names the question it answers, with a short form when only one is open. Once
  anyone answers, the row goes.
- **Why:** GitLab: "The pipeline shows a status of blocked."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** five questions wait on ada at once. Three get a row, and the last counts the other two:
  `? <tab> @t7 fix   noor may too   waiting 129m`, `?       @t8 raise   only you may   waiting 112m`,
  `?       @t9 retry   only you may   waiting 84m   +2 more`. Noor may answer t7 too, so ada presses Tab twice: her line
  reads `@t8 raise`, and the `<tab>` mark and the accent sit on t8's row. Two more Tabs write `@t10 retry`, and the rows
  slide to t8, t9 and t10 so that the lit one shows. She goes back with Shift+Tab to `@t8 raise` and presses Enter. t8's
  row goes, and t7's still waits for her or noor. The amount, drawn here and not captured, since the try's row has none
  yet: `? <tab> @t8 raise   $20 to $40   only you may`. The hard case: noor answers t7 while `@t7 fix` sits in ada's
  line.
- **Linear:** an agent session has the state `awaitingInput`. We differ: the answer is typed at the prompt where the
  question was asked.
- **Elm or OTP:** an OTP process waiting in `receive` is healthy, and `waiting` is a state its list shows.
- **WCAG:** 2.1.1 Keyboard: one key fills the answer. 2.2.4 Interruptions: nothing opens and focus never moves. In the
  VoiceOver run, Tab on the empty prompt spoke the filled answer, "@t7 fix". It also spoke a waiting row again, from
  the changed column on, each time its minutes changed, so a row held above the prompt was not said once by ear. Needs
  a run in fabrika's own pane.

## S8: a refusal stays with whoever sent the line

- **Means:** A refused line gets its no right under it, on its sender's screen only. The room prints nothing, and the
  log keeps the line and its no. The no says what failed and gives one guess where there is one. The prompt wears the
  stuck color once, until the next line. When several names are behind a line, the no says which name failed.
- **Why:** NN/g: "Offer constructive advice." and "Preserve the user's input."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** `03:13 ada > log t7`, then `03:13 to you · a name carries @. did you mean: log @t7`. On noor's screen
  the room shows no row for the no. The hard case: an edge that scout wrote fires on ada's event, and t7 refuses it
  because scout may not answer there. Two names are behind that line and nobody typed it
  ([3617](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969)).
- **Linear:** No Linear answer: Linear has no command line to refuse.
- **Elm or OTP:** the no is part of the sender's own view, never the room's model.
- **WCAG:** 3.3.1 Error Identification and 3.3.3 Error Suggestion: the no names the error and offers a fix. 4.1.3
  Status Messages. The VoiceOver run did not refuse a line. It did speak the faint note `no t here` beside a half-typed
  name. Needs a run in fabrika's own pane.

## S9: an ending says how and why

- **Means:** A step that is gone for good says so once, in the room, with its reason. Ended well and ended badly
  differ in word and sign. A `stop` or a `kill` names who typed it. A name that is free again says so at that moment.
  A restart is said once. A crash after a saved final answer remains visible for debugging. The saved answer stands.
- **Why:** Erlang: "When a process terminates, it always terminates with an exit reason."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** after Ada confirms `stop @t7`, t7's row says `stopped by ada`. In a separate run, if t7 has no line
  for `ended` and its builder runs out of restarts before answering, t7 ends and the room says why, as in
  `t7: ended (builder defect)`. The case that breaks it: in the try, `ci: passed` and `merged c12` printed after
  `stopped by ada`, so the ending was not t7's last word.
- **Linear:** an agent session goes to `error`, with the error as an activity; after a `stop`, the agent sends one
  last response or error.
- **Elm or OTP:** an exit reason, and a supervisor's report when it restarts a child.
- **WCAG:** 1.4.1 Use of Color: ended badly is a word, not only red. 4.1.3 Status Messages. The VoiceOver run did not
  end a step. Needs a run in fabrika's own pane.

## S10: a name that is used carries `@`, and an actor is what `@` reaches

- **Means:** A name that points at something that exists carries `@` wherever it is used, also as an argument. A name
  is bare only where it is made, after `as`. A program named as an argument stays bare. `help --program land` asks
  about the program and `help --process @land` about the process. An actor is anything with a name, so anything
  `@` reaches: a person, an agent or a named process. A process with no name is not an actor, and neither is a program
  or a room.
- **Why:** bash lets a person point at a job with `%ce`, a job "whose command name begins with 'ce'"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** ada's `land ... --builder @forge --reviewer @scout as t7` uses two names and makes one. `log t7` is
  refused with `a name carries @. did you mean: log @t7`. The `to you` rows are fabsh's own, and fabsh is an actor
  nobody started, so those rows have no hue.
- **Linear:** No Linear answer: Linear has no typed line with arguments.
- **Elm or OTP:** No Elm or OTP answer from the pages we read.
- **WCAG:** 3.3.1 Error Identification: a bare name is refused in words. In the VoiceOver run, `@` was spoken as typed.
  Needs a run in fabrika's own pane.

## S11: who is behind a line is always said

- **Means:** Every row that a person, an agent or a flow sent names who sent it. A `to you` row is fabsh telling you
  alone, so it names you as its reader instead. When several names are behind one line, such as an agent asked by a
  teammate or an edge an agent wrote that a person's event fired, the row names all of them.
- **Why:** Linear: "The assignee remains responsible for the work, while the agent contributes on their behalf."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** in a room where ada lets scout answer questions, scout answers t7. The answer is ada's and scout's, and
  the room says both, as
  [3630](../../decisions/3630-no-rule-in-fabsh-names-a-kind-of-member-the-four-things-closed-to-agents-become-permissions-that-start-off.md)
  draws it with `as ada + scout`. The case that breaks it: the try's name column holds one name per row.
- **Linear:** an issue keeps a person as its assignee while an agent works on it as a delegate.
- **Elm or OTP:** No Elm or OTP answer from the pages we read.
- **WCAG:** 1.3.1 Info and Relationships: every name is text. Needs a run in fabrika's own pane: how two names on one
  row are heard.

## S12: the process list keeps name, id and life apart

- **Means:** `ps` lists one row per process: its name if it has one, its id that lasts across restarts, which life it
  is on, its state as a word and who started it, in words. A crashed process that waits to restart stays listed. The
  starter is written out because the row's color shows the starter with no second cue (S15).
- **Why:** Erlang: "a Pid of a terminated process may be reused as a Pid for a new process after a while."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** the case that breaks it: the try's `ps` prints `@t7` and its newest step, with no id, no life and no
  starter. When t7 ends and a new flow takes the name `t7`, the two flows print the same row
  ([3609](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684)).
- **Linear:** No Linear answer: Linear lists no processes. Its agent session has one of six state words.
- **Elm or OTP:** Erlang's observer lists each process's Pid, a description, reductions, memory and MsgQ, with no
  state column.
- **WCAG:** 1.3.1 Info and Relationships: a table with column names. 1.4.1 Use of Color: the state is a word. The
  VoiceOver run did not run `ps`. Needs a run in fabrika's own pane.

## S13: a working sign passes

- **Means:** A sign that someone is typing or working is a few still words that go away by themselves. It is never an
  event and never enters the log. People and agents both get one. An agent's sign also carries a clock that says how
  long it has been working, as in `scout working 12s` (decided 2026-12-16). It sits only on a row that can be repainted (S14).
- **Why:** Discord's typing sign "expires after 10 seconds", and Apple: "All progress indicators are transient"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** the case that breaks it: `01:59 scout # @noor yes, c11 line 41. reviewing it now` is a promise kept in
  the log. Once scout has stopped, the row still says it is reviewing.
- **Linear:** an ephemeral activity "will be replaced when the next activity arrives".
- **Elm or OTP:** a value in the view only, never in the model's history.
- **WCAG:** 2.2.2 Pause, Stop, Hide and 2.3.3 Animation from Interactions: still words, no motion. The
  clock is a number repainted in place, and how often it may change without failing 2.2.2 is not checked. The try has no
  working sign, so the VoiceOver run heard none; it did speak a repainted row again each time it changed. Needs a run
  in fabrika's own pane.

## S14: color is a token, and a color that must leave sits only where it can be repainted

- **Means:** fabsh's colors are design tokens, in the same layers as every other part's: a raw step, a semantic token
  that a theme sets, and fabsh's own tokens that point at semantic ones. A result word uses the state tokens: done,
  running, stuck. A quiet look is a theme, not a switch of fabsh's. A color that must leave again, such as a state that
  changes or your turn, sits only where it can be repainted. In the first run that is the rows above the prompt and
  look-back, since a printed row of the log never changes (S2). A color that stays true, such as who or a result at that
  moment, may stay in the history. So in the log `running` and `started` print plain, and an end result such as `passed`
  or `failed` keeps its color. Color never carries a meaning alone.
- **Why:** NO_COLOR: "It should be up to the user whether color is used, not the software author."
  ([color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)).
- **Example:** `01:44 t7 · ci: failed footer.spec.ts:41, back to builder` keeps the stuck color on `failed`, and
  `01:58 t7 · ci: passed` keeps the done color on `passed`: each stays true of its moment. The blue of your turn sits on
  the top waiting question above the prompt, where it can leave again. The case that broke it: the try printed
  `02:20 t8 · builder: running` with the running color on the word, and the row never changes, so it read as live long
  after t8 moved on. That row prints plain now.
- **Linear:** No Linear answer for a terminal. Linear's views are web pages that repaint any part.
- **Elm or OTP:** the view reads tokens, as an Elm view reads its model; a theme swap is a new value, not new code.
- **WCAG:** 1.4.1 Use of Color, 1.4.3 Contrast (Minimum): a color drawn as text has to reach 4.5:1, and the dark
  look's family shades were measured at that (S15). A screen reader does not hear color. Needs a color-blind check,
  which nobody has run.

## S15: an actor's color comes from the person who started it

- **Means:** Every name in the room gets a color, people and agents alike. A person holds a hue, and everything they
  started, and what those started, wears a shade of it. An actor nobody started, such as fabsh itself, has no hue. The
  name is always written too, so the color is never the only cue for which actor a row is.
- **Why:** Okabe and Ito: colorblind people "tend to be more sensitive to the differences in brightness and
  saturation"
  ([color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)).
- **Example:** ada holds one hue, and t7, which she started, wears a shade of it; noor holds another, and t8 and t9
  wear shades of hers. The `to you` rows stay plain. The case that breaks it: one person alone with six things of
  their own has three shades for them, so three pairs share a shade. And a row never says who started a flow, so the
  color is the starter's only mark on the row, and `ps` says it in words (S12)
  ([3635](https://github.com/kamp-us/tea-fabrika/issues/3570#issuecomment-7794284086)).
- **Linear:** No Linear answer: we read nothing in Linear's docs on coloring a thing by who started it.
- **Elm or OTP:** the color is a function of a fact every process already has, its starter.
- **WCAG:** 1.4.1 Use of Color: the name says which actor, and the color only adds. 1.4.3 Contrast (Minimum). Needs a
  color-blind check.

## S16: only the question that Tab answers wears your turn

- **Means:** The "your turn" accent goes on one place: the waiting question that Tab answers. At rest that is the top
  row, where Tab starts, and its `<tab>` mark is quiet. While a person steps with Tab, it is the row whose answer is in
  the line, and its mark is lit. Any other question that waits on you keeps its `?` and its words, and stays plain. In
  the try, when the top question goes, the next one moves up and takes the accent.
- **Why:** the US rule for flight deck alerts: "Use of the colors red, amber, and yellow on the flight deck for
  functions other than flightcrew alerting must be limited and must not adversely affect flightcrew alerting."
  ([color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)).
- **Example:** of ada's two rows, only `? <tab> @t7 fix` wears the accent; `?       @t8 raise` is plain. A second Tab
  moves the mark and the accent to t8's row, and t7's turns plain. Once she answers t7, the t8 row moves up and takes
  it.
- **Linear:** No Linear answer: we read nothing in Linear's docs on how many actions in a view wear its accent.
- **Elm or OTP:** the accent is a function of two values in the model: the waiting questions and the line.
- **WCAG:** 1.4.1 Use of Color: `<tab>` and the words say which question the key answers. The VoiceOver run spoke the
  `<tab>` row's words, not its color. Needs a run in fabrika's own pane.

## S17: Tab fills what is sure, and Enter is exact

- **Means:** Tab fills what is sure: the whole word when one fits, and the shared start when several do. When the list
  opens on Tab, a second Tab shows it. On an empty line Tab steps through the waiting questions instead (S7). Typing
  narrows an open list, and Escape goes back to the line as it was. Tab forgives a capital and writes the real name.
  Enter runs only what is in the line and never guesses: `@Scout` is refused with one guess. A new name gets no list,
  only a hint. The list orders names by who spoke last, then by name, and shows no description beside a name: `help`
  holds those.
- **Why:** fish: "If it finds exactly one possibility, it inserts it. If it finds more, it inserts the longest
  unambiguous part and then opens a menu"
  ([completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md)).
- **Example:** `stop @t` and Tab shows `@t7  @t8  @t9  (3)`. `land --ticket 7 --builder @` and Tab shows
  `@scout  @forge  (2)`. `land --ticket 7 as` and Tab says `a new name`. The hard case: a person types `@Scout` and
  sends it without Tab, and the line is refused once.
- **Linear:** No Linear answer: Linear has no typed line that runs as text.
- **Elm or OTP:** completion is one pure function from the line so far to its candidates, and Tab, `help` and an agent
  all call it.
- **WCAG:** 2.1.1 Keyboard. 3.3.3 Error Suggestion: the refusal gives the real name. In the VoiceOver run, typed
  letters were spoken one by one and a word after its space; with the list below the prompt, only its end was caught,
  "@t9 (3)". Needs a run in fabrika's own pane.

## S18: the faint guess learns from the room

- **Means:** A faint guess after the cursor comes from your own earlier lines first, then the lines typed in the room by
  its people and agents, newest first. A guess from the room says whose line it was, in that actor's color. Right takes
  it, Tab stays for the list, and Enter never takes a guess. A guess leaves off a new name that is taken by now, so it
  ends at `as` and you type the new name. Where the guess comes from is a setting: `room`, `own` or `off`. It starts on
  `room`.
- **Why:** fish: "If the autosuggestion is not what you want, ignore it: it won't execute unless you accept it."
  ([completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md)).
- **Example:** ada types `la`, and her own line wins: the guess shows
  `nd --ticket 7 --builder @forge --reviewer @scout as`, faint. Then she types `land --ticket 8`. None of her lines
  fits, so the guess comes from noor's line at 02:15, with `noor` after it in noor's color. The hard case: both lines
  made a name that is taken now, `t7` and `t8`, so each guess stops at `as` and ada types the new name.
- **Linear:** No Linear answer: Linear has no typed line to guess.
- **Elm or OTP:** the guess is part of the view, computed from the room's lines; the line becomes an input only on
  Enter.
- **WCAG:** 1.4.1 Use of Color: a guess is faint and also sits after the cursor, outside what was typed. 1.4.3
  Contrast (Minimum) for faint text. In the VoiceOver run, the guess was not spoken when it showed, and Right spoke
  only the end of the line it filled. Needs a run in fabrika's own pane.

## S19: where the list sits and how it opens are settings

- **Means:** Where the open list sits is a setting: below the prompt, in place of the waiting questions, on one more row
  above the prompt, or on the prompt line. How it opens is a setting: on Tab, by itself after `@`, or by itself at any
  word. A setting changes only how and where the list shows, never what a line means. A capital is never a setting. The
  list starts below the prompt, and it starts opening on Tab.
- **Why:** readline makes it a switch whether the list is "listed immediately instead of ringing the bell."
  ([completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md)).
- **Example:** `stop @t` and Tab, under each place: below shows `@t7  @t8  @t9  (3)` under `land-7> stop @t`; in place
  of the questions hides the waiting rows while the list is open; one more row keeps them and adds the list above the
  prompt; on the prompt line it reads `land-7> stop @t  @t7 @t8 @t9 (3)`. The hard case: in place of the questions, a
  question that arrives while the list is open is not in sight until the list closes.
- **Linear:** No Linear answer: Linear's menus are not a setting.
- **Elm or OTP:** a setting is read at the edge and handed in, as the [settings](../patterns/settings.md) page says.
- **WCAG:** 2.2.4 Interruptions: a list that opens by itself is something a person can turn off. In the VoiceOver run,
  the list below the prompt was caught only at its end, the list in place of the questions was not caught, and in
  plain lines mode the printed list was not caught. Needs a run in fabrika's own pane for each place.

## What this page cannot tell us

- One VoiceOver run, in Apple's Terminal at 80 by 24 with VoiceOver's start settings, on an older commit of the try.
  It shows what a stock terminal does with these rows, and nothing more. It cannot say how fabrika's own pane reads,
  what was spoken between two samples, how any other setting or a braille display behaves, or whether any WCAG
  criterion passes.
- Whether a screen reader reads the bar on every further line of a row (S1). It probably does, and nobody has tried it.
- What a screen reader says in fabrika's own pane is not designed, and no principle on this page picks it. The owner
  ruled that work out of the first run on 2026-12-16
  ([the screen ticket, point 8n](https://github.com/kamp-us/tea-fabrika/issues/3570#issuecomment-7762434459)).
- Every row here comes from a terminal try with a scripted run and made-up people. Nobody has worked in a real room.
- The owner's yes to the look covers the dark look only. Nobody has seen these colors in the app's own pane, and no
  color-blind check was run. The light look has room for two people's hues, not four.
- The terminal try ran in a person's own terminal, in tmux and in Apple's Terminal, not in the app's pane.
