# Two callers settle a ticket

[settle_land.fab](settle_land.fab) runs the [landing script](../land_with_builder.fab) from the
[proposed guide](https://github.com/kamp-us/tea-fabrika/pull/3762). It keeps the way to answer `fix`.
Landing supplies a commit. A verifier checks the merge and the work it belongs to. Tracker records the evidence
and returns a saved close or the criteria left. Either check can refuse. If landing stops, no evidence is offered.

[settle_screenshot.fab](settle_screenshot.fab) checks a saved human review of a screenshot. It uses the same
Tracker operation. Its caller needs a close, so if any criteria remain this flow ends as incomplete.

Both flows select the ticket, the criterion and its particular opening before starting. Rewording or reopening a
line creates a new opening. A later retry for an older opening must never count toward the new one.

The declarations in [check.ts](check.ts) are fixtures. They distinguish a commit from checked evidence.
A review id is a reference to check. Giving a program someone's name would never establish their consent.
The experiment cannot check the actual commit, the reviewer, the evidence or the current opening.
The [builder example](../build.fab) is a wiring test. Its missing ticket case still needs
[the check before paid work](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7863625403).

Run from the checkout root with Node.js 26.

```sh
node kalfa/program/prototype/flow-run/calls/ordinary/settle/check.ts
```

Both callers compile. Removing the rejection path, passing a commit as evidence or removing the forwarded
fix input fails the check. No actual build, approval or ticket write runs.
