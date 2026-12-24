---
summary: fabsh's language as it stands, with what each kind of line means, one current land.fab, the eight words, names, actor requirements, caps, endings and questions. Read it before you write a .fab line, an example or a plan that types into fabsh.
---

**Approved 2026-12-19.**

A script can use a shared project process, start a program as a step, and declare its own final answers.

This page says what a person or an agent types in fabsh, and what a `.fab` file holds. How it looks is on
[fabsh's screen](./fabsh-screen.md). What each word means is in [fabsh's glossary](../../../kalfa/fabsh/GLOSSARY.md).
Where this page and an older ticket answer differ, this page is right. Every rule here is **designed**: no fabsh code and no
flow code is on main.

## The land script

Use this version of `land.fab` in examples. Ada and Noor are people. `@scribe`, `@forge` and `@scout` are
Ada's planner, builder and reviewer. The room is `/public/land-7`.

```text
from ./work use prepare_change, build_change, finish_change
use @config

args    --ticket --planner --builder --reviewer
        --reviewMaxAge = @config.reviewMaxAge
inputs  answer start.answer
        fix builder.fix
outputs done { commit }
        stopped {}

prepare_change --ticket $ticket --by $planner as start
build_change --ticket $ticket --by $builder --reviewMaxAge $reviewMaxAge as builder
finish_change --by $reviewer --reviewMaxAge $reviewMaxAge as checks

@start: ready      -> @builder.write
@start: open       -> @checks.observe
@start: delivering -> @checks.follow
@start: stopped    -> stopped!

@builder: pushed   -> @checks.check
@builder: stuck    -> @builder.fix { notes: why } max 1 then -> stopped!
@checks: failed    -> @builder.fix { notes: why } max 3 per @checks: changes
                      then -> stopped!
@checks: changes   -> @builder.fix max 2
                      then -> ? -> @builder.fix
@checks: merge_failed -> @builder.fix { notes: why } max 1 then -> stopped!

@checks: landed    -> done!
@checks: stopped   -> stopped!
```

The [adopted program list](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/kalfa/fabsh/prototype/fabrika/PROGRAMS.md)
gives each program's inputs, results, access and cost. Landing has three direct steps:

- [`prepare_change`](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/packs/fabrika/work/prepare_change.fab) reserves
  the ticket, keeps any assignee, reads the linked change and checks for a fitting plan if there is no change.
  It may ask its planner to prepare one. It forwards planning questions through `answer`. An open change goes
  to observation, and a queued or merged change goes to delivery. A closed change without a merge stops.
- [`build_change`](../../packs/fabrika/work/build_change.fab) waits for a checked `write` or a valid `fix`. Its line
  `from . use edit, verify, push, check_push` imports the four TypeScript programs beside it in `work/`, and it starts
  a [`changerequest`](../../packs/fabrika/changerequest.fab.ts) of its own.
  [`edit.fab.ts`](../../packs/fabrika/work/edit.fab.ts) edits the files,
  [`verify.fab.ts`](../../packs/fabrika/work/verify.fab.ts) checks the result,
  [`push.fab.ts`](../../packs/fabrika/work/push.fab.ts) picks the commits that are not on the branch yet,
  `changerequest` publishes them, and [`check_push.fab.ts`](../../packs/fabrika/work/check_push.fab.ts) says `pushed`
  only when the project's own records agree. A fix goes the same way, so every `pushed` is a checked push.
- [`finish_change`](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/packs/fabrika/work/finish_change.fab) checks a
  new push by requesting CI directly. For an open change it observes existing checks and requests a new check
  only if observation confirms `unchecked`. For a queued or merged change it follows existing delivery.
  It reviews passing changes and uses `deliver` to queue an approved change or observe one already queued. Missing replies remain pending. It observes replacements before deciding whether a check is needed.
  Each passing commit is first followed in `deliver` and then reviewed. So when a newer push covers it, `review` buys
  no turn and says nothing, and `deliver` says which commit goes on. A script that asks `review` alone hears
  `stuck: a newer commit is on this change`.

The `outputs` line declares both endings. Only `@checks: landed` leads to `done!`, so `done { commit }`
carries the actual merged commit. `stopped {}` carries no fields.
`land` exposes [what its steps need](#actor-requirements) without repeating their declarations.
Its steps can read a ticket from the project's Ledger even when GitHub sync has stopped
([Tracker protocol](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030)).

A sitting in that room, traced. What fabsh prints is not designed, so the right column says what happens in plain
words:

```text
land-7> from /packs/fabrika use land
          land now works for ada, in this prompt
land-7> land --ticket 7 --planner @scribe --builder forge --reviewer @scout as t7
          refused: a name carries @, with one guess: @forge
land-7> land --ticket 7 --planner @scribe --builder @forge --reviewer @scout as t7
          the room's flow starts t7
          the planner asks a question
land-7> @t7 answer --choice "/support"
          the answer goes to the planner
          ...
          review asks for changes a third time
          t7 waits for fresh fix notes
land-7> @t7/builder fix --notes "rename the flag"
          refused: a full name is for seeing, never for sending
land-7> @t7 fix --notes "rename the flag"
          t7 sends the notes to its builder and the question closes
          review must still approve before delivery can land
land-7> pause @t7
          new work waits in t7 and its three steps and their children
land-7> resume @t7
          the same t7 continues
land-7> stop @t7
          fabsh asks Ada whether to end this t7 and its three steps and their children
land-7> stop @t7 --yes
          t7 is gone for good, its three steps and their children end, the name t7 is free
land-7> land --ticket 7 --planner @scribe --builder @forge --reviewer @scout as t7
          a new process with a new id: fresh caps and its own state; it reads the ticket and existing change again.
          an edge someone typed onto the old t7 does not reach it
```

## A caller that uses the commit

Suppose we want to check that commit again after landing. This script forwards a person's planning answer and
repair notes and then checks the actual merged commit.

```text
// A project can spend one more check on the commit delivery actually landed.
from /packs/fabrika use land, ci

args    --ticket land.ticket
        --planner land.planner
        --builder land.builder
        --reviewer land.reviewer
inputs  answer job.answer
        repair job.fix
outputs done { commit }
        stopped {}

land --ticket $ticket --planner $planner --builder $builder --reviewer $reviewer as job
ci as after

@job: done        -> @after.check
@job: stopped     -> stopped!
@after: passed    -> done!
@after: failed    -> stopped!
@after: canceled  -> stopped!
@after: unchecked -> stopped!
```

1. In `land.fab`, `checks` emits its final `landed { commit: c11 }`. The arrow to `done!` ends `job` successfully.
2. The caller hears `done { commit: c11 }` once. Its first arrow sends `check { commit: c11 }` to `after`.
3. If `after` passes, the caller emits its own `done { commit: c11 }`, as declared in its outputs.

Change `outputs done { commit }` in `land.fab` to `outputs done {}` and the caller fails its check. The input
`check` needs `commit`. Change the arrow from `@checks: stopped` to `done!` and the script itself fails its
check, since `stopped` supplies no commit.

Remove `repair job.fix` from the caller's inputs and the checker refuses it before it starts. If review asks for
help, the person must be able to submit a fix. The caller chooses the name `repair` and forwards it to `job.fix`.
Removing `answer job.answer` would similarly leave no way to answer planning questions.

## A caller that stops after one check

```text
// A project choice. Stop after one check. No planner, review or delivery.
from /packs/fabrika use build, ci

args    --ticket build.ticket
        --builder build.by
outputs checked { commit }
        stopped {}

build --ticket $ticket --by $builder as builder
ci as ci

@builder: pushed -> @ci.check
@builder: stuck  -> stopped!
@ci: passed      -> checked!
@ci: failed      -> stopped!
@ci: canceled    -> stopped!
@ci: unchecked   -> stopped!
```

`try_once` uses the direct builder. It needs a fitting plan and cannot pay a planner. It stops on a failed check.
A direct `build --ticket 7 --by @forge as patch` stays running after its `pushed { commit }` event so it can
accept a later fix. It holds the ticket's reservation until it ends. Stop `@patch` before starting a fresh
`land` on ticket 7. Both callers use the same programs with different rules about when to spend or retry.

## Principles

- **Borrow whole from Unix, Erlang and Discord.** Each open question was settled by asking what each of the three does.
  Nothing in one part is new. How the parts sit together is.
- **The first thing on a line says what the line is.** No line changes meaning because a new program was installed.
- **Everything is named.** Every script argument has a name, and every caller uses it. A script can let the checker
  work out the type from its uses.
- **A flow is data.** Steps and edges, with no `if`, `while` or `for`, so a checker can read a whole flow before it
  runs.
- **A script leaves nothing open silently.** Every declared event has a line. The runner's `ended`
  event has a rule of its own. Every automatic loop has a cap, and only a question waits for a person.
- **The prompt is the person's.** An agent never types into it, and no process holds it.

## Rules

### A line

- fabsh is the shell and also its language, as bash is. A file in it ends in `.fab`. At the prompt, fabsh checks
  each submitted line and sends one input as the line's sender. fabsh starts nothing, owns nothing and wires
  nothing ([3595](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304)).
- At the prompt, the first word or sign tells who gets the line ([3595](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304)):

```text
line                         it is                 goes to            example
@name input                  a typed input         that process       @t7 fix --notes "rename the flag"
@name: event ->              an edge               the room's flow    @ci: passed -> @reviewer.check
#                            a message             the room           # @scout is the footer fix in c11?
//                           a quiet comment       nobody             // try the footer first
from                         names brought in      this prompt        from /bin use join
use                          refused here          nobody             use @changes
one of eight words           a fabsh word          see below          pause @t7
any other first word         a program to start    the room's flow    build --ticket 7 --by @forge as builder
```

- There is one fabsh process per open prompt. The line being typed lives in the window and reaches fabsh only when it
  is finished ([3653](https://github.com/kamp-us/tea-fabrika/issues/3641#issuecomment-7797751616)). Closing a prompt ends that fabsh and nothing else. Ctrl-C clears the line being typed and
  touches no process.
- There is no `|`, `;`, `&&`, `||`, `&` or `$( )`. Two lines stand for `;`, an edge on the good event for `&&`, an edge
  on the bad event for `||`. The prompt always comes back at once, so `&` has nothing to write. An edge carries the
  field where `$( )` would ([3589](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- A caller writes each argument as `--name value`, so its position does not matter.
  Types come from program declarations, and a field's named type tells what it means. A commit cannot fill a branch.
- A `Duration` field takes a length of time. `5min` and `300sec` are equal. A typo such as `5mni` fails before
  work starts. The program declaring an argument can give it a default, used only when the caller leaves it out.
- A step can be the value of an arg. Write a **step literal**, such as `--step (land --ticket 7 --planner @scribe --builder @forge --reviewer @scout)`. Inside the
  parentheses is one unnamed start, using the same grammar as any start, including arguments and local actor
  bindings. The checker uses the original positions in the line when reporting a fault. The nested start takes
  no `as`, command substitution or sequence of lines. Quotes mark text: `--step "land --ticket 7 --planner @scribe --builder @forge --reviewer @scout"` fails for
  a Step field, and a step literal cannot fill a text field. A parenthesis opens a step literal at a token boundary,
  so `from /public/v(2) use land` keeps its path.
- fabsh checks the nested program and its arguments when the submitted line is read. The caller can inspect and
  pass that value without starting a process. In `summon schedule --hours 3 --minutes 0 --step (land_oldest) as nightly`,
  `as nightly` names the schedule. Each due time can start a fresh child from the same checked step, with its own
  identity. The literal has no parameter list or function body, and implies neither late name lookup nor a cached
  result. See the [parentheses ruling](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883454407),
  [step literal ruling](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883476915) and
  [schedule design](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642).
- A line can be turned down in three places: fabsh's own check, the permission check at the receiver's door, and the
  receiver after a race. Each is a refusal, shown only to whoever sent the line ([3606](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060)).
- `kalfa program fabsh exec --room <room> "<line>"` hands fabsh one line with no prompt open ([3595](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304)).

### Bringing names in

- An absolute path starts with `/`. A path ends at a space and takes no quotes. The root `/` is the project. Seven top rooms sit under it: `/bin`, `/users`, `/packs`, `/proc`, `/etc`, `/public` and
  `/private` ([3577](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529), [3578](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529)).
- Every import starts with `from <room> use <names>`, whether typed at the prompt, passed through `exec`, written in
  a profile or written in another script. At the prompt `from . use try_once` chooses the room the line is in.
  `from ~/bin use try_once` chooses a room in the person's home. In a script, `from . use edit, verify, push` chooses its own room.
  `from ./work use prepare_change` chooses a child room and `from .. use ci` chooses the parent.
  `from /packs/fabrika use land, ci` brings in several names from a known room.
  The line takes no `as` and has no alias. An explicit import still chooses its source if the chosen script fails
  its checks ([import ruling](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883588667)).
- A script brings in every outside name, the programs in `/bin` included: `from /bin use join` ([3584](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529)).
- At a prompt a bare first word means exactly one program, looked up in this order: a name this prompt brought in (the
  person's `profile.fab` included), then `/bin`, then every pack. Two matches among the packs are refused with both
  paths. Child room entries require their own import. There is no search path to set ([3582](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706)).
- A bare name never finds a file. A script is brought in with `from /packs/fabrika use land`, and after that `land` works wherever a
  program's name works ([3582](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706),
  [import ruling](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883588667)).
- The reviewed project tree `.kalfa/packs/` is mounted at `/packs`. The first build supplies the known pack
  `@kalfa/fabrika`. The pack has no manifest, export list or settings of its own. Each room lists its own direct
  program names. Children inherit their parent's access until
  given their own. A mount or import grants no access and starts no program.
  [Room ruling](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7898039518),
  [mount ruling](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7899244881).
- A prompt's `from` line belongs to that prompt, so two people in one room can mean different things by one word.
- At the start of a line, `use` declares an [actor requirement](#actor-requirements) in a script only, as in
  `use @changes`. It takes no room path and is refused at the prompt or in `exec`. Bare `use changes` and `use land`
  fail everywhere. The normalizer never supplies a missing dot or `@`. A line starting with `#` is still a post,
  even if its message contains `use land` ([import ruling](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883588667)).

### Actor requirements

Declare a role where the script uses it. For example, the planned `catch_up.fab` declares `use @changes` to call
the listener's `catch_up` input. Each caller exposes
[what its steps need](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675)
without repeating their `use` lines. A declared role stays required even when an argument lets the script skip a
read. Declaring a role or supplying an actor grants no permission.

Suppose a step inside `watch_request` declares `use @changes`. Here are three lines from a caller.

```text
local_listener as sandbox
watch_request --request 41 with { changes: @sandbox } as trial
watch_request --request 42 as normal
```

- `as` names a process. The `with` clause lets the script that owns `@sandbox` supply it to `trial` and its
  descendants alone. The script wires a checked route only for the operations they declare for `changes`.
  Kalfa checks the sender and permissions on every send. If `@sandbox` fails its check, `trial` cannot fall back
  to the project.
- `trial` needs no project listener. Its step uses `@changes` and cannot look up the caller's private `@sandbox`.
  The binding adds no public forwarding input. Ending `trial` ends only the steps it owns. The borrowed listener
  keeps running.
- A script's `with { changes: @x }` names an earlier step of the same script, or a role the script declares with
  `use @x`. It decides which program the call's `@changes` means: the step's, or the script's own `@x`, also when that is
  another program or version than the project's `@changes`. That program must serve every operation the call needs under
  the role, or the checker refuses at `@x` and names the step that needs the operation, the operation and the first
  aspect that does not fit. If the script has no step `x` and no `use @x`, the refusal says to add that line. A role the script uses keeps the uses
  outstanding under its own name.
  Any other name, a later step, the call's own name or a role the call leaves no use of refuses at that binding. A use
  a nested script already chose keeps its choice.
- Every `use @changes` is open when a script loads: a caller's `with`, or one further out, supplies its program, or else
  the line that starts the job does. The start is refused only when nobody does. A start file's `with` follows the same
  rule: it chooses the program, and the operations the script needs are checked. A start line with no `with` takes the
  project's `@changes`, whichever program holds that name when the line is read. Two jobs of one script can have
  different ones.
- A job saves the id of each process its start chose and the version it was checked with. A changed start file does not
  move the job while that process runs. Once the process has ended, new calls go to
  the one that takes its name, if that one is in the same room, on the same computer, and serves the operations the job
  needs. Any other gets no call, and the job waits.
- A script loads before any job has named a program for its roles. A line that names a role nobody has filled yet is an
  [open line](../../../kalfa/fabsh/GLOSSARY.md#language): what it says of the script's own steps is checked at load, and
  the rest when a start fills the role. Until then the script's worst case is `unknown`, also when the line is in a
  script it calls. A script that fills every such role with its own steps has no open line. It is checked whole when it
  loads, and a loop among those steps is refused there.
- What a role says cannot be the script's own word, because its fields are known only when a job starts. The script does
  not load with `@changes: synced -> synced`, nor with that word after `then`. Send it to a step, and let the step say it.
  `@changes: ended -> alone` is fine: every program ends the same way.
- After an update of Kalfa, a job keeps its record and waits when its own script, a step of it or a helper it still
  needs has another version, or when the job's own record cannot be read. In the start file its line names the helper,
  or says that the job, or a program it runs, has another version here. It does not name that program. A job that
  somebody started in a room and that waits for a helper gets a line there that names no process, because that one may
  be in a room the reader cannot see. The earlier Kalfa goes on with the job. The time a job may wait for a helper does
  not start meanwhile. A job that already waited before the update keeps the time limit it had, so it can run out
  ([4461](https://github.com/kamp-us/tea-fabrika/issues/4461)).
- At the prompt, a `with` works on a script. It chooses the process that holds the name when the line is sent, and the run
  keeps that process's id. The line is refused if the sender may not use that process's room. A TypeScript program started
  with a `with` is refused for now.
- A typed `@x` means the room's own step `x`. If the room has none, it means your own agent `x`, also while nobody can
  reach it, and then the process the start file's line `x` started.
  A step has its name as soon as its line is accepted, so until it starts, `@x` is refused as unknown. A choice that cannot
  be used is refused. It never gives way to another process. A connection such as `@x: done -> @y.check` joins only the
  room's own steps, so a process of the start file is refused there.
- A script typed at the prompt gets each role no `with` fills from the start file's process of that name, by its id. A room
  step or an agent with the same name neither fills the role nor hides it. As for a start line,
  this is whichever program holds that name when the line is read, and the operations the script needs are checked. It
  also has to be able to answer every argument whose default asks it, also one that the line gives, and be in a room the
  sender may use. Otherwise the line is
  refused before anything starts and says why. If the process is not running, that is:
  `@config is not running, so this cannot start. Its line is in /etc/start.fab.` One that is down and will restart counts
  as running. It keeps running when the job ends.
- A role that only a step's operation names is filled the same way, unless the project itself answers that step. If the
  project's own service has a part nobody knows, the line is refused in the start file's words, also when the start file
  has a line for the role. With neither, the line is refused and names the start line to add. When no installed program
  that the sender may read can serve the role's steps, no start line helps, so the refusal says what is missing instead:
  `plan needs "reserve", and this project does not supply it. Nothing was started.`
- No process can have a name such as `Own`, so a role called that needs a `with`. Without one the line is refused:
  `No @Own here. Choose a process for it: with { Own: @name }.` When no such program can serve it, or
  nobody can type the name in a `with` (`own watch`, with a space), the line says what is missing, as above.
- This caller inherits the need. It can name a local step `changes` without redirecting either call.
  The checker refuses `use @changes` and `as changes` in the same scope because both claim the name directly.
- With no enclosing binding, `normal` needs `@changes` in the project's
  [start file](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642). A project with only
  `@alternate` would need an explicit `with { changes: @alternate }` on that call. If a required project line is missing,
  or its program does not offer an operation the script's steps need, the checker refuses the script before any step
  starts, and names the role, the operation and what does not fit. The root reuses a running process or, after a deliberate
  stop, starts a fresh one from the current line with nobody behind it.
- Fabsh derives requirements from scripts. A TypeScript program declares the operations it needs, and Effect checks
  its handlers against that list. A missing declaration cannot count as an empty list.
- Before paid work, the checker follows each use without loading handlers. It checks the versioned operation, typed
  fields, answers and continuing events. If a listener offers only pushes, the refusal points to the step that needs
  review updates.
- Before starting `@sandbox`, the flow checks the declaration, version and resolved arguments of `local_listener`.
  If a required project service has run out of restarts, [the steps wait](#when-a-launch-waits). Once the static
  and project checks pass, the flow initializes `@sandbox` without paid work. It verifies the listener's actual
  saved start and all requirements before any paid turn.
- If a running script finds a role that can never be served (its process never held the name, or the program its start
  chose does not serve what the script's steps need), it ends with `BindingRefused`. The log names the role and the cause. The room sees only that the job ended
  ([4088](https://github.com/kamp-us/tea-fabrika/issues/4088)).
- An input whose sender may not use the job, or the room of a service it uses, is set aside alone, whether or not the
  script has started, and also when the access ends while the script takes it up, starts its steps for it or sends it
  on. The job stays as it was. The next input whose sender may use both starts the script or goes on with it. What was
  set aside is on record as `denied`, and it stays set aside after a restart or when the access comes back. A nested
  script whose own start was set aside starts with the next input that reaches it.
- If a service a running script uses goes away, or has not finished opening after a restart, the script waits with its
  inputs held. It looks again every 5 seconds until its limit, 15 minutes from the start of the wait, and once more
  100 ms before that limit. A service that is open at one of those looks is used, and the script answers its inputs in
  order, each once. One that opens after the last of them may be missed. At the limit the script ends with
  `BindingExpired` and does not look again, after a pause or a restart too. These times are fixed until a host reads
  its settings for them ([4009](https://github.com/kamp-us/tea-fabrika/issues/4009)). A process that a line names and
  that ended for good is not waited for. When it runs another version, the script waits for the chosen one, up to the
  same limit.
- Two valid edges can [form an uncapped loop](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863821371)
  when different names resolve to the same processes. Check the combined edges and caps across flows by process id
  before paid work and again in the same action that saves a connection or commits a first use after replacement.
- A watch can require a maximum age, fixed or taken from a typed startup argument. A listener started with a
  `1min` minimum for targeted checks cannot meet `30sec`, even if the file now says `10sec`. A job that asks for that ends
  with `AgeRefused` before any step starts, and does not wait. This also holds for a step inside a called script. The log says
  `Step build > push needs watch from @changes checked every 30sec, but @changes checks no more often than every 1min. Give
  1min or longer.` An age equal to the minimum passes. If the running process does not say how often it can check, the job
  ends too, and the log says so.
- An age that a called script takes from its own project default is known only once that script runs, so it is checked at that
  script's start, before its first step. A watch served by a step of the same script is not checked before the start.
- After the start, each call checks the age again against the process that runs then, also when a step of the script serves
  it. If that process checks too rarely, or does not say how often it can check, nothing is sent and the step does not run
  again. The call waits for one that is fast enough, and at its limit the job ends with `BindingExpired`. The log says the
  same line as before the start, once each time the reason changes. A step of a script cannot be replaced, so give its
  watch a longer age, or its listener a shorter minimum. A call that was sent is not checked again, and an answer that
  came stays the step's answer when it grows older than the age. In the installed product a step's call does not take this
  path yet ([4043](https://github.com/kamp-us/tea-fabrika/issues/4043)).
- At the age limit, work that needs the answer waits for a fresh check of that watch. A notification prompts the listener
  to check again. A successful read that confirms the same answer renews that watch without another change event.
  Receiving an old message cannot renew it.

### Project defaults

Both `build` and `land` default the review age from the project:

```text
use @config
args --reviewMaxAge = @config.reviewMaxAge
```

The project supplies `/etc/config` as `@config`. Its approved setting in `.kalfa/kalfa.toml` is
`review-max-age = "5 minutes"` under `[delivery]`. A start file's flag comes first, then the project's environment,
the project file and the declared default. A person's own settings file is never opened. The job reads the project's
latest [activation](../../../kalfa/os/GLOSSARY.md) once, before its first step, and saves the first permitted value
with its source. A later activation affects future jobs, and running jobs keep their saved value. Once a job has its
value, it no longer needs `@config` if nothing else uses it.
An explicit `--reviewMaxAge 30sec` skips the read. The declared role must still be compatible
and the actual listener's minimum interval must fit before any paid work.

An argument can have a type and a default together: `args --age review.age = @config.reviewMaxAge`. The operation must
take no input, send no events and answer in the argument's own type.

An argument with no default must be given, also when the script passes it only to one that has a default of its own.

Two called scripts that both leave the argument out ask apart, so they may get different values. A caller that wants
one value for both passes it.

- A sender who may not use `@config`'s room gets no value and no sign of whether there is one. Their input is set
  aside, as for any service, and the log says `Cannot get the default for --reviewMaxAge. Supply --reviewMaxAge or
  ask for access.`
- `land with { config: @other }` asks the program of `@other` for this job alone. The project must have accepted an answer
  of that program. Without one the line is refused before anything starts: `@other has no accepted answer for
  reviewMaxAge, so --reviewMaxAge cannot ask it. Supply --reviewMaxAge.` A line that gives the value is not refused
  for this. When a called script left the argument out, the line names that step instead: `so --reviewMaxAge of land cannot
  ask it.`
- If the project has accepted no answer, or none for the version that runs, the start line is refused as above. A job
  whose answer is gone when it asks ends with `DefaultRefused` before any step starts. It never fills in a value of its
  own. The log says to supply the argument.
- If `/etc/config` changes version while it runs, a job that has not asked yet still asks for the version its own start
  saved. It does not wait for that version to come back.
- `help --program land` says whom an omitted argument asks. `help --process @land` shows it as pending until the job's
  first step starts, then the value and one of four sources: start flag, project environment, project file or declared
  default. It names no file, line, activation or person.

The age measures time since the last successful observation. It does not expire review verdicts every five minutes.
See the [adopted setting design](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/kalfa/fabsh/prototype/fabrika/PLAN.md#3-the-project-supplies-review-freshness).

### Inspecting a program

[`help` and `deps`](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) are ordinary programs
in `/bin`. At the prompt each becomes a step in the room's flow. There is no automatic `--help` alias.

These prompt examples assume `from /packs/fabrika use land` and `from /etc use try_once`. A script [brings in](#bringing-names-in) the programs it calls,
including `help` and `deps`, as well as the scripts it inspects.

- `help --program land` shows short help and lists each required role once. A role has no program beside it, because it is
  filled when a job starts. `help --process @land` assumes a process named `land` is running. To inspect the running process
  named `t7` above, use `help --process @t7`.
- `deps --program land` shows who uses what and where each limit comes from. The path
  `land → work/finish_change → review` ends at the one step that uses the review age. Each new run on the same open pull
  request has a branch writer of its own today. [4595](https://github.com/kamp-us/tea-fabrika/issues/4595) is the ticket
  that would let a later run go on with that branch.
  Each run keeps its own maximum age for review observations. `deps --program try_once` shows the same need
  through the same builder. An edge can pass the typed result to another step.
  `deps` ends with `listed` and `help` with `described`. Either ends with `refused` and the reason: `invalid`,
  `unknown` or `denied`.
  Each row is one path: the slots and steps from the inspected program down to the step that needs the role, the
  role its caller sees, what that step requires and the step that serves it, or that the caller must supply it.

Both programs name only what their readers may read. The answer is an event in the room, so each person who reads that room,
and each of their agents, must be able to open the room of each program and service it names. Otherwise it is `refused` with
`denied`. `help --process` names the process behind a role. When a step of the calling script serves the role, it gives the
role alone.

For `--program`, they use the checker's declarations for the version the caller selected. Neither starts that program, reads
live settings or checks whether a listener is ready. So a listed role does not promise that a start is accepted.

### When a launch waits

For this launch, Ada supplies the project's `@alternate` listener for the `changes` role at the prompt.

```text
land --ticket 7 --planner @scribe --builder @forge --reviewer @scout with { changes: @alternate } as t7
```

Ada gets her prompt back at once. [What she can do](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864058046)
depends on what each computer has saved. Closing the prompt leaves the request or the run in place.

| What happened                            | What Ada sees                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Her computer knows it cannot send yet.   | A private waiting request. She can cancel it with `stop --request r7` before dispatch. It reserves no name.   |
| The request left but no reply came back. | The outcome is unknown. Her computer checks the original send. She can no longer cancel it locally.           |
| The room's inbox kept the request.       | A receipt. The room still has to decide whether to start the run. The receipt reserves no name.               |
| The room recorded the start of `t7`.     | Everyone in the room can follow the same `t7`. It keeps its name and id even while it waits for `@alternate`. |

- From Enter to the project's answer, one row above Ada's prompt says where the line stands, once that takes a second.
  It is `sending`, then `sent, waiting for an answer`, or `sent, waiting for connection · no need to type it again` when
  her computer has no connection. The typed line follows the words. The row offers no stop, since the job may already
  run, and it leaves with the job's own first row. A job with nothing to tell yet prints `t7 started` for her alone.
- If Noor starts `t7` first, only Ada sees her launch refused, as `t7 not started · the name is taken.` On reconnect, unchanged work continues as Ada
  under current permissions. If the work changed or was uncertain while offline, fabsh asks again.
- A live receiver or one owed a restart can accept a send. While its restart policy decides, the sender waits
  and tries [the same send](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450) again.
  If the root program runs out of restarts just as a fresh send reaches it,
  the sender can get [`NoProcess`](https://github.com/kamp-us/tea-fabrika/issues/3645#issuecomment-7835843998).
  A receipt or final refusal stands even after someone reuses the name. A timeout alone never starts a second
  run. A direct input still needs the original target id and, for an answer, the original question.
- If someone stopped [the listener for pushes and CI results](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863465465)
  and the root program is unavailable, the launch
  [waits on Ada's computer](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020).
  When the root recovers, it checks the start file again. A missing line for the listener means the launch
  is refused.
- If the start file names the listener but it has run out of automatic restarts, the room's flow can still
  [start `t7`](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861770054). Its steps wait
  until all required services are ready.
- That wait is for [one specific id](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861794802).
  On recovery, the same `t7` continues automatically as Ada once the other launch checks and current permissions
  allow it. If that listener is gone for good, `t7` ends and everyone in the room sees why.
- If the project listener passed the launch check, check the holder of the chosen name again
  [before first use](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675). A replacement
  must meet the saved requirements for the same work under current permissions. If its timing no longer fits,
  `land` keeps the builder's work, shows why it is waiting and rechecks automatically. A stop or timeout ends the
  wait and the run.
  A saved request, watch or edge keeps its original recipient.
- The [same restart rules](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861827335) cover
  the project's sync process, `@tracker`. It keeps its unfinished updates to GitHub. While it waits, Ada can still
  [read ticket 7 from the project's Ledger](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030).
  If GitHub lost the reply to a comment, [one empty read](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813)
  leaves delivery unknown. Tracker cannot safely post it again on that evidence alone.

### Steps and names

- An ordinary program step starts a process from a program, as in
  `review --by $reviewer --reviewMaxAge $reviewMaxAge as reviewer`. For this step, `as <name>` is optional. A process with no name runs and cannot be reached with `@` ([3594](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- A name carries `@` wherever it points at something that exists, also as an argument: `stop @t7`,
  `--builder @forge`. It is bare only where it is made, after `as`. A program is not a process, so a program's name is
  always bare ([3631](../../decisions/3631-a-name-carries-at-wherever-it-is-used-and-is-bare-only-where-it-is-made.md)).
- A name is a label. A process is its id: saved state and sends follow the id, a restart keeps it, and a fresh start
  under an old name is a new process that begins with nothing. A direct send or edge looks up a name once,
  when the line is read
  ([3609](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684)).
- A name emits `released` the moment its process is gone for good. A local name is then free to take again. A project
  name stays reserved for the project after its process ends
  ([3609](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684),
  [start file](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)). The process name `root`
  stays [reserved for kalfa's root program](https://github.com/kamp-us/tea-fabrika/issues/3645#issuecomment-7835821175).
- An actor name lives in a flow or at the top. A room scopes no actor names. Direct sends and edges look first among the
  flow's own steps, then at the top
  ([3594](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)). Between the two comes the
  asker's own agent, so `@scout` means the `scout` you summoned, for you alone
  ([4191](https://github.com/kamp-us/tea-fabrika/issues/4191#issuecomment-7945381599)).
- You send directly to a name in the place where it was given. A name started at a room's prompt takes inputs from
  whoever holds `use` on that room. Only the owning script can address its private steps by name, even when it
  [supplies one to a child](#actor-requirements). A full name such as `t7/builder` is
  for seeing (`ps`, `/proc`, the log), never for sending ([3580](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706)).
- A script names every arg it takes on its `args` line. With `args --ticket`, a script can pass a ticket along without
  repeating where its type comes from. Before anything starts, the checker reads program declarations to find the
  type each use of `$ticket` requires. It tries each distinct type against every use. Exactly one must fit, or the
  checker refuses the script. Line order makes no difference. Inferring the type needs no value from a running process.
- The explicit form `args --ticket build.ticket` picks the type from the named program's argument. It must also fit
  every use. A caller writes `--ticket 7` with either form of the declaration.
- If one step takes tickets and the other takes tickets or pull requests, only the ticket type fits both. If both
  steps later take either, `args --ticket` accepts either too. The explicit form `args --ticket build.ticket` keeps
  the script limited to tickets only while `build.ticket` itself means just a ticket
  ([argument types](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7833095477)).
- A script names the inputs it takes and where each one goes inside on an `inputs` line, such as
  `inputs fix builder.fix`. Each input forwards to one existing step's input. The input declares the fields it takes.
  The program declares events and final answers separately. Accepting a fix does not promise a push
  ([Tracker protocol](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030),
  [3580](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706)).
  Every `fix` input it accepts can reach the promised result. The checker finds one run that gets there while the
  steps that input needs are still running. When it finds a route but no such run, it refuses the script, says that
  it could not show the fix, and lists that route ([4183](https://github.com/kamp-us/tea-fabrika/issues/4183)).
- Landing names a planner, builder and reviewer. Review requires an independent reviewer identity and refuses
  an agent that builds in that room for that person ([3629](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536)).

<a name="named-calls"></a>

### Reading a ticket

`read_ticket` is a program from `/packs/fabrika/tickets`. A caller starts it as an ordinary step. This short script passes
on the answer it gets.

```text
from /packs/fabrika/tickets use read_ticket

args --ticket
outputs found   { brief }
        missing { why }

read_ticket --ticket $ticket as lookup

@lookup: found   -> found!
@lookup: missing -> missing!
```

The program's name is `read_ticket`, and `@lookup` is the actor that this step started. Two flows may each name
one of their steps `lookup` and read the same ticket on the project's Ledger. Each receives its own step's answer.
The project can run [`sync_tickets`](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/packs/fabrika/sync_tickets.fab)
to sync changes with GitHub, including changes saved before a caller ended. A read needs no
[`use @tracker`](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030).

In the [16-edge landing experiment](https://github.com/kamp-us/tea-fabrika/blob/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run/calls/ordinary/land.fab),
`@lookup: found -> @builder.write` sends `brief` to the writer and `@lookup: missing -> missing!` ends the flow
with `why`. The caller chooses where each answer goes. If the reader dies before saving its answer, the caller
has no evidence that the ticket is missing.

### Choosing a ticket provider

The project chooses one running provider for its ticket sync flow, `tracker`. This is an example of the project
start file with the GitHub provider.

```text
from . use config
from /packs/fabrika use listener, sync_tickets
from /packs/fabrika/tickets/providers use github

summon config as config
summon listener --repo kamp-us/tea-fabrika --min-watch-interval 10sec --catch-up-every 5min as changes
summon github --repo kamp-us/tea-fabrika as board
summon sync_tickets with { provider: @board } as tracker
```

The [provider ruling](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7900057243) uses an existing
role binding. `sync_tickets.fab` declares `use @provider` and calls `@provider.apply` for each update.
It uses the exact running process named `@board`. Ending `tracker` leaves `@board` running. A failed explicit
choice has no fallback. The project may choose `local` during rehearsal.

Before `tracker` starts, the checker verifies the actual program's inputs, events and endings. It resolves names
to process ids and checks the connections and caps across all affected flows. Two flows that pass separately
can form a loop together. Check again before saving the connections. A line typed in a room counts the same way: of a
script's line and a typed line that loop together, the one that comes second is refused.

A word of `@board` that the project itself caused, with no person behind it, starts nothing. The script saves that it passed
the word over and why, the log names the role, the event and the reason, and the script goes on.

On connection or resume, check the actor's identity, current permissions and where to start listening. A fresh
listener starts with new events. A returning one resumes where it left off. Reusing `@board` for a new process
cannot change an existing connection. A name grants no permission. The script listens from the place the project gave
the line that started it. If the process ends for good and no line hears that, the script first handles what the process
still said and then ends with `BindingLost`. If the process was over before the script's first turn, a script without such
a line ends at once: no step starts, and what the process said is not handled. With such a line it starts and handles all
of it. The line must name how the process ended: one on `ended` hears a stop or a crash, and a process that finishes with
its own last word, such as `closed`, needs a line on that word. A script with only an `ended` line ends there too.
While the last word of a process that a person stopped is not saved yet, a script with a line for any of its ends starts,
and that word then decides.

The right to use the room of `@board` comes first. While the script's person lacks it, the script starts nothing, sends
nothing and does not say whether `@board` still runs. This is the same for a process that lives, that ran out of restarts
or that ended. The wait has no deadline, unless the script was already waiting for the process: then that wait's deadline
stays. When the right is back, a running script goes on from its place. One that had not started yet starts with the next
input that reaches it. A script with no inputs has to be stopped and started again.

A process that a person stopped or killed has ended for good, also while it
still closes. One that ran out of restarts has not: the script waits for it up to the same 15 minutes, and what it had
already chosen for the process is kept and arrives once if a person restarts it. The script never moves to a new process
of that name.

At runtime, a well-typed success still needs evidence for the linked issue and must match the exact outstanding
update. A failed or inconclusive check stays distinct from agreement. A later read can show agreement at that time
but cannot prove which write caused it
([verification ruling](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863748095)).

The [listener](#actor-requirements) and the ticket provider have separate jobs. `land` and `read_ticket` take
a project ticket and need no provider argument. An outside issue is brought into the project by
[explicit import](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863537479).

### Outputs

- A caller sees the [same four parts](../../decisions/3654-a-programs-declaration-is-four-maps-from-a-name-to-a-plain-schema.md)
  for a script as for any other program. The [actor requirements](#actor-requirements) travel alongside the
  args, inputs, events and outputs.
- A script declares every final answer and its fields on the `outputs` line. In `land.fab`, `done { commit }` promises
  one field and `stopped {}` promises none. In the reader, `found { brief }` and `missing { why }` promise different
  fields. The checker looks at every arrow to each ending, including a `then` after a cap. Every event that takes
  such an arrow must supply all the fields promised for that ending with compatible types. The checker refuses
  an undeclared final name, including a misspelling such as `faild!`.
- For each ending, the checker infers its field types from the events that can take its final arrows. If several
  routes give different compatible cases, the caller using that field must accept all those cases. Its type does
  not depend on routes to other endings.
- When a final arrow fires, the flow saves the declared field values. Its one final answer carries those values and drops
  all other fields. A later change cannot alter them. An edge listens to an event and never reads a step's current output.
  This generalizes the earlier [`done` guarantee](../../decisions/3678-a-flows-done-event-carries-its-declared-outputs.md)
  to each declared ending ([ending outputs ruling](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7835951184)).

### Edges, caps and the worst case

- An edge has an event on the left and an input on the right: `@ci: passed -> @reviewer.check` reads "when ci emits
  passed, send reviewer the input check". A bare word on the right, with no `@`, means the flow itself emits that
  ordinary event and keeps running. Add `!` after an event name to emit the event and end the flow
  ([ending rule](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7835757651)).
- A [new edge starts live](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863418222).
  It takes only matching events the source saves after the edge takes effect. It takes effect at the position the
  project gave the saved line, however long the room then takes to answer it. The flow keeps the source's
  position at that point. If the reply is lost, a retry finds the same starting place.
- Suppose Ada starts CI and a reviewer for ticket 7 as two steps at the room prompt. CI saves a pass for `c12`
  with no edge to the reviewer. Ada posts `# @scout why did c12 miss review?`. Scout can inspect the history
  they may read. Asking why leaves the flow and the original work alone.
- If Ada adds `@ci: passed -> @reviewer.check`, the new edge starts with the next pass, even if the room
  first hears about `c12` after recovery. Reviewing `c12` takes an explicit request. An edge already in place
  when CI saved the pass catches up from where it left off. Permissions, pauses and
  [paid turn rules](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863302347) still apply.
- An automatic send is checked like a TypeScript call. The event must carry every field the input takes, by name,
  and extra fields are dropped. Where the two ends differ the edge writes the mapping: `{ notes: why }` ([3589](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- A script handles every declared event and final answer its steps can emit. The checker names any missing line
  and refuses the file. A line for the runner's `ended` event is optional. At a prompt lines arrive one by one, so
  an event may have no edge yet. It is then a notice ([3589](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886), [3606](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060)).
- Two edges on one event are allowed. The flow handles the event in one go and never twice.
- A loop is an edge that points back. Every automatic loop needs a cap. A cap is optional when every trip back
  needs a fresh answer from a person. The checker follows paths through called scripts too. Any way back that
  skips the question needs a cap ([automatic retries](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7830599361)).
  `max 3` counts for the whole flow. `then ->` says where the event goes once the cap is used up, and a long
  line breaks before `then` ([3589](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- A used-up cap stays used up. Answering a question does not refill it. Only `per` refills one.
  In `land.fab`, `per @checks: changes` gives three fresh CI fixes each time review asks for changes.
  The two automatic review fixes, single stuck retry and single merge repair have their own caps.
- fabsh prints a flow's worst case in one line when the flow starts. It counts automatic rounds before the next
  question or ending, not dollars, and it is `unknown` unless whatever refills a cap must itself stop or ask. It is
  `unknown` too while a line names a role nobody has filled.
  The count must include loops inside the called scripts.
- One check of a script does a fixed amount of work, counted in steps and not in time, so a script passes or fails
  alike on every computer. A script that needs more is refused as too large. The proof of the worst case has a part of
  its own: when that runs out, only the printed count is `unknown`, and everything else is still checked.
- The prompt makes the same check as the room before it saves a start, with the roles the line names. What the room
  would refuse is answered there. If a saved line is still refused later, the start is refused and the room goes on.
  A line on a borrowed process is checked by that process's id, together with the lines of every running job that
  shares it.
  It is read with the program that process runs, whatever the project names for the role. A line that does not fit it is
  refused at the start, at that line, also when the line is in a called script.
- A program must not emit the same event twice for one thing that happened. The flow never drops look-alike events,
  and the caps are the net under a program that repeats itself.
- No step retries by itself. When the current turn ends without an answer, the step emits `stuck { why }` once.
  This includes a confirmed interruption by a restart. If an agent goes quiet and
  [the outcome is unknown](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020),
  the step waits for evidence or a person's choice without reporting `stuck` or using a retry.
  An automatic retry is a capped edge. `land.fab` gives a stuck builder one more turn in the same folder and conversation
  ([the hands answer](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955)).

### Adding an edge with an agent

- In the [first run](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863503586), Ada works with
  Forge and Scout on ticket 7. Alongside the run named `t7`, she starts `ci as after` at the room prompt and posts
  `# @scout when this lands, check the merged commit too`. Scout proposes `@t7: done -> @after.check`.
  Ada can approve that exact edge in the room without retyping it. Her approval connects the two room steps.
  It grants no review or merge approval. If `t7` then emits `done { commit: c11 }`, `after` checks `c11` once.
  If `t7` saved `done` before the edge took effect, checking that commit takes an explicit request.
- In the [CI and reviewer example](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863459191),
  Ada can post `# @scout send future CI passes to review`. Scout proposes `@ci: passed -> @reviewer.check`.
  The question shows Ada the exact edge and explains that each future pass can start a paid review.
  The mention grants no extra access. The proposal starts no work.
- The [room keeps the question](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864006157),
  the exact edge, both step ids, who asked and who proposed it. Ada can still answer after Scout's session
  ends, after everyone closes their laptop or after the room's flow recovers. Showing the question again costs
  no agent turn.
- Only Ada, Scout's person, can answer this proposal. Someone else's answer leaves her question open.
  The room checks the current permissions of everyone behind the change. Revoking access that Scout needs
  blocks the change. Restoring access cannot revive the old proposal.
- An unrelated edit leaves Ada free to approve the original question. If the work or its cost would change,
  the room shows the difference and asks for a fresh decision. A new step with the same name has a different
  id and cannot inherit the proposal.
- If [Noor joins](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863528156) and connects the
  same two steps for the same work, the room keeps Noor's edge and its starting position. It shows who
  added the edge and closes the question. Nobody answered for Ada. A late answer cannot start a second review.
  If Noor [adds the edge and then removes it](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970),
  adding it again needs a fresh decision.
- On approval the room checks the current flow and adds the edge in one action. It uses the
  [same input and permission checks](../../decisions/3427-people-and-agents-are-equal-callers.md) as when Ada
  types an edge directly. The room shows who answered. A retry after a lost reply finds the saved decision
  and the original starting position. It never puts back a removed edge. The edge can keep working after
  Scout's session ends without another model turn.

### Endings, questions and notices

- A script chooses the names of its endings. `-> found` emits an ordinary event, while `-> found!` emits the event
  and ends the script. The bang appears only on the right of an arrow. The caller listens for `found` in either
  case. `done!` and `stopped!` are conventions under the same rule, and no name implies success or failure. A reader
  with only `found` and `missing` endings emits no additional `done` or `stopped` event
  ([ending rule](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7835757651)).
- Only a question waits for a person. In a script it names the step and input that receive the answer, even after
  a cap. Write `@builder: stuck -> ? -> @builder.fix` for a direct question. The event supplies `why` for the
  question. The named input asks for `notes`, which the person supplies fresh. The checker refuses a
  bare `then -> ?` or `-> ?` and points to the missing destination
  ([question spelling](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7830992315)).
- The automatic send and the answer can name different inputs. In `land.fab` the first two requests for changes
  pass the reviewer's notes to the builder. The third and fourth each wait for a fresh answer. A direct question
  such as the one above can ask each time the builder gets stuck. Add `max 2 then -> stopped!` after
  `@builder.fix` to ask twice and stop on the third distinct stuck turn.
- [Each question must have a way to answer it](../../decisions/3684-a-script-must-leave-a-way-to-answer-each-question.md).
  Before a script starts, the checker follows the inputs through every script it calls. The outer script must
  declare a public input that reaches the exact destination named by each question. In `land.fab` that input is
  `fix` for review repairs and `answer` for planning questions. A caller may expose `fix` as `repair`. Sending
  the same fields to an unrelated step does not count.
  The flow checks permission and the exact open question when the answer arrives.
- A notice is an event that no edge in the room's flow took, shown as a plain line in the room. A notice blocks no
  one ([3606](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060)).
- When a step is gone for good, the runner reports `ended { reason }`, with Program's exit reason. This happens
  when its restarts run out or someone stops or kills it. A crash that still allows a restart takes no such route.
  A script may handle `ended` by writing a line for it, such as `@lookup: ended -> interrupted!` with
  `interrupted { reason }` declared in its outputs.
- If a step ends without a saved final answer and the script has no line for `ended`, the script and the steps it
  owns end. Its caller hears `ended { reason }` in turn, until a script handles it or the room's flow shows a notice
  saying what ended and why. The room stays open. The checker knows this route at each level. Only an explicit
  final arrow produces a script's declared answer. The runner never chooses an output name for the script. If
  `lookup` in the reader example runs out of restarts before answering, neither of its two result lines runs.
  The reader ends and its caller hears `ended`. The project's `@tracker` integration keeps running.
  [Progress 21](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7837069057) replaces the
  [earlier `stopped { why }` fallback](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060).
- For the same step id, the first final result saved wins, even across restarts. The result and its delivery id stay
  the same across retries. The caller acts on it once, whatever order the notices arrive in. An exit after a final
  answer was saved stays visible for debugging and can neither fire an `ended` arrow nor end the caller by default.
  If the permanent exit was saved first, a late answer does nothing. An unfinished save does not count. An ordinary
  `found` event leaves the step running, as does a crash the step can recover from. A fresh process with the same name
  has a different id
  ([Progress 22](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7837368056)).
- In the reader example, suppose the reader also declares `stopped {}` and adds `@lookup: ended -> stopped!`.
  If `lookup` saves its final `found` answer for ticket 7 at revision 2 and crashes, the reader saves its own
  `found` once, even if the exit notice arrives first and the final answer arrives twice. If the permanent exit
  was saved first, only the stop line runs and the late answer has no effect. The same rule applies to programs
  and scripts.
- A flow is gone for good on any final event, an unhandled exit of an unanswered step as above, `stop` or `kill`.
  The steps it owns end then, last started first, each asked first and then killed. A restart leaves them alone
  ([3610](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684)).

<a name="the-seven-words"></a>
<a name="the-nine-words"></a>

### The eight words

- The eight words fabsh reserves are the [first seven](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675),
  `ps`, `summon`, `pause`, `resume`, `stop`, `kill` and `exit`, and
  [`disconnect`](https://github.com/kamp-us/tea-fabrika/issues/3852#issuecomment-7974619850).
  A word adds nothing to a flow, and no program can take its name ([3610](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684)).
- The test for a word: a word sends an input to something that always exists and leaves nothing in the room's flow.
  `disconnect` is the one that changes the flow: it takes a connection out.
  `summon` sends the root program an input that carries a step. A program line starts a process that becomes a step. So
  `summon` stays a word and `schedule` is a program in `/bin` ([3725](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)).
- `disconnect @ci: passed -> @reviewer.check` removes that connection. Anybody who may start a job in the room may type it,
  whoever connected it: that is `use` on the room, and in `/etc` and `/packs` no visitor has it. From the moment the project saved the line, the room chooses nothing more for the connection. What was
  chosen before keeps its fate ([3852](https://github.com/kamp-us/tea-fabrika/issues/3852)).
- The line is found by its words, so it can still be removed when a step is gone. The newest one goes first. If its map or
  limit differs, fabsh says what differs and shows the line to copy. Typing the connection again starts a new one.
- While the room is down the line is refused, and the person types it again. A line that waits always knows its connection.
- `disconnect` alone lists what is connected, oldest first, each as the line that removes it. It works at a prompt and
  through `exec`, never in a `.fab` file.
- The room says who connected and who disconnected each line. When somebody behind a connection loses `use`, it ends
  for good, and the room says so once.
- The kernel handles the [process controls](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862193635)
  `pause`, `resume`, `stop` and `kill` with the same permission checks at the prompt and through `exec`. They reach
  named work only. Neither a private step inside a script nor the room's shared flow is a target.
- People and agents can pause or resume named work with [ordinary room access](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862251432).
  The kernel checks `use` on the room for everyone behind the request. An agent can clear a teammate's pause.
  Waiting work gains no budget, approval or new identity.
- `pause @t7` holds new work in `t7` and every process it owns, at any depth. Noor's `t8` and shared services keep
  running. [Accepted messages wait](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862024237).
  Both the messages and the pause survive a restart. A change already in GitHub's merge queue may still merge.
- Each process has [one shared pause](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7861958366).
  `resume @t7` clears only `t7`'s own pause. A child with [its own pause](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7861936740)
  still waits, as does any process with a paused ancestor.
- A program can still name an input `pause` or `resume`. For example, [`@nightly pause`](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)
  holds future starts while the schedule's running child continues. `pause @nightly` covers that child too.
- For a named flow, `stop @t7` and `kill @t7` ask for [confirmation](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862220832).
  The question shows which run and steps will end and what else may happen. If a change is already in GitHub's queue,
  a stop [tries to withdraw it](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681). A kill can leave it queued.
- At the prompt or through `exec`, `stop @t7 --yes` and `kill @t7 --yes` give the default typed confirmation.
  [Use `--yes` on the first command](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862294651)
  to accept the run that holds `t7` when fabsh looks it up. A retry can only end that run, even if the name changes hands.
- When `--yes` answers a question, the caller, room, action, run and consequences must match that question.
  If another run holds the name, fabsh refuses. If the consequences changed or the answer could fit more than
  one question, it asks again. A stale or ambiguous answer can never become a fresh command.
- In both cases the kernel checks current access and project policy. If the project requires a passkey, the
  passkey must cover the exact action even with `--yes`. The caller need never type a process id or question id.
- `summon <program> as <name>` starts a process and hands it to the root program, so it outlives the flow that
  summoned it. It is quiet when the same program already holds the name, so a profile read at every login does not
  fail on day two ([3592](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- `summon agent --harness claude_code --model <model> --effort high as scout` starts the asker's own agent, `@scout`. It
  runs in its own room, `/users/<person>/agents/scout`, whatever the asker may do in the room they typed it in. It is the
  one line that names a harness, a model and an effort, and `--effort` may be left out. It
  [answers each time](https://github.com/kamp-us/tea-fabrika/issues/4387#issuecomment-7969651577) that the agent runs,
  also when it ran already. The same name with other settings is refused.
- `stop @scout` and `kill @scout` mean a job of the room first. They reach the asker's own agent only when the room has no
  such job now. If the room had one before, fabsh says that `@scout` is an agent and asks. If it never had one, the agent
  ends with no question. A `--yes` ends an agent only as the answer to that question, so a late `stop @scout --yes` meant
  for a job that is over [ends nothing](https://github.com/kamp-us/tea-fabrika/issues/4387#issuecomment-7974735450).
  A `--yes` sent before that whole question [is on the screen](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8016134731)
  ends no agent either. The question still comes, and the next `--yes` answers it.
- While the root program needs a manual restart, a new `summon` that needs it [waits on the asker's Mac](https://github.com/kamp-us/tea-fabrika/issues/3645#issuecomment-7835761025).
  Only the asker sees a line like `to you · waiting for root · stop --request r7`. Closing the prompt leaves the request
  waiting. It can run while the asker is away. If it still waits on return, fabsh shows it again.
- [`stop --request r7`](https://github.com/kamp-us/tea-fabrika/issues/3645#issuecomment-7835821175) cancels only that wait.
  If the request already left, fabsh says so and stops no process.
- A project's start file is `/etc/start.fab` in the tree and `.kalfa/etc/start.fab` in the repo. It is the one place
  where a project's names are made, with `summon` lines, and every `summon` there needs `as <name>`. At a deploy the root
  program starts each new name once ([3725](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)).
  See [the ticket provider examples](#choosing-a-ticket-provider) for a start file with the GitHub provider.
- `stop` and `kill` are final for every process. Only a crash is restarted ([3610](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684)).

### Manual restart

- When automatic restarts run out, [supervision offers recovery](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970)
  for `@root` and shared project services such as `@tracker` and `@changes`. Closing the prompt leaves the offer
  open. A person with current permission approves one more attempt with a passkey. Two approvals or a lost
  reply still give that process one attempt for that failure. A stop before the attempt cancels it.
  If the same step crashes again, it needs fresh approval.
- Every project member starts with permission to approve recovery for
  [shared project services](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7861827335) and
  [the root program](https://github.com/kamp-us/tea-fabrika/issues/3645#issuecomment-7835843998).
- The process keeps its id, arguments, journal, children and any pause. It gets a new pid and retries the
  interrupted step first. Its program decides how to catch up. The approver lends no permissions to the work.
- If fabsh cannot open, `kalfa program restart @root` in a terminal reaches the same pending approval through
  the protected service. It cannot force a healthy root to restart. Healthy children keep running.

### Rooms, people and agents

- A room is a place. Each step or edge typed there adds to [one shared flow](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886).
  The root program [starts it on demand](https://github.com/kamp-us/tea-fabrika/issues/3687#issuecomment-7837027205)
  at the first permitted step or edge.
- If the process running the room's flow fails, [kalfa recovers the same flow](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863302347)
  with its id and saved work, even with every prompt closed. Automatic retries are bounded. Kalfa is responsible
  for fixing persistent faults. Room members never have to restart the flow.
- During recovery, only work that cannot safely proceed waits. Independent runs, reads and direct inputs can continue.
  A reachable room can [keep a post](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118)
  even when its flow cannot take a line.
- For example, Ada starts `t7` with the usual permission and budget checks. On recovery, kalfa checks the
  current ask. It rejoins Forge's running turn or uses that turn's saved answer. If the outcome is unknown,
  kalfa checks what happened and waits. Ada can still read ticket 7.
- A [wake, saved send or passkey for service recovery](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864058046)
  never authorizes another paid turn. When the outcome is unknown, an authorized person can stop the run
  or use a passkey to approve a [replacement turn](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020)
  separately. Show the amount at stake, known spend and budget. The original turn may still cost money.
  Once replaced, its late answer or interruption stays in the history. Neither can advance the run or spend
  a retry. Any late charge belongs to the original turn. Revoking a grant stops new work under it.
- A `#` line posts a message to the room the prompt is in. An `@name` inside it is a mention, and a process hears it
  only if its declared inputs take `mention` ([3593](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- A person is a program like any other. Logging in starts their flow, and `profile.fab` in their home fills it one
  line at a time ([3593](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
  A line that fails is reported and skipped, so a broken profile never stops a login
  ([What is a flow's data, and does a ticket's run run as one flow?](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)).
- An agent lives under its person, at `/users/<user>/agents/<agent>`. Its model and effort are whatever its person
  set. Changing them is a typed input to the agent that asks first
  ([What is fabsh as a program that turns a line into a flow?](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304)).
- Whatever a process does for an input, it does as that input's sender, and a message carries everyone behind it
  ([3590](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886), [3617](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969)).
- An agent's [default mode is ask](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536).
  Its own lines and proposed edges wait for its person's approval. A step in a flow the person started can
  emit events without asking again. Automatic edits in auto mode wait for a later build.
- Answering a question, setting a mode, changing access and changing an agent's config are permissions that
  start off for agents. The first language has no spelling for setting one
  ([3630](../../decisions/3630-no-rule-in-fabsh-names-a-kind-of-member-the-four-things-closed-to-agents-become-permissions-that-start-off.md)).

## What this page cannot tell us

- The [argument type experiment](https://github.com/kamp-us/tea-fabrika/blob/81eda5caf7522d1938fdcb1c33cececfcc925447/kalfa/program/prototype/flow-run/calls/order.ts)
  checked shared types and their declared cases. It cannot tell whether arbitrary schemas describe the same type.
- The [output experiment](https://github.com/kamp-us/tea-fabrika/blob/0b5c067d9009313386e8fba30b39ef05930117c9/kalfa/program/prototype/flow-run/tracker/outputs/README.md)
  used simulated events. It cannot show that a real run delivers `done` after a crash.
- The [ending checker](https://github.com/kamp-us/tea-fabrika/blob/d1b55906e8b84c12a4d50b9ca058d06e9237cc5e/kalfa/program/prototype/flow-run/calls/endings/README.md)
  checked every final arrow in the experiment, including cap fallbacks, against sample declarations and projected
  the promised fields. It refused to send a `missing` answer to the builder and to use `replaced { head }` as
  `failed { why }`. Real actor execution, payload validation and delivery after a crash remain unverified.
  Compatibility with `outputs head`, scripts with no declaration, and whether an ordinary event can share an ending's
  name remain open.
- The [SQLite comparison](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863433439) checked the first saved
  result in 33 cases with separate databases, repeated deliveries and reopening both databases. It recorded the
  same actions with an ordinary reader as in the earlier trial. It did not run a builder, read live ticket history
  or sync with GitHub.
- The [watch experiments](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) used
  simulated listeners.
  The `with` and inspection examples show the working spelling. The [parser](https://github.com/kamp-us/tea-fabrika/issues/3774)
  and delivery to live listeners still need testing together.
- The [recovery trials](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/README.md)
  model failures, races and lost replies. The [recovery rules](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970)
  still need tests on the Mac mini with two clients, real agent turns and a deployed service.
- The [step literal comparison](https://github.com/kamp-us/tea-fabrika/blob/b973e356d123e9a4f04b8ef2716530df0b7e9069/kalfa/fabsh/prototype/parser/steps.md)
  checked the parentheses form with example declarations, including quoted text and paths containing parentheses.
  Parser recovery limits and user comprehension remain untested. The production schedule still comes after the first run.
- The provider binding experiment checked simulated actors and connections. Live providers, runtime identity checks
  and saving the combined connections as one change remain unverified.
- The [adopted rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7900979840) ran
  the landing scripts against local stand-ins. Its checks cannot establish real permissions, paid turns or actual
  delivery across computers. Both acceptance runs remain part of the build.
- What `ps` prints for a process remains open.
- The bar was that a person understands the language in 15 minutes and an agent from one prompt. Nobody outside the
  design has written a script from a cold start.
- How fabsh presents an answer and the controls a person uses to give it belong to
  [the shared controls discussion](https://github.com/kamp-us/tea-fabrika/issues/3636).
- Showing a notice when an edge sends to a gone step remains a proposal.
- How a person joins or forks a room from a line is not designed.
- With no `$( )`, a value sent by hand is copied off the screen. The first run will tell whether that hurts.
- Whether a name that is free at once needs a guard: someone types `@t7 fix` a minute after a fresh start and reaches
  the new flow.
- A project's names, the ones its start file makes, are kept for the project. Refusing a person's own process under
  one is built after the first run ([3725](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)). Not ruled: whether a name must match exactly, and what other names
  are kept back.
