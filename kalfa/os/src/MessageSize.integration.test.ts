// Z7 and Z11: the size limit on a real project file.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Program } from "@kalfa/program";
import { Arbitrary, Effect, Queue, Schema } from "effect";

import { SendDoor } from "./index.ts";
import {
  allowed,
  delivery,
  disk,
  fileOf,
  installation,
  isolated,
  started,
  target,
} from "./node.test-support.ts";
import { open } from "./node.ts";
import { history } from "./Posts.test-support.ts";
import { depth } from "./Tree.test-support.ts";

// Plant: check the size before the earlier receipt, and it is red on the exact resend.
it.live.prop(
  "Z7 a lower limit refuses new messages, leaves the file as it was, and still finds the receipt of a larger one it accepted before",
  {
    size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 9_000 }))),
  },
  ({ size }) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const program = Program.make("checks").pipe(Program.inputs(Schema.String, () => Effect.void));
      const options = { ...installation(file, () => Effect.void), programs: [program] };
      const large = "x".repeat(size);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const { id } = started(yield* p.start(target, { name: target.name, program }));
          const to = { name: target.name, id };
          yield* p.send(to, delivery("before"), large);
          return to;
        }),
      );
      // JSON adds two quotes, so this limit is one byte short of the message.
      const lower = { ...options, messageBytes: size + 1 };
      // An open writes rows of its own, so this reads only what a send can write.
      const sent = Effect.scoped(
        Effect.map(Effect.flatMap(disk(file), history), (rows) =>
          rows.filter(({ stream }) => /^(?:inbox\/|os\/(?!code$))/u.test(stream)),
        ),
      );
      const before = yield* sent;
      expect(before).toHaveLength(2);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(lower);
          yield* p.send(to, delivery("before"), large);
          const answer = yield* Effect.match(p.send(to, delivery("after"), large), {
            onFailure: ({ reason }): string => reason,
            onSuccess: () => "sent",
          });
          expect(answer).toBe("too-large");
        }),
      );
      expect(yield* sent).toEqual(before);
      yield* Effect.scoped(
        Effect.flatMap(open(lower), (p) => p.send(to, delivery("after"), large.slice(1))),
      );
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);

// Plant: check the size when a receipt is read, and it is red.
it.live.prop(
  "Z11 a message saved before the limit was lowered still reaches its program when the file opens again, whole, and its receipt still reads",
  {
    size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 9_000 }))),
  },
  ({ size }) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const taken = yield* Queue.unbounded<string>();
      let cut = true;
      const program = Program.make("checks").pipe(
        Program.inputs(Schema.String, function* (message) {
          yield* Queue.offer(taken, message);
          if (cut) yield* Effect.never;
        }),
      );
      const options = { ...installation(file, () => Effect.void), programs: [program] };
      const large = "x".repeat(size);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const { id } = started(yield* p.start(target, { name: target.name, program }));
          yield* p.send({ name: target.name, id }, delivery("before"), large);
          expect(yield* Queue.take(taken)).toBe(large);
        }),
      );
      cut = false;
      // The first open replays the step that was cut, and the second replays its saved end.
      for (const again of [true, false])
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open({ ...options, messageBytes: 100 });
            if (again) expect(yield* Queue.take(taken)).toBe(large);
            expect(yield* p.find()).toMatchObject([{ decision: { _tag: "accepted" } }]);
          }),
        );
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);
