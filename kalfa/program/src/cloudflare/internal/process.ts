/**
 * `Process` inside a step on the runner. `send` and `whereis` read and write the Ledger alone, so they work in a process that sleeps between
 * wakes. Every other call keeps tables in memory today, which a sleeping object loses, so each one dies naming itself and the ticket that
 * brings it.
 */
import type { RemoteLedger } from "@kalfa/ledger";
import { type Duration, Effect } from "effect";

import { whereisFrom } from "../../internal/facts.ts";
import { readFacts } from "../../internal/ledgerFacts.ts";
import { sendOn } from "../../internal/ledgerInbox.ts";
import { Process } from "../../Process.ts";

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
