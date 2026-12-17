// Real HTTP servers on loopback ports for the laws that run git over HTTP (F28): one in front of a bare repository, by `git http-backend`, git's own CGI
// program, that asks Basic authentication for a login or for none; one that only redirects; and one that only counts what reaches it, as a proxy would see
// it. Each server records every request's method, path and headers, so a law can see which login, which header or which request arrived where. A real
// server on a real port, so only an integration law imports this file.
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Config, Context, Effect, Layer, Ref as Cell, type Scope, Stream } from "effect";
import * as Base64 from "effect/encoding/Base64";
import { HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** One request a server saw: its method, its path with the query, and every header by its lower-case name. */
export interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** A server on a loopback port: where it listens, and what reached it. */
export interface Server {
  /** `http://127.0.0.1:<port>`, with no path. */
  readonly origin: string;
  readonly port: number;
  readonly seen: Effect.Effect<ReadonlyArray<Seen>>;
}

/** The login a server asks for. */
export interface Login {
  readonly username: string;
  readonly password: string;
}

/** The path a served repository answers at. */
export const REPOSITORY_PATH = "/repo.git";

const decoder = new TextDecoder();

const encoder = new TextEncoder();

// A server on an ephemeral loopback port that records each request and then answers it with `answer`.
const listen = (
  answer: (
    request: HttpServerRequest.HttpServerRequest,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
): Effect.Effect<Server, never, Scope.Scope> =>
  Effect.gen(function* () {
    const server = Context.get(yield* Layer.build(NodeHttpServer.layerTest), HttpServer.HttpServer);
    const seen = yield* Cell.make<ReadonlyArray<Seen>>([]);

    yield* server.serve(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;

        yield* Cell.update(seen, (all) => [
          ...all,
          { method: request.method, url: request.url, headers: { ...request.headers } },
        ]);

        return yield* answer(request);
      }),
    );

    if (!("port" in server.address)) {
      return yield* Effect.die("the test server has no port");
    }

    return {
      origin: `http://127.0.0.1:${server.address.port}`,
      port: server.address.port,
      seen: Cell.get(seen),
    };
  }).pipe(Effect.orDie);

/** A server that answers `502` to everything, and records it: the place a proxy setting would send a request, which must stay empty. */
export const counting: Effect.Effect<Server, never, Scope.Scope> = listen(() =>
  Effect.succeed(HttpServerResponse.empty({ status: 502 })),
);

/** A server that answers every request `302` to the same path and query on `target`, an origin as `Server.origin` gives it. */
export const redirecting = (target: string): Effect.Effect<Server, never, Scope.Scope> =>
  listen((request) =>
    Effect.succeed(
      HttpServerResponse.empty({ status: 302, headers: { location: `${target}${request.url}` } }),
    ),
  );

// What a CGI program printed: its header lines, a blank line, then the body.
const parseCgi = (output: Uint8Array) => {
  const text = decoder.decode(output);
  const end = text.indexOf("\r\n\r\n");
  const headers: Record<string, string> = {};

  for (const line of (end === -1 ? "" : text.slice(0, end)).split("\r\n")) {
    const colon = line.indexOf(":");

    if (colon > 0) {
      headers[line.slice(0, colon).toLowerCase()] = line.slice(colon + 1).trim();
    }
  }

  return {
    headers,
    body: end === -1 ? output : output.subarray(encoder.encode(text.slice(0, end + 4)).length),
  };
};

/**
 * A server in front of the bare repository at `repository`, served at `REPOSITORY_PATH` by `git http-backend`. With a `login` it answers `401` to a
 * request that does not carry that login as Basic authentication, and with none it answers every request.
 */
export const serving = (
  repository: string,
  login: Login | undefined,
): Effect.Effect<
  Server,
  never,
  Scope.Scope | ChildProcessSpawner.ChildProcessSpawner | Path.Path
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Path.Path;
    const searchPath = yield* Config.String("PATH").pipe(Effect.orDie);
    const expected =
      login === undefined
        ? undefined
        : `Basic ${Base64.encode(`${login.username}:${login.password}`)}`;

    return yield* listen((request) =>
      Effect.gen(function* () {
        if (expected !== undefined && request.headers["authorization"] !== expected) {
          return HttpServerResponse.empty({
            status: 401,
            headers: { "www-authenticate": 'Basic realm="repo"' },
          });
        }

        const at = request.url.indexOf("?");
        const pathname = at === -1 ? request.url : request.url.slice(0, at);
        const body = new Uint8Array(yield* request.arrayBuffer);

        const env: Record<string, string> = {
          PATH: searchPath,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_SYSTEM: "/dev/null",
          GIT_HTTP_EXPORT_ALL: "1",
          GIT_PROJECT_ROOT: path.dirname(repository),
          REQUEST_METHOD: request.method,
          PATH_INFO: pathname.replace(REPOSITORY_PATH, `/${path.basename(repository)}`),
          QUERY_STRING: at === -1 ? "" : request.url.slice(at + 1),
          CONTENT_TYPE: request.headers["content-type"] ?? "",
          CONTENT_LENGTH: String(body.length),
          REMOTE_ADDR: "127.0.0.1",
          SERVER_PROTOCOL: "HTTP/1.1",
          GATEWAY_INTERFACE: "CGI/1.1",
        };

        for (const [name, header] of [
          ["HTTP_CONTENT_ENCODING", request.headers["content-encoding"]],
          ["HTTP_GIT_PROTOCOL", request.headers["git-protocol"]],
        ] as const) {
          if (header !== undefined) {
            env[name] = header;
          }
        }

        const output = yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make("git", ["http-backend"], {
                extendEnv: false,
                env,
                stdin: Stream.make(body),
              }),
            );

            const [stdout, , code] = yield* Effect.all(
              [
                Stream.mkUint8Array(handle.stdout),
                Stream.mkUint8Array(handle.stderr),
                handle.exitCode,
              ],
              { concurrency: 3 },
            );

            return code === 0 ? stdout : new Uint8Array();
          }),
        );

        const parsed = parseCgi(output);
        const status = Number.parseInt(parsed.headers["status"] ?? "200", 10);
        const { status: _status, "content-type": contentType, ...headers } = parsed.headers;

        return HttpServerResponse.uint8Array(parsed.body, {
          status,
          headers,
          ...(contentType === undefined ? {} : { contentType }),
        });
      }).pipe(Effect.orDie),
    );
  });
