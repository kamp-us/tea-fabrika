#!/usr/bin/env node
// PROTOTYPE, throwaway. Not product code: no tests, no error handling.
// Question: what does fabsh feel like as a real terminal program?
//   live    the newest row may change while it is still the newest; then it is frozen
//   lines   nothing above the bottom rows ever changes (the floor)
//   look    PgUp opens "look back": the same room full screen, folds open in place
// The grammar is the settled one: "#" says to the room, "@name" first sends an input to a process,
// six fabsh words, any other first word starts a program. A name that is used carries "@".
// Color: a color that must leave again sits only on a row that can still be repainted (the newest
// row, the bottom rows, and every row of look back). Printed history never keeps a state color.
// Completion: Tab fills what is sure, a second Tab shows the list; a faint guess from your own lines, Right takes it.
//   list    where the open list sits: below the prompt (as bash, zsh, fish), over (in place of the questions),
//           row (one more row above the prompt), inline (on the prompt line). ctrl+t steps through them.
//   open    tab: only when asked. at: by itself after "@". all: by itself at any word.
//   guess   room: the faint guess draws on the room's lines, your own first (ruled 2026-12-16). own: only yours. off: none.
//   busy    a new flow stops at a question for you until five wait, so more than three do. questions N: how many get a row.
// At most three waiting questions get a row, oldest first, and the last row counts the rest (ruled 2026-12-16).
// A capital is not a switch (ruled 2026-12-16): Tab forgives it and writes the real name. Enter is exact, so @Scout is
// refused with one guess.
// Run: node fabsh-try.mjs [live|lines] [--fast] [--ids] [--stop=N] [--color=off|state|names|accents|all|rich|tokens|tokens-light|family|family-light]
//        [--list=below|over|row|inline] [--open=tab|at|all] [--guess=room|own|off] [--busy] [--questions=N] [--fold=off|on] [--pick=cycle|top] [--two]
import { appendFileSync } from "node:fs";
const out = process.stdout, inp = process.stdin;
const args = process.argv.slice(2);
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
let mode = args.includes("lines") ? "lines" : "live";
const FAST = args.includes("--fast"), IDS = args.includes("--ids"), STOP = Number(opt("stop", 400));
// Added for ghostty-tile phase 2 (see its README). --keylog=PATH appends every chunk of input the program gets, as one JSON
// string per line. --bpaste asks the terminal for bracketed paste. --demo prints a few tall blocks at the start.
const KEYLOG = opt("keylog", ""), BPASTE = args.includes("--bpaste"), DEMO = args.includes("--demo");
const COLORS = ["off", "state", "names", "accents", "all", "rich", "tokens", "tokens-light", "family", "family-light"];
let color = process.env.NO_COLOR ? "off" : opt("color", "family");
const PLACES = ["below", "over", "row", "inline"], OPENS = ["tab", "at", "all"], GUESSES = ["room", "own", "off"];
let place = opt("list", "below"), openOn = opt("open", "tab"), guessFrom = opt("guess", "room");
let busy = args.includes("--busy"), maxq = Number(opt("questions", 3));   // busy: each new flow stops at a question for you
// fold off is the start (ruled 2026-12-16): every step prints as its own row and is never changed. fold on is the older
// way, where a flow's steps fold into its newest row.
const FOLDS = ["off", "on"];
let fold = opt("fold", "off") === "on";
// pick: what Tab does on an empty line. cycle is the start (ruled 2026-12-16): each Tab fills the next waiting
// question's answer and lights its row, Shift+Tab goes back, Enter sends the line. top is the older way: Tab fills
// the answer to the top waiting question and a second Tab does nothing.
const PICKS = ["cycle", "top"];
let pick = opt("pick", "cycle");
if (!inp.isTTY || !out.isTTY) { console.error("fabsh-try needs a terminal"); process.exit(1); }

const sgr = (c, s) => `\x1b[${c}m${s}\x1b[0m`;
const dim = (s) => sgr(2, s), bold = (s) => sgr(1, s);
const hue = (c, s) => (color === "off" || !c ? s : sgr(c, s));
// tokens: the same jobs as rich, filled with the real values the token build wrote in the tryout branch
// (fabrika-design, theme-colors.ts): done, running, stuck, turn-text, four name-* and six flow-* tokens.
// These are exact colors, so here the terminal's own theme does not decide. tokens-light is the light look.
const TOKENS = {
  tokens: { stuck: "#ff9592", running: "#ffca16", done: "#71d083", turn: "#9eb1ff",
    names: ["#4ccce6", "#d19dff", "#58d5ba", "#d4b3a5"], flows: ["#75c7f0", "#ff8dcc", "#0bd8b6", "#baa7ff", "#bde56c", "#e796f3"] },
  "tokens-light": { stuck: "#641723", running: "#4f3422", done: "#203c25", turn: "#395bc7",
    names: ["#107d98", "#8145b5", "#027864", "#7d5e54"], flows: ["#00749e", "#c2298a", "#0d3d38", "#6550b9", "#5c7c2f", "#953ea3"] },
};
// family (the default) and family-light: the color of a name comes from the person who started it. Everything else
// (state words, "your turn") uses the values tokens and tokens-light hold. Rule ported from theme-lab: a person wears
// shade 1 of a family; what they started takes shades 2, 3, 4 in the order it was started, then around again.
const fam = () => color === "family" || color === "family-light";
const tok = () => TOKENS[color] ?? (fam() ? TOKENS[color === "family" ? "tokens" : "tokens-light"] : undefined);
const FAMILY = {
  family: [["#ff8dcc", "#de51a8", "#fdd1ea", "#d19dff"], ["#75c7f0", "#0090ff", "#c2f3ff", "#12a594"], ["#ffa057", "#f76b15", "#ffe0c2", "#ad7f58"], ["#bde56c", "#ffe629", "#e3f7ba", "#d4ff70"]],
  "family-light": [["#c2298a", "#651249", "#8e4ec6", "#2f265f"], ["#00749e", "#1d3e56", "#027864", "#0d74ce"], ["#815e46", "#7d5e54", "#71624b", "#815e46"], ["#5c7c2f", "#5c7c2f", "#5c7c2f", "#5c7c2f"]],
};
const PERSONS = ["ada", "noor"], STARTER = { forge: "ada", scout: "noor" }, SHADE = {}, GAVE = {};   // STARTER: who started what
const rootOf = (n) => (STARTER[n] ? rootOf(STARTER[n]) : n);
const claim = (n) => { const r = rootOf(n); SHADE[n] = ((GAVE[r] = (GAVE[r] ?? -1) + 1) % 3) + 1; };   // the next shade 2..4 of the starter's family
Object.keys(STARTER).forEach(claim);
const famHue = (n) => { const i = PERSONS.indexOf(rootOf(n)); return i < 0 ? 0 : rgb(FAMILY[color][i % 4][SHADE[n] ?? 0]); };
const rgb = (h) => `38;2;${parseInt(h.slice(1, 3), 16)};${parseInt(h.slice(3, 5), 16)};${parseInt(h.slice(5, 7), 16)}`;
const full = () => color === "rich" || !!tok();
const has = (x) => color === x || color === "all" || full();
const cut = (s, n) => { const a = [...s]; return a.length > n ? a.slice(0, Math.max(0, n - 1)).join("") + "…" : s; };
const w = (s) => out.write(s);

const ME = "ada", ROOM = "land-7", PROMPT = `${ROOM}> `;
const SIX = ["ps", "summon", "stop", "kill", "help", "exit"];          // fabsh's own words
const PROGRAMS = ["land", "log", "live", "lines", "look", "color", "list", "open", "guess", "fold", "pick", "flood", "tall", "long", "styles"];   // programs; all but the first two are the try's own switches
const WORDS = new Set([...SIX, ...PROGRAMS]);
const NAMES = new Set(["ada", "noor", "scout", "forge"]);
// a name is lower case: a capital at Enter is refused, with the real name as the one guess
const noName = (nm) => `no ${nm} here` + (NAMES.has(nm.toLowerCase()) ? `. did you mean @${nm.toLowerCase()}` : "");
// A 16 color theme has red, yellow and green for state and blue for "your turn". These four are what is left for names.
const PEOPLE = ["ada", "noor", "scout", "forge"], PALETTE = [96, 95, 36, 35];
const nameHue = (n) => (fam() ? famHue(n) : has("names") && PEOPLE.includes(n) ? (tok() ? rgb(tok().names[PEOPLE.indexOf(n)]) : PALETTE[PEOPLE.indexOf(n)]) : 0);
// rich only: a color per flow. These six are outside a 16 color theme (the 256 color table), so a theme does not set them.
const FLOWS = [173, 109, 139, 108, 174, 110];
const stateOf = (t) => (/failed|stuck|stopped|killed/.test(t) ? "stuck" : /running|started/.test(t) ? "running" : /done|passed|merged|raised/.test(t) ? "done" : null);
const stateHue = (t) => { const k = stateOf(t); return !k ? 0 : tok() ? rgb(tok()[k]) : { stuck: 31, running: 33, done: 32 }[k]; };
const turnHue = () => (tok() ? rgb(tok().turn) : 34);
const flowHue = (who) => { if (fam()) return famHue(who); const i = Number(who.slice(1)) - 1; return tok() ? rgb(tok().flows[i % 6]) : `38;5;${FLOWS[i % FLOWS.length]}`; };
const mins = (t) => (typeof t === "string" ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : t);
const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
// loud: hum (a flow's step, folds), note (told to you alone), say, ask (fill is the line that answers it)
const E = (t, who, sign, text, loud = "say", fill) => ({ m: mins(t), who, sign, text, loud, fill });
const ONE = [
  E("01:10", "ada", ">", "land --ticket 7 --builder @forge --reviewer @scout as t7"),
  E("01:10", "t7", "·", "started: builder, ci, reviewer, merger", "hum"),
  E("01:12", "t7", "·", "builder: running", "hum"),
  E("01:31", "t7", "·", "builder: done, pushed c10", "hum"),
  E("01:31", "t7", "·", "ci: running", "hum"),
  E("01:44", "t7", "·", "ci: failed footer.spec.ts:41, back to builder", "hum"),
  E("01:52", "t7", "·", "builder: done, pushed c11", "hum"),
  E("01:52", "t7", "·", "ci: running, try 2", "hum"),
  E("01:58", "t7", "·", "ci: passed", "hum"),
  E("01:58", "noor", "#", "@scout is the footer fix in c11?"),
  E("01:59", "scout", "#", "@noor yes, c11 line 41. reviewing it now"),
  E("02:01", "t7", "·", "reviewer: running", "hum"),
  E("02:14", "t7", "·", "reviewer: done, 2 notes", "hum"),
  E("02:14", "t7", "?", "ada or noor: fix the 2 notes, or land as is?", "ask", "@t7 fix"),
  E("02:15", "noor", ">", "land --ticket 8 as t8"),
  E("02:16", "t8", "·", "started: builder, ci, reviewer, merger", "hum"),
  E("02:20", "t8", "·", "builder: running", "hum"),
  E("02:31", "t8", "?", "ada: budget is at $20. raise it, or stop?", "ask", "@t8 raise"),
];
// --two: t7 and t8 work at the same time, so their steps come in turns
const TWO = [
  E("01:10", "ada", ">", "land --ticket 7 --builder @forge --reviewer @scout as t7"),
  E("01:10", "noor", ">", "land --ticket 8 as t8"),
  E("01:10", "t7", "·", "started: builder, ci, reviewer, merger", "hum"),
  E("01:11", "t8", "·", "started: builder, ci, reviewer, merger", "hum"),
  E("01:12", "t7", "·", "builder: running", "hum"),
  E("01:13", "t8", "·", "builder: running", "hum"),
  E("01:31", "t7", "·", "builder: done, pushed c10", "hum"),
  E("01:31", "t7", "·", "ci: running", "hum"),
  E("01:33", "t8", "·", "builder: done, pushed c1", "hum"),
  E("01:33", "t8", "·", "ci: running", "hum"),
  E("01:44", "t7", "·", "ci: failed footer.spec.ts:41, back to builder", "hum"),
  E("01:46", "t8", "·", "ci: passed", "hum"),
  E("01:52", "t7", "·", "builder: done, pushed c11", "hum"),
  E("01:52", "t7", "·", "ci: running, try 2", "hum"),
  E("01:55", "t8", "·", "reviewer: running", "hum"),
  E("01:58", "t7", "·", "ci: passed", "hum"),
  E("02:01", "t7", "·", "reviewer: running", "hum"),
  E("02:10", "t8", "·", "reviewer: done, 0 notes", "hum"),
  E("02:14", "t7", "·", "reviewer: done, 2 notes", "hum"),
  E("02:14", "t7", "?", "ada or noor: fix the 2 notes, or land as is?", "ask", "@t7 fix"),
  E("02:15", "t8", "?", "ada: budget is at $20. raise it, or stop?", "ask", "@t8 raise"),
];
const SCRIPT = args.includes("--two") ? TWO : ONE;
const ANSWERS = {
  t7: { fix: ["builder: running, fix 2", "builder: done, pushed c12", "ci: running", "ci: passed", "merger: merged c12 as 4f2a91c"],
    land: ["merger: merged c11 as 4f2a91c"] },
  t8: { raise: ["budget raised to $40", "builder: done, pushed c1", "ci: passed", "merger: merged c1 as 9e01b7d"] },
};
const RETRY = ["ci: running, try 2", "ci: passed", "merger: merged c1"], asked = new Set();   // busy: the flows that asked, and what retry starts
const stepsOf = (who, arg) => ANSWERS[who]?.[arg] ?? (asked.has(who) && arg === "retry" ? RETRY : null);
const STEPS = ["started: builder, ci, reviewer, merger", "builder: running", "builder: done, pushed c1", "ci: running",
  "ci: passed", "reviewer: running", "reviewer: passed", "merger: merged c1"];

let cols = out.columns, rows = out.rows, clock = mins("01:10");
const tape = [];              // every fact so far, in order
const waits = [];             // open questions for you, oldest first: { who, m, fill, others, ev }
const pending = [];           // steps that follow an answer
let last = null;              // the newest printed row, when it is a flow's step: { flow, n, id, ev }
let input = "", refused = false, liveDrawn = 0, look = null, n = 0, step = 0, flowN = 9, landed = false, blockId = 0;
let comp = null;              // a completion in progress: { orig: the line before its first Tab, open: is the list showing, auto: it opened by itself }
let under = 0, quiet = false; // rows drawn under the prompt; quiet: Escape closed a list that opened by itself, until the next word
const hist = SCRIPT.filter((e) => e.who === ME && e.sign === ">").map((e) => e.text);   // your earlier lines, for the faint guess

// a flow's starter is whoever typed the "land ... as tN" line; it is known when that row is said
function landed_by(ev) { const f = ev.sign === ">" && ev.text.match(/^land .* as (t\d+)$/)?.[1]; if (f && !STARTER[f]) { STARTER[f] = ev.who; claim(f); } }
function next() {
  if (pending.length) { const e = pending.shift(); e.m = clock += 2; return e; }
  if (n < SCRIPT.length) return SCRIPT[n++];
  n++; clock += 2 + (n % 4);
  if (n % 7 === 0) return E(clock, "noor", "#", `@scout how is t${flowN}?`);
  if (n % 7 === 1) return E(clock, "scout", "#", `@noor t${flowN} is at step ${step} of ${STEPS.length}, nothing odd`);
  if (!landed) { landed = true; return E(clock, "noor", ">", `land --ticket ${flowN} as t${flowN}`); }
  // busy keeps five waiting, and asks again once you answer one
  if (busy && step === 4 && waits.length < 5) { const f = `t${flowN}`; asked.add(f); step = 0; flowN++; landed = false; return E(clock, f, "?", "ada: ci failed. retry, or stop?", "ask", `@${f} retry`); }
  const ev = E(clock, `t${flowN}`, "·", STEPS[step], "hum");
  if (++step === STEPS.length) { step = 0; flowN++; landed = false; }
  return ev;
}

const bare = (t) => t.slice(1).replace(/[^\w-]+$/, "");
const known = (t) => t[0] === "@" && NAMES.has(bare(t));
const mentions = (text) => text.split(/(\s+)/).map((t) => (known(t) ? hue(nameHue(bare(t)) || 35, t) : t)).join("");
function syn(text) { // tones for a typed line: the talk mark, a word fabsh knows, a name, a flag
  if (text[0] === "#") return dim("#") + mentions(text.slice(1));
  return text.split(/(\s+)/).map((t, i) => {
    if (t[0] === "@") return known(t) ? hue(nameHue(bare(t)) || 35, t) : dim(t);
    if (i === 0 && WORDS.has(t)) return hue(36, t);
    return t.startsWith("--") ? dim(t) : t;
  }).join("");
}
// o.live: this row can still be repainted, so it may show its flow's state. o.open: this question is still open.
function fmt(ev, tail = "", pad = 0, o = {}) {
  const name = ev.who.padEnd(7), time = hhmm(ev.m), head = `${time}  ${name}  ${ev.sign}  `;
  const text = cut(ev.text + tail, cols - 1 - pad - head.length);
  if (ev.loud === "hum" || ev.loud === "note") {
    const hum = ev.loud === "hum", rich = hum && full();
    const c = o.live && hum && color !== "off" && stateHue(ev.text);
    // rich: the flow's name has its own color, and an end result keeps its color for good, as a fact about that moment
    const nm = rich ? sgr(flowHue(ev.who), name) : dim(name);
    // ruled 2026-12-16: in a row that never changes, running and started print plain; an end result keeps its color
    const words = o.live ? /\b(passed|done|merged|raised|failed|stopped|running|started)\b/g : /\b(passed|done|merged|raised|failed|stopped)\b/g;
    const body = rich ? text.replace(words, (m) => `\x1b[22;${stateHue(m)}m${m}\x1b[39;2m`) : text;
    return dim(`${time}  `) + nm + dim("  ") + (c ? sgr(c, ev.sign) : dim(ev.sign)) + dim(`  ${body}`);
  }
  const who = ev.who === ME ? bold(hue(nameHue(ev.who), name)) : hue(nameHue(ev.who), name);
  const sign = ev.loud === "ask" ? (o.open ? hue(turnHue(), bold(ev.sign)) : bold(ev.sign)) : ev.sign;
  const body = ev.loud === "ask" ? bold(text) : ev.sign === ">" ? syn(text) : ev.sign === "#" ? mentions(text) : text;
  return `${dim(time)}  ${who}  ${sign}  ${body}`;
}

// Completion. All candidate logic is candidates(line); the cursor is always at the end of the line.
// The table: what each program declares. A word after a flag or "as" takes a hint (free text) or a kind of name.
const AGENTS = ["scout", "forge"], isFlow = (nm) => /^t\d+$/.test(nm);
const TAKES = { __proto__: null, "--ticket": "a ticket number", as: "a new name", "--builder": "agent", "--reviewer": "agent" };
const PROG = { __proto__: null, land: ["--ticket", "--builder", "--reviewer", "as"], stop: "flow", kill: "flow", log: "flow", color: COLORS, list: PLACES, open: OPENS, guess: GUESSES, fold: FOLDS, pick: PICKS };
const names = (kind, skip) => [...NAMES].filter((nm) => nm !== skip && (kind === "agent" ? AGENTS.includes(nm) : kind === "flow" ? isFlow(nm) : true)).map((nm) => "@" + nm);
function candidates(line) { // { start: where the word under the cursor begins, list: what fits there, hint: for when nothing does }
  const chat = line[0] === "#", start = chat ? (line.match(/@\S*$/)?.index ?? line.length) : line.search(/\S*$/);
  const cur = line.slice(start), before = chat ? [] : line.slice(0, start).split(/\s+/).filter(Boolean);
  const first = before[0], prev = before.at(-1), take = TAKES[prev], kind = PROG[first];
  let pool = [], hint = "";   // the filter below forgives a capital: Tab is a finder
  if (chat) pool = cur[0] === "@" ? names("any") : [];
  else if (!first) pool = cur[0] === "@" ? names("any") : [...WORDS];
  else if (take === "agent") pool = names("agent", prev === "--reviewer" && line.match(/--builder\s+@(\S+)/)?.[1]);
  else if (take) hint = take;
  else if (kind === "flow") pool = names("flow");
  else if (first[0] === "@") pool = before.length === 1 ? Object.keys(ANSWERS[first.slice(1)] ?? (asked.has(first.slice(1)) ? { retry: 1 } : {})) : [];
  else if (cur[0] === "@") pool = names("any");
  else if (Array.isArray(kind)) pool = kind.filter((x) => !before.includes(x));
  const list = pool.filter((x) => x.toLowerCase().startsWith(cur.toLowerCase())), slot = cur[0] === "@" || take === "agent" || kind === "flow" ? "name" : "word";
  return { start, list, hint: list.length ? "" : hint || (cur ? `no ${slot} starts with ${cur}` : "") };
}
const listText = (c, gap = "  ") => (c.list.length ? `${c.list.join(gap)}${gap}(${c.list.length})` : c.hint || "nothing to complete");
const listRow = (c) => (c.list.length ? mentions(cut(listText(c), cols - 1)) : dim(cut(listText(c), cols - 1)));
// The faint guess: your own lines first, then the room's, newest first. A new name that is taken by now is left off,
// so such a guess ends at "as " (ruled 2026-12-16).
const fresh = (t) => t.replace(/ as (\S+)$/, (m, nm) => (NAMES.has(nm) ? " as " : m));
function guessOf() { // { rest: what would be added, who: whose line it was, "" when it is your own }
  if (mode !== "live" || !input || comp?.open || guessFrom === "off") return null;
  const fits = (t) => t.length > input.length && t.startsWith(input), own = hist.map(fresh).findLast(fits);
  if (own) return { rest: own.slice(input.length), who: "" };
  const ev = guessFrom === "room" && tape.findLast((e) => e.sign === ">" && e.who !== ME && fits(fresh(e.text)));
  return ev ? { rest: fresh(ev.text).slice(input.length), who: ev.who } : null;
}
const guess = () => guessOf()?.rest ?? "";
// the waiting question whose answer is in the line now, or -1
const litAt = () => (input ? waits.findIndex((x) => x.fill === input.trim()) : -1);
function tab(back = false) {
  const at = litAt(), many = waits.length;
  if (pick === "cycle" && many && (!input || at >= 0)) {   // an empty line, or a line that is still a filled answer
    const next = at < 0 ? (back ? many - 1 : 0) : at + (back ? -1 : 1);
    input = next >= 0 && next < many ? waits[next].fill : "";   // past either end: the empty line again
    return;
  }
  if (back) return;
  if (!input) { if (waits.length) input = waits[0].fill; return; }   // an empty line: answer the first question
  const c = candidates(input), cnt = c.list.length, typed = input.slice(c.start);
  if (!cnt && !c.hint) return;
  comp ??= { orig: input, open: false };
  const same = c.list.reduce((a, x) => { let i = 0; while (i < a.length && a[i] === x[i]) i++; return a.slice(0, i); }, c.list[0] ?? "");
  if (cnt === 1 || (cnt > 1 && same.length > typed.length)) {   // one: whole and a space. several: their shared start
    input = input.slice(0, c.start) + same + (cnt === 1 ? " " : "");
    if (cnt === 1) comp = null;
    return;
  }
  if (cnt > 1 && same !== typed) input = input.slice(0, c.start) + same;   // the same letters, written the real way
  if (mode === "live") comp.open = true;
  else { clearLive(); w(dim(PROMPT) + syn(input) + "\r\n" + listRow(c) + "\r\n"); drawLive(); }   // lines: like bash, the prompt again below
}

// The bottom rows: what waits on you, then the prompt. These are always live, so the accent lives here.
function promptRow() {
  const room = cols - 1 - PROMPT.length, shown = cut(input, room);
  const bad = input[0] !== "#" && !comp?.open && input.match(/@(\S+)/), left = room - [...shown].length;
  const note = bad && !NAMES.has(bad[1]) && left > 12 ? cut(`  no ${bad[1]} here`, left) : "";
  const c = comp?.open && place === "inline" && mode === "live" && candidates(input);   // list inline: on this row, after the cursor
  const g = !c && !note && left > 1 ? guessOf() : null, rest = g ? cut(g.rest, left) : "";   // else the note, else the faint guess
  const by = g?.who && left - [...rest].length >= g.who.length + 3 ? "   " + g.who : "";   // a guess from the room says whose line it was
  const tail = c ? (left > 1 ? cut("  " + listText(c, " "), left) : "") : note || rest + by;
  const whose = by && color !== "off" && nameHue(g.who) ? `   \x1b[2;${nameHue(g.who)}m${g.who}\x1b[0m` : dim(by);
  const paint = c && c.list.length ? mentions(tail) : by ? dim(rest) + whose : dim(tail);
  return (refused ? hue(stateHue("stuck"), PROMPT) : dim(PROMPT)) + syn(shown) + (tail ? paint + `\x1b[${[...tail].length}D` : "");   // the cursor stays after what is typed
}
function waitRow(x, more = "", first = true, mark = first && !input ? "lit" : "") {
  const parts = [`? <tab> ${x.fill}`, x.others, `waiting ${clock - x.m}m`, more].filter(Boolean);
  while (parts.join("   ").length > cols - 1 && parts.length > (more ? 2 : 1)) parts.splice(1, 1);
  // ruled 2026-12-16: only the question Tab answers wears the accent; the others keep a plain bold ?
  return (first ? hue(turnHue(), "?") : bold("?")) + (mark === "lit" ? bold(" <tab> ") : mark === "hint" ? dim(" <tab> ") : "       ") + cut(parts[0].slice(8), cols - 9) + (parts.length > 1 ? dim("   " + parts.slice(1).join("   ")) : "");
}
// pick cycle: the lit row is the question whose answer is in the line. At rest the top row shows a faint hint.
// The rows slide so the lit one stays in view.
function pickRows() {
  const lit = litAt(), rows = has("accents") ? maxq : 1, from = lit >= rows ? lit - rows + 1 : 0;
  return waits.slice(from, from + rows).map((x, i, a) => {
    const j = from + i, more = i === a.length - 1 && waits.length > a.length ? `+${waits.length - a.length} more` : "";
    return waitRow(x, more, lit >= 0 ? j === lit : j === 0, lit >= 0 ? (j === lit ? "lit" : "") : j === 0 && !input ? "hint" : "");
  });
}
function liveRows() {
  const c = comp?.open && mode === "live" && candidates(input);
  const r = c && place === "over" ? []   // over: the open list takes the place of the questions
    : pick === "cycle" ? pickRows()
    : has("accents") ? waits.slice(0, maxq).map((x, i, a) => waitRow(x, i === a.length - 1 && waits.length > a.length ? `+${waits.length - a.length} more` : "", i === 0))
    : waits.length ? [waitRow(waits[0], waits.length > 1 ? `+${waits.length - 1} more` : "")] : [];
  if (c && (place === "over" || place === "row")) r.push(listRow(c));
  r.push(promptRow());
  if (c && place === "below") r.push(listRow(c));   // below: questions above the prompt, the list under it
  return [r, c && place === "below" ? 1 : 0];
}
// The cursor rests on the prompt row. "under" rows sit below it.
function clearLive() { const up = liveDrawn - 1 - under; w("\r" + (up > 0 ? `\x1b[${up}A` : "") + "\x1b[J"); }
function drawLive() {
  const [r, u] = liveRows(); w(r.join("\r\n")); liveDrawn = r.length; under = u;
  if (u) w(`\x1b[${u}A\r\x1b[${PROMPT.length + [...cut(input, cols - 1 - PROMPT.length)].length}C`);
}
function redraw() { if (look) drawLook(); else { clearLive(); drawLive(); } }

function print(ev) {
  const flow = ev.loud === "hum" ? ev.who : null, live = mode === "live" && fold;
  const id = (b) => (IDS ? `\x1b]7770;block=${b};from=${ev.who};loud=${ev.loud}\x1b\\` : "");
  if (live && flow && last?.flow === flow) { // its row is still the newest one: say the news there
    last.n++; last.ev = ev;
    w(`\r\x1b[${liveDrawn - under}A\x1b[J` + id(last.id) + fmt(ev, `  +${last.n} earlier`, 0, { live }) + "\r\n");
    return drawLive();
  }
  // The row that stops being the newest is drawn once more, without its state color. After that it is frozen.
  const fade = live && last ? fmt(last.ev, last.n ? `  +${last.n} earlier` : "") + "\r\n" : "";
  const up = Math.max(0, liveDrawn - 1 - under) + (fade ? 1 : 0);
  w("\r" + (up ? `\x1b[${up}A` : "") + "\x1b[J" + fade + id(++blockId) + fmt(ev, "", 0, { live }) + "\r\n");
  last = flow ? { flow, n: 0, id: blockId, ev } : null;
  drawLive();
}
// Added for ghostty-tile phase 2: blocks that are not cut to the width, so the terminal wraps and reflows them.
//   flood N: N lines in one write, as blocks of 1 or 3 lines. tall N: one block of N lines. long: one block, one
//   239 character line. styles: one block that shows bold, italic, underline, colors, a wide character and an emoji.
let floodN = 0;
function rawBlocks(kind, N) {
  const block = (who, loud, lines) =>
    (IDS ? `\x1b]7770;block=${++blockId};from=${who};loud=${loud}\x1b\\` : "") +
    lines.join("\r\n") +
    "\r\n";
  const filler = (j) =>
    j % 7 === 3 ? "宽字 emoji 😀 done" : j % 11 === 5 ? "long ".repeat(30).trimEnd() : "step ok";
  const line = (j) =>
    `\x1b[2m${hhmm(clock)}\x1b[0m  flood ${String(j).padStart(5, "0")}  ${filler(j)}`;
  let s = "";
  if (kind === "flood")
    for (let i = 0, r = 0; r < N; i++) {
      const k = Math.min(i % 5 === 4 ? 3 : 1, N - r),
        lines = Array.from({ length: k }, () => line(floodN++));
      s += block("flood", i % 13 === 12 ? "ask" : i % 3 === 0 ? "say" : "hum", lines);
      r += k;
    }
  else if (kind === "tall")
    s = block(
      "tall",
      "say",
      Array.from({ length: N }, (_, i) => `\x1b[36mtall\x1b[0m line ${i + 1} of ${N}`),
    );
  else if (kind === "long") s = block("long", "say", [`LONG ${"0123456789 ".repeat(21)}end`]);
  else
    s = block("styles", "say", [
      "\x1b[1mbold\x1b[0m \x1b[3mitalic\x1b[0m \x1b[4munderline\x1b[0m \x1b[9mstrike\x1b[0m \x1b[7minverse\x1b[0m \x1b[2mfaint\x1b[0m",
      "\x1b[38;5;208mC256\x1b[0m \x1b[38;2;10;200;30mTRUE\x1b[0m \x1b[41;97m red bg \x1b[0m \x1b[1;3;4;38;2;255;120;0mall three\x1b[0m",
      "AB宽字CD emoji 😀 end",
    ]);
  const up = Math.max(0, liveDrawn - 1 - under);
  w("\r" + (up ? `\x1b[${up}A` : "") + "\x1b[J" + s);
  last = null;
  drawLive();
}
function say(ev) {
  tape.push(ev); clock = Math.max(clock, ev.m);
  if (/^t\d+$/.test(ev.who)) NAMES.add(ev.who);
  if (ev.loud === "ask" && ev.fill) waits.push({ who: ev.who, m: ev.m, fill: ev.fill, others: ev.text.includes("noor") ? "noor may too" : "only you may", ev });
  if (look) { look.fresh.push(ev); drawLook(); } else print(ev);
}

// Look back: the same facts, full screen on the alternate screen. Every row here can be repainted,
// so each flow's newest step shows its state and each open question wears the accent.
function groups() {
  const g = [];
  tape.forEach((ev, i) => {
    const prev = g.at(-1);
    if (fold && ev.loud === "hum" && prev?.flow === ev.who) prev.evs.push(ev);
    else g.push({ id: i, flow: ev.loud === "hum" ? ev.who : null, evs: [ev] });
  });
  return g;
}
function openLook() { look = { open: new Set(), at: -1, fresh: [] }; w("\x1b[?1049h\x1b[?25l"); drawLook(); }
function closeLook() { const fresh = look.fresh; look = null; w("\x1b[?25h\x1b[?1049l"); fresh.forEach(print); redraw(); }
function drawLook() {
  const g = groups(), lines = [], newest = new Map(), open = new Set(waits.map((x) => x.ev));
  for (const ev of tape) if (ev.loud === "hum") newest.set(ev.who, ev);
  const row = (ev, tail = "") => fmt(ev, tail, 2, { live: newest.get(ev.who) === ev, open: open.has(ev) });
  if (look.at < 0) look.at = g.length - 1;
  let cur = 0;
  g.forEach((x, gi) => {
    const fold = x.evs.length > 1, opened = look.open.has(x.id), mark = (s) => (gi === look.at ? sgr(7, s) : s);
    if (gi === look.at) cur = lines.length;
    if (fold && opened) x.evs.forEach((ev, k) => lines.push((k ? "  " : mark("▾ ")) + row(ev)));
    else lines.push(mark(fold ? "▸ " : "  ") + row(x.evs.at(-1), fold ? `  +${x.evs.length - 1} earlier` : ""));
  });
  const h = rows - 1, top = Math.max(0, Math.min(cur - Math.floor(h / 2), lines.length - h));
  let s = "\x1b[H";
  for (let i = 0; i < h; i++) s += (lines[top + i] ?? "") + "\x1b[K\r\n";
  const tail = `  arrows move   enter open or close   q back to the prompt${look.fresh.length ? `   ${look.fresh.length} new` : ""}`;
  w(s + bold("-- LOOK BACK --") + dim(cut(tail, cols - 16)) + "\x1b[K");
}
function lookKey(k) {
  const g = groups(), end = g.length - 1;
  if (k === "q" || k === "\x1b") return closeLook();
  if (k === "\x1b[A" || k === "k") look.at = Math.max(0, look.at - 1);
  else if (k === "\x1b[B" || k === "j") look.at = Math.min(end, look.at + 1);
  else if (k === "\x1b[5~") look.at = Math.max(0, look.at - (rows - 2));
  else if (k === "\x1b[6~") look.at = Math.min(end, look.at + (rows - 2));
  else if (k === "g") look.at = 0;
  else if (k === "G") look.at = end;
  else if (k === "\r" || k === " ") { const id = g[look.at].id; look.open.has(id) ? look.open.delete(id) : look.open.add(id); }
  drawLook();
}

function submit() {
  const line = input.trim(); input = ""; refused = false; quiet = false;
  if (!line) return redraw();
  hist.push(line);
  const tell = (text, loud = "note") => say(E(clock, "to you", "·", text, loud));
  const refuse = (text) => { refused = true; tell(text, "say"); };   // the prompt is red once, until the next line
  const reply = (who) => setTimeout(() => say(E(clock, who, "#", `@${ME} on it`)), 900);
  const answered = (who) => { const i = waits.findIndex((x) => x.who === who); if (i >= 0) waits.splice(i, 1); return i >= 0; };
  if (line[0] === "#") { // a message to the room; a name in it is a mention
    const text = line.slice(1).trim(), who = text.match(/@(scout|forge)\b/)?.[1];
    say(E(clock, ME, "#", text));
    if (who) reply(who);
    return;
  }
  say(E(clock, ME, ">", line));
  const [word, arg] = line.split(/\s+/);
  const named = () => { // the name this word needs: it exists, and it carries @
    const nm = arg?.[0] === "@" ? arg.slice(1) : null;
    if (nm && NAMES.has(nm)) return nm;
    refuse(nm ? noName(nm) : NAMES.has(arg) ? `a name carries @. did you mean: ${word} @${arg}` : `${word} needs a name, like ${word} @t7`);
  };
  if (word[0] === "@") { // an input to a process
    const who = word.slice(1);
    if (!NAMES.has(who)) refuse(noName(who));
    else if (stepsOf(who, arg) && answered(who)) {
      pending.push(...stepsOf(who, arg).map((t, i, a) => E(clock, who, "·", t, i === a.length - 1 ? "say" : "hum")));
      redraw();
    } else if (/^t\d+$/.test(who)) refuse(`${who} takes no ${arg ?? "input"} now`);
    else reply(who);
  } else if (word === "exit") quit();
  else if (word === "help") {
    tell("six words: ps summon stop kill help exit.  # says to the room.  @name sends an input", "say");
    tell("programs in this try: log @t7, and its own switches: live, lines, look (or PgUp)", "say");
    tell(`color: ${COLORS.join(" | ")}   (now: ${color})`, "say");
    tell(`list: ${PLACES.join(" | ")}   (now: ${place}, ctrl+t steps)   open: ${OPENS.join(" | ")}   (now: ${openOn})   guess: ${GUESSES.join(" | ")}   (now: ${guessFrom})`, "say");
    tell(`busy: each new flow stops at a question for you (now: ${busy ? "on" : "off"})   questions N: how many get a row (now: ${maxq})   fold: ${FOLDS.join(" | ")}   (now: ${fold ? "on" : "off"})   pick: ${PICKS.join(" | ")}   (now: ${pick})`, "say");
  } else if (word === "ps") {
    for (const f of [...NAMES].filter((x) => /^t\d+$/.test(x))) tell(`@${f.padEnd(4)} ${tape.findLast((e) => e.who === f).text}`);
  } else if (word === "stop" || word === "kill") {
    const nm = named();
    if (nm) { answered(nm); say(E(clock, nm, "!", `${word === "stop" ? "stopped" : "killed"} by ${ME}`)); }
  } else if (word === "log") {
    const nm = named();
    if (nm) tape.filter((e) => e.who === nm && (e.loud === "hum" || e.loud === "ask")).forEach((e) => tell(`${hhmm(e.m)}  ${e.who}  ${e.text}`));
  } else if (word === "live" || word === "lines") {
    mode = word; last = null;
    tell(mode === "live" ? "try: live. the newest row may change while it is still the newest" : "try: lines. nothing above the prompt ever changes");
  } else if (word === "color") {
    if (COLORS.includes(arg)) { color = arg; tell(`try: color ${arg}. printed rows stay as they are. new rows and look back use it`); }
    else refuse(`color takes one of: ${COLORS.join(" ")}`);
  } else if (word === "list" || word === "open" || word === "guess") {
    const set = { list: PLACES, open: OPENS, guess: GUESSES }[word];
    if (!set.includes(arg)) refuse(`${word} takes one of: ${set.join(" ")}`);
    else { if (word === "list") place = arg; else if (word === "open") openOn = arg; else guessFrom = arg; tell(`try: ${word} ${arg}`); }
  } else if (word === "fold") {
    if (!FOLDS.includes(arg)) refuse(`fold takes one of: ${FOLDS.join(" ")}`);
    else { fold = arg === "on"; last = null; tell(fold ? "try: fold on. a flow's steps fold into its newest row" : "try: fold off. every step prints as its own row"); }
  } else if (word === "pick") {
    if (!PICKS.includes(arg)) refuse(`pick takes one of: ${PICKS.join(" ")}`);
    else { pick = arg; tell(pick === "cycle" ? "try: pick cycle. Tab steps through the waiting questions, shift+tab goes back" : "try: pick top. Tab fills the answer to the top question"); }
  } else if (word === "busy") {
    busy = !busy; tell(busy ? "try: busy. new flows stop at a question for you, until five wait" : "try: busy off");
  } else if (word === "questions") {
    if (/^[1-9]$/.test(arg ?? "")) { maxq = Number(arg); tell(`try: questions ${maxq}. at most ${maxq} waiting questions get a row`); }
    else refuse("questions takes a number from 1 to 9");
  } else if (word === "look") openLook();
  else if (["flood", "tall", "long", "styles"].includes(word))
    rawBlocks(word, Math.min(20000, Number(arg) || 20));
  else if (word === "summon" || word === "land") refuse(`this try has no ${word}`);
  else refuse(`no program ${word} here`);
}
function follow() { // open at | all: the list opens and closes by itself as you type
  if (mode !== "live" || openOn === "tab" || (comp && !comp.auto)) return;
  const c = candidates(input), cur = input.slice(c.start);
  if (!cur) quiet = false;
  const more = c.list.length > 1 || (c.list.length === 1 && c.list[0] !== cur);   // a list of the word you already typed says nothing
  comp = !quiet && cur && more && (openOn === "all" || cur[0] === "@") ? { orig: input, open: true, auto: true } : null;
}
let pasting = false; // bracketed paste: a newline in the paste is a space in the line, never Enter
function key(k) {
  if (k === "\x1b[200~") {
    pasting = true;
    return;
  }
  if (k === "\x1b[201~") {
    pasting = false;
    return redraw();
  }
  if (pasting) {
    if (k === "\r" || k === "\n") k = " ";
    if (k < " " || k[0] === "\x1b") return;
    input += k;
    return;
  }
  if (k === "\x03" || k === "\x04") return quit();
  if (look) return lookKey(k);
  if (k === "\x1b[5~") return openLook();
  if (k === "\r") { comp = null; return submit(); }   // Enter submits what is in the line, never a guess or a candidate
  if (k === "\x14") { place = PLACES[(PLACES.indexOf(place) + 1) % PLACES.length]; return say(E(clock, "to you", "·", `try: list ${place}`, "note")); }
  if (k === "\x7f") { input = [...input].slice(0, -1).join(""); if (!input || !comp?.open) comp = null; follow(); }
  else if (k === "\t") { tab(); follow(); }
  else if (k === "\x1b[Z") tab(true);   // Shift+Tab
  else if (k === "\x1b" && pick === "cycle" && !comp && litAt() >= 0) input = "";   // Escape on a filled answer: the empty line again
  else if (k === "\x1b") { if (comp?.auto) quiet = true; else if (comp) input = comp.orig; comp = null; }   // Escape: the line as it was before the first Tab
  else if ((k === "\x1b[C" || k === "\x06") && guess()) { input += guess(); comp = null; }
  else if (k >= " " && k[0] !== "\x1b") { input += k; if (!comp?.open) comp = null; follow(); }   // typing narrows an open list
  redraw();
}
function quit() { if (look) w("\x1b[?25h\x1b[?1049l"); clearLive(); w("\x1b[0m" + (BPASTE ? "\x1b[?2004l" : "")); inp.setRawMode(false); process.exit(0); }

inp.setRawMode(true); inp.setEncoding("utf8");
inp.on("data", (d) => { if (KEYLOG) appendFileSync(KEYLOG, JSON.stringify(d) + "\n"); for (const k of d.match(/\x1b\[[0-9;]*[A-Za-z~]|\x1b|[\s\S]/gu) ?? []) key(k); });
out.on("resize", () => { cols = out.columns; rows = out.rows; last = null; if (look) drawLook(); else { w("\r\x1b[J"); drawLive(); } });
if (BPASTE) w("\x1b[?2004h");
say(E(clock, "to you", "·", "fabsh-try, a throwaway. type help. PgUp looks back. ctrl+d leaves", "note"));
if (DEMO) { rawBlocks("styles"); rawBlocks("long"); rawBlocks("tall", 12); }
(function tick() { if (n < STOP || pending.length) { const e = next(); landed_by(e); say(e); } setTimeout(tick, FAST ? 120 : n < SCRIPT.length ? 900 : 2600); })();
