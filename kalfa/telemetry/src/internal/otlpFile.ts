import { Malformed } from "./ingestErrors.ts";

type Route = "root" | "resources" | "resource" | "scopes" | "scope" | "spans" | "span" | "skip";
type Frame = {
  readonly open: 0x7b | 0x5b;
  readonly route: Route;
  phase: "first" | "key" | "colon" | "value" | "separator";
  seen: boolean;
  next: Route;
};
type NumberState = "minus" | "zero" | "whole" | "dot" | "fraction" | "exponent" | "sign" | "power";
type Token =
  | {
      readonly tag: "string";
      readonly key: boolean;
      match: string | undefined;
      escape: boolean;
      hex: number;
      unit: number;
    }
  | { readonly tag: "number"; state: NumberState }
  | { readonly tag: "literal"; readonly word: "true" | "false" | "null"; index: number };

const white = (b: number) => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
const digit = (b: number) => b >= 0x30 && b <= 0x39;
const leadWidth = (b: number) =>
  b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 1;
const target = (route: Route) =>
  route === "root" ? "resourceSpans" : route === "resource" ? "scopeSpans" : route === "scope" ? "spans" : undefined;
const arrayItem = (route: Route): Route =>
  route === "resources" ? "resource" : route === "scopes" ? "scope" : route === "spans" ? "span" : "skip";
const escapes = new Map([
  [0x22, 0x22],
  [0x5c, 0x5c],
  [0x2f, 0x2f],
  [0x62, 8],
  [0x66, 12],
  [0x6e, 10],
  [0x72, 13],
  [0x74, 9],
]);

const numberStep = (state: NumberState, b: number): NumberState | "end" | "bad" => {
  if (digit(b)) {
    switch (state) {
      case "zero":
        return "bad";
      case "minus":
        return b === 0x30 ? "zero" : "whole";
      case "whole":
        return "whole";
      case "dot":
      case "fraction":
        return "fraction";
      default:
        return "power";
    }
  }
  if (state === "exponent" && (b === 0x2d || b === 0x2b)) return "sign";
  if ((state === "whole" || state === "zero") && b === 0x2e) return "dot";
  if ((state === "whole" || state === "zero" || state === "fraction") && (b === 0x65 || b === 0x45)) return "exponent";
  return state === "whole" || state === "zero" || state === "fraction" || state === "power" ? "end" : "bad";
};

export class OtlpFile {
  readonly #decoder = new TextDecoder("utf-8", { fatal: true });
  readonly #frames: Array<Frame> = [];
  #token: Token | undefined;
  #rootSeen = false;
  #siblingSignal = false;
  readonly #utf8 = new Uint8Array(4);
  #width = 0;
  #utf8Length = 0;
  #buffer = new Uint8Array(0);
  #capturing = false;
  #length = 0;
  at = 0;
  nesting = 0;
  spanBacking = 0;

  #fail(reason: Malformed["reason"] = "json"): never {
    throw new Malformed({ reason, at: this.at });
  }

  #decodeCharacter(): void {
    try {
      this.#decoder.decode(this.#utf8.subarray(0, this.#utf8Length));
    } catch {
      this.#fail("utf8");
    }
  }

  #character(b: number): number | undefined {
    if (this.#width === 0) {
      if (b < 0x80) return b;
      this.#width = leadWidth(b);
    } else if ((b & 0xc0) !== 0x80) this.#fail("utf8");
    this.#utf8[this.#utf8Length++] = b;
    if (this.#utf8Length < this.#width) return undefined;
    this.#decodeCharacter();
    this.#width = 0;
    this.#utf8Length = 0;
    // All non-ASCII code points are equivalent to the JSON grammar and routing keys.
    return 0x80;
  }

  #append(part: Uint8Array): void {
    const required = this.#length + part.length;
    const old = this.#buffer;
    if (required > old.length) {
      const next = new Uint8Array(Math.max(required, old.length * 2));
      this.spanBacking = Math.max(this.spanBacking, old.buffer.byteLength + next.buffer.byteLength);
      next.set(old);
      this.#buffer = next;
    }
    this.#buffer.set(part, this.#length);
    this.#length = required;
  }

  scan(chunk: Uint8Array, start: number): { readonly next: number; readonly span?: Uint8Array } {
    let capture = this.#capturing ? start : undefined;
    for (let i = start; i < chunk.length; i++) {
      this.at++;
      const character = this.#character(chunk[i]!);
      const closed = character !== undefined && this.#step(character);
      if (capture === undefined && this.#capturing) capture = i;
      if (closed) {
        this.#append(chunk.subarray(capture, i + 1));
        // The caller decodes this view before it advances the cursor again.
        const span = this.#buffer.subarray(0, this.#length);
        this.#capturing = false;
        this.#length = 0;
        return { next: i + 1, span };
      }
    }
    if (capture !== undefined) this.#append(chunk.subarray(capture));
    return { next: chunk.length };
  }

  finish(): void {
    if (this.#utf8Length !== 0) this.#decodeCharacter();
    if (!this.#rootSeen || this.#frames.length > 0) this.#fail();
  }

  #string(token: Extract<Token, { tag: "string" }>, b: number): void {
    let unit = b;
    if (token.hex > 0) {
      const hex = digit(b) ? b - 0x30 : (b | 0x20) - 0x61 + 10;
      if (!digit(b) && ((b | 0x20) < 0x61 || (b | 0x20) > 0x66)) this.#fail();
      token.unit = (token.unit << 4) | hex;
      if (--token.hex > 0) return;
      unit = token.unit;
    } else if (token.escape) {
      token.escape = false;
      if (b === 0x75) {
        token.hex = 4;
        token.unit = 0;
        return;
      }
      unit = escapes.get(b) ?? this.#fail();
    } else {
      if (b === 0x5c) {
        token.escape = true;
        return;
      }
      if (b === 0x22) {
        this.#token = undefined;
        if (token.key) this.#endKey(token.match);
        return;
      }
      if (b < 0x20) this.#fail();
    }
    // The longest routing key has 15 decoded ASCII characters.
    if (token.match !== undefined)
      token.match = unit < 0x80 && token.match.length < 15 ? token.match + String.fromCharCode(unit) : undefined;
  }

  #endKey(key: string | undefined): void {
    const frame = this.#frames.at(-1)!;
    frame.phase = "colon";
    frame.next = "skip";
    if (key === undefined) return;
    if (frame.route === "root" && (key === "resourceMetrics" || key === "resourceLogs")) this.#siblingSignal = true;
    if (key !== target(frame.route)) return;
    if (frame.seen) this.#fail("otlp");
    frame.seen = true;
    frame.next = frame.route === "root" ? "resources" : frame.route === "resource" ? "scopes" : "spans";
  }

  #step(b: number): boolean {
    const token = this.#token;
    if (token?.tag === "string") {
      this.#string(token, b);
      return false;
    }
    if (token?.tag === "literal") {
      if (b !== token.word.charCodeAt(token.index++)) this.#fail();
      if (token.index === token.word.length) this.#token = undefined;
      return false;
    }
    if (token?.tag === "number") {
      const next = numberStep(token.state, b);
      if (next === "bad") this.#fail();
      if (next !== "end") {
        token.state = next;
        return false;
      }
      this.#token = undefined;
    }
    if (white(b)) return false;
    const frame = this.#frames.at(-1);
    if (frame === undefined) {
      if (this.#rootSeen) this.#fail();
      this.#open(b, "root");
      this.#rootSeen = true;
      return false;
    }
    const object = frame.open === 0x7b;
    if ((frame.phase === "first" || frame.phase === "separator") && b === (object ? 0x7d : 0x5d)) {
      if (frame.route === "root" && !frame.seen && this.#siblingSignal) this.#fail("otlp");
      this.#frames.pop();
      return frame.route === "span";
    }
    if (frame.phase === "separator") {
      if (b !== 0x2c) this.#fail();
      frame.phase = object ? "key" : "value";
    } else if (frame.phase === "colon") {
      if (b !== 0x3a) this.#fail();
      frame.phase = "value";
    } else if (object && (frame.phase === "first" || frame.phase === "key")) {
      if (b !== 0x22) this.#fail();
      this.#token = {
        tag: "string",
        key: true,
        match: target(frame.route) === undefined ? undefined : "",
        escape: false,
        hex: 0,
        unit: 0,
      };
    } else {
      this.#open(b, object ? frame.next : arrayItem(frame.route));
      frame.phase = "separator";
    }
    return false;
  }

  #open(b: number, route: Route): void {
    if (route !== "skip") {
      const open = route === "resources" || route === "scopes" || route === "spans" ? 0x5b : 0x7b;
      if (b !== open) {
        if (b === 0x7b || b === 0x5b || b === 0x22 || b === 0x2d || digit(b) || b === 0x74 || b === 0x66 || b === 0x6e)
          this.#fail("otlp");
        this.#fail();
      }
    }
    if (b === 0x7b || b === 0x5b) {
      this.#frames.push({ open: b, route, phase: "first", seen: false, next: "skip" });
      this.nesting = Math.max(this.nesting, this.#frames.length);
      if (route === "span") this.#capturing = true;
    } else if (b === 0x22)
      this.#token = { tag: "string", key: false, match: undefined, escape: false, hex: 0, unit: 0 };
    else if (b === 0x2d || digit(b))
      this.#token = { tag: "number", state: b === 0x2d ? "minus" : b === 0x30 ? "zero" : "whole" };
    else if (b === 0x74 || b === 0x66 || b === 0x6e)
      this.#token = { tag: "literal", word: b === 0x74 ? "true" : b === 0x66 ? "false" : "null", index: 1 };
    else this.#fail();
  }
}
