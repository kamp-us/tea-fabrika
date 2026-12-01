# Show fabrikalfa records in the board Feed

[Issue 2671](https://github.com/kamp-us/tea-fabrika/issues/2671) adds the bot's records to the existing Feed. Build the Worker read first. The board edit needs access to the [private board](https://claude.ai/artifact/HT7oNwV2346qJHegZDJJiv) and a verified way for it to send its own bearer token.

```ts
// Sketch. Record is the existing Effect Schema in Record.ts.
const FeedAnswer = Schema.toCodecJson(Schema.Struct({ records: Schema.Array(Record) }))
// GET /records + Authorization: Bearer <board token> → 200 FeedAnswer
// Board opens → read GitHub as before and read worker → merge Feed lines by time
```

## What exists

- `Routes.serve` sends the exact path `/grants` to `Ask.serve`. Other requests go to the health handler. `worker.ts` already gives routes `RemoteLedger`, the Worker environment and Web Crypto.
- `Record.ts` writes and decodes the app's tagged records. `STREAM` holds decisions, grants, grant failures and comment writes. `variableStream` holds variable write records. `RemoteLedger.read` gives a stream's entries oldest first. Each entry has a global position. The same Ledger object also holds Secrets facts.
- The current board and its code live in a private Claude artifact. Its Feed already sorts GitHub items by time and groups them by day. The board reads GitHub live through a connector on open. [Board closeout](https://github.com/kamp-us/tea-fabrika/issues/2607#issuecomment-7264589507)
- The adjacent pull request and push lanes own their writers and record variants. Read the shared record schema, so those variants join the normal read after their lanes land. Recheck the schema and stream placement if either lane introduces a new stream. [Pull request lane](https://github.com/kamp-us/tea-fabrika/issues/2669) · [Push lane](https://github.com/kamp-us/tea-fabrika/issues/2670)

## Sources

Elm's HTTP example decodes JSON as it enters the model and keeps a failed read distinct from a successful reply. OTP's `gen_server:call` gives clients a named request and reply while the server owns its state. Here the reader uses the existing Ledger call, and the board decodes the HTTP reply before drawing any lines. [Elm JSON guide](https://guide.elm-lang.org/effects/json.html) · [OTP gen_server](https://www.erlang.org/doc/apps/stdlib/gen_server.html)

Use the Authorization header for the bearer and keep the reply out of caches. The Worker can read its credential binding through the same environment service the grant route uses. The current repo code in `Ask.ts` and `kalfa/turbo-cache/src/Server.ts` already hashes bearer text and compares the stored bytes in constant time. Reuse that scheme. The lock pins Effect 4.1.3, Alchemy and its Cloudflare provider 2.0.0-beta.85, and Vitest 5.1.2. Use the existing Effect HTTP and Alchemy local test setup. [Bearer token standard](https://www.rfc-editor.org/rfc/rfc6750.html) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [HTTP cache control](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.5)

Decision [0101](../decisions/0101-fabrikalfa-exists-so-we-can-leave-github.md) puts the board read in this job. Decision [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md) puts app-specific choices in the app. The grant path keeps the permission checks and settings rules of decisions 0103 and 0106. The board credential is separate, as [the owner ruling](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7267606112) requires.

## Worker read

1. At exact path `/records`, allow GET. Return empty 405 with `Allow: GET` for other methods. Query text has no effect. Preserve existing health and grant routing.
2. Read the presented bearer using a shared helper with `Ask.ts`. Match it only against the dedicated `BOARD_TOKEN_SHA256` Worker binding. Accept a stored hash only as 64 lowercase hex digits. Return empty 401 on missing or bad credentials before touching the Ledger. When the board hash matches, `/grants` rejects it before any asker match, even if both bindings hold the same hash or the asker setting names the board binding.
3. Read `STREAM` and `variableStream` from revision 0 through `RemoteLedger.read`. Use the known stream names and existing `RecordJson` codec. Decode each stored body, then encode the reply through the schema, so extra body keys and entry metadata stay inside the Worker. Do not query Secrets streams or include raw errors. Return empty 503 if a read or decode fails, so a broken read cannot look like a complete Feed.
4. Sort by record `at`, newest first. Use descending Ledger position for a tie. Return JSON `{ records: [] }` for an empty Ledger, and `Cache-Control: no-store` on successful reads. The route reads through the existing binding and needs no GitHub calls, new libraries, or production settings rows.

The token hash is a deployment binding, like an asker's hash. The board has one defined job, so there is no new option in `fabrikalfa.toml`. Keep the token value outside settings, code, responses and evidence. Any live credential setup stays with the authorized holder.

## Board Feed

On open, read both sources and merge by time, preserving the Worker order for records tied on time. Keep the GitHub Feed visible if the Worker is unavailable and show that its records could not load. Each record makes one line, using its real time, asker and result. Include refused decisions and failed writes. Use a posted comment's link directly. For a pull request or commit, use the repository and the saved pull request number or commit ID to build its GitHub link. For a grant or refusal, show the target in text.

Reuse the board's existing Feed rows, day headings and styling, with action and status in text. Board and Numbers keep their current GitHub reads. Linear's activity view also lists different actions by date. The owner can confirm the real view once the artifact is editable. [Linear activity](https://linear.app/docs/my-issues#activity)

A signed `GET /records` reads a kept permission refusal and a later comment write. The Worker puts the comment first. The Feed places both by time among the GitHub items. The comment title links to the posted comment. The refusal says who asked, what was refused and when.

Claude documents custom connectors for artifacts and fixed auth headers for remote MCP. That establishes an option for investigation, but does not establish that this artifact can call this Worker directly. Verify the transport with an editable copy and a throwaway credential. If it needs a new production connector, hosting or credential storage, return that choice to the owner. [Artifact connections](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) · [Remote connector authentication](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)

## Laws

| Law | Check | Product change that turns it red |
| --- | --- | --- |
| B1. Only board auth reads, with no calls on rejection. An empty read is JSON and never cached. | Generated token and cases (a), through the real route with a memory Ledger. | Accept any asker, skip hash validation, read before checking the bearer, or remove no-store. |
| B2. Only GET on exact path reads. | Generated methods and paths (b). | Fall through to the read on POST, accept a path prefix or omit Allow. |
| B3. Board auth cannot ask for grants, including a hash collision. Existing asker behavior still works. | Generated token and placements (c), using a well-formed grant ask. | Remove the board hash check from the grant route. |
| B4. Each allowed record returns once, sorted in Feed order. Other streams and extra fields stay out. | Generated record lists and time cases (d). | List all streams, skip the variable stream, return raw entry bodies, reverse only each stream, or drop refused decisions. |
| B5. Ledger failure and invalid allowed bodies return empty 503. | Failure cases (e) through the memory Ledger stand-in. | Swallow a read failure or an invalid record and send a partial 200. |
| B6. The real Worker reads real durable records through HTTP. | Extend `grant.integration.test.ts` and its Alchemy workerd fixture. Use a fixed refused ask and successful comment because they exercise actual auth, RPC and stored JSON across one runtime boot. | Read a different object, omit the board binding, or send the wrong records through the real fetch entry. |
| B7. Feed retains GitHub items and adds one line for every Worker item. | Fixed artifact fixture with time interleaving, a tie, refusal, success with link, empty result and read failure. Use fixed rows so the reviewer can check visible copy and link target. | Replace the GitHub Feed or lose lines, status, order or link while mapping the reply. |

B6 runs in hosted CI. The memory tests cover route behavior, but cannot prove Alchemy's Worker binding and Durable Object calls work in workerd. Run the standard format, lint, affected typecheck and test flow. Use the relevant paths for iteration and the repo's normal hosted checks for the PR. B7 requires the actual board editor, and a real read backed by the owner-approved bearer path is part of done.

## Generators

- (a) Missing or malformed header, valid asker bearer, mismatching bearer, missing hash, malformed hash, valid board bearer with patterned text.
- (b) Wrong methods on the exact path with valid auth, case and slash changes on GET, and the exact path with a query string.
- (c) Valid board bearer with its own binding, cloned hash in the asker binding, and asker pointing at the board binding. A separate valid asker bearer still reaches authorization.
- (d) Known record variants in both streams, unrelated Secrets entries, extra fields, refusal and failure, same time across streams, and Ledger order that disagrees with record time.
- (e) Failed read of either allowed stream, or invalid record body in either allowed stream. Use otherwise valid auth so each failure is reached.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `fabrikalfa/src/ReadRecords.ts` | Read known streams, validate, order and encode the reply. | 55–85 |
| `fabrikalfa/src/Bearer.ts`, `Ask.ts`, `Routes.ts` | Share auth, reserve the board bearer and route GET. | 40–75 |
| `fabrikalfa/src/ReadRecords.test.ts`, `grant.integration.test.ts`, `grant-worker.test-support.ts` | Route laws and one real worker proof. | 0 |
| `fabrikalfa/GLOSSARY.md` | Add Records route. | 0 |
| Private board artifact | Read Worker and add Feed rows. Confirm exact code location when open. | 25–60 |

## Size

1. Worker read and its laws, including the workerd proof. About 7 files, 95–160 product lines, 2–4 agent hours.
2. Existing Feed integration and evidence. One board edit, 25–60 product lines, 1–2 agent hours once there is access and the connection works.

## Words

**Records route** means authenticated `GET /records` on the Worker, which returns fabrikalfa records in newest-first order. _Avoid_ ledger endpoint, grant route. Feed and record already name the visible list and its source.

## Open questions

- Can the owner share an editable copy of the private board?
- Which credential path works in that copy?

## Findings

The current board's source is kept inside the [private artifact](https://claude.ai/artifact/HT7oNwV2346qJHegZDJJiv). The [board closeout](https://github.com/kamp-us/tea-fabrika/issues/2607#issuecomment-7264589507) confirms it was never copied to a branch. The plan and local Worker tests can prove the read contract. They cannot prove the hosted board can reach it or render the records until the edit and connection are verified.
