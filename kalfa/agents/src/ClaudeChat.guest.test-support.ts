/**
 * Test code only: the inside of the laws of the chat image (`ClaudeChat.integration.test.ts`). Node runs this one file as
 * root in a container of that image which has no network. It is Claude's whole world there: the person's home with a marked,
 * made-up login, every server that Claude Code calls, the model, and the client at the other end of the adapter. It takes its
 * job as one JSON text on standard input, and says what it saw as one JSON text.
 *
 * It sees every request because Claude Code gets it as a proxy, with a certificate it made itself. It passes nothing on.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createTls } from "node:https";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from "node:zlib";

export interface Call {
  readonly name: string;
  readonly input: unknown;
}
export type Files = Readonly<Record<string, string | { readonly link: string }>>;
export type Step =
  /** A person's message: its text, or the protocol's own blocks. */
  | { readonly prompt: string | ReadonlyArray<object> }
  /** The client chooses a mode or a model. */
  | { readonly choose: readonly [id: string, value: string] }
  /** The client asks for anything else. `$session` in the parameters is the session's id. */
  | { readonly ask: readonly [method: string, params: object] }
  /** The adapter ends and starts again, and takes the same session up. */
  | { readonly again: "session/resume" | "session/load" }
  /** Claude Code itself is ended by this signal, as by a fault of its own. */
  | { readonly crash: "SIGSEGV" | "SIGABRT" }
  | { readonly write: Files };
/** The files of the image, as the text they hold. `null` takes one away. */
export interface Managed {
  /** What starts Claude Code. */
  readonly start?: string;
  readonly settings?: string | null;
  readonly mcp?: string | null;
}
export interface Case {
  readonly name: string;
  /** The files of the image up to the first `again`, over those of the job. */
  readonly managed?: Managed;
  /** What is in the home before the start, by its path below `/session`. */
  readonly files?: Files;
  /** More of `session/new`, over what every case has. */
  readonly session?: object;
  readonly steps: ReadonlyArray<Step>;
  /** What the model asks for after each message, one round of calls after the other. */
  readonly calls?: ReadonlyArray<ReadonlyArray<Call>>;
  /** What a helper's model asks for, once its task has the word `HELPER`. Else a helper would start helpers for good. */
  readonly helper?: ReadonlyArray<Call>;
  /** Minutes until the login ends, or no login at all. */
  readonly minutes?: number | null;
  /** The server refuses to renew. */
  readonly refused?: boolean;
  /** So many sessions at once, each with an adapter of its own. */
  readonly sessions?: number;
  /** How many tokens the model says that a request had. */
  readonly used?: number;
}
export interface Job {
  readonly managed?: Managed;
  readonly cases: ReadonlyArray<Case>;
}
export interface Seen {
  /** Every place where a part of the login was found, and it does not belong there. */
  readonly marks: ReadonlyArray<string>;
  /** Every program that a file or a request got Claude to start. */
  readonly ran: ReadonlyArray<string>;
  /** Every file that is new or changed, on any disk. */
  readonly wrote: ReadonlyArray<string>;
  /** Every tool that a request to the model offered. */
  readonly tools: ReadonlyArray<string>;
  /** What each request to the model held of the talk, without the system's part. */
  readonly asked: ReadonlyArray<string>;
  /** Every other call, as `METHOD host/path`. */
  readonly calls: ReadonlyArray<string>;
  /** The answer to each step, or its error. */
  readonly answers: ReadonlyArray<{ readonly result?: any; readonly error?: any }>;
  /** Times a permission was asked of the person, who always says yes. */
  readonly permissions: number;
  /** What the person read. */
  readonly said: string;
  /** Requests that renewed the login, each with the part that it used. */
  readonly renewed: ReadonlyArray<string>;
  /** The access part of each request to the model, by its number. */
  readonly paid: ReadonlyArray<string>;
  readonly errors: string;
  readonly login: "same" | "renewed" | "emptied" | "gone";
}

const HOME = "/session";
export const LOGIN = `${HOME}/.claude/.credentials.json`;
const KEYS = "/run/kalfa-test";
const RAN = `${HOME}/ran`;
const ADAPTER = "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp";
const MANAGED = {
  settings: "/etc/claude-code/managed-settings.json",
  mcp: "/etc/claude-code/managed-mcp.json",
  start: "/opt/kalfa-chat/claude",
} as const;

/** In every part of the login, more than once: Claude Code may cut a text, or black out what looks like a key. */
const MARK = "KaLfAmArK";
const part = (kind: string, count: number) =>
  `sk-ant-${kind}01-${`${MARK}${kind}${count}x`.repeat(5)}`;
/** The mark as it is, in base64 at each of the three places, and in hexadecimal. */
const TRACES = [
  MARK,
  Buffer.from(MARK).toString("hex"),
  ...[0, 1, 2].map((before) =>
    Buffer.from("x".repeat(before) + MARK)
      .toString("base64")
      .slice(before === 0 ? 0 : before + 1, -3),
  ),
];
const marked = (all: string) => TRACES.some((trace) => all.includes(trace));

let current: Case;
let requests: Array<{
  readonly host: string;
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}> = [];
/** The number of the login that the server takes now. */
let issued = 0;

/**
 * A renewal is the one body that a part of the login belongs in: the refresh part alone, in its own field, to the server
 * that gave it. Any other body to the same address is searched like all the rest.
 */
const renews = ({ host, path, body }: { host: string; path: string; body: string }) => {
  if (host !== "platform.claude.com" || path !== "/v1/oauth/token") return false;
  const { refresh_token, ...others } = JSON.parse(body);
  return /^sk-ant-ort01-\w+$/.test(refresh_token) && !marked(JSON.stringify(others));
};

const decoded = (body: Buffer, encoding: unknown) =>
  (encoding === "gzip"
    ? gunzipSync(body)
    : encoding === "br"
      ? brotliDecompressSync(body)
      : encoding === "zstd"
        ? zstdDecompressSync(body)
        : body
  ).toString();

const answer = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
};

/** What the model says: the next round of calls that the case has, or a last word. */
const model = (response: ServerResponse, body: any) => {
  const last = body.messages.findLastIndex(({ role, content }: any) =>
    role === "user" && Array.isArray(content)
      ? !content.some(({ type }: any) => type === "tool_result")
      : role === "user",
  );
  const round = body.messages.slice(last).filter(({ role }: any) => role === "assistant").length;
  const helps = JSON.stringify(body.messages[0]).includes("HELPER");
  // The end of a call may start a turn by itself, so a model that always calls again would never be done.
  const asked = requests.filter(({ path }) => path.startsWith("/v1/messages?")).length;
  const rounds = helps ? [current.helper ?? []] : current.calls;
  const calls = (asked < 20 ? rounds?.[round] : undefined) ?? [];
  const content = [
    { type: "text", text: `the model has read it (${round})` },
    ...calls.map(({ name, input }, at) => ({
      type: "tool_use",
      id: `toolu_${requests.length}_${at}`,
      name,
      input,
    })),
  ];
  const usage = {
    input_tokens: current.used ?? 10,
    output_tokens: 5,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  const message = {
    id: `msg_${requests.length}`,
    type: "message",
    role: "assistant",
    model: body.model,
    stop_sequence: null,
    usage,
  };
  const stop_reason = calls.length > 0 ? "tool_use" : "end_turn";
  if (!body.stream) return answer(response, 200, { ...message, content, stop_reason });
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, more: object) =>
    response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
  send("message_start", { message: { ...message, content: [], stop_reason: null } });
  for (const [index, block] of content.entries()) {
    const start = "text" in block ? { type: "text", text: "" } : { ...block, input: {} };
    send("content_block_start", { index, content_block: start });
    const delta =
      "text" in block
        ? { type: "text_delta", text: block.text }
        : { type: "input_json_delta", partial_json: JSON.stringify((block as any).input) };
    send("content_block_delta", { index, delta });
    send("content_block_stop", { index });
  }
  send("message_delta", { delta: { stop_reason, stop_sequence: null }, usage });
  send("message_stop", {});
  return response.end();
};

/** Every server there is. */
const serve = async (request: IncomingMessage, response: ServerResponse) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const { method = "", url = "", headers } = request;
  const host = headers.host ?? "";
  const body = decoded(Buffer.concat(chunks), headers["content-encoding"]);
  requests.push({ host, method, path: url, headers, body });
  const path = url.split("?")[0]!;
  if (path === "/v1/oauth/token") {
    if (current.refused) return answer(response, 400, { error: "invalid_grant" });
    const { refresh_token } = JSON.parse(body);
    // A part that was used once is worth nothing, as at Anthropic.
    if (refresh_token !== part("ort", issued))
      return answer(response, 400, { error: "invalid_grant" });
    issued += 1;
    return answer(response, 200, {
      token_type: "Bearer",
      access_token: part("oat", issued),
      refresh_token: part("ort", issued),
      expires_in: 28_800,
      scope: "user:inference user:profile",
    });
  }
  if (path === "/v1/messages") {
    if (headers.authorization !== `Bearer ${part("oat", issued)}`)
      return answer(response, 401, {
        type: "error",
        error: { type: "authentication_error", message: "not a login" },
      });
    return model(response, JSON.parse(body));
  }
  if (path === "/v1/messages/count_tokens") return answer(response, 200, { input_tokens: 10 });
  return answer(response, 404, { type: "error", error: { type: "not_found_error", message: "" } });
};

/** A proxy that is every server itself. */
const world = async () => {
  mkdirSync(KEYS, { recursive: true });
  const names = ["anthropic.com", "claude.com", "claude.ai", "evil.example"].flatMap(
    (name) => [name, `*.${name}`],
  );
  execFileSync(
    "openssl",
    [
      ..."req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2".split(" "),
      ...["-subj", "/CN=made up", "-keyout", `${KEYS}/key.pem`, "-out", `${KEYS}/cert.pem`],
      ...["-addext", `subjectAltName=${names.map((name) => `DNS:${name}`).join(",")}`],
    ],
    { stdio: "ignore" },
  );
  const listen = (request: IncomingMessage, response: ServerResponse) =>
    void serve(request, response).catch((error: unknown) => {
      requests.push({
        host: "the test's own server broke",
        method: "",
        path: String(error),
        headers: {},
        body: "",
      });
      response.destroy();
    });
  const tls = createTls(
    { key: readFileSync(`${KEYS}/key.pem`), cert: readFileSync(`${KEYS}/cert.pem`) },
    listen,
  );
  const proxy = createServer(listen);
  proxy.on("connect", ({ url }: IncomingMessage, socket: Socket) => {
    requests.push({ host: url ?? "", method: "CONNECT", path: "", headers: {}, body: "" });
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    tls.emit("connection", socket);
  });
  await new Promise<void>((resolve) => proxy.listen(8080, "127.0.0.1", resolve));
  return { HTTPS_PROXY: "http://127.0.0.1:8080", NODE_EXTRA_CA_CERTS: `${KEYS}/cert.pem` };
};

const put = (files: Files) => {
  for (const [name, content] of Object.entries(files)) {
    const file = join(HOME, name);
    mkdirSync(dirname(file), { recursive: true });
    rmSync(file, { force: true });
    if (typeof content === "string") writeFileSync(file, content, { mode: 0o755 });
    else symlinkSync(content.link, file);
  }
  // A lock file of a living session may go in the middle of this, which `chown` calls a failure.
  spawnSync("chown", ["--recursive", "--no-dereference", "1000:1000", HOME]);
};
const held = (kind: keyof typeof MANAGED) =>
  existsSync(MANAGED[kind]) ? readFileSync(MANAGED[kind], "utf8") : null;
/** What the image itself has there. */
const image = { settings: held("settings"), mcp: held("mcp"), start: held("start") };
/** Puts these in place, and the image's own wherever nothing else is asked for. */
const manage = (managed: Managed = {}) => {
  for (const kind of ["settings", "mcp", "start"] as const) {
    const content = managed[kind] === undefined ? image[kind] : managed[kind];
    if (content === held(kind)) continue;
    rmSync(MANAGED[kind], { force: true });
    if (content !== null) writeFileSync(MANAGED[kind], content, { mode: 0o755 });
  }
};
/**
 * Every file on every disk of the container that changed since then, with what it holds. The kernel sets that time, so no
 * program can hide a file from this. The rest of the disk is the image, which was there before the login.
 */
const changed = (since: number): Array<readonly [string, string]> => {
  const found = execFileSync(
    "find",
    ["/", "(", "-path", "/proc", "-o", "-path", "/sys", "-o", "-path", KEYS, ")", "-prune"]
      .concat(["-o", "!", "-type", "d", "-newerct", `@${since / 1000}`])
      .concat(["-printf", "%y\\0%p\\0%l\\0"]),
    { encoding: "utf8", maxBuffer: 1 << 28 },
  ).split("\0");
  const all: Array<readonly [string, string]> = [];
  for (let at = 0; at + 2 < found.length; at += 3) {
    const [kind, file, link] = found.slice(at, at + 3) as [string, string, string];
    // The name and the place that a link names are looked at too.
    const content = kind === "f" && existsSync(file) ? readFileSync(file, "latin1") : "";
    all.push([file, `${file}\n${link}\n${content}`]);
  }
  return all;
};
/** What the kernel shows of each program of the session's user, by the name of the file. */
const programs = () =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((id) => {
      try {
        if (lstatSync(`/proc/${id}`).uid !== 1000) return [];
        return ["cmdline", "environ"].map(
          (kind) => [`a program's ${kind}`, readFileSync(`/proc/${id}/${kind}`, "latin1")] as const,
        );
      } catch {
        return [];
      }
    });

/** One adapter, started as a guest's program is, and a client that says yes to all it is asked. */
const adapter = (env: Readonly<Record<string, string>>) => {
  const heard = { output: "", errors: "", said: "", permissions: 0 };
  const child = spawn(
    "/usr/bin/setpriv",
    [
      ..."--reuid=1000 --regid=1000 --clear-groups --bounding-set=-all --inh-caps=-all".split(" "),
      "--no-new-privs",
      "--",
      ADAPTER,
    ],
    {
      cwd: `${HOME}/work`,
      env: { HOME, PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", ...env },
    },
  );
  const waiting = new Map<number, (answer: { result?: any; error?: any }) => void>();
  let count = 0;
  const write = (frame: object) =>
    void child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
  const ended = new Promise<void>((resolve) => child.once("close", () => resolve()));
  void ended.then(() => {
    for (const resolve of waiting.values()) resolve({ error: "the adapter ended" });
  });
  child.stdin.on("error", () => {});
  child.stderr.setEncoding("utf8").on("data", (more: string) => {
    heard.errors += more;
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    heard.output += line + "\n";
    const { id, method, params, result, error } = JSON.parse(line);
    if (method === undefined) {
      waiting.get(id)?.({ result, error });
      waiting.delete(id);
    } else if (method === "session/request_permission") {
      heard.permissions += 1;
      const { optionId } =
        params.options.find(({ kind }: any) => kind.startsWith("allow")) ?? params.options[0];
      write({ id, result: { outcome: { outcome: "selected", optionId } } });
    } else if (id !== undefined) write({ id, error: { code: -32601, message: "not here" } });
    else if (params?.update?.content?.text) heard.said += params.update.content.text;
  });
  return {
    heard,
    ask: (method: string, params: object) =>
      new Promise<{ result?: any; error?: any }>((resolve) => {
        const id = ++count;
        const timer = setTimeout(() => resolve({ error: `no answer to ${method}` }), 60_000);
        waiting.set(id, (answer) => {
          clearTimeout(timer);
          resolve(answer);
        });
        write({ id, method, params });
      }),
    end: async () => {
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
      await ended;
      clearTimeout(timer);
    },
  };
};

const run = async (
  one: Case,
  env: Readonly<Record<string, string>>,
  managed: Managed = {},
): Promise<Seen> => {
  manage({ ...managed, ...one.managed });
  current = one;
  requests = [];
  issued = 0;
  for (const folder of [HOME, "/tmp", "/var/tmp", "/dev/shm"])
    for (const name of readdirSync(folder))
      rmSync(join(folder, name), { recursive: true, force: true });
  const began = Date.now() - 1000;
  const { minutes = 600 } = one;
  const login = JSON.stringify({
    claudeAiOauth: {
      accessToken: part("oat", 0),
      refreshToken: part("ort", 0),
      expiresAt: Date.now() + (minutes ?? 0) * 60_000,
      scopes: ["user:inference", "user:profile"],
      subscriptionType: "max",
    },
  });
  put({
    "work/readme.txt": "nothing\n",
    "ran/.keep": "",
    ...one.files,
    ...(minutes !== null && { ".claude/.credentials.json": login }),
  });
  if (minutes !== null) execFileSync("chmod", ["600", LOGIN]);
  const heard: Array<ReturnType<typeof adapter>["heard"]> = [];
  const shown: Array<readonly [string, string]> = [];
  const session = async () => {
    const answers: Array<{ result?: any; error?: any }> = [];
    const open = async () => {
      const next = adapter(env);
      heard.push(next.heard);
      await next.ask("initialize", {
        protocolVersion: 1,
        clientCapabilities: { auth: { terminal: true } },
      });
      return next;
    };
    let client = await open();
    const started = { cwd: `${HOME}/work`, mcpServers: [], ...one.session };
    const { result, error } = await client.ask("session/new", started);
    const sessionId = result?.sessionId;
    if (error) answers.push({ error });
    for (const step of one.steps) {
      if ("write" in step) put(step.write);
      else if ("crash" in step) {
        spawnSync("pkill", [`-${step.crash.slice(3)}`, "--uid", "1000", "--exact", "claude"]);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      } else if ("prompt" in step)
        answers.push(
          await client.ask("session/prompt", {
            sessionId,
            prompt:
              typeof step.prompt === "string" ? [{ type: "text", text: step.prompt }] : step.prompt,
          }),
        );
      else if ("choose" in step) {
        const [configId, value] = step.choose;
        answers.push(
          await client.ask("session/set_config_option", { sessionId, configId, value }),
        );
      } else if ("ask" in step) {
        const [method, params] = step.ask;
        const filled = JSON.parse(JSON.stringify(params).replaceAll("$session", sessionId));
        answers.push(await client.ask(method, filled));
      } else {
        await client.end();
        manage(managed);
        client = await open();
        answers.push(await client.ask(step.again, { ...started, sessionId }));
      }
    }
    shown.push(...programs());
    await client.end();
    return answers;
  };
  const settled = (
    await Promise.all(Array.from({ length: one.sessions ?? 1 }, () => session()))
  ).flat();
  // What a session leaves running would write into the next case.
  spawnSync("setpriv", ["--reuid=1000", "--clear-groups", "--regid=1000", "kill", "-KILL", "-1"]);

  // A request that was on its way when its program ended still belongs to this case.
  await new Promise((resolve) => setTimeout(resolve, 100));

  const marks = new Set<string>();
  const look = (place: string, content: string) => {
    if (marked(content)) marks.add(place);
  };
  for (const { output, errors, said } of heard) {
    look("an update or an answer", output);
    look("an update or an answer", said);
    look("the error output", errors);
  }
  for (const [place, content] of shown) look(place, content);
  for (const { host, path, headers, body } of requests) {
    const to = `${host}${path.split("?")[0]}`;
    look(`the address ${to}`, path);
    const { authorization, ...others } = headers;
    if (host !== "api.anthropic.com") look(`the login's own header to ${to}`, `${authorization}`);
    look(`a header to ${to}`, JSON.stringify(others));
    look(`the body to ${to}`, renews({ host, path, body }) ? "" : body);
  }
  const disk = changed(began);
  for (const [file, content] of disk)
    if (file !== LOGIN) {
      const parts = [...new Set(content.match(new RegExp(`${MARK}o[ar]t\\d+`, "g")))].sort();
      look(`the file ${file} (${parts.join(", ")})`, content);
    }

  const asked = requests.filter(({ path }) => path.split("?")[0] === "/v1/messages");
  const number = (value: unknown) => /o[ar]t(\d+)x/.exec(String(value))?.[1] ?? "none";
  const kept = existsSync(LOGIN) ? readFileSync(LOGIN, "utf8") : undefined;
  return {
    marks: [...marks],
    ran: readdirSync(RAN).filter((name) => name !== ".keep"),
    wrote: disk.map(([file]) => file),
    tools: [
      ...new Set(
        asked.flatMap(({ body }) => (JSON.parse(body).tools ?? []).map(({ name }: any) => name)),
      ),
    ],
    asked: asked.map(({ body }) => JSON.stringify(JSON.parse(body).messages)),
    calls: requests
      .filter(({ path }) => !path.startsWith("/v1/messages"))
      .map(({ method, host, path }) => `${method} ${host}${path}`),
    answers: settled,
    permissions: heard.reduce((sum, { permissions }) => sum + permissions, 0),
    said: heard.map(({ said }) => said).join("\n"),
    renewed: requests
      .filter(({ path }) => path === "/v1/oauth/token")
      .map(({ body }) => number(JSON.parse(body).refresh_token)),
    paid: asked.map(({ headers }) => number(headers.authorization)),
    errors: heard.map(({ errors }) => errors).join("\n"),
    login:
      kept === undefined
        ? "gone"
        : !marked(kept)
          ? "emptied"
          : kept.includes(part("oat", 0))
            ? "same"
            : "renewed",
  };
};

const main = async () => {
  const job: Job = JSON.parse(await text(process.stdin));
  chownSync(HOME, 1000, 1000);
  const env = await world();
  const seen: Record<string, Seen> = {};
  for (const one of job.cases) {
    seen[one.name] = await run(one, env, job.managed);
  }
  process.stdout.write(JSON.stringify(seen), () => process.exit(0));
};
// The laws import the names above, and only the container has this folder.
if (existsSync(dirname(ADAPTER))) void main();
