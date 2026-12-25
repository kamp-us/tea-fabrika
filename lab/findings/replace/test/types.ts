/** What the types say of the control's wiring. `tsc --noEmit -p findings/replace` checks this file. */
import type { Scope } from "effect";

import { Connection, type Process } from "../../../candidates/joined/kalfa/index.ts";
import type { Brief } from "../../../candidates/joined/programs/Brief.ts";
import type { Watch } from "../../../candidates/joined/programs/Watch.ts";
import type { BriefAsk } from "../programs/Brief.ts";

export const edges = (
  watch: Process.Process<typeof Watch>,
  brief: Process.Process<typeof Brief>,
  asking: Process.Process<typeof BriefAsk>,
  scope: Scope.Scope,
) => {
  void scope;
  // The joined Brief takes one changed path. An explicit scan says a list of them. No edge can carry the one to the other.
  // @ts-expect-error
  Connection.make("x", { from: watch, event: "scanned", to: brief, input: "changed" });
  // The timer's event fits.
  Connection.make("y", { from: watch, event: "changed", to: brief, input: "changed" });
  // A Brief that takes the list fits an explicit scan.
  Connection.make("z", { from: watch, event: "scanned", to: asking, input: "scanned" });
};
