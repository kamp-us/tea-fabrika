# The first sender across a forward

## The answer

**Keep a list, oldest first, as a field of the saved message. Each receiving host adds the one name it can see on
its own wire, after the names the sending host handed over. The sending wiring, not the author's page, hands them
over.** With that, Desk (program B) knows the person behind Front (program A): its record holds
`"from":["ada","front"]`.

The list does not make a forwarder honest. It makes the lie smaller and puts it in one place:

- The last name is always true. The receiving host writes it and no sender can change it.
- Every name before the last is the word of the sending host. A forwarder's host can forge them all.
- A forwarder's page (the author's code) cannot forge them, as long as it does not import the wiring's own
  reference. Only a module line stops that.

So the list is "who is on my wire, and what they say came before". That is as much as two hosts with no shared
secret can know. One name (today) is the same list cut to its last entry: fully true, and the person is gone.
A name in the payload is a claim by the author's code and nothing more.

The Effect pieces that carry it: a `Context.Reference` inside the step (as `w-sender` found), and across the wire
the same road upstream already uses for the trace parent: a header set on the client side
(`RpcClient.withHeaders`, or a client middleware from `RpcMiddleware.layerClient`), read by the server
(`headers` in the middleware's options, next to `remoteParentSpan`). The header is the road, the saved field is
where it is kept. No new piece is needed. Kalfa owns two small things: the field in the saved message, and the
rule that an ask from inside a step carries that step's field.

## What was built

A real forward, two processes, two hosts, two folders, no kernel line changed:

| File          | Lines | What                                                                                                |
| ------------- | ----- | --------------------------------------------------------------------------------------------------- |
| `kalfa.ts`    | 60    | Copy of `w-sender/kalfa.ts`. `from` is a list. 13 lines differ.                                     |
| `Peer.ts`     | 60    | Copy of `w-talk/Peer.ts`. The ask saves `{ from, body }` and gives the wire `via`. 27 lines differ. |
| `host.ts`     | 39    | A door that writes `[...via, name]`, and the wire between two hosts.                                |
| `programs.ts` | 98    | Front forwards `pass` to Desk's `file`. Desk writes down what each design tells it.                 |

The author's forward is one line, with no sender in it: `yield* desk.file({ text, by })`. (`by` is there only to
test the payload design.) The line of the wiring that carries the list:

```ts
asks[rpc._tag] = (body) =>
  Effect.flatMap(Chain, (from) => Command.request(command, { from, body }));
// and when the command runs, after the step is kept, also after a reopen:
run: ({ body, from }, { id }) => Wire.use((wire) => wire(peer, rpc._tag, body, id, from)),
```

The receiving host's line: `p.ask(tag, { from: [...via, name], body }, message)`.

## The numbers

17 tests in `senders.test.ts`: 15 pass and 2 are `it.fails` (wanted behaviors the code lacks). Three runs in a row
gave the same. `npx tsc --noEmit -p findings/v1` is clean.

| Question                                         | One name (today)                           | A list each host adds to                                                                               | A name in the payload                                     |
| ------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| What Desk sees for ada through Front             | `front`                                    | `["ada","front"]`                                                                                      | whatever Front's page wrote                               |
| Can the forwarder's page lie?                    | No. It also cannot say the truth about ada | Not through `Senders` (tested). Yes with one import of `Chain` (tested)                                | Yes, one line (tested, both hosts)                        |
| Can the forwarder's host lie?                    | No                                         | Yes, for every name before its own. Never for its own (tested)                                         | Yes                                                       |
| Front killed between ask and answer, then opened | Desk files once, same name                 | Desk files once, same list. The list came from Front's saved request, not from a live value            | Same payload, files once                                  |
| Desk reopened                                    | Same row, same saved name                  | Same row, same saved list, same answer to the same id                                                  | Same                                                      |
| Same id sent again with other senders            | Refused as "another content"               | Refused as "another content". Nothing filed. The first list stays                                      | Other payload is refused the same way                     |
| What replay sees                                 | The saved name                             | The saved list, on both records: Front's request holds `["ada"]`, Desk's input holds `["ada","front"]` | The saved payload                                         |
| Lines                                            | 0 more than `w-sender`                     | 13 in the wiring, 27 in `Peer`, 1 in the host                                                          | 0, and each page pays and each reader must trust the page |

## The smallest counterexamples

1. **One import.** `Effect.provideService(ask, Chain, ["root"])` in Front's page and Desk files
   `["root","front"]`. The wiring reads the list from a reference when the ask is made, and a page can give any
   reference another value around its own code. I split the list into two references (`Senders` for the author,
   `Chain` for the wiring) so that the plain reach, another value for `Senders`, sends nothing new. That is a
   fence of one module name. A real fix is for the kernel to hand the step's saved `from` to
   `Command.request` itself, with no reference in between.
2. **A host that changes its mind.** Front asks with `["ada"]` and is killed before the answer. A new host of
   Front hands over `["root"]` under the same message id. Desk keeps the first list and refuses the second:
   `the message ... to desk was sent before with another content`. That is the right answer from Desk. On
   Front the command dies with a warning, the ask never gets its answer, and no row of Front's record says so.
3. **Nobody checks the handed names.** Desk's host takes `["root"]` from Front's host as it is. The `it.fails`
   test states the wanted behavior. It needs a rule the lab does not have: which hosts may speak for whom.

4. **The answer forgets the person.** The step in which Front takes Desk's answer reads `Senders` as `[]`
   (the second `it.fails` test). A forward made from there, or a reply addressed to the person, has lost ada.
   The saved request holds `["ada"]`, so the wiring could give it to the answer's step. Not built.

## Guesses that were wrong

- I wrote that the forwarder cannot change the list "because the host adds the entry and A's code never writes
  the list". Half wrong. The receiving host adds only the last entry. The entries before it are read on the
  sending side, in the wiring, through a reference, and a page can reach that (counterexample 1). I built the
  two references before I ran anything, so I did not run the one reference version. The `Chain` test shows the
  same thing by the same means.
- I wrote that a resend with another list "is deduped by message id, so the first list wins". The first list
  does win, but it is a refusal, not a quiet dedupe, and the asking side is left with a dead command
  (counterexample 2).
- I expected the three designs to need three builds. One build shows all three: one name is the list's last
  entry, and the payload name rides beside it.

Right: `w-talk`'s way had a place for a host-set field with no kernel line, and the list is saved and stable
across a reopen on both sides.

## How sure

Sure of the table: each cell marked tested is one test, on real processes over real ledger files, three green
runs. Fairly sure of the Effect answer, but it is read, not run: I read `RpcClient.d.ts` (`CurrentHeaders`,
`withHeaders`) and `RpcMiddleware.d.ts` (`headers` and `remoteParentSpan` in the options, `layerClient`). The
lab's wire here is a function call between two hosts in one test process, not `RpcClient`. `w-sender` already
showed that the lab wiring gives a check `headers: {}` and saves no header, which is why the header cannot be
the place the name is kept.

## What this cannot tell us

- Whether a real transport keeps the list whole. No bytes crossed a socket here, and `w-rpc`'s client was not
  used.
- Who may speak for whom. A real system needs a rule or a signature for the names before the last. The product's
  stamp is already a list (`kalfa/identity/README.md`); I did not compare this with it line by line.
- Two forwards in a row, a fan-out, or a forward through a `Connection` (an event heard, not an ask). Only one
  ask through one program was built.
- A timer's step that sends on. Not tested.
- Reads. `Peer` here forwards inputs only.
- Whether the kernel change (hand the saved `from` to `Command.request`) is as small as it looks. Not tried.
