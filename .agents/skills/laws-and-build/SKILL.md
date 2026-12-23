---
name: laws-and-build
description: Write the laws (tests) for one ticket, commit them, then build the product code until they pass. Use when a brief says "use the laws-and-build skill" for ticket N, or when a review sends a fix round back.
---

# Laws, then build

Read `AGENTS.md`, the ticket, the [whole current plan](../../../.kalfa/issue-tracker.md#plans-and-reviews) and
its sources. Check the governing decision and original caller. Read the neighboring code, patterns and context
glossary before naming anything. Reuse existing tools and types.
Before writing Effect code read `node_modules/effect/AGENTS.md`. Reuse existing Effect services where available
and keep native APIs at the boundaries.

## See the failure

Stay within the agreed scope. Exercise the real public call. Derive the expected result from the contract, independently of the code.
Assert the promised outcome itself: an attempt, a saved record and a real start are three different things.
Check exact wording, logs or tuning values only when the contract requires them.
Extend an existing law when it already covers the class. Look for `it.prop`, fast-check or `@demlik/tea/pbt` nearby.

- Generate the whole class. For a machine, choose moves reachable from the state its real reducer produces.
  Reach each guard with inputs that pass the earlier ones. Keep fixed examples for the case their label names
  (`vector:`, `format:`, `pinned:`, `scenario:`, `type:`).
  After an interruption, see the promised recovery finish the work before an unrelated call or restart can.
- Keep ordinary laws on stand-ins for external resources. A real process, port, network, disk write or Electron
  belongs in `*.integration.test.ts` in CI. A read-only Git query of the checkout may stay in a plain test.
- See each new law fail for the missing behavior. A broken test proves nothing. In a fix round reproduce the
  finding on the reviewed head. Keep the smallest replay of any found fault as a law. Commit laws separately,
  before product code. Record each law, its failing input and first relevant error in the commit body.

## Make it pass

Meet the plan's guarantees. For [open choices](../plan/SKILL.md#open-questions) use a simpler approach when
the original caller or source supports it. If no check settles a routine choice, keep the plan's reading where it
offers one. Otherwise choose a simple compatible approach. Name the doubt. Report stale names or locations
with the source. Return an impossible plan or an unsupported
[departure](../plan/SKILL.md#departures) to the lead.

Fix failures in code. Never bypass checks, raise timeouts or silence lint. Correct a wrong law in a separate
laws commit with fresh evidence. For slow tests measure setup and repeated work. Preserve input classes, assertions
and run counts. A continuing timeout leaves the check unresolved.

## Prove the laws catch a break

In scratch, deliberately break the working code for each law and each guard the plan names. See the intended law
fail, then discard the plant. Keep the evidence in the build commit body once the code exists. Use one line per
break, `Plant: <law>: <fault or missing guard>: <first relevant failure>`. Never commit the fault.

Run [local checks](../../../AGENTS.md#checks) and each new law file at full depth with the variable its helper
reads (`KALFA_QUALITY_VITEST_DEPTH=full` for the shared helper). After a speed fix rerun at full depth
and repeat the plant. Follow the host limits above. The [full workflow](../../../.github/workflows/scheduled.yaml)
covers integration and dead exports in the root workspace. A green pull request or queue cannot prove those ran, except
the integration tests [`check.yaml`](../../../.github/workflows/check.yaml) plans for that run.

After a dependency patch meets a new package on merge, check that `pnpm install` records the patch on new
entries and leaves the lockfile stable on a second run. Verify the frozen install.

## Hand back

Commit only your paths. Use repo-relative paths in failure excerpts. Push each commit promptly without force.
Report the remote head, laws and plants, calls and their evidence, confidence and doubts. Include gaps and unrelated
findings. Say which checks passed, failed or could not run on that revision, with package, configuration and depth.
Leave readiness and merge to the lead. End with `answer: done <why>` for completed work or
`answer: send plan <why>` for a plan fault. Report any other blocker with the check still needed.
