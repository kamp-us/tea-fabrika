// Throwaway. V1: `ci`, `read_ticket` and `changerequest` through the installed `kalfa`, on one SQLite file, over the same histories. Each phase
// is an operating system process of its own, and some are killed in the middle of a host call. `node trace.ts <checkout> <out.json>`
import { spawnSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = resolve(process.argv[2]!);
const here = join(root, "kalfa/program/prototype/setup-probe-b");
const folder = join(here, "outtrace");
// `REUSE=1` runs the histories again on the `kalfa` that is there.
const reuse = !!process.env["REUSE"];
rmSync(reuse ? join(folder, "runs") : folder, { recursive: true, force: true });
mkdirSync(join(folder, "runs"), { recursive: true });
/** A copy of the pack, so that each setup can note that it ran. The control has no setup, and gets the same copy. */
const pack = join(folder, "fabrika");
if (!reuse) cpSync(join(root, ".kalfa/packs/fabrika"), pack, { recursive: true, filter: (from) => !/node_modules|\.turbo|\.test/u.test(from) });
mkdirSync(join(pack, "node_modules/@kalfa"), { recursive: true });
if (!reuse) symlinkSync(join(root, "kalfa/program"), join(pack, "node_modules/@kalfa/program"));
if (!reuse) symlinkSync(join(root, "kalfa/quality"), join(pack, "node_modules/@kalfa/quality"));
let marked = 0;
for (const file of reuse ? [] : ["ci.fab.ts", "tickets/read_ticket.fab.ts", "changerequest.fab.ts"]) {
  const text = readFileSync(join(pack, file), "utf8");
  const next = text.replace(/(Program\.implement\(\s*declaration,\s*Program\.gen\(function\* \(\) \{)/u, `$1 (globalThis as unknown as { setups: Array<string> }).setups.push("${file}");`);
  if (next !== text) marked += 1;
  writeFileSync(join(pack, file), next);
}

writeFileSync(
  join(folder, "entry.ts"),
  `import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fromNodeSqlite, layer as sqlite } from "@kalfa/ledger/sqlite";
import { Program, Tool } from "@kalfa/program";
import { JournalLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Cause, Context, Effect, Exit, Layer, Schedule, Stream, Tracer } from "effect";
import { packs } from ${JSON.stringify(join(root, "kalfa/os/src/InstalledPacks.ts"))};
import { assemble } from ${JSON.stringify(join(root, "kalfa/os/src/build-pack.ts"))};
import { installed } from ${JSON.stringify(join(root, "kalfa/os/src/Pack.ts"))};
import { services } from ${JSON.stringify(join(root, "kalfa/os/src/build-proof.ts"))};
const [, , db, name, phase, log] = process.argv as any;
const setups: Array<string> = [];
Object.assign(globalThis, { setups });
const say = (kind: string, value: unknown) => appendFileSync(log, JSON.stringify([kind, value]) + "\\n");
/** Every call of the host so far, in this process and the ones before it. */
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\\n").map((line) => JSON.parse(line)).filter(([kind]) => kind === "call").map(([, value]) => value) : []);
const token = (operation: string, n: number) => {
  const seen = new Map(calls().filter((call: any) => call.operation === operation).map((call: any) => [call.input.token.id, call.input.token]));
  return [...seen.values()][n] as any;
};
const c = (n: number) => String(n).padStart(40, "0");
const step = (_tag: string, data: unknown, id: string) => Program.deliver({ _tag, data } as any, { id: Program.DeliveryId.make(id), metadata: { from: "trace" } } as any);
const who = { job: "J1", turn: "t1" };
const id = (n: number) => \`d\${n}\`;
const kill = Effect.sync(() => { say("killed", name); process.exit(9); });
const die = (once: string) => Effect.suspend(() => calls().filter((call: any) => call.operation === once).length % 2 === 1 ? Effect.die(new Error("the host broke")) : Effect.void);
type Phase = { messages: () => ReadonlyArray<any>; host?: Record<string, (input: any) => Effect.Effect<any>> };
const quiet = () => Effect.void;
const brief = { ticket: 7, revision: 1, author: { _tag: "human", id: "a" }, title: "Tea", titleVersion: 1, body: "", bodyVersion: 1, criteria: [], status: "triage", assignmentVersion: 1, links: [] };
const histories: Record<string, { program: string; args?: unknown; phases: ReadonlyArray<Phase> }> = {
  ci: { program: "ci", phases: [
    { messages: () => [step("observe", { commit: c(1) }, id(1)), step("check", { commit: c(1) }, id(2))], host: { observe: quiet, check: () => kill } },
    { messages: () => [step("@observed", Tool.succeed(token("observe", 0), { _tag: "passed", commit: c(1) }), id(3))], host: { observe: quiet, check: quiet } },
    { messages: () => [step("@checked", Tool.succeed(token("check", 0), { _tag: "failed", why: "lint exit 1" }), id(4)), step("@observed", Tool.succeed(token("observe", 0), { _tag: "passed", commit: c(1) }), id(3)), step("observe", { commit: c(2) }, id(5))], host: { observe: () => die("observe"), check: quiet } },
    { messages: () => [step("@observed", Tool.succeed(token("observe", 1), { _tag: "unchecked", commit: c(2) }), id(6)), step("check", { commit: c(3) }, id(7))], host: { observe: quiet, check: quiet } },
    { messages: () => [step("@checked", Tool.succeed(token("check", 1), { _tag: "canceled", account: null }), id(8))], host: { observe: quiet, check: quiet } },
  ] },
  read_missing: { program: "read_ticket", args: { ticket: 7 }, phases: [
    { messages: () => [step("@wake", {}, id(1))], host: { read_ticket: () => kill } },
    { messages: () => [step("@wake", {}, id(1)), step("@wake", {}, id(2))], host: { read_ticket: () => Effect.as(Effect.suspend(() => calls().length === 2 ? Effect.die(new Error("the host broke")) : Effect.void), { _tag: "missing", why: "No local ticket" }) } },
    { messages: () => [], host: { read_ticket: () => kill } },
  ] },
  read_found: { program: "read_ticket", args: { ticket: 7 }, phases: [
    { messages: () => [step("@wake", {}, id(1))], host: { read_ticket: () => Effect.succeed({ _tag: "found", brief }) } },
    { messages: () => [step("@wake", {}, id(1))], host: { read_ticket: () => kill } },
  ] },
  read_refused: { program: "read_ticket", args: { ticket: 7 }, phases: [
    { messages: () => [step("@wake", {}, id(1))], host: { read_ticket: () => Effect.succeed({ _tag: "failed", reason: "denied" }) } },
  ] },
  read_wrong_args: { program: "read_ticket", args: { ticket: -7 }, phases: [{ messages: () => [step("@wake", {}, id(1))], host: { read_ticket: () => kill } }] },
  writer: { program: "changerequest", args: { repository: "o/r", branch: "b", target: "main" }, phases: [
    { messages: () => [step("push", { ...who, parent: c(1), commits: [c(2)] }, id(1)), step("propose", { ...who, base: c(1), commits: [c(2)] }, id(2))], host: { publish: () => kill, outcome: () => Effect.succeed(null), outside: () => Effect.succeed(null) } },
    { messages: () => [step("push", { ...who, parent: c(2), commits: [c(3)] }, id(3))], host: { publish: quiet, outcome: () => Effect.succeed(null), outside: () => Effect.succeed(null) } },
    { messages: () => [step("@published", Tool.succeed(token("publish", 0), { request: id(2), answer: { _tag: "pushed", repository: "o/r", change: 5, patchSet: 1, commit: c(2), account: "bot" } }), id(4)), step("push", { ...who, parent: c(2), commits: [c(3)] }, id(5))], host: { publish: () => die("publish"), outcome: () => Effect.succeed(null), outside: () => Effect.succeed(null) } },
    { messages: () => [step("push", { ...who, parent: c(3), commits: [c(4)] }, id(6)), step("@wake", {}, id(7))], host: { publish: quiet, outcome: () => Effect.succeed({ _tag: "pushed", repository: "o/r", change: 5, patchSet: 2, commit: c(3), account: "bot" }), outside: () => Effect.succeed({ repository: "o/r", change: 5, sets: [{ patchSet: 3, commit: c(9), account: "ada" }] }) } },
    { messages: () => [step("@published", Tool.succeed(token("publish", 1), { request: id(5), answer: { _tag: "pushed", repository: "o/r", change: 5, patchSet: 2, commit: c(3), account: "bot" } }), id(8)), step("@published", Tool.succeed(token("publish", 2), { request: id(6), answer: { _tag: "moved", expected: c(3), found: c(9), head: null } }), id(9)), step("push", { ...who, parent: c(3), commits: [c(4)] }, id(10))], host: { publish: quiet, outcome: () => Effect.succeed(null), outside: () => Effect.succeed(null) } },
  ] },
};
const history = histories[name]!;
const now = history.phases[Number(phase)]!;
const [{ files }] = packs as any;
const pack: any = await Effect.runPromise(assemble("fabrika", files).pipe(Effect.provide(services)));
const found: any = [...installed(pack)!.values()].map((room) => room.get(history.program)).find(Boolean);
const { program, supervise, declaration }: any = await Effect.runPromise(found.load);
Program.inspect(declaration);
say("opened", { programs: files.filter((file: any) => file.path.endsWith(".ts")).length, calls: calls().length === 0 || Number(phase) > 0 ? 0 : calls().length });
appendFileSync(log + ".setups", JSON.stringify(["at opening", setups.length]) + "\\n");
/** The host: one provider for each declared need, by the declaration's own contract. */
const host = Context.mergeAll(...declaration.needs.map(({ service, contract }: any) =>
  Context.make(service, { contract, call: (input: unknown) => Effect.suspend(() => { say("call", { operation: contract.operation, input }); return now.host![contract.operation]!(input); }) }))) as any;
class Noted extends Tracer.NativeSpan {
  override end(at: bigint, exit: any) { super.end(at, exit); say("span", [this.name, Object.fromEntries(this.attributes), Exit.isSuccess(exit) ? "ok" : String(Cause.squash(exit.cause))]); }
}
const tracer = Tracer.make({ span: (options) => new Noted(options as any) });
const args = history.args === undefined ? [] : [history.args];
const run: any = supervise({ restart: Schedule.recurs(3) })(...args)(Stream.fromIterable(now.messages()));
const exit: any = await Effect.runPromiseExit(run.pipe(
  Stream.runForEach((shown: unknown) => Effect.sync(() => say("output", shown))),
  Effect.provide(Layer.mergeAll(JournalLedger.layer(), SupervisorLedger.layer).pipe(Layer.provide(sqlite(fromNodeSqlite(new DatabaseSync(db)))))),
  Effect.provide(host),
  Effect.withTracer(tracer),
) as any);
say("end", Exit.isSuccess(exit) ? "ok" : (Cause.squash(exit.cause) as any)?.path ? Cause.squash(exit.cause) : String(Cause.squash(exit.cause)));
appendFileSync(log + ".setups", JSON.stringify(["ran", setups.length]) + "\\n");
void program;
process.exit(0);
`,
);
const start = performance.now();
const built = reuse ? { status: 0, stdout: "", stderr: "" } : spawnSync(process.execPath, ["src/build-mini.ts", join(folder, "dist"), "--entry", join(folder, "entry.ts"), "--pack", pack], { cwd: join(root, "kalfa/os"), encoding: "utf8" });
if (built.status !== 0) throw new Error(built.stdout + built.stderr);
const buildMs = Math.round(performance.now() - start);

const phases = { ci: 5, read_missing: 3, read_found: 2, read_refused: 1, read_wrong_args: 1, writer: 5 };
const setups: Record<string, unknown> = {};
const one = async (name: string, count: number) => {
  const db = join(folder, "runs", name + ".db");
  const log = join(folder, "runs", name + ".log");
  for (let phase = 0; phase < count; phase += 1) {
    const said = await new Promise<string>((done) => {
      const child = spawn(process.execPath, [join(folder, "dist/kalfa"), db, name, String(phase), log]);
      let text = "";
      child.stderr.on("data", (more) => (text += more));
      child.stdout.on("data", (more) => (text += more));
      child.on("close", (code) => done(code === 0 || code === 9 ? "" : "exit " + code + " " + text));
    });
    if (said) throw new Error(name + " phase " + phase + ": " + said);
  }
  setups[name] = existsSync(log + ".setups") ? readFileSync(log + ".setups", "utf8").trim().split("\n").map((line) => JSON.parse(line).join(" ")) : [];
  const database = new DatabaseSync(db);
  const tables = database.prepare("select name from sqlite_master where type = 'table' order by name").all() as Array<{ name: string }>;
  const saved = Object.fromEntries(tables.map(({ name }) => [name, database.prepare(`select * from "${name}"`).all().map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : value])))]));
  return [name, { trace: readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)), saved }] as const;
};
const said = Object.fromEntries(await Promise.all(Object.entries(phases).map(([name, count]) => one(name, count))));
// Drawn ids and points in time differ on every run. Each becomes a name, by its first place.
const plain = Object.fromEntries(Object.entries(said).map(([name, value]) => {
  const ids = new Map<string, string>();
  const named = (id: string) => ids.get(id) ?? (ids.set(id, "id" + ids.size), ids.get(id)!);
  return [name, JSON.parse(JSON.stringify(value)
    // An entry's id holds a delivery id, written in base64.
    .replaceAll(/(message|applied):(WyJ[\w-]+)/gu, (_, kind, text) => kind + ":" + Buffer.from(text, "base64url").toString().replaceAll('"', "'"))
    .replaceAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gu, named)
    .replaceAll(/(\\*"(?:traceId|spanId)\\*":\\*")([0-9a-f]{16,32})/gu, (_, key, id) => key + named(id))
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "TIME").replaceAll(/\b1[78]\d{11}\b/gu, "0"))];
}));
writeFileSync(process.argv[3]!, JSON.stringify(plain, null, 1) + "\n");
console.log(JSON.stringify({ marked, buildMs, setups }, null, 1));
