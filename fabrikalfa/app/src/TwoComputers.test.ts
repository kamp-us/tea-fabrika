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
import { ciSettings } from "./LocalPrograms.ts";
import { paying } from "./Programs.ts";
import { known, look, word } from "./TwoComputers.answer.test-support.ts";
import { insideOf } from "./TwoComputers.box.test-support.ts";
import { projectFile, type Saved, wronglyLeftOut } from "./TwoComputers.project.test-support.ts";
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
import { talk } from "./TwoComputers.steps.test-support.ts";
import { fault, isOurs, mayForce, type There, whyNot } from "./TwoComputers.test-support.ts";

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

/** A room that never shows its prompt, and one that the shell says something about. */
type Shut = "never" | { readonly said: string };
/** A tmux whose tabs are a small shell and a small room, on a clock that moves only when the check waits. */
const stage = (options: {
  /** What a room shows before anybody types. */
  readonly shown?: readonly string[];
  /** What a typed line brings, by its text. A post is seen by who typed it, if nothing else is said. */
  readonly answers?: (line: string, who: string, room: string) => readonly string[];
  /** What a person sees when they open a room, or how it does not open. */
  readonly opens?: (who: string, room: string) => readonly string[] | Shut;
  /** How many times Ctrl-D is pressed in vain, for each tab in its turn. */
  readonly stuck?: readonly number[];
}) => {
  const tabs = new Map<
    string,
    { at: "shell" | "room" | "never"; room: string; rows: string[]; line: string; deaf: number }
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
      tabs.set(name, { at: "shell", room: "", rows: [], line: "", deaf });
      return answer();
    }
    const name = rest[rest.indexOf("-t") + 1]!.replace(/^=/u, "");
    const who = name.split("-")[0]!;
    const tab = tabs.get(name);
    if (!tab) return { status: 1, out: "no such session" };
    if (command === "has-session") return answer();
    if (command === "capture-pane")
      return answer(
        [...tab.rows, { shell: "$ ", room: tab.room + "> ", never: "" }[tab.at] + tab.line].join(
          "\n",
        ),
      );
    const key = rest.at(-1)!;
    if (rest.includes("-l")) tab.line += key;
    else if (key === "C-d" && tab.at !== "shell" && !tab.line && tab.deaf-- <= 0) tab.at = "shell";
    else if (key === "Enter") {
      const line = tab.line;
      tab.line = "";
      if (tab.at === "room") {
        typed.push(line);
        const own = line.startsWith("# ") ? [written(who, "#", line.slice(1))] : [];
        tab.rows.push(...(options.answers?.(line, who, tab.room) ?? own));
      } else if (line === "exit") tabs.delete(name);
      else {
        const room = line.slice(line.lastIndexOf(" ") + 1);
        const shut = options.opens?.(who, room) ?? options.shown ?? [];
        tab.room = room.slice(room.lastIndexOf("/") + 1);
        tab.at = shut === "never" ? "never" : "said" in shut ? "shell" : "room";
        tab.rows.push(
          "$ " + line,
          ...(shut === "never" ? [] : "said" in shut ? [shut.said] : shut),
        );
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
          answers: (line) =>
            line === question
              ? [written("job", "·", answer)]
              : line.startsWith("# ")
                ? [written("a", "#", line.slice(1))]
                : [],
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

/** One row, before somebody sees it. */
interface Said {
  readonly by: string;
  readonly sign: string;
  readonly text: string;
}
interface Seen {
  readonly who: string;
  readonly room: string;
  /** The project was stopped and started. */
  readonly after: boolean;
}
/** How a team goes wrong: what becomes of a row on its way to somebody, and how a room opens. */
interface Wrong {
  readonly shows?: (row: Said, seen: Seen) => readonly Said[];
  readonly opens?: (seen: Seen) => Shut | undefined;
}
const refused = (room: string) => ({
  said: `Couldn’t open /public${room === "public" ? "" : "/" + room}. Check the path and your access. [os.room]`,
});
/** The steps over a team that is right but for one thing. Gives the first step that did not pass, and what it came to. */
const over = async ({ shows = (row) => [row], opens = () => undefined }: Wrong) => {
  const history: (Said & { readonly room: string })[] = [];
  let after = false;
  const render = (rows: readonly Said[], seen: Seen) =>
    rows.flatMap((row) => shows(row, seen)).map(({ by, sign, text }) => written(by, sign, text));
  const team = stage({
    opens: (who, path) => {
      const room = path.slice(path.lastIndexOf("/") + 1);
      const seen = { who, room, after };
      const shut = opens(seen) ?? (who === "b" && room === "desk" ? refused(room) : undefined);
      return (
        shut ??
        render(
          history.filter((row) => row.room === room),
          seen,
        )
      );
    },
    answers: (line, who, room) => {
      const job = / as ([a-z]+)$/u.exec(line)?.[1] ?? "";
      const rows: Said[] = line.startsWith("# ")
        ? [{ by: who, sign: "#", text: line.slice(1) }]
        : line.startsWith("file_ticket")
          ? [{ by: job, sign: "·", text: "filed ticket 1" }]
          : line.startsWith("read_ticket --ticket 1 ")
            ? [{ by: job, sign: "·", text: "found ticket 1" }]
            : [];
      history.push(...rows.map((row) => ({ ...row, room })));
      return render(rows, { who, room, after });
    },
  });
  const { typed } = talk(
    async () => team,
    async () => void (after = true),
  );
  for (const [name, body] of Object.entries(typed)) {
    const ended = await body().then(
      () => "passed",
      (error: Error) => error.name,
    );
    if (ended !== "passed") return [Number(name[0]), ended];
  }
  return "every step passed";
};
const isPost = ({ sign }: Said) => sign === "#";
const starts = (words: string) => (row: Said) => row.text.startsWith(words);
/** Drops, changes or doubles the rows that this is about. */
const only =
  (about: (row: Said, seen: Seen) => boolean, become: (row: Said) => readonly Said[]) =>
  (row: Said, seen: Seen) =>
    about(row, seen) ? become(row) : [row];
const toB = (row: Said, { who, after }: Seen) => isPost(row) && who === "b" && !after;
const later = (row: Said, { room, after }: Seen) => isPost(row) && room === "public" && after;
const none = () => [];
const twice = (row: Said) => [row, row];
/** Each way is wrong at one step alone, and that step has to say so. */
const wrong: Record<string, readonly [step: number, team: Wrong]> = {
  "a post never shows": [3, { shows: only(isPost, none) }],
  "a room never shows its prompt": [3, { opens: () => "never" }],
  "a post does not reach b": [4, { shows: only(toB, none) }],
  "b has a post twice": [4, { shows: only(toB, twice) }],
  "b has the post by another person": [4, { shows: only(toB, (row) => [{ ...row, by: "b" }]) }],
  "b has a part of the post": [
    4,
    { shows: only(toB, (row) => [{ ...row, text: row.text.slice(2) }]) },
  ],
  "b has the words as a line of a program": [
    4,
    { shows: only(toB, (row) => [{ ...row, sign: "·" }]) },
  ],
  "the open room is refused": [
    4,
    { opens: ({ who, room }) => (who === "b" && room === "public" ? refused(room) : undefined) },
  ],
  "the desk is refused to a": [
    5,
    { opens: ({ room }) => (room === "desk" ? refused(room) : undefined) },
  ],
  "no reply": [5, { shows: only(starts("filed"), none) }],
  "an older reply": [5, { shows: only(starts("filed"), (row) => [{ ...row, by: "older" }]) }],
  "a line that a program says by itself": [
    5,
    {
      shows: only(starts("filed"), (row) => [
        { ...row, by: "a", text: "Your input 1-2 was answered." },
      ]),
    },
  ],
  "another number": [
    5,
    { shows: only(starts("filed"), (row) => [{ ...row, text: "filed ticket 2" }]) },
  ],
  "a job that was cut": [
    5,
    { shows: only(starts("filed"), (row) => [{ ...row, sign: "!", text: "did not finish" }]) },
  ],
  "the post is gone after the restart": [6, { shows: only(later, none) }],
  "the post is there twice after the restart": [6, { shows: only(later, twice) }],
  "the ticket is not read": [6, { shows: only(starts("found"), none) }],
  "the closed room opens for b": [
    7,
    { opens: ({ who, room }) => (who === "b" && room === "desk" ? ([] as never) : undefined) },
  ],
  "the closed room says something else": [
    7,
    {
      opens: ({ who, room }) =>
        who === "b" && room === "desk" ? { said: "Kalfa isn’t running." } : undefined,
    },
  ],
  "b can open no room after the restart": [
    7,
    { opens: ({ who, room, after }) => (who === "b" && after ? refused(room) : undefined) },
  ],
};
// Plants: let `ask`, `reads`, `post` or `refusal` pass whatever they saw; drop the author or the sign in `reads`; take a refused room as open.
it("T1: over a team that does all of it right every step passes", async () => {
  expect(await over({})).toBe("every step passed");
});
it.each(Object.entries(wrong))("T2: the product is wrong: %s", async (_, [step, team]) => {
  expect(await over(team)).toEqual([step, "the product is wrong"]);
});
it("T3: when somebody answers the line that nobody answers, the check stops", async () => {
  const echo = only(isPost, (row) => [row, { ...row, by: "b" }]);
  expect(await over({ shows: echo })).toEqual([3, "the check stopped"]);
});
// Plants: pass whatever was saved; look at the first ticket alone.
it("T4: the saved file has to hold the one ticket that was typed, and no other", () => {
  const typed: string[] = [];
  const { typed: steps, kept } = talk(
    async () => ({
      prompt: (_, __, body) =>
        body({
          say: async () => {},
          ask: async ({ line }: { line: string }) => void typed.push(line),
        } as never),
      refusal: async () => "",
    }),
    async () => {},
  );
  return steps["5 a files a ticket and reads the answer"]().then(() => {
    const title = /--title "([^"]+)"/u.exec(typed[0]!)![1]!;
    const row = (change: object = {}): Saved[number] => ({
      stream: "tracker/1",
      type: "file",
      body: {
        room: "desk",
        senders: [{ _tag: "human", id: "a" }],
        contents: {
          title,
          body: "Link to support",
          criteria: ["Works with the keyboard", "Opens in a new tab"],
        },
        ...change,
      },
    });
    expect(() => kept([row(), { ...row(), stream: "os/sends" }])).not.toThrow();
    for (const saved of [
      [],
      [row(), row()],
      [row({ room: "public" })],
      [row({ senders: [{ _tag: "human", id: "b" }] })],
      [row({ contents: { title } })],
    ])
      expect(() => kept(saved), JSON.stringify(saved)).toThrow(ProductWrong);
  });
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
const mac = {
  hardware: "one",
  address: "192.168.7.20",
  addresses: "192.168.7.20 10.8.0.2",
  version: "v9",
  tool: "",
  service: "",
};
const facts = (all: Record<string, string>) => (name: string) => all[name] ?? "";
// Plants: drop any one of the reasons.
it.each<[string, { far?: object; near?: object; about?: object }, RegExp | undefined]>([
  ["nothing is wrong", {}, undefined],
  ["the container service runs", { far: { tool: "/x", service: "running" } }, undefined],
  ["a second address of that computer", { about: { address: "10.8.0.2" } }, undefined],
  ["the same computer twice", { far: { hardware: "one" } }, /another one than this/u],
  ["a computer that says nothing", { far: { hardware: "" } }, /which one it is/u],
  ["this one says nothing", { near: { hardware: "" } }, /which one it is/u],
  ["changes in the checkout", { about: { changes: " M a.ts" } }, /has changes/u],
  ["another Node here", { about: { runs: "v8" } }, /This computer runs Node v8/u],
  ["another Node there", { far: { version: "v8" } }, /finds no Node/u],
  ["no Node there", { far: { version: "" } }, /finds no Node/u],
  ["the container service is down", { far: { tool: "/x", service: "" } }, /service there is down/u],
  ["no address", { far: { address: "" } }, /has no address/u],
  ["an address of no computer there", { about: { address: "192.168.7.21" } }, /is no address of/u],
  ["an address that only it can reach", { about: { address: "127.0.0.1" } }, /is no address of/u],
])("B1: a run begins, or says why not: %s", (_, { far, near, about }, why) => {
  const said = whyNot({
    changes: "",
    node: "v9",
    runs: "v9",
    address: "",
    near: facts({ ...mac, ...near }),
    far: facts({ ...mac, hardware: "two", ...far }),
    ...about,
  });
  if (why) expect(said).toMatch(why);
  else expect(said).toBeUndefined();
});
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
/** Addresses that nobody named: `ssh` looks one up, and says it. */
const unnamed = ["10.20.30.40", "fe80::1c2b:3d4e", "2001:db8:0:1:2:3:4:5"];
// Plants: mask only the first one; mask the shortest first; mind upper and lower case.
it("S6: a told text holds no name of a real computer or person, also inside an error", () =>
  check(
    fc.property(
      fc.array(
        fc.tuple(
          fc.constantFrom(
            ...Object.values(names).flat(),
            ...unnamed.map((address) => ` ${address} `),
          ),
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
        for (const name of [...Object.values(names).flat(), ...unnamed])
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
        // Nobody can know which names are in the words of a failed ssh.
        if (far && code === 255)
          expect(fault("It", { code, far, kalfa, said: "studio" }).message).not.toContain("studio");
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

// ---------------------------------------------------------------- the box of the laws with real files
const BOX = "/top/.local/share/tmp/box";
/** The links of a drawn disk, and where each leads. The last leads to nothing. */
const LINKS: Readonly<Record<string, string>> = { in: BOX + "/near", out: "/top/.local", lost: "" };
/** Goes along a path as a system does, one name at a time. Gives nothing for a link that leads nowhere. */
const along = (path: string, last: "follow" | "keep") => {
  let now: readonly string[] = [];
  const names = path.split("/").filter((name) => name && name !== ".");
  for (const [n, name] of names.entries()) {
    const to = n < names.length - 1 || last === "follow" ? LINKS[name] : undefined;
    if (to === "") return undefined;
    if (to !== undefined) now = to.split("/").filter(Boolean);
    else now = name === ".." ? now.slice(0, -1) : [...now, name];
  }
  return "/" + now.join("/");
};
const drawnDisk = async (path: string) => {
  const real = along(path, "follow");
  // What is new is not there yet.
  const there = real !== undefined && !path.split("/").includes("new");
  return { link: path.slice(path.lastIndexOf("/") + 1) in LINKS, ...(there && { real }) };
};
const place = (path: string, through = false) => insideOf(BOX, path, drawnDisk, through);
// Plants: look at the first letters of the path; do not follow a link above it, or the last one; allow `..`.
it("D1: a law with real files changes nothing outside of its box", async () => {
  const real = BOX + "/near/.local/share/kalfa-check/run-00000001";
  const outside = {
    // This one was run, and it renamed a folder of a person.
    "a path that was cut at the first /share/": real.slice(0, real.indexOf("/share/")),
    "the box itself": BOX,
    "above the box": "/top/.local/share/tmp",
    "beside it, with the same beginning": BOX + "-other/near",
    "through a link that leads out": BOX + "/out/share",
    "through a link that leads nowhere": BOX + "/lost/new",
    "up and out": BOX + "/near/../../kept",
    "no whole path": "near/.local",
  };
  for (const [name, path] of Object.entries(outside))
    await expect(place(path), name).rejects.toThrow("not inside the box");
  // The link itself is in the box, and what would be written through it is not.
  expect(await place(BOX + "/out")).toBe(BOX + "/out");
  await expect(place(BOX + "/out", true)).rejects.toThrow("not inside the box");
  await expect(place(BOX + "/lost", true)).rejects.toThrow("not inside the box");
});
it("D1: a path is changed only where a system would find it, and that is inside the box", () =>
  check(
    fc.asyncProperty(
      fc.constantFrom(BOX, BOX, BOX + "-other", "/top", ""),
      fc.array(fc.constantFrom("near", "in", "out", "lost", "..", ".", "a"), { maxLength: 5 }),
      fc.boolean(),
      fc.boolean(),
      async (from, names, isNew, through) => {
        const path = [from, ...names, ...(isNew ? ["new"] : [])].join("/");
        const really = along(path, through ? "follow" : "keep");
        const found = await place(path, through).catch(() => undefined);
        if (found !== undefined) {
          expect(found).toBe(really);
          expect(found.startsWith(BOX + "/")).toBe(true);
        } else if (
          from === BOX &&
          names.length &&
          names.every((name) => name === "near" || name === "a")
        )
          throw new Error("It refused a plain path of the box: " + path);
      },
    ),
  ));
