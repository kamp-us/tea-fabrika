import type { Argument, Fault, Hint, Range, SourceHandle, Text, Token } from "../Syntax.ts";
import { fault, locate } from "./location.ts";

type At = Pick<Hint, "expected" | "actor" | "room">;
type CursorToken = Token | { readonly kind: "end"; readonly text: ""; readonly range: Range };

export const isName = (name: string) => /^[A-Za-z0-9_][A-Za-z0-9_-]*$/u.test(name);

export class Refused {
  readonly fault: Fault;

  constructor(problem: Fault) {
    this.fault = problem;
  }
}

export class Cursor {
  readonly #tokens: ReadonlyArray<Token>;
  readonly #end: CursorToken;
  readonly #position: number | undefined;
  #index = 0;
  call:
    | {
        program?: string;
        actor?: string;
        input?: string;
        args: readonly Argument[];
        later?: ReadonlySet<string>;
        field?: string;
      }
    | undefined;
  completion: (Hint & { call?: NonNullable<Cursor["call"]> }) | undefined;
  readonly range: (start: number, end: number) => Range;

  constructor(
    tokens: ReadonlyArray<Token>,
    length: number,
    handle?: SourceHandle,
    position?: number,
  ) {
    this.#tokens = tokens.filter(({ kind }) => kind !== "gap" && kind !== "comment");
    this.#position = position;
    this.range = locate(handle);
    this.#end = { kind: "end", text: "", range: this.range(length, length) };
  }

  peek(ahead = 0): CursorToken {
    return this.#tokens[this.#index + ahead] ?? this.#end;
  }

  span(start: Range): Range {
    return this.range(start.start, this.peek(-1).range.end);
  }

  at(text: string, ahead = 0): boolean {
    const token = this.peek(ahead);
    return (token.kind === "word" || token.kind === "sign") && token.text === text;
  }

  lineEnd(): boolean {
    const { kind } = this.peek();
    return kind === "break" || kind === "end";
  }

  flag(ahead = 0): boolean {
    const token = this.peek(ahead);
    return token.kind === "word" && token.text.startsWith("--");
  }

  offer(at: At): void {
    const position = this.#position;
    if (at.expected === undefined || position === undefined) return;
    const token = this.peek();
    const previous = this.peek(-1);
    // A missing value has an insertion point. Neither a close nor the
    // next flag belongs to it. A closed Step needs a gap like any other
    // value. A colon or arrow can touch the next word.
    const missing = at.expected === "value" && this.flag();
    const word = token.kind === "word" || token.kind === "quoted";
    const inside = word && !missing && token.range.start <= position && position <= token.range.end;
    if (!inside) {
      if (position > token.range.start) return;
      if (
        this.#index &&
        previous.range.end >= position &&
        !(previous.kind === "sign" && previous.text !== ")" && previous.range.end === position)
      )
        return;
      if (this.completion && token.kind === "sign" && token.text === at.expected) return;
    }
    const range = inside ? token.range : this.range(position, position);
    const call = this.call;
    if (call && at.expected === "argument name") {
      // An unfinished flag can stop the reader before later fields.
      // Count only this frame, even with a nested Step to the right.
      const later = new Set<string>();
      let depth = 0;
      for (let i = 1; this.#index + i < this.#tokens.length; i++) {
        if (this.peek(i).kind === "break") break;
        if (this.at("(", i)) depth++;
        if (this.at(")", i) && --depth < 0) break;
        if (!depth && this.flag(i)) later.add(this.peek(i).text.slice(2));
      }
      call.later = later;
    }
    this.completion = call ? { range, ...at, call } : { range, ...at };
  }

  take(at: At = {}): CursorToken {
    const token = this.peek();
    this.offer(at);
    this.#index++;
    return token;
  }

  eat(text: string): CursorToken | undefined {
    return this.at(text) ? this.take({ expected: text }) : undefined;
  }

  want(text: string, related: ReadonlyArray<Range> = []): CursorToken {
    return (
      this.eat(text) ??
      this.reject("expected", "This part of the line is incomplete.", { expected: text, related })
    );
  }

  word(at: At): Text {
    if (this.peek().kind !== "word") {
      this.reject("expected", "A word is required here.", at);
    }
    const { text, range } = this.take(at);
    return { text, range };
  }

  name(prefix = "", at: At = { expected: "name" }): Text {
    const token = this.peek();
    if (
      token.kind !== "word" ||
      !token.text.startsWith(prefix) ||
      !isName(token.text.slice(prefix.length))
    ) {
      this.reject("name", "Use a name in the form this part of the line requires.", at);
    }
    this.take(at);
    return { text: token.text.slice(prefix.length), range: token.range };
  }

  reject(
    code: string,
    explanation: string,
    details: Partial<Omit<Fault, "code" | "explanation" | "range">> = {},
  ): never {
    const token = this.peek();
    if (token.kind === "operator") {
      throw new Refused(
        token.text.startsWith("//")
          ? fault(
              "trailing-comment",
              "Put the comment on its own line.",
              this.range(token.range.start, token.range.start + 2),
            )
          : fault("operator", "This operator is not part of a fabsh line.", token.range),
      );
    }
    this.offer(details);
    const range = this.lineEnd() ? this.range(token.range.start, token.range.start) : token.range;
    throw new Refused(fault(code, explanation, range, details));
  }
}

// A quote or punctuation before @ can also open a mention. Skip a quoted
// mailbox (including any @ inside it) or a punctuation suffix with its domain.
const address =
  /(?:"(?:[^"\\\r\n]|\\.)*"|[!#$%&'*+/=?^`{|}~.-])@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;

/** Keep complete names, in occurrence order. The @ in an email is part of that address. */
export const mentions = (words: string) =>
  Array.from(
    words
      .replace(address, " ")
      .matchAll(/(?<![\p{L}\p{N}\p{M}_@])@([A-Za-z0-9_][A-Za-z0-9_-]*)(?![\p{L}\p{N}\p{M}_-])/gu),
    (match) => match[1]!,
  );
