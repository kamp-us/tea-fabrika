# Report: a Kalfa program as an upstream `effect/ui` component

Work in progress. The verdict goes here.

## Latest

- **It carries further than expected.** Notes, Watch and Brief are upstream components, word for word. Sequence, Undo
  and a timer are ordinary libraries over them. The shared suite passes (18 of 18, on a SQLite file, a kill before and
  after the bytes land) in `test/conformance-*.test.ts`.
- **Upstream's own runtime runs on a server with no renderer**, on a host of about 5 lines that draws nothing, through
  public members only (`probes/runtime.test.ts`). It runs the Commands and Subscriptions here. An owned runner on
  `FiberMap` passes the same suite, so this is a choice and not a need.
- **What stays Kalfa's:** the durable loop. Run the pure `update`, append one entry behind a fence, and only then hand
  the saved step to upstream to run what it asked for.
- **Two open problems close by construction.** One Model with a strict decode (`onExcessProperty: "error"`) refuses
  newer data and a renamed field, and names the key, with no version number (`probes/facts.test.ts`).
