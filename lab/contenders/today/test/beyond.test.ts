/** What today's product keeps that the benchmark never asks about. Each is one the prototypes would have to keep too. */
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import * as App from "../host/app.ts";
import { folder, one, program, rows, saved, services, sleep, until } from "./support.ts";

const Empty = Schema.Struct({});
const Num = { schema: Schema.Int, defaultValue: () => 0 };
const ask = { role: "x", operation: "ask", path: [], version: "1", input: Empty, answer: Empty, events: {} } as const;
class Ask extends Program.Service<Ask, Program.Provider<typeof ask>>()("lab/Ask") {}
const needs = [{ service: Ask, contract: ask }];
const given = (call: () => Effect.Effect<any>) => ({ services: services([Ask, { contract: ask, call }]) });

describe("the newest open owns the journal", () => {
  it("a copy that was thought dead and wakes up in the middle of a step can write nothing: no clock, no lease, checked at its next write", async () => {
    const dir = folder();
    const n = State.make("n", Num);
    const pair = program("p", { go: Empty }, { did: Schema.Int }, (d) => ({
      inputs: {
        go: () =>
          Effect.gen(function* () {
            yield* (yield* Ask).call({});
            yield* n.update((x) => x + 1);
            yield* Program.emit(d, "did", (yield* n) as never);
          }),
      },
    }), { needs });
    let wake!: () => void;
    const asleep = new Promise<void>((resolve) => (wake = resolve));
    let reached = false;
    const old = await one(dir, pair, given(() => Effect.as(Effect.promise(() => ((reached = true), asleep)), {})));
    await old.post("go", {}, "g1");
    await until(() => reached);
    // Another copy, on its own connection to the same file, takes the job over and does the step.
    const next = await one(dir, pair, given(() => Effect.succeed({})));
    await next.tell("go", {}, "g1");
    const before = rows(dir, "journal/p#").length;
    wake(); // The old copy finishes the same step, and tries to save it.
    await until(() => rows(dir, "supervisor/p").some((row) => row.type === "taken_over"));
    await sleep(50);
    expect(rows(dir, "journal/p#").length).toBe(before);
    expect(await next.said()).toEqual([{ did: 1 }]);
    await next.tell("go", {}, "g2"); // and the new owner goes on
    expect(saved(dir).n).toBe(2);
  });
});

describe("a host refuses a step from inside a request the step made", () => {
  it("nothing of the step is kept, no catch or retry in the program sees it, and the process takes its next input", async () => {
    const dir = folder();
    const n = State.make("n", Num);
    let refuse = true;
    const seen: Array<string> = [];
    const pair = program("p", { go: Empty }, { did: Schema.Int }, (d) => ({
      inputs: {
        go: () =>
          Effect.gen(function* () {
            yield* n.update((x) => x + 1);
            yield* Program.emit(d, "did", 1 as never);
            yield* (yield* Ask).call({}).pipe(
              Effect.catchCause(() => Effect.sync(() => seen.push("caught"))),
              Effect.retry({ times: 3 }),
              Effect.exit,
            );
            seen.push("went on");
          }),
      },
    }), { needs });
    const p = await one(dir, pair, given(() => (refuse ? ProcessLedger.deny : Effect.succeed({}))));
    expect(await p.tell("go")).toBe("dropped");
    expect([saved(dir), await p.said(), seen]).toEqual([{}, [], []]);
    refuse = false;
    expect(await p.tell("go")).toBe("done");
    expect(saved(dir).n).toBe(1);
  });
});

describe("a process's life is on record", () => {
  const worker = program("worker", { die: Empty }, {}, () => ({ inputs: { die: () => Effect.die(new TypeError("a bug")) } }));

  const hired = async (stopTheHost: boolean) => {
    const dir = folder();
    const child = App.load(worker);
    const down = State.make("down", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    let cut = stopTheHost;
    const boss = () =>
      Program.make("boss").pipe(
        Program.inputs(
          Schema.Union([Schema.TaggedStruct("hire", { data: Empty }), Process.Down]),
          (message) =>
            Effect.gen(function* () {
              if (message._tag !== "hire") {
                const why = message.reason._tag;
                yield* down.update((all) => [...all, why]);
                return;
              }
              const answer = yield* Process.startChild({ name: Process.Name.make("w"), program: child as never, version: "1" });
              if (answer._tag !== "started") return yield* Effect.die(answer._tag);
              yield* Process.monitor(Process.Name.make("w"));
              if (cut) yield* Effect.never;
            }),
        ),
      ) as unknown as Program.Any;
    const open = () => {
      const program = boss();
      return one(dir, program, { extra: { programs: [program, child], versions: new Map([[program, "1"], [child, "1"]]) } as never });
    };
    let p = await open();
    await p.post("hire", {}, "h1");
    await until(() => rows(dir, "processes/w").some((row) => row.type === "started"));
    await until(() => rows(dir, "signals").length === 1);
    await sleep(80);
    if (stopTheHost) {
      await p.kill();
      cut = false;
      p = await open();
      await p.tell("hire", {}, "h1");
    }
    const starts = rows(dir, "processes/w").filter((row) => row.type === "starting");
    expect(starts.length).toBe(1);
    expect(starts[0]!.body.parent).toMatchObject({ process: "p" });
    await p.run(p.service.send(Process.Name.make("w"), { _tag: "die", data: {} }, { id: "die" }) as never);
    await until(() => rows(dir, "processes/w").some((row) => row.type === "ended"));
    await sleep(200);
    return (saved(dir).down ?? []) as ReadonlyArray<string>;
  };

  it("a watcher hears of the end of a process it started, with the reason", async () => {
    expect(await hired(false)).toEqual(["defect"]);
  });

  // The watch is on a pid. The host's death ended that pid with no fact, and the job came back as another pid.
  // Law S3 of `ProcessLedger.monitors.test.ts` expects the same silence.
  it("a step cut after it started a child starts it once. BREAKS: a watch made before a hard stop of the host never fires", async () => {
    expect(await hired(true)).toEqual([]);
  });
});
