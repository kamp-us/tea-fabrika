## Resolution

**The answer.** A flow's data is steps and edges. A step starts a named process from a program. An edge reads: when this process emits this event, send that process this input. An edge can also carry a field mapping, a cap, and where to go once the cap is used up. Around them sit the lines that bring outside names in and the script's own args. And yes, one ticket's trip to a merged pull request is one flow. It is the 21-line script below, `land.fab`, and one generic program, `flow`, runs it. Nothing is written by hand first and rewritten later, because the script is data from the start.

This comment replaces the working notes on this ticket (https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7571382400). Where the two disagree, this one is right.

**How to read the labels.**

- **Decided**: the owner decided it.
- **Decided in direction**: the owner agreed with the shape, and the details were written down with it.
- **Take**: the designer's call. Not decided. Each one gives how sure it is.
- **Not verified**: the design leans on it and nobody has checked the code.
- **Set aside**: left out on purpose, for a later piece of work.

### The examples

Every section points at these. Every path in them is a guess until the folder tree is drawn.

```
// land.fab: one ticket to a merged pull request
from "/project/kamp-us/packs/fabrikalfa" use build, ci, review, merge
from "/users/ada/agents" use scout

args --ticket build.ticket
     --by review.by = @scout

build --ticket $ticket as builder
ci as ci
review --by $by as reviewer
merge as merger

@builder: pushed    -> @ci.check
@builder: stuck     -> stopped!
@ci: green          -> @reviewer.check { head: sha }
@ci: red            -> @builder.fix { notes: log } max 3 per @reviewer: changes
                       then -> stopped!
@reviewer: changes  -> @builder.fix max 2 then -> ?
@reviewer: approved -> @merger.queue
@merger: conflict   -> @builder.fix { notes: why } max 1 then -> stopped!
@merger: merged     -> done!
```

The four programs emit these events: `build` emits `pushed { head }` or `stuck`. `ci` emits `green { sha }` or `red { failed, log }`. `review` emits `approved { head }` or `changes { head, notes }`. `merge` emits `merged { head }` or `conflict { why }`. That is 8 events, and the script has 8 edges, one each.

Ada starts it with `land --ticket 7 as t7 until done`. One trip, traced by hand (the wording of what fabsh prints is not designed):

```
ada      land --ticket 7 as t7 until done    fabsh prints the worst case: 12 fixes
builder  emits pushed { head: a1 }           -> ci.check
builder  handles a message that only adds to money spent
                                             its output changes, no event, no edge fires
ci       emits red { failed: 2, log }        -> builder.fix        red cap 1 of 3
builder  emits pushed { head: a2 }           -> ci.check
ci       emits green { sha: a2 }             -> reviewer.check { head: a2 }
reviewer emits changes { head: a2, notes }   -> builder.fix        changes cap 1 of 2
                                                                   red cap is full again
builder  emits pushed { head: a3 }           -> ci.check
         the flow process restarts here      no event is handled twice, so no second check
ci       emits green { sha: a3 }             -> reviewer.check { head: a3 }
reviewer emits approved { head: a3 }         -> merger.queue
merger   emits conflict { why }              -> builder.fix        conflict cap 1 of 1
builder  emits pushed { head: a4 }           -> ci.check, then green, approved, queue
merger   emits merged { head: a4 }           -> done!              t7 ends, its name is free
```

The awkward ending: had `merger` emitted `conflict` a second time, that cap is used up, the flow emits `stopped`, and the name `t7` is kept so the failure can be looked at.

A person's profile, which is also what that person's flow emits:

```
// /users/noor/profile.fab
from "/users" use ada
from "/project/kamp-us/services" use discord
from "/project/kamp-us/packs/git" use git_bot

summon git_bot as git_buddy

@ada: sent_commit    -> @git_buddy.analyzer
@git_buddy: analyzed -> @discord.send_message
```

A room, where lines arrive one by one and holes just happen:

```
/project/kamp-us/land-7
ada   $ build --ticket 7 as builder
      · @builder: pushed -> ?
ada   $ review --by @scout as reviewer
noor  $ @builder: pushed -> @reviewer.check
      · @reviewer: changes -> ?
ada   $ @builder fix --notes "rename the flag"
ada   $ # @scout when the reviewer asks for changes, have the builder fix it
scout · proposes @reviewer: changes -> @builder.fix
ada   $ y
      · @reviewer: approved -> ?
```

### The frame

- **Decided.** fabsh is a Unix shell built on Erlang's actor system, where each actor meets the others the way Discord does it. Nothing in any one part is new. How the parts sit together is. Each open design question was settled by asking what Unix, Erlang and Discord each do.
- **Decided.** fabsh is the shell and also its language, as bash is. Files end in `.fab`. The package is `kalfa/fabsh`.
- **Decided.** A script is data, and `flow` is the program. `land --ticket 7 as t7` is short for `flow land.fab --ticket 7 as t7`, as with `bash land.sh`. A typed line, a script file and a plan an agent hands over (decision [0029](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0029-agents-hand-over-flows.md)) all become the same steps and edges, so there is one checker and one runner.
- **Decided.** There is no `if`, `while` or `for`. Control flow is edges on named events, plus loops with a cap. The bet is that agents write most flows, and a flow that is plain data is easier to prove than imperative code.
- **Decided.** Everything is named and nothing goes by position. There is one syntax, the most explicit one.
- **Decided.** fabsh has no type system of its own. Types live in each program's TypeScript declaration.
- **Decided.** Words should be short and fun, and still regular industry words. `emit` beat an everyday verb, `use` beat `import`, `why` beat `reason`.
- **Decided.** The first run includes this design. The map [Fabrika's first run](https://github.com/kamp-us/tea-fabrika/issues/3464) was edited to match.

### Inputs, events and outputs

**Decided.** A program has three public things, and its states are private.

| Word | What it is | Who gets it | What is kept | In a script |
| --- | --- | --- | --- | --- |
| input | A request. | One program's inbox. | Each one, in order. | Right of an arrow. |
| event | Something that happened. | Whoever listens. | Each one, in order. | Left of an arrow. |
| output | What is true now, worked out from private state. | Whoever looks. | The newest only. | Never. |

- **Decided.** A program emits events, a flow wires events to inputs, and outputs stay a function of state. `@ci: green -> @reviewer.check` reads: when ci emits green, send reviewer the input check. The verb in code is `emit`.
- **Decided.** A program's states are private, the way a React component's state is. Nothing outside reads them. Cost we accept: no edge can fire on an in-between moment unless the program emits an event for it.
- **Decided.** A flow hears each event of its steps, in order. Two reviews with the same notes are two events, and a `green` followed at once by a new check is not lost. A flow's own `sent_commit`, `done` and `stopped` are its events too.
- **Decided.** A hole is an event that no edge took. It waits for a person and is shown as `-> ?`.
- **Decided.** Outputs are what shipped `Program.outputs` already is: one value computed from states, written after each handled message, optional. `build` shows files touched and money spent that way. No script reads an output. Where the function sits in the new declaration belongs to the Program API work, build item 1 at the end of this comment.
- **Decided.** No program marks its states as idle or busy, and the older three-way marking of states is withdrawn. Whether a process is working is the runner's to know: it tracks the hand-offs still open (slow work a program gave away, whose result comes back later as an input). Effect UI, a public preview read on 2026-12-13, keeps "is it loading" in its runtime the same way.
- **Decided in direction.** What a program publishes gets its own slot in the declaration, apart from private state. The declaration is written in Effect's `Entity` shape: `Program.make(name, { args, inputs, events })` declares, and the handlers come separately, so the checker reads declarations with no handlers present. A throwaway prototype of `ci` and `merge` in this shape type-checks, and it has not run:

```ts
export const Ci = Program.make("ci", {
  args: Schema.Struct({}),
  inputs: [Check, Finished],
  events: { green: { sha: Commit }, red: { failed: Schema.Finite, log: Lines } },
  // outputs: a function of state, as shipped today
});

yield* Ci.emit("green", { sha: head });
```

- In that prototype the compiler knows each program's event names with no handlers loaded, and it refuses an event the declaration does not list and an event with a field missing. How `emit` is stored there is a stand-in.

- **Take.** The words `ps` prints for a process ("working", "at rest") are placeholders. About 50% sure of them.
- **Take.** An input is named as a request (`check`, `fix`, `queue`, `mention`) and an event as something that happened (`pushed`, `merged`, `stuck`). A hand-off's result comes back as an input in the past tense (`finished`), and that exception has not been looked at. About 75% sure. `build` has an input `pushed` and an event `pushed` today, and one of them gets renamed when the programs are written.

### The script language

**Bringing names in**

- **Decided.** `from "<folder>" use <names>` brings outside names into a script. The folder comes first, as in Python, so completion works once the folder is typed. It replaces the `needs` line of the older notes.
- **Decided in direction.** The line only brings names in. The folder's entry tells whether a name is a program or a process. The line takes no `as`. `as` appears only where a process starts, on a step line or on `summon`, so `summon git_bot as git_buddy` carries no `from`. A process is used after `@`, a program at the start of a line, and the wrong use is refused. Every name is checked when the flow starts. So the top of a script lists everything it uses from outside.
- **Decided.** Programs that ship with fabsh live in `/bin` and are brought in the same way: `from "/bin" use join`. `flow` lives there too. No built-in skips the rule, as Unix keeps its own tools in `/bin`.
- **Decided.** A script names each of its own args on an `args` line and borrows the type by name from a program's declared arg: `args --ticket build.ticket`. Args are spelled `--name value` only.

**Steps and edges**

- **Decided.** A step line starts a process and names it: `review --by $by as reviewer`.
- **Decided.** An edge has an event on the left and an input on the right. A bare word on the right, with no `@`, means the flow itself emits that event: `@my_git: pushed -> sent_commit { sha: head }` in ada's profile is how her flow emits `sent_commit`. So a profile is also that person's declaration.
- **Decided.** An edge is checked like a TypeScript call. The event must carry every field the input takes, by name, and extra fields are dropped. Where the two ends differ, the edge writes the mapping, as on the `green` line. A field's meaning is a brand in the program's declaration (a named string, such as a commit), so a commit cannot fill a branch.
- **Decided.** A script leaves nothing open silently. Every event a step can emit has a line, and the checker refuses a file with one missing and names it. `-> ?` written on purpose means a person decides there, and such a file may run. At the prompt and in a profile, lines arrive one by one, so holes just happen.
- **Decided.** Two edges on one event are allowed, since an event is for whoever listens. The flow handles the event in one go, both edges fire, and then an ending takes effect. A handled event is never handled twice, so a restart sends nothing a second time.
- **Decided.** `//` is a quiet comment. A `#` line is a loud one and posts to the room.
- **Decided.** Logging in starts a person's flow, and the profile fills it one line at a time, the way bash sources a profile. A line that fails is reported and skipped. A broken profile never stops a login.
- **Decided.** The first language has no pipe, no join syntax, and no `#` on the right of an arrow. Edges do all the wiring. A pipe is sugar for later.
- **Take.** A script is read top to bottom, once, when the flow starts. A step line starts its process and does not wait for it. A restart does not read the file again. About 85% sure.
- **Take.** An unnamed `summon` is refused in a file, because a profile is read at every login and would start one more process each time. About 65% sure.

**Caps and the worst case**

- **Decided.** A loop is an edge that points back, and every loop has a cap. `max 3` counts for the whole flow, and `max 3 per flow` is the same thing written out.
- **Decided.** `then ->` tells where the event goes once the cap is used up. A long line breaks before `then`.
- **Decided.** `per` names what refills a cap. `per @reviewer: changes` gives CI three fresh fixes each time the reviewer asks for changes.
- **Decided.** A used-up cap stays used up. Filling a hole is one input sent by hand, as the person who sent it. Only `per` refills a cap.
- **Decided.** fabsh prints a flow's worst case in one line when the flow starts. It counts rounds, not dollars, and it stops counting at a hole.
- **Take.** A fallback takes anything an edge can take. A fallback that leads back into a loop must have its own cap, and so must the thing named after `per`. That is what lets the checker add up the worst case from the edges alone. About 75% sure.
- For `land.fab` the worst case is 12 fixes: 9 from CI red (3, refilled by each of 2 change requests), 2 from change requests, 1 from a conflict. This is a hand count. No checker has computed it.

**How a flow ends**

- **Decided.** `done` is success and `stopped` is an error the author planned for. `released` is about a name, and is neither.
- **Decided.** A file writes the two endings with a bang, `-> done!` and `-> stopped!`, only on the right of an arrow. So a line ends in `?` when someone still decides, or in `!` when it is final. Another flow wires onto the bare word: `@t7: done -> ...`.
- **Decided.** `stopped!` takes one optional field, `why`, free text. `reason` stays the word for one value from a fixed list (Program's exit reason, Agents' stop reason). In a program's own events `why` is a convention, the author's call.
- **Decided.** `done!` and `stopped!` both end the flow process with exit reason `normal`, and the flow's last event tells which one it was. Nothing is added to Program's exit reasons.
- **Take.** Nothing restarts a flow after either ending, since a `normal` exit is not a failure. About 85% sure.
- **Decided in direction.** A process ends in one of four ways, the same four as Effect's `Exit`: `done`, `stopped`, a signal from outside (`shutdown` asks, `kill` ends it at once), or a defect. The last two already exist in `kalfa/program`.
- **Take.** Only `done` and `stopped` take the bang. A bare `-> done` in a script gets a hint, and a misspelled ending is refused. About 80% sure.

**Names**

- **Decided in direction.** A name is a label people type. An id is made once and never reused. A lifetime is one start to one exit, and a restart is a new lifetime under the same id. An edge holds ids, and a name is looked up once, when the line is read. So a name that is given back and taken again never picks up old edges.
- **Decided.** A name lives in a flow or at the top. A flow owns its steps and their names. Rooms scope no names. Lookup goes: the flow's own steps, then the top.
- **Decided.** Every name has a `released` event, separate from any ending. A name is never reused silently.
- **Decided in direction.** `as t7` keeps the name until `release t7`. `as t7 until done` gives it back when the flow emits `done` and keeps it on any other ending.
- **Decided.** From outside, a step inside a flow is `@t7/builder`. That spelling and the `args` lines stay for the first run.

### Waiting for two things

- **Decided.** Waiting for two things is a small program, `join`, with inputs `left { key }` and `right { key }` and one event, `joined { key }`, emitted when both sides have arrived with the same key. Unix has a `join` that pairs two files on a shared key.

```
from "/bin" use join
from "/project/kamp-us/packs/fabrikalfa" use review, merge
from "/users/ada/agents" use scout
from "/users/noor/agents" use kalfa

review --by @scout as scout_review
review --by @kalfa as kalfa_review
join as approvals
merge as merger

@scout_review: approved -> @approvals.left { key: head }
@kalfa_review: approved -> @approvals.right { key: head }
@approvals: joined      -> @merger.queue { head: key }
```

- This is a fragment: the lines for the other events are left out. Traced by hand: scout approves commit `a1`, kalfa asks for changes, the builder pushes `b2`, both approve `b2`. Keyed by the commit, the stale approval of `a1` never pairs with an approval of `b2`. The same approval sent twice changes nothing. A restart keeps what already arrived, since private state is saved.
- The script uses noor's agent, so noor has to let ada in first, and noor pays for that session (see Agents and sessions).
- `land.fab` has one reviewer, so the first run does not use `join`.
- **Named limit.** The `joined` event goes out as the sender of the input that completed it, so the first approver's sender is not on it.
- **Set aside.** "2 of 3" is another small program. Starting one step per item of a list cannot be a program and is not designed.

### Telling the room

- **Decided.** A flow tells the room something by emitting an event. `t7` is a step of the room's flow, so an event of `t7` that no edge takes is a hole, and the room prints it: `@t7: stopped { why: ... } -> ?`.
- **Decided.** A flow pings one person or agent by sending the input `mention`: `-> @noor.mention { text: why }`. The input is named as a request, not `mentioned`.
- **Set aside.** Free text with blanks in a message to the room. Today the room shows an event's name and its fields.

### Permissions

**Decided.** One rule: whatever a process does for an input, it does as that input's sender. An agent also never goes past its own person.

The rest are cases of it:

- An input is checked against its sender when it arrives. That is the check decision [0113](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0113-people-and-agents-are-equal-callers.md) already has.
- An event carries no power. Anyone who may read the source may hear it.
- An edge has no permissions of its own. Inside one flow it passes the sender along, as decision [0026](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0026-the-cause-signs-writes.md) signs writes. A person who reviews and approves becomes the sender from there on.
- A flow that listens to another flow sends as its own starter. Noor's profile hears what ada's flow emits and sends to noor's own process as noor.
- A read made while handling an input is checked as that input's sender. So an agent asked by someone other than its person reads only what both may read. Being refused there is the permission working.
- An input that is refused becomes a hole. Whoever fills it sends it as themselves, and so vouches for it.

Around the rule:

- **Decided.** The project is the trust boundary, as an Erlang cluster is. Getting in is hard and proves who you are, which is Identity's job. Once in, a person is trusted, so at the start every person in the project passes every check. This is good enough for the first design and gets fixed forward.
- **Decided.** An agent's mode is ask by default: what it wires waits for a person's yes. Auto lifts that, per room and per agent. Who may set a mode is part of the permission rules.
- **Decided.** Three things are closed to agents in any mode: filling a hole, setting a mode, and changing who has access to a folder.
- **Decided.** The first language has no spelling for setting a mode. The first run does not use one.
- **Decided.** A program's own outside power, such as a bot's token for the code host, is a different check: the process as asker. It was settled on https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737.
- **Take.** Ask mode covers everything an agent sends, not only its edges. About 70% sure.

Why this shape: Unix runs a script as whoever ran it, not whoever wrote it. Erlang's send carries data and no authority. Discord checks a command against the member who invoked it, and lets anyone who can read a channel hear its events. Cost: the sender has to travel through every hand-off in the runner, and in ask mode an agent asks often. Risk we name: whoever can fool an agent can use what that agent may do. The attack that matters is outside text steering an agent, not a teammate.

### Agents and sessions

- **Decided.** You bring your own agents. An agent runs in a harness that is logged in as its person, acts for that person, and can do no more than they may. The existing record in `kalfa/identity/GLOSSARY.md` stands.
- **Decided.** Agents live under their person, at `/users/<user>/agents`. There are no project agents yet.
- **Decided.** Who may use an agent is that folder's access. By default only its person. The person can let others in.
- **Decided.** A session has one sender: one session per agent, per person who asks, per room. fabsh is also a harness, so it manages sessions, and a leak through an agent's memory must not be possible. A session reads everything as its sender, so it can only remember what its sender may read, and it only ever works for that sender.
- **Decided in direction.** An input from anyone else never enters a session. A mention from another person goes to that person's own session with the agent. An agent step inside a flow is one process with one memory, so an input from someone else waits there as a hole until the session's sender fills it.
- **Decided.** The agent's person pays for every session on it, since they let the other person in.
- The room is the shared memory. An agent learns what others wrote by reading the room, as its sender.
- Cost: more sessions, each starting cold, and an agent does not carry what it learned across people or rooms.

### Who owns a process

- **Decided.** There is a process at the top: a plain root program that owns and restarts. It is not a flow. A flow hears its steps, so a top flow would collect a hole for every event of every long-lived process, with no room to print them. An OTP supervisor is the same: it owns and restarts, and wires nothing.
- **Decided.** It is the root program the map already chose for the first run (https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024).
- **Decided.** `summon` starts a process and hands it to the root, so it outlives the flow that summoned it. Logging in starts a person's flow as a child of the root. Each room's flow is a child of the root. Every process has an owner: a flow, or the root.
- **Decided.** `summon` is quiet when the same program already holds the name, like `mkdir -p`, so a profile read at every login does not fail on day two. A different program under that name is refused.

### Rooms

- **Decided.** A room is a folder on a Unix-style path that works the way a Discord channel does. It is not a process. It owns no processes and scopes no names. It can own other things, such as its files and its messages. Every process is in one table, shown by `ps`, and a process "in" a room carries the room's path.
- **Decided.** A room has one flow, the room's flow, that everyone in it builds together. Each typed line adds a step or an edge. The clickable prototype of this was judged to feel right (https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7611181547).
- **Decided.** A person is a program like any other: their flow, started at login and filled by their profile. Others wire onto what it emits.
- **Decided.** A `#` line is a message to the room, and an `@name` inside it is a mention. A process hears a mention only if its declared inputs take `mention`. A line that starts with `@name` sends that process a typed input.
- **Decided.** Where a room is, who can read it and who hears it are three separate things. Access works like Unix folder permissions. A member is a subscriber: someone who joined and so gets the room's updates. An invite is into the project, once, and there are no guests.
- **Decided.** The Ledger is the filesystem, and a room's store is the room itself. Mounts exist from the start, kept very simple: a small table tells which store holds which path.

### The line to the screen

- **Decided.** A screen reads a program's events and outputs and sends it inputs, and nothing else.
- **Set aside.** How fabsh is drawn (rooms, panes, views, the window, the pipe with panes side by side) is its own ticket: [How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570). Today's views in `@kalfa/program/view` get redesigned there. A typing indicator, for people and agents, is a must for it.

### What this changes in existing records

- Decision [0121](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0121-flow-replaces-the-runtime-pipe.md) has a parent hear its children's outputs, whole, the newest winning. That stays true for outputs. A new decision adds events: each one, in order.
- `.kalfa/decisions/0037-message-words-live-apart.md` has each room as one process. Only that sentence is replaced. The part about a message's words living apart is not touched.
- The Program API (`kalfa/program`): `events` in the declaration, `emit`, the `Entity` shape. This rewrites a shipped API. It is build item 1 at the end of this comment.
- `kalfa/program/GLOSSARY.md`: a new Event entry that rules out the event-sourcing reading (events go outward, and private state is saved by the runner, not rebuilt from events). Process name and Pid against name, id and lifetime. Step (handling one message) against a flow's step. Child, whose parent may be "the app", against the root. "Flow" goes back in.
- `kalfa/identity/GLOSSARY.md` has Human and lists "person" under Avoid. This design uses "person" throughout. One of the two has to change.
- `kalfa/permissions/GLOSSARY.md` has Permission and lists "right" under Avoid. Older comments on this ticket use "rights".
- `kalfa/agents/GLOSSARY.md` owns Session, one conversation with one harness in one folder. fabsh's session with an agent fits that, with one sender added. A word another glossary owns is not a veto when the context differs.
- `.kalfa/guidelines/programs/fabsh.md` and `.kalfa/guidelines/patterns/programs.md` ("Programs meet on pipes") still describe the pipe that 0121 replaced. `#room` at the start of a line becomes a `#` line that posts to the current room, and room paths use `/`.
- `@kalfa/diagnostics` gets a new kind of place: a line typed into fabsh, with a column. The checker reports through it, one code per mistake.
- `kalfa/fabsh` gets its own glossary. In Erlang `!` means send, and in fabsh it means final: the glossary has to warn about that.

### Not verified in code

- That the sender travels across a hand-off to a task. The whole permissions rule leans on it.
- That the runner can record the root as a parent. Today a process the app started has no parent on record (`kalfa/program/src/internal/registry.ts`).
- Supervision on the Cloudflare runner. The map lists it as missing.
- How the runner treats a flow that ends `normal` after `stopped`.
- That fabsh can keep a session off its person's own machine. This belongs to the agent harness client, which the map lists as missing.
- That the runner can tell a working process from one at rest. Read from Program's glossary (Deferred tool), not from runner code.
- Outside prior art here (OTP, Unix, Discord, Python, the Agent Client Protocol) is from memory. Thirty borrowed facts were checked earlier, 25 held: https://github.com/kamp-us/tea-fabrika/blob/research/flow-borrowed-claims/.kalfa/research/flow-borrowed-claims.md

### Set aside on purpose

- The screen, with the pipe and panes side by side.
- The folder tree, and how a bare name resolves at the prompt. Every path in this comment is a guess until [What is fabsh's folder tree, and how does a bare name resolve at the prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571) is answered.
- "2 of 3", and one step per item of a list.
- `save`, which would write a room's flow out as a script.
- Working out a script's args with no `args` line (type matching, a later version).
- Free text with blanks in a message to the room.
- An alias when two brought-in names clash.
- The agent harness client.
- How a `#` line that names several agents turns into shared work. It was explored and never decided, and the first run does not use it.

### Still open, and small

None of these blocks the first run.

- What a member subscribes to (everything, mentions, nothing). No lean yet.
- Who may give one person access to one room by mentioning them. No lean yet.
- Whether a child room has its own store or lives in its parent's. Lean: the parent's, about 65% sure.
- Who keeps the list of brand names, and whether a brand on one side only warns. Lean: warn, about 75% sure.
- An "always yes" for one edge, so an honest edge does not ask each time. Not designed.
- What happens to a person's steps and names when they leave a project. Not designed.
- "Join" is now a program and also the word for subscribing to a room. Fine until subscribing gets a typed spelling.

### What this cannot tell us

- Nothing here has run for real. The evidence is throwaway prototypes, three critical reviews, hand traces and the fact check above.
- The new declaration with `events` and `emit` type-checks in a throwaway prototype and has never run. How a flow hears each event once, in order, is not built.
- The worst case of 12 is a hand count.
- Nobody outside the design has written a script from a cold start. The bar was that a person understands the language in 15 minutes and an agent from one prompt. That is not tested.
- Whether one trust boundary still holds when a project grows past a few people.
- What one session per agent, per person, per room costs in money and cold starts. Not measured.
- Effect UI was read as a launch post for a public preview. It tells us nothing about processes, saved state or permissions.

### Tickets this opens

- [How is fabsh drawn on the screen?](https://github.com/kamp-us/tea-fabrika/issues/3570)
- [What is fabsh's folder tree, and how does a bare name resolve at the prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571)
- [Which package holds rooms, messages to a room and the permission check?](https://github.com/kamp-us/tea-fabrika/issues/3572). An earlier answer put rooms in libfabrika, and this design makes them part of the core. This ticket did not settle which package holds them.

### Inputs left on other tickets

Each of these already asks the question a point above leans on, so the point went there as a comment.

- [What is fabsh as a program that turns a line into a flow?](https://github.com/kamp-us/tea-fabrika/issues/3508): the script language as decided here, with no pipe, plus the checker's jobs.
- [How does every message carry its sender's identity?](https://github.com/kamp-us/tea-fabrika/issues/3509): the one permissions rule, and the unchecked point that the sender travels across a hand-off.
- [What does the Cloudflare runner need to run fabrikalfa's root program, deployed?](https://github.com/kamp-us/tea-fabrika/issues/3510): what fabsh asks of the root, and the three unchecked points about the runner.
- [What does an agent need to do one step of the run?](https://github.com/kamp-us/tea-fabrika/issues/3515): a session has one sender, and keeping a session off its person's machine.

### What the build will need

This map is plans only, so none of these is a ticket yet. They are listed so the later cut into build tickets starts from them. Sizes are rough and not measured.

1. **Program API: `events` and `emit`.** The declaration in the `Entity` shape with an `events` slot, `emit`, and outputs kept as shipped. `ci` and `merge` move over from the prototype, which only type-checks. About 15 to 25 files in `kalfa/program`, 8 to 12 agent hours.
2. **A new decision beside 0121.** Events, each one, in order, with outputs unchanged. It also replaces the room sentence of 0037. 1 or 2 files, under 1 agent hour.
3. **A flow hears each event of its steps, in order.** The runner and the `flow` program, with law tests. A restart handles no event twice. About 8 to 12 files, 4 to 6 agent hours. After item 1.
4. **The checker.** Parser, flow data and checker in `kalfa/fabsh`: `from ... use`, the fit check, no silent holes, caps, the printed worst case, diagnostics codes. About 10 to 15 files, 6 to 10 agent hours.
5. **`join` and the standard folder it ships in.** About 3 to 5 files, 1 to 2 agent hours. The path waits on the folder tree.
6. **One sender per session,** in the agent harness client. It cannot be sized, because the client does not exist yet.
7. **The root program.** `summon` hands a process over and is quiet on a repeat. A person's flow and each room's flow are its children. About 5 to 8 files, 3 to 5 agent hours. It leans on supervision on the Cloudflare runner.
8. **Glossaries and guidelines.** A new `kalfa/fabsh` glossary, Event and Flow in Program's, person against Human in Identity's, Session with a sender in Agents', and the two guideline pages that still describe the pipe. About 7 files, 3 agent hours.
