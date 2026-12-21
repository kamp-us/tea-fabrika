import { RemoteLedger } from "@kalfa/ledger";
import type { ParkedWaits } from "@kalfa/ledger/cloudflare";
import { type Duration, Effect } from "effect";

import { whereisFrom } from "../../internal/facts.ts";
import { readFacts } from "../../internal/ledgerFacts.ts";
import { sendOn } from "../../internal/ledgerInbox.ts";
import { signalsOn } from "../../internal/ledgerSignals.ts";
import type { Parts } from "../../internal/parts.ts";
import { readsDown, type CallOptions } from "../../internal/registry.ts";
import { Process } from "../../Process.ts";
import { readRegistry } from "../../ProcessLedger.ts";
import { childrenOn } from "./children.ts";
import type { Live } from "./hosted.ts";
import type { Installation } from "./registered.ts";
import type { Settings } from "./settings.ts";

/** A call the runner does not run yet: a defect that names the call and where it is tracked. */
const notHere = (call: string, issue: number) =>
  Effect.die(
    new Error(
      `Process.${call} does not run on the Cloudflare runner yet (https://github.com/kamp-us/tea-fabrika/issues/${issue})`,
    ),
  );

/** Links, monitors, exit signals and children across wakes. */
const LINKS = 3345;

/** Ending a child, with its shutdown time and trapped exits. */
const TERMINATE = 3344;

/**
 * The runner's `Process`: `send` is the Ledger's send (`sendOn`), which waits up to `answer` for a down name's policy and reads again after
 * `retry`; `whereis` folds the name's facts. A Ledger failure dies with `ProgramUnavailable`, so the step stays unconfirmed and runs again in a
 * later wake.
 */
export const processOn = (
  ledger: RemoteLedger["Service"],
  settings: { readonly retry: Duration.Duration; readonly answer: Duration.Duration },
): Process["Service"] =>
  Process.of({
    send: sendOn(ledger, { recheck: settings.retry, answer: settings.answer }),
    whereis: (name) =>
      Effect.orDie(Effect.map(readFacts(ledger, name), (read) => whereisFrom(read.facts))),
    startChild: () => notHere("startChild", LINKS),
    terminateChild: () => notHere("terminateChild", TERMINATE),
    link: () => notHere("link", LINKS),
    unlink: () => notHere("unlink", LINKS),
    exit: () => notHere("exit", LINKS),
    monitor: () => notHere("monitor", LINKS),
    demonitor: () => notHere("demonitor", LINKS),
  });

/** Only a checked live registration may act as this parent or signal sender. */
export const liveProcess = (
  ledger: RemoteLedger["Service"],
  settings: Settings,
  parked: ParkedWaits["Service"],
  installed: Installation,
  row: Live,
  parts: Parts,
) => {
  const start = row.registration;
  if (!start) return processOn(ledger, settings);
  const { id, process } = start;
  const { pid } = row;
  const lookup = (caller: CallOptions["caller"]) =>
    caller?.name === process && caller.pid === pid ? { id } : undefined;
  const invalid = () => Effect.die(new Error("invalid signal caller or monitor"));
  const controls = signalsOn(
    ledger,
    settings.recheck,
    Effect.provideService(readRegistry, RemoteLedger, ledger),
  ).controls({
    lookup,
    requestOf: (options) => JSON.stringify([id, options.id]),
    watcherOf: (caller) =>
      lookup(caller) && readsDown(parts.input) ? Effect.succeed(id) : invalid(),
    linkerOf: (_, caller) => (lookup(caller) ? Effect.succeed(id) : invalid()),
    foreignRef: invalid,
  });
  return Process.of({
    ...processOn(ledger, settings),
    ...childrenOn(ledger, parked, installed, start, { process, id, pid }, settings.conflicts),
    ...controls,
    exit: (target, signal, options) =>
      lookup(options.caller) ? controls.exit(target, signal, options) : invalid(),
    demonitor: (ref, options) =>
      lookup(options.caller) ? controls.demonitor(ref, options) : invalid(),
  });
};
