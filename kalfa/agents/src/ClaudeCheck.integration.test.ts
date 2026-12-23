// The Claude Code row and its check as they are, in a real Linux container, with a scripted agent at the adapter's path.
// No model is asked. Without `KALFA_CONTAINER_TOOL` the command is a stand-in over Docker, so a pass there says nothing
// about Apple's command, and none says anything about Claude.
import { execFile, execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { make } from "@kalfa/container";
import { able, tool } from "@kalfa/container/test/image";
import { Effect, Schedule } from "effect";

import type { Script } from "./ClaudeAgent.test-support.ts";
import { check, NAME, TURNS } from "./ClaudeCheck.run.test-support.ts";
import { buildClaude } from "./ClaudeImage.test-support.ts";
import { Agents } from "./index.ts";
import * as Test from "./Test.ts";

const exec = promisify(execFile);
const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const image = able
  ? await buildClaude("kalfa-agents-claude-scripted:1", path("./ClaudeAgent.test-support.ts"))
  : "";
const law = it.live.runIf(able);
const loginOf = (scripted: Script) =>
  JSON.stringify({
    claudeAiOauth: { scripted, refreshToken: "refresh", expiresAt: Date.now() + 3_600_000 },
    mcpOAuth: { other: "token" },
  });
const root = path("../../..");

/** The command itself, past the package. */
const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() => exec(tool, args).then(({ stdout }) => stdout));
const nothingLeft = Effect.gen(function* () {
  for (const list of [
    ["list", "--all"],
    ["volume", "list"],
    ["network", "list"],
  ])
    expect(yield* by(...list, "--format", "json")).not.toContain(NAME);
});

const run = (login: Script, suite: typeof Test.suite) =>
  Effect.gen(function* () {
    const containers = yield* make({ tool });
    const lines: string[] = [];
    const say = (line: string) => void lines.push(line);
    const passed = yield* check({ containers, image, login: loginOf(login), say, suite });
    yield* nothingLeft;
    return { passed, said: lines.join("\n") };
  }).pipe(Effect.provide(NodeServices.layer));

/** A word of each foreign source. None may be printed, as it is or as a URL has it, and no full path either. */
const POISON = "leaked by ümit";
const unsafe = ["leaked", "ümit", "ho me", root, homedir() + "/"].flatMap((word) => [
  word,
  encodeURI(word),
  encodeURIComponent(word),
]);

interface Started {
  readonly env?: Record<string, string>;
  /** The root of the checkout. */
  readonly cwd?: string;
  /** What Node gets before the program. */
  readonly node?: ReadonlyArray<string>;
  readonly image?: string | undefined;
}
/**
 * The command as it is documented, from the root of the checkout and in a process group of its own, up to its end. All it
 * prints has to be safe to show, and on standard output.
 */
const program = (
  input: string | undefined,
  hear: (said: string, stop: () => void) => void = () => {},
  started: Started = {},
) =>
  Effect.gen(function* () {
    const { env, cwd = root, node = [] } = started;
    const given = "image" in started ? started.image : image;
    const { code, said, errors } = yield* Effect.promise(
      () =>
        new Promise<{ code: number | null; said: string; errors: string }>((resolve, reject) => {
          const args = [...node, "kalfa/agents/src/ClaudeCheck.test-support.ts"];
          const child = spawn("node", given === undefined ? args : [...args, given], {
            cwd,
            env: { ...process.env, ...env },
            detached: true,
            stdio: ["pipe", "pipe", "pipe"],
          });
          child.on("error", reject);
          /** Ctrl-C at a terminal, which goes to the whole group. */
          const stop = () => {
            const { pid = 0 } = child;
            if (child.exitCode !== null || child.signalCode !== null) return;
            const group = Number(
              execFileSync("ps", ["-o", "pgid=", "-p", `${pid}`], { encoding: "utf8" }),
            );
            if (pid <= 1 || group !== pid) return reject(new Error("not a group of its own"));
            process.kill(-group, "SIGINT");
          };
          let said = "";
          let errors = "";
          child.stdout.setEncoding("utf8").on("data", (text: string) => {
            said += text;
            hear(said, stop);
          });
          child.stderr.setEncoding("utf8").on("data", (text: string) => {
            errors += text;
          });
          child.on("close", (code) => resolve({ code, said, errors }));
          child.stdin.end(input ?? "");
        }),
    );
    yield* nothingLeft;
    for (const word of unsafe) expect(said).not.toContain(word);
    expect(errors).toBe("");
    return { code, said };
  });

/** A folder with a space and a letter that a URL writes in another way. */
const folder = Effect.acquireRelease(
  Effect.promise(async () => {
    const top = await mkdtemp(join(tmpdir(), "kalfa-check-"));
    const inner = join(top, "ho me", "ümit");
    await mkdir(inner, { recursive: true });
    return { top, inner };
  }),
  ({ top }) => Effect.promise(() => rm(top, { recursive: true })),
).pipe(Effect.map(({ inner }) => inner));
/** The container tool, at a path that nobody may see, with this in front of what it does. */
const toolWith = (script: string) =>
  Effect.gen(function* () {
    const inner = yield* folder;
    const file = join(inner, "container");
    const text = `#!/bin/sh\nhere="$(dirname "$0")"\n${script}\nexec "$REAL_TOOL" "$@"\n`;
    yield* Effect.promise(() => writeFile(file, text, { mode: 0o755 }));
    return { KALFA_CONTAINER_TOOL: file, REAL_TOOL: tool };
  });
/** Code that Node runs before the program, as a library that the program loads might. */
const library = (inner: string, code: string) =>
  Effect.promise(async () => {
    const file = join(inner, "library.mjs");
    await writeFile(file, `const POISON = ${JSON.stringify(POISON)};\n${code}`);
    return ["--import", pathToFileURL(file).href];
  });

law("I1 the check passes with the login over standard input, and leaves nothing", () =>
  Effect.gen(function* () {
    const login = loginOf({});
    const { code, said } = yield* program(login);
    expect(said).toMatch(/^PASSED/m);
    expect(code).toBe(0);
    expect(said.match(/^turn \d of 8: /gm)).toHaveLength(TURNS);
    expect(said).not.toContain(login);
  }),
);

law("I1 without a login the check says signed out, and no turn is taken", () =>
  Effect.gen(function* () {
    const { code, said } = yield* program(undefined);
    expect(code).toBe(1);
    expect(said).toMatch(new RegExp(`^FAILED: .*signed out.* 0 of ${TURNS} turns`, "m"));
  }),
);

law("I1 an agent that dies half way fails the check, with the turns before it written", () =>
  Effect.gen(function* () {
    const { passed, said } = yield* run({ dies: 4 }, Test.suite);
    expect(passed).toBe(false);
    expect(said.match(/^turn \d of 8: .*(?:cancelled|end_turn)/gm)).toHaveLength(3);
    expect(said).toMatch(/^FAILED: .*4 of 8 turns/m);
  }),
);

law("I1 a person who stops the check four times in a turn gets a container that is gone", () =>
  Effect.gen(function* () {
    let sent = 0;
    const { code, said } = yield* program(loginOf({ hangs: 2 }), (said, stop) => {
      if (sent > 0 || !said.includes("turn 1 of 8")) return;
      for (; sent < 4; sent++) setTimeout(stop, sent * 700);
    });
    expect(code).not.toBe(0);
    expect(said).toMatch(/^FAILED: .*interrupted.* 2 of 8 turns were taken\n$/m);
  }),
);

law("R3 the harness: an answer nobody asked for and its error output are not printed", () =>
  Effect.gen(function* () {
    const { code, said } = yield* program(loginOf({ leaks: POISON }));
    expect(said).toMatch(/^PASSED/m);
    expect(code).toBe(0);
  }),
);

for (const [step, said] of [
  ["list", "container list ended with 1"],
  ["volume list", "volume list ended with 1"],
  ["network list", "network list ended with 1"],
  ["image inspect", "image is not on this computer"],
  ["network create", "network ended with 1"],
  ["volume create", "volume ended with 1"],
  ["create", "create ended with 1"],
  ["inspect", "inspect ended with 1"],
  ["start", "start ended with 1"],
  ["exec", "exec ended with 1"],
  ["stop", "stop ended with 1"],
  ["delete", undefined],
  ["volume delete", undefined],
  ["network delete", undefined],
] as const)
  law(`R3 the container tool: what it says when "${step}" fails is not printed`, () =>
    Effect.gen(function* () {
      // It does its work, and then says that it did not. The first `stop` is a step of the start.
      const env = yield* toolWith(`case "$1 $2 " in
"${step} "*) "$REAL_TOOL" "$@" >/dev/null 2>&1
  echo >>"$here/times"
  [ "$1" = stop ] && [ "$(wc -l <"$here/times")" -eq 1 ] && exit 0
  echo "${POISON}"; echo "${POISON} at $0" >&2; exit 1;;
esac`);
      const { said: all } = yield* program(loginOf({ dies: 1 }), undefined, { env });
      expect(all).toContain("tool: container\n");
      expect(all).toMatch(/^FAILED: .* of 8 turns/m);
      if (said !== undefined) expect(all).toContain(said);
    }).pipe(Effect.scoped),
  );

law("R3 the container tool: the word it has for its service is not printed", () =>
  Effect.gen(function* () {
    const env = yield* toolWith(`case "$1 $2" in
"system status") echo '{"status":"leaked by ada"}'; exit 1;;
*) echo "Connection invalid ${POISON}" >&2; exit 1;;
esac`);
    const { code, said } = yield* program(undefined, undefined, { env });
    expect(code).toBe(1);
    expect(said).toMatch(/^FAILED: .*0 of 8 turns/m);
    expect(said).toContain("not known whether an earlier run left something");
  }).pipe(Effect.scoped),
);

for (const [step, passes, command] of [
  ["our own image", 0, "--file kalfa/container/Containerfile kalfa/container\n"],
  ["Claude's image", 1, "--file kalfa/agents/claude/Containerfile kalfa/agents/claude\n"],
] as const)
  law(`R3 a failed build of ${step} names the step and a command, and no path of the tool`, () =>
    Effect.gen(function* () {
      const env = yield* toolWith(`case "$1" in
build) echo >>"$here/times"
  [ "$(wc -l <"$here/times")" -le ${passes} ] && exit 0
  echo "${POISON}"; echo "${POISON} at $0" >&2; exit 1;;
image) echo '[{"configuration":{"descriptor":{"digest":"sha256:${"a".repeat(64)}"}}}]'; exit 0;;
esac`);
      const { code, said } = yield* program(undefined, undefined, { env, image: undefined });
      expect(code).toBe(1);
      expect(said).toContain(step);
      expect(said).toMatch(/^ {2}container build /m);
      expect(said).toContain(command);
      expect(said).toMatch(/^FAILED: .*0 of 8 turns/m);
    }).pipe(Effect.scoped),
  );

law(
  "R3 a defect in a checkout with an odd path: only the part inside the checkout is printed",
  () =>
    Effect.gen(function* () {
      const inner = yield* folder;
      const cwd = join(inner, "repo");
      yield* Effect.promise(async () => {
        await cp(join(root, "kalfa"), join(cwd, "kalfa"), {
          recursive: true,
          verbatimSymlinks: true,
        });
        await symlink(join(root, "node_modules"), join(cwd, "node_modules"));
      });
      // The first text the check trims after the start is what Node says of its version. The message has a place in it too.
      const node = yield* library(
        inner,
        `const { trim } = String.prototype;
String.prototype.trim = function () {
  if (/^v\\d+\\.\\d+\\.\\d+\\s/.test(this))
    throw new Error(POISON + "\\n    at leaked (/kalfa/leaked/src/leaked.ts:1:1)");
  return trim.call(this);
};`,
      );
      const env = { HOME: inner };
      const { code, said } = yield* program(loginOf({}), undefined, { cwd, node, env });
      expect(code).toBe(1);
      expect(said).toMatch(/^ {2}kalfa\/agents\/src\/ClaudeCheck[\w.-]*\.ts:\d+:\d+$/m);
      expect(said).toMatch(/^FAILED: the check itself broke with Error.* 0 of 8 turns/m);
    }).pipe(Effect.scoped),
);

law("R3 a library that writes by itself is not heard", () =>
  Effect.gen(function* () {
    const inner = yield* folder;
    // It took its functions before the program began.
    const node = yield* library(
      inner,
      `const { log, info, warn, error, debug, trace } = console;
const speak = () => {
  for (const say of [log, info, warn, error, debug, trace]) say(POISON);
  console.error(POISON, new Error(POISON));
  process.stdout.write(POISON);
  process.stderr.write(POISON);
  process._rawDebug(POISON);
  process.emitWarning(POISON + Math.random());
  process.emitWarning(POISON + Math.random(), "DeprecationWarning");
};
setTimeout(speak, 1000);
setInterval(speak, 2000).unref();`,
    );
    const { said } = yield* program(loginOf({ dies: 1 }), undefined, { node });
    expect(said).toMatch(/^FAILED: .*1 of 8 turns/m);
  }).pipe(Effect.scoped),
);

for (const [how, code] of [
  ["throws", "throw new Error(POISON);"],
  ["rejects", "Promise.reject(new Error(POISON));"],
  ["throws no error", "throw POISON;"],
] as const)
  law(`R3 a library that ${how} where nobody catches it: one line, and the container is gone`, () =>
    Effect.gen(function* () {
      const inner = yield* folder;
      // In the middle of the second turn, which would wait for good.
      const node = yield* library(
        inner,
        `const { write } = process.stdout;
let done = false;
process.stdout.write = function (text, ...more) {
  if (!done && String(text).includes("turn 1 of 8")) {
    done = true;
    setTimeout(() => { ${code} }, 500);
  }
  return write.call(this, text, ...more);
};`,
      );
      const { code: ended, said } = yield* program(loginOf({ hangs: 2 }), undefined, { node });
      expect(ended).toBe(1);
      expect(said.match(/^stopping: something broke outside the check/gm)).toHaveLength(1);
      expect(said).toContain("container: removed");
      expect(said).toMatch(/^FAILED: something broke outside the check.*\n$/m);
      expect(said).not.toContain("PASSED");
    }).pipe(Effect.scoped),
  );

law("I1 the ninth turn is not sent, and the agent counted eight", () =>
  Effect.gen(function* () {
    let counted = "";
    const suite: typeof Test.suite = (subject) =>
      Effect.scoped(
        Effect.gen(function* () {
          const agents = yield* Agents;
          yield* Effect.addFinalizer(() =>
            Effect.map(by("exec", NAME, "/usr/bin/cat", "/session/prompts"), (text) => {
              counted = text;
            }),
          );
          for (;;) {
            const { id } = yield* agents.open({
              ...subject.open,
              ...subject.choose,
              permissions: { _tag: "allow" },
            });
            for (const _ of [1, 2, 3]) yield* Effect.exit(agents.prompt(id, { text: "one more" }));
          }
        }),
      ).pipe(Effect.orDie);
    const { passed, said } = yield* run({}, suite);
    expect(passed).toBe(false);
    expect(counted).toBe("x".repeat(TURNS));
    expect(said).toContain("ninth turn");
  }),
);

law("I1 closing a session ends its adapter inside the container", () =>
  Effect.gen(function* () {
    const living = Effect.map(
      by("exec", NAME, "/usr/bin/bash", "-c", "cat /proc/[0-9]*/cmdline | tr '\\0' ' '"),
      (all) => all.split("node_modules/.bin/claude-agent-acp").length - 1,
    );
    let most = 0;
    const suite: typeof Test.suite = () =>
      Effect.gen(function* () {
        const agents = yield* Agents;
        for (let index = 0; index < 10; index++) {
          const { id } = yield* agents.open({
            harness: "claude",
            folder: "/session/work",
            servers: [],
            permissions: { _tag: "reject" },
          });
          most = Math.max(most, yield* living);
          yield* agents.close(id);
          yield* living.pipe(
            Effect.repeat({
              until: (count) => count === 0,
              schedule: Schedule.spaced("100 millis"),
            }),
            Effect.timeout("10 seconds"),
          );
        }
        return [];
      }).pipe(Effect.orDie);
    const { said } = yield* run({}, suite);
    expect(most, said).toBe(1);
    expect(said).toContain(`FAILED: the suite took too few turns. 0 of ${TURNS} turns`);
  }),
);
