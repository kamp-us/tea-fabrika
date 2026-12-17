# Only a question waits for a person: a notice, a refusal and an ended step never do

The flow answers called four different things a hole, and the room printed all four the same way, with `-> ?`. Under
the take that an agent's input is refused while one is open (0133), a ticket that finished with no line for `done`
would have locked every agent out of its room. We decided that the word hole is retired and that each of the four has
its own word, under one rule: only a question waits for a person. A question is what a flow puts to a person who can
answer it, and a script writes it `-> ?`. A notice is an event that no edge took: a plain line in the room. A refusal is
the no to one line, shown only to whoever sent it. `ended` is the last event of a step that is gone for good, and a
script with no line for it stops and says why. We chose this because a `?` that nobody can answer teaches people to
stop reading the ones that need them.

Four lines the prototype printed. Only the first needs a person, and after this decision only the first keeps its `?`:

```text
· @reviewer: changes -> ?   reviewer: changes came after its cap of 2 was used up
· @t7: done -> ?   no edge takes this event
· @t7: refused -> ?   no edge takes this event
· @builder: ended -> ?   no edge takes this event
```

## Considered Options

- Every event that no edge took waits for a person, as the flow answer had it: replaced. A success, a no and a dead
  step all looked like a question, and none of the three had an answer.
- The word hole kept for the question alone: not taken. It has meant four things, and Tracker's glossary already has
  Question for the same idea on a ticket.
- A flow that emits `refused` for the room to print, as the prototype did: dropped. 0138 already showed a clash only to
  the one who lost it, and every refusal now goes that way.
- A gone step with no line for it waits for a person, as the prototype answer had it: replaced. No input reaches a gone
  step, so the only answer was `stop`, and a question with one answer is not a question. An OTP supervisor whose
  restarts run out ends its children and then itself, and the supervisor above it acts. `make` gives up at the first
  failed recipe unless `-k` tells it to keep going.

## Consequences

- A question: the answer is an input to the flow, the flow shows who answered, and answering starts closed to agents
  (0133; 0149 replaced the line that it is closed for good). None of that changes. Two waits decided earlier are
  questions in these words: what an agent wires in ask mode waits for its person's yes (0133), and an input from
  someone else waits for the session's sender (0134, which called it a hole).
- A notice gets no `?` and blocks no one. 0136 already prints an event of a room's step that no edge takes. bash waits
  until its next prompt to tell a person that a job changed state, and Discord's docs speak of guild notices, such as
  welcome messages. The cost: in a room built one line at a time, an event that matters, such as `stuck`, passes as
  plain news unless someone types `@builder: stuck -> ?`, and a chatty program fills the room.
- A refusal is shown under the refused line, to its sender alone. The room prints nothing, and the flow emits no
  `refused` event. The log keeps the input and its refusal, so it is quiet, not silent. The cost: nobody else sees that
  an agent tried, unless they read the log.
- `ended` is no longer a placeholder name. The runner makes it when a step is gone for good, because its restarts ran
  out or someone typed `stop` or `kill`, and it carries Program's exit reason. A gone step is still never silent: its
  flow hears `ended` at once. A script with no line for it takes its `stopped` ending with a why, as in
  `stopped { why: builder ended (defect) }`, and its other steps end with it. A script that wants a person to decide
  writes `@builder: ended -> ?`. In a room's flow, which no script wrote, it is a notice, and a room never stops. The
  cost: the flow loses its place and its used caps, and there is still no way to bring a dead step back inside a running
  script.
- The lines on this in 0131, 0132, 0133, 0134 and 0135 now use these words and point here. The three posted answers
  keep the word hole as written.
- Still a proposal: an edge that sends to a gone step shows a notice, and the event is kept.
- [0161](0161-a-script-must-leave-a-way-to-answer-each-question.md) settles when the checker refuses a script
  over a missing answer to `-> ?`.
- Not decided here: how each of the four looks on the screen. That is [How is fabsh drawn on the
  screen?](https://github.com/kamp-us/tea-fabrika/issues/3570).
- Not built: no flow code is on main. The prototype printed every untaken event with `-> ?`, and nothing has run this
  rule.

The four lines are from the trace in [Does land.fab run as designed when a real flow program runs it in
memory?](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060): run 14 for the question and the
refusal, run 1 for `done`, and run 18 for `ended`.
