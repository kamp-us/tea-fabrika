import { BadEntry, type Ledger, Revision } from "@kalfa/ledger";
import { Arbitrary, Effect, Result, Schema, Stream } from "effect";

import type { Link } from "./Connection.ts";
import { delivery } from "./node.test-support.ts";
import { failed } from "./ProjectFile.ts";
import type { Read } from "./Read.ts";
import { type Operation } from "./RoutingLedger.ts";
import { read, wrap } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

export const inputs = {
  ...draws,
  text: Arbitrary.map(
    Arbitrary.array(
      Arbitrary.schema(Schema.Literals(["Δ", "\u0000", "👋", "é", "é", "?", ".", "'", '"', " "])),
      { maxLength: 8 },
    ),
    (parts) => " unique-sentinel-" + parts.join(""),
  ),
};
export const history = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const all = yield* Stream.runCollect(ledger.streams(""));
  return (yield* Effect.forEach(all, (stream) => read(ledger, stream))).flat();
});
export const reject = (ledger: Ledger["Service"], stream: string) =>
  wrap(ledger, (tx) => ({
    ...tx,
    append: (s, key, row) =>
      s === stream ? Result.fail(new BadEntry({ part: "entry" })) : tx.append(s, key, row),
  }));
export const interrupt = (link: Link, tag: Operation["_tag"], after: boolean) => {
  const sent: Operation[] = [];
  return {
    sent,
    link: {
      ...link,
      exchange: (op: Operation) =>
        Effect.gen(function* () {
          sent.push(op);
          if (op._tag !== tag) return yield* link.exchange(op);
          if (after) yield* link.exchange(op);
          return yield* failed("temporary")();
        }),
    },
  };
};

export const join = (read: Read, sentAt: number) =>
  ({
    _tag: "join",
    read,
    local: delivery("join-" + sentAt),
    expected: Revision.make(0),
    sentAt,
  }) as const;
