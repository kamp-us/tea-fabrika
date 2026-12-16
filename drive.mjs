// Throwaway test rig. Runs only on a GitHub macOS runner, never on a person's own Mac.
// Starts VoiceOver through Guidepup, opens Apple's Terminal on the prototype, sends keys,
// and after each step prints what VoiceOver spoke since the step before.
//
// Two views of the speech go to the log, so a gap in one shows up against the other:
//   guidepup log   voiceOver.spokenPhraseLog(): Guidepup polls "last phrase" after each action
//   raw sampler    our own loop that reads VoiceOver's "last phrase" every ~100 ms and keeps each change
// Both read one value at a time, so two phrases spoken between two reads can show up as one.
import guidepup from "@guidepup/guidepup";
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { voiceOver } = guidepup;
const LOG = "spoken-log.txt";
const BUDGET_MS = 8 * 60 * 1000; // stop starting new scenarios after this
const HARD_MS = 10 * 60 * 1000; // stop everything after this
const began = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => `[+${((Date.now() - began) / 1000).toFixed(1)}s]`;

writeFileSync(LOG, "");
function log(line = "") {
  console.log(line);
  appendFileSync(LOG, line + "\n");
}
const why = (e) => {
  const out = [];
  for (let c = e; c; c = c.cause) out.push(String(c?.message ?? c));
  return out.join(" <- ");
};

// raw sampler
const samples = [];
let sampling = false;
let sampler = null;
const osa = (script) =>
  new Promise((resolve) =>
    execFile("/usr/bin/osascript", ["-e", script], { timeout: 5000 }, (e, out) => resolve(e ? null : out.trim())),
  );
async function sampleLoop() {
  let prev = null;
  while (sampling) {
    const p = await osa('tell application "VoiceOver" to return content of last phrase');
    if (p && p !== "missing value" && p !== prev) {
      prev = p;
      samples.push({ t: Date.now(), phrase: p.replace(/\s\s+/g, " ") });
    }
    await sleep(100);
  }
}
// wait until nothing new was sampled for `still` ms (at most `max` ms)
async function quiet(since, still, max) {
  const limit = Date.now() + max;
  for (;;) {
    const lastT = Math.max(since, samples.at(-1)?.t ?? 0);
    if (Date.now() - lastT >= still || Date.now() >= limit) return;
    await sleep(200);
  }
}

// Terminal
const dir = mkdtempSync(join(tmpdir(), "vo-"));
let launches = 0;
function openTerminal(args) {
  const file = join(dir, `run-${++launches}.command`);
  writeFileSync(file, `#!/bin/bash\ncd "${process.cwd()}"\nexec "${process.execPath}" fabsh-try.mjs ${args}\n`);
  chmodSync(file, 0o755);
  execFileSync("/usr/bin/open", ["-a", "Terminal", file]);
}
// Not Guidepup's `application` option: it activates the app through AppleScript, and that makes macOS ask
// "may this control Terminal?", a dialog nobody can answer on a runner. `open -a` brings Terminal to the front
// without it, then the keys go to the front app.
const focusTerminal = () => execFileSync("/usr/bin/open", ["-a", "Terminal"]);
const press = (key, capture = true) => (focusTerminal(), voiceOver.press(key, { capture }));
const type = (text) => (focusTerminal(), voiceOver.type(text, { capture: text.length <= 2 ? true : "initial" }));
async function closeTerminal() {
  try {
    await press("Control+d", false); // the prototype leaves on ctrl+d
  } catch {}
  await sleep(500);
  try {
    execFileSync("/usr/bin/killall", ["Terminal"]);
  } catch {}
  await sleep(1500);
}

let failures = 0;
async function step(id, title, action, still = 2000, max = 10000) {
  log("");
  log(`--- ${id}: ${title} ${stamp()}`);
  await voiceOver.clearSpokenPhraseLog();
  const t0 = Date.now();
  try {
    await action();
  } catch (e) {
    failures++;
    log(`  STEP FAILED: ${why(e)}`);
  }
  await quiet(t0, still, max);
  let entries = [];
  try {
    entries = await voiceOver.spokenPhraseLog();
  } catch (e) {
    log(`  could not read the guidepup log: ${why(e)}`);
  }
  log(`  guidepup log: ${entries.length} entries`);
  entries.forEach((p, i) => log(`    ${i + 1}. ${p === "" ? "(nothing)" : JSON.stringify(p)}`));
  const heard = samples.filter((s) => s.t >= t0);
  log(`  raw sampler: ${heard.length} phrases`);
  heard.forEach((s, i) => log(`    ${i + 1}. +${((s.t - t0) / 1000).toFixed(1)}s ${JSON.stringify(s.phrase)}`));
}

const SCENARIOS = [
  {
    id: "A",
    args: "lines --fast --stop=22 --color=off",
    steps: [
      ["2", "type: stop @t", () => type("stop @t")],
      ["3", "press Tab (a list of three names is printed)", () => press("Tab")],
      ["4", "type: 9, then press Tab", async () => (await type("9"), await press("Tab"))],
      ["5", "press Enter", () => press("Enter")],
    ],
  },
  {
    id: "B",
    args: "live --fast --stop=22 --list=below",
    steps: [
      ["2", "type: stop @t", () => type("stop @t")],
      ["3", "press Tab (the list appears under the prompt)", () => press("Tab")],
      ["4", "type: 9, then press Tab", async () => (await type("9"), await press("Tab"))],
      ["5", "press Enter", () => press("Enter")],
    ],
  },
  {
    id: "C",
    args: "live --fast --stop=22 --list=over",
    steps: [
      ["2", "type: stop @t", () => type("stop @t")],
      ["3", "press Tab (the list takes the place of the two question rows)", () => press("Tab")],
      ["4", "type: 9, then press Tab", async () => (await type("9"), await press("Tab"))],
    ],
  },
  {
    id: "D",
    args: "live --fast --stop=22",
    steps: [
      ["1", "type: la (a faint guess appears after the cursor)", () => type("la")],
      ["2", "press the Right arrow", () => press("ArrowRight")],
    ],
  },
  {
    id: "E",
    args: "live --fast --stop=22",
    steps: [["1", "press Tab on the empty line (fills the answer to the first question)", () => press("Tab")]],
  },
];

async function run() {
  log(`voiceover-try, Guidepup spoken log. node ${process.version}, ${process.platform}`);
  try {
    log(execFileSync("/usr/bin/sw_vers", { encoding: "utf8" }).trim());
  } catch {}
  execFileSync("/usr/bin/defaults", ["write", "com.apple.Terminal", "NSQuitAlwaysKeepsWindows", "-bool", "false"]);

  log(`\nstarting VoiceOver ${stamp()}`);
  await voiceOver.start({ restoreUserScreenReader: false });
  log(`VoiceOver started ${stamp()}`);
  sampling = true;
  sampler = sampleLoop();

  for (const sc of SCENARIOS) {
    if (Date.now() - began > BUDGET_MS) {
      log(`\nSCENARIO ${sc.id} SKIPPED: out of time budget`);
      continue;
    }
    log(`\n==================== SCENARIO ${sc.id}: node fabsh-try.mjs ${sc.args}`);
    const wanted = sc.id === "A" || sc.id === "B";
    await step(
      wanted ? "1" : "0",
      "open Terminal, wait until the room is quiet" + (wanted ? "" : " (setup, not asked for)"),
      async () => {
        openTerminal(sc.args);
        await voiceOver.capture(() => sleep(1000), { capture: true });
      },
      4000,
      40000,
    );
    for (const [n, title, action] of sc.steps) await step(n, title, action);
    await closeTerminal();
  }
}

const watchdog = setTimeout(async () => {
  log(`\nHARD TIME LIMIT reached ${stamp()}`);
  await finish(1);
}, HARD_MS);

let done = false;
async function finish(code) {
  if (done) return;
  done = true;
  sampling = false;
  try {
    await closeTerminal();
  } catch {}
  try {
    await voiceOver.stop();
    log(`\nVoiceOver stopped ${stamp()}`);
  } catch (e) {
    log(`\nVoiceOver stop failed: ${why(e)}`);
  }
  clearTimeout(watchdog);
  log(`\nDONE ${stamp()}, failed steps: ${failures}`);
  process.exit(code);
}

try {
  await run();
  await finish(failures ? 1 : 0);
} catch (e) {
  log(`\nDRIVER FAILED: ${why(e)}`);
  await finish(1);
}
