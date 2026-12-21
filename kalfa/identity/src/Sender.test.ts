// Q10, Sender on a wire: every case of a sender encodes to JSON and decodes back to an equal value, an agent with no key included, and its fields are named for
// what they mean. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Equal, Schema } from "effect";

import * as Ids from "./Ids.ts";
import { idText, pairs, SEED } from "./Keys.test-support.ts";
import { Sender } from "./Sender.ts";

const Json = Schema.fromJsonString(Sender);

// Q10. Plant: rename `actsFor` to `for`; make an agent's `key` required (the no-key line is red).
it.effect.prop(
  "Q10 wire: a window, computer, command and agent sender, and an agent with no key, each encodes to JSON and decodes back to an equal value, and the fields across the four cases are exactly key, actsFor, id and name",
  {
    pair: pairs,
    human: idText(1, 64),
    id: Arbitrary.schema(Ids.AgentId),
    name: Arbitrary.schema(Ids.AgentName),
  },
  ({ pair, human, id, name }) =>
    Effect.sync(() => {
      const actsFor = Schema.decodeSync(Ids.HumanId)(human);
      const key = pair.key;

      const senders = [
        Sender.cases.window.make({ key, actsFor }),
        Sender.cases.computer.make({ key, actsFor }),
        Sender.cases.command.make({ key, actsFor }),
        Sender.cases.agent.make({ id, name, actsFor, key }),
        Sender.cases.agent.make({ id, name, actsFor }),
      ];

      for (const sender of senders) {
        const text = Schema.encodeSync(Json)(sender);
        const back = Schema.decodeUnknownSync(Json)(text);

        expect(back, `${sender._tag}: decodes back`).toEqual(sender);
        expect(Equal.equals(back, sender), `${sender._tag}: equal`).toBe(true);
      }

      expect(
        Schema.decodeUnknownSync(Json)(JSON.stringify({ _tag: "agent", id, name, actsFor })),
        "an agent with no key, written by hand, decodes",
      ).toEqual(Sender.cases.agent.make({ id, name, actsFor }));

      const fields = new Set(
        Object.values(Sender.cases).flatMap((each) =>
          Object.keys(each.fields).filter((field) => field !== "_tag"),
        ),
      );

      expect([...fields].toSorted(), "the field names").toEqual(["actsFor", "id", "key", "name"]);
      expect(Object.keys(Sender.cases).toSorted(), "the four kinds").toEqual([
        "agent",
        "command",
        "computer",
        "window",
      ]);
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
