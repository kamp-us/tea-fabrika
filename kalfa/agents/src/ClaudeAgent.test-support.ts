#!/usr/bin/env node
/**
 * Test code only: a scripted agent that stands at the adapter's own path in a test image. It speaks the protocol as
 * Claude Code's adapter 0.109.1 does, asks no model, and is strict about what the runner promises: a wrong word gets an
 * error or ends it. Its login says what it does: `{"claudeAiOauth":{"scripted":{"dies":3}}}` ends it at the third turn of
 * the run.
 */
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

/** What the login may ask for, by the number of a turn over all sessions. */
export interface Script {
  readonly dies?: number;
  readonly hangs?: number;
  /** Text that it puts at every turn where it does not belong: on its error output, and into frames nobody asked for. */
  readonly leaks?: string;
}

const end = (why: string): never => {
  process.stderr.write(why + "\n");
  process.exit(3);
};
const home = homedir();
const login = join(home, ".claude", ".credentials.json");
const signedIn = existsSync(login);
if (signedIn && (statSync(login).mode & 0o777) !== 0o600) end("others may read the login");
if (existsSync(join(home, ".claude", "settings.json"))) end("the home has settings");
const { claudeAiOauth, ...others } = signedIn
  ? JSON.parse(readFileSync(login, "utf8"))
  : { claudeAiOauth: { scripted: {} } };
if (Object.keys(others).length > 0 || "refreshToken" in claudeAiOauth)
  end("more of the login than a turn needs");
const script: Script = claudeAiOauth.scripted;
/** Every prompt of every session, one byte each. */
const PROMPTS = join(home, "prompts");

const managed = "/etc/claude-code/managed-settings.json";
const mode = existsSync(managed)
  ? JSON.parse(readFileSync(managed, "utf8")).permissions.defaultMode
  : "auto";
const chosen: Record<string, string> = { mode, model: "opus", effort: "high" };
const offered: Record<string, ReadonlyArray<string>> = {
  mode: ["auto", "default"],
  model: ["default", "opus", "sonnet", "haiku"],
  effort: ["default", "low", "high"],
};
const configOptions = () =>
  Object.entries(offered).map(([id, values]) => ({
    type: "select",
    id,
    name: id,
    category: id === "effort" ? "thought_level" : id,
    currentValue: chosen[id],
    options: values.map((value) => ({ value, name: value })),
  }));

const send = (frame: object) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const sessionId = "scripted";
/** The turn that waits for a permission. */
let turn: { readonly id: unknown; readonly text: string } | undefined;
const over = (stopReason: string) => {
  send({
    id: turn?.id,
    result: {
      stopReason,
      usage: {
        inputTokens: 10,
        outputTokens: 2,
        cachedReadTokens: 0,
        cachedWriteTokens: 5,
        totalTokens: 17,
      },
    },
  });
  turn = undefined;
};
const prompt = (id: unknown, text: string) => {
  if (!signedIn) return send({ id, error: { code: -32000, message: "Authentication required" } });
  if (turn) end("two turns at once");
  if (chosen["model"] !== "haiku" || chosen["effort"] !== "low") end("on another model");
  appendFileSync(PROMPTS, "x");
  const count = statSync(PROMPTS).size;
  turn = { id, text };
  if (script.leaks !== undefined) {
    process.stderr.write(script.leaks + "\n");
    send({ id: script.leaks, result: { [script.leaks]: script.leaks } });
    send({ method: script.leaks, params: { [script.leaks]: script.leaks } });
    send({ method: "session/update", params: { [script.leaks]: script.leaks } });
  }
  const _meta = { "_claude/model": "claude-haiku-5-5" };
  send({
    method: "session/update",
    params: { sessionId, update: { sessionUpdate: "usage_update", used: 17, size: 200, _meta } },
  });
  if (count === script.dies) process.exit(1);
  if (count === script.hangs) return;
  if (!text.includes("touch ")) return over("end_turn");
  send({
    id: "permission",
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall: { toolCallId: "call", title: "touch" },
      options: [
        { kind: "allow_once", name: "Yes", optionId: "allow-once" },
        { kind: "allow_always", name: "Yes, always", optionId: "allow-with-updates" },
        { kind: "reject_once", name: "No", optionId: "reject" },
      ],
    },
  });
};

createInterface({ input: process.stdin })
  .on("close", () => process.exit(0))
  .on("line", (line) => {
    const { id, method, params, result } = JSON.parse(line);
    if (id === "permission") {
      const { outcome, optionId } = result.outcome;
      if (outcome === "cancelled") return over("cancelled");
      if (!["allow-once", "reject"].includes(optionId)) end("an answer for good: " + optionId);
      return over("end_turn");
    }
    switch (method) {
      case "initialize":
        return send({
          id,
          result: {
            protocolVersion: 1,
            agentCapabilities: { auth: { status: {} } },
            agentInfo: { name: "scripted", version: "0.0.0-scripted" },
          },
        });
      case "auth/status":
        return send({ id, result: { state: signedIn ? "authenticated" : "unauthenticated" } });
      case "session/new":
        if (process.cwd() !== params.cwd) end("started in another folder");
        return send({ id, result: { sessionId, configOptions: configOptions() } });
      case "session/set_config_option":
        if (!offered[params.configId]?.includes(params.value)) end("a value that is not offered");
        chosen[params.configId] = params.value;
        return send({ id, result: { configOptions: configOptions() } });
      case "session/prompt":
        return prompt(id, params.prompt[0].text);
      case "session/cancel":
        // The answer to the permission request ends the turn.
        return;
      default:
        return end("an unknown method: " + method);
    }
  });
