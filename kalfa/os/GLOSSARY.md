# kalfa OS

The operating system project: the one tree a project is shown as, the kinds of thing on it, and who may read, write
and use them. What a program and a process are is Program's, a room as a talk with members is [Rooms'](../kernel/GLOSSARY.md), and who a human
is belongs to Identity.

## Language

**kalfa**:
The operating system project, called kalfa OS where it has to be told apart from kalfa's loose packages. It installs
as one package, `@kalfa/os`, over one kernel, `@kalfa/kernel`, and fabsh is its shell.
_Avoid_: fabOS (its first name), `@kalfa/fabos` (a package name that was never made), the OS

**Project computer**:
The always-on **computer** ([Program's](../program/GLOSSARY.md) word) that keeps a project's state and runs its
programs. Laptops connect to it, and `kalfa project` sets it up and serves it. It is made of a **brain** and
**hands**. On a hosted project the hands are not its own: they connect from somewhere else.
_Avoid_: mini (one owner's hardware), team computer, server, host

**Brain**:
The part of a **computer** that keeps the record and decides: its work can be redone from the journal with the same
result. On an installed project it is the project's process, its database, the local code host's files and the queue.
A hosted project is a brain with no hands of its own, and hands connect to it from somewhere else. In the first
version a word for the docs, not for commands.
_Avoid_: project computer (the whole), a kind of computer

**Hands**:
The part of a **computer** that touches files, a shell or a model, so its work cannot simply be redone. On an installed
project it is the containers of agent sessions and of build jobs. Hands cannot read or write the brain's files. In the
first version a word for the docs, not for commands.
_Avoid_: worker, a kind of computer

**Kernel**:
The part of kalfa that runs processes and calls the door before accepting work.
_Avoid_: runtime, supervisor

**Door**:
The service the kernel asks whether this caller may do this work. Kalfa OS supplies it.
_Avoid_: gateway, login, permission store

**Writer**:
The host path that appends a Ledger entry, either the runner or a client. Identity records everyone behind the work
separately as the senders.
_Avoid_: sender, author, caller

**Branch pattern**:
A rule in a project's relationships that selects the branches a program may write in one repository.
_Avoid_: branch prefix, naming convention, host protection

**Delivery**:
One request to land one commit, from the first message that asked for it to the verified merge, or to the end that
came first: another commit took its place, somebody took it out of the queue, or it can no longer merge.
_Avoid_: deployment, publish, release

**Delivery attempt**:
The saved intent to ask the host once to queue a **delivery**'s change. Every attempt of one delivery asks under the
same name, so a host that keeps its first answer makes one entry only. A delivery that ends without a merge takes that
entry out before it says so.
_Avoid_: retry, job

**Root**:
The top of the tree, written `/`. It is the project: another project is another tree.
_Avoid_: `/project/<name>`, workspace, server; the root program

**Root program**:
The plain program at the top. It owns the processes no flow owns and chooses their restart policies.
_Avoid_: the root (the top of the tree), init, supervisor (Program's word for one supervised program), top flow

**Project file**:
The public details a prepared computer needs to verify a project. The file grants no access.
_Avoid_: invite, credentials, start file

**Start file**:
The project's file of `summon` lines that the **root program** reads at each deploy: `/etc/start.fab` in the tree and
`.kalfa/etc/start.fab` in the repo. At a deploy the root program starts each new name in the file once, and a deploy
never stops, replaces or brings back a process. Nobody stands behind a process that the file started. Its saved start
lets it set timers and call tools for itself. A script starts its own steps and sends to them only by its **program's
right**, and a plain program does neither.
_Avoid_: init table, boot script, unit file, supervisor spec; profile (a person's own `profile.fab`)

**Program's right**:
A reviewed row of the project's `kalfa.toml` that lets one program do one thing with nobody behind it. A message that the
program then sends is from the program, not from a person. What a person starts or sends still acts as that person.
_Avoid_: grant, permission, scope

**Step runner**:
The relation (`step_runner`) of a **program's right** that lets a script start its own steps and pass their events to its
own steps. A script that another script calls needs a row of its own.
_Avoid_: driver, runner, owner, admin

**Project programs**:
The packs and the hosts they need, given to a project as one value.
_Avoid_: registry, plugin list, catalog

**Project hosts**:
The hosts that answer some of a project's programs, with the admissions on what those hosts save.
_Avoid_: plugin, provider (Tracker's), installer

**Start message**:
The empty input a **program** gets once from whoever started it, sent as the person behind the start: by the room for a
typed line, by the script for its step. Only a program that declares the input `@wake` gets it, and a script always does.
Nobody stands behind a line of the **start file**, so none is sent there. A script of such a line begins by itself, on a
timer that is saved with its start.
_Avoid_: wake (the program glossary's own word), init, activation

**Wake**:
The hint the project sends a computer when a **room** its person has joined gets a post, or when an agent answers that
person's own mention, joined or not. It names the room and nothing else. Each open prompt there reads the room again,
with its **access** checked then. A lost wake is caught by the prompt's own look every ten seconds, or at once when the
computer's connection comes back.
_Avoid_: notification, push, event, ping

**Borrowed line**:
A script's line that starts or ends at a process its caller gave it. It stays on that process's id.
_Avoid_: lent route, remote edge, subscription

**Watch**:
What a computer keeps in memory for a script job that waits, and for each room's flow: it looks every ten seconds
whether a step said something the job or the room has not handled. For a room's flow it also looks soon after
anything that it read has grown. A look only reads, so it saves nothing. When there is
news, the computer sends the job one more **start message**, its wake-up, in the name of the person behind the job. A
room's flow gets a message that asks it to look, in the name of somebody behind that work who may still use the room.
A pause holds the message back, and the end of the job or the flow ends the watch.
_Avoid_: poll, monitor, heartbeat; wake (the hint about a post)

**Deployment program**:
The **program** a **flow** calls to see what a deployment would affect and to request **activation**.
_Avoid_: deployment policy, external installer

**Deployment policy**:
An ordinary fabsh **flow** that says how the project responds to what the **deployment program** reports.
For example, the flow can refuse a deploy that would leave a running process without its code.
_Avoid_: start file, restart policy

**Activation**:
The point when the project makes an approved **program version** its choice for new work or puts approved settings
into effect for new reads. Restoring the same settings by an approved rollback is a new activation, and saved
answers stay as they were.
_Avoid_: approval, installation

**Pinned default**:
The project's answer a job took for an argument its start left out, saved once with what it asked and the
**activation** the answer came from. The job keeps it for life, whatever the project accepts later.
_Avoid_: cached default, resolved config, snapshot

**Refused age**:
How a job ends, before any step, when a step asks for fresher answers than the **shortest interval** of the **process** that
runs now allows. The log names the step, both times and the age to give. A job that has started never ends this way: its
**provider call** waits to the **recovery deadline** for a process that checks often enough.
_Avoid_: stale start, timeout, expired

**External installer**:
The one tool outside the project **computer** for all host changes, including ordinary deployments the project
authorizes. On this project's existing service, the project owner may approve one exact release to install the
first **deployment policy** and its release handler.
_Avoid_: deployment program, repair tool

**Host owner**:
The person who can use the hosting system's controls to approve the exact plan for first installation or
emergency repair.
_Avoid_: owner (the one who controls a **room**'s **access**), project owner

**Bundle hash**:
The hash the loader will use to check a bundle's exact bytes. Repacking the same program inputs can change this
hash without changing the **program version**.
_Avoid_: program version, deploy commit

**Path**:
Where a thing sits in the tree, read from the **root** down, such as `/public/land-7`. It starts with `/`, has no
spaces and takes no quotes.
_Avoid_: address, URL, location

**Relative path**:
A **path** that starts from the **room** its line lives in, and not from the **root**. The lone dot, `.`, is that room
itself.
_Avoid_: current folder, working directory

**Room**:
A container in the tree, and the only **kind** that holds other names. Every container is a room, the system's own
included.
_Avoid_: folder, directory (Unix's words, fine in talk about Unix), category, channel

**Pack**:
A dependency the project chooses that supplies a **room** of programs. Its room holds the direct program names,
and its child rooms hold their own names, under ordinary room **access**.
_Avoid_: plugin, extension, pack settings group

The [pack loader glossary](./packs/GLOSSARY.md) gives the words for listing, pinning, locking and caching packs.

**Fabrika pack**:
The **pack** that supplies the default Fabrika workflow and its supporting programs, in `/packs/fabrika`.
_Avoid_: core pack, built-ins, standard pack

**Program name**:
The name of a program in its **room**, such as `land` in `/packs/fabrika`. It is distinct from the name a caller
gives a started process.
_Avoid_: process name, actor name, fixed pack/program pair

**Entry**:
One name in a **room**: a name, a **kind** and the id of the thing it points at, and nothing else.
_Avoid_: link, inode, record; an entry in the Ledger's sense, which is one item kept in a stream

**Kind**:
What an **entry** points at. There are four: `room`, `file`, `program` and `process`.
_Avoid_: type, file type, sort

**File**:
An **entry** of kind `file`: plain content, such as `profile.fab` or a flow script.
_Avoid_: document, blob

**File revision**:
The particular saved state of a **file** an edit starts from. Replacing the file, even by deleting and
recreating it with identical content at the same **path**, gives it a fresh revision.
_Avoid_: file version, script version, content hash

**Share once**:
The original requester lets one private agent session receive one **file revision** for a pending edit.
The agent may suggest changes to that script and its named import. The requester decides whether to save them.
_Avoid_: mount, profile access, write grant, delegation

**Top room**:
One of the seven **rooms** under the **root**: `/bin`, `/users`, `/packs`, `/proc`, `/etc`, `/public` and `/private`.
_Avoid_: system folder, mount, drive

**User**:
A human, Identity's word, as the tree holds one: one per project, with a **home** under `/users`. A person in two
projects is two users.
_Avoid_: account, member, global user

**Home**:
A **user**'s **room** under `/users`, written `~` by its owner. The user's agents sit under it, and each of the user's
computers is a **mount** in it, at `computers/<computer>`.
_Avoid_: profile (a `profile.fab` is a file in it), user folder

**Computer number**:
A computer's place in the project's own list of every computer that joined, counted from 1. It never changes, and
no later computer takes it.
_Avoid_: computer name, index, position in the tree

**Remove a computer**:
To end a computer's access from another computer. It takes out the device key that let it in, with the agents that key
let in. When that key also let in another computer that still works, or the project computer's own key, only the removed
computer's key goes. It can't be undone: the person adds a new one.
_Avoid_: disconnect, sign out, delete; revoke yourself (`revoke-self`, a computer that ends its own access)

**Mount**:
A computer's own tree, shown as a **room** in the tree of the computer it is in. What is in it stays where it was.
_Avoid_: copy, sync, share, link

**Access**:
What someone may do with a **room**: **read**, **write** and **use**. It lives with the room, and a check finds it by
the room's id, never by a path or a name.
_Avoid_: rights, mode, ACL

**Access period**:
The uninterrupted time a member could read a room, beginning at the project position where that became true.
_Avoid_: session, join, lease

**Read**:
The **access** to see a **room** and read its talk and its files.
_Avoid_: view, see

**Write**:
The **access** to post in a **room**, save files there and change its settings.
_Avoid_: edit, post, manage

**Use**:
The **access** to send an input to a process that carries the **room**, or to the agent whose settings room it is.
Every member has it in `/etc` and `/packs`, where it reaches what the start file runs and brings no start of a job and no control of one.
_Avoid_: execute, run, invoke

**Owner**:
The one who may change a **room**'s **access**. Not an agent at the start: an owner may turn that permission on for an
agent in that room.
_Avoid_: admin, moderator, creator

**Limited room**:
A **room** that only some people may read.
_Avoid_: locked, hidden, secret; private room (a room made in `/private`)

**Private room**:
A **room** made in `/private`. It starts limited to its members, and it is listed by its id with a **label**.
_Avoid_: DM, group chat, a room named by its members

**Label**:
The words a **private room** is shown by. The default is its members. It is not part of the **path** and need not be
unique.
_Avoid_: name (a room's name is part of its path), title, topic

**Child room**:
A **room** inside another room. It follows its parent's **access** until someone gives it its own.
_Avoid_: subroom, thread, nested channel

**Access file**:
The reviewed rows in a project's `kalfa.toml` that name its **rooms**, who may use them, its controls and its programs'
rights.
_Avoid_: project file (taken: what a computer needs to verify a project), policy, setup

**Approved copy**:
The project's copy of its **access file**, with the bytes it had at the commit that an installer named. A project starts
with these bytes only.
_Avoid_: deployed config

**Confirmation**:
The caller's choice about one action on an exact job and its observed effects.
_Avoid_: permission, script answer

**Send outcome**:
What happened to a previously accepted input.
_Avoid_: receipt, exit reason

**Recovery deadline**:
The one time, saved at a job's first blocked use or **provider call**, by which a serving replacement must be back. A
later block anywhere in the job, a restart, a pause or another replacement never moves it. A missing program is no
such block: a job that needs a process whose program this kalfa does not have is held until the program is back, and
that starts no deadline and moves none. At the deadline the job ends with `BindingExpired`, even when its sender lost
access or storage failed during the wait. A job paused past its deadline ends the same way when it is resumed, before
it asks any provider. It is 15 minutes from the first block. No host reads the `scripts.binding-wait` setting yet
([4009](https://github.com/kamp-us/tea-fabrika/issues/4009)). A wait for a service that never left and is still
opening after a restart has a limit of its own, as long, which is not saved as the job's. It ends the job with
`BindingExpired` too.
_Avoid_: timeout, lease, retry limit, freshness

**Provider call**:
A step's request to the process its script chose for that role. The process that gets it is saved before it leaves, with
the request's input, and no other process ever gets it. While nobody can take it, it waits to the **recovery deadline**.
A process that checks too rarely for the age the step asks for, or does not say how often it checks, cannot take it.
_Avoid_: receipt (Program's word for an accepted inbox send), dispatch, RPC

**Lost recipient**:
The process a **provider call** was sent to, once it has ended for good. The job then ends with `BindingLost`, because a
replacement cannot know what the first one did. A process that restarts is not lost: it gets the call again.
_Avoid_: replacement, timeout, expired

**Paid start**:
The project's yes to one agent turn that costs money. It is saved before the prompt is sent, and it is the only thing
that lets a turn start.
_Avoid_: admission (the check behind every write), approval, grant

**Payer**:
The human whose computer runs a paid turn and whose account pays for it. Only the payer's own computer asks for that
turn's **paid start** and reports its cost. For an agent summoned on the project's computer, the project's computer asks,
and the payer is still the agent's owner.
_Avoid_: owner, starter, asker

**Turn cost**:
What a harness reported one turn came to, in its own currency. A turn without a report has no known cost, which is
never the same as zero. A known cost never goes down.
_Avoid_: price, estimate, usage

**Turn budget**:
The dollars one job, with every script it calls, may spend on paid turns before its person is asked. It starts at the
project's `turns.budget`, 30 dollars unless the project sets another amount, and only the person who started the job
raises it. That person is also asked after ten turns with no cost in dollars that they have not looked at yet.
_Avoid_: limit, quota, allowance

**Ask wait**:
How long a step asks a service that is not reachable again before the step is refused: one minute. No host reads the
`scripts.ask-wait` setting yet ([4009](https://github.com/kamp-us/tea-fabrika/issues/4009)). A restart starts it again.
_Avoid_: timeout, recovery deadline (that one is the job's, and is saved)

**Approval page**:
The page where a person reads one request, such as a passkey check or a **manual restart**, and answers it with a passkey.
The project computer serves it, and a link to it works once, for one person.
_Avoid_: consent screen, login page

**Request code**:
The short text that the prompt and the **approval page** both show for one request, so a person sees that the two belong
together. When a person adds a passkey, only the page shows it and the person types it.
_Avoid_: PIN, one-time password
