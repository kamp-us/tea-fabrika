// Throwaway prototype, phase 2. Run from the repo root:  node fabrika/prototype/ghostty-tile/tile.mjs
// Serves the tile page on 127.0.0.1 and carries bytes between the page and a real pty, over one WebSocket
// (written by hand: Node has no WebSocket server). The pty is a small Python 3 bridge (bridge.py) that runs
// fabsh-try. Node's standard library only.
//   --port=N        listen on N (default: a free port)
//   --keylog=PATH   fabsh-try appends every chunk of input it receives to PATH (the check reads it)
// The page asks for fabsh-try switches by name (fast, bpaste, demo); nothing else reaches the command line.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fabsh = join(here, "../fabsh-try/fabsh-try.mjs");
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const keylog = arg("keylog");
const SWITCHES = { fast: ["--fast", "--stop=100000"], bpaste: ["--bpaste"], demo: ["--demo"] }; // --stop: fabsh-try stops its own talk after 400 rows
const FILES = {
  "/": ["tile.html", "text/html"],
  "/view.mjs": ["view.mjs", "text/javascript"],
  "/core.mjs": ["core.mjs", "text/javascript"],
};
const wasms = readdirSync(join(here, "wasm")).filter((f) => f.endsWith(".wasm"));
const bridges = new Set();

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.headers.host !== `127.0.0.1:${server.address().port}`)
    return res.writeHead(403).end("bad host");
  let entry = FILES[url.pathname];
  const m = url.pathname.match(/^\/wasm\/([\w.-]+\.wasm)$/);
  if (m && wasms.includes(m[1])) entry = [`wasm/${m[1]}`, "application/wasm"];
  if (!entry) return res.writeHead(404).end("not found");
  res.writeHead(200, { "content-type": entry[1], "cache-control": "no-store" });
  res.end(readFileSync(join(here, entry[0])));
});

// ---- WebSocket, server side. Text frames carry JSON, binary frames carry bytes. ----
const frame = (opcode, payload) => {
  const n = payload.length;
  const head =
    n < 126
      ? Buffer.from([0x80 | opcode, n])
      : n < 65536
        ? Buffer.from([0x80 | opcode, 126, n >> 8, n & 255])
        : null;
  if (head) return Buffer.concat([head, payload]);
  const big = Buffer.alloc(10);
  big[0] = 0x80 | opcode;
  big[1] = 127;
  big.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([big, payload]);
};

server.on("upgrade", (req, socket) => {
  const url = new URL(req.url, "http://x");
  const port = server.address().port;
  // Only our own page may open this: a page from another site would be typing into a program on this machine.
  if (
    url.pathname !== "/ws" ||
    req.headers.origin !== `http://127.0.0.1:${port}` ||
    req.headers.host !== `127.0.0.1:${port}`
  )
    return socket.destroy();
  const accept = createHash("sha1")
    .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );

  const size = (k, d) => Math.min(500, Math.max(10, Number.parseInt(url.searchParams.get(k)) || d));
  const flags = Object.entries(SWITCHES)
    .filter(([k]) => url.searchParams.has(k))
    .flatMap(([, v]) => v);
  const program = [
    process.execPath,
    fabsh,
    "--ids",
    ...flags,
    ...(keylog ? [`--keylog=${keylog}`] : []),
  ];
  const bridge = spawn(
    "python3",
    ["-I", join(here, "bridge.py"), String(size("cols", 80)), String(size("rows", 24)), ...program],
    {
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    },
  );
  bridges.add(bridge);
  const send = (opcode, payload) => socket.writable && socket.write(frame(opcode, payload));
  const json = (o) => send(1, Buffer.from(JSON.stringify(o)));
  bridge.stderr.on("data", (d) => {
    for (const line of String(d).split("\n").filter(Boolean)) {
      console.log(`[tile] bridge pid ${bridge.pid}: ${line}`);
      const [what, value] = line.split(" ");
      if (what === "child") json({ t: "child", bridge: bridge.pid, pid: Number(value) });
      if (what === "exit") json({ t: "exit", code: Number(value) });
    }
  });
  bridge.stdout.on("data", (d) => send(2, d));
  bridge.on("close", () => bridges.delete(bridge));
  bridge.stdin.on("error", () => {});

  let buf = Buffer.alloc(0);
  let parts = [];
  let kind = 1;
  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 2) return;
      let len = buf[1] & 127;
      let at = 2;
      if (len === 126) [len, at] = [buf.length >= 4 ? buf.readUInt16BE(2) : -1, 4];
      else if (len === 127)
        [len, at] = [buf.length >= 10 ? Number(buf.readBigUInt64BE(2)) : -1, 10];
      if (len < 0 || buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const payload = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      const opcode = buf[0] & 15;
      const fin = buf[0] & 128;
      buf = buf.subarray(at + 4 + len);
      if (opcode === 8) return socket.end(frame(8, Buffer.alloc(0)));
      if (opcode === 9) send(10, payload);
      if (opcode > 2) continue;
      if (opcode) kind = opcode; // 0 is a continuation of the frame before
      parts.push(payload);
      if (!fin) continue;
      const whole = Buffer.concat(parts);
      parts = [];
      if (kind === 2) bridge.stdin.write(whole); // binary: keys, paste, wheel, for the program
      else {
        const m = JSON.parse(whole);
        if (m.t === "size")
          bridge.stdio[3].write(
            `${Math.min(500, Math.max(10, m.cols | 0))} ${Math.min(500, Math.max(4, m.rows | 0))}\n`,
          );
      }
    }
  });
  const stop = () => bridge.exitCode === null && bridge.kill("SIGTERM"); // our own bridge, by its pid; it hangs up its program
  socket.on("close", stop);
  socket.on("error", stop);
});

const stopAll = () => {
  for (const b of bridges) b.kill("SIGTERM");
  setTimeout(() => process.exit(0), 300);
};
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

server.listen(Number(arg("port") ?? 0), "127.0.0.1", () => {
  console.log(`[tile] server pid ${process.pid}`);
  console.log(`[tile] open http://127.0.0.1:${server.address().port}/`);
});
