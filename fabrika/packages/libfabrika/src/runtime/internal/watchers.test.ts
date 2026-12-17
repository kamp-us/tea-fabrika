// fabrika/, W1 and W3: membership is control state, including at every saved cut. W3 drain runs in
// watchers.drain-1-2.test.ts and watchers.drain-3-4.test.ts; the shared pieces are in watchers.test-support.ts.
import { applyCell } from "@demlik/tea";
import { foldEvents } from "@demlik/tea/pbt";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as Arr from "effect/Array";

import { syncTest } from "../../Testing.ts";
import { nth } from "../RepliesTest.ts";
import { atTheBound, type Client, clients, opened, Tag, Walk } from "./watchers.test-support.ts";
import { Model, watchers } from "./watchers.ts";

describe("saved view membership, fabrika/", () => {
  it.prop(
    "W1: every saved cut keeps membership and order; end is idempotent",
    [Walk],
    ([walk]) => {
      let [state] = watchers.init(null, {});
      const msgs: Array<
        { _tag: "open"; watch: typeof Client.Type } | { _tag: "end"; client: string }
      > = [];
      let expected: Array<typeof Client.Type> = [];

      for (const [pick, fresh] of walk) {
        const held = clients(state);
        const client = held.length > 0 && pick % 3 !== 0 ? nth(held, pick).client : fresh.client;

        if (pick % 3 === 2) {
          const msg = { ...Tag.cases.end.make({}), client };
          msgs.push(msg, msg);
          [state] = applyCell(watchers, state, msg);
          const [again, cmds] = applyCell(watchers, state, msg);
          expect(again).toEqual(state);
          expect(cmds).toEqual([]);
          expected = Arr.filter(expected, (c) => c.client !== client);
        } else {
          const watch = { ...fresh, client };
          const msg = { ...Tag.cases.open.make({}), watch };
          msgs.push(msg);
          [state] = applyCell(watchers, state, msg);
          expected = [...Arr.filter(expected, (c) => c.client !== client), watch].slice(-1024);
        }

        expect(clients(state)).toEqual(expected);
      }

      expect(foldEvents(watchers, {}, null, msgs).finalState).toEqual(state);
      syncTest(
        watchers,
        {},
        {
          msgs,
          encode: Schema.encodeSync(Schema.fromJsonString(Model)),
          decode: Schema.decodeUnknownSync(Schema.fromJsonString(Model)),
          equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
          seed: 119120,
        },
      );
    },
    { arbitrary: { seed: 119120, runs: 200 } },
  );

  it.prop(
    "W3: churn at the bound refreshes order and evicts the oldest without tombstones",
    [Walk],
    ([walk]) => {
      const bounded = atTheBound();
      expect(bounded).toStrictEqual({ _tag: "watching", clients: opened.slice(2) });

      let [state] = watchers.init(bounded, {});
      let expected = [...clients(bounded)];

      for (const [pick, fresh] of walk) {
        const held = clients(state);
        const client = held.length > 0 && pick % 3 !== 0 ? nth(held, pick).client : fresh.client;

        if (pick % 3 === 2) {
          [state] = applyCell(watchers, state, { ...Tag.cases.end.make({}), client });
          expected = Arr.filter(expected, (c) => c.client !== client);
        } else {
          const watch = { ...fresh, client };
          [state] = applyCell(watchers, state, { ...Tag.cases.open.make({}), watch });
          expected = [...Arr.filter(expected, (c) => c.client !== client), watch].slice(-1024);
        }

        expect(clients(state)).toEqual(expected);
        expect(new Set(Arr.map(clients(state), (c) => c.client)).size).toBe(clients(state).length);
        expect(clients(state).length).toBeLessThanOrEqual(1024);
      }
    },
    { arbitrary: { seed: 119120, runs: 100 } },
  );
});
