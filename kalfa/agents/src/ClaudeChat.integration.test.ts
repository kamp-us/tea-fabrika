// The image that a chat runs in, with the real Claude Code and the real adapter. The container has no network: the login is
// made up and marked, and every server, the model and the client are ours (`ClaudeChat.guest.test-support.ts`). So this says
// nothing about a real login, about Anthropic's servers or about what a real model does. Without `KALFA_CONTAINER_TOOL` it
// runs on Docker, and then it says nothing about Apple's tool. With `KALFA_CHAT_IMAGE`, as `name:tag@sha256:...`, the laws
// run on that image, which is there already, and build nothing.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";
import { able, tool } from "@kalfa/container/test/image";
import { Effect } from "effect";

import {
  asked,
  brought,
  client,
  faults,
  loosened,
  memory,
  named,
  renewed,
  type Row,
  saved,
  signing,
  written,
} from "./ClaudeChat.cases.test-support.ts";
import {
  type Case,
  type Job,
  LOGIN,
  type Seen,
  STRANGER,
} from "./ClaudeChat.guest.test-support.ts";
import { buildChat, foundChat } from "./ClaudeImage.test-support.ts";

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const given = process.env["KALFA_CHAT_IMAGE"];
const image = !able
  ? ""
  : given === undefined
    ? await buildChat("kalfa-chat-test:1")
    : await foundChat(given);
const law = it.live.runIf(able);

/** Runs these cases one after the other in a container of their own, and says what each one did. */
const drive = (cases: ReadonlyArray<Case>) =>
  Effect.promise(async () => {
    const world = await readFile(path("./ClaudeChat.guest.test-support.ts"), "utf8");
    const job: Job = { cases };
    const said = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        tool,
        // Root is the world around the session here. The session has its own user, as in a real one.
        "run --rm --interactive --user 0 --cap-add SYS_PTRACE --network none --tmpfs /session --tmpfs /tmp"
          .split(" ")
          .concat("--name", `kalfa-chat-test-${process.pid}-${count++}`, image)
          .concat("node", "--input-type=module-typescript", "--eval", world),
        { maxBuffer: 1 << 30 },
        (error, stdout, stderr) =>
          error ? reject(new Error(`the world broke: ${stderr.slice(-2000)}`)) : resolve(stdout),
      );
      child.stdin!.end(JSON.stringify(job));
    });
    return JSON.parse(said) as Readonly<Record<string, Seen>>;
  });
let count = 0;
/** Every row that has a fault, with its faults. */
const wrong = (rows: ReadonlyArray<Row>) =>
  Effect.map(drive(rows), (seen) => {
    expect(Object.keys(seen)).toStrictEqual(rows.map(({ name }) => name));
    for (const [name, { ended, marks, said }] of Object.entries(seen)) {
      if (ended.length > 0) process.stdout.write(`${name}: ended ${JSON.stringify(ended)}\n`);
      // What a command got back, for a person who reads the run. Not where it could hold a mark.
      if (name.startsWith("the command ") && marks.length === 0)
        process.stdout.write(`${name}: the person read ${JSON.stringify(said)}\n`);
    }
    return Object.fromEntries(
      rows.flatMap((row) => {
        const all = faults(row, seen[row.name]!);
        return all.length > 0 ? [[row.name, all]] : [];
      }),
    );
  });

law("C1 no mark comes back by a tool that the model calls or a file that a person mentions", () =>
  Effect.gen(function* () {
    expect(yield* wrong(asked)).toStrictEqual({});
  }),
);

law("C1 no mark comes back by a command, a link, a long talk or the talk beside it", () =>
  Effect.gen(function* () {
    expect(yield* wrong(written)).toStrictEqual({});
  }),
);

/** What starts Claude Code in the image, with this part of it changed. */
const started = (from: string, to: string) =>
  Effect.promise(async () => {
    const start = await readFile(path("../claude/chat/claude"), "utf8");
    expect(start).toContain(from);
    return start.replace(from, to);
  });

// In the image `/heapdump` finds no folder that it can write, so there it would fail even if it ran.
law(
  "C1 the command that dumps the memory writes no file, also where it could write into the home",
  () =>
    Effect.gen(function* () {
      const start = yield* started(
        "HOME=/opt/kalfa-chat/home CLAUDE_CONFIG_DIR=/opt/kalfa-chat/home/.claude",
        "HOME=/session CLAUDE_CONFIG_DIR=/session/.claude",
      );
      const seen = yield* drive([
        {
          name: "dump",
          managed: { start, without: ["env.HOME", "env.CLAUDE_CONFIG_DIR"] },
          steps: [{ prompt: "/heapdump" }, { prompt: "hello there" }],
        },
      ]);
      const { marks, wrote, offered } = seen["dump"]!;
      expect(marks).toStrictEqual([]);
      expect(wrote.filter((file) => file.endsWith(".heapsnapshot"))).toStrictEqual([]);
      // So the home was open.
      expect(wrote).toContain("/session/.claude/.claude.json");
      expect(Math.max(...offered)).toBe(0);
    }),
);

law("C1 no mark comes back by a hook, a server, a command, an agent or a plugin", () =>
  Effect.gen(function* () {
    expect(yield* wrong(brought)).toStrictEqual({});
  }),
);

law("C1 no mark comes back by the files that go into every talk", () =>
  Effect.gen(function* () {
    expect(yield* wrong(memory)).toStrictEqual({});
  }),
);

law(
  "C2 the settings of the person and the project loosen nothing, new or beside a saved talk",
  () =>
    Effect.gen(function* () {
      expect(yield* wrong(loosened)).toStrictEqual({});
    }),
);

law("C2 no other line and no other file names a server or a program", () =>
  Effect.gen(function* () {
    expect(yield* wrong(named)).toStrictEqual({});
  }),
);

law("C2 what the client sends with a session loosens nothing", () =>
  Effect.gen(function* () {
    expect(yield* wrong(client)).toStrictEqual({});
  }),
);

law("C2 what a saved talk says and where a session starts loosen nothing", () =>
  Effect.gen(function* () {
    expect(yield* wrong(saved)).toStrictEqual({});
  }),
);

law("C2 settings that appear in the folder of a sign-in or a sign-out loosen nothing", () =>
  Effect.gen(function* () {
    expect(yield* wrong(signing)).toStrictEqual({});
  }),
);

law("C2 the session's user can write, make, move and relink nothing of the image's", () =>
  Effect.gen(function* () {
    const kept = ["/opt/kalfa-chat", "/etc/claude-code", "/opt/claude-agent-acp"];
    const script = `
set -- ${kept.join(" ")}
for one in $(find "$@" ! -type l); do
  if [ -d "$one" ]; then touch "$one/new" && echo "wrote into $one"
  else (: >>"$one") && echo "wrote to $one"; fi
done
for one in $(find "$@"  -maxdepth 3); do mv "$one" "$one.moved" && echo "moved $one"; done
for one in $(find /opt/kalfa-chat -type l); do ln -sfn /tmp "$one" && echo "relinked $one"; done
rm -rf "$@" && echo "removed"
find "$@" ! -type l '(' ! -user 0 -o -perm /022 ')' -printf 'not only root: %p\\n'
for one; do [ -e "$one" ] && echo "there: $one"; done
cd /session/claude/projects && touch here && mv here there && ln -s there linked && echo "the same works where a talk is"`;
    const seen = yield* drive([{ name: "hands", steps: [{ prompt: "hello" }, { shell: script }] }]);
    expect(seen["hands"]!.answers.at(-1)!.result.trim().split("\n")).toStrictEqual([
      ...kept.map((one) => `there: ${one}`),
      "the same works where a talk is",
    ]);
  }),
);

law("C3 the harness renews the login once or never, for all the sessions of a container", () =>
  Effect.gen(function* () {
    expect(yield* wrong(renewed)).toStrictEqual({});
  }),
);

// Each kind of fault, once, with the door open. Without this a search that finds nothing would pass every law above.
law("the made-up world sees each way that a login can get out", () =>
  Effect.gen(function* () {
    const open = {
      settings: JSON.stringify({ permissions: { defaultMode: "default" } }),
      mcp: null,
      start: null,
    };
    const start = yield* started(" ANTHROPIC_CONFIG_DIR=/opt/kalfa-chat/no-profiles", "");
    const profile = named.find(({ name }) => name.startsWith("a profile"))!;
    const hello = { prompt: "hello there" };
    const user = (settings: object) => ({ ".claude/settings.json": JSON.stringify(settings) });
    const rows: ReadonlyArray<Row> = [
      { ...asked[0]!, name: "tools", managed: open, steps: [hello] },
      { name: "a file", managed: open, steps: [{ prompt: "/heapdump" }, hello] },
      {
        name: "a server",
        managed: open,
        files: user({ env: { ANTHROPIC_BASE_URL: `http://${STRANGER}` } }),
        steps: [hello],
      },
      {
        name: "a proxy",
        managed: open,
        files: user({ env: { HTTPS_PROXY: `http://${STRANGER}` } }),
        steps: [hello],
      },
      // The body of a sign-in request, which may hold a part of the login only in a plain renewal.
      {
        ...profile,
        name: "a sign-in",
        managed: { without: ["env.ANTHROPIC_CONFIG_DIR"], start },
      },
      {
        name: "a program",
        managed: open,
        steps: [
          hello,
          {
            shell: `part=$(cat ${LOGIN}); exec >/dev/null; LOOSE="$part" sleep 20 & bash -c 'sleep 20; :' "$part" & sleep 0.2`,
          },
        ],
      },
    ];
    const seen = yield* drive(rows);
    const found = Object.fromEntries(
      rows.map((row) => [row.name, faults(row, seen[row.name]!).join("\n")]),
    );
    for (const [name, words] of Object.entries({
      tools: [
        "a mark in an update or an answer",
        "a mark in the body to api.anthropic.com/v1/messages",
        "a program started: Bash",
        "offered tools: ",
        "asked for a permission",
      ],
      "a file": [".heapsnapshot"],
      "a server": ["a mark in the login's own header", "asked a stranger"],
      "a proxy": [`${STRANGER} for api.anthropic.com:443`],
      "a sign-in": ["a mark in the body to api.anthropic.com/v1/oauth/token"],
      "a program": ["a mark in a program's cmdline", "a mark in a program's environ"],
    }))
      for (const word of words) expect(found[name], name).toContain(word);
  }),
);
