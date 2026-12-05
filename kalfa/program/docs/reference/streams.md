# Streams

The Ledger streams the package writes and reads. Each name is the kind first, then the process name or journal key
whole, so every stream of one kind is found under its prefix, and a name with `/` in it lands on no other stream.

| Stream | Written by | Entries |
| --- | --- | --- |
| `journal/<key>` | [`JournalLedger.layer`](./ledger.md#journalledger), and the [Cloudflare runner](./cloudflare.md) under the key `<process name>#<id>` | A process's saved steps: each message, answer and confirmation is one entry, and each open of the key one `opened` entry, `opened:<count>`. On the runner, each message carries the inbox revision it came from, and an open again with an id the stream holds appends nothing. The entries are the journal's own; read them through the journal. |
| `processes/<process name>` | [`ProcessLedger.layer`](./ledger.md#processledger), and the [Cloudflare runner](./cloudflare.md) | `started` and `exited` facts, one each per life, `owed` or `ended` after a supervised death, and `taken_over` in place of `exited` for a life taken over, under the ids `<tag>:<pid>`. |
| `supervisor/<process name>` | [`SupervisorLedger.layer`](./ledger.md#supervisorledger) | `restart`, `stop` and `taken_over` records, under the ids `restart:<pid>.<count>`, `stop:<pid>.<count>` and `taken_over:<pid>`. |
| `inbox/<process name>` | `Process.send` on [`ProcessLedger.layer`](./ledger.md#processledger) and on the [Cloudflare runner](./cloudflare.md), and the app's page | A process's waiting messages, type `message`, which the process reads in order as its input. [`InboxLedger.LiveNameAdmission`](./ledger.md#inboxledger) keeps an entry only while the name is live or owed a restart, and [`InboxAdmission`](./view.md#the-inbox-admission) only when its body decodes with the inputs of the program the name runs. |

The journal key of a raw run call is its program's name. A started child's is its process name, `#` and its start.

Each entry's Ledger `type` is its tag: `started`, `exited`, `owed`, `ended`, `restart`, `stop`, and `message` on an inbox. A pane's output entries, `shown` and
`refused`, have their schemas in [The view entry point](./view.md#output-entries); the stream that holds them comes
with the runner, [#3226](https://github.com/kamp-us/tea-fabrika/issues/3226).
