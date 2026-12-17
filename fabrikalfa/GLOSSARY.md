# fabrikalfa

The brand for this repo's own work: its GitHub bot, its service and its pack.

## Language

**fabrikalfa**:
The brand for this repo's own work. It names three things: its GitHub bot, its service and its pack.
_Avoid_: kalfa, Fabrika

**GitHub bot**:
The identity fabrikalfa acts as on GitHub. Its pushes and comments show as `fabrikalfa[bot]`. It logs in as a GitHub
App.
_Avoid_: fabrikalfa (bare, when the identity is meant), the bot account, fabrikalfa GitHub App

**Service**:
The fabrikalfa we deploy: a Cloudflare Worker and its Durable Objects that run this repo's own work.
_Avoid_: the app, the bot

**fabrikalfa pack**:
The programs for agent pipelines (the pipeline, the codehost process, CI's verdict, the agent's
writing). A project that wants them lists the pack; Fabrika runs it and stays out of that layer.
_Avoid_: plugin, Fabrika's core

**Reservation**:
The work one flow has to itself until it ends for good. Two flows can work on the same ticket when one reserves
landing it and the other reserves translating it.
_Avoid_: assignment (Tracker's), claim, lease, lock

**Health check**:
`GET /health` on the fabrikalfa Worker: it answers that the Worker is up and the commit it runs. It is read-only and
needs no token.
_Avoid_: ping, status route, version route

**Asker**:
A name a bearer token stands for, such as `owner`: who asked for something the bot does. The Worker keeps only each
token's SHA-256. Tying an asker to Identity's people waits for a later job.
_Avoid_: user, caller, client, principal, requester

**Record**:
One fact fabrikalfa keeps on its ledger stream about something asked of it: a permission decision, a grant, or a write. It says who asked, for what, and the result, and never a token, key or JWT. The Ledger calls it an entry.
_Avoid_: audit event, log line, event, entry (the Ledger's word for any kept item)

**Ask id**:
The id one ask's records share: each record is kept under a child of it.
_Avoid_: request id, correlation id, trace id

**Grant route**:
`POST /grants` on the fabrikalfa Worker: an asker asks for an access grant, a CI_CONFIG write, an issue comment, a change request write, or a host commit.
A change request ask opens a draft from a branch in the same repository or closes a change request with a note. A host commit ask only moves an existing fabrikalfa throwaway branch. The answer is the ask's records.
_Avoid_: token endpoint, login route


**Variable write record**:
A ledger fact about an ask that reached the repository variable write step.
_Avoid_: token log, config dump


**Comment write record**:
A ledger fact about an attempt to post an issue comment. It names the issue and holds the comment link or the reason the attempt failed.
_Avoid_: comment body, audit event


**Commit write record**:
A ledger fact for an ask that reached the host commit writer. It names the branch and requested old commit, and records the new commit or the reason the write failed.
_Avoid_: author log, audit event
