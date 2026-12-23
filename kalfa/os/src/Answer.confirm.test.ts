import { expect, it } from "@effect/vitest";
import { Deferred, Effect } from "effect";

import { answers } from "./Answer.test-support.ts";
import { history } from "./Posts.test-support.ts";
import { read } from "./Send.test-support.ts";
import { enter, key, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const fix = '@t7 fix --notes "rename the flag"';
const tab = key("tab");
const clear = key("c", undefined, true);
const escape = key("escape");
type Lab = Effect.Success<ReturnType<typeof answers>>;
type Client = Lab["ada"]["client"];

/** The same prompt, with a stop before what it reads or before what it sends an answer with. */
const slow = (client: Client, at: "read" | "send") => {
  let gate: Deferred.Deferred<void> | undefined;
  const wait = Effect.suspend(() => (gate ? Deferred.await(gate) : Effect.void));
  const [reads, sends] = at === "read" ? [wait, Effect.void] : [Effect.void, wait];
  const held = (path: string) =>
    Effect.map(client.prompt(path), (prompt) => {
      const { line, look, submit } = prompt;
      return {
        ...prompt,
        line: (...input: Parameters<typeof line>) => Effect.andThen(reads, line(...input)),
        look: (...input: Parameters<typeof look>) => Effect.andThen(reads, look(...input)),
        submit: (...input: Parameters<typeof submit>) => Effect.andThen(sends, submit(...input)),
      };
    });
  return {
    shell: { ...client, prompt: held },
    hold: Effect.map(Deferred.make<void>(), (next) => void (gate = next)),
    release: Effect.suspend(() => {
      const last = gate!;
      gate = undefined;
      return Deferred.succeed(last, undefined);
    }),
  };
};

for (const action of ["stop", "kill"] as const)
  for (const at of ["painted", "read", "send"] as const)
    it.effect.prop(
      `CF5 a ${action} ends nothing when its job took more work ${at === "painted" ? "after its question was drawn" : `during a slow ${at} behind both keys`}`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* answers(draw);
          const { ada, to } = f;
          // Its host is away, so what the job is sent waits, and is part of what an end would lose.
          yield* f.close;
          const line = `${action} @t7 --yes`;
          const { shell, hold, release } = slow(ada.client, at === "send" ? "send" : "read");
          const s = yield* screen(ada, shell, "/public", true, 16);
          const until = (part: string) => f.settle(s.latest, (last) => last.includes(part), part);
          yield* s.send(type(`${action} @t7`), enter);
          yield* until("? Tab  " + line);
          const news = ada.submit(to, "news", { _tag: "fix", data: { notes: "news" } });
          if (at === "painted") {
            yield* s.send(tab);
            yield* until("> " + line);
            yield* news;
            // A frame without the question may be on the screen while it is read again, and an Enter there rightly confirms nothing.
            yield* f.rest;
            yield* s.send(enter);
          } else {
            yield* s.send(tab);
            yield* until("> " + line);
            yield* hold;
            yield* s.send(enter, enter);
            yield* s.latest;
            yield* news;
            yield* release;
          }
          yield* until("Waiting input");
          expect(yield* read(f.ledger, "os/endings")).toEqual([]);
          expect(yield* s.latest).toContain("so nothing was sent.");
          // Both keys again, now on the question with the new work in it.
          yield* s.send(clear, tab);
          yield* until("> " + line);
          yield* s.send(enter);
          yield* f.settle(
            read(f.ledger, "os/endings"),
            (rows) => rows.length === 1,
            "the end of @t7",
          );
        }).pipe(Effect.scoped),
      { ...depth, timeout: 60_000 },
    );

it.effect.prop(
  "CF6 a look saves nothing anywhere, whether a question waits, two wait, or it is over",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, noor, to } = f;
      const looks = Effect.fnUntraced(function* (tag: string, question?: string) {
        yield* f.quiet;
        const before = yield* history(f.ledger);
        for (const who of [ada, noor])
          for (const line of [fix, "@t7 fix"])
            expect(yield* who.look(line, question)).toMatchObject({
              _tag: line === fix ? tag : "away",
            });
        yield* f.quiet;
        expect(yield* history(f.ledger)).toEqual(before);
      });
      yield* looks("over");
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      yield* looks("open");
      yield* looks("open", id);
      yield* f.report(to, 1, "failed", "c5");
      yield* looks("choose");
      yield* looks("open", id);
      expect((yield* noor.answer(fix, id))._tag).toBe("accepted");
      yield* looks("over", id);
      yield* looks("open");
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "CF6 a draft that was cleared is not sent by a slow look after somebody else answered",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { ada, noor, to } = f;
      yield* f.report(to, 1, "failed", "c4");
      const { shell, hold, release } = slow(ada.client, "read");
      const s = yield* screen(ada, shell, "/public", true, 16);
      const press = Effect.fnUntraced(function* (...keys: Parameters<typeof s.send>) {
        yield* s.send(...keys);
        yield* f.quiet;
      });
      yield* press(type('@t7 fix --notes "mine"'), enter);
      expect(yield* s.latest).toContain("Answer @t7 fix · c4");
      yield* press(escape);
      yield* hold;
      yield* press(tab);
      yield* press(tab, tab, type(' --notes "second"'));
      const { id } = yield* noor.question(fix);
      expect((yield* noor.answer(fix, id))._tag).toBe("accepted");
      yield* press(enter);
      yield* release;
      yield* f.quiet;
      yield* s.wake();
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
      expect(yield* s.latest).toContain("second");
    }).pipe(Effect.scoped),
  depth,
);
