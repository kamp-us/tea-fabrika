import { expect, it } from "@effect/vitest";
import { Effect, Option, Redacted, Result } from "effect";

import { changeScene, type ChangeWorld, changeWorld } from "./ChangeRequest.test-support.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import { SEED, hostErrors, polled, truthfulReads, withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import * as Errors from "./Errors.ts";
import { ChangeRequests } from "./index.ts";
import { writerOf } from "./internal/write.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import * as Write from "./Write.ts";

const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
type List = ReadonlyArray<ChangeRequest.ChangeRequest>;
type Live = ChangeRequest.Draft | ChangeRequest.Open;

const script = (
  world: ChangeWorld,
  reads: ReadonlyArray<List | Errors.ReadError>,
  opens: ReadonlyArray<Live | Errors.OpenError>,
  most = 1000,
) => {
  const calls: string[] = [];
  const searches: Array<{ repository: RepositoryPath; filter: ChangeRequest.Filter }> = [];
  const writes: Array<Write.Write<"open">> = [];
  const received: Array<ChangeRequest.OpenAsk> = [];
  const reader = CodeHost.make(
    {
      ...truthfulReads(world.listed),
      changeRequests: (repository, filter) => {
        calls.push("read");
        searches.push({ repository, filter });
        const response = reads[searches.length - 1];
        if (response === undefined) return Effect.die("unexpected read");
        if ("_tag" in response) return Effect.fail(response);

        return Effect.succeed(
          response.filter((each) => each.id.repository === repository && filter.matches(each)),
        );
      },
    },
    withMost(most),
    polled,
  );
  const writer = writerOf("open", ({ ask }) => {
    calls.push("open");
    received.push(ask);
    const response = opens[received.length - 1];
    if (response === undefined) return Effect.die("unexpected open");

    return response._tag === "Draft" || response._tag === "Open"
      ? Effect.succeed(response)
      : Effect.fail(response);
  });

  return {
    calls,
    searches,
    writes,
    received,
    run: <A, E>(program: Effect.Effect<A, E, CodeHost.CodeHost | CodeHost.OpenWriter>) =>
      program.pipe(
        Effect.provideService(CodeHost.CodeHost, reader),
        Effect.provideService(CodeHost.OpenWriter, {
          write: (write) => {
            writes.push(write);

            return writer.write(write);
          },
        }),
      ),
  };
};

it.effect.prop(
  "CR3 find uses the exact live source and lowest number, and a read failure stops before the write",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const [ask] = world.asks;
      const changed = new ChangeRequests.OpenAsk({
        ...ask,
        target: world.open.target,
        title: "",
        description: "changed",
        draft: false,
      });
      const first = script(world, [world.listed], []);
      expect(yield* first.run(ChangeRequests.openOrFind(world.repository, changed))).toBe(
        world.draft,
      );
      expect(first.calls).toEqual(["read"]);
      const expected = new ChangeRequest.Filter({
        states: ["Draft", "Open"],
        source: new ChangeRequest.SourceBranch({
          repository: Option.some(ask.source.repository),
          name: ask.source.name,
        }),
      });
      expect(first.searches).toEqual([{ repository: world.repository, filter: expected }]);

      const fresh = script(world, [[]], [world.draft]);
      expect(yield* fresh.run(ChangeRequests.openOrFind(world.repository, ask))).toBe(world.draft);
      expect(fresh.calls).toEqual(["read", "open"]);
      expect(fresh.received).toEqual([ask]);

      for (const error of [...hostErrors, new Errors.TooMany({ most: 1 })]) {
        const failed = script(world, [error], []);
        const result = yield* failed.run(
          Effect.result(ChangeRequests.openOrFind(world.repository, ask)),
        );
        expect(Result.getFailure(result)).toEqual(Option.some(error));
        expect(failed.calls).toEqual(["read"]);
      }
      const over = script(world, [world.listed], [], 1);
      expect(
        Result.getFailure(
          yield* over.run(Effect.result(ChangeRequests.openOrFind(world.repository, ask))),
        ),
      ).toEqual(Option.some(new Errors.TooMany({ most: 1 })));
      expect(over.calls).toEqual(["read"]);
    }),
  run,
);

it.effect.prop(
  "CR4 only a duplicate rereads once and preserves a failed reread or other write failure",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const [ask] = world.asks;
      const already = new Errors.AlreadyOpen({ cause: Redacted.make(world.marker) });
      const readError = new Errors.HostUnavailable({});
      for (const response of [world.listed, [], readError]) {
        const racing = script(world, [[], response], [already]);
        const result = yield* racing.run(
          Effect.result(ChangeRequests.openOrFind(world.repository, ask)),
        );
        expect(racing.calls).toEqual(["read", "open", "read"]);
        expect(racing.searches[1]).toEqual(racing.searches[0]);
        if ("_tag" in response) {
          expect(Result.getFailure(result)).toEqual(Option.some(readError));
        } else if (response.length === 0) {
          const failure = Option.getOrThrow(Result.getFailure(result));
          expect(failure._tag).toBe("HostUnreadable");
          if (failure._tag === "HostUnreadable" && failure.cause !== undefined) {
            expect(Redacted.value(failure.cause)).toBe(already);
          } else {
            expect.fail("the duplicate is kept as the hidden cause");
          }
        } else {
          expect(Result.getSuccess(result)).toEqual(Option.some(world.draft));
        }
      }
      for (const error of [
        new Errors.NoSuchBranch({}),
        new Errors.HostRefused({ reason: "denied" }),
        new Errors.HostUnavailable({}),
        new Errors.WriteMayHaveApplied({}),
      ]) {
        const failed = script(world, [[], world.listed], [error]);
        const result = yield* failed.run(
          Effect.result(ChangeRequests.openOrFind(world.repository, ask)),
        );
        expect(Option.getOrThrow(Result.getFailure(result))).toBe(error);
        expect(failed.calls).toEqual(["read", "open"]);
      }
    }),
  run,
);

it.effect.prop(
  "CR7 protected writes keep validated snapshots, route through their writer and hide private data",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const [ask, other] = world.asks;
      const opened = new ChangeRequest.Open({ ...world.open, target: ask.target });
      const closed = new ChangeRequest.Closed({ ...opened, _tag: "Closed" });
      const input = new ChangeRequests.OpenAsk({ ...ask, source: { ...ask.source } });
      const raw = Write.Write.open(world.repository, input);
      const first = script(world, [[]], [opened, opened]);
      const helper = ChangeRequests.openOrFind(world.repository, input);
      const direct = ChangeRequests.open(world.repository, input);
      expect(Reflect.set(input, "title", "new title")).toBe(true);
      expect(Reflect.set(input.source, "repository", other.source.repository)).toBe(true);
      expect(yield* first.run(helper)).toBe(opened);
      expect(yield* first.run(direct)).toBe(opened);
      expect(first.received).toEqual([ask, ask]);
      expect(first.searches[0]?.filter.source?.repository).toEqual(
        Option.some(ask.source.repository),
      );

      const volatile = new ChangeRequests.OpenAsk({ ...ask, source: { ...ask.source } });
      let reads = 0;
      Object.defineProperty(volatile.source, "repository", {
        get: () => (++reads === 1 ? ask.source.repository : other.source.repository),
      });
      const snapshot = script(world, [[]], [opened]);
      expect(yield* snapshot.run(ChangeRequests.openOrFind(world.repository, volatile))).toBe(
        opened,
      );
      expect(snapshot.searches[0]?.filter.source?.repository).toEqual(
        Option.some(ask.source.repository),
      );
      expect(snapshot.received).toEqual([ask]);
      const otherHost = script(world, [], [world.open]);
      const firstHostAsks: Array<ChangeRequest.OpenAsk> = [];
      const retained = writerOf("open", ({ ask: owned }) => {
        expect(Reflect.set(owned, "title", "changed by the adapter")).toBe(false);
        expect(Reflect.set(owned.source, "name", other.source.name)).toBe(false);
        firstHostAsks.push(owned);

        return Effect.succeed(opened);
      });
      const inSecondHost = CodeHost.OpenWriter.use(() => retained.write(raw));
      expect(yield* otherHost.run(inSecondHost)).toBe(opened);
      expect(otherHost.calls).toEqual([]);
      expect(firstHostAsks).toEqual([ask]);

      const id = new ChangeRequest.ChangeRequestId(opened.id);
      const closing = ChangeRequests.close(id);
      const closeRaw = Write.Write.close(id);
      // A caller that skips the types still cannot hand the close a note.
      const strayNote: Write.Write<"close"> = Reflect.apply(Write.Write.close, undefined, [
        id,
        world.note,
      ]);
      expect(Reflect.set(id, "repository", world.other)).toBe(true);
      const received: Array<Write.Answer<"close">["id"]> = [];
      const closeWriter = writerOf("close", (ask) => {
        const { id: copy } = ask;
        expect(Reflect.ownKeys(ask)).toEqual(["id"]);
        expect(Reflect.set(copy, "number", -1)).toBe(false);
        received.push(copy);

        return Effect.succeed(closed);
      });
      const closeRecords: Array<Write.Write<"close">> = [];
      expect(
        yield* closing.pipe(
          Effect.provideService(CodeHost.CloseWriter, {
            write: (write) => {
              closeRecords.push(write);

              return closeWriter.write(write);
            },
          }),
        ),
      ).toBe(closed);
      expect(yield* closeWriter.write(closeRaw)).toBe(closed);
      expect(yield* closeWriter.write(strayNote)).toBe(closed);
      expect(received).toEqual([opened.id, opened.id, opened.id]);

      for (const [write, wrong] of [
        [raw, closeRaw],
        [closeRaw, raw],
      ] as const) {
        expect(Reflect.ownKeys(write).toSorted()).toEqual(["answered", "attributes", "name"]);
        const prototype = Object.getPrototypeOf(write);
        for (const object of [write, write.attributes, prototype, prototype.constructor]) {
          expect(Object.isFrozen(object)).toBe(true);
          expect(Reflect.defineProperty(object, "injected", { value: world.marker })).toBe(false);
        }
        const writer = write.name === "open" ? retained : closeWriter;
        for (const forged of [wrong, { ...write }, Object.create(prototype)]) {
          const effect: Effect.Effect<unknown, unknown> = Reflect.apply(writer.write, writer, [
            forged,
          ]);
          expect(Effect.isEffect(effect)).toBe(true);
          const exit = yield* Effect.exit(effect);
          expect(exit._tag).toBe("Failure");
        }
      }
      expect(received).toHaveLength(3);
      expect(firstHostAsks).toEqual([ask]);

      const repository = { "kalfa.codehost.repository": world.repository };
      const change = { "vcs.change.id": String(opened.id.number) };
      expect(first.writes).toHaveLength(2);
      for (const write of first.writes) {
        expect(write.attributes).toEqual({
          ...repository,
          "vcs.ref.head.name": ask.source.name,
          "vcs.ref.base.name": ask.target,
        });
        expect(write.answered(opened)).toEqual({ ...change, "vcs.change.state": "open" });
      }
      expect(closeRecords).toHaveLength(1);
      for (const write of closeRecords) {
        expect(write.attributes).toEqual({ ...repository, ...change });
        expect(write.answered(closed)).toEqual({ ...change, "vcs.change.state": "closed" });
      }
      const records = JSON.stringify([
        ...first.writes.map((write) => [write, write.answered(opened)]),
        ...closeRecords.map((write) => [write, write.answered(closed)]),
      ]);
      expect(records).not.toContain(world.marker);
      expect(records).not.toContain(encodeURIComponent(world.marker));

      const bad = new ChangeRequests.OpenAsk({ ...ask, source: { ...ask.source } });
      Reflect.set(bad.source, "repository", "invalid path");
      expect(() => Write.Write.open(world.repository, bad)).toThrow();
      expect(() => ChangeRequests.openOrFind(world.repository, bad)).toThrow();
      expect(() => Reflect.apply(Write.Write.open, undefined, ["invalid path", ask])).toThrow();
      Reflect.set(id, "number", -1);
      expect(() => Write.Write.close(id)).toThrow();
    }),
  run,
);
