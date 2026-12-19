// PROTOTYPE, throwaway. A small reader for the prompt's supported lines.
import { parse } from "../../parse.ts";

type Line =
  | { kind: "ignore" }
  | { kind: "use"; names: string[] }
  | { kind: "start"; program: string; name: string; args: Record<string, string> }
  | { kind: "send"; name: string; input: string; args: Record<string, string> }
  | { kind: "stop"; name: string }
  | { kind: "call"; name: string; process: string; input: string; args: Record<string, string> };

const name = /^[\w-]+$/u;
const address = /^@[\w-]+$/u;

export function line(source: string): Line {
  if (/[\r\n]/u.test(source)) throw new Error("enter one line at a time");

  const words: string[] = [];
  let rest = source.trim();
  while (rest && !rest.startsWith("//")) {
    const match = /^("[^"]*"|(?:(?!\/\/)[^\s"])+)(?=\s|\/\/|$)/u.exec(rest);
    if (!match) throw new Error("expected a word or double-quoted value");
    words.push(match[0]);
    rest = rest.slice(match[0].length).trimStart();
  }

  const first = words[0];
  if (first === undefined) return { kind: "ignore" };
  if (first === "use" || first === "from") {
    const local = first === "use" ? words.slice(1) : words.slice(3);
    if (first === "from" && (words[1] !== "." || words[2] !== "use"))
      throw new Error("only local use is supported");
    const parsed = parse(`from . use ${local.join(" ")}`).uses[0];
    const names = [...(parsed?.names ?? [])];
    if (
      !names.length ||
      names.some((entry) => !name.test(entry)) ||
      new Set(names).size !== names.length
    )
      throw new Error("use takes distinct names");
    return { kind: "use", names };
  }
  if (first === "stop") {
    if (words.length !== 2 || !address.test(words[1]!)) throw new Error("stop takes one @name");
    return { kind: "stop", name: words[1]!.slice(1) };
  }

  const addressed = first.startsWith("@");
  if (addressed && first.includes("/"))
    throw Error(
      "send to the public name " + first.split("/")[0] + ". Nested names are for viewing only.",
    );
  if (addressed ? !address.test(first) : !name.test(first))
    throw new Error("expected a short name");
  const input = addressed ? words[1] : first;
  if (input === undefined || !name.test(input)) throw new Error("expected an input name");

  const argsAt = addressed ? 2 : 1;
  const asAt = words.indexOf("as", argsAt);
  const named = asAt !== -1;
  if (named && (asAt !== words.length - 2 || !name.test(words[asAt + 1]!)))
    throw new Error("as takes one name, at the end");
  if (!named && !addressed) throw new Error("add as and a name for this example");

  const args: Record<string, string> = Object.create(null);
  const plainWords = words.slice(0, argsAt);
  const end = named ? asAt : words.length;
  for (let at = argsAt; at < end; at += 2) {
    const flag = words[at]!;
    const value = at + 1 < end ? words[at + 1] : undefined;
    if (!/^--[\w-]+$/u.test(flag) || value === undefined || value.startsWith("--"))
      throw new Error("args are spelled --name value");
    const quoted = value.startsWith('"');
    if (!quoted && /[|;&<>$`]/u.test(value)) throw new Error("expected a plain or quoted value");
    args[flag.slice(2)] = quoted ? value.slice(1, -1) : value;
    // The script reader splits on spaces. Hand it a single word for each value.
    plainWords.push(flag, "value");
  }
  const parsed = parse([...plainWords, "as", named ? words[asAt + 1]! : "send"].join(" "));
  if (addressed) {
    const call = parsed.calls[0]!;
    return named
      ? { kind: "call", name: call.name, process: call.process, input: call.input, args }
      : { kind: "send", name: call.process, input: call.input, args };
  }

  const step = parsed.steps[0];
  if (!step) throw new Error("expected a program to start");
  return { kind: "start", program: step.program, name: step.name, args };
}
