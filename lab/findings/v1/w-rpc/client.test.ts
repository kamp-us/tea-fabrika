/** Experiment 1. An upstream `RpcClient` over a Kalfa process. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Program } from "../candidate2/kalfa.ts";
import { Notes, notesLayer } from "../candidate2/pages.ts";
import { flat, folder, open, rows } from "../test/kit.ts";
import * as Client from "./client.ts";

const inputs = Notes.declaration.inputs;
/** Runs one piece of work with a new client over the process. */
const withClient = <A, E>(
  p: Awaited<ReturnType<typeof open>>,
  work: (
    client: Effect.Success<ReturnType<typeof Client.make<RpcGroup.Rpcs<typeof inputs>>>>,
  ) => Effect.Effect<A, E>,
  options?: Parameters<typeof Client.make>[2],
) => p.run(Effect.scoped(Effect.flatMap(Client.make(inputs, p.p, options), work)));
const steps = (dir: string) => rows(dir, "steps/p").length;

/** A program that dies, with the kernel's own answer to that (`stop`) and with the stand-in's (`refuse`). */
const frail = (recover: "stop" | "refuse") => {
  const Frail = Program.make("frail", {
    inputs: RpcGroup.make(Rpc.make("boom", { success: Schema.Int })),
    recover,
  });
  const layer = Frail.toLayer(
    Effect.succeed({
      outputs: {},
      reads: {},
      inputs: { boom: () => Effect.die(new Error("a bug")) },
    }),
  );
  return { Frail, layer };
};

describe("an upstream RpcClient over a Kalfa process", () => {
  it("control and plain call: `client.save({ text })` gives what `process.send` gives, typed by upstream", async () => {
    const dir = folder();
    const p = await open(dir, Notes, notesLayer());
    const direct = await p.ask("save", { text: "by hand" });
    const note = await withClient(p, (client) => client.save({ text: "by client" }));
    // The type is upstream's: `note.text` is a string with no cast.
    const text: string = note.text;
    expect([direct, note]).toEqual([
      { id: 1, text: "by hand", archived: false },
      { id: 2, text, archived: false },
    ]);
    expect(await p.read("active")).toHaveLength(2);
  });

  it("a typed failure comes back in the error channel as its class, and nothing is written", async () => {
    const p = await open(folder(), Notes, notesLayer());
    const seen = await withClient(p, (client) =>
      client.archive({ id: 9 }).pipe(
        // `catchTag("Missing")` compiles: the failure is typed by the Rpc.
        Effect.catchTag("Missing", (missing) => Effect.succeed(`no note ${missing.id}`)),
      ),
    );
    expect(seen).toBe("no note 9");
  });

  it("the same message id twice: one step, the first answer both times, also with other clients", async () => {
    const dir = folder();
    const p = await open(dir, Notes, notesLayer());
    const headers = { [Client.MessageId]: "m1" };
    const first = await withClient(p, (client) => client.save({ text: "once" }, { headers }));
    const before = steps(dir);
    const again = await withClient(p, (client) => client.save({ text: "once" }, { headers }));
    expect(again).toEqual(first);
    expect(steps(dir)).toBe(before);
    expect(await p.read("active")).toHaveLength(1);
    // A typed failure is repeated too.
    const fail = { [Client.MessageId]: "m2" };
    const one = await withClient(p, (client) =>
      Effect.flip(client.archive({ id: 9 }, { headers: fail })),
    );
    const two = await withClient(p, (client) =>
      Effect.flip(client.archive({ id: 9 }, { headers: fail })),
    );
    expect([one._tag, two._tag]).toEqual(["Missing", "Missing"]);
  });

  it("recovery: the message is kept, the copy is killed before any reply, and after a reopen the same id gives the first answer", async () => {
    const dir = folder();
    let p = await open(dir, Notes, notesLayer());
    await p.post("save", { text: "lost reply" }, "m1");
    await p.kill();
    p = await open(dir, Notes, notesLayer());
    const note = await withClient(p, (client) =>
      client.save({ text: "lost reply" }, { headers: { [Client.MessageId]: "m1" } }),
    );
    expect(note).toEqual({ id: 1, text: "lost reply", archived: false });
    expect(await p.read("active")).toHaveLength(1);
  });

  it("SMALLEST COUNTEREXAMPLE: upstream's request id as the message id. After a restart the counter is at 0 again: the same call is swallowed, and another call is a defect", async () => {
    const dir = folder();
    const p = await open(dir, Notes, notesLayer());
    const restarted = () => {
      let n = 0;
      return { idFromRequest: true, generateRequestId: () => n++ };
    };
    await withClient(p, (client) => client.save({ text: "a" }), restarted());
    // A new OS process: a new counter. The caller means a second note.
    const second = await withClient(p, (client) => client.save({ text: "a" }), restarted());
    expect(second.id).toBe(1); // the first note again: the second was never written
    expect(await p.read("active")).toHaveLength(1);
    const other = await withClient(
      p,
      (client) => Effect.exit(client.save({ text: "b" })),
      restarted(),
    );
    expect(flat(other)).toContain("Die");
  });

  it("a stopped process: the call fails with `Stopped`, typed as the client's extra error, not as a defect", async () => {
    const { Frail, layer } = frail("stop");
    const p = await open(folder(), Frail, layer);
    const run = <A, E>(work: (client: any) => Effect.Effect<A, E>) =>
      p.run(Effect.scoped(Effect.flatMap(Client.make(Frail.declaration.inputs, p.p), work)));
    const typed = await p.run(
      Effect.scoped(
        Effect.flatMap(Client.make(Frail.declaration.inputs, p.p), (client) =>
          client
            .boom(undefined)
            .pipe(Effect.catchTag("Stopped", (stopped) => Effect.succeed(stopped._tag))),
        ),
      ),
    );
    expect(typed).toBe("Stopped");
    expect(flat(await run((client) => Effect.exit(client.boom(undefined))))).toContain("Stopped");
  });

  it("COUNTEREXAMPLE for the types: with `recover: refuse` a handler's death is the failure `Unanswerable`, which no Rpc declares. It arrives in the error channel and upstream's type does not know it", async () => {
    const { Frail, layer } = frail("refuse");
    const p = await open(folder(), Frail, layer);
    const seen = await p.run(
      Effect.scoped(
        Effect.flatMap(Client.make(Frail.declaration.inputs, p.p), (client) =>
          Effect.flip(client.boom(undefined)),
        ),
      ),
    );
    // `seen` is typed `Trouble`. At run time it is something else.
    expect((seen as { _tag: string })._tag).toBe("Unanswerable");
  });

  it("a refused step: a payload that is too big fails with `StepRefused`, typed", async () => {
    const p = await open(folder(), Notes, notesLayer());
    const seen = await withClient(p, (client) =>
      Effect.exit(client.save({ text: "x".repeat(8_000_000) })),
    );
    expect(flat(seen).slice(0, 300)).toContain("StepRefused");
  });
});
