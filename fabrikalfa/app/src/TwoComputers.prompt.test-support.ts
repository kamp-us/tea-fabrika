// A person at a room prompt, typed through tmux. A tab is closed by typing too, so nothing here ends a program by force.
import { known, look, type Question, rowsOf, word } from "./TwoComputers.answer.test-support.ts";
import { CheckStopped, ProductWrong } from "./TwoComputers.results.test-support.ts";

export interface Options {
  /** One tmux command, on a server of this run's own. */
  readonly tmux: (...args: readonly string[]) => Promise<{ status: number; out: string }>;
  /** The home folder of a person, and the shell that a tab of theirs opens. */
  readonly shell: (who: string) => { readonly home: string; readonly command: string };
  readonly clock: { readonly now: () => number; readonly nap: (ms: number) => Promise<unknown> };
  /** How long a question may take, in milliseconds. */
  readonly wait: number;
}
/** A room opens and a prompt closes well within this. */
const quick = 30_000;
/** Escape and the key after it are read as one key without a pause. */
const pause = 1_500;

export const prompts = ({ tmux, shell, clock, wait }: Options) => {
  let opened = 0;
  const done = async (...args: readonly string[]) => {
    const { status, out } = await tmux(...args);
    if (status !== 0) throw new CheckStopped(`tmux ${args[0]} did not work: ${out}`);
    return out;
  };
  const until = async (ready: () => Promise<boolean>, ms: number) => {
    const end = clock.now() + ms;
    for (;;) {
      if (await ready()) return true;
      if (clock.now() >= end) return false;
      await clock.nap(250);
    }
  };
  const screenOf = async (name: string) =>
    (await done("capture-pane", "-p", "-t", name))
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean);
  const press = (name: string, key: "Enter" | "Escape" | "C-d") =>
    done("send-keys", "-t", name, key);
  const type = async (name: string, line: string) => {
    await done("send-keys", "-t", name, "-l", line);
    await clock.nap(400);
    await press(name, "Enter");
  };
  const inShell = async (name: string) => (await screenOf(name)).at(-1) === "$";
  const isOpen = async (name: string) => (await tmux("has-session", "-t", "=" + name)).status === 0;

  /** Leaves the room prompt, then the shell. A tab that stays open is told, and left as it is. */
  const close = async (name: string) => {
    for (let round = 0; round < 3 && !(await inShell(name)); round++) {
      await press(name, "Escape");
      await clock.nap(pause);
      await press(name, "C-d");
      await until(() => inShell(name), quick / 3);
    }
    if (await inShell(name)) {
      await type(name, "exit");
      if (await until(async () => !(await isOpen(name)), quick / 3)) return;
    }
    throw new CheckStopped(`The prompt ${name} did not close. It is left open.`);
  };
  /** Opens a new tab, runs this in it, and closes it however that ended. */
  const tab = async <A>(who: string, body: (name: string) => Promise<A>) => {
    // A name is used once, so a tab that stayed open is never taken for a new one.
    const name = `${who}-${++opened}`;
    const { home, command } = shell(who);
    await done("new-session", "-d", "-s", name, "-x", "1000", "-y", "50", "-c", home, command);
    if (!(await until(() => inShell(name), quick)))
      throw new CheckStopped(`The shell of ${name} did not start. It is left open.`);
    const ended = await body(name).then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await close(name).catch((open: Error) => {
      // An open prompt says more than what went wrong in it: nobody knows what the next one would show.
      const before = "error" in ended ? ` Before that: ${String(ended.error)}` : "";
      throw new CheckStopped(open.message + before);
    });
    if ("error" in ended) throw ended.error;
    return ended.value;
  };
  /** The room's own prompt, or what the shell shows when the room does not open. */
  const enter = async (name: string, room: string) => {
    const own = room.slice(room.lastIndexOf("/") + 1) + ">";
    await type(name, "kalfa program fabsh --room " + room);
    let screen: readonly string[] = [];
    // A screen is empty for a moment while it is drawn again.
    const opens = async () => !!(screen = await screenOf(name)).at(-1)?.startsWith(own);
    const refuses = () => screen.length > 2 && screen.at(-1) === "$";
    if (!(await until(async () => (await opens()) || refuses(), quick)))
      throw new ProductWrong(`${room} did not open.\n${screen.join("\n")}`);
    return refuses() ? screen.slice(1, -1) : undefined;
  };

  /** A room prompt of its own for these lines. */
  const prompt = <A>(who: string, room: string, body: (one: Prompt) => Promise<A>) =>
    tab(who, async (name) => {
      const refusal = await enter(name, room);
      if (refusal) throw new ProductWrong(`${room} did not open.\n${refusal.join("\n")}`);
      const typed: string[] = [];
      const say = async (line: string) => {
        typed.push(line);
        await type(name, line);
      };
      const screen = async () => (await screenOf(name)).join("\n");
      const post = async (text: string) => {
        await say("# " + text);
        const there = async () =>
          rowsOf(await screen()).some(
            (row) => row.by === who && row.sign === "#" && row.text === text,
          );
        if (!(await until(there, wait)))
          throw new ProductWrong(`The post of ${who} never showed.\n${await screen()}`);
        return { by: who, text };
      };
      const find = async (question: Question, ms: number) => {
        let shown = "";
        let found = look(shown, question);
        await until(async () => {
          found = look((shown = await screen()), question);
          return found === "answered";
        }, ms);
        if (found === "lost")
          throw new CheckStopped(`The typed line is not on the screen.\n${shown}`);
        return { found, shown };
      };
      return body({
        say,
        post,
        find,
        ask: async ({ line, by, answer }) => {
          // A command leaves no row on the screen, so a post right before it says where to look from.
          const mark = await post(word());
          if (known(answer, [...typed, line], await screen()))
            throw new CheckStopped(
              `“${answer}” was there before the question, so it proves nothing.`,
            );
          await say(line);
          const { found, shown } = await find({ post: mark, by, answer }, wait);
          if (found !== "answered")
            throw new ProductWrong(`${by} never answered “${answer}”.\n${shown}`);
        },
        reads: async (by, text) => {
          const count = async () =>
            rowsOf(await screen()).filter(
              (row) => row.by === by && row.sign === "#" && row.text === text,
            ).length;
          await until(async () => (await count()) > 0, wait);
          // A second copy may come a moment later.
          await clock.nap(pause);
          const times = await count();
          if (times !== 1)
            throw new ProductWrong(`The post of ${by} is there ${times} times.\n${await screen()}`);
        },
      });
    });
  /** What a person reads when a room does not open for them. */
  const refusal = (who: string, room: string) =>
    tab(who, async (name) => {
      const lines = await enter(name, room);
      if (!lines) throw new ProductWrong(`${room} opened for ${who}.`);
      return lines.join("\n");
    });
  /** Closes what an earlier run left open. */
  const closeAll = async () => {
    const { status, out } = await tmux("list-sessions", "-F", "#{session_name}");
    // With no tab open there is no server to ask.
    if (status === 0) for (const name of out.split("\n").filter(Boolean)) await close(name);
  };
  return { prompt, refusal, closeAll };
};
/** What a person can do at an open room prompt, and what they look for there. */
export interface Prompt {
  readonly say: (line: string) => Promise<void>;
  /** Posts this text, and waits until it is on the person's own screen. */
  readonly post: (text: string) => Promise<Question["post"]>;
  /** Looks until the answer is there or the time is over. It touches no key. */
  readonly find: (
    question: Question,
    ms: number,
  ) => Promise<{ readonly found: "answered" | "no answer"; readonly shown: string }>;
  /** Types a line and waits for the one row that answers it. */
  readonly ask: (question: {
    readonly line: string;
    readonly by: string;
    readonly answer: string;
  }) => Promise<void>;
  /** Reads a post of this person, exactly once. */
  readonly reads: (by: string, text: string) => Promise<void>;
}
