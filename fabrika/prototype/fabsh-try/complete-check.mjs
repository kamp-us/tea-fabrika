// Checks tab completion in fabsh-try inside a private tmux server (-L fabshtry). Test only.
import { execFileSync as x } from "node:child_process";
const dir = new URL(".", import.meta.url).pathname, PL = "land-7> ".length;
const T = (...a) => x("tmux", ["-L", "fabshtry", "-f", "/dev/null", ...a], { encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const kill = () => { try { T("kill-server"); } catch {} };
process.on("exit", kill);

// a quiet room: --stop=22 ends the script after t9's first news, the two questions stay open
async function start(flags = "live", y = 30) {
  kill();
  if (!flags.includes("--list=")) flags += " --list=over";
  T("new-session", "-d", "-s", "try", "-x", "100", "-y", String(y), `env -u NO_COLOR ${process.execPath} ${dir}fabsh-try.mjs ${flags} --fast --stop=22`);
  for (let i = 0; i < 50; i++) { await sleep(200); try { if (T("capture-pane", "-p", "-t", "try").includes("is at step")) break; } catch {} }
  await sleep(400);
}
const lit = async (s) => { T("send-keys", "-t", "try", "-l", s); await sleep(250); };
const key = async (...k) => { T("send-keys", "-t", "try", ...k); await sleep(250); };
const line = async (s) => { await lit(s); await key("Enter"); await sleep(500); };
function snap() {
  const pane = T("capture-pane", "-p", "-t", "try").split("\n"), raw = T("capture-pane", "-p", "-e", "-t", "try").split("\n");
  const [cx, cy] = T("display-message", "-p", "-t", "try", "#{cursor_x} #{cursor_y}").trim().split(" ").map(Number);
  const row = pane[cy] ?? "";
  return { pane, raw, cx, cy, row, rawRow: raw[cy] ?? "", above: pane[cy - 1] ?? "", rawAbove: raw[cy - 1] ?? "", below: pane[cy + 1] ?? "", above2: pane[cy - 2] ?? "", above3: pane[cy - 3] ?? "",
    typed: row.slice(PL, cx).padEnd(Math.max(0, cx - PL)), ghost: row.slice(cx).trimEnd(), bottom: pane.slice(Math.max(0, cy - 4), cy + 1) };
}
const sgrCodes = (raw) => [...raw.join("\n").matchAll(/\x1b\[([0-9;]*)m/g)].flatMap((m) => m[1].split(";")).map(Number).filter((c) => (c >= 30 && c <= 37) || (c >= 90 && c <= 97) || c === 38);

const cases = [
  ["a", "st + Tab -> `stop ` with the space", "live", async () => {
    await lit("st"); await key("Tab"); const s = snap();
    return [s.typed === "stop ", `typed=${JSON.stringify(s.typed)}`, s];
  }],
  ["b", "`stop @t` + Tab -> list row of the flows and a count", "live", async () => {
    await lit("stop @t"); await key("Tab"); const s = snap();
    return [/@t7\s+@t8\s+@t9\s+\(3\)/.test(s.above) && s.typed === "stop @t", `above=${JSON.stringify(s.above)} typed=${JSON.stringify(s.typed)}`, s];
  }],
  ["c", "list open, type 9 -> row narrows to @t9, Tab -> `stop @t9 `", "live", async () => {
    await lit("stop @t"); await key("Tab"); await lit("9"); const mid = snap(); await key("Tab"); const s = snap();
    const narrowed = mid.above.includes("@t9") && !/@t7|@t8/.test(mid.above) && mid.typed === "stop @t9";
    return [narrowed && s.typed === "stop @t9 " && !s.above.includes("(1)"), `narrowed row=${JSON.stringify(mid.above)} then typed=${JSON.stringify(s.typed)}`, s];
  }],
  ["d", "`--builder @` + Tab -> forge and scout only", "live", async () => {
    await lit("land --ticket 7 --builder @"); await key("Tab"); const s = snap();
    return [/@scout/.test(s.above) && /@forge/.test(s.above) && !/ada|noor|@t\d/.test(s.above) && s.above.includes("(2)"), `above=${JSON.stringify(s.above)}`, s];
  }],
  ["e", "`--builder @forge --reviewer @` + Tab -> ends `--reviewer @scout `", "live", async () => {
    await lit("land --ticket 7 --builder @forge --reviewer @"); await key("Tab"); const s = snap();
    return [s.typed.endsWith("--reviewer @scout "), `typed=${JSON.stringify(s.typed)}`, s];
  }],
  ["f", "`as ` + Tab -> hint for a new name, line unchanged", "live", async () => {
    await lit("land --ticket 7 as "); await key("Tab"); const s = snap();
    return [s.above.includes("a new name") && s.typed === "land --ticket 7 as ", `above=${JSON.stringify(s.above)} typed=${JSON.stringify(s.typed)}`, s];
  }],
  ["g1", "`lo` shows faint `g @t7`; Right takes it; Ctrl-F takes it too; cursor stays after typed text", "live", async () => {
    await line("log @t7"); await lit("lo"); const a = snap();
    const dimmed = a.rawRow.includes("\x1b[2mg @t7");
    await key("Right"); const b = snap();
    for (let i = 0; i < 5; i++) await key("BSpace");
    const c = snap(); await key("C-f"); const d = snap();
    return [a.ghost === "g @t7" && dimmed && a.cx === PL + 2 && b.typed === "log @t7" && b.ghost === "" && b.cx === PL + 7 && c.ghost === "g @t7" && d.typed === "log @t7",
      `ghost=${JSON.stringify(a.ghost)} dim=${dimmed} cx=${a.cx} after Right typed=${JSON.stringify(b.typed)} after Ctrl-F typed=${JSON.stringify(d.typed)}`, a];
  }],
  ["g2", "separate run: Enter on `lo` submits only `lo`", "live", async () => {
    await line("log @t7"); await lit("lo"); await key("Enter"); await sleep(500); const s = snap();
    const own = s.pane.filter((r) => /ada\s+>\s+lo\s*$/.test(r)).length, logs = s.pane.filter((r) => /ada\s+>\s+log @t7/.test(r)).length;
    const refused = s.pane.some((r) => r.includes("no program lo here"));
    return [own === 1 && logs === 1 && refused, `rows "ada > lo"=${own}, rows "ada > log @t7"=${logs} (1 = only the first run), refused=${refused}`, s];
  }],
  ["h", "`stop @` Tab Tab, Escape -> exact typed text, wait rows back", "live", async () => {
    await lit("stop @"); await key("Tab"); const m1 = snap(); await key("Tab"); const m2 = snap(); await key("Escape"); const s = snap();
    const open = m1.typed === "stop @t" && /\(3\)/.test(m2.above);
    const waitsBack = s.bottom.some((r) => r.includes("@t7 fix   noor may too")) && !s.bottom.some((r) => r.includes("(3)"));
    return [open && s.typed === "stop @" && waitsBack, `after Tab ${JSON.stringify(m1.typed)}, list ${JSON.stringify(m2.above)}, after Escape ${JSON.stringify(s.typed)}, waitsBack=${waitsBack}`, s];
  }],
  ["i", "empty line + Tab still fills the first question's answer", "live", async () => {
    await key("Tab"); const s = snap();
    return [s.typed === "@t7 fix", `typed=${JSON.stringify(s.typed)}`, s];
  }],
  ["j", "lines mode: Tab with several prints one plain line, prompt again below", "lines", async () => {
    await lit("l"); await key("Tab"); const s = snap();
    const li = s.pane.findIndex((r) => /^land\s+log\s+live\s+lines\s+look\s+list\s+\(6\)\s*$/.test(r)), echoes = s.pane.map((r, i) => (r.startsWith("land-7> l") ? i : -1)).filter((i) => i >= 0);
    return [li >= 0 && echoes.length === 2 && echoes[0] < li && li < echoes[1] && echoes[1] === s.cy && s.typed === "l", `list row at ${li}, prompt rows at ${echoes}, cursor row ${s.cy}`, s];
  }],
  ["k", "--color=off: an open list has no color codes at all", "live --color=off", async () => {
    await lit("stop @t"); await key("Tab"); const s = snap(), codes = sgrCodes(s.raw);
    return [/\(3\)/.test(s.above) && codes.length === 0, `list row=${JSON.stringify(s.above)}, color codes found: ${JSON.stringify(codes)}`, s];
  }],
  ["l", "default color: names in the list wear the room's name colors", "live", async () => {
    await lit("land --ticket 7 --builder @"); await key("Tab"); const s = snap();
    const ok = /(\[|;)36m@scout/.test(s.rawAbove) && /(\[|;)35m@forge/.test(s.rawAbove);
    return [ok, `raw row=${JSON.stringify(s.rawAbove)}`, s];
  }],
  // ---- added after the agent's base: the four places, the two ways to open, capitals, the tab label
  ["m", "below (the start): questions stay above the prompt, the list sits under it", "live --list=below", async () => {
    await lit("stop @t"); await key("Tab"); const a = snap(); await lit("9"); await key("Tab"); const s = snap();
    const open = LIST3.test(a.below) && a.typed === "stop @t" && a.cx === PL + 7 && a.above.includes("@t8 raise") && a.above2.includes("@t7 fix");
    return [open && s.typed === "stop @t9 " && s.below.trim() === "" && s.above.includes("@t8 raise"), `below=${JSON.stringify(a.below)} above=${JSON.stringify(a.above.slice(0, 20))} then typed=${JSON.stringify(s.typed)} below=${JSON.stringify(s.below)}`, a];
  }],
  ["n", "below: a room row that arrives while the list is open lands above it; one prompt, one list", "live --list=below", async () => {
    T("send-keys", "-t", "try", "-l", "# @scout hi"); T("send-keys", "-t", "try", "Enter"); T("send-keys", "-t", "try", "-l", "stop @t"); T("send-keys", "-t", "try", "Tab");
    await sleep(150); const a = snap(); await sleep(1600); const s = snap();
    const reply = (p) => p.findIndex((r) => /scout\s+#\s+@ada on it/.test(r)), count = (p, f) => p.filter(f).length;
    const before = reply(a.pane) < 0 && LIST3.test(a.below);
    const after = reply(s.pane) >= 0 && reply(s.pane) < s.cy && LIST3.test(s.below) && s.typed === "stop @t" && count(s.pane, (r) => r.includes("(3)")) === 1 && count(s.pane, (r) => r.startsWith("land-7> ")) === 1 && s.above.includes("@t8 raise");
    return [before && after, `list open before the reply=${before}; after: reply row ${reply(s.pane)}, prompt row ${s.cy}, lists ${count(s.pane, (r) => r.includes("(3)"))}, prompts ${count(s.pane, (r) => r.startsWith("land-7> "))}`, s];
  }],
  ["o", "row: one more row above the prompt, the questions stay", "live --list=row", async () => {
    await lit("stop @t"); await key("Tab"); const s = snap();
    return [LIST3.test(s.above) && s.above2.includes("@t8 raise") && s.above3.includes("@t7 fix") && s.typed === "stop @t", `above=${JSON.stringify(s.above)} above2=${JSON.stringify(s.above2.slice(0, 20))}`, s];
  }],
  ["p", "inline: the list on the prompt line, after the cursor", "live --list=inline", async () => {
    await lit("stop @t"); await key("Tab"); const s = snap();
    return [/^land-7> stop @t\s+@t7 @t8 @t9 \(3\)/.test(s.row) && s.cx === PL + 7 && s.above.includes("@t8 raise"), `row=${JSON.stringify(s.row.trimEnd())} cx=${s.cx}`, s];
  }],
  ["q", "open at: the list opens by itself after @, not before; Escape closes it, keeps the line and stays quiet", "live --list=below --open=at", async () => {
    await lit("st"); const a = snap(); await lit("op @"); const b = snap(); await key("Escape"); const c = snap(); await lit("t"); const d = snap(); await key("Tab"); const e = snap();
    const ok = a.below.trim() === "" && LIST3.test(b.below) && b.typed === "stop @" && c.below.trim() === "" && c.typed === "stop @" && d.below.trim() === "" && d.typed === "stop @t" && LIST3.test(e.below);
    return [ok, `st:${JSON.stringify(a.below.trim())} @:${JSON.stringify(b.below.trim())} esc:${JSON.stringify(c.below.trim())} line ${JSON.stringify(c.typed)} t:${JSON.stringify(d.below.trim())} tab:${JSON.stringify(e.below.trim())}`, b];
  }],
  ["r", "open all: the list opens at any word", "live --list=below --open=all", async () => {
    await lit("s"); const s = snap();
    return [/^summon\s+stop\s+\(2\)/.test(s.below) && s.typed === "s", `below=${JSON.stringify(s.below.trim())}`, s];
  }],
  ["s", "Tab forgives a capital and writes the real name", "live --list=below", async () => {
    await lit("@Sc"); await key("Tab"); const a = snap(); for (let i = 0; i < 7; i++) await key("BSpace");
    await lit("stop @T"); await key("Tab"); const s = snap();
    return [a.typed === "@scout " && s.typed === "stop @t" && LIST3.test(s.below), `@Sc -> ${JSON.stringify(a.typed)}; stop @T -> ${JSON.stringify(s.typed)} below=${JSON.stringify(s.below.trim())}`, s];
  }],
  ["t1", "case exact: Enter refuses @Scout with one guess", "live", async () => {
    await line("@Scout hi"); await sleep(1200); const s = snap();
    const said = s.pane.some((r) => r.includes("no Scout here. did you mean @scout")), ran = s.pane.some((r) => /scout\s+#\s+@ada on it/.test(r));
    return [said && !ran, `refused with a guess=${said}, scout answered=${ran}`, s];
  }],
  ["t2", "case any: @Scout is @scout, kept with the real name", "live --case=any", async () => {
    await line("@Scout hi"); await sleep(1200); const s = snap();
    const kept = s.pane.some((r) => /ada\s+>\s+@scout hi/.test(r)), ran = s.pane.some((r) => /scout\s+#\s+@ada on it/.test(r)), said = s.pane.some((r) => r.includes("no Scout here"));
    return [kept && ran && !said, `kept as @scout=${kept}, scout answered=${ran}, refused=${said}`, s];
  }],
  ["u", "<tab> on the question shows only on an empty line", "live --list=below", async () => {
    const a = snap(); await lit("s"); const s = snap();
    const on = a.bottom.some((r) => r.includes("? <tab> @t7 fix")), off = !s.bottom.some((r) => r.includes("<tab>")) && s.bottom.some((r) => /^\?\s+@t7 fix   noor may too/.test(r));
    return [on && off, `empty line shows it=${on}, typing hides it=${off}`, s];
  }],
  ["v", "ctrl+t steps the list place: below, then over", "live --list=below", async () => {
    await key("C-t"); await sleep(300); const a = snap(); await lit("stop @t"); await key("Tab"); const s = snap();
    return [a.pane.some((r) => r.includes("try: list over")) && LIST3.test(s.above) && s.below.trim() === "", `said=${a.pane.some((r) => r.includes("try: list over"))} above=${JSON.stringify(s.above)}`, s];
  }],
  ["w", "below on a short screen, prompt at the bottom: nothing is left behind", "live --list=below", async () => {
    await lit("stop @t"); await key("Tab"); const a = snap(); await key("Escape"); const b = snap(); await key("Tab"); await lit("9"); await key("Tab"); const s = snap();
    const count = (p, f) => p.filter(f).length, prompts = (p) => count(p, (r) => r.startsWith("land-7> "));
    const ok = LIST3.test(a.below) && prompts(a.pane) === 1 && count(b.pane, (r) => r.includes("(3)")) === 0 && prompts(b.pane) === 1 && b.typed === "stop @t" && s.typed === "stop @t9 " && prompts(s.pane) === 1 && count(s.pane, (r) => /\(\d\)\s*$/.test(r)) === 0 && s.above.includes("@t8 raise");
    return [ok, `open: below=${JSON.stringify(a.below.trim())} prompts=${prompts(a.pane)}; esc: lists=${count(b.pane, (r) => r.includes("(3)"))} prompts=${prompts(b.pane)}; end: ${JSON.stringify(s.typed)} prompts=${prompts(s.pane)} rows=${s.pane.length} cy=${s.cy}`, s];
  }, 12],
];
const LIST3 = /^@t7\s+@t8\s+@t9\s+\(3\)\s*$/;

let failed = 0;
const only = process.argv.slice(2);   // node complete-check.mjs j w: run just these
try {
  for (const [id, desc, flags, run, y] of cases.filter((k) => !only.length || only.includes(k[0]))) {
    let ok = false, note = "", s = null;
    try { await start(flags, y); [ok, note, s] = await run(); } catch (e) { note = `error: ${e.message.split("\n")[0]}`; try { s = snap(); } catch {} }
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"} ${id}  ${desc}\n     ${note}`);
    for (const r of s?.bottom ?? []) console.log(`     | ${r}`);
  }
} finally { kill(); }
console.log(failed ? `\n${failed} FAILED` : only.length ? `\nall ${only.length} asked for passed` : `\nall ${cases.length} passed`);
process.exit(failed ? 1 : 0);
