// R18, the runner class's constructor (ticket 2146): it refuses to start, naming why, for an object name that is no place, two programs of one
// name, a supervised program that got past the types, and settings that do not read, before it writes anything. The class runs in Node over the
// test-only stand-in of the platform's module, with a made-up object state that counts its writes; a good build reaches no Ledger at once.
import { Worker } from "node:worker_threads";

import { expect, it } from "@effect/vitest";
import { Effect, Schedule, Schema } from "effect";

import { Program } from "../index.ts";
import { RunnerObject } from "./index.ts";
import type { Thrown } from "./plain-node.test-support.ts";

const plain = Program.make("plain").pipe(Program.inputs(Schema.Finite, () => Effect.void));

const twin = Program.make("plain").pipe(Program.inputs(Schema.String, () => Effect.void));

const supervised = Program.supervise(plain, { restart: Schedule.recurs(1) });

/** A made-up object state named `name`: its writes are counted, and it has no Ledger behind it. */
const stateNamed = (name: string) => {
  const writes: Array<string> = [];
  const ctx = {
    id: { name },
    storage: {
      kv: {
        get: () => undefined,
        put: (key: string) => {
          writes.push(`put ${key}`);
        },
        delete: (key: string) => {
          writes.push(`delete ${key}`);

          return false;
        },
        list: () => [],
      },
      setAlarm: async () => {
        writes.push("setAlarm");
      },
      getAlarm: async () => null,
      deleteAlarm: async () => {
        writes.push("deleteAlarm");
      },
    },
  };

  return { ctx, writes };
};

/** A namespace no build may reach: a call to it throws. */
const nowhere = {
  getByName: () => {
    throw new Error("the build reached the Ledger");
  },
};

const ledger = () => ({ namespace: nowhere, name: "workspace" });

/** Builds an object of `Class` over a made-up state named `name`: what it threw, and what it wrote. */
const build = (Class: ReturnType<typeof RunnerObject>, name: string) => {
  const { ctx, writes } = stateNamed(name);

  try {
    new Class(ctx as never, {});

    return { thrown: undefined, writes };
  } catch (error) {
    return { thrown: error instanceof Error ? error.message : String(error), writes };
  }
};

// R18. Plant: check the programs and the settings on the first wake instead of in the constructor (the bad builds do not throw).
it("R18 scenario: the constructor throws, naming it, for a name that is no place, two programs of one name, a supervised program and settings that do not read, writing nothing; a good build throws nothing and reaches no Ledger", () => {
  // scenario: four fixed refusals, one per check, and one good build.
  const good = build(RunnerObject({ programs: [plain], ledger }), "place-a");

  expect(good, "a good build").toEqual({ thrown: undefined, writes: [] });

  const cases = [
    {
      what: "a name that is no place",
      made: build(RunnerObject({ programs: [plain], ledger }), "no place!"),
      says: "no place",
    },
    {
      what: "two programs of one name",
      made: build(RunnerObject({ programs: [plain, twin], ledger }), "place-a"),
      says: "two programs are named plain",
    },
    {
      what: "a supervised program",
      made: build(RunnerObject({ programs: [supervised as never], ledger }), "place-a"),
      says: "issues/3343",
    },
    {
      what: "settings that do not read",
      made: build(RunnerObject({ programs: [plain], ledger, settings: { batch: 0 } }), "place-a"),
      says: "settings do not read",
    },
  ];

  for (const { what, made, says } of cases) {
    expect(made.thrown, `${what} throws, naming it`).toContain(says);
    expect(made.writes, `${what} writes nothing`).toEqual([]);
  }
});

// Never called: the thread starts by URL and loads the entry itself, so this tells Vitest that a change to any file it loads must run R27.
void (() => import("./plain-node.test-support.ts"));

/** What the thread posted. A thread has Node's own loader, where Vitest has replaced it here. One that fails to load ends in its error. */
const plainNode = Effect.callback<Thrown, unknown>((resume) => {
  const thread = new Worker(new URL("./plain-node.test-support.ts", import.meta.url));

  thread.once("message", (message: Thrown) => resume(Effect.succeed(message)));
  thread.once("error", (cause) => resume(Effect.fail(cause)));
  thread.once("exit", (code) => resume(Effect.fail(new Error(`the thread exited with ${code}`))));

  return Effect.promise(() => thread.terminate());
});

// R27 (ticket 4096). Plant: import the platform's module statically in `internal/object.ts` (the thread does not load); a stand-in base whose constructor does
// nothing (the build goes on without the platform).
it.effect(
  "R27 scenario: in plain Node the entry point loads and an app's class of each runner is defined, and making an object throws an error whose cause is Node's refusal to load the platform's module",
  () =>
    // scenario: there is one module Node does not load; a drawn input says nothing more.
    Effect.gen(function* () {
      const thrown = yield* plainNode;

      for (const [kind, [says, ...causes]] of Object.entries(thrown)) {
        expect(says, `${kind} says where it runs`).toContain("a runner object runs only where");
        expect(causes.join("\n"), `${kind} keeps why the module did not load`).toContain(
          "protocol 'cloudflare:'",
        );
      }

      expect(Object.keys(thrown)).toEqual(["RunnerObject", "RegisteredRunnerObject"]);
    }),
);
