import { expect, it } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Apply from "alchemy/Apply";
import { Effect } from "effect";

import { type Installer, reportProvider, ReportStore } from "./custom.ts";

function fake() {
  const stores = new Map<string, string>();
  const writes: string[] = [];
  const installer: Installer = {
    read: (id) => Effect.sync(() => (stores.has(id) ? { id } : undefined)),
    ensure: (id, props) =>
      Effect.sync(() => {
        writes.push("ensure");
        stores.set(id, props.description);
        return { id };
      }),
    remove: (id, stored) =>
      Effect.sync(() => {
        expect(id).toBe(stored);
        writes.push("remove");
        stores.delete(id);
      }),
  };
  const providers = reportProvider(installer);
  const state = Alchemy.inMemoryState();
  function run(description?: string, retain = true, duplicate?: string) {
    const definition = Effect.gen(function* () {
      if (description !== undefined) {
        const store = ReportStore("Reports", { description });
        yield* retain ? store.pipe(Alchemy.RemovalPolicy.retain()) : store;
        if (duplicate !== undefined) yield* ReportStore("Reports", { description: duplicate });
      }
      return { name: "Example" };
    });
    return Effect.gen(function* () {
      const stack = yield* Alchemy.Stack("Example", { providers, state }, definition);
      const before = writes.length;
      const plan = yield* Alchemy.Plan.make(stack).pipe(Effect.provideContext(stack.services));
      expect(writes.length).toBe(before);
      const actions = Object.values(plan.resources).map((resource) => resource.action);
      yield* Apply.apply(plan).pipe(Effect.provideContext(stack.services));
      return { actions, dropped: Object.keys(plan.deletions).length };
    }).pipe(
      Effect.provideService(Alchemy.Stage, "test"),
      Effect.provideService(Alchemy.AlchemyContext, {
        dotAlchemy: ".alchemy",
        adopt: false,
        dev: false,
      }),
      Effect.scoped,
    );
  }
  return { run, stores, writes };
}

it.effect("Replanning unchanged input gives a no-op and an edit updates the original store", () =>
  Effect.gen(function* () {
    const { run, stores, writes } = fake();
    expect((yield* run("Build reports")).actions).toEqual(["create"]);
    expect(writes).toEqual(["ensure"]);
    expect((yield* run("Build reports")).actions).toEqual(["noop"]);
    expect(writes).toEqual(["ensure"]);
    const [id] = stores.keys();
    expect((yield* run("Updated reports")).actions).toEqual(["update"]);
    expect(stores.get(id!)).toBe("Updated reports");
    expect(stores.size).toBe(1);
  }),
);

it.effect("Two different descriptions under the same key silently keep the first", () =>
  Effect.gen(function* () {
    const { run, stores } = fake();
    expect((yield* run("First", true, "Second")).actions).toEqual(["create"]);
    expect([...stores.values()]).toEqual(["First"]);
  }),
);

it.effect("A normal omission deletes the store, retaining only forgets it", () =>
  Effect.gen(function* () {
    for (const retain of [false, true]) {
      const { run, stores, writes } = fake();
      yield* run("Reports", retain);
      const drop = yield* run();
      expect(drop.dropped).toBe(1);
      expect(stores.size).toBe(retain ? 1 : 0);
      expect(writes).toEqual(retain ? ["ensure"] : ["ensure", "remove"]);
      expect((yield* run()).dropped).toBe(0);
      expect((yield* run("Reports", retain)).actions).toEqual(["create"]);
      expect(stores.size).toBe(retain ? 2 : 1);
    }
  }),
);

it.effect("A no-op for the provider can change what a later omission does", () =>
  Effect.gen(function* () {
    for (const retain of [false, true]) {
      const { run, stores } = fake();
      yield* run("Reports", !retain);
      expect((yield* run("Reports", retain)).actions).toEqual(["noop"]);
      yield* run();
      expect(stores.size).toBe(retain ? 1 : 0);
    }
  }),
);

it.effect("An unchanged plan alone does not prove the backing store is still present", () =>
  Effect.gen(function* () {
    const { run, stores, writes } = fake();
    yield* run("Reports");
    stores.clear();
    expect((yield* run("Reports")).actions).toEqual(["noop"]);
    expect(stores.size).toBe(0);
    expect(writes).toEqual(["ensure"]);
  }),
);
