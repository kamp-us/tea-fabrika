# Can Scout ask what Tab would offer?

Yes. Give Scout a local Kalfa program that takes a draft and an optional cursor. Run the same [query](./complete.mjs) as Tab with the names and declarations this caller can see. The host supplies that view. The caller supplies only text and position. Scout can ask without opening Ada’s prompt or taking a step in the room.

**Recommendation, 90% confidence.** Try the private call first. It costs each host a current view of the room and the caller’s imports. It keeps drafts and repeated lookups out of the room. The [screen guide](https://github.com/kamp-us/tea-fabrika/blob/41f9943ca323fe50829cdadd2bcb7c43c73baedf/.kalfa/guidelines/programs/fabsh-screen.md#s17-tab-fills-what-is-sure-and-enter-is-exact) already assigns one query to Tab, help and agents. This study tries ways to call it. No command or public API is settled here.

## Try it

Open [the playground](./complete.html) locally. Each side starts with its own copy of the example. Choose **Two imports**, **Switch import**, then **Ask @t7**. The next start changes. The running step keeps its original interface. The page includes the reader, query and landing script. It runs offline without a model.

For the actual [Kalfa program](./local.mjs), use Node 26.13.0 and the workspace install on this study branch. From the repository root run the following.

```sh
pnpm install --frozen-lockfile
cd kalfa/fabsh/prototype/parser
node ask.mjs
node replay.mjs
printf '%s\n' '{"line":"@t7: done -> @"}' | node ask.mjs --stdin
printf '%s\n' '{"line":"from . use land, try_once","cursor":13}' | node ask.mjs --stdin
```

The first request returns the two names that can take the event directly in this example.

```json
{
  "_tag": "choices",
  "kind": "destination",
  "start": 13,
  "end": 14,
  "choices": [
    { "name": "@after.check", "insert": "@after.check" },
    { "name": "@reviewer.check", "insert": "@reviewer.check" }
  ]
}
```

A candidate is one name offered to fill in. Its edit replaces the text from `start` up to but excluding `end`. Positions count UTF-16 units from zero, like JavaScript string indexes. Omit the cursor to ask at the end. Use the edit only while the same draft, cursor, caller and visible declarations still apply. Drop a late answer. A private host can track those facts alongside each request.

## Let the program teach its own words

The [view](./views.mjs) reads the public names from [the landing script](./flows/ready_for_me.fab). It supplies sample types for pack fields. The grammar identifies the part of the line being edited. The caller’s view supplies the names that fit there.

| Scout asks about                       | Reply in the first view           | What changed                                |
| -------------------------------------- | --------------------------------- | ------------------------------------------- |
| `@t7` followed by a space              | `fix`, `release`                  | Inputs this run declares                    |
| `@t7:`                                 | `done`, `stopped`                 | Endings visible as events                   |
| `@t7: done -> @`                       | `@after.check`, `@reviewer.check` | Both take a commit in a field called `head` |
| `@t7: stopped -> @`                    | No visible match                  | This ending has no commit                   |
| `# @t7:`                               | No name here                      | This is a post                              |
| `land --ticket 7 as`                   | A new name                        | The caller invents this one                 |
| `land --ticket 7 --b`                  | `--builder`                       | The caller has already supplied `--ticket`  |
| `schedule --step (land --ticket 7 --b` | `--builder`                       | The cursor belongs to the nested call       |

**Two good completions can do very different work.** In this room, one checks the merged commit and the other can start a paid review. A third program, `@preview.check`, also takes a field named `head`, but needs a branch. The trial compares the names and simple types of every required field for direct sends. The two matching names stay separate choices. A candidate carries no consent. [A proposal](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863459191) shows the exact work and cost for approval. On acceptance the room still checks the actual step identities, permission and the combined flow. A [new connection](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863418222) can see only later events.

**The same name can have two answers.** In three concurrent calls for `land --ticket 7 --b`, the original import, a hypothetical second import and the original again gave `--builder`, `--branch`, `--builder`. A request cannot select a sender. A host must restrict its view to [everyone behind the request](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7882427476) before matching, counting or ordering names. A [broken explicit import](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521) still owns the name. Never quietly ask the pack version.

**An empty list loses information.** A current view with no visible match returns `no-match`. A missing current view returns `unavailable`. A known hint such as a new name, an empty draft, an invalid request and a position outside the trial’s completion vocabulary each have a separate reply. A missing or hidden actor has the same empty match for its events. [Empty Tab](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7864450958) belongs to waiting questions in that prompt. Scout gets no question ids, personal history, guesses or approval from this call.

## Two edits that broke the first attempt

- At the end of `from . use`, appending the name `land` gives `from . useland`. Return the bare name for the list and the edit `" land"` including its leading space.
- In `@t7:| done -> @after.check`, the bar marks the cursor. Reading only the part before it offered to insert a second event. In eight lines, 12 edits like this broke the syntax. The [reader](./reader.mjs) now tells the [cursor query](./draft.mjs) when it reaches a name in the whole line, including the text after the cursor. In `from . use la|nd, try_once`, the prefix is `la` and the edit covers all of `land`. The comma and next import survive.

The [walkthrough](./ask.mjs) compared 286 replies through the memory program with the direct query, including every cursor position in eight complete lines. All 195 edits from that sweep parsed again. That is a syntax check. Replacing a program name can still leave it with arguments it cannot take.

## Recovery can show yesterday’s choices

The [replay trial](./replay.mjs) runs a Kalfa step that asks through a journaled tool. Stop the step after the tool saves its answer. Remove `@t7` from the sample view. Resume the same step and then ask again as new work.

| Run                                  | Answer                     | Total times the lookup ran |
| ------------------------------------ | -------------------------- | -------------------------: |
| First step, stopped after the lookup | Saved `done`, `stopped`    |                          1 |
| Same step resumed                    | Replayed `done`, `stopped` |                          1 |
| New request                          | No visible match           |                          2 |

This is how [tool recovery](../../../program/docs/explanation/about-recovery.md) keeps earlier work from happening twice. A recovered answer records what was seen then. Check the current view before showing it again. A fresh memory journal for the small program keeps lookups separate. An enclosing agent step can still remember its own earlier result.

## Where to expose it

1. **Local program.** The editor calls the pure function directly. The agent host supplies the view and runs one input through today’s `@kalfa/program` on its own computer with a fresh memory journal. A command such as `kalfa program fabsh complete --room /public/land-7 "@t7:"` could sit beside [exec](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304). That spelling is a sketch. Pass the draft as data in a host or over standard input. Command arguments can show up in shell history. The [local prompt](https://github.com/kamp-us/tea-fabrika/issues/3641#issuecomment-7797751616) never hands its unsent line to an agent.
2. **An ordinary program in a flow.** [A possible exercise](./flows/suggest.fab) imports `complete` explicitly and passes the result to its caller. It uses text because the line can be incomplete. A second call in an onboarding lesson could pass `"@t7:"` to show what the run can say back. Keep such a call for an intentionally shared exercise with a view suitable for everyone who can read the result. Like [help and deps](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675), it would leave a step. Sending private keystrokes through this path would put the draft in shared work. Adding `help --line` has the same cost.

[fish](https://fishshell.com/docs/current/cmds/complete.html) takes a line through `complete -C`. [PowerShell](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/tabexpansion2) exposes the same completion call it uses on Tab with an explicit cursor. [Erlang](https://www.erlang.org/doc/apps/stdlib/edlin_expand.html) returns completion text separately from matches. The [earlier comparison](https://github.com/kamp-us/tea-fabrika/blob/af78eb1d94329f7b6194588be7779306179df21d/.kalfa/research/fabsh-completion.md) covers the menu, history and other systems. [MCP completion](https://modelcontextprotocol.io/specification/2025-06-18/server/utilities/completion) concerns arguments to prompts and resources. This trial asks about a whole line.

## What this cannot tell us

The program uses a real memory journal. Room access, selected imports, the second signature, field types, ordering, cost and connectivity are examples. The exercise file passes the reader only. There is no installed command, live agent, room runner, approval, payment, file watcher or measurement of user comprehension. The query covers one line and a subset of names. It cannot decide that a complete flow will run, handle renamed fields, or prove a view is current. The browser shows both lists at once for comparison and omits full prompt navigation.
