/** A read that fails with a declared error: the control, the change, and the attacks. */
import { Effect, Exit, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Program as Plain } from "../../candidate2/kalfa.ts";
import { flat, folder, open, rows } from "../../test/kit.ts";
import * as Client from "./client.ts";
import { read } from "./kalfa.ts";
import { NoNote, Notebook, NotebookLive, OldNotebook, OldNotebookLive, reads } from "./notebook.ts";
import { strict } from "./strict.ts";

const steps = (dir: string) => rows(dir, "steps/p").length;
const all = (dir: string) => flat(rows(dir, "steps/p"));
type P = Awaited<ReturnType<typeof open>>;
const words = (p: P, id: number) => p.run(Effect.exit(read(p.p as any, reads, "words", { id })));
const failure = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.map((reason: any) => reason.error ?? reason) : [];

describe("control: candidate 2 as it is", () => {
  it("a read whose code fails does not compile, and a read that declares `error:` does", () => {
    const Loose = Plain.make("loose", {
      inputs: RpcGroup.make(Rpc.make("noop", { success: Schema.Int })),
      // The contract takes `error:` on a read with no complaint.
      reads: RpcGroup.make(Rpc.make("words", { success: Schema.Int, error: NoNote })),
    });
    Loose.toLayer(
      // @ts-expect-error the code of a read may not fail on candidate 2
      Effect.succeed({
        outputs: {},
        inputs: { noop: () => Effect.succeed(1) },
        reads: { words: () => Effect.fail(new NoNote({ id: 1 })) },
      }),
    );
    expect(Loose.declaration.reads).toBeDefined();
  });
});

describe("the change: a read fails with its declared error", () => {
  it("the plain case: the words of a note, and a typed NoNote that leaves no record", async () => {
    const dir = folder();
    const p = await open(dir, Notebook, NotebookLive);
    await p.ask("save", { text: "Buy tea" });
    const before = all(dir);
    expect(await words(p, 1)).toEqual(Exit.succeed(["buy", "tea"]));
    const missing = await words(p, 99);
    expect(failure(missing)).toEqual([new NoNote({ id: 99 })]);
    expect(failure(missing)[0]).toBeInstanceOf(NoNote);
    // `catchTag` compiles: the failure is typed by the read's Rpc.
    const caught = await p.run(
      read(p.p as any, reads, "words", { id: 99 }).pipe(
        Effect.catchTag("NoNote", (no) => Effect.succeed([`no note ${no.id}`])),
      ),
    );
    expect(caught).toEqual(["no note 99"]);
    expect(all(dir)).toBe(before);
    // The process is not stopped by a failed read.
    expect(await p.ask("save", { text: "more" })).toEqual({ id: 2, text: "more" });
    await p.stop();
  });

  it("an undeclared failure of a read does not compile", () => {
    Notebook.toLayer(
      // @ts-expect-error `count` declares no error, so its code may not fail
      Effect.succeed({
        outputs: {},
        inputs: {
          save: () => Effect.succeed({ id: 1, text: "" }),
          shout: () => Effect.succeed({ id: 1, text: "" }),
        },
        reads: {
          words: () => Effect.succeed([]),
          count: () => Effect.fail(new NoNote({ id: 1 })),
        },
      }),
    );
  });

  it("smallest counterexample: a bad payload is a defect, not the declared error", async () => {
    const p = await open(folder(), Notebook, NotebookLive);
    const exit = await p.run(Effect.exit((p.p.view as any)("read:words", { id: "1" })));
    expect(Exit.isFailure(exit) && exit.cause.reasons.map((reason: any) => reason._tag)).toEqual([
      "Die",
    ]);
    await p.stop();
  });

  it("smallest counterexample: the kernel's own `view` gives the failure with a type that says it cannot fail", async () => {
    const p = await open(folder(), Notebook, NotebookLive);
    // No cast is needed to get this wrong: `p.read` is typed to fail with process trouble alone.
    const seen = await p.tryRead("read:count");
    expect(seen).toBe(0);
    const exit = await p.run(Effect.exit((p.p.view as any)("read:words", { id: 5 })));
    expect(failure(exit)[0]).toBeInstanceOf(NoNote);
    await p.stop();
  });
});

describe("attacks", () => {
  it("smallest counterexample: a page that was not compiled fails a read with anything, and it gets through", async () => {
    const Loose = Notebook.toLayer(
      Effect.succeed({
        outputs: {},
        inputs: {
          save: () => Effect.succeed({ id: 1, text: "" }),
          shout: () => Effect.succeed({ id: 1, text: "" }),
        },
        reads: {
          words: () => Effect.succeed([]),
          count: () => Effect.fail("not declared") as never,
        },
      }),
    );
    const p = await open(folder(), Notebook, Loose);
    const exit = await p.run(Effect.exit(read(p.p as any, reads, "count", undefined as never)));
    // The type of `exit` says this cannot be: `count` declares no error. Nothing checks it at run time.
    expect(failure(exit)).toEqual(["not declared"]);
    await p.stop();
  });

  it("in a step: the read's failure is the input's typed failure, the step's write is taken back", async () => {
    const dir = folder();
    const p = await open(dir, Notebook, NotebookLive);
    await p.ask("save", { text: "tea" });
    expect(await p.ask("shout", { id: 1 }, "m1")).toEqual({ id: 1, text: "TEA" });
    const before = steps(dir);
    const how = await p.how("shout", { id: 7 }, "m2");
    expect(how).toContain("NoNote");
    // The write before the failed read is not kept.
    expect(await words(p, 1)).toEqual(Exit.succeed(["tea"]));
    // The same message id again: the same failure, and no new step.
    const after = steps(dir);
    expect(await p.how("shout", { id: 7 }, "m2")).toBe(how);
    expect(steps(dir)).toBe(after);
    // The refused step is one saved record of type `failed`, with the error in its declared form.
    expect(after - before).toBe(1);
    expect(rows(dir, "steps/p").at(-1)).toMatchObject({
      type: "failed",
      body: { error: { _tag: "NoNote", id: 7 } },
    });
    await p.stop();
  });

  it("after a reopen: the same answers, the failed step replays as a failure", async () => {
    const dir = folder();
    const first = await open(dir, Notebook, NotebookLive);
    await first.ask("save", { text: "Buy tea" });
    const how = await first.how("shout", { id: 7 }, "m2");
    await first.stop();
    const p = await open(dir, Notebook, NotebookLive);
    expect(await words(p, 1)).toEqual(Exit.succeed(["buy", "tea"]));
    expect(failure(await words(p, 2))).toEqual([new NoNote({ id: 2 })]);
    expect(await p.how("shout", { id: 7 }, "m2")).toBe(how);
    await p.stop();
  });

  it("a record from before the change: opens, and the old null is now NoNote", async () => {
    const dir = folder();
    const old = await open(dir, OldNotebook, OldNotebookLive);
    await old.ask("save", { text: "Old note" });
    expect(await old.run((old.p.view as any)("read:words", { id: 9 }))).toBe(null);
    await old.stop();
    const p = await open(dir, Notebook, NotebookLive);
    expect(await words(p, 1)).toEqual(Exit.succeed(["old", "note"]));
    expect(failure(await words(p, 9))).toEqual([new NoNote({ id: 9 })]);
    await p.stop();
    // And back: the old code opens the record that the new code read and wrote to.
    const again = await open(dir, Notebook, NotebookLive);
    await again.ask("save", { text: "new" });
    await again.stop();
    const back = await open(dir, OldNotebook, OldNotebookLive);
    expect(await back.run((back.p.view as any)("read:words", { id: 9 }))).toBe(null);
    await back.stop();
  });

  it("through upstream RpcClient: the typed error is in the error channel as its class", async () => {
    const dir = folder();
    const p = await open(dir, Notebook, NotebookLive);
    await p.ask("save", { text: "Buy tea" });
    const before = all(dir);
    const withClient = <A, E>(
      work: (
        client: Effect.Success<ReturnType<typeof Client.reads<RpcGroup.Rpcs<typeof reads>>>>,
      ) => Effect.Effect<A, E>,
    ) => p.run(Effect.scoped(Effect.flatMap(Client.reads(reads, p.p as any), work)));
    expect(await withClient((client) => client.words({ id: 1 }))).toEqual(["buy", "tea"]);
    const seen = await withClient((client) =>
      client
        .words({ id: 4 })
        .pipe(Effect.catchTag("NoNote", (no) => Effect.succeed([`no note ${no.id}`]))),
    );
    expect(seen).toEqual(["no note 4"]);
    const exit = await withClient((client) => Effect.exit(client.words({ id: 4 })));
    expect(failure(exit)[0]).toBeInstanceOf(NoNote);
    // The same read twice: nothing on record either time.
    expect(all(dir)).toBe(before);
    await p.stop();
  });

  it("through the wire form: the error fits its declared schema as JSON and comes back as its class", () => {
    const rpc = reads.requests.get("words")! as any;
    const codec = Schema.toCodecJson(rpc.errorSchema) as any;
    const wire = Schema.encodeUnknownSync(codec)(new NoNote({ id: 3 }));
    expect(wire).toEqual({ _tag: "NoNote", id: 3 });
    expect(Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(wire)))).toBeInstanceOf(
      NoNote,
    );
  });
});

describe("the other way: the contract refuses `error:` on a read", () => {
  it("a read with `error:` does not compile, a read without does", () => {
    const fine = strict(RpcGroup.make(Rpc.make("count", { success: Schema.Int })));
    // @ts-expect-error a read cannot declare an error
    const bad = strict(RpcGroup.make(Rpc.make("words", { success: Schema.Int, error: NoNote })));
    expect([fine.requests.size, bad.requests.size]).toEqual([1, 1]);
  });
  it.fails("wanted and missing: plain `Program.make` refuses it with no helper", () => {
    // Candidate 2 takes this today. With the three-line type inside `make`, this line would be a compile error.
    const made = Plain.make("p", {
      inputs: RpcGroup.make(Rpc.make("noop", { success: Schema.Int })),
      reads: RpcGroup.make(Rpc.make("words", { success: Schema.Int, error: NoNote })),
    });
    expect(made.declaration.reads).toBeUndefined();
  });
});
