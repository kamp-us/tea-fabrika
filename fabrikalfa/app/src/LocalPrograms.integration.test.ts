// AC5 and the rest of T2 of ticket 4192, whole: push, build, queue and merge with the project's real programs in three real processes. A
// test types a person's lines in the project and reads what the hosts then hold. It carries nothing from one host to another.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Read } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { ChangeHosts } from "@kalfa/os";
import { Context, Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { law, repository, scene, until } from "./LocalHosts.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { BRANCH, type Mode, Seen } from "./LocalPrograms.process.test-support.ts";

const whole = Effect.gen(function* () {
  const s = yield* scene;
  const root = s.place.settings;
  const file = (name: string) => root + "/" + name;
  yield* s.child("builds");
  const queue = yield* s.child("queue");
  // Only to read what the hosts hold.
  const { host } = Context.get(yield* s.ready, ChangeHosts);
  const project = (mode: typeof Mode.Type) =>
    ChildProcess.make(
      process.execPath,
      [
        import.meta.dirname + "/LocalPrograms.process.test-support.ts",
        mode,
        root,
        Schema.encodeSync(Schema.fromJsonString(Place))(s.place),
        s.base,
      ],
      { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
    );
  const textOf = (name: string) =>
    existsSync(file(name)) ? readFileSync(file(name), "utf8") : undefined;
  const wrote = (name: string) =>
    until(
      name,
      Effect.suspend(() => {
        const error = textOf("error");
        return error === undefined ? Effect.succeed(textOf(name)) : Effect.die(error);
      }),
      (text) => text !== undefined,
      // A whole process starts and works before this.
      40,
    ).pipe(Effect.map(String));
  const seen = (mode: typeof Mode.Type) =>
    Effect.map(wrote(mode + ".json"), Schema.decodeUnknownSync(Seen));
  const checks = (commit: string) =>
    Effect.map(host.get(Read.Read.checks(repository, CommitId.make(commit))), ({ checks }) =>
      Object.fromEntries(checks.map(({ name, state }): [string, string] => [name, state])),
    );
  return { ...s, queue, project, wrote, seen, checks, go: () => writeFileSync(file("go"), "") };
});

// Plant: install `deliver` without the rows that let it queue.
it.live(
  "AC5: a pushed change is built, queued and merged with the project killed after it was queued, and its delivery is told once",
  () =>
    law(
      Effect.gen(function* () {
        const { base, queue, child, project, wrote, seen, checks, go, bare } = yield* whole;
        const asking = yield* project("green");
        const commit = yield* wrote("built");
        yield* until("the checks", checks(commit), ({ tests }) => tests === "Passed");
        // The project is to die between the entry and the merge, so nobody merges yet.
        yield* queue.kill();
        go();
        const asked = yield* seen("green");
        expect(asked.built).toMatchObject({ name: "passed", data: { commit } });
        expect(asked.shown).toMatchObject({ look: { _tag: "queued", commit } });
        yield* asking.kill({ killSignal: "SIGKILL" });
        expect(bare("rev-parse", "main")).toBe(base);

        yield* child("queue");
        const merged = yield* until(
          "the merge",
          Effect.sync(() => bare("rev-parse", "main")),
          (head) => head !== base,
        );
        expect(bare("rev-list", "--parents", "-1", "main")).toBe([merged, base, commit].join(" "));
        yield* project("back");
        const told = yield* seen("back");
        expect(told.events).toMatchObject([
          { _tag: "event", name: "landed", data: { commit: merged } },
        ]);
        expect(told.events).toHaveLength(1);
        expect(told.shown).toMatchObject({ look: { _tag: "landed", commit: merged } });
        expect(bare("rev-parse", "main")).toBe(merged);
      }),
    ),
);

// Plant: copy a failed job as passed.
it.live(
  "T2 whole: no line to the running programs makes a failed build's check pass or queues its commit",
  () =>
    law(
      Effect.gen(function* () {
        const { base, project, wrote, seen, checks, go, bare } = yield* whole;
        yield* project("red");
        const commit = yield* wrote("built");
        const red = { lint: "Passed", tests: "Failed" };
        yield* until("the checks", checks(commit), ({ tests }) => tests === "Failed");
        go();
        const asked = yield* seen("red");
        expect(asked.built).toMatchObject({ name: "failed" });
        expect(asked.shown).toMatchObject({
          look: { _tag: "waiting", missing: [{ _tag: "checks", names: ["tests"] }] },
        });
        yield* Effect.sleep("500 millis");
        expect(yield* checks(commit)).toEqual(red);
        expect(bare("rev-parse", "main")).toBe(base);
        expect(bare("rev-parse", BRANCH)).toBe(commit);
      }),
    ),
);
