// Throwaway declaration study. These fixtures describe one argument and one version.
import { readFileSync } from "node:fs";

import { readFab } from "./reader.mjs";

const script = readFileSync(new URL("./land.fab", import.meta.url), "utf8");
const operation = "@config.reviewMaxAge";
const fixture = { kind: "read", input: [], answer: "Duration", shared: true };
const declaration = (source, offered) => {
  const { nodes, errors } = readFab(source);
  if (errors.length) return errors[0].message;
  const arg = nodes
    .find((n) => n.kind === "args")
    ?.items.find((item) => item.key.value === "--reviewMaxAge");
  const slot = nodes
    .find((n) => n.kind === "start" && n.program.value === "build")
    ?.fields.find((f) => f.key.value === "--reviewMaxAge");
  if (slot?.value.value !== "$reviewMaxAge" || !arg) return "Missing forwarding to build";
  if (arg.type && arg.type.value !== "build.reviewMaxAge") return "Incompatible declared type";
  if (!arg.fallback) return "Required Duration";
  if (arg.fallback.kind === "literal")
    return arg.fallback.token.value === "5min" ? "Literal duration" : "Not the example duration";
  const ref = arg.fallback.operation;
  if (!nodes.some((n) => n.kind === "requires" && n.actor.value === ref.value.split(".")[0]))
    return "Missing use";
  if (ref.value !== operation || !offered) return "Unknown operation";
  if (
    !offered.shared ||
    offered.kind !== "read" ||
    offered.input.length ||
    offered.answer !== "Duration"
  )
    return "Incompatible operation";
  return "Duration from " + source.slice(ref.start, ref.end);
};
for (const [name, source, offered] of [
  ["inferred", script, fixture],
  ["explicit", script.replace(" = ", " build.reviewMaxAge = "), fixture],
  ["required", script.replace(" = " + operation, ""), fixture],
  ["fixed", script.replace(operation, "5min"), fixture],
  ["quoted", script.replace(operation, '"@config.reviewMaxAge"'), fixture],
  ["missing use", script.replace("use @config", ""), fixture],
  ["unfinished", script.replace(operation, ""), fixture],
  ["unknown", script, undefined],
  ["wrong type", script, { ...fixture, answer: "Text" }],
  ["same shape, paid action", script, { ...fixture, kind: "start" }],
  ["needs input", script, { ...fixture, input: ["repo"] }],
  ["private", script, { ...fixture, shared: false }],
  [
    "ordinary call",
    script.replace("--reviewMaxAge $reviewMaxAge", "--reviewMaxAge @config.reviewMaxAge"),
    fixture,
  ],
])
  console.log(name, "→", declaration(source, offered));
