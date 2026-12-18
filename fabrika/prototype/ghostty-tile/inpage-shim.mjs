// Throwaway prototype. Runs fabsh-try inside the page, in place of a real pty and the server's WebSocket.
// This file sets globalThis.process (the few parts fabsh-try uses) and globalThis.WebSocket (a fake one that view.mjs
// opens as if it were the server). It must load before view.mjs and before fabsh-try.mjs. Nothing here touches the network.
//
// What the real copy does, and what this does in its place:
//   server starts the program on a pty    -> the fake socket opens, then imports ./fabsh-try.mjs with the same argv
//   bytes from the page go to the pty     -> a "data" event on the fake stdin, as a string (fabsh-try asks for utf8)
//   bytes from the program come back      -> binary "message" events (one per burst of writes, as a pty read would be)
//   JSON {t:"size"} resizes the pty       -> columns and rows change and "resize" fires on the fake stdout
//   the bridge says "child PID" / "exit N" -> the same JSON {t:"child"} and {t:"exit"} messages
//   the pty turns \n into \r\n on output  -> the same, for every \n (Node's raw mode leaves that translation on)

const SWITCHES = { fast: ["--fast", "--stop=100000"], bpaste: ["--bpaste"], demo: ["--demo"] }; // the same table tile.mjs has
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

const log = (globalThis.__inpage = { inputs: [], outputBytes: 0, exit: null, started: false });

// ---- a very small event emitter ----
class Emitter {
  #on = new Map();
  on(type, fn) {
    if (!this.#on.has(type)) this.#on.set(type, new Set());
    this.#on.get(type).add(fn);
    return this;
  }
  once(type, fn) {
    const one = (...a) => (this.off(type, one), fn(...a));
    return this.on(type, one);
  }
  off(type, fn) {
    this.#on.get(type)?.delete(fn);
    return this;
  }
  emit(type, ...args) {
    for (const fn of [...(this.#on.get(type) ?? [])]) fn(...args);
  }
}

const run = { socket: null, exited: false, pending: "", flushQueued: false, encoding: null, decoder: new TextDecoder() };
const encoder = new TextEncoder();

class InputBuffer extends Uint8Array {
  toString() {
    return new TextDecoder().decode(this);
  }
}

// ---- process.stdout: what the program draws with ----
const stdout = Object.assign(new Emitter(), {
  isTTY: true,
  fd: 1,
  columns: 80,
  rows: 24,
  write(chunk) {
    if (run.exited) return true;
    const text = typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk);
    run.pending += text.replace(/\n/g, "\r\n"); // ONLCR, as the pty does it: every \n becomes \r\n
    if (!run.flushQueued) {
      run.flushQueued = true;
      queueMicrotask(flush); // one read of the pty gets the writes made in the same turn
    }
    return true;
  },
});
function flush() {
  run.flushQueued = false;
  if (!run.pending || !run.socket) return;
  const bytes = encoder.encode(run.pending);
  run.pending = "";
  log.outputBytes += bytes.length;
  run.socket.deliver(bytes.buffer);
}

// ---- process.stdin: what the program reads keys from ----
const stdin = Object.assign(new Emitter(), {
  isTTY: true,
  isRaw: false,
  fd: 0,
  setRawMode(on) {
    stdin.isRaw = !!on;
    return stdin;
  },
  setEncoding(enc) {
    run.encoding = enc;
    return stdin;
  },
  resume: () => stdin,
  pause: () => stdin,
  ref: () => stdin,
  unref: () => stdin,
});
function input(bytes) {
  if (run.exited) return;
  const text = run.decoder.decode(bytes, { stream: true }); // a character cut across two chunks waits for the rest
  if (!text) return;
  log.inputs.push(text);
  if (log.inputs.length > 500) log.inputs.shift();
  stdin.emit("data", run.encoding ? text : InputBuffer.from(encoder.encode(text)));
}

// ---- process ----
const fakeProcess = {
  argv: ["node", "fabsh-try.mjs"],
  env: {},
  platform: "inpage",
  exitCode: undefined,
  stdout,
  stderr: { isTTY: false, write: (s) => (console.error(String(s).trimEnd()), true) },
  stdin,
  cwd: () => "/",
  nextTick: (fn, ...a) => queueMicrotask(() => fn(...a)),
  on: () => fakeProcess,
  exit(code = fakeProcess.exitCode ?? 0) {
    if (run.exited) return;
    flush(); // what was written before the exit still reaches the page
    run.exited = true;
    log.exit = code;
    run.socket?.json({ t: "exit", code });
  },
};
Object.defineProperty(globalThis, "process", { value: fakeProcess, configurable: true, writable: true });

// A real process that exits takes its timers with it. fabsh-try's timers are the ones set from its own code, which we
// know from the stack; after the exit those never run. The page's own timers are left alone.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = function (fn, ...rest) {
  if (typeof fn === "function" && /fabsh-try/.test(new Error().stack ?? "")) {
    const program = fn;
    fn = (...a) => (run.exited ? undefined : program(...a));
  }
  return realSetTimeout.call(globalThis, fn, ...rest);
};

// ---- the fake WebSocket ----
const toBytes = (data) =>
  data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;

class InPageSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  binaryType = "blob";
  bufferedAmount = 0;
  extensions = "";
  protocol = "";
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;

  constructor(url) {
    super();
    this.url = String(url);
    this.readyState = 0;
    if (run.socket) {
      // One page runs one program: a second socket is refused the way a closed server would refuse it.
      realSetTimeout(() => (this.#fire("error", new Event("error")), this.#close(1006)), 0);
      return;
    }
    run.socket = this;
    realSetTimeout(() => {
      this.readyState = 1;
      this.#fire("open", new Event("open"));
      realSetTimeout(() => start(this), 0); // after the page has finished setting itself up on "open"
    }, 0);
  }

  #fire(type, event) {
    this[`on${type}`]?.(event);
    this.dispatchEvent(event);
  }
  #close(code) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.#fire("close", new CloseEvent("close", { code, wasClean: code === 1000 }));
  }
  // to the page: bytes are binary messages, objects are JSON text
  deliver(buffer) {
    if (this.readyState !== 1) return;
    const data = this.binaryType === "arraybuffer" ? buffer : new Blob([buffer]);
    this.#fire("message", new MessageEvent("message", { data }));
  }
  json(obj) {
    if (this.readyState === 1) this.#fire("message", new MessageEvent("message", { data: JSON.stringify(obj) }));
  }
  // from the page
  send(data) {
    if (this.readyState !== 1) throw new DOMException("not open", "InvalidStateError");
    if (typeof data === "string") {
      const m = JSON.parse(data);
      if (m.t === "size") {
        // the server clamps the same way, and the pty tells the program with SIGWINCH, a moment later
        const cols = clamp(m.cols | 0, 10, 500);
        const rows = clamp(m.rows | 0, 4, 500);
        realSetTimeout(() => {
          stdout.columns = cols;
          stdout.rows = rows;
          stdout.emit("resize");
        }, 0);
      }
      return;
    }
    const bytes = toBytes(data);
    if (bytes) queueMicrotask(() => input(bytes));
  }
  close() {
    this.#close(1000);
  }
}
globalThis.WebSocket = InPageSocket;

// ---- start the program, as the server would when a socket opens ----
async function start(socket) {
  const url = new URL(socket.url);
  const size = (k, d) => clamp(Number.parseInt(url.searchParams.get(k)) || d, 10, 500);
  const flags = Object.entries(SWITCHES).filter(([k]) => url.searchParams.has(k)).flatMap(([, v]) => v);
  stdout.columns = size("cols", 80);
  stdout.rows = clamp(Number.parseInt(url.searchParams.get("rows")) || 24, 4, 500);
  fakeProcess.argv = ["node", "fabsh-try.mjs", "--ids", ...flags];
  log.started = true;
  log.argv = fakeProcess.argv.slice(2);
  socket.json({ t: "child", bridge: 0, pid: 0 }); // there is no process id: the page's panel text says so
  try {
    await import("./fabsh-try.mjs"); // its top level runs the program
  } catch (e) {
    stdout.write(`\x1b[31mfabsh-try could not start: ${String(e?.message ?? e)}\x1b[0m\n`);
    console.error(e);
    fakeProcess.exit(1);
  }
}
