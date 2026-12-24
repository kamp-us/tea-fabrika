import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { answers } from "./Answer.test-support.ts";
import { connect } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { enter, screen, type } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Lab = Effect.Success<ReturnType<typeof answers>>;
/**
 * A person at a prompt. Each `press` gives the frames that came after it, once one of them says `part` and nothing moves any more.
 * What a private notice prints on the way is no reply. While `early` is on, Enter also goes, once each, on the frames that have the
 * draft without its question, such as the one with that notice.
 */
const person = Effect.fnUntraced(function* (f: Lab, draft: string, early = { on: false }) {
  const met = new Set<string>();
  const s: Effect.Success<ReturnType<typeof screen>> = yield* screen(
    f.ada,
    f.ada.client,
    "/public",
    true,
    14,
    (frame) =>
      Effect.suspend(() => {
        const bare = frame.includes("> " + draft) && !frame.includes("Answer @t7 fix");
        if (!bare || !early.on || met.has(frame)) return Effect.void;
        met.add(frame);
        return s.send(enter);
      }),
  );
  return Effect.fnUntraced(function* (part: string, ...keys: Parameters<typeof s.send>) {
    const from = s.output.length;
    yield* s.send(...keys);
    const frames = Effect.sync(() => s.output.slice(from));
    yield* f.settle(frames, (all) => all.some((frame) => frame.includes(part)), part);
    yield* f.quiet;
    return yield* frames;
  });
});

it.effect.prop(
  "A1 an answer that lost to another person never goes to the question that opened after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { noor, to, calls } = f;
      const mine = '@t7 fix --notes "rename the flag"';
      yield* f.report(to, 1, "failed", "c4");
      const early = { on: true };
      const press = yield* person(f, mine, early);
      // The first Enter shows what the answer does. It sends nothing, and nor does one on a frame without the question.
      const question = "Answer @t7 fix · c4 · started by " + f.owner;
      const shown = (yield* press(question, type(mine), enter)).at(-1);
      expect(calls).toEqual([]);
      expect(yield* f.rows).toEqual([]);
      expect(shown).toContain(question);
      expect(shown).toContain("> " + mine);
      early.on = false;
      // Noor reads the same question and answers it first.
      const other = yield* noor.prompt;
      const line = '@t7 fix --notes "from noor"';
      const asked = yield* other.line(line);
      if (asked._tag !== "confirmationRequired" || !asked.question)
        return yield* Effect.die("noor was not asked");
      const answer = { source: line, question: asked.question.id, kind: "script" } as const;
      expect((yield* other.submit(answer, delivery("noor")))._tag).toBe("accepted");
      yield* f.settle(
        Effect.sync(() => calls.length),
        (n) => n === 1,
        "noor's notes",
      );
      yield* f.report(to, 1, "failed", "c5");
      const why = f.member + " answered @t7 fix for c4. Your notes weren't sent.";
      expect((yield* press(why, enter)).at(-1)).toContain("> " + mine);
      expect(calls).toEqual(["from noor"]);
      // The same Enter again gets the same answer, and the new question still waits.
      yield* press(why, enter);
      expect(calls).toEqual(["from noor"]);
      expect((yield* f.latest(to)).questions).toMatchObject([
        { trigger: { event: { data: { commit: "c5" } } } },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A2 an agent that may use the room cannot send to the input a person is answering",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { to, calls } = f;
      const mine = '@t7 fix --notes "rename the flag"';
      yield* f.report(to, 1, "failed", "c4");
      const press = yield* person(f, mine);
      yield* press("Answer @t7 fix · c4", type(mine), enter);
      const helper = yield* f.as([f.agent]);
      const typed = { _tag: "fix", data: { notes: "from the agent" } };
      expect((yield* helper.submit(to, "agent", typed))._tag).toBe("accepted");
      yield* f.quiet;
      expect(calls).toEqual([]);
      expect(yield* helper.told).toContain("@t7 fix waits for an answer. Nothing was sent.");
      // The question is still hers, and what she read still holds.
      yield* press("public> ", enter);
      expect(calls).toEqual(["rename the flag"]);
      expect((yield* f.latest(to)).questions).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

/** A laptop cannot answer a script's question until part 2 of ticket 3845. This law then changes with it. */
// Plant: leave out that a joined computer reads the notices.
it.effect.prop(
  "A3 the notice of a line that met a question names no key, and on a laptop it says that no answer works there",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw);
      const { noor, to } = f;
      const computer = { project: f.project, place: f.computer };
      const host = yield* projectHost(f.ledger, computer, f.root, f.rooms.programs, {
        rooms: f.rooms,
        options: {},
      });
      const { home, ledger } = yield* laptop(f.member);
      const prepared = yield* home.prepare(f.project, f.member, f.other);
      const binding = yield* host.register(prepared);
      const link = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
      const { remote } = routing({
        ledger,
        computer: { project: f.project, place },
        root: binding.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
      });
      const prompt = yield* noor.run(noor.p.fabsh({ remote: remote(link) }).prompt("/public"));
      yield* f.report(to, 1, "failed", "c4");
      expect((yield* noor.run(prompt.line('@t7 fix --notes "rename the flag"')))._tag).toBe(
        "accepted",
      );
      yield* f.quiet;
      const { notices } = yield* noor.run(prompt.display);
      const waits = "@t7 fix waits for an answer.";
      const heard = (yield* noor.run(notices))
        .map(({ text }) => text)
        .filter((t) => t.startsWith(waits));
      expect(heard).toEqual([waits + " This computer cannot answer it yet. Nothing was sent."]);
      expect((yield* noor.told).filter((t) => t.startsWith(waits))).toEqual([
        waits + " Nothing was sent.",
      ]);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
