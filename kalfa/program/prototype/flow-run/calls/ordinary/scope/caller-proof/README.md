# Does one extra watch change either caller?

**Both callers keep their answers. Both now refuse a push-only listener.** This throwaway
[comparison](compare.mjs) checks [the two callers in #3764](https://github.com/kamp-us/tea-fabrika/issues/3764)
and [the later change inside a child](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7880770751).

Use Node 26.13.0 and the pinned pnpm at the repository root.

```sh
pnpm install --frozen-lockfile
d=kalfa/program/prototype/flow-run/calls/ordinary/scope/caller-proof
pnpm exec tsc -p "$d"
bash "$d/try.sh"
bash "$d/try.sh" help --program land_with_builder
bash "$d/try.sh" deps --program try_once
bash "$d/try.sh" deps --program read_ticket
```

[The script](try.sh) unpacks the [earlier compiler and examples](https://github.com/kamp-us/tea-fabrika/tree/5f9fee52286b0611c0495ecb134877ec6b0b57d8/kalfa/program/prototype/flow-run/calls/ordinary)
in a temporary directory. It fetches that commit from `origin` if missing. To fetch it ahead of time, run
`git fetch --no-tags origin 5f9fee52286b0611c0495ecb134877ec6b0b57d8`.

## What to look for

- The example compiles the original builder and both callers, then removes their `use @github` lines.
  [A small wrapper](push.fab) preserves the publisher's public fields and passes a saved request
  to [the script](changerequest.fab) or [the TypeScript declaration](declaration.ts).
  The check compares arguments, inputs, events and final answers before and after the change.
- Both versions list `changes` once. The detailed result adds `watch_reviews` beside `watch`.
  The path is `land_with_builder/build/push/changerequest` or `try_once/build/push/changerequest`.
  The example checks equal script and native results after a JSON round trip. Try either inspection
  command with either name. Inspection loads no handler. The ticket reader needs no listener.
- Removing a repeated `use @changes` leaves the child requirement intact. Rename the caller's CI step
  to `github` or `changes` and remove the project entry. Both still report `step builder needs @changes`.
- For each call the harness supplies an already selected listener record for `changes`. Its `name`,
  such as `github`, identifies the destination. The example performs no lookup or automatic aliasing.
  Supplying the sandbox for one call leaves its sibling alone. A bad sandbox cannot fall back to GitHub.
- [The Effect checker](../native/effect/connect.ts) checks each operation before the harness calls
  its start callback. All 18 refused cases leave that count at zero. After a successful check,
  [the native example](handler.ts) runs in a separate Node process and returns its requests as JSON.
  [The memory runner](../native/bindings.mjs) refuses the other destination even when both listeners
  accept the message and both are permitted.

To see the compiler catch a missing declaration, remove the last `, watchReviews` from the
`after` declaration and run `pnpm exec tsc -p "$d"`. The handler still requires `watch_reviews`.

## Limits

This joins two prototypes. The old compiler only accepts arrows to steps. The comparison uses a
stand-in step for `use @changes` while checking the arrows. Both forms share a small operation
catalog. The native adapter assumes one `Ready` input. Other leaves, including CI, have fixture
declarations with no actor requirements. The harness models `with` as a choice on one call and
`help` and `deps` as reads of local declarations. It does not implement fabsh execution, program
lookup, permissions, live discovery, paid work, freshness, delivery, retries or recovery.
