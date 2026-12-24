import { expect, it } from "@effect/vitest";
import { Deferred, Effect } from "effect";

import { enter, key, open, pane } from "./terminal.test-support.ts";
import type { Submit } from "./terminal.ts";

type Question = NonNullable<
  Extract<Effect.Success<ReturnType<Submit>>, { _tag: "confirmationRequired" }>["question"]
>;
const quiet = Effect.repeat(Effect.yieldNow, { times: 100 });
const wide = { columns: 100, rows: 16 };
const narrow = { columns: 22, rows: 16 };

for (const action of ["stop", "kill"] as const)
  for (const changes of [false, true])
    for (const enters of [1, 2])
      it.live(
        `${action}: ${enters} Enter on a frame without the question${changes ? ", whose facts then change" : ""}`,
        () =>
          Effect.gen(function* () {
            const line = `${action} @t7 --yes` as const;
            let question: Question = { id: "s1", line, details: ["ends 1 step"] };
            let gate: Deferred.Deferred<void> | undefined;
            const sent: { id: string | undefined; screen: readonly string[] }[] = [];
            const screen = pane(wide);
            let drawn = 0;
            const seen = () => {
              for (const bytes of s.output.slice(drawn)) screen.write(bytes);
              drawn = s.output.length;
              return screen.rows();
            };
            const s: Effect.Success<ReturnType<typeof open>> = yield* open(
              (_line, _id, id) =>
                Effect.sync(() => {
                  sent.push({ id, screen: seen() });
                  return { _tag: "local" } as const;
                }),
              { size: wide },
              () => Effect.sync(() => ({ _tag: "confirmationRequired", question }) as const),
              // The read of what waits. It can be slow.
              Effect.gen(function* () {
                if (gate) yield* Deferred.await(gate);
                return sent.length ? [] : [question];
              }),
              { readNotices: Effect.succeed([]) },
            );
            const step = Effect.fnUntraced(function* (does: Effect.Effect<unknown>) {
              yield* does;
              yield* quiet;
              return seen();
            });
            yield* step(s.send(key("tab")));
            const held = yield* Deferred.make<void>();
            gate = held;
            screen.resize(narrow);
            yield* step(s.resize(narrow));
            const pressed: (readonly string[])[] = [];
            for (let i = 1; i <= enters; i++) {
              pressed.push(seen());
              yield* step(s.send(enter));
            }
            if (changes) question = { id: "s1", line, details: ["ends 9 steps"] };
            gate = undefined;
            yield* step(Deferred.succeed(held, undefined));
            // An answer goes only when an Enter was pressed with the whole question on the screen.
            const whole = pressed.filter((rows) =>
              question.details.every((fact) => rows.join(" ").includes(fact)),
            );
            expect(sent.length, JSON.stringify(pressed)).toBeLessThanOrEqual(whole.length);
          }).pipe(Effect.scoped),
      );
