// V5, V10, V13 and V15 of ticket 3842, whole: a job pushes a commit, has it built and asks for a review. The project is a real process over real
// Git, the project's own file and the code host's own files. Only the reviewer is a stand-in, so nothing here costs money.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Read } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { ChangeHosts } from "@kalfa/os";
import { Context, Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { law, repository, scene, until } from "./LocalHosts.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { Life } from "./Reviews.process.test-support.ts";

const yes = { _tag: "approved" };
const no = { _tag: "changes", notes: ["Say which tea."] };
const NOTES = "1 note\n\n## Note\n\nSay which tea.";

/** One project whose first life pushes a commit and asks for a review of it. */
const starting = Effect.fnUntraced(function* (first: Omit<typeof Life.Type, "first">) {
  const s = yield* scene;
  const root = s.place.settings;
  const file = (name: string) => root + "/" + name;
  yield* s.child("builds");
  yield* s.child("queue");
  const { host } = Context.get(yield* s.ready, ChangeHosts);
  const sees = (name: string) =>
    existsSync(file(name)) ? readFileSync(file(name), "utf8") : undefined;
  /** The file appears whole. */
  const put = (name: string, text: string) => {
    writeFileSync(file(name + ".part"), text);
    renameSync(file(name + ".part"), file(name));
  };
  const wrote = (name: string) =>
    until(
      name,
      Effect.suspend(() => {
        const error = sees("error");
        return error === undefined ? Effect.succeed(sees(name)) : Effect.die(error);
      }),
      (text) => text !== undefined,
      60,
    ).pipe(Effect.map(String));
  const life = (how: typeof Life.Type) =>
    ChildProcess.make(
      process.execPath,
      [
        import.meta.dirname + "/Reviews.process.test-support.ts",
        root,
        Schema.encodeSync(Schema.fromJsonString(Place))(s.place),
        s.base,
        Schema.encodeSync(Life)(how),
      ],
      { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
    );
  /** The commit of the job's push. */
  const pushed = (n: number) =>
    Effect.map(wrote("pushed" + n), (text) => CommitId.make(JSON.parse(text)));
  const says = (turn: number, said: Schema.Json) => put("says-turn-" + turn, JSON.stringify(said));
  /** What the job's reviewer said, once there are so many answers and time for one too many. */
  const answers = Effect.fnUntraced(function* (count: number) {
    const all = Effect.map(wrote("events"), (text) =>
      (JSON.parse(text) as { name: string; data: Schema.Json }[])
        .filter(({ name }) => ["approved", "changes", "stuck"].includes(name))
        .map(({ name, data }) => ({ name, data })),
    );
    yield* until("answer " + count, all, (found) => found.length >= count, 60);
    yield* Effect.sleep("500 millis");
    return yield* all;
  });
  const lines = (name: string) => (sees(name) ?? "").split("\n").filter(Boolean);
  /** The checks named `review` that the code host has for a commit. */
  const checks = (commit: CommitId) =>
    Effect.map(host.get(Read.Read.checks(repository, commit)), (all) =>
      all.checks.filter(({ name }) => name === "review").map(({ state }) => state),
    );
  const one = yield* life({ first: true, ...first });
  /** The kind of each row that the project saved of its reviews, in order. */
  const kinds = Effect.map(wrote("rows"), (text) => JSON.parse(text) as string[]);
  return { life, first: one, pushed, says, answers, lines, checks, kinds, put };
});
const calm = { stop: "never", by: "scout", may: true, two: false } as const;

// Plants: save the request after the send; take a new reference after a restart.
for (const stop of ["take", "send", "sent", "verdict", "looked", "looked"] as const)
  it.live(
    `V10 a project that dies at "${stop}" comes back to the same request: one paid turn, one check, one answer`,
    () =>
      law(
        Effect.gen(function* () {
          const s = yield* starting({ ...calm, stop });
          s.says(1, no);
          // A second turn would get its answer too.
          s.says(2, no);
          const commit = yield* s.pushed(1);
          expect(yield* s.first.exitCode).toBe(0);
          yield* s.life({ first: false, ...calm });
          expect(yield* s.answers(1)).toEqual([
            { name: "changes", data: { commit, notes: NOTES } },
          ]);
          expect(s.lines("paid")).toEqual([commit]);
          expect(s.lines("issued")).toHaveLength(1);
          expect(yield* s.checks(commit)).toEqual(["Failed"]);
          s.put("stop", "");
        }),
      ),
    120_000,
  );

// Plant: ask for the first asker as the process that joined it.
for (const stop of ["never", "take"] as const)
  it.live(
    `V11 two \`review\` processes of one job ask about one commit while the money's yes cannot be had: one turn, and both hear its verdict${stop === "take" ? ", also when the project dies in between" : ""}`,
    () =>
      law(
        Effect.gen(function* () {
          const s = yield* starting({ ...calm, stop, two: true });
          s.says(1, yes);
          // A second turn would get its answer too.
          s.says(2, yes);
          const commit = yield* s.pushed(1);
          if (stop === "take") {
            expect(yield* s.first.exitCode).toBe(0);
            expect(s.lines("paid")).toEqual([]);
            yield* s.life({ first: false, ...calm, two: true });
          }
          const approved = { name: "approved", data: { commit } };
          expect(yield* s.answers(2)).toEqual([approved, approved]);
          expect(s.lines("issued")).toHaveLength(1);
          expect(s.lines("paid")).toEqual([commit]);
          expect(yield* s.checks(commit)).toEqual(["Passed"]);
          // The host is looked at before the post and after it.
          expect(yield* s.kinds).toEqual([
            "asked",
            "joined",
            "sent",
            "verdict",
            "looked",
            "looked",
          ]);
          s.put("stop", "");
        }),
      ),
    120_000,
  );

// Plant: leave the authors out.
it.live(
  "V5 the agent that built the commit is refused, with nothing paid and nothing published",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* starting({ ...calm, by: "forge" });
        s.says(1, yes);
        const commit = yield* s.pushed(1);
        expect(yield* s.answers(1)).toEqual([
          {
            name: "stuck",
            data: {
              why: "the reviewer worked on this ticket's code, so another agent has to review it",
            },
          },
        ]);
        expect([s.lines("issued"), s.lines("paid"), yield* s.checks(commit)]).toEqual([[], [], []]);
        s.put("stop", "");
      }),
    ),
  120_000,
);

// Plant: check the right only at the post.
it.live(
  "V13 a project whose file gives `review` no right pays nothing and publishes nothing",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* starting({ ...calm, may: false });
        s.says(1, yes);
        const commit = yield* s.pushed(1);
        expect(yield* s.answers(1)).toEqual([
          { name: "stuck", data: { why: "the verdict could not be published" } },
        ]);
        expect([s.lines("paid"), yield* s.checks(commit)]).toEqual([[], []]);
        s.put("stop", "");
      }),
    ),
  120_000,
);

// Plant: take the change's newest verdict.
it.live(
  "V15 a commit pushed during the turn gets a verdict of its own, and each answer names the commit it was asked about",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* starting(calm);
        const one = yield* s.pushed(1);
        yield* until(
          "the turn",
          Effect.sync(() => s.lines("paid")),
          (all) => all.length > 0,
          60,
        );
        s.put("next", "");
        const two = yield* s.pushed(2);
        s.says(2, yes);
        s.says(1, no);
        expect(yield* s.answers(2)).toEqual([
          { name: "changes", data: { commit: one, notes: NOTES } },
          { name: "approved", data: { commit: two } },
        ]);
        expect(s.lines("paid")).toEqual([one, two]);
        expect([yield* s.checks(one), yield* s.checks(two)]).toEqual([["Failed"], ["Passed"]]);
        s.put("stop", "");
      }),
    ),
  120_000,
);
