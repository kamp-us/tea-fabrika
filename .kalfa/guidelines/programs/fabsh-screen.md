---
summary: How fabsh draws a room inside one pane, from the log, the prompt and a waiting question to refusals, endings, the process list, colors and completion.
---

**Proposed 2026-12-16.**

How fabsh, the shell of fabOS, draws a room inside one pane: the room's log, the line you type, a question that waits on
you, a notice, a refusal, a step that ended, the process list, a sign that someone is working, colors, and completion
at the prompt. The chassis around the pane stays as it is. The board of what is true now is a program of its own and
is not on this page. fabsh's language, its words and its lines are on [fabsh](./fabsh.md). fabsh is the first shell,
not the only one: another shell or program may draw the same room in its own way.

The makers' reading, one question per file:
[the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md),
[how text rooms stay calm](https://github.com/kamp-us/tea-fabrika/blob/61e19a9fd7a27a1ca6f70c51783da3690b582b9a/.kalfa/research/text-rooms.md),
[what each generation of text screens invented](https://github.com/kamp-us/tea-fabrika/blob/4405092b8da08e5615108134a886e3974f63ed6f/.kalfa/research/text-screen-primitives.md),
[terminals with blocks](https://github.com/kamp-us/tea-fabrika/blob/f6e744d33b7d0d18b8f36497d5afd9abfaa13013/.kalfa/research/terminal-blocks-and-libghostty.md),
[color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)
and [completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md).

```text
the room land-7 on ada's screen, from the terminal try (some rows left out; the run is made up)
01:10  ada      >  land --ticket 7 --builder @forge --reviewer @scout as t7
01:58  t7       ·  ci: passed  +7 earlier
01:58  noor     #  @scout is the footer fix in c11?
01:59  scout    #  @noor yes, c11 line 41. reviewing it now
02:14  t7       ·  reviewer: done, 2 notes  +1 earlier
02:14  t7       ?  ada or noor: fix the 2 notes, or land as is?
02:15  noor     >  land --ticket 8 as t8
02:20  t8       ·  builder: running  +1 earlier
02:31  t8       ?  ada: budget is at $20. raise it, or stop?
03:13  ada      >  log t7
03:13  to you   ·  a name carries @. did you mean: log @t7
? <tab> @t7 fix   noor may too   waiting 59m
?       @t8 raise   only you may   waiting 42m
land-7>
```

Ada and noor are people. scout and forge are agents. t7, t8 and t9 are flows, each a ticket's run. Two questions wait
on ada in the rows above her prompt. Tab on the empty prompt fills `@t7 fix`, the answer to the top one.

## S1: the pane is an old school terminal

- **Means:** One fixed-width font, one size, one row height. Time, name and a one-character sign sit in columns, and
  the text follows. The font and its size come from the person's own config and the fonts on their computer; with
  nothing set, the system's fixed-width font. No font ships with fabsh. The prompt is a prompt, never a message box.
- **Why:** the UNIX paper says the shell "indicates its readiness to accept another command by typing a prompt
  character"
  ([what each generation of text screens invented](https://github.com/kamp-us/tea-fabrika/blob/4405092b8da08e5615108134a886e3974f63ed6f/.kalfa/research/text-screen-primitives.md)).
- **Example:** every row of the running example puts its time, its name and its sign in the same cells, and
  `land-7>` waits at the foot. The case that breaks it: a line of wide characters, each two cells, drew the waiting row
  more than once in the try, because the try counted characters and not cells.
- **Linear:** No Linear answer: Linear has no shell, and its views use a sans. We differ because fabsh is a shell and
  has to feel like one.
- **Elm or OTP:** the view is a pure function of the model, as in Elm. We leave Elm at the font: the person's terminal
  picks it, not the program.
- **WCAG:** 1.4.4 Resize Text and 1.4.12 Text Spacing rest on the person's own font and size. 1.4.10 Reflow: a
  terminal wraps a long row again when a pane gets narrower. Needs a real screen reader run: whether a terminal drawn
  on a canvas reads its rows as text.

## S2: plain lines are the floor, and only the newest row may change

- **Means:** Nothing above the prompt ever changes, so any terminal, any log and any ssh session can hold fabsh. Live
  mode is the default: the newest row may change while it is still the newest, so a flow's steps fold into one row.
  Once another row prints under it, it is frozen. Look-back is the full-screen view of the same room: PgUp opens it,
  the arrows move, Enter opens a fold in place, `q` goes back, and the history above the prompt is untouched.
- **Why:** Ink's Static part "permanently renders its output above everything else", for things "that don't change
  after they're rendered"; tmux enters copy mode "to copy text or view the history"
  ([terminals with blocks](https://github.com/kamp-us/tea-fabrika/blob/f6e744d33b7d0d18b8f36497d5afd9abfaa13013/.kalfa/research/terminal-blocks-and-libghostty.md)).
- **Example:** t7's builder and CI steps fold into `01:58 t7 · ci: passed +7 earlier` while that row is the newest.
  Noor's line at 01:58 freezes it, so t7's next step starts a new row at 02:14. The case that broke an earlier try: it
  repainted a flow's row wherever it stood, and a row stamped 02:14 sat above a row stamped 01:58.
- **Linear:** No Linear answer: Linear's activity is a web page that may redraw any row. We differ because a printed
  terminal row cannot be redrawn.
- **Elm or OTP:** the room is an append-only list of events, as Elm's messages are, and the live row is the view of
  the newest one. We leave Elm where a printed row is output the model no longer owns.
- **WCAG:** 2.2.2 Pause, Stop, Hide: one row moves at a time, and look-back holds still. Needs a real screen reader
  run: how a newest row that keeps changing is heard.

## S3: view source

- **Means:** What fabsh shows is text a person could have typed or can copy. A typed line shows as it was typed. A
  flow shows its steps: `log @t7` prints them again, below, and the folded row above is never edited.
- **Why:** Oberon's authors: "One simply doesn't type commands! They are usually visible somewhere already."
  ([what each generation of text screens invented](https://github.com/kamp-us/tea-fabrika/blob/4405092b8da08e5615108134a886e3974f63ed6f/.kalfa/research/text-screen-primitives.md)).
- **Example:** the room shows ada's `land --ticket 7 --builder @forge --reviewer @scout as t7` as she typed it, so
  anyone can copy it and run it again. `log @t7` prints the steps folded behind `+7 earlier`, among them
  `builder: done, pushed c10` and CI's first failure. The case that breaks it: the drawn pages showed a talk line with no
  `#`, so the mark a person typed was not on the screen.
- **Linear:** No Linear answer: in Linear an act is a click, so there is no typed line to show again.
- **Elm or OTP:** Elm's debugger lists every message a program got, in order; `log` is that list for one flow.
- **WCAG:** 1.3.1 Info and Relationships: the sign and the name are text, not drawing. Needs a real screen reader
  run: how a folded row and its count are heard.

## S4: quiet when fine

- **Means:** A line that is taken prints nothing of its own; what it starts says what happened. Each thing is said
  once. A run number shows only on a line that was run again, never on every line.
- **Why:** Apple: "Avoid sending multiple notifications for the same thing"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** ada sends `@t7 fix`. Her line shows, and nothing says it was taken. Then t7 speaks:
  `03:21 t7 · ci: passed +3 earlier` and `03:23 t7 · merger: merged c12 as 4f2a91c`. The repeat: noor asks
  `@scout how is t9?` at 02:41 and again at 03:06. Both rows print with no count, since talk is not a run. A count
  across the whole room would also tell a reader that a line hidden from them exists.
- **Linear:** an issue's fields are its state, and its activity is the log.
- **Elm or OTP:** an Elm view shows the model; a message that changes nothing draws nothing new.
- **WCAG:** 4.1.3 Status Messages: a line that was taken needs no status of its own. Needs a real screen reader run:
  whether silence after Enter reads as taken or as lost.

## S5: a line is as loud as it concerns you

- **Means:** Every line has a loudness, worked out for each reader: a hum (a flow's step, which folds), a say (talk and
  typed lines), a tell (told to you alone, with `to you` where a name would stand) and a call (a question that waits
  on you). The room keeps every line for everyone allowed to see it; only how loud a line is differs by reader.
  Nothing is rewritten for anyone.
- **Why:** WeeChat: "Four levels are possible in messages displayed in buffers, from lower to higher:"
  ([how text rooms stay calm](https://github.com/kamp-us/tea-fabrika/blob/61e19a9fd7a27a1ca6f70c51783da3690b582b9a/.kalfa/research/text-rooms.md)).
- **Example:** `02:31 t8 ? ada: budget is at $20. raise it, or stop?` is a call on ada's screen, with its row above
  her prompt. On noor's screen the same row is a plain say, since she may not answer it, though she started t8.
- **Linear:** Linear's Inbox keeps "notifications that need your attention" apart from other updates. We do that for
  each row in one shared room.
- **Elm or OTP:** a row's loudness is a pure function of the row and the reader, as an Elm view is of its model.
- **WCAG:** 4.1.3 Status Messages. The proposal: a line is told to a screen reader as loud as it is drawn (a step is
  not said, talk is said politely, a question for you at once), and each person can change that default. Needs a real
  screen reader run: nothing here has been heard.

## S6: four kinds of line, and only a question waits

- **Means:** A question waits for a person, and it is the only row that ends in `?`. A notice is a plain row that
  blocks no one. A refusal is told only to whoever sent the line (S8). A step that ended says so and why (S9). Each kind
  has its own sign and its own words, so none can pass for another with color off.
- **Why:** ARIA's `status` role is "advisory information for the user but is not important enough to justify an
  alert"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** `02:14 t7 ? ada or noor: fix the 2 notes, or land as is?` waits; `01:58 t7 · ci: passed +7 earlier`
  does not. The case that broke the rule: an earlier run printed `@t7: done -> ?` and `@builder: ended -> ?`, a success
  and a gone step in the same shape as a question
  ([0139](../../decisions/0139-only-a-question-waits-for-a-person-a-notice-a-refusal-and-an-ended-step-never-do.md)).
- **Linear:** an agent's activity has five kinds (thought, elicitation, action, response, error), each drawn its own
  way. Ours are the rows of one room, read by many people.
- **Elm or OTP:** to an OTP process, a message, an exit signal and a call's reply are three different things.
- **WCAG:** 1.4.1 Use of Color: the sign and the words carry the kind. Needs a real screen reader run: whether the
  sign is read, or only the words.

## S7: a waiting question is said once, above the prompt, with a key

- **Means:** A question that waits on you sits on a row above the prompt and is said once there. The row says the line
  that answers it, who else may answer and how long it has waited. Tab on an empty prompt fills that line; Enter sends
  it. An answer names the question it answers, with a short form when only one is open. Once anyone answers, the row
  goes.
- **Why:** GitLab: "The pipeline shows a status of blocked."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** two questions wait on ada at once: `? <tab> @t7 fix   noor may too   waiting 59m` and
  `?       @t8 raise   only you may   waiting 42m`. She presses Tab and Enter. t7's row goes, and t8's moves up:
  `? <tab> @t8 raise   only you may   waiting 52m`. The hard case: noor answers t7 while `@t7 fix` sits in ada's line.
- **Linear:** an agent session in `awaitingInput`, shown in the Inbox. We differ: the answer is typed at the prompt
  where the question was asked.
- **Elm or OTP:** an OTP process waiting in `receive` is healthy, and `waiting` is a state its list shows.
- **WCAG:** 2.1.1 Keyboard: one key fills the answer. 2.2.4 Interruptions: nothing opens and focus never moves.
  Needs a real screen reader run: whether a waiting question can be found by ear after many rows have gone by.

## S8: a refusal stays with whoever sent the line

- **Means:** A refused line gets its no right under it, on its sender's screen only. The room prints nothing, and the
  log keeps the line and its no. The no says what failed and gives one guess where there is one. When several names
  are behind a line, the no says which name failed.
- **Why:** NN/g: "Offer constructive advice." and "Preserve the user's input."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** `03:13 ada > log t7`, then `03:13 to you · a name carries @. did you mean: log @t7`. Noor's screen
  shows neither row. The hard case: an edge that scout wrote fires on ada's event, and t7 refuses it because scout may
  not answer there. Two names are behind that line and nobody typed it
  ([0143](../../decisions/0143-a-message-carries-everyone-behind-it-and-it-passes-only-if-all-of-them-may-do-it.md)).
- **Linear:** No Linear answer: Linear has no command line to refuse.
- **Elm or OTP:** the no is part of the sender's own view, never the room's model.
- **WCAG:** 3.3.1 Error Identification and 3.3.3 Error Suggestion: the no names the error and offers a fix. 4.1.3
  Status Messages. Needs a real screen reader run: whether a no is heard once, by its sender only.

## S9: an ending says how and why

- **Means:** A step that is gone for good says so once, in the room, with its reason. Ended well and ended badly
  differ in word and sign. A `stop` or a `kill` names who typed it. A name that is free again says so at that moment.
  A restart is said once.
- **Why:** Erlang: "When a process terminates, it always terminates with an exit reason."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** ada types `stop @t7`, and t7's row says `stopped by ada`. A script with no line for a gone step stops
  and says why, as in `stopped { why: builder ended (defect) }`. The case that breaks it: in the try, `ci: passed` and
  `merged c12` printed after `stopped by ada`, so the ending was not t7's last word.
- **Linear:** an agent session goes to `error`, with the error as an activity; after a `stop`, the agent sends one
  last response or error.
- **Elm or OTP:** an exit reason, and a supervisor's report when it restarts a child.
- **WCAG:** 1.4.1 Use of Color: ended badly is a word, not only red. 4.1.3 Status Messages. Needs a real screen reader
  run.

## S10: a name that is used carries `@`, and an actor is what `@` reaches

- **Means:** A name that points at something that exists carries `@` wherever it is used, also as an argument. A name
  is bare only where it is made, after `as`. A program is not a process, so a program named as an argument stays bare:
  `help land` is help for the program, and `help @land` for the process. An actor is anything with a name, so anything
  `@` reaches: a person, an agent or a named process. A process with no name is not an actor, and neither is a program
  or a room.
- **Why:** bash lets a person point at a job with `%ce`, a job "whose command name begins with 'ce'"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** ada's `land ... --builder @forge --reviewer @scout as t7` uses two names and makes one. `log t7` is
  refused with `a name carries @. did you mean: log @t7`. The rows fabsh itself writes, `to you`, have no actor behind
  them.
- **Linear:** No Linear answer: Linear has no typed line with arguments.
- **Elm or OTP:** OTP looks a registered name up once and then sends to the pid; fabsh reads a name once, when the line
  is read, and a send means the process's id.
- **WCAG:** 3.3.1 Error Identification: a bare name is refused in words. Needs a real screen reader run: how `@` is
  read aloud.

## S11: who is behind a line is always said

- **Means:** Every row names who sent it. When several names are behind one line, such as an agent asked by a
  teammate or an edge an agent wrote that a person's event fired, the row names all of them.
- **Why:** Linear: "The assignee remains responsible for the work, while the agent contributes on their behalf."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** in a room where ada lets scout answer questions, scout answers t7. The answer is ada's and scout's, and
  the room says both, as
  [0149](../../decisions/0149-no-rule-in-fabsh-names-a-kind-of-member-the-four-things-closed-to-agents-become-permissions-that-start-off.md)
  draws it with `as ada + scout`. The case that breaks it: the try's name column holds one name per row.
- **Linear:** an issue keeps a person as its assignee while an agent works on it as a delegate.
- **Elm or OTP:** No OTP answer: an Erlang message carries no sender unless the sender puts one in. We put every name
  in.
- **WCAG:** 1.3.1 Info and Relationships: every name is text. Needs a real screen reader run: how two names on one row
  are read.

## S12: the process list keeps name, id and life apart

- **Means:** `ps` lists one row per process: its name if it has one, its id that lasts across restarts, which life it
  is on, its state as a word and who started it, in words. A crashed process that waits to restart stays listed. The
  starter is written out because a row's color is its only other trace of the starter (S15).
- **Why:** Erlang: "a Pid of a terminated process may be reused as a Pid for a new process after a while."
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** the case that breaks it: the try's `ps` prints `@t7` and its newest step, with no id, no life and no
  starter. When t7 ends and a new run takes the name `t7`, the two runs print the same row
  ([0140](../../decisions/0140-a-process-is-its-id-saved-state-and-sends-follow-it-and-a-name-is-only-a-label.md)).
- **Linear:** No Linear answer: Linear lists no processes. Its agent session has one of six state words.
- **Elm or OTP:** Erlang's observer lists the registered name first, then the pid, the state and the message queue.
- **WCAG:** 1.3.1 Info and Relationships: a table with column names. 1.4.1 Use of Color: the state is a word. Needs a
  real screen reader run: how a row of `ps` is read.

## S13: a working sign passes

- **Means:** A sign that someone is typing or working is a few still words that go away by themselves. It is never an
  event and never enters the log. People and agents both get one. It sits only on a row that can be repainted (S14).
- **Why:** Discord's typing sign "expires after 10 seconds", and Apple: "All progress indicators are transient"
  ([the shared room](https://github.com/kamp-us/tea-fabrika/blob/7f34c35b8f6b2aff655eb95af34a490792b4ee50/.kalfa/research/fabsh-screen-makers.md)).
- **Example:** the case that breaks it: `01:59 scout # @noor yes, c11 line 41. reviewing it now` is a promise kept in
  the log. Once scout has stopped, the row still says it is reviewing.
- **Linear:** an ephemeral activity "will be replaced when the next activity arrives".
- **Elm or OTP:** a value in the view only, never in the model's history.
- **WCAG:** 2.2.2 Pause, Stop, Hide and 2.3.3 Animation from Interactions: still words, no motion. Needs a real screen
  reader run: whether a sign should be heard at all.

## S14: color is a token, and a color that must leave sits only where it can be repainted

- **Means:** fabsh's colors are design tokens, in the same layers as every other part's: a raw step, a semantic token
  that a theme sets, and fabsh's own tokens that point at semantic ones. A result word uses the state tokens: done,
  running, stuck. A quiet look is a theme, not a switch of fabsh's. A color that must leave again, such as a state that
  changes or your turn, sits only where it can be repainted: the newest row, the rows above the prompt and look-back. A
  color that stays true, such as who or a result at that moment, may stay in the history. Color never carries a
  meaning alone.
- **Why:** NO_COLOR: "It should be up to the user whether color is used, not the software author."
  ([color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)).
- **Example:** `02:20 t8 · builder: running +1 earlier` wears the running color on its sign while it is the newest
  row. When the next row prints, it is drawn once more without it and then frozen. `passed` in
  `01:58 t7 · ci: passed +7 earlier` keeps its color, since it stays true of that moment.
- **Linear:** No Linear answer for a terminal. Linear's views are web pages that repaint any part.
- **Elm or OTP:** the view reads tokens, as an Elm view reads its model; a theme swap is a new value, not new code.
- **WCAG:** 1.4.1 Use of Color, 1.4.3 Contrast (Minimum): every color drawn as text reaches 4.5:1. Needs a real screen
  reader run, and a color-blind check, which nobody has run.

## S15: an actor's color comes from the person who started it

- **Means:** Every name in the room gets a color, people and agents alike. A person holds a hue, and everything they
  started, and what those started, wears a shade of it. An actor nobody started, such as fabsh itself, has no hue. The
  name is always written too.
- **Why:** Okabe and Ito: colorblind people "tend to be more sensitive to the differences in brightness and
  saturation"
  ([color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)).
- **Example:** ada holds one hue, and t7, which she started, wears a shade of it; noor holds another, and t8 and t9
  wear shades of hers. The `to you` rows stay plain. The case that breaks it: one person alone with six things of
  their own runs out of shades, and two of them share one. A row also never says who started a flow, so `ps` says it in
  words (S12)
  ([0151](../../decisions/0151-an-actors-color-comes-from-the-person-who-started-it-a-hue-per-person-and-a-shade-for-each-thing-they-started.md)).
- **Linear:** No Linear answer: we read nothing in Linear's docs on coloring a thing by who started it.
- **Elm or OTP:** the color is a function of a fact every process already has, its starter, as OTP keeps a process's
  parent.
- **WCAG:** 1.4.1 Use of Color: the name carries who, and the color only adds. 1.4.3 Contrast (Minimum). Needs a
  color-blind check and a real screen reader run.

## S16: only the question that Tab answers wears your turn

- **Means:** The "your turn" accent goes on one place: the waiting question that Tab on an empty prompt answers. Any
  other question that waits on you keeps its `?` and its words, and stays plain. When that question goes, the accent
  moves to the next.
- **Why:** the US rule for flight deck alerts: "Use of the colors red, amber, and yellow on the flight deck for
  functions other than flightcrew alerting must be limited and must not adversely affect flightcrew alerting."
  ([color in terminal tools](https://github.com/kamp-us/tea-fabrika/blob/b2d06168fafd90b8942d313c12f27d2a559070d5/.kalfa/research/color-in-terminal-tools.md)).
- **Example:** of ada's two rows, only `? <tab> @t7 fix` wears the accent; `?       @t8 raise` is plain. Once she
  answers t7, the t8 row moves up and takes it.
- **Linear:** No Linear answer: we read nothing in Linear's docs on how many actions in a view wear its accent.
- **Elm or OTP:** the accent is a function of one value in the model, the first waiting question.
- **WCAG:** 1.4.1 Use of Color: `<tab>` and the words say which question the key answers. Needs a real screen reader
  run.

## S17: Tab fills what is sure, and Enter is exact

- **Means:** Tab fills what is sure: the whole word when one fits, and the shared start when several do. A second Tab
  shows the list. Typing narrows it, and Escape goes back to the line as it was. Tab forgives a capital and writes the
  real name. Enter runs only what is in the line and never guesses: `@Scout` is refused with one guess. A new name gets
  no list, only a hint.
- **Why:** fish: "If it finds exactly one possibility, it inserts it. If it finds more, it inserts the longest
  unambiguous part and then opens a menu"
  ([completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md)).
- **Example:** `stop @t` and Tab shows `@t7  @t8  @t9  (3)`. `land --ticket 7 --builder @` and Tab shows
  `@scout  @forge  (2)`. `land --ticket 7 as` and Tab says `a new name`. The hard case: a person who dictates gets
  `@Scout`, and a line sent without Tab is refused once.
- **Linear:** No Linear answer: Linear has no typed line that runs as text.
- **Elm or OTP:** completion is one pure function from the line so far to its candidates, and Tab, `help` and an agent
  all call it.
- **WCAG:** 2.1.1 Keyboard. 3.3.3 Error Suggestion: the refusal gives the real name. Needs a real screen reader run:
  how the list and its count are heard.

## S18: the faint guess learns from the room

- **Means:** A faint guess after the cursor comes from the lines typed in the room, by its people and agents, not only
  your own. One key takes it. The guess is a suggestion: you see the whole line before Enter runs it.
- **Why:** fish: "If the autosuggestion is not what you want, ignore it: it won't execute unless you accept it."
  ([completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md)).
- **Example:** after `land --ticket 7`, the guess shows the rest of ada's earlier line,
  `--builder @forge --reviewer @scout as t7`, faint. The hard case: that line makes the name `t7`, which is taken now,
  so taking the guess and pressing Enter is refused.
- **Linear:** No Linear answer: Linear has no typed line to guess.
- **Elm or OTP:** the guess is part of the view, computed from the room's lines; the line becomes an input only on
  Enter.
- **WCAG:** 1.4.1 Use of Color: a guess is faint and also sits after the cursor, outside what was typed. 1.4.3
  Contrast (Minimum) for faint text. Needs a real screen reader run: whether a guess is said at all.

## S19: where the list sits and how it opens are the person's settings

- **Means:** Where the open list sits is a setting: below the prompt, in place of the waiting questions, on one more
  row above the prompt, or on the prompt line. How it opens is a setting: on Tab, by itself after `@`, or by itself at
  any word. A setting changes only how and where the list shows, never what a line means. A capital is never a
  setting.
- **Why:** readline makes it a switch whether the list is "listed immediately instead of ringing the bell."
  ([completion at a prompt](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md)).
- **Example:** `stop @t` and Tab, under each place: below shows `@t7  @t8  @t9  (3)` under `land-7> stop @t`; in place
  of the questions hides both waiting rows while the list is open; one more row keeps both and adds the list above the
  prompt; on the prompt line it reads `land-7> stop @t  @t7 @t8 @t9 (3)`. The hard case: in place of the questions, a
  question that arrives while the list is open is not in sight until the list closes.
- **Linear:** No Linear answer: Linear's menus are not a person's setting.
- **Elm or OTP:** a setting is read at the edge and handed in, as the [settings](../patterns/settings.md) page says.
- **WCAG:** 2.2.4 Interruptions: a list that opens by itself is something the person can turn off. Needs a real
  screen reader run for each place.

## What this page cannot tell us

- Nobody has run fabsh's screen with a screen reader. Every WCAG line above says what needs that run.
- Every row here comes from a terminal try with a scripted run and made-up people. Nobody has worked in a real room.
- Nobody has seen these colors in the app's own pane, and no color-blind check was run. The light look has room for
  two people's hues, not four.
- The terminal try ran in a person's own terminal and in tmux, not in the app's pane.
