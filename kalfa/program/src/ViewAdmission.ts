/**
 * The inbox admission: the Ledger admission that checks each append to `inbox/<process name>` against the inputs of the program that name runs.
 *
 * **Details**
 *
 * A process's messages wait on its inbox, and a message its program cannot read would end the process as a defect. So the check sits at the
 * door, inside the Ledger's append: the name's program is the newest `started` fact on `processes/<process name>`, and the entry's body must
 * decode with that program's inputs codec. Timers deliver their own messages, so the inbox refuses both `timeout` bodies and ids starting
 * with `timer:`. Every other stream passes. Nothing here imports the Ledger at run time: an app hands `admissions(programs)` to its Ledger
 * as it hands any other.
 */
import type { LedgerAdmission, Revision, Transaction } from "@kalfa/ledger";
import { Brand, Context, Effect, Layer, Option, Result, Schema } from "effect";

import * as facts from "./internal/facts.ts";
import { type Parts, runnableOf } from "./internal/parts.ts";
import { INBOX, PROCESSES } from "./internal/streams.ts";
import { Timeout } from "./internal/timers.ts";
import { inputCodec } from "./internal/view.ts";
import { walk } from "./internal/walk.ts";
import type { Any } from "./Program.ts";

/**
 * Checks every entry on `inbox/<process name>` against the inputs of the program that name runs. Other streams pass.
 *
 * @category services
 */
export class InboxAdmission extends Context.Service<
  InboxAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/view/InboxAdmission") {}

/** The revision a whole stream is read after. A Revision with no run-time import of the Ledger: `Brand.nominal` builds it from the type alone. */
const start = Brand.nominal<Revision>()(0);

const readFact = Schema.decodeUnknownResult(Schema.toCodecJson(facts.Fact));

const isTimeout = Schema.is(Timeout);

/** The program each name names, by the newest `started` on its facts stream, or why none can be read. */
const programOf = (name: string, tx: Transaction): Result.Result<string, string> => {
  const stream = `${PROCESSES}${name}`;
  let newest: string | undefined;

  for (const entry of walk(start, (after) => tx.read(stream, after, { types: ["started"] }))) {
    const fact = readFact(entry.body);

    if (Result.isFailure(fact)) {
      return Result.fail(`the facts of ${name} do not read`);
    }

    if (fact.success._tag === "started") {
      newest = fact.success.program;
    }
  }

  return newest === undefined
    ? Result.fail(`no program runs under ${name}`)
    : Result.succeed(newest);
};

/** The admission's rule over the programs, by name. */
const admitOver =
  (programs: ReadonlyMap<string, Parts>): LedgerAdmission.Admit =>
  (entry, tx) => {
    if (!entry.stream.startsWith(INBOX)) {
      return Result.void;
    }

    if (entry.id.startsWith("timer:")) {
      return Result.fail("only a timer can use an id starting with timer:");
    }

    const name = entry.stream.slice(INBOX.length);

    return Result.flatMap(programOf(name, tx), (program) => {
      const parts = programs.get(program);

      if (parts === undefined) {
        return Result.fail(`${program} is not among the view's programs`);
      }

      const codec = inputCodec<unknown>(parts);
      const message =
        codec === undefined
          ? Option.none()
          : Result.getSuccess(Schema.decodeUnknownResult(codec)(entry.body));

      if (Option.isNone(message)) {
        return Result.fail(`the message does not fit ${program}'s inputs`);
      }

      return isTimeout(message.value)
        ? Result.fail("a timeout comes only from the process's own timers")
        : Result.void;
    });
  };

/** The programs by name. Two different programs of one name die, naming the name; one program listed twice is one. */
const byName = (programs: ReadonlyArray<Any>): Effect.Effect<ReadonlyMap<string, Parts>> =>
  Effect.suspend(() => {
    const named = new Map<string, Parts>();

    for (const program of programs) {
      const { parts } = runnableOf(program);
      const taken = named.get(parts.name);

      if (taken !== undefined && taken !== parts) {
        return Effect.die(new Error(`two different programs are named ${parts.name}`));
      }

      named.set(parts.name, parts);
    }

    return Effect.succeed(named);
  });

/**
 * The admission over `programs`, as `{ list, layer }`: what a Ledger's admissions take. Two different programs of one name die when the layer
 * is built, naming the name.
 *
 * @category layers
 */
export const admissions = (
  programs: ReadonlyArray<Any>,
): {
  readonly list: readonly [typeof InboxAdmission];
  readonly layer: Layer.Layer<InboxAdmission>;
} => ({
  list: [InboxAdmission],
  layer: Layer.effect(
    InboxAdmission,
    Effect.map(byName(programs), (named) => InboxAdmission.of({ admit: admitOver(named) })),
  ),
});
