import { expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import * as Check from "./Check.ts";
import { changeId, SEED, traced } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import { HostUnavailable } from "./Errors.ts";
import { type Ask, writerOf } from "./internal/write.ts";
import { noted, postCheckScene } from "./PostCheck.test-support.ts";
import * as Write from "./Write.ts";

it.effect.prop(
  "PC6 protected posts route once, own and validate their input, and cannot be forged or repointed",
  { world: postCheckScene, state: Check.CheckState, invalidName: Schema.Int },
  ({ world: { repository, head, name, marker }, state, invalidName }) =>
    Effect.gen(function* () {
      expect(Check.postCheck).toBeTypeOf("function");
      expect(Write.Write.postCheck).toBeTypeOf("function");
      const original = noted(name, state, `notes on ${marker}`);
      const input = { ...original };
      const raw = Write.Write.postCheck(repository, head, input);
      const program = Check.postCheck(repository, head, input);
      const changed = state === "Failed" ? "Passed" : "Failed";
      expect(Reflect.set(input, "name", `${name}/changed`)).toBe(true);
      expect(Reflect.set(input, "state", changed)).toBe(true);
      expect(Reflect.set(input, "summary", `${marker} changed`)).toBe(true);
      const calls: Array<Ask<"postCheck">> = [];
      const writes: Array<Write.Write<"postCheck">> = [];
      const answer = new Check.Check(
        noted(Check.CheckName.make(`${name}/answer`), changed, `answer to ${marker}`),
      );
      const failure = new HostUnavailable({});
      const writer = writerOf("postCheck", (ask) => {
        calls.push(ask);
        expect(Reflect.set(ask, "repository", "changed/repository")).toBe(false);
        expect(Reflect.set(ask.post, "state", changed)).toBe(false);
        expect(Reflect.set(ask.post, "summary", "changed")).toBe(false);
        return calls.length <= 2 ? Effect.succeed(answer) : Effect.fail(failure);
      });
      const recording: CodeHost.PostCheckWriter["Service"] = {
        write: (write) => {
          writes.push(write);
          return writer.write(write);
        },
      };
      const run = (post: typeof program) =>
        post.pipe(Effect.provideService(CodeHost.PostCheckWriter, recording));
      const observed = yield* traced(run(program));
      expect(observed.answer).toBe(answer);
      expect(
        observed.spans.map((span) => span.attributes.get("kalfa.codehost.check.state")),
      ).toEqual([changed]);
      expect(writes).toHaveLength(1);
      expect(calls).toEqual([{ repository, commit: head, post: original }]);
      expect(yield* writer.write(raw)).toBe(answer);
      expect(calls).toEqual(
        Array.from({ length: 2 }, () => ({ repository, commit: head, post: original })),
      );
      const prototype = Object.getPrototypeOf(raw);
      expect(Reflect.ownKeys(raw).toSorted()).toEqual(["answered", "attributes", "name"]);
      for (const object of [
        raw,
        raw.attributes,
        prototype,
        prototype.constructor,
        Write.Write,
        writer,
      ]) {
        expect(Object.isFrozen(object)).toBe(true);
        expect(Reflect.defineProperty(object, "injected", { value: marker })).toBe(false);
      }
      expect(Reflect.set(raw, "answered", () => ({}))).toBe(false);
      expect(Reflect.set(raw.attributes, "vcs.ref.head.revision", marker)).toBe(false);
      expect(Reflect.set(Write.Write, "postCheck", () => raw)).toBe(false);
      expect(Reflect.set(writer, "write", () => Effect.succeed(answer))).toBe(false);
      expect(raw.name).toBe("postCheck");
      expect(raw.attributes).toEqual({
        "kalfa.codehost.repository": repository,
        "vcs.ref.head.revision": head,
      });
      expect(raw.answered(answer)).toEqual({ "kalfa.codehost.check.state": changed });
      expect(JSON.stringify([writes, raw, raw.answered(answer)])).not.toContain(marker);

      const wrong = Write.Write.close(changeId(repository, 1));
      for (const forged of [wrong, { ...raw }, Object.create(prototype)]) {
        const attempt: Effect.Effect<unknown, unknown> = Reflect.apply(writer.write, writer, [
          forged,
        ]);
        expect(Exit.isFailure(yield* Effect.exit(attempt))).toBe(true);
      }
      let closes = 0;
      const closer = writerOf("close", () => {
        closes++;
        return Effect.die("close adapter reached");
      });
      const wrongKind: Effect.Effect<unknown, unknown> = Reflect.apply(closer.write, closer, [raw]);
      expect(Exit.isFailure(yield* Effect.exit(wrongKind))).toBe(true);
      expect(closes).toBe(0);

      for (const args of [
        [marker, head, original],
        [repository, `z${head.slice(1)}`, original],
        [repository, head, { ...original, name: invalidName }],
        [repository, head, { ...original, state: `${state}-${marker}` }],
        [repository, head, { ...original, summary: "" }],
        [repository, head, { ...original, summary: invalidName }],
      ]) {
        expect(() => Reflect.apply(Write.Write.postCheck, undefined, args)).toThrow();
        expect(() => Reflect.apply(Check.postCheck, undefined, args)).toThrow();
      }
      expect(calls).toHaveLength(2);
      expect(writes).toHaveLength(1);
      expect(yield* Effect.flip(run(program))).toBe(failure);
      expect(writes).toHaveLength(2);
      expect(calls).toHaveLength(3);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
