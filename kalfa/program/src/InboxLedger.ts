/**
 * The inbox on the Ledger: the stream each process name reads as its input, Program's admission that keeps an entry there only while the name
 * can read it, and Program's stamp, its own slot on each entry a step writes.
 *
 * **Details**
 *
 * The inbox of a process name is the stream `inbox/<process name>`. Anyone may append to it, a page's press as well as `Process.send`, and
 * `ProcessLedger.layer` reads it as the input of the process under the name. The app lists `LiveNameAdmission` among its Ledger's admissions: inside
 * each append to an inbox, it folds the name's facts on `processes/<process name>` and keeps the entry only while the name has a live process
 * or is owed a restart, so a send to a process that ended in the meantime keeps nothing. The app wraps its Ledger with `Stamp` beside its
 * other stamps: on each entry a step writes, the slot `program` holds the reply link (the process and the delivery id of the step) and the
 * writer's clock. Nothing in Program reads that slot back, and the admission never reads an entry's metadata.
 */
import { type LedgerAdmission, LedgerMiddleware, Revision } from "@kalfa/ledger";
import { Clock, Context, Effect, Layer, Option, Result, Schema } from "effect";

import { fateOf } from "./internal/facts.ts";
import { factsIn, inboxOf, processesOf, TYPES } from "./internal/ledgerFacts.ts";
import { Name } from "./internal/schemas.ts";
import { SelfKey } from "./internal/self.ts";
import { INBOX } from "./internal/streams.ts";
import { walk } from "./internal/walk.ts";
import { DeliveryId, Step } from "./Step.ts";

/**
 * A process's inbox stream: the kind first, then the process name whole.
 *
 * @category constructors
 */
export const streamOf = inboxOf;

const decodeName = Schema.decodeUnknownOption(Name);

/** What lets an entry in. */
const PASS: Result.Result<void, string> = Result.succeed(undefined);

/**
 * Program's live-name admission: an entry on `inbox/<name>` is let in only while the name is live or owed a restart, folded from
 * `processes/<name>` inside the append. A down name refuses with `down`, any other with `no process`. Any stream not under `inbox/` passes.
 *
 * @category services
 */
export class LiveNameAdmission extends Context.Service<
  LiveNameAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/ledger/InboxLedger.LiveNameAdmission") {}

/**
 * The admission's Layer, for the list an app hands its Ledger's layer.
 *
 * @category layers
 */
export const admission: Layer.Layer<LiveNameAdmission> = Layer.succeed(
  LiveNameAdmission,
  LiveNameAdmission.of({
    admit: (entry, tx) => {
      if (!entry.stream.startsWith(INBOX)) {
        return PASS;
      }

      const name = Option.getOrUndefined(decodeName(entry.stream.slice(INBOX.length)));

      if (name === undefined) {
        return Result.fail("no process");
      }

      const stream = processesOf(name);
      const read = factsIn(
        walk(Revision.make(0), (after) => tx.read(stream, after, { types: TYPES })),
        name,
        stream,
      );

      if (Result.isFailure(read)) {
        return Result.fail(`the facts of ${name} do not read`);
      }

      const fate = fateOf(read.success.facts);

      switch (fate._tag) {
        case "live":
        case "owed":
          return PASS;
        case "down":
          return Result.fail("down");
        case "gone":
          return Result.fail("no process");
      }
    },
  }),
);

/**
 * Program's slot on an entry a step writes: the reply link, the process that wrote it and the delivery id of its step, and the writer's
 * clock, in milliseconds since 1970.
 *
 * @category models
 */
export const Slot = Schema.Struct({
  reply: Schema.Struct({ process: Schema.String, delivery: DeliveryId }),
  at: Schema.Int,
});

export type Slot = typeof Slot.Type;

const encodeSlot = Schema.encodeSync(Slot);

/**
 * Program's stamp: inside a step, it fills the slot `program` of every entry the call writes; outside one it leaves the slot out.
 *
 * @category services
 */
export class Stamp extends LedgerMiddleware.Service<Stamp>()(
  "@kalfa/program/ledger/InboxLedger.Stamp",
  {
    slot: "program",
  },
) {}

/**
 * The stamp's Layer: it reads the step's own process and delivery id from the caller's context, and the time from its `Clock`.
 *
 * @category layers
 */
export const stamp: Layer.Layer<Stamp> = LedgerMiddleware.layer(
  Stamp,
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();
    const step = Context.getOption(context, Step);
    const self = Context.getOrUndefined(context, SelfKey);
    const at = yield* Clock.currentTimeMillis;

    if (Option.isNone(step) || self === undefined) {
      return () => Option.none();
    }

    const slot = encodeSlot({ reply: { process: self.name, delivery: step.value.id }, at });

    return () => Option.some(slot);
  }),
);
