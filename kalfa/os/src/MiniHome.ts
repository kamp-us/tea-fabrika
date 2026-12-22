import { lstat, readFile, readdir, writeFile, link, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { Device, HumanId, KeyId, ProjectId, Sheet } from "@kalfa/identity";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process } from "@kalfa/program";
import { Signer } from "@kalfa/secrets";
import * as File from "@kalfa/secrets/file";
import * as Slots from "@kalfa/secrets/ledger";
import { Effect, Equal, Layer, Option, Predicate, Schema } from "effect";

import { acquire, Computer, owner } from "./Computer.ts";
import { answer, finish, invite, pin, saved, Setup, transfer } from "./MiniMember.ts";
import { attachPersonal, directory } from "./Personal.ts";
import { setupKey } from "./Preparation.ts";
import { access, storage, strict } from "./ProjectFile.ts";
import { inspect, validate } from "./ProjectTLS.ts";

const root = homedir();
export const folder = join(root, ".kalfa-mini");
export const file = join(folder, "history.db");
const io = <T>(f: () => Promise<T>) => Effect.tryPromise({ try: f, catch: storage });
const exists = (path: string) =>
  lstat(path).catch((error: unknown) => {
    if (Predicate.hasProperty(error, "code") && error.code === "ENOENT") return undefined;
    throw error;
  });
const check = async (path: string, publishing = false): Promise<boolean> => {
  const info = await exists(path);
  if (info && (!info.isFile() || info.uid !== process.geteuid?.() || (info.mode & 0o077) !== 0))
    throw new Error("Private file required");
  if (info && info.nlink !== 1) {
    if (!publishing || (await inspect(path, ""))?.nlink !== 1n)
      throw new Error("Private file required");
    return check(path);
  }
  return info !== undefined;
};
/** The text of a private file: the person's own, with one name, and closed to everybody else. */
export const read = (path: string) =>
  io(async () => {
    if (!(await check(path))) throw new Error("Missing transfer");
    return readFile(path, "utf8");
  });
export const publication = (value: Schema.Json, prior?: string) => {
  const contents = JSON.stringify(value);
  if (prior === undefined) return contents;
  if (prior !== contents) throw new Error("Conflicting handoff");
  return undefined;
};
const write = (path: string, value: Schema.Json) =>
  io(async () => {
    const prior = (await check(path, true)) ? await readFile(path, "utf8") : undefined;
    const contents = publication(value, prior);
    if (contents === undefined) return;
    const staging = path + "." + crypto.randomUUID();
    await writeFile(staging, contents, { mode: 0o600, flag: "wx", flush: true });
    try {
      await link(staging, path);
    } finally {
      await unlink(staging);
    }
  });
export const publish = (name: string, value: Schema.Json) =>
  write(join(root, name + ".json"), value);
export const input = (name: string) => read(join(root, name + ".json"));
export const load = <T extends keyof typeof Setup.cases>(tag: T, name: string = tag) =>
  input(name).pipe(Effect.flatMap((value) => transfer(tag, value)));
export const recall = Effect.fnUntraced(function* <T extends keyof typeof Setup.cases>(
  ledger: Ledger["Service"],
  tag: T,
) {
  const prior = yield* saved(ledger, tag);
  if (Option.isNone(prior)) return yield* storage();
  return yield* transfer(tag, JSON.stringify(prior.value));
});
const Intent = Schema.TaggedUnion({
  mini: {
    project: ProjectId,
    hostname: Schema.NonEmptyString,
    bind: Schema.NonEmptyString,
    port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  },
  laptop: { project: ProjectId, role: Schema.Literals(["a", "b"]) },
});
type Intent = typeof Intent.Type;
const marker = join(folder, "profile");
export const credential = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  human: HumanId,
  create: boolean,
  name: "os/device" | "os/invite" | "os/command",
) {
  const existing = yield* saved(ledger, name);
  if (!create && Option.isNone(existing)) return yield* storage();
  const { signer, services } = setupKey(name, human, create && Option.isNone(existing));
  const device = yield* signer.pipe(
    Effect.provide(
      services(File.store).pipe(
        Layer.provide(
          Layer.mergeAll(
            File.layer({ home: folder, settings: { routes: [] } }),
            Signer.layer,
            Slots.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger))),
          ),
        ),
      ),
    ),
    Effect.mapError(storage),
  );
  yield* pin(ledger, name, device.key);
  return device;
});
export const profile = Effect.fnUntraced(function* (first?: Intent) {
  if (process.cwd() !== root) return yield* storage();
  yield* directory(root);
  const fresh = !(yield* io(() => exists(folder)));
  if (fresh) {
    if (!first) return yield* access();
    const allowed =
      first._tag === "mini"
        ? []
        : first.role === "a"
          ? ["project.json", "candidate.json"]
          : ["project.json"];
    if ((yield* io(() => readdir(root))).some((name) => !allowed.includes(name)))
      return yield* storage();
  }
  yield* directory(folder);
  if (fresh && first) yield* write(marker, first);
  const intent = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(Intent),
    strict,
  )(yield* read(marker)).pipe(Effect.mapError(storage));
  if (first && !Equal.equals(first, intent)) return yield* access();
  const existing = yield* io(() => check(file));
  if (!existing && !fresh) return yield* storage();
  for (const suffix of ["-wal", "-journal", "-shm"]) yield* io(() => check(file + suffix));
  const db = yield* acquire(file).pipe(Effect.mapError(storage));
  const ledger = yield* Ledger.pipe(
    Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))),
    Effect.mapError(storage),
  );
  const { project } = intent;
  const computer =
    intent._tag === "mini"
      ? Computer.cases.project.make({ project, place: Process.Place.make("mini") })
      : Computer.cases.personal.make({
          project,
          owner: HumanId.make(intent.role),
          place: Process.Place.make("personal"),
        });
  const issuer = yield* owner(ledger, computer).pipe(Effect.mapError(storage));
  yield* pin(ledger, "intent", intent);
  const human = HumanId.make(intent._tag === "mini" ? "a" : intent.role);
  const key = (name: "os/device" | "os/invite" | "os/command") =>
    credential(ledger, human, !!first, name);
  const device = yield* key(intent._tag === "mini" ? "os/command" : "os/device");
  return { intent, ledger, computer, issuer, device, key, human, project };
});
export const init = Effect.fnUntraced(function* (hostname: string, bind: string, port: number) {
  if (!port) return yield* access();
  yield* validate({ hostname, bind, port, name: "mini" });
  const prior = yield* io(() => exists(marker));
  const project = prior
    ? (yield* Schema.decodeUnknownEffect(
        Schema.fromJsonString(Intent),
        strict,
      )(yield* read(marker)).pipe(Effect.mapError(storage))).project
    : ProjectId.make(crypto.randomUUID());
  const { ledger, device } = yield* profile(
    Intent.cases.mini.make({ project, hostname, bind, port }),
  );
  const request = Setup.cases.project.make({ project, command: device.key });
  yield* pin(ledger, "project", request);
  yield* publish("project", request);
});
export const prepare = Effect.fnUntraced(function* (
  action: "invite" | "candidate" | "accept" | "finish",
) {
  const initial =
    action === "candidate" || action === "invite" ? yield* load("project") : undefined;
  const role = action === "invite" || action === "finish" ? "a" : "b";
  const { ledger, computer, issuer, project, human, device, key } = yield* profile(
    initial ? Intent.cases.laptop.make({ project: initial.project, role }) : undefined,
  );
  if (!Computer.guards.personal(computer) || human !== role) return yield* access();
  const request = initial ?? (yield* recall(ledger, "project"));
  yield* pin(ledger, "project", request);
  const old = yield* saved(ledger, "sheet");
  const sheet = Option.isSome(old)
    ? yield* Schema.decodeUnknownEffect(KeyId)(old.value).pipe(Effect.mapError(storage))
    : (yield* Sheet.make(Sheet.Label.make("mini"))).key;
  yield* pin(ledger, "sheet", sheet);
  const local = yield* attachPersonal(ledger, issuer, computer, folder);
  const p = yield* local.prepare(project, human, device);
  yield* pin(ledger, "computer", p);
  const provide = Effect.provideService(Device, device);
  const send = Effect.fnUntraced(function* (record: typeof Setup.Type) {
    yield* pin(ledger, record._tag, record);
    yield* publish(record._tag, record);
  });
  if (action === "candidate")
    return yield* send(
      Setup.cases.candidate.make({
        project,
        device: device.key,
        invite: (yield* key("os/invite")).key,
      }),
    );
  const candidate =
    action === "invite" ? yield* load("candidate") : yield* recall(ledger, "candidate");
  if (action === "invite") {
    const record = yield* invite(request, candidate, sheet).pipe(provide);
    yield* pin(ledger, "candidate", candidate);
    return yield* send(record);
  }
  if (action === "accept") {
    const invitation = yield* load("invitation");
    const response = yield* answer(
      request,
      candidate,
      invitation,
      p,
      sheet,
      yield* key("os/invite"),
    ).pipe(provide);
    yield* pin(ledger, "invitation", invitation);
    return yield* send(response);
  }
  const response = yield* load("answer");
  const record = yield* finish(
    request,
    candidate,
    yield* recall(ledger, "invitation"),
    response,
    p,
  ).pipe(provide);
  yield* pin(ledger, "answer", response);
  yield* send(record);
});
