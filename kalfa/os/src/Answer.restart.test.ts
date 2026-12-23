import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Arbitrary, Effect, Schema } from "effect";

import { answers, asks } from "./Answer.test-support.ts";
import { Offer } from "./ApprovalWire.ts";
import type { Fabsh } from "./index.ts";
import { keyOf } from "./Restart.ts";
import { roomRestarts } from "./RoomRestarts.ts";
import { depth, draws } from "./Tree.test-support.ts";

const Draw = Schema.Struct({
  id: Process.Id,
  failed: Process.Pid,
  /** An id too long for the Ledger is kept as its hash. */
  long: Schema.Boolean,
  moves: Schema.Array(Schema.Literals(["restart", "answer", "crossed", "other", "none"])).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(6),
  ),
});
const waits = Arbitrary.schema(Draw);
const restarts = Effect.fnUntraced(function* ({ id, failed: life, long }: typeof Draw.Type) {
  const name = Process.Name.make("t7");
  const failed = long ? Process.Pid.make(life.padEnd(240, "x")) : life;
  const offer = Offer.make({
    project: ProjectId.make("p"),
    computer: Process.Place.make("c"),
    name,
    id,
    failed,
    since: 0,
  });
  const reply = { _tag: "restarts", name: "p", offers: [offer] } as const;
  const asked: string[] = [];
  const sent: string[] = [];
  const make = roomRestarts(
    () => Effect.succeed(reply),
    (name, offer, say) =>
      Effect.andThen(
        Effect.sync(() => void asked.push(name + " " + offer)),
        say("opened"),
      ),
    yield* Effect.scope,
  );
  type Args = Parameters<typeof make>;
  const link = {
    binding: { sender: { actsFor: "ada" } },
    exchange: () => Effect.succeed(reply),
  } as unknown as Args[1];
  const project = {
    prepare: (_prompt, _path, line) =>
      Effect.sync(() => {
        sent.push(line.source);
        return { _tag: "local" } as const;
      }),
  } satisfies Partial<Args[2]>;
  const remote = make({}, link, project as unknown as Args[2], () => {});
  return { asked, sent, remote, offer: keyOf(offer, offer.failed) };
});
/** The script's own input reads letter for letter like the line that restarts a service of the same name. */
const file = asks
  .replace("-> ? -> @builder.fix", "-> ? -> @builder.end")
  .replace("end builder.end", "restart builder.end");
const line = "@t7 restart";
const no = { _tag: "refused", fault: { explanation: "The computer cannot accept this line." } };

it.effect.prop(
  "Q2 a restart and a script's question that wait at once are each answered by their own id, though one line reads like the other",
  { ...draws, waits },
  (draw) =>
    Effect.gen(function* () {
      const { asked, remote, offer } = yield* restarts(draw.waits);
      const f = yield* answers(draw, { files: { land: file }, home: true });
      const prompt = yield* f.joined(remote);
      const answer = (source: string, question: string, kind?: "restart" | "script") =>
        prompt.submit({ source, question, ...(kind ? { kind } : {}) });
      yield* f.report(f.to, 1, "failed", "c4", "", f.ada);
      const row = (yield* remote.restarts!.waiting)[0]!;
      expect(row).toMatchObject({ id: offer, line });
      const shown = yield* f.ada.question(line);
      let approved = 0;
      let answered = 0;
      for (const move of [
        ...draw.waits.moves,
        "restart",
        "restart",
        "restart",
        "answer",
      ] as const) {
        if (move === "restart") {
          // Tab after a whole word adds a space, and the line still says the same.
          const typed = [line, line + " ", "@t7  restart"][approved % 3]!;
          expect(yield* answer(typed, row.id, "restart"), typed).toEqual({ _tag: "local" });
          approved++;
        } else if (move === "answer") {
          const reply = yield* answer(line, shown.id, "script");
          expect(reply._tag).toBe(answered ? "refused" : "accepted");
          answered = 1;
        } else if (move === "crossed")
          // The id of a restart, with another line than the one that its row gave.
          for (const words of ["@t7 fix --notes again", line + " --notes again", "@t8 restart"])
            expect(yield* answer(words, row.id, "restart"), words).toMatchObject(no);
        else {
          // Only the kind says who takes an answer. Without one, or with the kind of the other, no id is right.
          const other = move === "other";
          expect(yield* answer(line, other ? row.id + "x" : shown.id, "restart")).toMatchObject(no);
          expect(yield* answer(line, other ? shown.id : row.id)).toMatchObject(no);
          expect(yield* answer(line, row.id, "script")).toMatchObject({ _tag: "refused" });
        }
        yield* f.quiet;
        expect(asked).toEqual(Array.from({ length: approved }, () => "t7 " + offer));
        expect(yield* f.rows).toHaveLength(answered);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "Q2 a joined computer sends no answer on as an ordinary message, and a computer without restarts refuses one",
  { ...draws, waits },
  (draw) =>
    Effect.gen(function* () {
      const { asked, sent, remote, offer } = yield* restarts(draw.waits);
      const { prepare } = remote;
      const kinds: Partial<NonNullable<Fabsh["remote"]>>[] = [remote, { prepare }];
      const shown = "0".repeat(32) + "." + "0".repeat(16);
      for (const [i, remote] of kinds.entries()) {
        const f = yield* answers(draw, { files: { land: file } });
        const prompt = yield* f.joined(remote);
        for (const [id, kind] of [
          [shown, "script"],
          // The first computer has restarts, so this one is not of its kind.
          [offer, i ? "restart" : "script"],
          ["42", "restart"],
        ] as const)
          expect(yield* prompt.submit({ source: line, question: id, kind }), i + id).toMatchObject(
            no,
          );
        expect(yield* prompt.look({ source: line })).toMatchObject({ _tag: "away" });
        expect(sent).toHaveLength(i);
        expect(yield* prompt.line(line)).toEqual({ _tag: "local" });
        expect(sent).toHaveLength(i + 1);
      }
      expect(asked).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
