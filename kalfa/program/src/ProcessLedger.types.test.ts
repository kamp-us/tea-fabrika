// F13: what the processes and the records on the ledger ask for and give. They are checked by the compiler (`tsc`, and the root `typecheck`),
// and the file also runs under vitest by path; each line that must not compile sits in a thunk the helper never calls, with its
// `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc` as an unused directive.
import { expectTypeOf, it } from "@effect/vitest";
import type { LedgerAdmission, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import { Duration, type Effect, type Layer } from "effect";

import { Process, type Supervisor } from "./index.ts";
import { InboxLedger, type JournalLedger, ProcessLedger, SupervisorLedger } from "./ledger.ts";

// F13. Plant: ask for `Ledger` in `ProcessLedger.layer`, and the requirement line is red; make `place` optional, and the refusal compiles.
const asks = () => {
  const layer = ProcessLedger.layer({ place: Process.Place.make("tab-1") });

  expectTypeOf(layer).toEqualTypeOf<Layer.Layer<Process, never, RemoteLedger>>();
  expectTypeOf(SupervisorLedger.layer).toEqualTypeOf<
    Layer.Layer<Supervisor, never, RemoteLedger>
  >();
  expectTypeOf(ProcessLedger.readRegistry).toEqualTypeOf<
    Effect.Effect<
      ReadonlyArray<ProcessLedger.Registered>,
      JournalLedger.ProgramUnavailable,
      RemoteLedger
    >
  >();

  return () => {
    // @ts-expect-error -- the place is required: two apps on one ledger must not share a default
    const placeless = ProcessLedger.layer({});

    // @ts-expect-error -- a place is a `Process.Place`, not any text
    const text = ProcessLedger.layer({ place: "tab-1" });

    return [placeless, text];
  };
};

it("F13 type: `ProcessLedger.layer` needs `{ place }` and gives `Process` over the `RemoteLedger`; `SupervisorLedger.layer` gives the `Supervisor` over it; `readRegistry` answers the live processes or fails `ProgramUnavailable`; `layer({})` does not compile", () => {
  // type: what the compiler takes is the law; the helper runs so it is not dead code.
  asks();
});

// T5. Plant: make the layer need `Ledger`, and the requirement line is red; type `recheck` as a `Duration`, and the refusal compiles.
const inbox = () => {
  expectTypeOf<
    InboxLedger.LiveNameAdmission["Service"]
  >().toEqualTypeOf<LedgerAdmission.LedgerAdmission>();
  expectTypeOf(InboxLedger.Stamp.slot).toEqualTypeOf<"program">();
  expectTypeOf<InboxLedger.Stamp["Service"]>().toEqualTypeOf<LedgerMiddleware.LedgerMiddleware>();
  expectTypeOf(
    ProcessLedger.layer({
      place: Process.Place.make("tab-1"),
      recheck: "50 millis",
      answer: "1 second",
    }),
  ).toEqualTypeOf<Layer.Layer<Process, never, RemoteLedger>>();

  return () => {
    const typed = ProcessLedger.layer({
      place: Process.Place.make("tab-1"),
      // @ts-expect-error -- a setting is duration text, not a Duration
      recheck: Duration.seconds(1),
    });

    return [typed];
  };
};

it("T5 type: `InboxLedger.LiveNameAdmission` is a `LedgerAdmission` tag; `InboxLedger.Stamp` is a `LedgerMiddleware` tag of slot `program`; `ProcessLedger.layer` with its duration-text settings still needs only the `RemoteLedger`", () => {
  // type: what the compiler takes is the law; the helper runs so it is not dead code.
  inbox();
});
