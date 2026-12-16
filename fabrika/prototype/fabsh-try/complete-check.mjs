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
  ["l", "rich color: names in the list wear the room's name colors", "live --color=rich", async () => {
    await lit("land --ticket 7 --builder @"); await key("Tab"); const s = snap();
    const ok = /(\[|;)36m@scout/.test(s.rawAbove) && /(\[|;)35m@forge/.test(s.rawAbove);
    return [ok, `raw row=${JSON.stringify(s.rawAbove)}`, s];
  }],
  // ---- added after the agent's base: the four places, the ways to open, capitals, the tab label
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
  ["t1", "Enter is exact: @Scout is refused with one guess, and nothing runs", "live", async () => {
    await line("@Scout hi"); await sleep(1200); const s = snap();
    const said = s.pane.some((r) => r.includes("no Scout here. did you mean @scout")), ran = s.pane.some((r) => /scout\s+#\s+@ada on it/.test(r));
    return [said && !ran, `refused with a guess=${said}, scout answered=${ran}`, s];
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
  // ---- family color: a name wears the color of the person who started it
  ["x1", "family (default): ada=family-1-1, noor=family-2-1; what they started wears another shade; `to you` has no hue", "live", async () => {
    const s = await warm(), h = (n) => hexOf(s.raw, n), has = (n, list) => list.includes(h(n));
    const toYou = s.raw.filter((r) => /to you {3}/.test(r)).map((r) => r.slice(0, r.search(/to you {3}/) + 7));
    const ok = h("ada") === D1[0] && h("noor") === D2[0] && has("forge", D1.slice(1)) && has("t7", D1.slice(1)) && has("scout", D2.slice(1)) && has("t8", D2.slice(1)) && toYou.length >= 2 && toYou.every((r) => !r.includes("38;2"));
    return [ok, ["ada", "noor", "forge", "t7", "scout", "t8"].map((n) => `${n}=${h(n)}`).join(" ") + ` | to you rows=${toYou.length}, any 38;2 on them=${toYou.some((r) => r.includes("38;2"))}`, s];
  }, 40],
  ["x2", "family: no two actors wear the same color in the quiet room", "live", async () => {
    const s = await warm(), who = ["ada", "noor", "forge", "scout", "t7", "t8", "t9"], got = who.map((n) => hexOf(s.raw, n));
    return [got.every(Boolean) && new Set(got).size === who.length, who.map((n, i) => `${n}=${got[i]}`).join(" "), s];
  }, 40],
  ["x3", "--color=family-light: ada and noor wear the light family-1-1 and family-2-1", "live --color=family-light", async () => {
    const s = await warm(), a = hexOf(s.raw, "ada"), n = hexOf(s.raw, "noor"), f = hexOf(s.raw, "forge");
    return [a === L1[0] && n === L2[0] && L1.slice(1).includes(f), `ada=${a} (want ${L1[0]}) noor=${n} (want ${L2[0]}) forge=${f}`, s];
  }, 40],
  ["x4", "an open list, in all four places: each name wears the color of its name column", "live", async () => {
    const notes = []; let ok = true, last = null;
    for (const place of ["below", "over", "row", "inline"]) {
      await start(`live --list=${place}`, 40); const base = await warm(true); await lit("# hey @"); await key("Tab"); const s = last = snap();
      const listRow = s.raw.find((r) => r.replace(/\x1b\[[0-9;]*m/g, "").includes("(7)")) ?? "";
      const names = ["ada", "noor", "scout", "forge", "t7", "t8", "t9"], mism = names.filter((n) => { const m = listRow.match(new RegExp(`38;2;(\\d+);(\\d+);(\\d+)m@${n}\\b`)); return !m || hx(m[1], m[2], m[3]) !== hexOf(base.raw, n); });
      ok &&= listRow !== "" && mism.length === 0; notes.push(`${place}: ${listRow ? 7 - mism.length : 0}/7 match`);
    }
    return [ok, notes.join(", "), last];
  }, 40],
  ["x5", "a flow landed while the try runs (noor types `land --ticket 10 as t10`) wears a shade of noor's family", "live --stop=34", async () => {
    for (let i = 0; i < 40 && !T("capture-pane", "-p", "-t", "try").includes("t10"); i++) await sleep(250);
    await sleep(500); const s = snap(), t = hexOf(s.raw, "t10"), landRow = s.pane.some((r) => /noor\s+>\s+land --ticket 10 as t10/.test(r));
    return [landRow && D2.slice(1).includes(t), `landed by noor=${landRow}, t10=${t}, family 2 shades 2..4 = ${D2.slice(1).join(" ")}, scout=${hexOf(s.raw, "scout")} (the rule goes around: t10 is noor's 4th started thing)`, s];
  }, 40],
  ["x6", "tokens and rich still color ada's name column exactly as fabsh-try.v7.mjs does", "live --color=tokens", async () => {
    const a = runOf(snap().raw, "ada"); await start("live --color=rich", 40); const b = runOf(snap().raw, "ada");
    return [a === "\x1b[1m\x1b[38;2;76;204;230m" && b === "\x1b[1m\x1b[96m", `tokens=${JSON.stringify(a)} (v7: "\\x1b[1m\\x1b[38;2;76;204;230m") rich=${JSON.stringify(b)} (v7: "\\x1b[1m\\x1b[96m")`, snap()];
  }, 40],
  // ---- the faint guess draws on the room (ruled 2026-12-16)
  ["y1", "a guess from the room: `land --ticket 8` shows noor's line up to the taken name, and says noor in noor's color", "live --list=below", async () => {
    await lit("land --ticket 8"); const a = snap(); await key("Right"); const s = snap();
    const tag = /38;2;117;199;240mnoor/.test(a.rawRow) && /\x1b\[2m[^n]*noor/.test(a.rawRow);   // tmux writes dim and the color as two codes
    return [a.ghost === " as    noor" && tag && s.typed === "land --ticket 8 as " && s.ghost === "", `ghost=${JSON.stringify(a.ghost)} noor's color on the name=${tag} after Right typed=${JSON.stringify(s.typed)} ghost=${JSON.stringify(s.ghost)}`, a];
  }],
  ["y2", "your own lines come first: `la` guesses ada's own line and names nobody", "live --list=below", async () => {
    await lit("la"); const s = snap();
    return [s.ghost === "nd --ticket 7 --builder @forge --reviewer @scout as", `ghost=${JSON.stringify(s.ghost)}`, s];
  }],
  ["y3", "guess own: the room's lines are not used", "live --list=below --guess=own", async () => {
    await lit("land --ticket 8"); const a = snap(); for (let i = 0; i < 13; i++) await key("BSpace"); const s = snap();
    return [a.ghost === "" && s.typed === "la" && s.ghost.startsWith("nd --ticket 7"), `room line: ghost=${JSON.stringify(a.ghost)}; own line: ghost=${JSON.stringify(s.ghost)}`, s];
  }],
  ["y4", "guess off: no faint guess at all", "live --list=below --guess=off", async () => {
    await lit("la"); const s = snap();
    return [s.ghost === "" && s.typed === "la", `ghost=${JSON.stringify(s.ghost)}`, s];
  }],
  ["z1", "busy: five questions wait, three get a row, oldest first, and the last row counts the rest", "live --list=below --busy --stop=50", async () => {
    const s = await settle();
    const ok = /^\? <tab> @t7 fix/.test(s.above3) && /^\?\s+@t8 raise/.test(s.above2) && !s.above2.includes("<tab>") && /^\?\s+@t9 retry.*\+2 more\s*$/.test(s.above) && !/more/.test(s.above3 + s.above2);
    return [ok, `rows=${JSON.stringify([s.above3, s.above2, s.above])}`, s];
  }],
  ["z2", "busy: answer the top one and the queue moves up, the count drops by one", "live --list=below --busy --stop=50", async () => {
    await settle(); await key("Tab"); await key("Enter"); await sleep(1500); const s = await settle();
    const ok = /^\? <tab> @t8 raise/.test(s.above3) && /^\?\s+@t9 retry/.test(s.above2) && /^\?\s+@t10 retry.*\+1 more\s*$/.test(s.above);
    return [ok, `rows=${JSON.stringify([s.above3, s.above2, s.above])}`, s];
  }],
  ["z3", "questions 2: two rows, the second counts three more; `@t9 ` + Tab fills retry", "live --list=below --busy --stop=50", async () => {
    await settle(); await line("questions 2"); const a = snap(); await lit("@t9 "); await key("Tab"); const b = snap();
    const ok = /^\? <tab> @t7 fix/.test(a.above2) && /^\?\s+@t8 raise.*\+3 more\s*$/.test(a.above) && !a.above3.startsWith("?") && b.typed === "@t9 retry ";
    return [ok, `rows=${JSON.stringify([a.above2, a.above])} typed=${JSON.stringify(b.typed)}`, b];
  }],
  ["z4", "two questions: both get a row and nothing is counted", "live --list=below", async () => {
    const s = snap();
    return [/^\? <tab> @t7 fix/.test(s.above2) && /^\?\s+@t8 raise/.test(s.above) && !/more/.test(s.above2 + s.above), `rows=${JSON.stringify([s.above2, s.above])}`, s];
  }],
];
// the room is quiet when two looks 700 ms apart are the same
async function settle() { let a = ""; for (let i = 0; i < 40; i++) { await sleep(700); const b = T("capture-pane", "-p", "-t", "try"); if (b === a) break; a = b; } return snap(); }
// family helpers. D = dark family colors, L = light family colors (shade 1 first), from theme-lab family-1-1 .. family-2-4
const D1 = ["ff8dcc", "de51a8", "fdd1ea", "d19dff"], D2 = ["75c7f0", "0090ff", "c2f3ff", "12a594"], L1 = ["c2298a", "651249", "8e4ec6", "2f265f"], L2 = ["00749e", "1d3e56", "027864", "0d74ce"];
const hx = (r, g, b) => [r, g, b].map((v) => Number(v).toString(16).padStart(2, "0")).join("");
const runOf = (raw, name) => { for (const r of raw) { const m = r.match(new RegExp(`((?:\\x1b\\[[0-9;]*m)+)${name} +\\x1b`)); if (m) return m[1]; } return ""; };   // the color codes right before a name column
const hexOf = (raw, name) => { const m = runOf(raw, name).match(/38;2;(\d+);(\d+);(\d+)/); return m ? hx(m[1], m[2], m[3]) : ""; };
// forge and the "to you" refusal only show up if someone asks: one line to forge, one bad color word
async function warm(keep) { await line("# @forge hi"); await line("color zzz"); await sleep(1200); return snap(); }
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
