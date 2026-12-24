import type { Entry, Position, Transaction } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schema } from "effect";

import type { Occurrence } from "./ScriptDecision.ts";

type Source = Parameters<typeof ProcessLedger.observation>[1];

const readAnswer = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      id: Schema.String,
      msg: Schema.Struct({
        _tag: Schema.Literal("step_ok"),
        value: Schema.Struct({ events: Schema.optionalKey(Schema.Array(Schema.Unknown)) }),
      }),
    }),
  }),
);
const readSource = Schema.decodeUnknownOption(
  Schema.Struct({ record: Schema.Struct({ sourceId: Schema.String }) }),
);

/**
 * The place of the first answer that is saved and that no row says is applied, when none of those holds an event. Other applied rows can stand
 * after it: what a tool of its step answered is applied once the step is over.
 */
function quietFrom(journal: readonly Entry[]): Position | undefined {
  const applied = new Set(
    journal.flatMap(({ body }) =>
      Option.toArray(readSource(body)).map(({ record }) => record.sourceId),
    ),
  );
  const open = journal.flatMap(({ body, position }) =>
    Option.toArray(readAnswer(body)).flatMap(({ record: { id, msg } }) =>
      applied.has(id) ? [] : [{ position, loud: !!msg.value.events?.length }],
    ),
  );
  return open.some(({ loud }) => loud) ? undefined : open[0]?.position;
}

/**
 * What a process said, up to `before`, from its saved rows alone: none of its code runs. None when it cannot be read now. Call it inside the
 * transaction.
 */
export function savedEvents(
  tx: Pick<Transaction, "read">,
  source: Source,
  before?: Position,
): Effect.Effect<Option.Option<readonly Occurrence[]>> {
  const journal: Entry[] = [];
  const noting: Pick<Transaction, "read"> = {
    read: (stream, ...rest) => {
      const page = tx.read(stream, ...rest);
      if (stream.startsWith("journal/")) journal.push(...page.entries);
      return page;
    },
  };
  const whole = ProcessLedger.observation(noting, source, before, "history");
  const quiet = quietFrom(journal);
  // A history waits for every answer to be applied. One that says nothing holds no event back, so the events before it are read then.
  const found =
    quiet === undefined
      ? whole
      : Effect.map(
          Effect.all([whole, ProcessLedger.observation(tx, source, quiet, "history")]),
          ([all, earlier]) =>
            Option.orElse(all, () => Option.filter(earlier, ({ exited }) => !exited)),
        );
  return Effect.map(
    found,
    Option.map(({ events }) => events),
  );
}
