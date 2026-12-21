---
summary: Where the first run's 18 questions landed, how to break both acceptance runs and which local checks still leave work for the build.
---

# Is the first run ready to build?

**Yes.** The [map](https://github.com/kamp-us/tea-fabrika/issues/3464) has 62 answers. The last check found one real gap. The existing bot has
saved work and can be healthy before any release program exists to approve an upgrade. The
[deployment answer](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556) now covers that one release. No first-run design choice remains open.
The [close rule](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7863874034) puts both real acceptance runs in the build.

This check started on December 21, 2026 with the map, 62 closed children, 803 comments on those children,
two on the map and 27 on nine related build tickets. The counts precede the
[first upgrade clarification](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7901917004) and its [independent review](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7901984021).
Each child has one direct answer link in the map. Start with the
[reading guide](https://github.com/kamp-us/tea-fabrika/blob/ad897a6a0faa749adce2a0be558fbee0eba167c4/.kalfa/research/first-run-reading-guide.md)
for earlier maps, experiments and code. The ticket answers own the decisions.

## One connection to prove twice

Ada and Noor work in `land-7`. The root owns the [shared flow](https://github.com/kamp-us/tea-fabrika/issues/3687#issuecomment-7837027205). That flow owns two public steps. Use the
[reviewed landing script](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/packs/fabrika/land.fab) and a second CI step. Start them in the room.

```fab
from /packs/fabrika use land, ci
land --ticket 7 --planner @scribe --builder @forge --reviewer @scout as t7
ci as after
```

Ada mentions Scout. Scout proposes one connection. The proposal itself starts no check.
Noor follows the job and posts a finding as Noor. She cannot approve on Ada’s behalf. Ada sees the
exact steps, what will run and what it can cost. She approves the change in place. Bind both process ids.
Reusing either name cannot move the connection to a replacement.

```fab
@t7: done -> @after.check
```

1. Save the approval. Lose its reply. Close both laptops. The reviewed commit is `c1`, the actual
   merged commit is `m1`. When the project saves `done { commit: "m1" }`, the shared flow sends one new
   [check request](https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435) for `m1`, even if a previous build passed. Finishing `t7` leaves its sibling running.
2. Crash the shared flow between saving the send and getting its reply. Let Kalfa restore it. Find that same request. A retry must
   never buy a second build. Remove the connection and retry the original approval. It stays removed.
3. Reverse the order. Install the connection after the external merge but before the saved `done`. It
   still applies. Install it after the saved `done` and nothing fires. Rerun with permission lost before
   forwarding. Check the event senders and connection author. Refuse the send. A program also needs its own grant for outside work. [Recovery](https://github.com/kamp-us/tea-fabrika/issues/3751#issuecomment-7864114970) · [Order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900854762) · [Senders](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969)
4. Check the [ticket](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) separately. A verifier checks the actual merge against one criterion and
   opening. Only checked evidence reaches the recorder. A screenshot can still be missing. Reopen the
   criterion and replay the old receipt. The new opening stays open.

The [static caller](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/.kalfa/etc/check_after_land.fab) shows the public fields. Use the live connection
for this run. Starting that caller as well would create another job. The room’s flow can independently ask for
verification using the same public result. Neither caller reaches inside the private builder.
[The executable comparison](./first-run-landing-evidence.md) shows where the old caller failed.

### On the mini

Use [two prepared laptops](https://github.com/kamp-us/tea-fabrika/issues/3765#issuecomment-7880905222) and separate people, keys, files and agent logins. The
[mini](https://github.com/kamp-us/tea-fabrika/issues/3643#issuecomment-7836985657) runs the project and real agents with local code host, CI and merge services.
Keep the mini awake and internet access on. Estimate paid work before the trial and record actual charges.
Try an unanswered proposal first.
Then run the approved case above. Lose a writer reply. Both clients leave. Work continues on the mini.
Check each person’s history on return. Crash the project process alone. Let the separate build host finish
and recover that exact result once. Then restart the whole mini during a paid turn. Start the services by
hand if necessary. Recover the saved work. Silence cannot justify another paid turn.
[Runner](https://github.com/kamp-us/tea-fabrika/issues/3683#issuecomment-7836546020) · [Agent sessions](https://github.com/kamp-us/tea-fabrika/issues/3771#issuecomment-7881221509)

### On Cloudflare

The [current source](https://github.com/kamp-us/tea-fabrika/blob/0005a31b02576f961cdb1f732ba7c88cb0c74962/fabrikalfa/app/src/worker.ts#L54-L86) names the existing Worker and Ledger.
The [first upgrade](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556) needs a fresh project owner approval of the exact release and cloud plan.
Keep jobs running while the one installer adds only the policy and release handler. Check for earlier
attempts first. Keep the claim outside the Worker. Interrupt each host effect. A partial or uncertain
result stays with that operation. Only proof that nothing happened and nothing can still happen permits
another attempt with fresh approval. A confirmed install spends the one permission
even if the first health check fails. Rollback cannot restore it. Verify the old jobs, alarms and grants.

Use the installed policy for the next ordinary release. Preserve the Ledger and bindings. Use the
[protected root start](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063) before login. [Account for old bot writes](https://github.com/kamp-us/tea-fabrika/issues/3789#issuecomment-7901363150) before new ones
can conflict. Lose a close reply and try to queue the same change. Keep that conflict waiting while
unrelated work proceeds. Repeat in the opposite order with an outstanding queue entry.

The [starter](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955) files a tiny real ticket and locks the issue and pull request to writers before
agents read each one. The starter checks authors and existing text by hand. The Mac connects out for Git and agent work.
Keep an existing assignee. The [bot writer](https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737) pushes the checked work. Match the CI result,
[independent review](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149) and current patch again before [delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681). A change to CI itself
needs the qualified person’s approval. Try a replacement commit and a lost queue reply. Verify the
actual merge, then prove the approved room connection carried that merged commit.

## The original 18 notes

The numbers come from the [previous audit](https://github.com/kamp-us/tea-fabrika/blob/9051c5c59d10b7d757202c2037c0236ef4cd91a9/.kalfa/research/first-run-map-audit.md). Each row links the current answer.
The [outside review](./first-run-outside-check.md) has the separate 32 findings and six additional checks.

| Note                                     | What to check                                                                                                                                                                                                                                   | Where the answer lives                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, 16. Two computers and a personal save | Save both local files offline. Lose and regain a required team grant before the project decides. Retire that offer. If a save already passed, recover its original result.                                                                      | [Computers](https://github.com/kamp-us/tea-fabrika/issues/3651#issuecomment-7804342239) · [Permissions](https://github.com/kamp-us/tea-fabrika/issues/3784#issuecomment-7893709553) · [Files](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7883871521) · [Editing](https://github.com/kamp-us/tea-fabrika/issues/3780#issuecomment-7885461008) |
| 2. A task                                | Wake a `Tool.deferred` handoff twice. Find the same turn. Keep its assignee distinct from the ticket assignee. Carry the old glossary correction into the build.                                                                                | [Deferred work](https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024) · [Earlier task ticket](https://github.com/kamp-us/tea-fabrika/issues/3517#issuecomment-7510107770)                                                                                                                                                                   |
| 3. Names in the tree                     | Keep secret names separate from secret bytes. Inspect effective arguments and public settings. Keep room ids and inheritance. Removal of a populated parent can wait until inheritance and child moves are settled.                             | [Tree](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7827748529) · [Inspection](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) · [Settings](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606)                                                                                            |
| 4. Language                              | Resolve explicit imports. Forward `answer` and `fix` with the question id. Refuse private controls. A retry keeps its original recipient even after name reuse.                                                                                 | [Reader](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883136281) · [Controls](https://github.com/kamp-us/tea-fabrika/issues/3754#issuecomment-7862439825) · [Inbox](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450)                                                                                               |
| 5. Ordering                              | Wake in reverse order. Process the results already waiting when review was requested before releasing paid work. Reject competing endings, including the fallback when a retry cap runs out.                                                    | [Order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900854762) · [Follow](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425)                                                                                                                                                                                        |
| 6. Sender checks                         | Check all senders, the edge author and the program’s separate outside grant. Carry them through a wrapper. With no eligible responder, show the block. Budget for these checks beyond the early estimate.                                       | [Authority](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969) · [Answers](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952) · [Estimate](https://github.com/kamp-us/tea-fabrika/issues/3600#issuecomment-7694156267) · [Broader permission work](https://github.com/kamp-us/tea-fabrika/issues/3428)          |
| 7. Planning                              | Read the ticket and verify a fitting plan before paying a planner. Test a changed criterion and a missing reply. Start planner, builder and reviewer fresh. A direct build cannot hire a planner.                                               | [Plan](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895898410) · [Paid work](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672) · [Programs](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635) · [Separate lead review](https://github.com/kamp-us/tea-fabrika/issues/3677)                |
| 8. Real ticket                           | Choose the small change at run time. Verify the writer limits before agent access.                                                                                                                                                              | [Git and agents](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955)                                                                                                                                                                                                                                                                      |
| 9, 10. Terminal                          | Use an ordinary terminal. Check narrow screens without color, cost, focus, losing replies and history. Keep typing local. Exercise Escape, Ctrl+C and Ctrl+D. The earlier screen draft cannot override later decisions.                         | [Screen](https://github.com/kamp-us/tea-fabrika/issues/3570#issuecomment-7794284086) · [Prompt](https://github.com/kamp-us/tea-fabrika/issues/3641#issuecomment-7797751616) · [Interaction](https://github.com/kamp-us/tea-fabrika/issues/3636#issuecomment-7882382952) · [Draft](https://github.com/kamp-us/tea-fabrika/pull/3640)                               |
| 11, 13. Presence and return              | Expire typing for joined readers with the room open. Mark read in a second prompt. Keep a later mention unread. Never replay the old alert.                                                                                                     | [Rooms](https://github.com/kamp-us/tea-fabrika/issues/3786#issuecomment-7895016923)                                                                                                                                                                                                                                                                               |
| 12. One pack                             | Import one known `@kalfa/fabrika` at build time. Mount `.kalfa/packs/` at `/packs`. Each room supplies direct entries under its own access rules. The project binds the provider with `with` and supplies settings. No manifest or export word. | [Pack](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635) · [Install](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958) · [OS and kernel](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118)                                                                                          |
| 14. Posts                                | Keep an unsent draft local. Recover the original post, mention and destination separately. A failed mention leaves an accepted post intact.                                                                                                     | [Lost replies](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894264055)                                                                                                                                                                                                                                                                        |
| 15. Old writes                           | Preserve grants and account for the outcomes they might have started. Widen a hold only where an unknown target requires it. Separate the first policy from the later handover.                                                                 | [Handover](https://github.com/kamp-us/tea-fabrika/issues/3789#issuecomment-7901363150) · [Deployment](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556)                                                                                                                                                                                 |
| 17. Terminal marks                       | Keep stable row and step ids. The future renderer can add its own marks from those facts.                                                                                                                                                       | [Terminal](https://github.com/kamp-us/tea-fabrika/issues/3633#issuecomment-7828695647) · [Projection](https://github.com/kamp-us/tea-fabrika/issues/3747#issuecomment-7860006815)                                                                                                                                                                                 |
| 18. Timers                               | Keep the listener’s catch-up timer. A later scheduled start can send the same `catch_up` input.                                                                                                                                                 | [Start file](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642)                                                                                                                                                                                                                                                                          |

## Five early build tickets

Reuse these tickets. Several old examples are obsolete. Keep their acceptance checks and reconcile the wording
with the linked decisions before restoring readiness. The open blockers below are from the December 21 check.

| Ticket                                                                | Keep                                                                                                                                                                                                           | Open blockers                                                                                                                            |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [Listener](https://github.com/kamp-us/tea-fabrika/issues/3520)        | Verify and save before acknowledgment. Read the current state. Keep the sender only for a confirmed change. Recover an unfinished read before catching up.                                                     | [Signature](https://github.com/kamp-us/tea-fabrika/issues/1960) · [Watch](https://github.com/kamp-us/tea-fabrika/issues/1957)            |
| [Catch up](https://github.com/kamp-us/tea-fabrika/issues/3521)        | Drop a notification. A due watch can refresh before the shared pass. A matching read satisfies both without a duplicate review.                                                                                | [Listener](https://github.com/kamp-us/tea-fabrika/issues/3520) · [Conditional watch](https://github.com/kamp-us/tea-fabrika/issues/1948) |
| [Branch pattern](https://github.com/kamp-us/tea-fabrika/issues/3527)  | Check the actual `changerequest` program’s grant against the configured pattern. Refuse main, a moved branch and an existing name on create.                                                                   | None                                                                                                                                     |
| [Delete a branch](https://github.com/kamp-us/tea-fabrika/issues/3528) | Require the expected revision and authorized branch. Keep the [provider race](https://github.com/kamp-us/tea-fabrika/issues/2824) visible. A stopped flow leaves its change open. New branch cleanup can wait. | [Branch pattern](https://github.com/kamp-us/tea-fabrika/issues/3527)                                                                     |
| [Pack package](https://github.com/kamp-us/tea-fabrika/issues/3551)    | Check the [named entries and handlers](https://github.com/kamp-us/tea-fabrika/issues/3551#issuecomment-7901417094), a missing handler and a changed schema. Keep the package checks and one source tree.       | None                                                                                                                                     |

Carry the [deferred task](https://github.com/kamp-us/tea-fabrika/issues/3517) and [output](https://github.com/kamp-us/tea-fabrika/issues/3558) requirements forward. The latest state
can replace an older state. Every routed event still needs its own position. The
[single output record](https://github.com/kamp-us/tea-fabrika/issues/3529) and [Records package](https://github.com/kamp-us/tea-fabrika/issues/3550) fixes already landed.
Include [hosted supervision](https://github.com/kamp-us/tea-fabrika/issues/3343), [guarded writes](https://github.com/kamp-us/tea-fabrika/issues/3334) and the
[repeated journal reads](https://github.com/kamp-us/tea-fabrika/issues/3411) in the dependency check. The [map](https://github.com/kamp-us/tea-fabrika/issues/3464) places the move
of the existing `kalfa/fabos` glossary into `kalfa/os` with the creation of `@kalfa/os`.

The reviewed pack source is `.kalfa/packs/fabrika/`. Discovery and publication wait. A later loader can
supply the same checked entries using the agreed remote pins and locks. The first run also leaves out
the custom pane, agent sandbox, keychain, login service, automated author checks and full room secrecy.

[Conditional GitHub reads](https://github.com/kamp-us/tea-fabrika/issues/1947) belongs to a separate client plan. It can help the
[listener](https://github.com/kamp-us/tea-fabrika/issues/3469#issuecomment-7472487670) without waiting for a pack loader or a cloud release. Its
[saved work](https://github.com/kamp-us/tea-fabrika/issues/1947#issuecomment-7421139332) still needs review. For the pack itself, the
[first suggested test](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/kalfa/fabsh/prototype/fabrika/PLAN.md#build-order-and-size) is to inspect
and run the same CI entry and recover a lost reply on a real runner. Its estimate assumes the needed
host and domain services exist.

## What ran

Use Node 26.13.0, the pinned pnpm and `pnpm install --frozen-lockfile` in each checkout.
On [the checked main revision](https://github.com/kamp-us/tea-fabrika/commit/0005a31b02576f961cdb1f732ba7c88cb0c74962)
the following eight suites passed all 82 tests.

```sh
nice -n 15 pnpm exec vitest run \
  kalfa/identity/src/Sender.test.ts kalfa/permissions/src/Permission.test.ts \
  kalfa/secrets/src/Fetch.test.ts kalfa/secrets/src/FetchLeak.test.ts \
  kalfa/ledger/src/transport/Follow.test.ts kalfa/program/src/Tool.test.ts \
  kalfa/program/src/InboxLedger.send.test.ts kalfa/program/src/JournalLedger.test.ts
```

| Rerun                                                                                                                                                          | Result and limit                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Six SQLite reopen cases](https://github.com/kamp-us/tea-fabrika/blob/9051c5c59d10b7d757202c2037c0236ef4cd91a9/.kalfa/research/first-run-post-retry.md)        | Skipping an accepted post could lose the mention. Creating another send could duplicate it. Retrying the original post, mention and destination kept one of each on either side of the crash.                              |
| [Eight room recovery groups](https://github.com/kamp-us/tea-fabrika/blob/a5eb743e454d0557feb161ed836187b562793d9f/.kalfa/research/room-recovery/README.md)     | Ran the extracted trials against that main revision. All eight matched, including 16 proposal cases. With the guards removed, cancellation could appear to win while the project still started the job.                    |
| [Seven event order trials](https://github.com/kamp-us/tea-fabrika/blob/1a578faa5a65f5c3984afa663ff691e7f8519d52/kalfa/program/prototype/event-order/README.md) | Wake order could pick a different result across a crash. The saved order held. A first scan could miss an earlier cancellation. Rechecking matched the expected choice across 128 schedules.                               |
| [Pack example](https://github.com/kamp-us/tea-fabrika/blob/647853a2c8ffb0b7613acae70e4682cee899877a/kalfa/fabsh/prototype/fabrika/README.md)                   | 109 tests passed, including 18 restart points in separate processes. The 22 comparisons, strict type check and native host proof passed. The local runner uses stand-ins.                                                  |
| [Caller and retry checks](./first-run-landing-evidence.md)                                                                                                     | The old caller failed on a missing planner and obsolete field. The adapted caller passed. A bare commit failed as evidence. One run reached 13 automatic fixes and waited on the same question after restoring saved data. |

**What remains unproved.** These trials cost $0 in agent calls. They cannot demonstrate actual access on
three Macs, paid agent recovery, live passkey approval, the first host change, GitHub’s queue or a complete
room-to-merge run. No production request was made by the trials. A provider may leave a write unresolved.
The affected work must then wait.

**Open first-run decisions**

None found.
