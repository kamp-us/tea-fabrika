# Glossary map

This is the map of the project's words. It names the contexts, says where each context's glossary
will live, and says how the contexts relate. It defines no term. The rule for it is.

**Draft.** This context list is being checked with Event Storming on real flows. Borders may move.

Each context gets its own `GLOSSARY.md` when its words are decided, and not before. Twenty-nine exist so
far: Window, Keys, Tracker, Rooms, Packs, fabrikalfa, Shared names, Ledger, Program, Identity, Transport, Permissions, Delivery, Incidents, Reconciliation, Secrets, CI, Source control, Conversation, Code hosting, Configuration, Diagnostics, CLI, Code quality, Telemetry, Agents, Markdown, kalfa OS and fabsh. Its shape is in the `domain-modeling` skill's
[`GLOSSARY-FORMAT.md`](../../.agents/skills/domain-modeling/GLOSSARY-FORMAT.md), adapted for this repo in
[PR 1668](https://github.com/kamp-us/tea-fabrika/pull/1668). In short:

```md
# Context name

One sentence on what the context is.

## Language

**Term**:
What the word means here.
_Avoid_: the words to use instead
```

Each term is a `**Term**:` line, its meaning, and an `_Avoid_:` line, with no blank line inside the
term. When a glossary is made, its line below becomes a link, in the same pull request. The old
file, about 700 lines and 460 terms, is in git history. It is not a source: the words get decided
again, one context at a time.

The paths below are leans. A glossary may land beside the code it names, and its pull request
moves the line here if it does.

## Contexts

- **fabrikalfa** ([`fabrikalfa/GLOSSARY.md`](../../fabrikalfa/GLOSSARY.md)): the app that runs this repo's own
  work, and the GitHub App identity it acts as. An app, not a kalfa package.
- **Shared names** ([`kalfa/GLOSSARY.md`](../../kalfa/GLOSSARY.md)): the few words every context
  uses with one meaning, such as stream, platform and replica. A small shared kernel.
- **Ledger** ([`kalfa/ledger/GLOSSARY.md`](../../kalfa/ledger/GLOSSARY.md)): the record of facts, and the
  waits and transactions built on it.
- **Program** ([`kalfa/program/GLOSSARY.md`](../../kalfa/program/GLOSSARY.md)): what a program is,
  how it runs as processes, and what happens when one fails.
- **Dispatch** (`kalfa/dispatch/GLOSSARY.md`): handing machine work to hands: tasks, the hands that take them by what
  they have, and each task's states.
- **Pipeline** (`fabrika/programs/pipeline/GLOSSARY.md`): the steps a ticket goes through from filed to
  merged.
- **Tracker** ([`kalfa/tracker/GLOSSARY.md`](../../kalfa/tracker/GLOSSARY.md)): tickets as a person sees them: triage,
  statuses, assignees, links, criteria and done, and questions put to a person, in Linear's words. The built-in
  tracker program speaks them.
- **Records** ([`kalfa/records/GLOSSARY.md`](../../kalfa/records/GLOSSARY.md)): the docs a repo's
  agents read: each record kind, where it lives and what goes in it.
- **Markdown** ([`kalfa/markdown/GLOSSARY.md`](../../kalfa/markdown/GLOSSARY.md)): a Markdown file as a
  thing code reads and writes: its frontmatter, its body, and the body as a tree.
- **Window** ([`kalfa/window/GLOSSARY.md`](../../kalfa/window/GLOSSARY.md)): what a person sees and works in: a window
  on one project, its workspaces and panes, the window manager that lays them out, and the chassis around them.
  Fabrika's window and the ops dashboard both speak it.
- **Keys** ([`kalfa/keys/GLOSSARY.md`](../../kalfa/keys/GLOSSARY.md)): how a key a person presses becomes one input
  sent to one process: bindings, key tables, the prefix key, modes and the key order.
- **Delivery** ([`kalfa/delivery/GLOSSARY.md`](../../kalfa/delivery/GLOSSARY.md)): getting a change request onto
  main safely, in an order we choose.
- **CI** ([`kalfa/ci/GLOSSARY.md`](../../kalfa/ci/GLOSSARY.md)): one CI execution for one commit (a build), its
  pieces (jobs), and choosing which builds start first (priority class, slot, seating, floor, triage).
- **Identity** ([`kalfa/identity/GLOSSARY.md`](../../kalfa/identity/GLOSSARY.md)): who is acting:
  keys, clients, and the humans and agents they act for, in one project, and who is behind an outside account.
- **Transport** ([`kalfa/transport/GLOSSARY.md`](../../kalfa/transport/GLOSSARY.md)): how values
  move between two places: socket, connection, gateway and frame.
- **Permissions** ([`kalfa/permissions/GLOSSARY.md`](../../kalfa/permissions/GLOSSARY.md)): what a
  subject may do: relations, relationships, permissions built by union, intersection and arrow, checks and roles.
- **Configuration** ([`kalfa/config/GLOSSARY.md`](../../kalfa/config/GLOSSARY.md)): the values an app's programs run
  with, read from flags, environment variables and two files, and where each one came from. It never reads a host.
- **Reconciliation** ([`kalfa/reconciliation/GLOSSARY.md`](../../kalfa/reconciliation/GLOSSARY.md)): the
  project's kalfa config says what should be true (desired state), it is compared with what is live,
  and drift is reported or reconciled.
- **Incidents** ([`kalfa/incidents/GLOSSARY.md`](../../kalfa/incidents/GLOSSARY.md)): an incident and its
  severity, the alerts that open and resolve it, its fixes, and paging the people who run it.
- **Secrets** ([`kalfa/secrets/GLOSSARY.md`](../../kalfa/secrets/GLOSSARY.md)): a value few may read, known to others only by its name;
  fetched, or used to sign without leaving.
- **Conversation** ([`kalfa/chat/GLOSSARY.md`](../../kalfa/chat/GLOSSARY.md)): hearing and answering people in a channel:
  of a chat app someone else runs, or of a pull request's comments (the comments under a line of code included). Not
  the system's rooms.
- **kalfa OS** ([`kalfa/fabos/GLOSSARY.md`](../../kalfa/fabos/GLOSSARY.md)): the one tree a project is shown as: rooms, the
  kinds of thing in them, and who may read, write and use them.
- **fabsh** ([`kalfa/fabsh/GLOSSARY.md`](../../kalfa/fabsh/GLOSSARY.md)): kalfa's shell and its language: lines,
  scripts, steps, edges, caps and endings, the question, the notice and the refusal, and the six words fabsh knows by
  itself. Built on Program's event and flow.
- **Rooms** ([`fabrika/packages/libfabrika/src/rooms/GLOSSARY.md`](../../fabrika/packages/libfabrika/src/rooms/GLOSSARY.md)):
  Fabrika's own rooms: who is a member, joining, leaving and forking, and the lines that show who is here and what
  they are doing. The path waits on mapping Fabrika's own words, and may move.
- **Packs** ([`fabrika/packages/libfabrika/src/packs/GLOSSARY.md`](../../fabrika/packages/libfabrika/src/packs/GLOSSARY.md)):
  how Fabrika bundles programs: a project lists, pins and locks each pack as a dependency. Fabrika's word, never
  kalfa's; built from Configuration's, Program's and Source control's words.
- **Source control** ([`kalfa/git/GLOSSARY.md`](../../kalfa/git/GLOSSARY.md)): git itself, in git's own words:
  repository, ref, commit, push, rebase. Not GitHub.
- **Code hosting** ([`kalfa/codehost/GLOSSARY.md`](../../kalfa/codehost/GLOSSARY.md)): what a remote host adds on top of git: a proposal
  to merge one ref into another, reviews, the host's checks, its rules, and access grants
  (short-lived credentials the host gives out). Built from Source control's words.
- **Diagnostics** ([`kalfa/diagnostics/GLOSSARY.md`](../../kalfa/diagnostics/GLOSSARY.md)): what a package reports
  about a place, for an agent to act on: a diagnostic's code, severity, message, place and hint.
- **CLI** ([`kalfa/cli/GLOSSARY.md`](../../kalfa/cli/GLOSSARY.md)): the `kalfa` command, which finds each
  package's subcommand, and the contract every subcommand keeps: root name, failure and exit code. It prints
  Diagnostics' diagnostics.
- **Code quality** ([`kalfa/quality/GLOSSARY.md`](../../kalfa/quality/GLOSSARY.md)): what a repo's tests are
  built from (laws, depth, recorder, stub, test database), and the checks that show its code and tests are good:
  plants, lint rules and size limits.
- **Telemetry** ([`kalfa/telemetry/GLOSSARY.md`](../../kalfa/telemetry/GLOSSARY.md)): what every step of every kalfa
  package did: traces made of spans, the trace stamp and build stamp on ledger entries, and where spans are kept.
- **Agents** ([`kalfa/agents/GLOSSARY.md`](../../kalfa/agents/GLOSSARY.md)): starting a coding harness and talking to
  it, in the Agent Client Protocol's words: session, prompt, turn, update, stop reason. Also the words of a summoned
  agent: summon, dismiss, closed and subagent.

GitHub is not a context. `@kalfa/github` is an Effect client for GitHub's API in GitHub's own words, and it
implements no context's interface. Each context that reaches GitHub translates in its own entry point
(`@kalfa/codehost/github`, `@kalfa/chat/github`, `@kalfa/ci/github`, `@kalfa/identity/github`), so none of GitHub's
words are ours. The client names no operation: each entry point declares the GitHub operations it uses.

## Relationships

- **fabrika/ speaks kalfa's words where it shares a name** (decision 0111): a libfabrika folder whose subject a kalfa
  context has, such as `ledger` or `transport`, keeps no glossary of its own; its old names are "today's name" lines
  in the kalfa glossary until renamed.
- **Shared names** is a shared kernel: small, used by every context, changed in a pull request that
  changes its glossary too.
- **Ledger supplies, the rest are its customers.** Tracker, Pipeline and Program write facts to it
  and read them back.
- **Pipeline and Tracker are partners.** A pipeline asks a question; the tracker shows it to a person.
- **One question can appear in several places.** A flow asks with [`-> ?`](../decisions/0139-only-a-question-waits-for-a-person-a-notice-a-refusal-and-an-ended-step-never-do.md).
  When Tracker shows it on a GitHub issue, a person can answer the same question there or in fabsh. The answer is an
  input to the flow. Conversation carries questions and answers between Tracker and chat. When a question has picks,
  the first valid pick settles it everywhere, whether made in chat, in Tracker's window, on the issue or in fabsh.
  Other chat text is talk.
- **Ticket vs issue.** Tracker keeps each ticket's history on the
  [project's Ledger](../decisions/0031-tickets-live-on-our-ledger.md). Only Ledger members can file or edit a ticket.
  From the first run, Tracker's GitHub provider shows the ticket as an issue and brings edits back for Tracker to check.
  It maps GitHub's assignees, sub-issues and dependencies to Tracker's assignee, children and blocked by. It refuses
  multiple assignees.
- **A close vs a provider update.** Tracker reports [a close](../decisions/0158-tracker-reports-a-close-when-the-ledger-keeps-it.md)
  when the Ledger keeps it. The provider confirms its own update separately. If edits conflict,
  a flow asks a person to choose. Independent edits can both stand.
- **Tracker keeps no plans.** A plan is a record (Records'); a ticket may point at one.
- **Evidence of a met criterion may be a landed change,** Delivery's word: Tracker reads that a change landed and
  never says patch set or verdict. A merged change request never closes a ticket by itself.
- **Pin vs ref:** a pin (Packs) is the tag, branch or commit a remote pack's table asks for, written `ref`; a ref
  (Source control) is a full name such as `refs/heads/main`.
- **Pack vs app:** a pack (Packs) bundles programs and owns one setting group; an app (Configuration) owns all the
  settings, and Fabrika is the one app.
- **Assign, take and reserve.** Tracker assigns a ticket to a person or agent. Hands take a task (Dispatch).
  A flow [reserves the work it needs to do alone](../decisions/0160-a-flow-reserves-the-work-it-needs-to-do-alone.md)
  through the fabrikalfa pack. A reservation for landing a ticket still leaves it open to translation.
- **Triage vs triage:** Tracker's triage sorts filed tickets; CI's triage sorts builds the host started.
- **Accept vs accept:** Tracker's accept is triage's yes on a ticket; Identity's accept takes up an invite.
- **Evidence vs proof:** evidence (Tracker) shows a criterion is met; a proof (Permissions, Identity) is signed and
  checked.
- **Child ticket vs child process:** a child (Tracker) is a ticket that is part of a parent; a child (Program) is a
  process linked to the one that started it.
- **Note vs note:** a note (Tracker) is a person's text on a pick; a note (Transport) is the value kept with one
  connection.
- **Program's deferred tool uses Dispatch.** A program sees only a tool whose answer comes later; Dispatch hands the
  work to hands and sends the answer back.
- **Delivery uses Code hosting,** and **Code hosting uses Source control.**
- **Each context's `/github` entry point is its anticorruption layer.** `@kalfa/codehost/github` translates
  GitHub's words (pull request, check run, ruleset) into Code hosting's. Each such entry point uses `@kalfa/github`
  for the calls.
- **Source control has no GitHub entry point.** A GitHub remote is a plain git remote; Code hosting hands it the
  credential, made from an access grant.
- **Checking what goes public is no context** (decision 0059). A repo does it with its own tooling, which can fill
  git's pre-push hook; no kalfa package names it.
- **`@kalfa/github` uses Secrets:** a GitHub App's key is a secret, fetched from Secrets and used to log in as the
  App (decision 0103). The installation token it gets back is GitHub's word, said only inside a `/github` entry
  point; `@kalfa/codehost/github` turns it into an access grant, and no other context sees one.
- **Pipeline hands a change request to Delivery at Ready.** Pipeline is Delivery's customer and uses Delivery's
  words as they are; Delivery never says ticket, step, plan, law or fix round. Pipeline's steps (plan, tests, build,
  review) end when it marks the change request ready; Pipeline has no land step and only hears how it ended. Its
  review step's pass goes to Delivery as an approval, counted only if Delivery's approver setting lets an agent
  approve. When Delivery takes a change request out (failed, replaced, withdrawn) it only says so, with the carry
  answer for a replaced one; Pipeline decides what is next: a kept one goes back to ready at once, a stale one back to
  review, a failed one to a fix round.
- **A person's pick on a merge question is a Delivery approval** of that patch set, counted by the approver setting.
  For a change to CI itself, an issue comment alone cannot supply the person's review (0145, 0157).
- **Delivery uses CI.** A change candidate lands only on a passing verdict: the verdict of the candidate's build.
  Delivery reads the verdict and never says build or check. It says job only in its job list: the jobs it asks CI
  to count, picked by the change's reach. A canceled build gives no verdict.
- **Reach vs triage:** a reach is Delivery's, read from a change request's paths, and picks its job list. CI's
  triage answers a build the host started by itself, and never reads paths.
- **Job list vs jobs that count:** Delivery's job list names the jobs it asks for; which jobs count toward a build's
  verdict is CI's setting.
- **Halt vs hold:** a hold comes from Incidents and still lands fixes; a halt starts inside Delivery, lands nothing,
  and only a person's resume ends it.
- **Priority vs precedence:** CI's priority orders builds; Configuration's precedence orders which source wins.
- **Priority vs landing order:** landing order is Delivery's (its queue); CI's priority only orders which builds start
  first. CI never reads Delivery or Incidents: whoever asks for a build gives its priority class, such as fix, and CI's
  setting ranks the classes. A build the host starts by itself gets its class from CI's triage.
- **Revision and head** are the Ledger's. Delivery says patch set and latest patch set.
- **HEAD** (Source control) is what a working copy has checked out; **head** (Ledger) is a stream's newest entry.
- **A patch set is a commit** seen from Delivery, and a build runs on a commit. Delivery builds a change candidate
  with Source control's rebase, squash or a merge commit; which one is Delivery's landing style, a setting.
- **Land vs merge commit:** landing is Delivery's word; a merge commit is only a commit with two parents.
- **Delivery obeys Incidents.** An open incident's severity has a response, such as a hold; Delivery
  lands only fixes during a hold and puts each fix first. Delivery never reads Incidents: an entry point in
  Incidents (`@kalfa/incidents/delivery`) tells it about the hold and each fix mark, so there is no watch context. A hold sets CI's floor, which cancels the builds of anything that is not a
  fix, and a fix mark answers CI's triage. An entry point in Incidents (`@kalfa/incidents/ci`) connects the two, the
  app picks it, and CI never reads a hold.
- **Incidents raises alerts from CI's builds,** such as a broken main or a test failing again and again. Which
  alerts exist and what each opens is a setting.
- **Incidents pages people through Conversation.** Who may declare a severity, and which severities a
  rule may escalate to, are Permissions' answers.
- **Reconciliation uses Code hosting** for a host's live settings, such as its rules. Who may push
  where is one of those rules.
- **Reconciliation reads its desired state through Configuration,** from the project's kalfa config: the repo
  configuration of the app named kalfa. Drift is Reconciliation's word, and Configuration does not use it.
- **Configuration never reads a host.** A host's live value is a host setting or a ref rule (Code hosting), read by
  Reconciliation's live state source. A setting (Configuration) is never a host setting.
- **Source** is never bare across contexts: Configuration's source is a place values are read from; Reconciliation
  says live state source.
- **Flag vs args:** a flag (Configuration) is one value on the command line; args (Program) are all the values a
  process starts with. Configuration's load makes a process's args from every source.
- **Live setting vs hot reload:** a live setting's new value reaches a running process as an input (Program); hot
  reload swaps a program's code. A restart setting is one of a process's args. Neither says a bare "reload".
- **User** in Configuration means the person whose config home holds the user configuration. Identity says human or
  agent, and Code hosting says host account.
- **A setting holds a secret's name, never its value.** The value is fetched from Secrets.
- **Sender** is Identity's word in Secrets too: a fetch or a signing is recorded with its sender. Permissions' subject
  is the one whose allowance is checked.
- **Version** in Secrets is one signing key a secret name has held. A protocol's version (Transport) and a package's
  version are other things, and none is bare across contexts.
- **Check** means three things: in Permissions, running a permission; in Reconciliation, comparing the
  desired state with the live state; in Code hosting, a named mark the host keeps on one commit. CI's builds show on
  the host as checks.
- **Host** is Code hosting's word: a remote that adds change requests, reviews, checks, rules and access grants.
  Shared names' platform and Identity's device avoid "host" because they mean other things.
- **Change request** is one word for one thing in Delivery and Code hosting. Code hosting knows its source and target
  branches and its state; Delivery adds patch sets, approvals and the queue.
- **Merge** means three things, and none is bare: Delivery lands; Source control makes a merge commit; Code hosting
  reports a change request merged when the host shows it so. Delivery lands with git and never asks the host to
  merge (decision 0060). For a landing by rebase or squash it moves the change request's branch first, so the host
  still shows merged (decision 0071).
- **Approve vs approval:** approving is a Code hosting review; Delivery's approval is read from one or handed in by a
  caller such as Pipeline. Delivery's approver setting says whose yes counts, and its carry rule alone says how long
  it covers. An agent's verdict is a Code hosting check on the commit it read, never a review.
- **Approval vs passkey proof:** an approval is Delivery's word, a yes on one patch set. A passkey signing one message
  gives Identity's passkey proof. Decisions 0073 and 0085 say a passkey approves a message in the everyday sense; that
  is a passkey proof, never an approval, and Identity's grant is not one either.
- **Presence vs passkey proof:** presence is Transport's word, read at the gateway: whether a person or agent is
  online, away or offline. Rooms shows it and does not own it. A passkey signing one message is Identity's passkey
  proof, never presence.
- **Rule** in Code quality is one thing a lint looks for in a repo's files. In Code hosting, a ref rule (a limit on matching refs) is never called a bare rule.
- **Host gate:** Code quality's host gate says whether this machine may run test files; it checks no text.
- **Host account vs speaker vs sender.** Identity links a host account to a project member by the site's account id.
  For [an answer on a GitHub issue](../decisions/0157-a-reply-from-a-linked-github-account-can-answer-a-flow-question.md),
  the linked member counts as the sender if the link still holds and the member may answer. A link supplies no
  passkey proof.
- **Code hosting takes a Permissions proof** by its object, and the actions it allowed, when it makes an access grant, and imports neither Permissions nor Secrets; the
  key it asks the host with is `@kalfa/github`'s (decisions 0057, 0103).
- **Access grant vs grant:** an access grant is Code hosting's short-lived host credential; a grant is Identity's
  signed entry that lets one new key in. Say "access grant" in full; a bare "grant" is Identity's.
- **Verdict** means two things: in Delivery, whether a change candidate passed its checks; in CI, a build's passed
  or failed, which Delivery's is read from.
- **Identity, Permissions and Configuration are asked by many.** Any context may ask who is acting,
  what they may do, or read a setting, and none owns the question's words.
- **Permissions checks a subject, never a sender.** It imports nothing from Identity: the app turns a sender into a
  subject, and Permissions answers what that subject may do, never who it is.
- **A program can be a subject.** Power no person has, such as pushing as the code host's bot, is granted to one
  program by a line in the settings file, never to a process name or to the app as a whole (0144). fabrikalfa's model
  has no program type yet.
- **Conversation reaches people.** Pipeline and Tracker speak to it, and it translates chat-app
  words into ours. `@kalfa/chat/github` implements it: a pull request's comment list is a channel, and the comments
  under one line of code are a thread in it.
- **Conversation keeps what it hears and says on the Ledger.** A reply is recorded before it is sent.
- **Fabrika's rooms are not Conversation's.** Nothing implements Conversation in the first run, and `kalfa/chat`
  stays out. A room has its own words in kalfa OS and Rooms, and a fork starts empty.
- **Room vs channel:** a room (kalfa OS) is a container in a project's tree, and Rooms is that same room seen as a talk,
  with members; a channel (Conversation) is a place people talk in a chat app someone else runs, or a pull request's
  comment list. They are two things.
- **Post vs message:** a post (Rooms) is one thing said in a room, kept in the room for whoever follows it; a message
  (Program) is what one process is sent, kept in that process's inbox; a message (Conversation) is one thing a
  speaker said in a channel. A mention is the message a post sends to the process it names.
- **Root vs root program:** the root (kalfa OS) is the top of a project's tree, `/`; the root program (kalfa OS) is the
  process that owns every process no flow owns.
- **Prompt vs prompt:** a prompt (Agents) is the text sent to a session to start a turn; a prompt (fabsh) is where one
  person types lines.
- **Event vs output:** an event (Program) is something that happened, kept each one, in order; an output (Program) is
  what is true now, and only the newest is kept. A flow's edges fire on events, and no script reads an output.
- **Notice vs notice:** a notice (Rooms) is a line in a room's talk with no speaker; a notice (fabsh) is one of those,
  an event that no edge took. It asks nothing: only a question (fabsh) waits for a person (0139).
- **Refusal vs refusal vs refusal:** a refusal (Ledger) is an error that says the Ledger will not keep an entry; a
  refusal (Program) is a refused entry as the view that sent it shows it; a refusal (fabsh) is the no to one line,
  shown only to whoever sent it. Program's and fabsh's are one idea: the sender alone sees its no. The Ledger's is
  about an entry.
- **Ended vs ending vs down message:** `ended` (fabsh) is the last event of a step that is gone for good; an ending
  (fabsh) is how a flow says it is over, and a script with no line for `ended` takes its `stopped` ending; an ending
  (CI) is how a build is over; a down message (Program) is what a watcher gets when one pid ends, and a restart may
  follow it.
- **Actor vs member vs subject vs sender:** an actor (fabsh) is anything with a name, which `@` reaches: a person, an
  agent or a named process. A member (Rooms) is who joined a room, a subject (Permissions) holds a relation, and a
  sender (Identity) is who an input came from. Program, Permissions and CI each avoid the word for their own thing.
- **Name vs id vs pid:** a name (fabsh) is the label people type for an actor; an id (Program) is what a process is,
  made once at a fresh start, kept across restarts and never used again; a pid (Program) is one life under it. Saved
  state and sends follow the id, and lifetime is dropped (0140). Program's Process name entry still says the name is
  the address, and it changes when the code does.
- **Starter vs parent:** a starter (Program) is the one whose input caused a process's start, and the process acts as
  it when no input is behind an act (0142); a parent (Program) is the process that started a child. A process handed to
  the root with `summon` (fabsh) is still its summoner's.
- **Join vs joined:** joining (Rooms) makes someone a member of a room; joined (Identity) is the change that brings a
  human or agent into the project.
- **A member vs a speaker:** a member (Rooms) is in a room; a speaker (Conversation) said one message. A speaker on a
  relayed message, such as someone answering in a chat app, need not be a member.
- **A review is Code hosting's; the talk under it is Conversation's.** Approving or asking for changes is Code
  hosting's. A comment thread under a line of code is a Conversation thread, in the pull request's channel, whose anchor Code hosting's words fill in
  (file, line, commit).
- **Comment vs reply.** Code hosting calls text posted on an issue or a change request a comment. It is one write
  with no marker, which the app records. In [the first run](https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024),
  Tracker takes over issue comments. A reply is a message Conversation posts into a channel or a thread. Conversation
  records it on the Ledger before sending it and knows it again by its reply id.
  How a reply reaches GitHub is https://github.com/kamp-us/tea-fabrika/issues/2182, parked.
- **Speaker vs sender.** A speaker (Conversation) is the human or agent behind a chat account. An unknown speaker
  may ask for nothing. A sender (Identity) is who an input came from. The words of a reply cannot establish who
  sent it.
- **Feature vs capability:** a feature is what a Conversation provider may offer, such as starting a thread; a capability
  (Identity) is what a client can do.
- **When work starts on a timer is Program's.** There is no Scheduling context.
- **Window speaks to Program** through Program's view: a pane shows one process's view, and a press goes back as one
  of that process's inputs. A program never knows which pane, workspace or window shows it.
- **Pane vs view:** a pane (Window) is a rectangle of a workspace; a view (Program) is what draws one process's
  outputs. A pane shows a view.
- **Pane vs terminal:** a pane is the rectangle; a terminal is one fabsh with its jobs, which a pane may show.
- **Key row vs binding:** a key row (Program) is the keys a view suggests for one of its inputs; a binding (Keys) is
  what a window loads from it, with a person's own bindings laid over.
- **Layer vs layer:** a layer (Window) is one level of what a window stacks; a layer in the code's lint is a module's
  rank. Keys has no layers.
- **Frame vs chassis:** a frame (Transport) is one piece of text on a socket; the chassis (Window) is what a window
  draws around the panes. The window's frame is chassis's today's name.
- **Prefix vs prefix key:** a picker's prefix (Window) is the short word that narrows the palette, as `t `; the
  prefix key (Keys) hands the next key to the window manager, as `ctrl+b`.
- **Page** is the Ledger's only: one page of a read. Program's view says "the view that sent it", not page.
- **No command word in kalfa.** Every way to ask a program for something by name ends as one of its inputs: a binding
  (Keys), a palette pick (Window), a typed fabsh word, or an agent's tool call. A command is CLI's only.
- **People and agents are equal callers.** Who may send which input is a Permissions check, the same for a person and
  for an agent. No program keeps a list of inputs open to agents only.
- **Records talk about every context** and translate nothing.
- **Records reads and writes a record through Markdown.** Markdown knows the file's parts; what a record's
  data means is Records'.
- **CLI is the edge of every kalfa package that has a subcommand.** Each package's subcommand speaks its own
  context's words; CLI owns only how it is found, named, and how it ends. A flag (Configuration) is still
  Configuration's word.
- **Every package traces; Telemetry keeps.** Every kalfa package traces every step with Effect's own spans and imports
  no Telemetry. Telemetry's trace stamp and build stamp fill slots on Ledger entries, and its span log is a separate
  Ledger log.
- **Span vs entry:** a span is Telemetry's, one step with a start and an end; an entry is the Ledger's, one kept fact.
  The span log keeps each finished span as an entry.
- **Link vs parent:** Telemetry's parent runs a span inside another; a link only points. The reader of an entry links
  to the writer's span by default.
- **Harness vs agent:** a harness (Agents) is the maker's program we start; an agent (Identity) is who acts for a
  human. The Agent Client Protocol calls the harness an "agent" and us a "client", and we use neither word that way.
- **No context owns a summoned agent** (decision 0066). It is Identity's join, a process Program starts under the
  name `<human>/<agent>`, and a session Agents opens, joined in `@kalfa/agents/program`. Program's registry is the
  only list of live agents, and Identity answers which agents a human has.
- **Turn vs step:** a turn (Agents) is what a harness does with one prompt; a step (Program) is a process handling one
  message. A turn is a deferred tool of the agent's program, so its end arrives as a message and starts a step.
- **Prompt vs message:** a prompt is text sent to a session; a message (Program) is a value on a process's input. A
  message to an agent's process becomes a prompt.
- **Stop reason vs exit reason:** a stop reason (Agents) says why a turn ended; an exit reason (Program) says why a
  process ended.
- **Email code vs challenge:** an email code (Identity) is the 6-digit code sent to a recovery email; a challenge
  (Transport) is what a client signs to sign in.
- **Ceremony vs seen:** a ceremony (Identity) is how a human signed a change; seen is the revision a device read
  before it signed an `added`.
- **Session** means a harness session only. Telemetry and Identity avoid the word for a trace and for a client.
- **Tool vs lent tool:** a tool (Program) is outside work a step uses; a lent tool (Agents) is one a harness may call.
  Showing a program's inputs as tools is Program's, and which inputs a session may call is a Permissions check, as for
  any caller.
- **Permission request vs permission:** a permission request (Agents) is a harness asking before one tool call, a
  courtesy; a permission (Permissions) is what a subject may do. Whether an agent may summon is a permission.
- **Agents talk with Program's send and call:** one agent reaches another with a send (no wait) or a call (it waits
  for the answer), with a prompt as the message. Tell and ask were Agents' names for these. A question in Tracker is
  put to a person, and is not a call.
- **Subagent vs child:** a subagent (Agents) is an agent another agent summoned, and its process is a child (Program)
  linked to its parent.
- **Agents' updates are not spans.** The core makes a span per turn and per tool call with no text in it; the text is
  in the session's updates, which `@kalfa/agents/ledger` keeps on the session's own stream.
- **Broad words never appear bare.** "Run" means nothing alone. A context uses its own precise word:
  CI says build and job, Code hosting says check, Program says process. A GitHub "workflow run" is
  translated into a build inside `@kalfa/ci/github`.
- A word that means two things in two contexts gets an entry in each glossary and a line here.
- **Capability vs permission:** a capability (Identity) is what a client can do; a permission is what
  someone may do. Permissions never says capability.
- **A limit is a wall, not a permission:** spend, quota and CPU caps belong to Program, never to
  Permissions.
- **Quota vs admission:** a quota is Program's. It reaches the Ledger as one admission, and the Ledger knows only the
  admission.
- **Step** means two things: in Program, handling one message; in the Ledger, the plain function a transaction runs. A
  pipeline's step is neither, and its word waits until real pipelines have run.
- **Recovery** means two things: in Program, a process getting back its saved state; in Identity, a
  human getting back in after losing every device.
- **Admission** is the Ledger's word only: a rule that lets an entry in or refuses it, inside the append. CI calls a
  waiting build getting a free slot **seating**.
- **Tag** means two things: in Shared names, the kind of a value, its `_tag`; in Transport, a word the app gives a
  connection so a push can pick it. They meet in a push's target: `Target.cases.tag.make({ tag })` is the value of
  kind `tag` that holds a Transport tag. Read the case name as the kind and the field as the Transport tag.
- **Push** means two things: in Source control, changing one ref on a remote; in Transport, the gateway sending one
  value to the open connections a tag or an id picks. Neither context says it for the other's act.
- **Rate limit vs quota:** a rate limit is Transport's: how many calls one key may make through the gateway in a time
  window, to guard the gateway. A quota is Program's: a cap on what a process may spend. They are different things,
  never two names for one.
- **Stalled vs reconnect:** Transport never opens a stalled connection again. Reconnect is the client opening a new
  connection after one ended, and it is Window's word, as OTP leaves reconnecting to a socket's owner.
- **Answer** means two things: in Transport, the gateway's reply to a hello; in Program, what one tool use ended
  with, and what a call waits for. fabrika/'s route `Answer` is a call's answer.

## Open clashes

Borders that are still fuzzy, one line each.

- **Down vs down message:** Down (Agents) is a summoned agent whose harness ended; a down message (Program) is the
  message a monitor sends.
- **One sender vs several.** A message can have several senders behind it, and it passes only if all of them may
  do it (0143). Identity's current Sender describes one client or agent and the human it acts for. It has yet to cover
  several senders or a member answering through a linked account (0157).
- **Human vs user vs person:** Identity says human and avoids user and person. kalfa's tree says user and has
  `/users`, and the flow, fabsh and tree answers and decisions 0122 to 0129 say person in plain talk. Which word wins
  where is not settled.
- **Access vs permission:** kalfa OS says access for `read`, `write` and `use` on a room, and its answers also say a
  room's permission. A permission (Permissions) is a rule in an app's model that a step must pass a check for. Whether
  the three words are permissions in kalfa OS's model, with the room as the object, is not settled.
- **Step vs step:** a step (Program) is handling one message; a step (fabsh) is a process a flow started. The flow
  answers say turn for Program's step in places, which Program avoids and Agents owns. Not settled.
- **Summon vs summon:** summon (Agents) starts an agent for a human under a name; summon (fabsh) starts any process
  and hands it to the root program. Whether one is a case of the other is not settled.
- **Session vs session:** a session (Agents, fabsh) is one conversation with one harness. The folder tree answer also
  says a person's session for what one person's `use` lines hold at the prompt. Not settled.
- **Terminal vs prompt:** Window says a terminal is one fabsh with its jobs. fabsh is now one process per open prompt
  and owns nothing (0138), so it has no jobs. Window's word waits on the screen ticket.
- **Join vs `join`:** joining (Rooms) makes someone a member of a room; `join` is also the program that waits for two
  things. Fine until joining a room gets a typed spelling.
- **Entry vs entry:** an entry (Ledger) is one item kept in a stream; an entry (kalfa OS) is one name in a room. Whether
  the tree keeps the word is not settled.
- **Picks and a rec.** Tracker's questions have both. Which of a flow's questions need them is still open.
