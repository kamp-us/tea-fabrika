---
summary: What an outside review by another model found in the fabsh and flow design on 2026-12-13 (32 findings, what holds, what is missing, what it would cut, five questions), which findings the designer checked, and which ones a ruling has answered since.
---

# The outside review of the flow design

Question: where does the fabsh and flow design break, and which of those breaks are still open?

Read this before a session on any open ticket of the map
[Fabrika's first run](https://github.com/kamp-us/tea-fabrika/issues/3464). The table says which ticket each open
finding feeds.

Method: on 2026-12-13 another model, with no part in the design, was asked to stress-test all of it: Codex on
`gpt-6.3-astra`, effort `persistent`. It read the flow answer, the fabsh answer, a note of what had been decided after
them, the throwaway prototype and a copy of this repository, and it wrote only in its own folder. It took about 32
minutes and 573,657 tokens on a subscription, so no dollars were charged. Its files are on the branch
`research/flow-outside-review`, unedited:
https://github.com/kamp-us/tea-fabrika/tree/research/flow-outside-review/.kalfa/research/flow-outside-review. The
review itself is `review.md` there, 633 lines.

The review is an agent's report. The designer, the agent that led the design sessions, read it whole, ran its 22 small
checks again and got the same results, and checked five findings by reading the record or the code they rest on (1, 3,
7, 11 and 15 below). Most of its other code line numbers were not checked, and its reading list of outside sources is
from its memory.

## Its verdict

The shell, the actors and the rooms fit together. It would block shared, unattended runs for now. The best idea is
that a room can grow a program one line at a time. The risk is that whoever adds a line can change what everyone else
agreed to run. It would first run one fixed copy of `land.fab` for one person, one ticket and one active commit, on
the real hosted runner, and cut power between any two saves.

## The 32 findings

"Ruled" means the owner decided it after the review, and the decision record is named. "Take" and "lean" mean the
designer's call, not ruled. "Open" means nobody has answered it. The label is the review's own, with the limit it put
on it. The last column is the designer's reading, not the reviewer's.

| # | Finding | Its label | Where it stands |
| --- | --- | --- | --- |
| 1 | A room editor can change what a running job asks for. Noor adds an edge, and Ada's push is sent on to the merger as Ada. | Breaks the design, 97% | Checked, holds by the design's own edge rule. A lean, not ruled: an edge in a room acts with what both its author and the event's sender may do (0133). Feeds [How does every message carry its sender's identity?](https://github.com/kamp-us/tea-fabrika/issues/3509) |
| 2 | Wrapping a reviewer in a script can change who signs. | Breaks the design, 95% | Open. Not checked. Feeds the sender ticket (3509). |
| 3 | The older read rule defeats private rooms: every signed-in client may read every stream. | Two rules clash, 99% | Checked against 0076, holds. Ruled: in the first build a limited room is quiet, not secret (0126). A read check inside the Ledger has no ticket. |
| 4 | An agent working for a teammate needs both identities, the asker's and its person's. | Breaks the design, 98% | Open. Not checked. Feeds the sender ticket (3509) and [What does an agent need to do one step of the run?](https://github.com/kamp-us/tea-fabrika/issues/3515) |
| 5 | Permission to start a check may also let someone report its result. | Breaks the design, 96% (if `use` on the room is enough) | Open. Not checked. Feeds the sender ticket (3509) and [What is CI as a program over @kalfa/ci, and what does green mean for a run?](https://github.com/kamp-us/tea-fabrika/issues/3513) |
| 6 | One session per asker stops one leak and leaves two more: what a session remembers after access is taken away, and a shared process that passes one person's private notes on to a wider room. | Breaks the design, 96% (for agent memory) | Open. Not checked. Feeds the agent ticket (3515). |
| 7 | A send can leave a step that never finishes. | Breaks the design, 98% (with the prototype's stand-in) | Checked by reading `runUse` in `kalfa/program/src/internal/tool.ts`: a tool runs in the middle of a step, and its answer is saved apart from the step's states. Holds. Ruled: the kernel saves a step's states, events and sends together (0130). |
| 8 | A retry can turn "accepted" into "no process". | Breaks the design, 98% | Ruled in [0153](../decisions/0153-an-exact-send-retry-gets-its-first-receipt.md). An exact authenticated retry gets the first acceptance, even after the target ends. Unbuilt. |
| 9 | A name can change hands halfway through one send. | Breaks the design, 99% (on today's runner, which goes by name) | Ruled in [0140](../decisions/0140-a-process-is-its-id-saved-state-and-sends-follow-it-and-a-name-is-only-a-label.md) and [0153](../decisions/0153-an-exact-send-retry-gets-its-first-receipt.md). Look up the name once. A send to a gone id can only get an earlier acceptance or be refused. Unbuilt. |
| 10 | One ticket can queue two commits and show one success. | Breaks the design, 99% (for landing) | The prototype's trace shows it. Ruled: it is a matter for a ticket program, and that program is not designed. Feeds [What is Delivery's interface as a program, with GitHub's merge queue as its first backend?](https://github.com/kamp-us/tea-fabrika/issues/3514) |
| 11 | A cap limits one route while arrivals keep refilling another, so the checker can print 3 for a loop that runs forever. | Breaks the design, 99% (for the general bound) | Followed by hand, holds. Ruled: the checker prints `unknown` unless whatever refills a cap must itself stop or ask (0132). The 12 for `land.fab` holds. |
| 12 | Two profiles with no loop of their own can keep each other running. | Breaks the design, 96% (for loops across flows) | Open. A take, not ruled: flows that listen to each other must form no loop at first. |
| 13 | A question has an id, and its answer needs one too. One `fix` closed two questions. | Breaks the design, 99% | The prototype had shown it. Ruled: an answer names the hole it answers, with a short form when only one is open. |
| 14 | A fresh start can take over old children with none of the old caps. | Breaks the design, 99% (in the prototype) | The prototype had shown it. Ruled in [0152](../decisions/0152-the-root-programs-children-outlive-its-crashes.md). Ownership follows the parent's id when a name is reused. |
| 15 | The hosted runner cannot start this process tree yet. | Breaks the design, 99% (on the first host) | Checked that the runner refuses supervised programs. [0152](../decisions/0152-the-root-programs-children-outlive-its-crashes.md) sets one Durable Object per process, with independent restart policies. [Hosted supervision](https://github.com/kamp-us/tea-fabrika/issues/3343) is still open. |
| 16 | Checking a file and running it are two operations, and the file can change in between. | Breaks the design, 97% (if the plan can change) | Ruled in part: a started script keeps the text it started with until it ends (0132). Pinning the imports, the code and the args with it is open. |
| 17 | A checked input loses its fields at the first script boundary. | Breaks the design, 99% (in the prototype) | About the prototype. Open: that a script names its own inputs on an `inputs` line is agreed in shape, and the spelling is not fixed (0125). |
| 18 | An ordinary success can disable a room: a `done` with no line is a hole, and an open hole refuses every agent. | Two rules clash, 94% | Ruled: the word hole is split into a real question, a notice, a refusal and a step that ended. The four have no names yet. |
| 19 | One log still allows two answers, because nothing says which of two waiting events is handled first. | Meaning not defined, 98% | Open. The prototype's picks on order are takes. |
| 20 | A final event can start work and end its owner in the same step. | Meaning not defined, 99% | Open. The prototype's pick, the first ending wins, is a take. |
| 21 | The same address means a public process and a private step. | Two rules clash, 95% | Ruled: a name started in a room is open, and what a script started is closed (0125). Its note that `release` has no place among fabsh's words is open (0137). |
| 22 | The example command `land --ticket 7 as t7` has no entry it can start. | Two rules clash, 98% | Ruled: a bare name never finds a file, and a script comes in with `use land` (0127). |
| 23 | A route needs a rule for missing fields and for what a field means. | Meaning not defined, 98% | Open. |
| 24 | A quiet terminal still needs a private receipt: a lost "no" and a silent "yes" look the same. | Meaning not defined, 98% | Open. Feeds [How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570) |
| 25 | Skipping a profile line that failed can connect the wrong service. | Meaning not defined, 93% | Open. |
| 26 | A room entry needs rules for names, moves and access. | Meaning not defined, 95% | Open. The rules it starts from stand: an entry is a name, a kind and an id (0123), and access is checked by the room's id (0124). What a move must check, and how a person's home is both a room and a name to send to, have no answer. Feeds [Which package holds rooms, messages to a room and the permission check?](https://github.com/kamp-us/tea-fabrika/issues/3572) |
| 27 | Deleting a message's words leaves a second copy in the saved line that was typed. | Two rules clash, 99% (if the line is saved as typed) | Open. 0128 lists how a removable file sits in the log as open. |
| 28 | An upgrade can change an unfinished conversation. | Meaning not defined, 97% | Open. The upgrade rule is a take. |
| 29 | A code hash cannot limit what a program does. | Meaning not defined, 95% | Open. What a program may reach, `needs`, is a take. |
| 30 | A `join` can outlive an approval. | Meaning not defined, 97% (as an approval gate) | Open. The first run has one reviewer and does not use `join`. |
| 31 | A mount splits the permission decision as well as the log. | Meaning not defined, 96% (for a later split) | The first build has one Ledger (0128), which is what the review advises. A second Ledger is out of scope on the map. |
| 32 | Unix, Erlang and Discord disagree about the unit of work. Its call: name a fourth thing, a durable run. | Taste, 94% | Not acted on. |

Two notes on the throwaway prototype's parser sit inside finding 11: `max 3 per flow` does not parse there, and a
second `then` on one line is dropped without a word.

One note in its reading list was ruled on after the review's brief was written. It says Discord keeps a channel in step
with its category, where the brief had a parent room give only a starting value. A child room now follows its parent
until someone gives it its own access (0124).

## What it says holds

It attacked these and they stood: inputs, events and outputs kept apart; routing as a pure function, apart from saving
and delivery; an event counted by its occurrence, so a repeat does nothing and an equal new one fires; field names on
edges and explicit `use` lines; a plain supervisor at the top; ids, one local order and a conditional write; and the
check of what the host really grants (0104).

It also confirms the worst case of 12 for `land.fab`, and says exactly what the number is: automatic fix requests
through the three main routes before the first question or the end. It does not bound checks, time, money, outside
retries or later fixes by hand.

## What it says is missing

Six things the records never mention, each with a test that forces it:

- Limits on queued work and slow readers: a listener stops for a day while a step emits a million events.
- Fairness and overload: a hot room makes work faster than it drains while someone types `stop` in another room.
- Real control of spending: two sessions on one person's bill each start a costly turn against what is left.
- Restore and how long receipts are kept: yesterday's journal comes back after today's outside write.
- A way out for a stuck run: one bad old message crashes its handler again and again.
- One spelling for names and data: two names that look the same, and a URL in a field when `//` starts a comment.

## What it would cut for the first hosted run

| Cut | Where it stands |
| --- | --- |
| Shared edits to a running ticket, and actions across profiles | Not cut. A take, not ruled: keep building a room's flow one line at a time. It rests on the lean in finding 1. |
| A general worst case, and nested `then` | Ruled for the worst case: the checker prints `unknown` where it cannot be sure (0132). A second `then` on one line has no rule. |
| An automatic question for every room event nobody took | Ruled: the word hole is split (finding 18). |
| Finding a script by a bare name, agent settings for one room, and a room copy as a settings operation | The first is ruled out (0127). The other two are not acted on. |
| Live upgrades, loading any pack, and a second Ledger | The first build has one Ledger (0128). A pack loads only when the project lists it (0114). The upgrade rule is a take. |

## Its five questions

1. Who allows a new room edge to spend Ada's access on her next input? A lean, not ruled (0133).
2. Will every client, a signed-in command included, lose raw access to other rooms' log entries? Not in the first build
   (0126).
3. What single saved record decides a step's states, events, sends and answer after a crash? Ruled (0130).
4. Which part can refuse an outdated attempt at the final write to main? A ticket program, not designed. 0060 says
   Delivery lands only the commit CI tested.
5. Will the first hosted run pin one whole plan and its children until it finishes or is given up? A started script
   keeps its text (0132). The rest is open.

## The smallest rule it would try

Five steps for one flow: bind the plan once, take one cause at a time, decide once, save together, then deliver and
settle. Only "save together" is ruled (0130). It also built a small model of one delivery and ran all 360 orders of a
send with a lost reply, a retry, a taken-away access, a name taken by a new process, a file edit and a repeated event.
The rule as proposed broke in none. Checking access before looking for a receipt broke 120, looking the name up at
delivery broke 60, and forgetting the receipt broke 180. These are built cases, not measured failure rates.

## What this cannot tell us

- The review ran no process, no compiler, no Ledger and no deployed service. Its checks strip the types from the
  prototype's pure parts and run those.
- The designer checked 5 of the 32 findings and ran the 22 checks again. The other 27 are the reviewer's word, with its
  own confidence beside each.
- Which ruling answers which finding is the designer's reading. The reviewer never saw the later rulings.
- Its outside sources (Erlang, POSIX, Discord's docs, Plan 9, Temporal and others) are from its memory, unchecked.
- Nothing here has run on the hosted runner. The review says the same hostile cases passing there would be the proof.
