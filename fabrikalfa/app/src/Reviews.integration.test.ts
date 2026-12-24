// V5, V10, V13 and V15 of ticket 3842, whole: a job pushes a commit, has it built and asks for a review. The project is a real process over real
// Git, the project's own file and the code host's own files, with two `review` processes in the job and the real reviewer between them and the
// agent. Only the agent is a stand-in, so nothing here costs money.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { Read } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { ChangeHosts } from "@kalfa/os";
import { Context, Effect, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { law, repository, scene, until } from "./LocalHosts.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { Life, turnId } from "./Reviews.process.test-support.ts";

const ended = (text: string) => ({ how: "ended", reason: "end_turn", text, whole: true });
const yes = ended("# Verdict: approved");
const no = ended("# Verdict: changes\n\n## Note\n\nSay which tea.");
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
  /** Reads a file of the project. What went wrong there ends the law in the project's own words. */
  const told = (name: string) =>
    Effect.suspend(() => {
      const error = sees("error");
      return error === undefined ? Effect.succeed(sees(name)) : Effect.die(error);
    });
  const wrote = (name: string) =>
    until(name, told(name), (text) => text !== undefined, 60).pipe(Effect.map(String));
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
  const says = (turn: number, said: Schema.Json) =>
    put("says-" + turnId(turn), JSON.stringify(said));
  const lines = (name: string) => (sees(name) ?? "").split("\n").filter(Boolean);
  /** What the job's reviewer said, once there are so many answers and time for one too many. */
  const answers = Effect.fnUntraced(function* (count: number) {
    const all = Effect.map(wrote("events"), (text) =>
      (JSON.parse(text) as { name: string; data: Schema.Json }[])
        .filter(({ name }) => ["approved", "changes", "stuck"].includes(name))
        .map(({ name, data }) => ({ name, data })),
    );
    yield* until("answer " + count, all, (found) => found.length >= count, 60);
    yield* Effect.sleep("500 millis");
    // What the agent's side would have refused, or could not have borne.
    expect(lines("faults")).toEqual([]);
    return yield* all;
  });
  /** The checks named `review` that the code host has for a commit. */
  const checks = (commit: CommitId) =>
    Effect.map(host.get(Read.Read.checks(repository, commit)), (all) =>
      all.checks
        .filter(({ name }) => name === "review")
        .map(({ state, summary }) => ({ state, summary })),
    );
  const states = (commit: CommitId) =>
    Effect.map(checks(commit), (all) => all.map(({ state }) => state));
  const one = yield* life({ first: true, ...first });
  /** Each row that the project saved of its reviews, in order. */
  const rows = Effect.map(
    wrote("rows"),
    (text) => JSON.parse(text) as { type: string; body: { [name: string]: Schema.Json } }[],
  );
  /** The code that the first life ended with. */
  const exit = Effect.tap(one.exitCode, () => told("error"));
  return { life, exit, wrote, pushed, says, answers, lines, checks, states, rows, put };
});
const calm = { stop: "never", by: "scout", may: true, second: "never" } as const;

// Plants: save the request after the send; take a new reference after a restart.
for (const stop of ["take", "send", "sent", "verdict", "looked"] as const)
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
          expect(yield* s.exit).toBe(0);
          yield* s.life({ first: false, ...calm });
          expect(yield* s.answers(1)).toEqual([
            { name: "changes", data: { commit, notes: NOTES } },
          ]);
          expect(s.lines("paid")).toEqual([commit]);
          expect(s.lines("issued")).toHaveLength(1);
          expect(yield* s.states(commit)).toEqual(["Failed"]);
          s.put("stop", "");
        }),
      ),
    120_000,
  );

const seconds = {
  "at once": "at the very same time",
  after: "one after the other's turn is saved,",
} as const;
// Plants: ask for the first asker as the process that joined it; send the prompt that was not saved too.
for (const [second, stop] of [
  ["at once", "never"],
  ["at once", "take"],
  ["after", "never"],
  ["after", "take"],
] as const)
  it.live(
    `V11 two \`review\` processes of one job ask about one commit ${seconds[second]} while the money's yes cannot be had: one turn, and both hear its verdict${stop === "take" ? ", also when the project dies in between" : ""}`,
    () =>
      law(
        Effect.gen(function* () {
          const s = yield* starting({ ...calm, stop, second });
          s.says(1, yes);
          // A second turn would get its answer too.
          s.says(2, yes);
          const commit = yield* s.pushed(1);
          if (stop === "take") {
            expect(yield* s.exit).toBe(0);
            expect(s.lines("paid")).toEqual([]);
            yield* s.life({ first: false, ...calm, second });
          }
          const approved = { name: "approved", data: { commit } };
          expect(yield* s.answers(2)).toEqual([approved, approved]);
          expect(s.lines("paid")).toEqual([commit]);
          expect(yield* s.states(commit)).toEqual(["Passed"]);
          const rows = yield* s.rows;
          // The host is looked at before the post and after it.
          expect(rows.map(({ type }) => type)).toEqual([
            "asked",
            "joined",
            "sent",
            "verdict",
            "looked",
            "looked",
          ]);
          // Two that ask at the very same time can each get a prompt, since that is free and comes before the row. The second one is harmless:
          // it has no row, so nobody ever asks for its money or sends it, not after a restart either.
          const issued = s
            .lines("issued")
            .map((line) => (JSON.parse(line) as { reference: string }).reference);
          expect(second === "after" ? [1] : [1, 2]).toContain(issued.length);
          const [asked, , sent] = rows;
          expect(issued).toContain(asked!.body["reference"]);
          expect(sent!.body["request"]).toBe(asked!.body["request"]);
          for (const name of ["money", "sent"])
            expect([...new Set(s.lines(name))], name).toEqual([asked!.body["reference"]]);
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
        expect([s.lines("issued"), s.lines("paid"), yield* s.states(commit)]).toEqual([[], [], []]);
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
        expect([s.lines("paid"), yield* s.states(commit)]).toEqual([[], []]);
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
        yield* s.wrote("paid");
        s.put("next", "");
        const two = yield* s.pushed(2);
        s.says(2, yes);
        s.says(1, no);
        expect(yield* s.answers(2)).toEqual([
          { name: "changes", data: { commit: one, notes: NOTES } },
          { name: "approved", data: { commit: two } },
        ]);
        expect(s.lines("paid")).toEqual([one, two]);
        expect([yield* s.states(one), yield* s.states(two)]).toEqual([["Failed"], ["Passed"]]);
        s.put("stop", "");
      }),
    ),
  120_000,
);

// Plants: give each commit a conversation of its own; skip the fill; let the second one that asks pay again.
it.live(
  "V12 whole: the reviewer that asked for changes reads the next commit in the same conversation, and two that ask about it at once share one turn",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* starting(calm);
        s.says(1, no);
        s.says(2, yes);
        // Both may ask for a prompt at once. The one that is not saved is never sent, whichever it is.
        s.says(3, yes);
        const one = yield* s.pushed(1);
        yield* s.answers(1);
        s.put("next", "both");
        const two = yield* s.pushed(2);
        const approved = { name: "approved", data: { commit: two } };
        expect(yield* s.answers(3)).toEqual([
          { name: "changes", data: { commit: one, notes: NOTES } },
          approved,
          approved,
        ]);
        // What each turn found in its folder, with nothing left there of the one before.
        expect(s.lines("paid")).toEqual([one, two]);
        const sessions = s.lines("issued").map((line) => JSON.parse(line).origin);
        expect(sessions.length).toBeGreaterThan(1);
        for (const session of sessions) expect(session).toEqual(sessions[0]);
        expect([yield* s.states(one), yield* s.states(two)]).toEqual([["Failed"], ["Passed"]]);
        s.put("stop", "");
      }),
    ),
  120_000,
);

// Plants: leave the line out of the check; tell the room too.
it.live(
  "V11 whole: an answer in another form is on the check with its first line, and the room hears only that it was unclear",
  () =>
    law(
      Effect.gen(function* () {
        const s = yield* starting(calm);
        s.says(1, ended("Looks fine to me.\n\n# Verdict: approved"));
        const commit = yield* s.pushed(1);
        expect(yield* s.answers(1)).toEqual([
          {
            name: "stuck",
            data: {
              why: "the reviewer's answer was not in the asked form, so nothing was judged",
            },
          },
        ]);
        const [check, ...more] = yield* s.checks(commit);
        expect(more).toEqual([]);
        expect(check?.state).toBe("Failed");
        expect(check?.summary).toContain("It began with: Looks fine to me.");
        s.put("stop", "");
      }),
    ),
  120_000,
);
