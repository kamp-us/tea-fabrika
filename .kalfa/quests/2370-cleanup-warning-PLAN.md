# Plan: CU1 checks the refused folder clean-up warning (#2370)

Keep the existing `Warn` in `@kalfa/config`. Tighten CU1 so it checks exactly one log with the refused folder clean-up message, at `Warn`. Correct the source for the existing test-only `Platform` name in this follow-up PR, not in the historical PR. This is work in `kalfa/`, neither today's frozen version nor `next/`.

```ts
// Sketch: in holdsCleanup, with structured entries from the existing test logger.
const message = `${scene.name}'s folder was not removed.`;
const levels = found.logs.filter((entry) => entry.message === message).map((entry) => entry.level);
expect(levels, `${label}: the folder clean-up log levels`).toEqual(
  arrival === "refused" ? ["WARN"] : [],
);
```

## What is on main

- [Ticket 2370](https://github.com/kamp-us/tea-fabrika/issues/2370), including its comment, follows [PR 2326](https://github.com/kamp-us/tea-fabrika/pull/2326) for [ticket 2014](https://github.com/kamp-us/tea-fabrika/issues/2014). GitHub `main`, `origin/main` and the topic branch's starting `HEAD` agree at `a01f98eb1`. The PR's squash `6e75fb98229` is an ancestor. The original plan and the CU1 files are unchanged since that squash.
- [The original plan](kalfa-config-cleanup-PLAN.md#diskts-one-call) specifies `Warn` for an actual refusal and no log for the normal `"left"` result. [`unmake`](../../kalfa/config/src/internal/disk.ts#L49-L58) has exactly that `Warn` line on main (now line 57); the pre-2326 `unmake` already used the same message and level. The distinct `.lock was not removed.` warning in `onDisk` is not this law.
- [CU1's `holdsCleanup`](../../kalfa/config/src/SettingGroup.cleanup.test-support.ts#L323-L366) counts matches in serialized logs. PR 2326's [survivor withdrawal](https://github.com/kamp-us/tea-fabrika/commit/fc2f8add16f78191bb9c27567f1ebd4a56e1807d) describes the options-removal and message mutants, not a severity-only plant. The lead ran the narrow CU1 command below on `a01f98eb1` with Node 26.13.0: green as shipped, still green after `Warn` to `Debug` in `unmake` alone, then restored.
- [Decision 0089](../decisions/0089-a-settings-value-is-plain-data.md) and the [Configuration glossary](../../kalfa/config/GLOSSARY.md) are unchanged. This checks an existing log event, not a setting, a new schema or a Config diagnostic. No change to the product line, message, level, cause, exit, paths, releases or public types.

## Known way and test shape

[Elm's ports guide](https://guide.elm-lang.org/interop/ports.html) uses ports for messages across a runtime boundary; there is no Elm change, boundary or new port here. [Erlang/OTP Logger](https://www.erlang.org/doc/apps/kernel/logger.html) treats the log event's level separately from its message. Do the same with the fields Effect already provides, not by reading rendered lines or setting a threshold that discards the wrong level.

[`pnpm-lock.yaml`](../../pnpm-lock.yaml#L772) pins Effect and `@effect/vitest` at 4.1.3 for this package. In [Effect's `Logger.formatStructured`](https://github.com/Effect-TS/effect/blob/effect@4.1.3/packages/effect/src/Logger.ts#L672-L707), `level` is uppercase and `message` is typed `unknown`. The logger separates the cause from the message, so the single string passed to `Effect.ignore` is the entire `message` field. A local in-memory Effect probe against the installed version returned that same string with `"WARN"`, then with `"DEBUG"`.

In `set`, keep `Logger.map(Logger.formatStructured, ...)`, but capture only its typed `message` and `level` fields instead of JSON. Carry those fields through `Cleaned.logs` into `holdsCleanup`. Keep `References.MinimumLogLevel` at `"All"` so a Debug event reaches the assertion. Select by exact message before checking levels: `["WARN"]` proves both one entry and its level; `[]` still proves the other arrivals did not emit the message at any level. An unrelated warning cannot satisfy this assertion, and two matches, even at different levels, fail. Do not assert on other logs, `cause`, timestamps, the overall log count or a terminal rendering. Update the CU1 case description and plant note in the existing test; no separate harness is needed.

## One synthetic local fixture traced

Reuse the `repo / create / refused` cell CU1 already builds. For example, app `demo`, setting `net.port`, set value `8080`, permission denied on the exclusive lock create and on folder removal. `sceneFor` supplies only synthetic locations and `HOME`; both the disk and the remove edge come from `MemoryFiles.writable()` through `hooked`, with `cleanup`'s `view` edge, never `default`.

1. The stand-in starts with `/work` and `/home`, without `/work/.demo`. `set` makes that folder.
2. The hook fails the `wx` create of `/work/.demo/demo.toml.lock`. No lock is acquired; the first error is a failed config write.
3. The release reaches `removeEmptyDir` once for `/work/.demo`. The `refused` arrival fails that call without writing anything. `unmake` logs `.demo/demo.toml's folder was not removed.` at `Warn` and ignores the removal failure.
4. The folder remains empty and the original write error is unchanged, as checked today against `none` on a fresh stand-in. The captured levels for that exact message are `["WARN"]`; the plant changes only this to `["DEBUG"]`. The sibling `none` run removes the folder and has no such event.

No live settings or `CI_CONFIG`, secrets, network service, real signals, OS permissions, temp-disk cleanup, `NodeServices` or default `rmdir` are needed to test this behavior. Do not run the integration files for this ticket.

## Generators

- (r) `CleanupDraw.fields`, using the existing CU1 `a:refused` arrival. The `repo / create / refused` cell is the first red witness. Each draw still builds both sites and all three write faults, with the other arrivals unmodified. No new generator, input class or test run depth.

## Laws

| Law                                                                                                                                                                   | Kind                      | Generator                               | Plant                                                                                                                                                               | Where                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| CU1 (r): the refusal emits exactly one matching event at `Warn`, leaves the folder and keeps the first failure. Other arrivals still emit no event with that message. | Test, observable behavior | Existing `CleanupDraw` and `Reach`, (r) | In `unmake` only, `log: "Warn"` to `log: "Debug"`; same message, no other edit. CU1 fails on the matching event's level, expected `["WARN"]`, received `["DEBUG"]`. | `kalfa/config/src/SettingGroup.cleanup.test.ts` via `holdsCleanup` |

## Files

| File                                                    | Product lines expected | Change                                                                                       |
| ------------------------------------------------------- | ---------------------: | -------------------------------------------------------------------------------------------- |
| `kalfa/config/src/SettingGroup.cleanup.test-support.ts` |                      0 | Capture typed message and level; compare levels of exact matches in `holdsCleanup`.          |
| `kalfa/config/src/SettingGroup.cleanup.test.ts`         |                      0 | State the Warn expectation and the one-line plant in CU1.                                    |
| `kalfa/config/src/internal/disk.ts`                     |                      0 | Plant target only; no diff lands.                                                            |
| This plan and the follow-up PR body                     |                      0 | Record the correct name source and the green, red, green proof. The lead writes the PR body. |

## New names and provenance

No new name or glossary term. Keep `MemoryFiles.Platform`: it is a test-only bundle of a `FileSystem` and the `removeEmptyDir` edge, with an in-memory or a real implementation. It is not Effect's `PlatformError` or an Effect type called `Platform`.

- **Actual local provenance.** The [signed 2014 plan](https://github.com/kamp-us/tea-fabrika/blob/ae3ec806ce066b501ca1fbd1e4070cb404f3d0a6/.kalfa/quests/kalfa-config-cleanup-PLAN.md#L189-L193) sketches that shape as `Disk`. The first use of `Platform` for it is in PR 2326's [tests commit `be785913a`](https://github.com/kamp-us/tea-fabrika/blob/be785913a23c1616b5af9de6840f2047ac7527b5/kalfa/config/src/MemoryFiles.test-support.ts#L795-L799), later squashed into main; the module already had a different `Disk` at line 11. That is evidence for where the spelling appeared, not why the author chose it. [`@kalfa/cli`'s `Platform = NodeServices`](https://github.com/kamp-us/tea-fabrika/blob/22f6d798c/kalfa/cli/src/Subcommand.ts#L13-L19) predates it on main and is a local precedent, not proof of borrowing.
- **Primary source for the word.** [Effect 4.1.3's `NodeServices`](https://github.com/Effect-TS/effect/blob/effect@4.1.3/packages/platform/node/src/NodeServices.ts#L1-L38) calls its aggregate, which includes `FileSystem`, “Node.js platform services.” This fits the [shared glossary](../../kalfa/GLOSSARY.md#language): a platform is the kind of runtime, and this fixture bundles the disk services it supplies for the test. Cite Effect for that usage, not as the origin of this local type. [Cockburn's article](https://alistair.cockburn.us/hexagonal-architecture/) names ports and adapters; it helps explain why the test can swap the disk implementation, not why that bundle is named `Platform`.
- **For the lead's follow-up PR body:** under `## New names`, say no new names and give the correction above for PR 2326's `Platform` line. Leave the old PR body and plan intact. No rename, new domain word, ADR or owner choice is needed on this evidence. A request to rename or change the allowed record of correction would be a separate scope decision for the lead, not part of the test patch.

## Validation

1. Run `nice -n 15 pnpm exec vitest run kalfa/config/src/SettingGroup.cleanup.test.ts -t CU1` with the stronger law and production unchanged: green.
2. In a disposable copy, or with guaranteed restoration of the exact original line, apply only the `Warn` to `Debug` plant in `unmake`. Verify the one-line diff and rerun the same command. Require the `repo create refused` level mismatch, not a setup, missing-log or other diagnostic failure. Record the actual assertion and restore the line without disturbing other work.
3. Confirm no `internal/disk.ts` diff remains; run the full `SettingGroup.cleanup.test.ts` file (CU1 and CU2) with the plant undone. Run the Config typecheck (`pnpm --filter @kalfa/config typecheck`) and the applicable format and lint checks on the final diff. Do not run a host or network test to fill out this evidence.

The plan checks source and the installed log format. The lead's run establishes the old law's gap; the build still owes the stronger law's red and green results.

## Size

1. One slice: two test files, about 10–20 changed test lines and zero product lines, plus the plan and a short correction in the follow-up PR body. Allow about 0.5 agent hour for the law, plant, rerun and review (90% sure, given the existing in-memory seam and the confirmed logger fields). No paid trial or live setup is needed. Actual model cost was not available to this planning session.

## Findings

None outside the ticket. This proof will not say how Node or CI reports a real removal refusal; neither is needed to check the severity selected by `unmake`.
