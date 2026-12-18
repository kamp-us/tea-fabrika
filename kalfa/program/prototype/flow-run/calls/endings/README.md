# Proposed syntax for final events

A bang marks the end of a script. This experiment tries naming each final event and its fields on the `outputs` line. The exact declaration spelling is still a proposal.

The full [reader](read_ticket.fab) exposes `found { brief }` and `missing { why }`. The full [land script](land.fab) declares six endings. It listens to the reader's `found` and `missing` just as the inline script listens to Tracker.

Run from the checkout root with Node 26.13.0 and installed dependencies.

```sh
node kalfa/program/prototype/flow-run/calls/endings/check.ts
pnpm exec tsc --ignoreConfig --noEmit --strict --target ES2024 --module NodeNext --moduleResolution NodeNext --allowImportingTsExtensions --skipLibCheck --types node kalfa/program/prototype/flow-run/calls/endings/check.ts
```

Both forms of land compile with the same six event types, 16 arrows, caps and question. All ten places that end land have fields that match their output case, including the four cap fallbacks. Five of those places use the same `failed!` ending. The projection check keeps only the declared fields and refuses a missing field. Passing the reader's `missing` to the builder cannot work because it carries no brief.

The checker refuses an undeclared ending, a declared ending with no final route, a missing source field and incompatible types across branches. The examples also reject misspelled bangs, including on a cap fallback. Ordinary events can still be emitted before the script ends. They use a bare event name or the existing field mapping syntax. An ordinary emit cannot satisfy a promised ending and this trial refuses using the same name with and without a bang. `done` and `stopped` are names like any other.

## What the trial uses

The adapter reads the proposed output cases and turns each event site into a uniquely named ordinary emit for the existing parser and checker. Each final site gets a mapping for its declared fields. The old checker checks arguments, incoming events, sends, caps, questions and those field mappings. The adapter then combines the fields of sites that use the same ending and checks their types. Once checked, each edge retains its actual name and whether it ends the script.

The adapter's public event map contains declared finals and ordinary events. There are no implicit `done` or `stopped` events. Its `visible.finals` map is experiment data for inspecting the typed final cases. The experiment does not propose a fifth public Program map.

This trial checks declarations and projects supplied sample values. It uses the old compiler's fixture types, which are limited to named kinds and their declared parent types. It does not validate real payload schemas, run actors, save an event, deliver it, or end a running script. Tracker and GitHub are project fixtures. The registry and original checker remain unchanged.
