/**
 * What a caller of upstream's typed client gets when a question, or an input, ends in each wrong way, on the three
 * wirings. `HIDDEN` stands for what must not leave the host, and `sent` is every body that left the door.
 */
import { inspect } from "node:util";

import { Effect, Logger } from "effect";
import { describe, expect, it } from "vitest";

import { Process } from "../../../../candidates/joined/kalfa/index.ts";
import { folder, rows } from "../../test/kit.ts";
import { MessageId } from "../door-rpc/serve.ts";
import { start, told } from "./client.ts";
import { type Way, type Wiring, wirings } from "./program.ts";
import { Hidden, serve as mended } from "./serve.ts";

const all = Object.keys(wirings) as ReadonlyArray<Wiring>;
type App = Awaited<ReturnType<typeof start>>;
const ask = async (app: App, way: typeof Way.Type) =>
  told(await app.call((client) => client["read:ask"]({ way })));
const put = async (app: App, way: typeof Way.Type, id?: string) =>
  told(
    await app.call((client) =>
      client.put({ way }, id === undefined ? {} : { headers: { [MessageId]: id } }),
    ),
  );
const count = async (app: App) => told(await app.call((client) => client["read:count"]()));
const missing = { fails: "Missing", _tag: "Missing", id: 7 };
const refused = 'Expected number\n  at ["value"]["a"]';
const last = (app: App) => app.sent.at(-1)!;

describe("upstream's door as it is, on each wiring", () => {
  it.each(all)(
    "%s, control: right answers, a date too, for a question and an input",
    async (wiring) => {
      const app = await start(folder(), wiring);
      expect(await ask(app, "right")).toEqual({ answer: { a: 1 } });
      expect(await put(app, "right")).toEqual({ answer: { a: 1 } });
      expect(told(await app.call((client) => client["read:day"]()))).toEqual({
        answer: new Date(0),
      });
      expect(await count(app)).toEqual({ answer: 1 });
    },
  );
  it.each(all)(
    "%s: a declared failure is its class, and `catchTag` compiles and catches it",
    async (wiring) => {
      const app = await start(folder(), wiring);
      expect(await ask(app, "fails")).toEqual(missing);
      expect(await put(app, "fails")).toEqual(missing);
      const id = await app.call((client) =>
        client["read:ask"]({ way: "fails" }).pipe(
          Effect.map(({ a }) => a),
          Effect.catchTag("Missing", (error) => Effect.succeed(error.id)),
        ),
      );
      expect(told(id)).toEqual({ answer: 7 });
    },
  );
  it.each(all)(
    "%s: one field too many does not leave the door, in an answer or in a failure",
    async (wiring) => {
      const app = await start(folder(), wiring);
      for (const way of [ask, put]) {
        expect(await way(app, "more")).toEqual({ answer: { a: 1 } });
        expect(await way(app, "failsMore")).toEqual(missing);
      }
      // An answer of a question that declares none.
      expect(told(await app.call((client) => client["read:nothing"]()))).toEqual({
        answer: undefined,
      });
      expect(app.sent.join()).not.toContain("HIDDEN");
    },
  );
  it.each(all)(
    "%s: a wrong type and an undeclared failure of a question are refused, without the value",
    async (wiring) => {
      const app = await start(folder(), wiring);
      const [wrong, undeclared] = [await ask(app, "wrong"), await ask(app, "undeclared")] as any[];
      if (wiring === "checked") {
        expect(wrong).toEqual({ dies: 'Expected number\n  at ["a"]' });
        expect(undeclared).toEqual({ dies: "Expected Missing" });
      } else {
        expect(wrong).toEqual({ dies: `Failed to encode response for RPC "read:ask": ${refused}` });
        expect(undeclared.dies).toContain('Failed to encode response for RPC "read:ask": Expected');
      }
      expect(app.sent.join()).not.toContain("HIDDEN");
      expect(await ask(app, "right")).toEqual({ answer: { a: 1 } });
    },
  );
  it.each(all)("%s: the bug's text goes out, for a question and for an input", async (wiring) => {
    const app = await start(folder(), wiring);
    expect(await ask(app, "bug")).toEqual({ dies: "a bug that says HIDDEN" });
    expect(await put(app, "bug")).toMatchObject({
      fails: "Unanswerable",
      problem: "died: a bug that says HIDDEN",
    });
    expect(await put(app, "wrong")).toMatchObject({ fails: "Unanswerable", kept: false });
    expect(await count(app)).toEqual({ answer: 0 });
  });
  it("counterexample: a question that fails with one of the process's own errors is refused by the checked wiring alone", async () => {
    for (const wiring of all) {
      const app = await start(folder(), wiring);
      expect(await ask(app, "lookalike")).toEqual(
        wiring === "checked"
          ? { dies: "Expected Missing" }
          : { fails: "StepRefused", _tag: "StepRefused", reason: "HIDDEN" },
      );
    }
  });
  it("counterexample: a caller in the same process has no door, so only the checked wiring cuts and refuses", async () => {
    for (const wiring of all) {
      const app = await start(folder(), wiring);
      const view = async (way: string) =>
        told(await app.run(Effect.exit(app.p.view("read:ask", { way }))));
      const checked = wiring === "checked";
      expect(await view("more")).toEqual({
        answer: checked ? { a: 1 } : { a: 1, extra: "HIDDEN" },
      });
      expect(await view("wrong")).toEqual(
        checked ? { dies: 'Expected number\n  at ["a"]' } : { answer: { a: "HIDDEN" } },
      );
    }
  });
});

describe("again and after a reopen", () => {
  it.each(all)("%s: the same id again and a reopen give the same ends", async (wiring) => {
    const dir = folder();
    let app = await start(dir, wiring);
    const inputs = ["right", "fails", "more", "wrong", "bug"] as const;
    const questions = [...inputs, "undeclared"] as const;
    const round = async () => {
      const ends: Array<unknown> = [];
      for (const way of inputs) ends.push(await put(app, way, way));
      for (const way of questions) ends.push(await ask(app, way));
      return [...ends, await count(app)];
    };
    const first = await round();
    expect(await round()).toEqual(first);
    await app.kill();
    app = await start(dir, wiring);
    expect(await round()).toEqual(first);
    expect(first.at(-1)).toEqual({ answer: 2 });
  });
  it("an input that fails with what it did not declare stops the process for every caller, and a question does not", async () => {
    const dir = folder();
    let app = await start(dir, "checked");
    await ask(app, "undeclared");
    expect(await count(app)).toEqual({ answer: 0 });
    expect(await put(app, "undeclared", "poison")).toMatchObject({ fails: "Stopped" });
    expect(await count(app)).toMatchObject({ fails: "Stopped" });
    await app.kill();
    // The message is saved, so the next copy meets it again.
    app = await start(dir, "checked");
    expect(await put(app, "right")).toMatchObject({ fails: "Stopped" });
    expect(await count(app)).toMatchObject({ fails: "Stopped" });
  });
});

describe("the door that keeps a bug's text at home", () => {
  it.each(all)("%s: the bug's text stays, and all else is as it was", async (wiring) => {
    const dir = folder();
    const app = await start(dir, wiring, mended);
    expect(await ask(app, "bug")).toEqual({ dies: Hidden });
    expect(await put(app, "bug", "b")).toEqual({
      fails: "Unanswerable",
      _tag: "Unanswerable",
      input: "put",
      problem: Hidden,
      kept: false,
    });
    expect(await put(app, "bug", "b")).toMatchObject({ problem: Hidden });
    expect(await ask(app, "right")).toEqual({ answer: { a: 1 } });
    expect(await put(app, "right", "r")).toEqual({ answer: { a: 1 } });
    expect(await ask(app, "fails")).toEqual(missing);
    expect(await put(app, "fails")).toEqual(missing);
    expect(await ask(app, "more")).toEqual({ answer: { a: 1 } });
    // What helps a caller is still told: a payload that does not fit, and an id that was used before.
    const post = async (payload: unknown, id: string) => {
      const request = { _tag: "Request", id: 0, tag: "put", payload, headers: [[MessageId, id]] };
      const body = JSON.stringify(request);
      return (await app.handler(new Request("http://door/", { method: "POST", body }))).text();
    };
    expect(await post({ way: 1 }, "n")).toContain("Expected");
    expect(await post({ way: "fails" }, "r")).toContain("sent before with another content");
    expect(app.sent.join()).not.toContain("HIDDEN");
    // The record keeps the text for the host.
    expect(JSON.stringify(rows(dir, "steps/p"))).toContain("a bug that says HIDDEN");
  });
  it("a stopped process says that it stopped, to an input and to a question, and not why", async () => {
    const app = await start(folder(), "plain", mended);
    await put(app, "undeclared");
    expect(last(app)).toContain(Hidden);
    expect(await count(app)).toMatchObject({ fails: "Stopped" });
    expect(last(app)).toContain(Hidden);
    expect(app.sent.join()).not.toContain("SchemaError");
  });
  it("the host's log has the bug whole", async () => {
    const lines: Array<string> = [];
    const logger = Logger.make(({ message }) => void lines.push(inspect(message)));
    const app = await start(folder(), "plain", ((group: any, process: any) =>
      Effect.provide(mended(group, process), Logger.layer([logger]))) as typeof mended);
    await ask(app, "bug");
    await put(app, "bug");
    expect(lines.filter((line) => line.includes("HIDDEN")).length).toBe(2);
  });
  it("counterexample that stands: the shape of a wrong answer is still told, on the wirings with no check", async () => {
    for (const wiring of all) {
      const app = await start(folder(), wiring, mended);
      expect(await ask(app, "wrong")).toEqual({
        dies:
          wiring === "checked"
            ? Hidden
            : `Failed to encode response for RPC "read:ask": ${refused}`,
      });
    }
  });
  it("the storage's own error keeps its text at home too", async () => {
    const broken = ((group: any, process: any) =>
      mended(group, {
        ...process,
        view: () => Effect.fail(new Process.Unavailable({ cause: new Error("disk HIDDEN") })),
      })) as typeof mended;
    const app = await start(folder(), "plain", broken);
    expect(await count(app)).toMatchObject({ fails: "Unavailable" });
    expect(last(app)).toContain(Hidden);
    expect(last(app)).not.toContain("HIDDEN");
  });
  it.each(["plain", "failing"] as const)(
    "%s, counterexample: the refusal of a wrong value names its key, and a key can be data",
    async (wiring) => {
      const app = await start(folder(), wiring, mended);
      await app.call((client) => client["read:byName"]());
      expect(last(app)).toContain('[\\"HIDDEN\\"]');
    },
  );
  it.fails("wanted: upstream's own refusal of an answer does not tell a key to the caller", async () => {
    const app = await start(folder(), "failing", mended);
    await app.call((client) => client["read:byName"]());
    expect(last(app)).not.toContain("HIDDEN");
  });
  it("the checked wiring names the key too on the old door, and tells nothing of it behind this one", async () => {
    const old = await start(folder(), "checked");
    await old.call((client) => client["read:byName"]());
    expect(last(old)).toContain("HIDDEN");
    const app = await start(folder(), "checked", mended);
    expect(told(await app.call((client) => client["read:byName"]()))).toEqual({ dies: Hidden });
  });
});
