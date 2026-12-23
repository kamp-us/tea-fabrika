import { appendFileSync } from "node:fs";

import { it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import { Effect, Stream } from "effect";
import { Digest } from "effect/crypto";

import { publishing } from "./AcceptedEdits.test-support.ts";
import { really } from "./EditsReal.test-support.ts";

// Not a law: it measures how long one event of a step waits in a quiet script. FROM names the script that hears the writer: job, inner (1 script deeper) or deep (2 deeper). One request at a time, each sent after QUIET ms with nothing else.
it.live(
  "one event of a step in a quiet script",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* publishing;
        const life = yield* on.life;
        const a = yield* life.start("ada");
        const rows = (name: string) =>
          Effect.map(
            Stream.runCollect(life.ledger.read(name, Revision.make(0))),
            (all) => all as any[],
          );
        const news = Effect.map(rows("inbox/" + a.to.name), (all) =>
          all.filter((row) => JSON.stringify(row.body).includes('"news-')),
        );
        for (let n = 0; n < 5; n++) {
          yield* Effect.sleep(Number(process.env.QUIET ?? 3000));
          const before = (yield* news).length;
          const sent = Date.now();
          yield* life.ask(a, (process.env.FROM ?? "job") as "job", {
            _tag: "propose",
            data: { job: "x", turn: "t" + n, base: on.base, commits: [on.base] },
          });
          const answered = Date.now() - sent;
          while ((yield* news).length === before) yield* Effect.sleep("10 millis");
          const passed = (yield* news).at(-1).arrivedAt - sent;
          appendFileSync(process.env.OUT!, JSON.stringify({ n: n + 1, answered, passed }) + "\n");
        }
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  280000,
);
