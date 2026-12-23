# fabrikalfa

The GitHub bot this project's programs act as on GitHub, and the service that still carries its name.

## Language

**fabrikalfa**:
The name of the **GitHub bot** and nothing more: the GitHub App this project's programs act as on GitHub, shown as
`fabrikalfa[bot]`.
_Avoid_: the team computer, our running copy of kalfa (it has the project's name, a value in `.kalfa/kalfa.toml` or the
repo's name when the file sets none); kalfa (the system any team can run), Fabrika (the factory pack), the fabrikalfa
pack

**GitHub bot**:
The identity this project's programs act as on GitHub. It logs in as a GitHub App named **fabrikalfa**, so its pushes
and comments show as `fabrikalfa[bot]`.
_Avoid_: the bot account, fabrikalfa GitHub App

**Service**:
The Cloudflare Worker and its Durable Objects that run this repo's own work. It is still deployed as `fabrikalfa`,
since its saved history hangs off that name, until a planned move.
_Avoid_: the app, the bot; fabrikalfa (it names the **GitHub bot**, and the Worker keeps it for now)

**Queue process**:
The program that copies each finished build of a local project to its local code host as checks, and merges that host's
queue. It is apart from the project, so it goes on while the project is down, and it runs nothing of a change.
_Avoid_: daemon, worker, merger (the name of a step in `land`)

**Agents process**:
The program that starts, feeds and removes the containers of a local project's agent sessions. It is apart from the
project, so a turn goes on while the project is down.
_Avoid_: Mac, paying computer, worker, daemon

**Reservation**:
The work one flow has to itself until it ends for good. Two flows can work on the same ticket when one reserves
landing it and the other reserves translating it.
_Avoid_: assignment (Tracker's), claim, lease, lock

**Starting commit**:
The commit of the target branch that a job took the first time it needed the code. It stays the same for the whole job.
_Avoid_: base, launch commit, head

**Role brief**:
What the project tells every agent of one role, before any work: one file each for the planner, the builder and the
reviewer. A job takes all three at its first step and keeps them until it ends. Its version is the SHA-256 of the file.
_Avoid_: brief alone (the ticket's own), system prompt, prompt, skill, persona

**Accepted edit**:
All of a job's commits as one paid turn of its builder left them, once that turn kept every rule it was told. They
stand in one line on the job's **starting commit**: a fix adds its commits to the edit before it. They are kept in the
project's own repository, where the builder cannot change them. An edit is accepted once and never changes. Whether the
builder's worktree still holds it is checked again each time.
_Avoid_: patch, diff, change, verified edit

**Health check**:
`GET /health` on the fabrikalfa Worker: it answers that the Worker is up and the commit it runs. It is read-only and
needs no token.
_Avoid_: ping, status route, version route

**Asker**:
A name a bearer token stands for, such as `owner`: who asked for something the bot does. The Worker keeps only each
token's SHA-256. Tying an asker to Identity's people waits for a later job.
_Avoid_: user, caller, client, principal, requester

**Record**:
One fact the **service** keeps on its ledger about something asked of it: a permission decision, a grant, or a write. Decisions and grants share one stream; each **bot write** keeps its **write start** and result on its **target**'s stream. It says who asked, for what, and the result, and never a token, key or JWT. The Ledger calls it an entry.
_Avoid_: audit event, log line, event, entry (the Ledger's word for any kept item)

**Ask id**:
The id one ask's records share: each record is kept under a child of it. The service draws a new one for each call, a
**retry** too.
_Avoid_: request id (the asker's own, below), correlation id, trace id

**Request id**:
The id an **asker** makes for one bot write before its first send, and sends again with every **retry**. Each asker has
its own. It is kept in the open, so it holds nothing private. It is spent once an ask takes its **send permit**: until then
nothing was sent. A refusal by a permission check is final too.
_Avoid_: idempotency key, send id, ask id

**Request digest**:
The keyed hash of a request's contents that the service keeps in place of them, to tell a **retry** from a changed
request.
_Avoid_: fingerprint (Secrets' word for a public key's version), checksum, signature

**Digest key**:
The Worker secret that makes every **request digest**: 32 random bytes that never leave the Worker, so no one can guess
a request's contents from its digest. Without a usable one the service sends no **bot write**; under a changed one a
**retry** of an earlier request reads as a changed request.
_Avoid_: App key (GitHub's), signing key, salt

**Retry**:
The same request sent again under its **request id**. While no ask holds its **send permit** it runs again, with every check
done now; a kept refusal stays. After that it sends nothing and gets the kept answer, the **attempt**'s result, or
`request_unanswered`.
_Avoid_: resend, replay, attempt (one bot write as the ledger keeps it)

**Send permit**:
The one entry (`Permitted`) on a request's stream that lets one ask send that request's **bot writes**. An ask takes it after
its grant and before its first **write start**, and it names the **target**. A request can be asked several times, and at most
one ask ever holds its permit. It is never handed over.
_Avoid_: lock, lease, claim, reservation (a flow's word here), token

**Grant route**:
`POST /grants` on the fabrikalfa Worker: an asker asks for an access grant, a CI_CONFIG write, an issue comment, a change request write, or a host commit.
A change request ask opens a draft from a branch in the same repository or closes a change request, then posts its note as a second **bot write**. A host commit ask only moves an existing fabrikalfa throwaway branch. The answer is the ask's records; a **held** or otherwise refused write start answers 409 with why. Every ask for a **bot write** carries a **request id**: it is sent at most once, by the one ask that holds its **send permit**, and a changed request under a used id answers 409.
_Avoid_: token endpoint, login route

**Variable write record**:
A ledger fact about an ask that reached the repository variable write step.
_Avoid_: token log, config dump

**Comment write record**:
A ledger fact about an attempt to post an issue comment, kept on the issue's **target** stream after its **write start**. It names the issue and holds the comment link or the reason the attempt failed.
_Avoid_: comment body, audit event

**Commit write record**:
A ledger fact for an ask that reached the host commit writer, kept on the branch's **target** stream after its **write start**. It names the branch and requested old commit, and records the new commit or the reason the write failed.
_Avoid_: author log, audit event

**Bot write**:
One call the **GitHub bot** makes that changes something on GitHub: opening a change request, closing one, a close note, an issue comment or a host commit. Minting and revoking a token are not bot writes.
_Avoid_: action (codehost's word for a permission), effect, request

**Attempt**:
One **bot write** as the ledger keeps it: its **write start**, then its result, on its **target**'s stream. One ask makes at most one attempt of each operation. An attempt with no result kept is pending; one whose result says it may have applied is unknown.
_Avoid_: try, retry, job

**Write start**:
The **record** (`WriteStarted`) kept before a **bot write** leaves, naming the asker, the ask, the operation, the **target**, and the request by its **request id** and **request digest**. Nothing is sent unless it is kept. The writer's build is the entry's own stamp.
_Avoid_: intent, claim, reservation (a flow's word here), lock

**Webhook receiver**:
The part that takes GitHub's webhook deliveries over HTTP, checks each one's signature, and hands it to its repository's listener. It answers GitHub that a delivery was accepted only once it is saved, or when there is nothing in it to save, as in a repository's own ruleset, which no read shows.
_Avoid_: listener (the program that reads the host), hook handler, endpoint, ingress

**Target**:
The GitHub object a **bot write** changes: a numbered pull request or issue, a branch pair for an open, or a branch. Its repository is named by its repository id (GitHub's own), which a rename keeps, and by its path, for reading.
_Avoid_: object (Permissions' word), resource

**Bot write gate**:
The check the Ledger runs inside each append to a **target**'s stream. It keeps a **write start** only when its request was kept first, by the same asker with the same **request digest**, the ask holds its **send permit** for this target (a request kept before permits needs none: it names the one ask that may start), and the ask's grant allows it: same asker, the grant's repository id is the target's, the grant opens what the operation needs, the same build kept the grant, and the start's time is before the grant expires. It refuses a **held** start. A result is kept only on its own write start. A refused start is never kept, so its write is never sent.
_Avoid_: guard, middleware, firewall, lock

**Held**:
A **write start** the ledger refuses because an earlier **attempt** on the same **target**, of an operation that holds it, is still pending or unknown. An unresolved close holds the next close, a close note the next close note, a host commit the next commit on its branch.
_Avoid_: blocked, locked, queued

**Merge evidence**:
Proof that a verified merge is one ticket's own work, for one opening of one of its criteria. It is read from the project's saved rows alone: the delivery, the jobs that published to the change, and what each job had read of its ticket. A change belongs to the opening its job had read before the change was first published, for good. After a criterion is reopened or reworded, the job reads it again and opens a new change: nothing pushed to the old one counts for it, new work included. One limit stays: a commit made by hand can be older than the new change it is on. It counts there when no publication, delivery or branch cleanup row named it before the reading.
_Avoid_: attestation, approval, check result
