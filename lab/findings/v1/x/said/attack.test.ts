/** `said` under attack, twice: the kernel call of this folder's copy, and the library over the lab's kernel as it is. */
import { Effect, Exit, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { type Process, Program, State } from "../../../../candidates/joined/kalfa/index.ts";
import { folder, open as kit, said as fromDisk, until } from "../../test/kit.ts";
import { start } from "./c2.ts";
import * as Library from "./Said.ts";

class No extends Schema.TaggedError<No>()("No", {}) {}
const make = (events: any = { wrote: { n: Schema.Number } }, more: object = {}) => {
  const program = Program.make("talker", {
    inputs: { say: { ns: Schema.Array(Schema.Any) }, quiet: {}, fail: {}, die: {}, big: {} },
    error: No,
    events,
    ...more,
  } as never) as any;
  const tag = Object.keys(events)[0]!;
  const live = program.toLayer(
    Effect.gen(function* () {
      const count = yield* State.make("count", { schema: Schema.Number, defaultValue: () => 0 });
      const emit = (n: unknown) => program.emit(tag, { n });
      return {
        say: ({ ns }: any) => Effect.forEach(ns, emit, { discard: true }),
        quiet: () => State.update(count, (n: number) => n + 1),
        fail: () => Effect.andThen(emit(-1), Effect.fail(new No())),
        die: () => Effect.andThen(emit(-2), Effect.die(new Error("a bug"))),
        big: () => Effect.andThen(emit(-3), emit("x".repeat(3_000_000))),
      };
    }) as never,
  );
  return { program: { program }, live };
};

type Copy = { p: any; run: (e: any) => Promise<any>; kill: () => Promise<void> };
const ways: ReadonlyArray<
  readonly [string, (dir: string, made: any) => Promise<Copy>, (p: any, from?: number) => any]
> = [
  ["the kernel call", (dir, m) => start(dir, m.program, m.live), (p, from) => p.said(from)],
  [
    "the library",
    (dir, m) => kit(dir, m.program, m.live) as never,
    (p: Process.Process<any>, from) => Library.said(p, from),
  ],
];

for (const [name, open, ask] of ways)
  describe(name, () => {
    const opened = async (dir: string, made = make()) => {
      const copy = await open(dir, made);
      const send = (tag: string, payload: unknown = {}, id?: string) =>
        copy.run(Effect.exit(copy.p.send(tag, payload, { id })));
      return {
        ...copy,
        send,
        say: (...ns: Array<unknown>) => send("say", { ns }),
        said: (from?: number) => copy.run(ask(copy.p, from)),
        exit: (from?: number) => copy.run(Effect.exit(Effect.suspend(() => ask(copy.p, from)))),
      };
    };
    const short = ({ events, next }: any) => [
      events.map(({ at, index, event }: any) => [at, index, event.n]),
      next,
    ];

    it("control: all from the first, then only what is new, and it is what the disk holds", async () => {
      const dir = folder();
      const c = await opened(dir);
      expect(short(await c.said())).toEqual([[], 1]); // The open itself is a step of the record.
      await c.say(1, 2);
      await c.send("quiet");
      await c.say(3);
      const all = await c.said();
      expect(short(all)).toEqual([[[2, 0, 1], [2, 1, 2], [4, 0, 3]], 4]); // prettier-ignore
      expect(all.events[0]).toEqual({
        ...{ at: 2, index: 0, tag: "wrote", saved: { n: 1 } },
        event: { _tag: "wrote", n: 1 },
      });
      expect(fromDisk(dir).map((e) => e.wrote.n)).toEqual([1, 2, 3]);
      expect(short(await c.said(all.next))).toEqual([[], 4]);
      await c.say(4);
      expect(short(await c.said(all.next))).toEqual([[[5, 0, 4]], 5]);
      await c.kill();
    });

    it("a reopen between two calls: nothing twice, nothing lost, the places stand", async () => {
      const dir = folder();
      let c = await opened(dir);
      await c.say(1);
      const { next } = await c.said();
      await c.say(2);
      await c.kill();
      c = await opened(dir);
      await c.say(3);
      expect(short(await c.said(next))).toEqual([[[3, 0, 2], [5, 0, 3]], 5]); // prettier-ignore
      await c.kill();
    });

    it("the same message again says nothing again", async () => {
      const c = await opened(folder());
      await c.send("say", { ns: [1] }, "one");
      await c.send("say", { ns: [1] }, "one");
      expect(short(await c.said())).toEqual([[[2, 0, 1]], 2]);
      await c.kill();
    });

    it("a step that failed says nothing, and one that died says nothing and stops the copy, which still answers", async () => {
      const c = await opened(folder());
      await c.say(1);
      expect(Exit.isFailure(await c.send("fail"))).toBe(true);
      await c.say(2);
      expect(short(await c.said())).toEqual([[[2, 0, 1], [4, 0, 2]], 4]); // prettier-ignore
      expect(Exit.isFailure(await c.send("die"))).toBe(true);
      await c.run(c.p.ended);
      expect(short(await c.said())).toEqual([[[2, 0, 1], [4, 0, 2]], 4]); // prettier-ignore
      await c.kill();
    });

    it("a refused step says nothing and takes a place", async () => {
      const c = await opened(folder(), make({ wrote: { n: Schema.Any } }));
      expect(String((await c.send("big")).cause)).toContain("StepRefused");
      await c.say(1);
      expect(short(await c.said())).toEqual([[[3, 0, 1]], 3]);
      await c.kill();
    });

    it("an event today's code cannot read is there in its place, as Unreadable, and a renamed one has its new name", async () => {
      const dir = folder();
      let c = await opened(dir);
      await c.say(1);
      await c.kill();
      c = await opened(dir, make({ wrote: { n: Schema.String } }));
      await c.say("two");
      const { events, next } = await c.said();
      expect(events.map((e: any) => ({ ...e.event }))).toEqual([
        { _tag: "Unreadable", tag: "wrote", event: { n: 1 } },
        { _tag: "wrote", n: "two" },
      ]);
      expect(next).toBe(4);
      await c.kill();
      c = await opened(dir, make({ noted: { n: Schema.Any } }, { renamed: { wrote: "noted" } }));
      expect((await c.said()).events.map((e: any) => e.event)).toEqual([
        { _tag: "noted", n: 1 },
        { _tag: "noted", n: "two" },
      ]);
      await c.kill();
    });

    it("a copy that was taken over tells the truth, with what the newer copy said", async () => {
      const dir = folder();
      const old = await opened(dir);
      await old.say(1);
      const { next } = await old.said();
      const newer = await opened(dir);
      await newer.say(2);
      expect((await old.run(old.p.ended))._tag).toBe("TakenOver");
      expect(short(await old.said(next))).toEqual([[[4, 0, 2]], 4]);
      await old.kill();
      await newer.kill();
    });

    it("a place beyond the end, a negative one and a broken one are defects, at once", async () => {
      const c = await opened(folder());
      await c.say(1);
      expect(JSON.stringify(await c.exit(3))).toContain("Die");
      expect(String((await c.exit(3)).cause)).toContain("has not reached");
      for (const from of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        const exit = await c.exit(from);
        expect([from, Exit.isFailure(exit)]).toEqual([from, true]);
      }
      expect(short(await c.said())).toEqual([[[2, 0, 1]], 2]);
      await c.kill();
    });

    it("asked again and again while others write: every event once, in order", async () => {
      const c = await opened(folder());
      const writing = Promise.all(Array.from({ length: 200 }, (_, n) => c.say(n)));
      const seen: Array<number> = [];
      let place = 0;
      await until(async () => {
        const { events, next } = await c.said(place);
        place = next;
        seen.push(...events.map((e: any) => e.event.n));
        return seen.length >= 200;
      });
      await writing;
      expect(seen).toEqual(Array.from({ length: 200 }, (_, n) => n));
      await c.kill();
    });
  });
