import { createPrivateKey, randomUUID, X509Certificate } from "node:crypto";
import { link, lstat, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { BlockList } from "node:net";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

import { NodeHttpServer } from "@effect/platform-node";
import type { KeyId } from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Cause, Duration, Effect, Exit, Predicate, Schema, Scope, Stream } from "effect";
import { Socket } from "effect/socket";
import { generate } from "selfsigned";
import { WebSocket, WebSocketServer } from "ws";

import { approvalPage, untraced } from "./ApprovalPage.ts";
import { limit, makeAuthority } from "./Authority.ts";
import { gateway } from "./Connection.ts";
import type { ProjectHost } from "./Gateway.ts";
import { type HostSettings, policyOf, settings } from "./HostSettings.ts";
import { type PageOptions, withPage } from "./Passkey.ts";
import { directory } from "./Personal.ts";
import {
  certificate,
  ConnectionFailed,
  ProjectFile,
  strict,
  storage,
  trust,
} from "./ProjectFile.ts";
import { handoff } from "./Up.ts";

const stream = "os/authority";
const Private = Schema.Struct({
  root: Schema.String,
  project: Schema.String,
  key: Schema.String,
  cert: Schema.String,
});
const privateNetworks = new BlockList();
for (const [ip, mask] of [
  ["127.0.0.0", 8],
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["169.254.0.0", 16],
] as const)
  privateNetworks.addSubnet(ip, mask);
// Say why a session ended: 1001 for a stop, which the other side waits out, or
// 1011 for a refusal or failure, which ends it. A bare close would hide which.
const closeCode = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause) ? 1001 : 1011;
const socket = (create: () => WebSocket, wait: Duration.Duration) =>
  Socket.fromWebSocket(
    Effect.acquireRelease(Effect.sync(create), (ws, exit) =>
      Effect.sync(() => ws.close(closeCode(exit))),
    ),
    { disableReconnects: true, openTimeout: wait },
  );
export const dial = (wait: Duration.Duration) => (file: ProjectFile) =>
  socket(
    () =>
      new WebSocket(file.address, {
        ca: file.ca,
        followRedirects: false,
        rejectUnauthorized: true,
      }),
    wait,
  );
const issue = (ca: { key: string; cert: string }, hostname: string, expires: number) =>
  Effect.tryPromise({
    try: async () => {
      const leaf = await generate([{ name: "commonName", value: hostname }], {
        keyType: "ec",
        algorithm: "sha256",
        ca,
        notAfterDate: new Date(expires),
        extensions: [
          { name: "basicConstraints", cA: false, critical: true },
          { name: "keyUsage", digitalSignature: true },
          { name: "extKeyUsage", serverAuth: true },
          { name: "subjectAltName", altNames: [{ type: 2, value: hostname }] },
        ],
      });
      const cert = new X509Certificate(leaf.cert);
      if (
        !cert.verify(new X509Certificate(ca.cert).publicKey) ||
        !cert.checkHost(hostname, { subject: "never", wildcards: false })
      )
        throw new Error("inconsistent server certificate");
      return { key: leaf.private, cert: leaf.cert };
    },
    catch: trust,
  });

const endpoint = Schema.Struct({
  name: ProjectFile.fields.name,
  address: ProjectFile.fields.address,
});
export const validate = Effect.fnUntraced(function* ({ hostname, bind, port, name }: Endpoint) {
  if (!privateNetworks.check(bind) || !Number.isInteger(port) || port < 0 || port > 65535)
    return yield* trust();
  yield* Schema.decodeUnknownEffect(endpoint)({
    name,
    address: `wss://${hostname}:${port || 1}/`,
  }).pipe(Effect.mapError(trust));
});
/** What Node's server runs for each request that is no connection: the page's door, and no span that keeps its answers. */
export const mounted = Effect.fnUntraced(function* (door: Parameters<typeof approvalPage>[0]) {
  const scope = yield* Effect.scope;
  return yield* untraced(NodeHttpServer.makeHandler(approvalPage(door), { scope }));
});
const listen = Effect.fnUntraced(function* (
  host: ProjectHost,
  ca: typeof Private.Type,
  config: HostSettings,
  options: Endpoint,
  publish: Effect.Effect<void, ConnectionFailed>,
  limited: boolean,
) {
  const { hostname, bind, port, name } = options;
  const root = yield* certificate(ca.cert);
  const next = Effect.gen(function* () {
    const now = Date.now();
    if (root.validToDate.getTime() <= now) return yield* trust();
    return yield* issue(ca, hostname, now + config.leaf);
  });
  const leaf = yield* next;
  const server = yield* Effect.acquireRelease(
    Effect.try({ try: () => createServer(leaf), catch: storage }),
    (server) =>
      Effect.sync(() => {
        server.close();
        server.closeAllConnections();
      }),
  );
  const sockets = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocketServer({ server, path: "/" })),
    (wss) =>
      Effect.sync(() => {
        for (const client of wss.clients) client.terminate();
        wss.close();
      }),
  );
  const scope = yield* Effect.scope;
  let served = host;
  // The page's address needs the port, and the port opens before the page is ready. A request in between waits for it.
  const early: Parameters<Effect.Success<ReturnType<typeof mounted>>>[] = [];
  const keep = (...request: (typeof early)[number]) => void early.push(request);
  // Nobody is ever asked to trust an authority that could vouch for any site, so an old home has no page.
  if (limited) server.on("request", keep);
  const accept = Effect.fnUntraced(
    function* (ws: WebSocket) {
      const connection = yield* socket(() => ws, config.connectWait);
      return yield* gateway(served, connection, config.ping);
    },
    Effect.scoped,
    (effect) => Effect.ignore(effect),
  );
  let published = false;
  sockets.on("connection", (ws) => {
    if (!published) return ws.terminate();
    ws.on("error", () => ws.close());
    Effect.runFork(Effect.forkIn(accept(ws), scope));
  });
  yield* Effect.callback<void, ConnectionFailed>((resume) => {
    // ws forwards errors from the underlying listener, including a failed bind.
    sockets.on("error", (error) => resume(Effect.fail(storage(error))));
    server.listen(port, bind, () => resume(Effect.void));
  });
  const address = server.address();
  if (!address || typeof address === "string") return yield* storage();
  const file = ProjectFile.make({
    version: 1,
    name,
    project: host.project,
    address: `wss://${hostname}:${address.port}/`,
    ca: ca.cert,
  });
  // A failed bind leaves the previous authority current. Only serve the new
  // identity after its certificate is durable in the project history.
  yield* publish;
  if (limited) {
    const policy = yield* Effect.try({
      try: () => policyOf(`https://${hostname}:${address.port}`)!,
      catch: storage,
    });
    const { page } = config;
    const opened = yield* withPage(host, { ...page, policy, name, ledger: host.ledger });
    served = opened.host;
    const answer = yield* mounted({ ...page, policy, pages: opened.pages });
    server.off("request", keep).on("request", answer);
    for (const request of early) answer(...request);
  }
  published = true;
  const renew = Effect.gen(function* () {
    let current = leaf;
    for (;;) {
      const end = Math.min(
        new X509Certificate(current.cert).validToDate.getTime() - config.renew,
        root.validToDate.getTime(),
      );
      yield* Effect.sleep(end - Date.now());
      current = yield* next;
      yield* Effect.try({ try: () => server.setSecureContext(current), catch: storage });
    }
  });
  yield* Effect.forkScoped(
    renew.pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          server.close();
          for (const client of sockets.clients) client.terminate();
        }),
      ),
    ),
  );
  return file;
});
interface Endpoint {
  readonly hostname: string;
  readonly bind: string;
  readonly port: number;
  readonly name: string;
}

const temporaryId = Schema.is(Schema.String.check(Schema.isUUID(4)));
const stat = (path: string) =>
  lstat(path, { bigint: true }).catch((error: unknown) => {
    if (Predicate.hasProperty(error, "code") && error.code === "ENOENT") return undefined;
    throw error;
  });

// A crash between linking the revision and removing its temporary name leaves
// two links. Only remove a staging name for this revision and this exact file.
export const inspect = async (path: string, suffix: ".tmp" | "" = ".tmp") => {
  const info = await stat(path);
  if (!info || info.nlink !== 2n || !info.isFile()) return info;
  const folder = dirname(path);
  const prefix = basename(path) + ".";
  for (const name of await readdir(folder)) {
    if (!name.startsWith(prefix) || !name.endsWith(suffix)) continue;
    if (!temporaryId(name.slice(prefix.length, name.length - suffix.length))) continue;
    const other = join(folder, name);
    const staging = await stat(other);
    if (staging?.dev === info.dev && staging.ino === info.ino) {
      await rm(other, { force: true });
      break;
    }
  }
  return stat(path);
};

const save = async (path: string, value: typeof Private.Type) => {
  const staging = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(staging, JSON.stringify(value), { mode: 0o600, flag: "wx", flush: true });
    // Linking publishes complete contents without replacing a concurrent winner.
    await link(staging, path);
  } finally {
    await rm(staging, { force: true });
  }
};

// A retry may have found the complete file before its writer synced the directory.
const syncDirectory = async (path: string) => {
  const folder = await open(path, "r");
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
};

export function projectService(
  host: ProjectHost,
  ledger: Ledger["Service"],
  home = join(homedir(), ".kalfa", "authorities"),
) {
  const entries = Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(
    Effect.mapError(storage),
  );
  type Action = "setup" | "start" | { readonly previous: string };
  const authority = Effect.fnUntraced(function* (
    action: Action,
    config: HostSettings,
    hostname?: string,
  ) {
    const all = yield* entries;
    const prior = all.at(-1);
    const previous = all.at(-2)?.body;
    if (!prior && action !== "setup") return yield* trust();
    // Retrying a replacement after a lost reply names the same predecessor.
    // A request older than that cannot advance the chain.
    const replacing = typeof action === "object";
    if (
      replacing &&
      (!action.previous || (action.previous !== prior?.body && action.previous !== previous))
    )
      return yield* trust();
    const create = !prior || (replacing && action.previous === prior.body);
    const revision = create ? all.length + 1 : all.length;
    const folder = yield* directory(home);
    const path = join(folder, host.root + "-" + revision + ".json");
    const ca = yield* Effect.tryPromise({
      try: async () => {
        const info = await inspect(path);
        if (info) {
          if (
            !info.isFile() ||
            info.uid !== BigInt(process.geteuid?.() ?? -1) ||
            (info.mode & 0o077n) !== 0n ||
            info.nlink !== 1n
          )
            throw new Error("private authority required");
          return Schema.decodeUnknownSync(
            Schema.fromJsonString(Private),
            strict,
          )(await readFile(path, "utf8"));
        }
        if (!create || hostname === undefined) throw new Error("missing authority");
        const { project } = host;
        const expires = Date.now() + config.authority;
        const value = {
          root: host.root,
          project,
          ...(await makeAuthority({ project, hostname, expires })),
        };
        await save(path, value);
        return value;
      },
      catch: storage,
    });
    const cert = yield* certificate(ca.cert);
    if (
      ca.root !== host.root ||
      ca.project !== host.project ||
      (!create && prior?.body !== ca.cert) ||
      !(yield* Effect.try({
        try: () => cert.checkPrivateKey(createPrivateKey(ca.key)),
        catch: trust,
      }))
    )
      return yield* trust();
    if (create) yield* Effect.tryPromise({ try: () => syncDirectory(folder), catch: storage });
    const publish = create
      ? ledger
          .append(
            stream,
            EntryId.make(String(revision)),
            { type: "authority", body: ca.cert },
            { expectedRevision: Revision.make(all.length) },
          )
          .pipe(Effect.asVoid, Effect.mapError(storage))
      : Effect.void;
    return { ca, publish, previous };
  });
  const start = Effect.fnUntraced(function* (action: Action, options: Endpoint) {
    yield* validate(options);
    const config = yield* settings;
    const at = new URL(`https://${options.hostname}:${options.port}`).origin;
    // A laptop opens only a page at the address that it connects to.
    if (config.policy && config.policy.origin !== at)
      return yield* storage(new Error("a page's address has the name and port it listens on"));
    const { ca, publish } = yield* authority(action, config, options.hostname);
    const reach = limit(ca.cert, { ...host, hostname: options.hostname });
    // A browser would refuse every page of another name, so say it here.
    if (reach === "other")
      return yield* trust(new Error("the project's authority is for another name"));
    const scope = yield* Scope.fork(yield* Effect.scope);
    return yield* listen(host, ca, config, options, publish, reach === "exact").pipe(
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });
  const confirm = Effect.fnUntraced(function* (key: KeyId) {
    const { ca, previous } = yield* authority("start", yield* settings);
    if (typeof previous !== "string") return yield* trust();
    return yield* handoff(host, key, previous, ca.cert);
  });
  return {
    root: host.root,
    register: host.register,
    installAgents: host.installAgents,
    setup: (options: Endpoint) => start("setup", options),
    listen: (options: Endpoint) => start("start", options),
    replace: (options: Endpoint, previous: string) => start({ previous }, options),
    confirm,
    page: (options: PageOptions) => withPage(host, options),
  };
}
