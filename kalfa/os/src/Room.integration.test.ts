import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";

// Every name is this machine. The installed command has no such control.
const preload = `
import dns from "node:dns";
const lookup=dns.lookup;
dns.lookup=(host,...args)=>{
  if(!["mini.local","127.0.0.1"].includes(host)) throw Error("unexpected network");
  return lookup("127.0.0.1",...args);
};
// A window for the look-back screen, over the same pipes.
if(process.env.WINDOW){
  for(const [stream,rest] of [[process.stdin,{setRawMode(){}}],[process.stdout,{columns:100,rows:12}]])
    Object.assign(stream,{isTTY:true,...rest});
}
`;
const TTY = { WINDOW: "yes" };
const stopped =
  "Kalfa isn’t running on this computer. Run kalfa up in its own Terminal tab. [os.stopped]";
const wait = async (what: string, ready: () => boolean | Promise<boolean>) => {
  const end = Date.now() + 25_000;
  while (!(await ready())) {
    if (Date.now() > end) throw Error("Still waiting for " + what);
    await setTimeout(50);
  }
};

it("RP1 scenario: the installed command opens room prompts through the running receiver", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "room-")));
  const install = join(temp, "install");
  const [mini, a, b] = [
    join(temp, "mini"),
    join(temp, "a"),
    // Longer than a socket's path can be. The receiver there must still start.
    join(temp, "b".repeat(120)),
  ] as const;
  const children = new Set<ReturnType<typeof spawn>>();
  const start = (home: string, args: string, cwd = home, more = {}) => {
    const child = spawn(
      process.execPath,
      ["--import", join(install, "lookup.mjs"), join(install, "kalfa"), ...args.split(" ")],
      { cwd, env: { HOME: home, NODE_COMPILE_CACHE: join(temp, "cache"), ...more } },
    );
    children.add(child);
    const ended = once(child, "close").then(([code]) => {
      children.delete(child);
      return code;
    });
    return { child, ended };
  };
  /** A receiver or the project: each line typed there gets one JSON answer. */
  const service = async (cwd: string, args: string, state = "ready") => {
    const { child, ended } = start(cwd, args);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const ask = async (line: string) => {
      if (line) child.stdin.write(line + "\n");
      const answer = await lines.next();
      if (answer.done) return "exit " + (await ended);
      const found = /"state":"([a-z]+)"/u.exec(answer.value);
      return found?.[1] ?? answer.value;
    };
    expect(await ask(""), args).toBe(state);
    return {
      ask,
      until: (line: string, state: string) =>
        wait(line + " " + state, async () => (await ask(line)) === state),
      stop: async () => {
        expect(await ask("stop")).toBe("stopped");
        child.stdin.end();
        expect(await ended).toBe(0);
      },
      kill: async () => {
        child.kill("SIGKILL");
        await ended;
      },
    };
  };
  const step = async (cwd: string, args: string) => {
    const { child, ended } = start(cwd, args);
    child.stdin.end();
    expect(await ended, args).toBe(0);
  };
  /** The command a person runs in a second tab, with its keys and screen as pipes. */
  const prompt = (home: string, room = "/public", cwd = home, more = {}) => {
    const { child, ended } = start(home, "program fabsh --room " + room, cwd, more);
    let text = "";
    const chunks: (readonly [length: number, at: number])[] = [];
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (data) => {
        text += data;
        chunks.push([text.length, performance.now()]);
      });
    const count = (part: string) => text.split(part).length - 1;
    return {
      count,
      /** When the first of these words was on the screen. */
      at: (part: string) => {
        const end = text.indexOf(part) + part.length;
        return chunks.find(([length]) => length >= end)?.[1];
      },
      press: (keys: string) => child.stdin.write(keys),
      type: (line: string) => child.stdin.write(line + "\n"),
      see: (part: string, times = 1) =>
        wait(part + " in " + text, () => count(part) >= times).catch(() => {
          throw Error("Never saw " + part + " in " + JSON.stringify(text));
        }),
      close: async (code = 0) => {
        child.stdin.end();
        expect(await ended, text).toBe(code);
        return text;
      },
      ended: async () => [await ended, text] as const,
      kill: async () => {
        child.kill("SIGKILL");
        await ended;
      },
    };
  };
  /** What a fresh prompt shows: the whole room, once. */
  const history = async (cwd: string) => prompt(cwd).close();
  const transfer = async (from: string, to: string, name: string) =>
    copyFile(join(from, name + ".json"), join(to, name + ".json"));
  const socket = (home: string) => join(home, ".kalfa-mini", "room.sock");
  try {
    await Promise.all([mini, a, b].map((path) => mkdir(path, { mode: 0o700 })));
    const builder = spawn(process.execPath, ["src/build-mini.ts", install], {
      cwd: join(import.meta.dirname, ".."),
      stdio: "inherit",
    });
    expect((await once(builder, "close"))[0]).toBe(0);
    await writeFile(join(install, "lookup.mjs"), preload);
    const free = createServer().listen(0, "127.0.0.1");
    await once(free, "listening");
    const address = free.address();
    if (!address || typeof address === "string") throw Error("Missing port");
    free.close();
    await once(free, "close");
    // The documented setup, step by step.
    await step(mini, "project init mini.local 127.0.0.1 " + address.port);
    for (const home of [a, b]) await transfer(mini, home, "project");
    await step(b, "project candidate project.json");
    await transfer(b, a, "candidate");
    await step(a, "project invite project.json candidate.json");
    for (const home of [mini, b]) await transfer(a, home, "invitation");
    await step(b, "project accept invitation.json");
    for (const home of [mini, a]) await transfer(b, home, "answer");
    await step(a, "project finish answer.json");
    await transfer(a, mini, "members");
    let project = await service(mini, "project serve invitation.json answer.json members.json");
    for (const home of [a, b]) await transfer(mini, home, "connection");

    // No receiver yet, then one that is ready.
    expect(await prompt(a).ended()).toEqual([1, stopped + "\n"]);
    let left = await service(a, "up connection.json");
    let right = await service(b, "up connection.json");
    const guard = await lstat(socket(a));
    expect([guard.isSocket(), guard.mode & 0o077]).toEqual([true, 0]);

    // A post from A reaches B under A's name, with no program on the project.
    const first = prompt(a);
    first.type("#from a");
    await first.see("#  from a");
    const other = prompt(b);
    await other.see("#  from a");
    other.type("#from b");
    await other.see("#  from b");
    expect(await other.close()).toMatch(/ a +#  from a\n[^]* b +#  from b\n/u);

    // An import leaves the laptop, past its person's own saved choices. An installed project has no program in `/bin` yet, so
    // the project is the one that says no. Plant: give the prompt the door that knows only the laptop's own tree.
    const asking = prompt(a);
    asking.type("from /bin use help");
    await asking.see("The project could not accept this line.");
    await asking.close();

    // Closing and killing prompts leaves the receiver connected, and sends nothing twice.
    const second = prompt(a);
    await second.see("#  from b");
    await second.kill();
    await first.close();
    expect(await left.ask("sync")).toBe("synced");
    const again = prompt(a);
    await again.see("#  from b");
    expect(again.count("#  from a")).toBe(1);

    // Save the room from a tab in another folder than the receiver's.
    const work = join(temp, "work");
    await mkdir(work);
    const window = prompt(b, "/public", work, TTY);
    await window.see("> ");
    for (const [index, [typed, file]] of (
      [
        ["room.txt", join(work, "room.txt")],
        ["~/room.txt", join(b, "room.txt")],
        [join(temp, "whole.txt"), join(temp, "whole.txt")],
      ] as const
    ).entries()) {
      window.press("\x1b[5~");
      await window.see("e Export history", index + 1);
      window.press("e");
      await window.see("t Text   j JSON Lines", index + 1);
      window.press("t");
      await window.see("Save as: ", 1);
      window.press(typed + "\r");
      await window.see("Saved through ", index + 1);
      expect(await readFile(file, "utf8")).toContain("from a");
      expect((await lstat(file)).mode & 0o777).toBe(0o600);
      window.press("\x1b");
      await setTimeout(200);
    }
    window.press("\x04");
    expect((await window.ended())[0]).toBe(0);

    // Two joined prompts: each post reaches the other person in under a second.
    const joined = async (home: string, already = false) => {
      const tab = prompt(home, "/public", home, TTY);
      await tab.see("> ");
      tab.press("\x1b[5~");
      if (!already) {
        await tab.see("Join for updates");
        tab.press("j");
      }
      await tab.see("Joined for updates");
      tab.press("\x1b");
      await setTimeout(300);
      return tab;
    };
    const pace = async (from: typeof window, to: typeof window, names: readonly string[]) => {
      const took: number[] = [];
      for (const name of names) {
        const start = performance.now();
        from.press("#" + name + ".\r");
        await to.see("#  " + name + ".");
        took.push(Math.round((to.at("#  " + name + ".") ?? Infinity) - start));
        // Posts at uneven times, so a look every ten seconds cannot pass by luck.
        await setTimeout(100 + ((took.length * 370) % 900));
      }
      console.log("ms to the other prompt", took.join(" "));
      return took;
    };
    let tabs = [await joined(a), await joined(b)] as const;
    const names = Array.from({ length: 10 }, (_, i) => String(i));
    const took = [
      ...(await pace(
        tabs[0],
        tabs[1],
        names.map((n) => "ab" + n),
      )),
      ...(await pace(
        tabs[1],
        tabs[0],
        names.map((n) => "ba" + n),
      )),
    ];
    expect(took.filter((ms) => ms >= 1000)).toEqual([]);

    // The project restarts under them, then a receiver. Once each has answered one post, the next is as quick.
    await project.stop();
    await left.until("sync", "refused");
    project = await service(mini, "project serve");
    for (const side of [left, right]) await side.until("sync", "synced");
    took.push(...(await pace(tabs[0], tabs[1], ["cold restart", "restart"])).slice(1));
    // A post made while a laptop is away shows once it is back, before the slow look could be due.
    for (const n of ["one", "two", "three"]) {
      expect(await right.ask("offline")).toBe("offline");
      tabs[0].press("#missed " + n + ".\r");
      await tabs[0].see("#  missed " + n + ".");
      const start = performance.now();
      expect(await right.ask("online")).toBe("online");
      await tabs[1].see("#  missed " + n + ".");
      const ms = Math.round((tabs[1].at("#  missed " + n + ".") ?? Infinity) - start);
      console.log("ms after the return", ms);
      expect(ms).toBeLessThan(2000);
    }
    await right.stop();
    await tabs[1].ended();
    right = await service(b, "up");
    tabs = [tabs[0], await joined(b, true)];
    took.push(...(await pace(tabs[0], tabs[1], ["cold receiver", "receiver"])).slice(1));
    expect(took.slice(20).filter((ms) => ms >= 1000)).toEqual([]);
    for (const tab of tabs) {
      tab.press("\x04");
      expect((await tab.ended())[0]).toBe(0);
    }
    for (const n of names) expect(tabs[0].count("#  ba" + n + ".")).toBe(1);

    // The project goes away: Enter sends nothing. Its return sends nothing by itself.
    await project.stop();
    await left.until("sync", "refused");
    again.type("#away");
    await again.see("Offline · nothing sent");
    const early = prompt(a);
    await early.see("Waiting for project.");
    project = await service(mini, "project serve");
    await early.see("#  from b");
    expect(early.count("Waiting for project.")).toBe(1);
    expect(await early.close()).not.toContain("#  away");
    await left.until("sync", "synced");
    // The line is still there, so Enter alone sends it.
    again.type("");
    await again.see("#  away\n");
    await again.close();
    await right.until("sync", "synced");
    expect((await history(b)).split("#  away")).toHaveLength(2);

    // Again, with A removed before A's laptop is back.
    const last = prompt(a);
    await last.see("#  away");
    expect(await left.ask("offline")).toBe("offline");
    last.type("#too late");
    await last.see("Offline · nothing sent");
    expect(await left.ask("revoke-self")).toBe("saved");
    await transfer(a, mini, "remove");
    expect(await project.ask("apply remove.json")).toBe("revoked");
    expect(await left.ask("online")).toBe("online");
    last.type("");
    const [code, text] = await last.ended();
    expect(code, text).toBe(1);
    expect(text).toContain("Check this laptop’s access on the project computer. [os.access]\n");
    expect(await prompt(a).ended()).toEqual([
      1,
      "Check this laptop’s access on the project computer. [os.access]\n",
    ]);
    expect(await history(b)).not.toContain("too late");

    // A room that is not there and a room that is closed read the same.
    for (const room of ["/public/none", "public"])
      expect(await prompt(b, room).ended()).toEqual([
        1,
        "Couldn’t open " + room + ". Check the path and your access. [os.room]\n",
      ]);

    // The receiver stops, then dies, under an open prompt.
    for (const end of ["stop", "kill"] as const) {
      const open = prompt(b);
      await open.see("#  away");
      await right[end]();
      const [code, text] = await open.ended();
      expect([code, text.endsWith(stopped + "\n")], text).toEqual([1, true]);
      expect(await prompt(b).ended()).toEqual([1, stopped + "\n"]);
      if (end === "stop") right = await service(b, "up");
    }
    // The dead receiver left its socket. The next one takes its place, but nothing else's.
    expect((await lstat(socket(b))).isSocket()).toBe(true);
    right = await service(b, "up");
    expect(await history(b)).toContain("#  away");
    await right.stop();
    await writeFile(socket(b), "kept", { mode: 0o600 });
    await service(b, "up", "refused");
    expect(await readFile(socket(b), "utf8")).toBe("kept");
    expect(await prompt(b).ended()).toEqual([
      1,
      "Check the local computer’s saved state. [os.storage]\n",
    ]);
    await unlink(socket(b));
    await symlink(join(b, "elsewhere"), socket(b));
    await service(b, "up", "refused");
    expect((await lstat(socket(b))).isSymbolicLink()).toBe(true);
    await unlink(socket(b));
    right = await service(b, "up");
    await chmod(socket(b), 0o666);
    expect((await prompt(b).ended())[1]).toContain("[os.storage]");
    await chmod(socket(b), 0o600);
    await chmod(join(b, ".kalfa-mini"), 0o711);
    expect((await prompt(b).ended())[1]).toContain("[os.storage]");
    await chmod(join(b, ".kalfa-mini"), 0o700);
    await right.stop();
    await left.stop();
    await project.stop();
  } finally {
    for (const child of children) child.kill("SIGKILL");
    await rm(temp, { recursive: true, force: true });
  }
}, 240_000);
