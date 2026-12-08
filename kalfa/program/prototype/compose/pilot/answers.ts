// PROTOTYPE, throwaway, never merged. Reads a model's reply into `{ P1: "...", ... }`. The reply should be one JSON
// object; a code fence or a sentence around it is tolerated, and so are lines written `P1: <line>`.
import { readFileSync } from "node:fs";

export const parseAnswers = (text: string): Record<string, string> => {
  const body = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(body)?.[1];
  for (const candidate of [body, fenced, body.slice(body.indexOf("{"), body.lastIndexOf("}") + 1)]) {
    if (!candidate) continue;
    try {
      const v = JSON.parse(candidate) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string").map(([k, x]) => [k.trim(), (x as string).trim()]));
      }
    } catch { /* try the next reading */ }
  }
  const lines = body.split("\n").map((l) => /^\s*`?(P\d+):\s*(.*?)`?\s*$/.exec(l)).filter((m): m is RegExpExecArray => m !== null);
  return Object.fromEntries(lines.map((m) => [m[1]!, m[2]!.replace(/`/g, "").trim()]));
};

export const readAnswers = (file: string): Record<string, string> => parseAnswers(readFileSync(file, "utf8"));
