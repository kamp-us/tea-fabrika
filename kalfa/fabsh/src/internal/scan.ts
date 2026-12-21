import type { Fault, SourceHandle, Token } from "../Syntax.ts";
import { fault, locate } from "./location.ts";

const isBreak = (char: string | undefined) => char === "\r" || char === "\n";
const isGap = (char: string | undefined) => char === " " || char === "\t";
const isOperator = (char: string) => ";&|<>`".includes(char);
const signs = new Set(["{", "}", ":", ",", "?", "!", "=", "(", ")"]);

export function scan(source: string, handle?: SourceHandle) {
  const range = locate(handle);
  const tokens: Array<Token> = [];
  const faults: Array<Fault> = [];
  let offset = 0;
  let first = true;
  const url = /[a-z][a-z0-9+.-]*:\/\//iy;

  const emit = (kind: Token["kind"], start: number, text?: string) => {
    const raw = source.slice(start, offset);
    tokens.push({ kind, range: range(start, offset), raw, text: text ?? raw });
  };

  const quote = (start: number) => {
    let text = "";
    while (offset < source.length && !isBreak(source[offset])) {
      const char = source[offset++];
      if (char === '"') {
        emit("quoted", start, text);
        return;
      }
      if (char === "\\") {
        const next = source[offset];
        if (next === '"' || next === "\\") {
          text += next;
          offset++;
          continue;
        }
        faults.push(fault("escape", "Escape a quote or a backslash.", range(offset - 1, offset)));
      }
      text += char;
    }
    faults.push(
      fault("quote", "Close the quote on this line.", range(start, start + 1), { expected: '"' }),
    );
    emit("quoted", start, text);
  };

  const word = (start: number) => {
    url.lastIndex = start;
    const isUrl = url.test(source);
    let parentheses = 0;
    if (isUrl) offset = url.lastIndex;
    while (offset < source.length) {
      const char = source[offset];
      if (char === undefined || isGap(char) || isBreak(char) || char === '"') break;
      if (char === "(") parentheses++;
      if (char === ")") {
        if (parentheses === 0) break;
        parentheses--;
      }
      if (
        !isUrl &&
        ((signs.has(char) && char !== "(" && char !== ")") ||
          isOperator(char) ||
          source.startsWith("->", offset) ||
          source.startsWith("$(", offset))
      ) {
        break;
      }
      offset++;
    }
    emit("word", start);
  };

  while (offset < source.length) {
    const start = offset;
    const char = source.charAt(offset++);
    if (isBreak(char)) {
      if (char === "\r" && source[offset] === "\n") offset++;
      emit("break", start);
      first = true;
      continue;
    }
    if (isGap(char)) {
      while (isGap(source[offset])) offset++;
      emit("gap", start);
      continue;
    }
    const slashPair = char === "/" && source[offset] === "/";
    if ((first && char === "#") || slashPair) {
      while (offset < source.length && !isBreak(source[offset])) offset++;
      if (char === "#") emit("post", start, source.slice(start + 1, offset));
      else if (first) emit("comment", start);
      else {
        emit("operator", start);
        faults.push(
          fault("trailing-comment", "Put the comment on its own line.", range(start, start + 2)),
        );
      }
      first = false;
      continue;
    }
    first = false;
    if (char === '"') quote(start);
    else if (char === "-" && source[offset] === ">") {
      offset++;
      emit("sign", start);
    } else if (signs.has(char)) emit("sign", start);
    else if (isOperator(char) || (char === "$" && source[offset] === "(")) {
      if (char === "$") offset++;
      emit("operator", start);
    } else word(start);
  }
  return { tokens, faults };
}
