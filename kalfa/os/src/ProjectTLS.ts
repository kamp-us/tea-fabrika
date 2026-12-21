import { createPrivateKey, X509Certificate } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { BlockList } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

import type { KeyId } from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Duration, Effect, Predicate, Schema, Stream } from "effect";
import { Socket } from "effect/socket";
import { generate } from "selfsigned";
import { WebSocket, WebSocketServer } from "ws";

import { gateway } from "./Connection.ts";
import type { ProjectHost } from "./Gateway.ts";
import { type HostSettings, settings } from "./HostSettings.ts";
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
const socket = (create: () => WebSocket, wait: Duration.Duration) =>
  Socket.fromWebSocket(
    Effect.acquireRelease(Effect.sync(create), (ws) => Effect.sync(() => ws.close())),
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

const listen = Effect.fnUntraced(function* (
  host: ProjectHost,
  ca: typeof Private.Type,
  config: HostSettings,
  options: Endpoint,
) {
  const { hostname, bind, port, name } = options;
  if (!privateNetworks.check(bind) || !Number.isInteger(port) || port < 0 || port > 65535)
    return yield* trust();
  yield* Schema.decodeUnknownEffect(ProjectFile)({
    version: 1,
    name,
    project: host.project,
    address: `wss://${hostname}:${port || 1}/`,
    ca: ca.cert,
  }).pipe(Effect.mapError(trust));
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
  const accept = Effect.fnUntraced(
    function* (ws: WebSocket) {
      const connection = yield* socket(() => ws, config.connectWait);
      return yield* gateway(host, connection, config.ping);
    },
    Effect.scoped,
    (effect) => Effect.ignore(effect),
  );
  sockets.on("connection", (ws) => {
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

export function projectService(
  host: ProjectHost,
  ledger: Ledger["Service"],
  home = join(homedir(), ".kalfa", "authorities"),
) {
  const entries = Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(
    Effect.mapError(storage),
  );
  const authority = Effect.fnUntraced(function* (
    action: "setup" | "start" | "replace",
    config: HostSettings,
  ) {
    const all = yield* entries;
    const prior = all.at(-1);
    const create = !prior || action === "replace";
    if (!prior && action !== "setup") return yield* trust();
    const revision = create ? all.length + 1 : all.length;
    const folder = yield* directory(home);
    const path = join(folder, host.root + "-" + revision + ".json");
    const ca = yield* Effect.tryPromise({
      try: async () => {
        const info = await lstat(path).catch((error: unknown) => {
          if (Predicate.hasProperty(error, "code") && error.code === "ENOENT") return undefined;
          throw error;
        });
        if (info) {
          if (
            !info.isFile() ||
            info.uid !== process.geteuid?.() ||
            (info.mode & 0o077) !== 0 ||
            info.nlink !== 1
          )
            throw new Error("private authority required");
          return Schema.decodeUnknownSync(
            Schema.fromJsonString(Private),
            strict,
          )(await readFile(path, "utf8"));
        }
        if (!create) throw new Error("missing authority");
        const fresh = await generate([{ name: "commonName", value: host.project }], {
          keyType: "ec",
          algorithm: "sha256",
          notAfterDate: new Date(Date.now() + config.authority),
          extensions: [
            { name: "basicConstraints", cA: true, critical: true, pathLenConstraint: 0 },
            { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
          ],
        });
        const value = {
          root: host.root,
          project: host.project,
          key: fresh.private,
          cert: fresh.cert,
        };
        await writeFile(path, JSON.stringify(value), { mode: 0o600, flag: "wx", flush: true });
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
    if (create)
      yield* ledger
        .append(
          stream,
          EntryId.make(String(revision)),
          { type: "authority", body: ca.cert },
          { expectedRevision: Revision.make(all.length) },
        )
        .pipe(Effect.mapError(storage));
    return ca;
  });
  const start = (action: "setup" | "start" | "replace") =>
    Effect.fnUntraced(function* (options: Endpoint) {
      const config = yield* settings;
      const ca = yield* authority(action, config);
      return yield* listen(host, ca, config, options);
    });
  const confirm = Effect.fnUntraced(function* (key: KeyId) {
    const all = yield* entries;
    const previous = all.at(-2)?.body;
    if (typeof previous !== "string") return yield* trust();
    const ca = yield* authority("start", yield* settings);
    return yield* handoff(host, key, previous, ca.cert);
  });
  return {
    register: host.register,
    setup: start("setup"),
    listen: start("start"),
    replace: start("replace"),
    confirm,
  };
}
