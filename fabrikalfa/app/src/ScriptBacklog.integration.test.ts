import { appendFileSync } from "node:fs";

import { it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import { Effect, Stream } from "effect";
import { Digest } from "effect/crypto";

import { DEPTHS, publishing } from "./AcceptedEdits.test-support.ts";
import { really } from "./EditsReal.test-support.ts";
it.live(
  "a script passes on its whole backlog of events before it takes the next request",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* publishing;
        const life = yield* on.life;
        const a = yield* life.start("ada");
        const b = yield* life.start("bea");
        const all = (s: string) => Stream.runCollect(life.ledger.read(s, Revision.make(0)));
        const data = (turn: string) => ({ job: "x", turn, base: on.base, commits: [on.base] });
        const K = Number(process.env.K ?? 30);
        const t0 = Date.now();
        for (let n = 0; n < K; n++)
          yield* life.ask(a, "job", { _tag: "propose", data: data("t" + n) });
        const newsRows = Effect.map(all("inbox/" + a.to.name), (rows) =>
          (rows as any[]).filter((r) => JSON.stringify(r.body).includes('"news-')),
        );
        while ((yield* newsRows).length === 0) yield* Effect.sleep("10 millis");
        const first = (yield* newsRows)[0];
        const sent = Date.now();
        yield* life.ask(a, "inner", { _tag: "propose", data: data("late") });
        const done = Date.now();
        const inbox = ((yield* all("inbox/" + a.to.name)) as any[])
          .filter((r) => r.arrivedAt >= sent - 1 && JSON.stringify(r.body).includes("late"))
          .at(-1);
        const next = (yield* all("inbox/flow/" + a.ids.job + "/1")).at(-1) as any;
        yield* Effect.sleep("5 seconds");
        const [journal] = yield* Stream.runCollect(
          life.ledger.streams("journal/" + a.to.name + "#"),
        );
        const said = ((yield* all("os/handoffs")) as any[]).filter(
          (r) => r.body.job?.id === a.ids.job && r.position > first.position,
        );
        appendFileSync(
          process.env.OUT!,
          JSON.stringify({
            K,
            askedFor: done - sent,
            saved: inbox?.arrivedAt - sent,
            taken: next.arrivedAt - sent,
            lastAskToFirstNews: first.arrivedAt - t0,
            relays: said.length,
            before: said.filter((r) => r.position < next.position).length,
            drain: said.at(-1)?.arrivedAt - first.arrivedAt,
            journal,
          }) + "\n",
        );
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  280000,
);
