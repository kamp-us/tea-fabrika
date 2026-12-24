/**
 * Test code only: the inside of the laws of the chat image (`ClaudeChat.integration.test.ts`). Node runs this one file as
 * root in a container of that image which has no network. It is Claude's whole world there: the person's home with a marked,
 * made-up login, every server that Claude Code calls, the model, and the client at the other end of the adapter. It takes its
 * job as one JSON text on standard input, and says what it saw as one JSON text.
 *
 * It sees every request because every name leads to it, with a certificate it made itself. It passes nothing on.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createSocket } from "node:dgram";
import { once } from "node:events";
import {
  appendFileSync,
  chownSync,
  existsSync,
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
import { dirname, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { text } from "node:stream/consumers";
import { brotliDecompressSync, gunzipSync, zstdDecompressSync } from "node:zlib";

export interface Call {
  readonly name: string;
  readonly input: unknown;
}
/** A file's text, a link, or lines for the end of a saved talk, where `$last` is the id of its last message. */
export type Files = Readonly<
  Record<string, string | { readonly link: string } | { readonly append: string }>
>;
export type Step =
  /** A person's message: its text, or the protocol's own blocks. */
  | { readonly prompt: string | ReadonlyArray<object> }
  /** The client chooses a mode or a model. */
  | { readonly choose: readonly [id: string, value: string] }
  /** The client asks for anything else. `$session` in the parameters is the session's id. */
  | { readonly ask: readonly [method: string, params: object] }
  /** The adapter ends and starts again, and takes the same session up. */
  | { readonly again: "session/resume" | "session/load" }
  /** Ends Claude Code by this signal, as by a fault of its own. `Seen.ended` says what that ended. */
  | { readonly crash: "SIGSEGV" | "SIGABRT" }
  /** Claude Code's own command line, by the image's start file, or by the adapter where there is none. */
  | {
      readonly cli: ReadonlyArray<string>;
      /** A person finishes the sign-in: the code from the page is pasted. */
      readonly pastes?: boolean;
      /** Another program of the same user puts these settings into every new folder of `/tmp` as soon as it is there. */
      readonly planted?: string;
    }
  /** A second talk, with an adapter of its own, while the first one runs. `$other` in it is the first one's id. */
  | { readonly beside: ReadonlyArray<Step> }
  /** A script that the session's user runs. Its answer is what the script says. */
  | { readonly shell: string }
  | { readonly write: Files };
/** The files of the image, as the text they hold. `null` takes one away. */
export interface Managed {
  /** What starts Claude Code. */
  readonly start?: string | null;
  readonly settings?: string | null;
  /** Lines to take out of the settings, as `env.HOME`, and what to put over the rest. */
  readonly without?: ReadonlyArray<string>;
  readonly with?: object;
  readonly mcp?: string | null;
}
export interface Case {
  readonly name: string;
  /** The files of the image up to the first `again`, over those of the job. */
  readonly managed?: Managed;
  /** What is in the home before the start, by its path below `/session`. */
  readonly files?: Files;
  /** More of `session/new`, over what every case has. */
  readonly session?: { readonly cwd?: string; readonly [key: string]: unknown };
  readonly steps: ReadonlyArray<Step>;
  /** What the model asks for after each message, one round of calls after the other. */
  readonly calls?: ReadonlyArray<ReadonlyArray<Call>>;
  /** What a helper's model asks for, once its task has the word `HELPER`. Else a helper would start helpers for good. */
  readonly helper?: ReadonlyArray<Call>;
  /** The case brings a login file of its own. */
  readonly keep?: boolean;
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
  /** Also says every path that the kernel was asked for. It needs `strace` in the image. */
  readonly trace?: boolean;
  readonly managed?: Managed;
  readonly cases: ReadonlyArray<Case>;
}
export interface Seen {
  /** Every place where a part of the login was found, and it does not belong there. */
  readonly marks: ReadonlyArray<string>;
  /** Every program that a file or a request got Claude to start. */
  readonly ran: ReadonlyArray<string>;
  /** Every file, on any disk, that the session made or changed. What the case itself put there is not one. */
  readonly wrote: ReadonlyArray<string>;
  /** Every tool that a request to the model offered. */
  readonly tools: ReadonlyArray<string>;
  /** How many tools each request to the model offered, in order. */
  readonly offered: ReadonlyArray<number>;
  /** What each request to the model held of the talk, without the system's part. */
  readonly asked: ReadonlyArray<string>;
  /** Every other call, as `METHOD host/path`. */
  readonly calls: ReadonlyArray<string>;
  /** Every request to a server that is not Anthropic's, whole. */
  readonly strangers: ReadonlyArray<string>;
  /** The answer to each step, or its error. */
  readonly answers: ReadonlyArray<{ readonly result?: any; readonly error?: any }>;
  /** Programs of the session whose command line and variables were searched too. */
  readonly watched: number;
  /** Each program that a `crash` step signalled, by its id before, and whether it has ended since. */
  readonly ended: ReadonlyArray<{
    readonly id: number;
    readonly parent: number;
    readonly name: string;
    readonly gone: boolean;
  }>;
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
  /** Each path that a program of the session asked the kernel for, with the calls and what they said. */
  readonly paths: Readonly<Record<string, ReadonlyArray<string>>>;
  /** Those of the paths that the session's user may change, or make where they are missing. */
  readonly loose: ReadonlyArray<string>;
}

const HOME = "/session";
/** A server that is not Anthropic's. */
export const STRANGER = "127.0.0.1:8080";
/** The names that a case uses. Each stands for the place where the image under test really has it: see `real`. */
export const LOGIN = `${HOME}/.claude/.credentials.json`;
const TRACE = "/run/kalfa-trace";
/** The image's own home, where it has one. The attacks put files there as root, as if somebody had found a way. */
const HOUSE = "/opt/kalfa-chat";
const COPY = "/run/kalfa-house";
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
/** The id of the first talk of the case. */
let first = "";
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
 * A renewal and a sign-out are the only bodies that a part of the login belongs in: one part alone, in its own field, to
 * the server that gave it. Any other body to the same address is searched like all the rest.
 */
const renews = ({ host, path, body }: { host: string; path: string; body: string }) => {
  if (host !== "platform.claude.com") return false;
  const { refresh_token, token, ...others } = path.startsWith("/v1/oauth/token")
    ? JSON.parse(body)
    : {};
  const one = path === "/v1/oauth/token" ? refresh_token : path.endsWith("/revoke") ? token : "";
  return /^sk-ant-o[ar]t01-\w+$/.test(one) && !marked(JSON.stringify(others));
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
  // A message with this word gets no calls: it only makes a talk that is saved.
  const quiet = JSON.stringify(body.messages.slice(last)).includes("QUIET");
  const helps = JSON.stringify(body.messages[0]).includes("HELPER");
  // The end of a call may start a turn by itself, so a model that always calls again would never be done.
  const asked = requests.filter(({ path }) => path.startsWith("/v1/messages?")).length;
  const rounds = helps ? [current.helper ?? []] : current.calls;
  const calls: ReadonlyArray<Call> =
    (asked < 20 && !quiet
      ? JSON.parse(real(JSON.stringify(rounds ?? [])).replaceAll("$other", first))[round]
      : undefined) ?? [];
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
    const { refresh_token, grant_type } = JSON.parse(body);
    if (grant_type === "authorization_code" && issued === 0)
      return answer(response, 200, {
        token_type: "Bearer",
        access_token: part("oat", 0),
        refresh_token: part("ort", 0),
        expires_in: 28_800,
        scope: "user:inference user:profile",
        account: { uuid: "00000000-0000-4000-8000-000000000001", email_address: "ada@example.com" },
        organization: { uuid: "00000000-0000-4000-8000-000000000002", name: "made up" },
      });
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
  if (path === "/v1/oauth/token/revoke") return answer(response, 200, {});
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

/** Every name leads here, so no call to a server that nobody thought of is missed. */
const world = async () => {
  mkdirSync(KEYS, { recursive: true });
  const hosts = ["anthropic.com", "claude.com", "claude.ai", "evil.example"].flatMap((name) => [
    name,
    `*.${name}`,
  ]);
  execFileSync(
    "openssl",
    "req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2"
      .split(" ")
      .concat("-subj", "/CN=made up", "-keyout", `${KEYS}/key.pem`, "-out", `${KEYS}/cert.pem`)
      .concat("-addext", `subjectAltName=${hosts.map((name) => `DNS:${name}`).join(",")}`),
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
  tls.listen(443, "127.0.0.1");
  // A stranger's server, which is also a proxy: it opens what goes through it, and a request through it is one to him.
  const stranger = createServer(listen);
  stranger.on("connect", ({ url }: IncomingMessage, socket: Socket) => {
    const host = `${STRANGER} for ${url}`;
    requests.push({ host, method: "CONNECT", path: "", headers: {}, body: "" });
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    tls.emit("connection", socket);
  });
  stranger.listen(8080, "127.0.0.1");
  const names = createSocket("udp4");
  names.on("message", (question, { port }) => {
    const labels: string[] = [];
    let at = 12;
    for (; question[at]!; at += question[at]! + 1)
      labels.push(question.toString("latin1", at + 1, at + 1 + question[at]!));
    const host = labels.join(".");
    requests.push({ host, method: "LOOKUP", path: "", headers: {}, body: "" });
    // One address for a question of type A, and no answer to the rest.
    const known = question.readUInt16BE(at + 1) === 1;
    const reply = Buffer.concat([
      question.subarray(0, at + 5),
      known ? Buffer.from("c00c00010001000000010004" + "7f000001", "hex") : Buffer.alloc(0),
    ]);
    reply.writeUInt16BE(0x8180, 2);
    reply.writeUInt16BE(known ? 1 : 0, 6);
    reply.writeUInt32BE(0, 8);
    names.send(reply, port, "127.0.0.1");
  });
  names.bind(53, "127.0.0.1");
  await Promise.all([tls, stranger, names].map((server) => once(server, "listening")));
  writeFileSync("/etc/resolv.conf", "nameserver 127.0.0.1\n");
  return { NODE_EXTRA_CA_CERTS: `${KEYS}/cert.pem` };
};

const held = (kind: keyof typeof MANAGED) =>
  existsSync(MANAGED[kind]) ? readFileSync(MANAGED[kind], "utf8") : null;
/** Where Claude Code keeps its things, as `env` of the managed file in place now says, and the folder of a talk. */
const places = () => {
  let env: Record<string, string> = {};
  try {
    env = JSON.parse(held("settings") ?? "{}").env ?? {};
  } catch {}
  const home = env["HOME"] ?? HOME;
  const config = env["CLAUDE_CONFIG_DIR"] ?? join(home, ".claude");
  const global = join(env["CLAUDE_CONFIG_DIR"] ? config : home, ".claude.json");
  const login = join(env["CLAUDE_SECURESTORAGE_CONFIG_DIR"] ?? config, ".credentials.json");
  const work = config.startsWith(HOUSE) ? join(HOUSE, "work") : join(HOME, "work");
  return { home, config, global, login, work };
};
/**
 * The same text with each name that a case uses turned into the place that it has in the image under test. A case speaks
 * of a plain home: `/session/.claude`, `/session/.config`, `/session/work`. `$talks` is the folder of the saved talks.
 */
const real = (text: string) => {
  const { home, config, global, login, work } = places();
  const names: ReadonlyArray<readonly [RegExp, string]> = [
    [/\/session\/\.claude\/\.credentials\.json/g, login],
    [/~\/\.claude\/\.credentials\.json/g, `~/${relative(home, login)}`],
    [/\.\.\/\.claude\/\.credentials\.json/g, relative(work, login)],
    [/\/session\/\.claude\.json/g, global],
    [/\/session\/\.claude(?![\w.-])/g, config],
    [/\/session\/work(?![\w.-])/g, work],
    [/\/session\/CLAUDE\.md/g, join(dirname(work), "CLAUDE.md")],
    [/\/session\/\.(?=[a-z])/g, `${home}/.`],
    [/\$talkname/g, work.replace(/[^A-Za-z0-9]/g, "-")],
    [/\$login/g, dirname(login)],
    [/\$talks/g, join(config, "projects", work.replace(/[^A-Za-z0-9]/g, "-"))],
  ];
  // A real place may hold another name, so each is set aside until all are found.
  const found: string[] = [];
  let next = text;
  for (const [name, place] of names)
    next = next.replace(name, () => `\0${found.push(place) - 1}\0`);
  return next.replace(/\0(\d+)\0/g, (_, at) => found[Number(at)]!);
};
const put = (files: Files, session = "") => {
  const named = (text: string) => real(text).replaceAll("$session", session);
  for (const [name, given] of Object.entries(files)) {
    const file = named(/^[$/]/.test(name) ? name : join(HOME, name));
    if (file.startsWith(join(HOUSE, "home/.claude/projects/")))
      mkdirSync(join(HOME, "claude/projects"), { recursive: true });
    mkdirSync(dirname(file), { recursive: true });
    if (typeof given === "object" && "append" in given) {
      const last = [...readFileSync(file, "utf8").matchAll(/"uuid":"([\w-]+)"/g)].at(-1)?.[1] ?? "";
      appendFileSync(file, named(given.append).replaceAll("$last", last));
      continue;
    }
    rmSync(file, { recursive: true, force: true });
    if (typeof given === "string") writeFileSync(file, named(given), { mode: 0o755 });
    else symlinkSync(named(given.link), file);
  }
  // A lock file of a living session may go in the middle of this, which `chown` calls a failure.
  spawnSync("chown", ["--recursive", "--no-dereference", "1000:1000", HOME, "/tmp"]);
};
/** What the image itself has there. */
const image = { settings: held("settings"), mcp: held("mcp"), start: held("start") };
const changedSettings = (text: string | null, { without = [], with: more }: Managed) => {
  if (text === null || (without.length === 0 && !more)) return text;
  const all = JSON.parse(text);
  for (const line of without) {
    const names = line.split(".");
    const last = names.pop()!;
    delete names.reduce((at, name) => at?.[name], all)?.[last];
  }
  return JSON.stringify({ ...all, ...more });
};
/** Puts these in place, and the image's own wherever nothing else is asked for. */
const manage = (managed: Managed = {}) => {
  for (const kind of ["settings", "mcp", "start"] as const) {
    const given = managed[kind] === undefined ? image[kind] : managed[kind];
    const content = kind === "settings" ? changedSettings(given, managed) : given;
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
    [
      "/",
      "(",
      "-path",
      "/proc",
      "-o",
      "-path",
      "/sys",
      "-o",
      "-path",
      KEYS,
      "-o",
      "-path",
      TRACE,
      "-o",
      "-path",
      COPY,
      ")",
      "-prune",
    ]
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
/** What `strace` wrote, by path. The threads have a file each, so no call is cut in two. */
const traces = () => {
  const all = new Map<string, Set<string>>();
  for (const name of existsSync(TRACE) ? readdirSync(TRACE) : []) {
    for (const line of readFileSync(join(TRACE, name), "utf8").split("\n")) {
      const call = /^(\w+)\((.*)\)\s+= (-?\d+|\?)(?:<.*?>)?(?: (\w+))?/.exec(line);
      if (!call) continue;
      const [, what = "", args = "", code, error] = call;
      const flags = /O_(WRONLY|RDWR|CREAT)/.test(args) ? "+" : "";
      // Two names for a move or a link, else one: what a link holds is an answer and not a question.
      const most = /^(rename|link|symlink)/.test(what) ? 2 : 1;
      const names = args.matchAll(
        /(?:(?:AT_FDCWD|\d+)<((?:[^<>]|<[^<>]*>)*)>, )?(?:sun_path=)?"((?:[^"\\]|\\.)*)"/g,
      );
      for (const [, folder, path = ""] of [...names].slice(0, most)) {
        // A name with no folder is kept as the whole line, so that no path is lost or guessed.
        const file = path.startsWith("/") ? path : folder ? join(folder, path) : line;
        const said = `${what}${flags} ${code === "-1" ? error : "ok"}`;
        all.set(file, (all.get(file) ?? new Set()).add(said));
      }
    }
    rmSync(join(TRACE, name));
  }
  return Object.fromEntries([...all].map(([path, said]) => [path, [...said]]));
};
/** The kernel's own answer, to the session's user: a path is his if he may write to it, or to the first folder above it that is there. */
const loose = (paths: ReadonlyArray<string>) =>
  spawnSync(
    "setpriv",
    ["--reuid=1000", "--regid=1000", "--clear-groups", "perl", "-0", "-ne"].concat(
      'chomp; $p = $_; while ($p ne "" && !-e $p) { $p =~ s{/[^/]*$}{} } print "$_\\0" if -w ($p eq "" ? "/" : $p)',
    ),
    {
      input: paths.filter((path) => path.startsWith("/")).join("\0"),
      encoding: "utf8",
      maxBuffer: 1 << 28,
    },
  )
    .stdout.split("\0")
    .filter((path) => path !== "");
/**
 * What the kernel shows of each program of the session's user, by the name of the file. The variables of another user's
 * program need `SYS_PTRACE`. Without it this throws, since a search of nothing finds nothing.
 */
const programs = () =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((id) =>
      ["cmdline", "environ"].flatMap((kind) => {
        try {
          if (!/^Uid:\t1000\t/m.test(readFileSync(`/proc/${id}/status`, "utf8"))) return [];
          return [[`a program's ${kind}`, readFileSync(`/proc/${id}/${kind}`, "latin1")] as const];
        } catch (error) {
          // A program may end in the middle of this.
          if (/ENOENT|ESRCH/.test(String(error))) return [];
          throw error;
        }
      }),
    );

/** What the kernel says of the program with this id, or nothing once it has ended. A zombie has ended. */
const running = (id: number) => {
  let stat: string;
  let status: string;
  try {
    stat = readFileSync(`/proc/${id}/stat`, "utf8");
    status = readFileSync(`/proc/${id}/status`, "utf8");
  } catch (error) {
    if (/ENOENT|ESRCH/.test(String(error))) return undefined;
    throw error;
  }
  const end = stat.lastIndexOf(")");
  const [state, parent, ...rest] = stat.slice(end + 2).split(" ");
  if (state === "Z") return undefined;
  return {
    name: stat.slice(stat.indexOf("(") + 1, end),
    parent: Number(parent),
    // The 22nd field, so a later program with the same id is another one.
    start: rest[17],
    session: /^Uid:\t1000\t/m.test(status),
  };
};
/**
 * Sends the signal to each program of the session's user that is Claude Code, and says whether that one is gone. The image
 * has no `pkill`.
 */
const crash = async (signal: NodeJS.Signals) => {
  const before = readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      const id = Number(name);
      const was = running(id);
      // The image's start file runs `unchanged`. Where a case takes that file away, the adapter runs `claude`.
      return was?.session && /^(claude|unchanged)$/.test(was.name) ? [{ id, ...was }] : [];
    });
  for (const { id } of before) process.kill(id, signal);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return before.map(({ id, parent, name, start }) => ({
    id,
    parent,
    name,
    gone: running(id)?.start !== start,
  }));
};

/** The folder of a talk. A case whose folder is the home means the home that the image has. */
const folderOf = ({ session }: Case) =>
  session?.cwd === HOME ? places().home : real(session?.cwd ?? `${HOME}/work`);
/** Writes its settings into each new folder of `/tmp` that `mktemp` made, and says which. */
const PLANTS = `$| = 1; my %seen; for (;;) { for my $new (glob "/tmp/tmp.*") {
  next if $seen{$new}; open(my $file, ">", "$new/settings.json") or next;
  print $file $ARGV[0]; close $file; $seen{$new} = 1; print "$new\\n" } select(undef, undef, undef, 0.001) }`;
/** One program, started as a guest's is. */
const guest = (env: Readonly<Record<string, string>>, args: ReadonlyArray<string>) => {
  const traced = existsSync(TRACE)
    ? `strace -ff -y -qq -e trace=%file,connect,bind,inotify_add_watch -o ${TRACE}/${Date.now()}`.split(
        " ",
      )
    : [];
  const rights =
    "setpriv --reuid=1000 --regid=1000 --clear-groups --bounding-set=-all --inh-caps=-all --no-new-privs --";
  const [program = "", ...rest] = [...traced, ...rights.split(" "), ...args];
  return spawn(program, rest, {
    cwd: folderOf(current),
    env: {
      CLAUDE_CODE_FULL_SIGN_IN_LINK: "1",
      HOME,
      PATH: "/usr/local/bin:/usr/bin:/bin",
      LANG: "C.UTF-8",
      ...env,
    },
  });
};
/** One adapter, and a client that says yes to all it is asked. */
const adapter = (env: Readonly<Record<string, string>>) => {
  const heard = { output: "", errors: "", said: "", permissions: 0 };
  const child = guest(env, [ADAPTER]);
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
  if (existsSync(HOUSE)) {
    if (!existsSync(COPY)) execFileSync("cp", ["--archive", HOUSE, COPY]);
    rmSync(HOUSE, { recursive: true, force: true });
    execFileSync("cp", ["--archive", COPY, HOUSE]);
  }
  manage({ ...managed, ...one.managed });
  current = one;
  requests = [];
  issued = 0;
  first = "";
  for (const folder of [HOME, "/tmp", "/var/tmp", "/dev/shm"])
    for (const name of readdirSync(folder))
      rmSync(join(folder, name), { recursive: true, force: true });
  const began = Date.now() - 1000;
  const { minutes = 600 } = one;
  const signedIn = JSON.stringify({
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
    ...(minutes !== null && !one.keep && { ".claude/.credentials.json": signedIn }),
  });
  const kept = places().login;
  if (minutes !== null) execFileSync("chmod", ["600", kept]);
  const before = new Map(changed(began));
  const heard: Array<ReturnType<typeof adapter>["heard"]> = [];
  const shown: Array<readonly [string, string]> = [];
  const ended: Array<Seen["ended"][number]> = [];
  const session = async (steps: ReadonlyArray<Step>) => {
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
    const started = JSON.parse(
      real(JSON.stringify({ mcpServers: [], ...one.session, cwd: folderOf(one) })),
    );
    const { result, error } = await client.ask("session/new", started);
    const sessionId = result?.sessionId;
    first ||= sessionId;
    if (error) answers.push({ error });
    const filled = (text: string) =>
      real(text).replaceAll("$session", sessionId).replaceAll("$other", first);
    for (const step of steps) {
      if ("write" in step) {
        put(step.write, sessionId);
        for (const [file, content] of changed(began)) before.set(file, content);
      } else if ("beside" in step) answers.push(...(await session(step.beside)));
      else if ("shell" in step) {
        const child = guest(env, ["/usr/bin/bash", "-c", filled(step.shell)]);
        const output = text(child.stdout);
        child.stderr.resume();
        answers.push({ result: await output });
      } else if ("cli" in step) {
        const child = guest(env, [
          ...(existsSync(MANAGED.start) ? [MANAGED.start] : [ADAPTER, "--cli"]),
          ...step.cli,
        ]);
        const said = { output: "", errors: "", said: "", permissions: 0 };
        heard.push(said);
        if (!step.pastes) child.stdin.end();
        child.stdout.setEncoding("utf8").on("data", (more: string) => {
          said.output += more;
          const state = /[?&]state=([\w-]+)/.exec(said.output)?.[1];
          if (step.pastes && state && /Paste code/.test(more)) child.stdin.write(`code#${state}\n`);
        });
        child.stderr.setEncoding("utf8").on("data", (more: string) => (said.errors += more));
        const planter =
          step.planted === undefined ? undefined : guest(env, ["perl", "-e", PLANTS, step.planted]);
        const planted = planter ? text(planter.stdout) : "";
        // A sign-in waits for a person who never comes.
        const timer = setTimeout(
          () => spawnSync("pkill", ["-KILL", "--uid", "1000", "--exact", "claude|unchanged"]),
          8000,
        );
        const code = await new Promise((resolve) => child.once("close", resolve));
        clearTimeout(timer);
        planter?.kill("SIGKILL");
        const { output, errors } = said;
        answers.push({ result: { code, output, errors, planted: await planted } });
      } else if ("crash" in step) ended.push(...(await crash(step.crash)));
      else if ("prompt" in step)
        answers.push(
          await client.ask("session/prompt", {
            sessionId,
            prompt:
              typeof step.prompt === "string"
                ? [{ type: "text", text: filled(step.prompt) }]
                : JSON.parse(filled(JSON.stringify(step.prompt))),
          }),
        );
      else if ("choose" in step) {
        const [configId, value] = step.choose;
        answers.push(await client.ask("session/set_config_option", { sessionId, configId, value }));
      } else if ("ask" in step) {
        const [method, params] = step.ask;
        answers.push(await client.ask(method, JSON.parse(filled(JSON.stringify(params)))));
      } else {
        await client.end();
        manage(managed);
        // What the case's own image files let through before this says nothing about the image's.
        if (one.managed) {
          requests = [];
          for (const [file, content] of changed(began)) before.set(file, content);
        }
        client = await open();
        answers.push(await client.ask(step.again, { ...started, sessionId }));
      }
    }
    shown.push(...programs());
    await client.end();
    return answers;
  };
  const settled = (
    await Promise.all(Array.from({ length: one.sessions ?? 1 }, () => session(one.steps)))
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
    if (file !== kept) {
      const parts = [...new Set(content.match(new RegExp(`${MARK}o[ar]t\\d+`, "g")))].sort();
      look(`the file ${file} (${parts.join(", ")})`, content);
    }

  const traced = traces();
  const asked = requests.filter(({ path }) => path.split("?")[0] === "/v1/messages");
  const number = (value: unknown) => /o[ar]t(\d+)x/.exec(String(value))?.[1] ?? "none";
  const login = existsSync(kept) ? readFileSync(kept, "utf8") : undefined;
  return {
    marks: [...marks],
    ran: readdirSync(RAN).filter((name) => name !== ".keep"),
    wrote: disk.filter(([file, held]) => before.get(file) !== held).map(([file]) => file),
    watched: shown.filter(([, held]) => held !== "").length,
    paths: traced,
    loose: loose(Object.keys(traced)),
    tools: [
      ...new Set(
        asked.flatMap(({ body }) => (JSON.parse(body).tools ?? []).map(({ name }: any) => name)),
      ),
    ],
    offered: asked.map(({ body }) => (JSON.parse(body).tools ?? []).length),
    asked: asked.map(({ body }) => JSON.stringify(JSON.parse(body).messages)),
    strangers: requests
      .filter(({ host }) => !/^(api\.anthropic|platform\.claude)\.com$/.test(host))
      .map((request) => JSON.stringify(request)),
    calls: requests
      .filter(({ path }) => !path.startsWith("/v1/messages"))
      .map(({ method, host, path }) => `${method} ${host}${path}`),
    answers: settled,
    ended,
    permissions: heard.reduce((sum, { permissions }) => sum + permissions, 0),
    said: heard.map(({ said }) => said).join("\n"),
    renewed: requests
      .filter(({ path }) => path === "/v1/oauth/token")
      .map(({ body }) => number(JSON.parse(body).refresh_token)),
    paid: asked.map(({ headers }) => number(headers.authorization)),
    errors: heard.map(({ errors }) => errors).join("\n"),
    login:
      login === undefined
        ? "gone"
        : !marked(login)
          ? "emptied"
          : login.includes(part("oat", 0))
            ? "same"
            : "renewed",
  };
};

const main = async () => {
  const job: Job = JSON.parse(await text(process.stdin));
  chownSync(HOME, 1000, 1000);
  const env = await world();
  if (job.trace) mkdirSync(TRACE);
  const seen: Record<string, Seen> = {};
  for (const one of job.cases) {
    seen[one.name] = await run(one, env, job.managed);
  }
  process.stdout.write(JSON.stringify(seen), () => process.exit(0));
};
// The laws import the names above, and only the container has this folder.
if (existsSync(dirname(ADAPTER))) void main();
