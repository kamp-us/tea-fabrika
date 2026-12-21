import type { Fault, Range, SourceHandle } from "../Syntax.ts";

export const locate =
  (source?: SourceHandle) =>
  (start: number, end: number): Range =>
    source === undefined ? { start, end } : { start, end, source };

export const fault = (
  code: string,
  explanation: string,
  range: Range,
  details: Partial<Omit<Fault, "code" | "explanation" | "range">> = {},
): Fault => ({ code, explanation, range, related: [], ...details });
