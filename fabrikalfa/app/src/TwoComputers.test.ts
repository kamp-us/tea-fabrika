// The laws of the check on two real computers that need no computer (ticket 4739). What a law expects comes from what it drew, never from the check.
import { createHash } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { CommitId } from "@kalfa/git/CommitId";
import { readAccess } from "@kalfa/os/command";
import { runsFor } from "@kalfa/quality/vitest";
import { answers } from "@kampus/etc/settings";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import * as fc from "fast-check";

import { leftOut } from "./LeftOut.test-support.ts";
import { ciSettings, paying } from "./Programs.ts";
import { known, look, word } from "./TwoComputers.answer.test-support.ts";
import { projectFile, wronglyLeftOut } from "./TwoComputers.project.test-support.ts";
import { prompts } from "./TwoComputers.prompt.test-support.ts";
import {
  CheckStopped,
  inTurn,
  lastLine,
  masked,
  ProductWrong,
  type Result,
  resultOf,
  tellable,
} from "./TwoComputers.results.test-support.ts";
import { fault, isOurs, mayForce, type There } from "./TwoComputers.test-support.ts";

const runs = runsFor({ fast: 100, full: 2_000 });
const check = (property: fc.IProperty<any> | fc.IAsyncProperty<any>) =>
  fc.assert(property as fc.IAsyncProperty<any>, { numRuns: runs });
const words = fc.stringMatching(/^[a-z]{12}$/u);

// ---------------------------------------------------------------- what counts as an answer
const written = (by: string, sign: string, text: string) =>
  `13:45  ${by}${" ".repeat(Math.max(2, 9 - by.length))}${sign}  ${text}`;
interface Drawn {
  readonly answer: string;
}
type Other =
  | "an older answer"
  | "a status"
  | "work that goes on"
  | "work that was cut"
  | "a line of the program's own"
  | "the right words of another person"
  | "the right words and more"
  | "the right words inside others"
  | "the right words with no author";
/** The rows that a room can hold beside the answer. Each is one that somebody could take for it. */
const beside: Readonly<Record<Other, (drawn: Drawn) => string>> = {
  "an older answer": () => written("job", "·", "filed ticket 7"),
  "a status": () => written("to you", "·", "@scout received"),
  "work that goes on": () => written("job", "·", "running"),
  "work that was cut": () => written("job", "!", "did not finish"),
  "a line of the program's own": () => written("a", "·", "Your input 1-2 was answered."),
  "the right words of another person": ({ answer }: Drawn) => written("b", "#", answer),
  "the right words and more": ({ answer }: Drawn) => written("job", "·", answer + "0"),
  "the right words inside others": ({ answer }: Drawn) => written("job", "·", `not ${answer}`),
  "the right words with no author": ({ answer }: Drawn) => answer,
};
type Kind = Other | "the answer";
const kinds = fc.array(fc.constantFrom<Kind>("the answer", ...(Object.keys(beside) as Other[])), {
  maxLength: 6,
});

// Plants: look at the whole screen; drop the author; drop "below"; take the last row as the answer; read a typed line that is gone as an empty one.
it("J1 and J2: only a row by the one who answers, below the typed line, with exactly the answer, is an answer; when the typed line has scrolled away nobody can say", () =>
  check(
    fc.property(kinds, kinds, fc.nat(9), words, words, (above, below, cut, typed, answer) => {
      const row = (kind: Kind) =>
        kind === "the answer" ? written("job", "·", answer) : beside[kind]({ answer });
      const lines = [...above.map(row), written("a", "#", " " + typed), ...below.map(row)];
      const gone = Math.min(cut, lines.length);
      const screen = [...lines.slice(gone), "public>"].join("\n");
      const expected =
        gone > above.length ? "lost" : below.includes("the answer") ? "answered" : "no answer";
      expect(look(screen, { post: { by: "a", text: typed }, by: "job", answer })).toBe(expected);
    }),
  ));

/** A tmux whose tabs are a small shell and a small room, on a clock that moves only when the check waits. */
const stage = (options: {
  /** What a room shows before anybody types. */
  readonly shown?: readonly string[];
  /** What a typed line brings, by its text. */
  readonly answers?: (line: string) => readonly string[];
  /** How many times Ctrl-D is pressed in vain, for each tab in its turn. */
  readonly stuck?: readonly number[];
}) => {
  const tabs = new Map<
    string,
    { at: "shell" | "room"; rows: string[]; line: string; deaf: number }
  >();
  const typed: string[] = [];
  const opened: string[] = [];
  let now = 0;
  const answer = (out = "") => ({ status: 0, out });
  const tmux = async (...args: readonly string[]) => {
    const [command, ...rest] = args;
    // Any other command of tmux, such as one that ends a session, may send a signal.
    if (!["new-session", "has-session", "capture-pane", "send-keys"].includes(command!))
      throw new Error("not a way to type: " + command);
    if (command === "new-session") {
      const name = rest[rest.indexOf("-s") + 1]!;
      if (tabs.has(name)) return { status: 1, out: "duplicate session: " + name };
      const deaf = options.stuck?.[opened.push(name) - 1] ?? 0;
      tabs.set(name, { at: "shell", rows: [], line: "", deaf });
      return answer();
    }
    const name = rest[rest.indexOf("-t") + 1]!.replace(/^=/u, "");
    const tab = tabs.get(name);
    if (!tab) return { status: 1, out: "no such session" };
    if (command === "has-session") return answer();
    if (command === "capture-pane")
      return answer([...tab.rows, (tab.at === "shell" ? "$ " : "public> ") + tab.line].join("\n"));
    const key = rest.at(-1)!;
    if (rest.includes("-l")) tab.line += key;
    else if (key === "C-d" && tab.at === "room" && !tab.line && tab.deaf-- <= 0) tab.at = "shell";
    else if (key === "Enter") {
      const line = tab.line;
      tab.line = "";
      if (tab.at === "room") {
        typed.push(line);
        if (line.startsWith("# ")) tab.rows.push(written("a", "#", line.slice(1)));
        tab.rows.push(...(options.answers?.(line) ?? []));
      } else if (line === "exit") tabs.delete(name);
      else {
        tab.at = "room";
        tab.rows.push("$ " + line, ...(options.shown ?? []));
      }
    }
    return answer();
  };
  const made = prompts({
    tmux,
    shell: (who) => ({ home: "/" + who, command: "sh" }),
    clock: { now: () => now, nap: async (ms) => (now += ms) },
    wait: 60_000,
  });
  return { ...made, typed, tabs, opened };
};

// Plants: skip the look before Enter; look at the screen alone; look at the typed lines alone.
it("J3: when the answer was typed or shown before the question, the check stops and does not ask", () =>
  check(
    fc.asyncProperty(
      words,
      fc.constantFrom("nowhere", "in a line typed before", "in the question", "on the screen"),
      fc.constantFrom("a row", "the shell's own words"),
      async (answer, where, as) => {
        const shown = as === "a row" ? written("b", "·", `x ${answer} y`) : `x ${answer} y`;
        const question = where === "in the question" ? `ask ${answer} now` : "ask now";
        const { prompt, typed, tabs } = stage({
          shown: where === "on the screen" ? [shown] : [],
          answers: (line) => (line === question ? [written("job", "·", answer)] : []),
        });
        const asked = prompt("a", "/public", async (tab) => {
          await tab.say(where === "in a line typed before" ? `use ${answer}` : "use it");
          await tab.ask({ line: question, by: "job", answer });
        });
        const ended = await asked.then(
          () => "passed",
          (error: Error) => error.name,
        );
        expect([ended, typed.includes(question), tabs.size]).toEqual(
          where === "nowhere" ? ["passed", true, 0] : ["the check stopped", false, 0],
        );
      },
    ),
  ));
it("J3: a new word is never one that was used", () => {
  const all = Array.from({ length: 1_000 }, word);
  expect(new Set(all).size).toBe(all.length);
  expect(all.every((one) => /^[a-z]{12}$/u.test(one))).toBe(true);
  expect(known(all[0]!, all.slice(1), all.slice(1).join("\n"))).toBe(false);
});

// ---------------------------------------------------------------- the project file
const approval = (text: string) => ({
  revision: CommitId.make("c".repeat(40)),
  digest: createHash("sha256").update(text).digest("hex"),
});
/** Everything that reads the project's file before and while the project starts. */
const readers = (text: string) => {
  const disk = Layer.mergeAll(
    FileSystem.layerNoop({
      readFileString: (path) => Effect.succeed(path === "/p/.kalfa/kalfa.toml" ? text : ""),
    }),
    Path.layer,
    // No variable of the person who runs this law.
    ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
  );
  const options = { version: "0.0.0", repo: "/p" };
  return [
    readAccess({ text, ...approval(text) }),
    ciSettings.pipe(Effect.provide(SettingGroup.layer(ciSettings, options))),
    paying.pipe(Effect.provide(SettingGroup.layer(paying, options))),
    answers(options),
  ].map((read) =>
    Effect.runPromise(
      Effect.match(read as Effect.Effect<unknown, Error>, {
        onFailure: (error) => String((error as { reason?: string }).reason ?? "") + error.message,
        onSuccess: () => undefined,
      }).pipe(Effect.provide(disk)),
    ),
  );
};
const refusals = async (text: string) =>
  (await Promise.all(readers(text))).filter((why) => why !== undefined);

// Plants: add a required setting to `ciSettings`; rename `use` in a room of AccessFile.ts.
it("F1: every reader of the product takes the project file of the check as it is", async () => {
  expect(await refusals(projectFile)).toEqual([]);
});
/** Rows that no reader asks for, each with why it is there. */
const chosen = new Map([
  ["[[access.rooms]]", "a room of a's own: b is refused there, and a's ticket is in it"],
]);
// Plants: copy a row that has a default into the file; let a room of AccessFile.ts leave out `use`.
it("F2: without any one row a reader refuses at the setting that lost it, and names a room's row; the others are on a short list", async () => {
  const rows = projectFile.split("\n").filter(Boolean);
  let table = "";
  for (const [at, row] of rows.entries()) {
    const heads = row.startsWith("[");
    if (heads) table = row.replaceAll(/[[\]]/gu, "");
    if (chosen.has(row)) continue;
    // A table leaves with all its rows.
    const after = rows.findIndex((other, n) => n > at && other.startsWith("["));
    const end = heads ? (after < 0 ? rows.length : after) : at + 1;
    const said = (
      await refusals([...rows.slice(0, at), ...rows.slice(end)].join("\n") + "\n")
    ).join("\n");
    // The product names the whole setting for a row that is not in a room.
    expect(said, row).toContain(table.startsWith("access") ? "access" : table);
    if (table === "access.rooms" && !heads) expect(said, row).toContain(row.split(" ")[0]);
  }
  expect(rows.filter((row) => chosen.has(row))).toHaveLength(chosen.size);
});

// Plants: take any such line as normal; look only at the program; look at the first one alone.
it("F3: a script that the project left out is normal only if it is on the list, for the reason there", () =>
  check(
    fc.property(
      fc.array(
        fc.record({
          state: fc.constantFrom("unloaded", "room", "program"),
          program: fc.constantFrom(
            ...leftOut.map(({ program }) => program),
            "/packs/fabrika/tickets/file_ticket",
          ),
          reason: fc.constantFrom(leftOut[0]!.reason, "One of its lines has a fault."),
        }),
        { maxLength: 8 },
      ),
      (said) => {
        const lines = said.map((one) => JSON.stringify(one));
        const wrong = said.filter(
          ({ state, program, reason }) =>
            state === "unloaded" &&
            (program.endsWith("file_ticket") || reason === "One of its lines has a fault."),
        );
        expect(wronglyLeftOut(["48195", ...lines, '{"state":"ready"}'])).toEqual(
          wrong.map((one) => JSON.stringify(one)),
        );
      },
    ),
  ));

// ---------------------------------------------------------------- safety
const made = { run: "run-0123abcd", mark: "one", real: "/data/x/run-0123abcd" };
// Plants: look only at the mark; look only at the path; take a link.
it("S2: a run uses a folder only if it is the one that it made", () =>
  check(
    fc.property(
      fc.constantFrom("nothing", "link", "file", "folder"),
      fc.constantFrom("one", "two", "", undefined),
      fc.constantFrom(made.real, "/data/y/run-0123abcd"),
      (kind, mark, real) => {
        const there: There =
          kind === "folder" ? { kind, real, ...(mark !== undefined && { mark }) } : { kind };
        expect(isOurs(there, made)).toBe(
          kind === "folder" && mark === "one" && real === "/data/x/run-0123abcd",
        );
      },
    ),
  ));
// Plants: drop any one of the four.
it("S3: of the 16 mixes of the four needs, a force stop goes on with all four alone", () => {
  const mixes = Array.from({ length: 16 }, (_, n) => ({
    named: !!(n & 1),
    started: !!(n & 2),
    holds: !!(n & 4),
    apart: !!(n & 8),
  }));
  expect(mixes.filter(mayForce)).toEqual([
    { named: true, started: true, holds: true, apart: true },
  ]);
});
const names = {
  "project computer": ["studio"],
  name: ["Big-Mac.local", "Big-Mac"],
  address: ["192.168.7.20"],
  account: ["mary"],
  home: ["/homes/mary"],
};
// Plants: mask only the first one; mask the shortest first; mind upper and lower case.
it("S6: a told text holds no name of a real computer or person, also inside an error", () =>
  check(
    fc.property(
      fc.array(
        fc.tuple(
          fc.constantFrom(...Object.values(names).flat()),
          fc.constantFrom("", " ", "/", "wss://", '{"at":"', "\n", "@"),
          fc.constantFrom("as it is", "in small letters"),
        ),
        { minLength: 1, maxLength: 6 },
      ),
      fc.constantFrom("a text", "an error of the product", "any other error"),
      (parts, as) => {
        const text = parts
          .map(([name, before, how]) => before + (how === "as it is" ? name : name.toLowerCase()))
          .join("");
        const error =
          as === "an error of the product" ? new ProductWrong(text) : new TypeError(text);
        const told = as === "a text" ? masked(text, names) : tellable(error, names).message;
        // The labels are words of the check's own.
        const rest = told.replaceAll(/<(?:project computer|name|address|account|home)>/gu, "");
        for (const name of Object.values(names).flat())
          expect(rest.toLowerCase()).not.toContain(name.toLowerCase());
        if (as !== "a text")
          expect(tellable(error, names).name).toBe(
            as === "an error of the product" ? "the product is wrong" : "the check stopped",
          );
      },
    ),
  ));

// ---------------------------------------------------------------- prompts and results
// Plants: tell it and go on; use one tab name twice.
it("P1: a prompt that does not close stops the run, and no later step starts", () =>
  check(
    fc.asyncProperty(fc.array(fc.nat(5), { minLength: 1, maxLength: 5 }), async (stuck) => {
      const { prompt, typed, tabs, opened } = stage({ stuck });
      const step = inTurn();
      const results: string[] = [];
      for (const n of stuck.keys())
        results.push(
          await step(() => prompt("a", "/public", (tab) => tab.say("step " + n))).then(
            () => "passed",
            (error: Error) => error.name,
          ),
        );
      // Three times Ctrl-D is all that a tab gets.
      const last = stuck.findIndex((times) => times >= 3);
      const started = last < 0 ? stuck.length : last + 1;
      expect(results).toEqual(
        stuck.map((_, n) =>
          n >= started ? "not run" : n === last ? "the check stopped" : "passed",
        ),
      );
      expect(typed).toEqual(Array.from({ length: started }, (_, n) => "step " + n));
      expect(tabs.size).toBe(last < 0 ? 0 : 1);
      expect(new Set(opened).size).toBe(started);
    }),
  ));
it("P1: a prompt that stays open says more than a wrong answer in it", async () => {
  const { prompt } = stage({ stuck: [9] });
  const ended = prompt("a", "/public", async () => {
    throw new ProductWrong("no answer");
  });
  await expect(ended).rejects.toMatchObject({
    name: "the check stopped",
    message: expect.stringContaining("no answer"),
  });
});

// Plants: one kind of error for both; read ssh's own code as one of kalfa.
it("R1: a lost ssh, a missing program and a refused folder are faults of the check, and only kalfa's own end is one of the product", () =>
  check(
    fc.property(
      fc.oneof(
        fc.integer({ min: 1, max: 255 }),
        fc.constantFrom(97, 126, 127, 255, "ENOENT", "EACCES", "SIGHUP"),
      ),
      fc.boolean(),
      fc.boolean(),
      (code, far, kalfa) => {
        const cannot =
          typeof code === "string" || [97, 126, 127].includes(code) || (far && code === 255);
        const { name } = fault("It", { code, far, kalfa, said: "" });
        expect(name).toBe(kalfa && !cannot ? "the product is wrong" : "the check stopped");
        expect(resultOf(name)).toBe(name);
      },
    ),
  ));
it("R1: an error that nobody thought of is one of the check", () => {
  for (const name of [undefined, "Error", "AssertionError", "TypeError"])
    expect(resultOf(name)).toBe("the check stopped");
  expect(new CheckStopped("x").name).toBe("the check stopped");
});
// Plant: count only failures.
it("R2: the last line counts every step, and says so when one did not run", () =>
  check(
    fc.property(
      fc.array(
        fc.constantFrom<Result>("passed", "the product is wrong", "the check stopped", "not run"),
        { maxLength: 12 },
      ),
      (results) => {
        const count = (one: Result) => results.filter((result) => result === one).length;
        const stopped = count("the check stopped");
        expect(lastLine("abc", results)).toBe(
          `installed check · abc · ${count("passed")} passed · ${count("the product is wrong")} wrong · ${count("not run")} not run · the check ${stopped ? `stopped in ${stopped}` : "did not stop"}`,
        );
      },
    ),
  ));
