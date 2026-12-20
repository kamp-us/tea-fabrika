---
summary: Which of the first-run map’s 18 notes still need a decision, which already have an answer and what to test after planning.
---

# What is left before Fabrika’s first run?

**Six decisions come out of eight notes. The other ten need no new first-run decision.** This is an audit of the [first-run map](https://github.com/kamp-us/tea-fabrika/issues/3464) as of December 20, 2026, after its first 55 children closed. The numbers identify entries in the old list, grouped by the work they need. The proposed cuts and test cases are recommendations. The linked answers own the rules.

**Start with the laptop.** It decides what can finish while the mini is unreachable. That answer also tells the room and post work when they have to wait. Cost is one permissions discussion before settling the reconnect screens. Confidence 90%. The planning, event ordering and bot questions can proceed independently.

## Eight notes with six decisions

### 1 and 16. What can Ada’s laptop decide on its own?

- **1. Two Ledgers.** Each [computer](https://github.com/kamp-us/tea-fabrika/issues/3651#issuecomment-7804342239) owns its own log. A mount locates work. [Signing in](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880905222) adds no room rights. A [team-hosted agent](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955) is stamped by the project. Every computer has its own kernel and [asks Identity and Permissions](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118).
- **16. Personal permissions.** The [owning kernel](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521) checks everyone behind the action. It requires read access for disclosure, write access for each change and waits if a check is unavailable. A prepared edit can save both files offline when every check is local. [An entered correction](https://github.com/kamp-us/tea-fabrika/issues/3780#issuecomment-7885461008) stays private on that laptop. A save grants no right to launch. What local permission lets Scout see an existing file? Which facts can the laptop prove by itself, and which require the project’s current evidence?
- **Try it.** Ada goes offline with one wholly local edit and one that depends on a project permission. Revoke that permission and grant it back while she is away. Check the old offer, a fresh offer and a lost reply after a successful save. A fresh grant cannot repair a broken history of access. A retry after a successful commit must still find the original result.

### 5. Which event changes the run first?

[All 32 findings and six additional checks](./first-run-outside-review-audit.md) have a source or an explicit open case. [Scout’s verdict](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149) counts as Ada and Scout inside fabsh and goes to GitHub as the bot’s check on the exact commit. [CI](https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435) verifies its own result. A [reserved job](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) with [pinned versions](https://github.com/kamp-us/tea-fabrika/issues/3726#issuecomment-7837671892) and [saved decisions](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952) already has a durable identity.

[Each source stays in order](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425). [Both routes on one event fire before an ending](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886). [One child’s first saved final result wins](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7837368056). Those rules do not choose between two different children. The Ledger already gives each entry a [position in the whole log](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Entry.ts#L23-L33). Is that the order the parent acts on, or does the parent commit its own choice?

**Try it.** Give a script two independent checks. One passes and can start a paid review. The other cancels and ends the script. Save both while the parent sleeps. Deliver the news backwards, restart after one route commits and repeat. Account for the decision, the outstanding review and its cost. If the first send has left, ending a script cannot undo it. Test the narrower case of two edges on one event as well.

### 7. Which plan goes to the builder?

[The run includes planning](https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024). [The current script](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/guidelines/programs/fabsh.md#the-land-script) starts with `build`. [The agent decision](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536) explicitly left the handoff open. Today a [fresh planner writes on the ticket and the lead reads it](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.agents/skills/lead/SKILL.md#L25-L30). Nobody signs it. [The builder needs the comment links](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.agents/skills/laws-and-build/SKILL.md#L12-L15). [Checking a plan for contradictions](https://github.com/kamp-us/tea-fabrika/issues/3677) is a separate open issue.

**Try it.** Plan ticket 7 at revision 2. Before Forge starts, change a criterion at revision 3. Compare a reviewed plan supplied at launch with a planner step in `.fab`. Who plans, reads, resolves questions and pays? Which revision does the builder get? Lose the reply to a paid planning turn and resume. A second run should be able to bring a suitable existing plan without paying twice for the same work.

### 11 and 13. What does a room member hear?

- **11. Typing.** [S13](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/guidelines/programs/fabsh-screen.md#s13-a-working-sign-passes) requires temporary words and an agent clock. [Private edits](https://github.com/kamp-us/tea-fabrika/issues/3780#issuecomment-7885461008) produce no sign. Decide who sees it, what carries it while the member is present and when it expires after silence, a disconnect or lost access. Check history, export and reconnect for zero traces. [Transport](https://github.com/kamp-us/tea-fabrika/issues/3686#issuecomment-7835362634) can report a connection. Room membership has its own rules.
- **13. Joining and returning.** [Join and leave are entries](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118). The Ledger can [follow from a position](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/ledger/src/Ledger.ts#L128-L132). A [program following a run](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425) saves its own progress. [Where does a member keep a place across prompt closes?](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804152745) How do they join from a terminal, and what is an alert versus available history? Keep [the existing join program](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) for combining inputs.
- **Try it.** Ada has two prompts on one laptop. Noor posts twice, mentions her once and leaves. Reopen after sleep, then after a permission change. Keep distinct posts and drop stale signs. Compare room alerts with [the rule against repeating run alerts](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952). A future fork command can use the [empty new room](https://github.com/kamp-us/tea-fabrika/issues/3508#issuecomment-7679648304) and room access rules. The rehearsal only needs both people in the same room.

### 14. Did the room get the post?

A [post belongs to the room](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118). Its mention is a separate send. A reachable room can keep a post [even when its flow is down](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970). Decide what Enter does when the project is already unreachable. Contrast that with a post that might already be there. What can Ada recover, cancel or deliberately send again? Check a refused mention too.

**Try it.** [Six SQLite cases](./first-run-post-retry.md) gave one post with zero, one or two mentions. Restore the same post, mention and destination after a lost reply. Repeat after a name change, after revocation and after a deliberate second Enter. Check the room, Scout’s actual inbox, private status and paid turns separately.

[Wait for the original project host](https://github.com/kamp-us/tea-fabrika/issues/3643#issuecomment-7836985657) during an outage. [Sharing personal programs](https://github.com/kamp-us/tea-fabrika/issues/3651#issuecomment-7804342239) and making [personal rooms](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958) are outside the rehearsal. When they arrive, use the owning computer and room id to find the source. Decide how a share file supplies permission, where followers wait for a sleeping personal host and how a move transfers access and saved positions before enabling those operations.

### 15. Who finishes a bot write during the switch?

[Tracker](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) handles issue comments, [ChangeRequests](https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737) owns branch and pull request writes, and [Delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681) queues the merge. Reuse the grant check with the program as asker. [Keep the existing Worker and Ledger](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063), with the runner binding and [one installer](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556). [Pack settings](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606) belong in `.kalfa/kalfa.toml`. The [bot settings](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/fabrikalfa/app/.fabrikalfa/fabrikalfa.toml) stay in place. Future settings and record moves can use the program’s grants and journal, with old records still attributable to their original caller.

**Try it.** [Existing routes stay live until their programs take over](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958). The [old route](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/fabrikalfa/app/src/Ask.ts#L140-L170) can dispatch a pull request close [before recording the result](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/fabrikalfa/app/src/ChangeRequest.ts#L57-L87). Lose that reply at handover. Delivery still sees an open pull request. [One empty read](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970) cannot prove the earlier close will never take effect. Who can act now, and who recovers the [old record](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/fabrikalfa/app/src/Record.ts#L254-L330)? Try the old route again after the switch and keep unrelated jobs working. This concerns the deployed test. The local backends can proceed independently.

## Ten notes that need no new first-run decision

### 2. Task and its assignee

[Task is a core piece](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/decisions/3460-kalfa-has-six-core-pieces.md), expressed as a [deferred tool use](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/decisions/0052-outside-work-is-a-tool.md). Its [assignee](https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024) does that work. Keep [ticket responsibility and permission to answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) separate. At build time reconcile [the older glossary line](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/program/GLOSSARY.md#L178-L184) and [Tool](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/program/src/Tool.ts). [The previous build issue](https://github.com/kamp-us/tea-fabrika/issues/3517#issuecomment-7510107770) closed because it was cut early. Verify that waking twice reuses the same handoff and a saved result.

### 3. Secrets, services and children

[Settings](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/secrets/src/Settings.ts#L1-L9) map a [secret name](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/decisions/0015-state-holds-secret-names.md) to a store and item. Check authority on use. Keep secret bytes out of the tree and history. Use [running service inspection](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) for effective arguments and [safe settings](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606) for public values. A tree view can display those later. The [current tree answer](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529) gives each room an id and access inherited from its parent or set locally. Preserve those facts. The rehearsal never needs to remove a populated parent. Decide what happens to inherited and independent children before enabling that operation.

### 4. Language details

Use [`from . use land`](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883136281) and then `land`. Keep `use @github` for a script’s running dependency. A path in command position can wait for the reader and resolver. [Controls](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862439825) cannot reach private steps. [A restart keeps the id](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684). A final exit releases the local name, and one cannot revive that step in place. [A retry keeps its target, a fresh command resolves again](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450). If the old target is gone, [tell the recorded senders privately](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952). An uncovered room event is a public notice and a [child ending without an answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7837069057) has its own rule.

Keep the [published inputs and ending fields](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030), [argument defaults](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606) and [current examples](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/guidelines/programs/fabsh.md#the-land-script). The exact `inputs` spelling is still provisional. Test the same declarations across nested scripts. No first-run example needs an ordinary event and an ending with the same name, a path shortcut or an in-place resurrection.

### 6. Sender work to size

The [sender answer](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969) requires everyone behind a send to pass, plus a separate grant for the program’s outside operation. [The original estimate](https://github.com/kamp-us/tea-fabrika/issues/3600#issuecomment-7694156267) omits part of this. [Sender](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/identity/src/Sender.ts#L19-L24) still holds one origin, and [Permissions](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/kalfa/permissions/src/Permission.ts#L32-L47) checks one subject at a time. Size the chain, stamp, required check and program grants in the spec. Reuse [stamping](https://github.com/kamp-us/tea-fabrika/issues/2119), [contextual permissions](https://github.com/kamp-us/tea-fabrika/issues/2094), [revocation](https://github.com/kamp-us/tea-fabrika/issues/2905) and [guarded writers](https://github.com/kamp-us/tea-fabrika/issues/3334) where they fit. Check [the wider input permissions question](https://github.com/kamp-us/tea-fabrika/issues/3428) before cutting duplicate work.

**Try it.** Noor asks Ada’s Scout. An edge written by Ada forwards the result through a script. Remove Noor’s right during the wait. The script must gain no authority by wrapping the reviewer. Try a separate observer too. It [acts on its own authority](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425).

### 8. Selecting the real ticket

The [starter](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955) writes a tiny real issue once the steps are known. Lock both issue and pull request to writers before agents read each. Record this in the deployed run checklist. Verify authors and existing text separately. The process still lacks a sandbox. Picking the ticket today would tie the test to a possibly stale job.

### 9. Seven screen details

Read the seven choices in [the screen proposal](https://github.com/kamp-us/tea-fabrika/pull/3637) through [the later controls decision](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952).

- **8, 15, 16, 17 and 18.** Completion starts below the prompt and restores consequences before Enter. A race keeps the losing draft editable and explains privately. One answer has focus. History and full details remain reachable. Start with the three oldest pending questions and a count, then follow the selection.
- **14.** [The process list](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/guidelines/programs/fabsh-screen.md#s12-the-process-list-keeps-name-id-and-life-apart) distinguishes the name, stable id, life and starter. Test the layout at the small sizes. The example punctuation can change.
- **10.** Reuse can fill a permitted line and await Enter. Agent proposals have their own review. A future unsolicited suggestion can reuse the [shared reader](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883136281) and still require a deliberate submission.

[The screen plan](https://github.com/kamp-us/tea-fabrika/pull/3640) remains an unapproved draft. Update it against the newer decisions during build planning.

### 10. Terminal and program order

Start with the [near program and view contract](https://github.com/kamp-us/tea-fabrika/issues/3641#issuecomment-7797751616) and [declaration](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/decisions/3654-a-programs-declaration-is-four-maps-from-a-name-to-a-plain-schema.md). Keep keystrokes local. In the installed `@effect/platform-node-shared` 4.2.1, `src/NodeTerminal.ts` lines 210–216 end the default input on Escape, Ctrl+C and Ctrl+D. Its `make` takes a `shouldQuit` override. Exercise all three keys in the prompt and check input still works after cancellation. This is a build check.

### 12. A pack from this repo

[The pack decision](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md#L13-L21) already requires an explicit listing. A path source starts with a dot, resolves relative to that file and takes neither a ref nor a lock entry. [Import the one pack directly](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958) first. The loader later supplies the same [program and version pairs](https://github.com/kamp-us/tea-fabrika/issues/3726#issuecomment-7837671892).

### 17. Terminal block marks

[The first run uses an ordinary terminal](https://github.com/kamp-us/tea-fabrika/issues/3633#issuecomment-7828695647). Preserve [row text and occurrence ids](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952). Leave the byte sequence’s number, fields and first emission to the custom pane. The terminal renderer already owns the bytes. No test needs that private sequence today.

### 18. Scheduled starts

[Keep the listener’s timer and catch-up input](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642). Scheduled starts come next. Use the profile’s lifetime for the logged-out case, [explicit authority and budget](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) before enabling unattended agent turns, and [ordered activation](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556) to investigate live edits. The scheduler’s distinct `skipped` and `missed` events can feed the eventual display. A future `land_oldest` can read [Tracker](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) each time it starts a child. No running process needs mutable arguments.

## When the map can close

[Finish the decisions and specify their tests](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863874034). Gather them with [`/to-spec` and then `/to-tickets`](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/issue-tracker.md#build-tickets). Keep the five early build issues on hold until then. First test [the mini and two laptops](https://github.com/kamp-us/tea-fabrika/issues/3643#issuecomment-7836985657) with real agents and local backends. Then test [one actual merge](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063) on the deployed project. Both must exercise the approved connection.

## What was checked

I checked the map, its original 55 children and their 683 comments, the open backlog, the records and [this main revision](https://github.com/kamp-us/tea-fabrika/tree/321fb9ff1015cfcfe1cbea7e49c705e854f2e485). To repeat the eight existing suites from the repo root on Node 26.13.0, run

```sh
pnpm install --frozen-lockfile
nice -n 15 pnpm exec vitest run \
  kalfa/identity/src/Sender.test.ts kalfa/permissions/src/Permission.test.ts \
  kalfa/secrets/src/Fetch.test.ts kalfa/secrets/src/FetchLeak.test.ts \
  kalfa/ledger/src/transport/Follow.test.ts kalfa/program/src/Tool.test.ts \
  kalfa/program/src/InboxLedger.send.test.ts kalfa/program/src/JournalLedger.test.ts
```

All 82 tests passed. The host refused the lower scheduling priority. [The separate SQLite check](./first-run-post-retry.md) includes its own repeat instructions.

## Limits

The six questions are a judgment about the two planned tests. A future feature may require more decisions. The package tests do not exercise the composed room, a paid agent, a real terminal, a service migration or a merge. Neither acceptance run happened during this audit. No product rule changed.
