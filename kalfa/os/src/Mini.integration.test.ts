import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  copyFile,
  link,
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
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";

// Only the harness sees this file. The normal installed command has no fault controls.
const preload = `
import dns from "node:dns";
import {existsSync} from "node:fs";
import {WebSocket} from "ws";
const lookup=dns.lookup;
let dropped=false;
dns.lookup=(host,...args)=>{
  if(!["mini.local","127.0.0.1"].includes(host)) throw Error("unexpected network");
  if(existsSync("broken")) return queueMicrotask(()=>args.at(-1)(Object.assign(Error(),{code:"EACCES"})));
  if(dropped) return queueMicrotask(()=>args.at(-1)(Object.assign(Error(),{code:"ENOTFOUND"})));
  return lookup("127.0.0.1",...args);
};
const send=WebSocket.prototype.send;
WebSocket.prototype.send=function(frame,...args){
  if(existsSync("broken")) return this.terminate();
  if(existsSync("silent")) return;
  if(existsSync("slow")) return void setTimeout(()=>send.call(this,frame,...args),1000);
  const body=JSON.parse(frame.toString());
  if(process.env.DROP && !dropped && body.params?.value?.op?._tag==="complete"){
    dropped=true;
    process.stdout.write('{"state":"dropped"}\\n');
    return this.close(1000);
  }
  return send.call(this,frame,...args);
};
`;
// Once the bundle is written, one input reads with EXTRA at its end. The checkout itself never
// changes, because other files build from it at the same time. Both snapshot readers pass here.
const change = `
import fs from "node:fs";
import {syncBuiltinESMExports} from "node:module";
const {readFile,readFileSync}=fs;
const after=(file,bytes)=>
  String(file).endsWith("/src/mini-bin.ts") && fs.existsSync(process.argv[2]+"/kalfa")
    ? Buffer.concat([bytes,Buffer.from(process.env.EXTRA)])
    : bytes;
fs.readFileSync=(file,...args)=>after(file,readFileSync(file,...args));
fs.readFile=(file,...args)=>{
  const done=args.pop();
  readFile(file,...args,(error,bytes)=>error ? done(error) : done(null,after(file,bytes)));
};
syncBuiltinESMExports();
`;
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      state: Schema.String,
      role: Schema.optionalKey(Schema.String),
      receipt: Schema.optionalKey(Schema.Json),
      issuer: Schema.optionalKey(Schema.String),
      target: Schema.optionalKey(Schema.String),
      actions: Schema.optionalKey(Schema.Int),
      admissions: Schema.optionalKey(Schema.Int),
      say: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);
const scenario = (lostLaptop: boolean) => async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "mini-")));
  const install = join(temp, "install");
  const mapper = join(install, "lookup.mjs");
  const homes = ["mini", "a", "b", "copy"].map((name) => join(temp, name));
  const [mini, a, b, copy] = [homes[0]!, homes[1]!, homes[2]!, homes[3]!] as const;
  const children = new Set<ReturnType<typeof spawn>>();
  const transfer = async (from: string, to: string, ...files: string[]) => {
    for (const file of files) await copyFile(join(from, file + ".json"), join(to, file + ".json"));
  };
  const run = (cwd: string, args: string, drop = false) => {
    const child = spawn(
      process.execPath,
      ["--import", mapper, join(install, "kalfa"), ...args.split(" ")],
      {
        cwd,
        env: {
          HOME: cwd,
          KALFA_HOME: temp,
          NODE_COMPILE_CACHE: join(temp, "cache"),
          ...(drop ? { DROP: "yes" } : {}),
        },
      },
    );
    children.add(child);
    const ended = once(child, "close").then(([code]) => {
      children.delete(child);
      return code;
    });
    let output = "";
    child.stderr.on("data", (data) => {
      output += data;
    });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const next = async () => {
      let line = await lines.next();
      // What setup still needs is a plain sentence, and this law is about the answers.
      for (; !line.done && !line.value.startsWith("{"); line = await lines.next())
        output += line.value;
      if (line.done) throw Error("No reply for " + args + " (exit " + String(await ended) + ")");
      output += line.value;
      return decode(line.value);
    };
    const ask = async (command: string, state: string) => {
      if (command) child.stdin.write(command + "\n");
      const result = await next();
      expect(result.state, command || args).toBe(state);
      return result;
    };
    // Ask again until the receiver has noticed the project leave or return.
    const until = async (command: string, state: string) => {
      const end = Date.now() + 15_000;
      for (;;) {
        child.stdin.write(command + "\n");
        const result = await next();
        if (result.state === state) return result;
        if (Date.now() > end) throw Error(command + " stayed " + result.state);
        await setTimeout(100);
      }
    };
    const close = async (code = 0) => {
      child.stdin.end();
      expect(await ended, args).toBe(code);
      expect(/sentinel|PRIVATE KEY|ed25519:|signature|words/u.test(output)).toBe(false);
    };
    const stop = async () => {
      await ask("stop", "stopped");
      await close();
    };
    return { ask, until, close, stop };
  };
  const step = async (cwd: string, args: string, ok = true) => {
    const child = run(cwd, args);
    await child.ask("", ok ? "saved" : "refused");
    await child.close(ok ? 0 : 1);
  };
  const init = (port: number) => "project init mini.local 127.0.0.1 " + port;
  const listener = createServer();
  try {
    await Promise.all(homes.map((path) => mkdir(path, { mode: 0o700 })));
    const builder = spawn(process.execPath, ["src/build-mini.ts", install], {
      cwd: join(import.meta.dirname, ".."),
      stdio: "inherit",
    });
    expect((await once(builder, "close"))[0]).toBe(0);
    expect((await lstat(join(install, "kalfa"))).mode & 0o777).toBe(0o755);
    await writeFile(mapper, preload);
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const address = listener.address();
    if (!address || typeof address === "string") throw Error("Missing port");
    const port = address.port;
    if (lostLaptop) {
      await step(mini, init(port));
      await Promise.all([a, b].map((home) => transfer(mini, home, "project")));
      await step(b, "project candidate project.json");
      await transfer(b, a, "candidate");
      await step(a, "project invite project.json candidate.json");
      for (const home of [b, mini]) await transfer(a, home, "invitation");
      await step(b, "project accept invitation.json");
      for (const home of [a, mini]) await transfer(b, home, "answer");
      await step(a, "project finish answer.json");
      await transfer(a, mini, "members");
      listener.close();
      await once(listener, "close");
      let projectHost = run(mini, "project serve invitation.json answer.json members.json");
      await projectHost.ask("", "ready");
      for (const home of [a, b]) await transfer(mini, home, "connection");
      const right = run(b, "up connection.json");
      const left = run(a, "up connection.json");
      await Promise.all([right.ask("", "ready"), left.ask("", "ready")]);
      await right.ask("export", "saved");
      await right.stop();
      await left.ask("export", "saved");
      await transfer(a, mini, "a");
      await transfer(b, mini, "b");
      await projectHost.ask("pair a.json b.json", "saved");
      await transfer(mini, a, "for-a");
      await left.ask("peer for-a.json", "saved");
      // A call waits for the laptop that is off.
      await left.ask("send r1 lost", "waiting");
      await left.ask("sync", "synced");
      await left.ask("status r1", "waiting");
      const list = async () => {
        const { say = [] } = await left.ask("computers", "computers");
        return say.map((row) => row.replaceAll(/\d+ \p{L}+ \d{4}/gu, "DAY"));
      };
      const own = "1 · a · added DAY · connected now · this computer";
      expect(await list()).toEqual([own, "2 · b · added DAY"]);
      expect((await left.ask("remove 2", "confirm")).say).toEqual([
        "Remove computer 2, b's? It can't connect again.",
        "Type remove 2 yes to do it.",
      ]);
      expect(await list()).toEqual([own, "2 · b · added DAY"]);
      expect((await left.ask("remove 2 yes", "removed")).say).toEqual(["Computer 2 is removed."]);
      // That call ends, and so does a new one. A itself stays connected.
      await left.ask("sync", "synced");
      await left.ask("status r1", "refused");
      await left.ask("send r2 lost", "waiting");
      await left.ask("sync", "synced");
      await left.ask("status r2", "refused");
      await step(b, "up connection.json", false);
      await projectHost.stop();
      projectHost = run(mini, "project serve");
      await projectHost.ask("", "ready");
      await left.until("sync", "synced");
      expect(await list()).toEqual([own, "2 · b · added DAY · removed DAY"]);
      expect((await left.ask("remove 2 yes", "already")).say).toEqual([
        "Computer 2 was already removed.",
      ]);
      await step(b, "up", false);
      await left.ask("edit r3 mine", "accepted");
      await left.ask("sync", "synced");
      await left.stop();
      await projectHost.stop();
      return;
    }
    await step(mini, init(port));
    const path = join(mini, "project.json");
    const project = await readFile(path, "utf8");
    // A lost reply can leave the completed output under both names.
    const staging = path + "." + crypto.randomUUID();
    await link(path, staging);
    await step(mini, init(port));
    expect((await lstat(path)).nlink).toBe(1);
    // An unrelated file sharing the same inode must never be removed or trusted.
    const alias = path + ".other";
    await link(path, alias);
    await step(mini, init(port), false);
    expect((await lstat(alias)).nlink).toBe(2);
    await unlink(alias);
    await writeFile(path, "sentinel");
    await step(mini, init(port), false);
    expect((await readFile(path, "utf8")) === "sentinel").toBe(true);
    await writeFile(path, project);
    await step(mini, init(port));
    expect((await readFile(join(mini, "project.json"), "utf8")) === project).toBe(true);

    await transfer(mini, b, "project");
    await transfer(mini, a, "project");
    await chmod(b, 0o755);
    await Promise.all([
      step(mini, init(port === 65535 ? 1 : port + 1), false),
      step(b, "project candidate project.json", false),
    ]);
    await chmod(b, 0o700);
    await step(b, "project candidate project.json");
    await transfer(b, a, "candidate");
    await step(a, "project invite project.json candidate.json");
    await transfer(a, b, "invitation");
    await transfer(a, mini, "invitation");
    await step(b, "project accept invitation.json");
    await transfer(b, a, "answer");
    await transfer(b, mini, "answer");
    await step(a, "project finish answer.json");
    await transfer(a, mini, "members");
    const serve = "project serve invitation.json answer.json members.json";
    await step(mini, serve, false);
    listener.close();
    await once(listener, "close");
    let projectHost = run(mini, serve);
    expect((await projectHost.ask("", "ready")).role).toBe("project");

    expect(await readFile(join(mini, "connection.json"), "utf8")).toContain('"name":"project"');
    for (const home of [a, b, copy]) await transfer(mini, home, "connection");
    const up = "up connection.json";

    await symlink(join(a, "connection.json"), join(a, "bad.json"));
    await Promise.all([
      step(mini, "project serve", false),
      step(copy, up, false),
      step(a, "up bad.json", false),
    ]);
    let left = run(a, up);
    let right = run(b, up, true);
    const first = await left.ask("", "ready");
    const second = await right.ask("", "ready");
    expect(first.issuer).toBeDefined();
    expect(first.issuer).not.toBe(second.issuer);
    expect(first.target).not.toBe(second.target);
    await step(a, up, false);
    await left.ask("export", "saved");
    await right.ask("export", "saved");
    await transfer(a, mini, "a");
    await transfer(b, mini, "b");
    await projectHost.ask("pair a.json b.json", "saved");
    await transfer(mini, a, "for-a");
    await transfer(mini, b, "for-b");
    await left.ask("peer for-a.json", "saved");
    await right.ask("peer for-b.json", "saved");
    await right.ask("offline", "offline");
    await left.ask("send r42 remote", "waiting");
    await left.ask("sync", "synced");
    await left.ask("status r42", "waiting");
    await projectHost.ask("forward a r42", "waiting");
    await right.ask("edit r42 local", "accepted");
    const inspect = async (child: typeof right, local: string) => {
      for (;;) {
        const seen = await child.ask("inspect " + local, "accepted");
        if (seen.actions) return seen;
      }
    };
    const local = await inspect(right, "b r42");
    expect(local).toMatchObject({
      admissions: 1,
      actions: 1,
      issuer: second.issuer,
    });
    await right.ask("online", "online");
    await right.ask("", "dropped");
    const original = await inspect(right, "a r42");
    expect(await inspect(right, "b r42")).toEqual(local);
    expect(original.receipt).not.toEqual(local.receipt);
    await right.ask("inspect r42", "refused");
    expect(original).toMatchObject({
      admissions: 1,
      actions: 1,
      issuer: first.issuer,
      target: second.target,
    });
    expect(original.receipt).toBeDefined();
    await projectHost.ask("forward a r42", "waiting");
    await left.stop();
    await right.stop();
    await projectHost.stop();
    for (const home of [a, b]) await unlink(join(home, "connection.json"));
    // Inspect only the exact receiver's saved model with its exclusive writer closed.
    const names = () => {
      const db = new DatabaseSync(join(b, ".kalfa-mini", "history.db"), { readOnly: true });
      try {
        return db
          .prepare(`SELECT json_extract(body, '$.record.state.states.last') AS name
          FROM ledger_entries WHERE stream = ? AND type = 'applied' AND name IS NOT NULL
          ORDER BY revision`)
          .all("journal/remember#" + second.target)
          .map((row) => row.name)
          .filter((name, index, all) => name !== all[index - 1]);
      } finally {
        db.close();
      }
    };
    expect(names()).toEqual(["local", "remote"]);
    const cold = run(b, "up");
    expect(await cold.ask("", "offline")).toMatchObject({
      issuer: second.issuer,
      target: second.target,
    });
    await cold.ask("edit b2 newer", "accepted");
    expect(await inspect(cold, "b2")).toMatchObject({
      actions: 1,
      admissions: 1,
      issuer: second.issuer,
    });
    expect(await inspect(cold, "a r42")).toEqual(original);
    expect(await inspect(cold, "b r42")).toEqual(local);
    await cold.stop();
    expect(names()).toEqual(["local", "remote", "newer"]);
    // The project is stopped and whole here, so only the word itself can refuse the old one.
    await step(mini, "mini serve", false);
    // A project installed before the rename saved the name mini. It opens with that name and keeps its file.
    const file = join(mini, "connection.json");
    const rename = async (from: string, to: string) => {
      const swap = (text: string) => text.replace(`"name":"${from}"`, `"name":"${to}"`);
      await writeFile(file, swap(await readFile(file, "utf8")));
      const db = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"));
      db.prepare(
        "UPDATE ledger_entries SET body = replace(body, ?, ?) WHERE stream = 'os/mini/published'",
      ).run(`"name":"${from}"`, `"name":"${to}"`);
      db.close();
    };
    await rename("project", "mini");
    const kept = await readFile(file, "utf8");
    expect(kept).toContain('"name":"mini"');
    projectHost = run(mini, "project serve");
    await projectHost.ask("", "ready");
    expect(await readFile(file, "utf8")).toBe(kept);
    await projectHost.stop();
    await rename("mini", "project");
    projectHost = run(mini, "project serve");
    await projectHost.ask("", "ready");
    right = run(b, "up");
    expect(await right.ask("", "ready")).toEqual(second);
    await right.ask("sync", "synced");
    // Short waits, so the faults below show soon.
    await writeFile(
      join(temp, "kalfa.toml"),
      '[project]\nretry-after = "100 millis"\n[transport]\nconnect-wait = "2 seconds"\n',
    );
    left = run(a, "up");
    expect(await left.ask("", "ready")).toEqual(first);
    await left.ask("sync", "synced");
    for (const seen of [
      await projectHost.ask("forward a r42", "accepted"),
      await left.ask("send r42 remote", "accepted"),
      await left.ask("status r42", "accepted"),
    ])
      expect(seen.receipt).toEqual(original.receipt);
    expect(await inspect(right, "a r42")).toEqual(original);
    expect(await inspect(right, "b r42")).toEqual(local);
    await left.ask("send r42 changed", "refused");
    await left.ask("sentinel", "refused");
    await right.ask("send r44 reverse", "waiting");
    await right.ask("sync", "synced");
    await left.ask("sync", "synced");
    await right.ask("sync", "synced");
    const reverse = await inspect(left, "r44");
    expect(reverse).toMatchObject({
      actions: 1,
      admissions: 1,
      issuer: second.issuer,
      target: first.target,
    });
    expect((await right.ask("status r44", "accepted")).receipt).toEqual(reverse.receipt);
    // Only the project stops. Both receivers must return with no command, and the
    // call saved meanwhile must reach the other computer once.
    await projectHost.stop();
    await Promise.all([left.until("sync", "refused"), right.until("sync", "refused")]);
    await left.until("send r45 away", "waiting");
    projectHost = run(mini, "project serve");
    await projectHost.ask("", "ready");
    await Promise.all([left.until("sync", "synced"), right.until("sync", "synced")]);
    const { receipt } = await left.until("status r45", "accepted");
    const arrived = await inspect(right, "a r45");
    expect(arrived).toMatchObject({
      actions: 1,
      admissions: 1,
      issuer: first.issuer,
      target: second.target,
    });
    expect(arrived.receipt).toEqual(receipt);
    expect(await inspect(right, "a r42")).toEqual(original);
    // An error that is never retried ends A's connection with a call still waiting.
    // Only a return that the project accepts lets A send again.
    await right.ask("offline", "offline");
    await left.ask("send r46 held", "waiting");
    await writeFile(join(a, "broken"), "");
    await left.until("status r46", "refused");
    await left.ask("send r47 back", "refused");
    await unlink(join(a, "broken"));
    await left.ask("offline", "offline");
    await left.ask("send r47 back", "refused");
    await left.ask("online", "online");
    await left.until("sync", "synced");
    await left.ask("send r47 back", "waiting");
    await right.ask("online", "online");
    // A link that has gone silent keeps the call and sends it on the next one.
    const settled = async (id: string) => {
      const { receipt } = await left.until("status " + id, "accepted");
      const seen = await inspect(right, "a " + id);
      expect(seen).toMatchObject({ actions: 1, admissions: 1, issuer: first.issuer });
      expect(seen.receipt).toEqual(receipt);
    };
    await settled("r46");
    await settled("r47");
    await writeFile(join(a, "silent"), "");
    await left.ask("send r48 quiet", "waiting");
    await unlink(join(a, "silent"));
    await settled("r48");
    await left.until("sync", "synced");
    // On a slow link the project refuses A's own sync while a send still queues behind it.
    await writeFile(join(a, "slow"), "");
    await setTimeout(200);
    await left.ask("revoke-self", "saved");
    await transfer(a, mini, "remove");
    await projectHost.ask("apply remove.json", "revoked");
    await left.ask("send r43 refused", "refused");
    await unlink(join(a, "slow"));
    // Let A's own sync meet the removal too, then try to come back.
    await setTimeout(500);
    await left.ask("offline", "offline");
    await left.ask("send r43 refused", "refused");
    await left.ask("online", "online");
    for (let tries = 0; tries < 5; tries++) {
      await left.ask("send r43 refused", "refused");
      await setTimeout(100);
    }
    await projectHost.ask("forward a r43", "absent");
    await right.ask("sync", "synced");
    await left.stop();
    // A removed laptop must not keep the project down for the other one.
    await projectHost.stop();
    projectHost = run(mini, "project serve");
    await projectHost.ask("", "ready");
    await right.until("sync", "synced");
    await step(a, "up", false);
    await projectHost.ask("forward a r42", "accepted");
    await projectHost.ask("apply remove.json", "revoked");
    await right.ask("sync", "synced");
    // A new link has just synced and rests for a second, so B's send hears of the removal first.
    await right.ask("revoke-self", "saved");
    await right.ask("offline", "offline");
    await right.ask("online", "online");
    await right.until("sync", "synced");
    await transfer(b, mini, "remove");
    await projectHost.ask("apply remove.json", "revoked");
    await right.ask("send r49 refused", "refused");
    // Leaving at once, before the receiver's own sync, must not forget that refusal.
    await right.ask("offline", "offline");
    await right.ask("send r50 refused", "refused");
    await right.ask("online", "online");
    await right.ask("send r50 refused", "refused");
    for (const id of ["r49", "r50"]) await projectHost.ask("forward b " + id, "absent");
    await right.close();
    expect(names()).toEqual(["local", "remote", "newer", "away", "held", "back", "quiet"]);
    await projectHost.stop();
  } finally {
    listener.close();
    for (const child of children) child.stdin?.end();
    await Promise.all([...children].map((child) => once(child, "close")));
    await rm(temp, { recursive: true, force: true });
  }
};
it(
  "P6 scenario: installed mini and receivers reopen after a lost completion and enforce live removal",
  scenario(false),
);
it(
  "P8 scenario: a laptop that is off is removed from another laptop, and stays out after the project restarts",
  scenario(true),
);

it("scenario: a mini build refuses an input that changes after its bundle is written", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "mini-change-")));
  const build = async (name: string, extra: string) => {
    const install = join(temp, name);
    const child = spawn(
      process.execPath,
      ["--import", join(temp, "change.mjs"), "src/build-mini.ts", install],
      {
        cwd: join(import.meta.dirname, ".."),
        env: { ...process.env, EXTRA: extra },
        stdio: ["ignore", "inherit", "pipe"],
      },
    );
    let errors = "";
    child.stderr.on("data", (data) => {
      errors += data;
    });
    const [code] = await once(child, "close");
    expect((await lstat(join(install, "kalfa"))).isFile(), errors).toBe(true);
    return { code, errors };
  };
  try {
    await writeFile(join(temp, "change.mjs"), change);
    const [same, changed] = await Promise.all([build("same", ""), build("changed", "\n")]);
    expect(same.code, same.errors).toBe(0);
    expect(changed.code, "a changed input must stop the build").toBe(1);
    expect(changed.errors).toMatch(/_tag: 'BuildError',\s+reason: 'input'/u);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

// Once the bundle is written, the second look at the inputs reads mini-bin.ts. The helper gains its line then, after
// the last run of the compiler that writes the bundle, so only a new look at the pack can see that the helper now runs.
const grow = `
import fs from "node:fs";
import {syncBuiltinESMExports} from "node:module";
const {readFileSync}=fs;
let grown=false;
fs.readFileSync=(file,...args)=>{
  if(!grown && String(file).endsWith("/src/mini-bin.ts") && fs.existsSync(process.argv[2]+"/kalfa")){
    grown=true;
    fs.appendFileSync(process.env.HELPER,process.env.EXTRA);
  }
  return readFileSync(file,...args);
};
syncBuiltinESMExports();
`;
it("scenario: a mini build looks at its packs again, and refuses one whose helper changed", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "mini-pack-")));
  const build = async (name: string, extra: string) => {
    const pack = join(temp, name);
    const install = join(temp, name + "-install");
    await mkdir(pack);
    await writeFile(
      join(pack, "package.json"),
      '{"name":"pack","version":"1.0.0","type":"module"}',
    );
    await writeFile(join(pack, "helper.ts"), "export const spare = 1;\n");
    // Two programs, as one alone never shares a run of the compiler.
    for (const program of ["ci", "review"])
      await writeFile(
        join(pack, program + ".fab.ts"),
        'import "./helper.ts";\nexport const declaration = 1;\nexport const implementation = 2;\n',
      );
    const child = spawn(
      process.execPath,
      ["--import", join(temp, "grow.mjs"), "src/build-mini.ts", install, "--pack", pack],
      {
        cwd: join(import.meta.dirname, ".."),
        env: { ...process.env, EXTRA: extra, HELPER: join(pack, "helper.ts") },
        stdio: ["ignore", "inherit", "pipe"],
      },
    );
    let errors = "";
    child.stderr.on("data", (data) => {
      errors += data;
    });
    const [code] = await once(child, "close");
    expect((await lstat(join(install, "kalfa"))).isFile(), errors).toBe(true);
    expect(await readFile(join(pack, "helper.ts"), "utf8")).toBe(
      "export const spare = 1;\n" + extra,
    );
    return { code, errors };
  };
  try {
    await writeFile(join(temp, "grow.mjs"), grow);
    const [same, changed] = await Promise.all([
      // The program does not use this line, so its version and the build stand.
      build("same", "export const more = 2;\n"),
      build("changed", "globalThis.grown = 1;\n"),
    ]);
    expect(same.code, same.errors).toBe(0);
    expect(changed.code, "a changed helper must stop the build").toBe(1);
    expect(changed.errors).toMatch(/_tag: 'BuildError',\s+reason: 'input'/u);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
