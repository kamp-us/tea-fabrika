// Run: node fabrika/prototype/ghostty-tile/check-tile.mjs
// Starts tile.mjs, opens its page in headless Chromium, and drives the cases of questions A to D with real key presses,
// clipboard paste and wheel events against a real fabsh-try in a real pty. Prints PASS or FAIL per case with what it
// saw, saves screenshots next to this file, then stops the browser, the server and the pty by pid.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = await import(
    pathToFileURL(join(here, "../../apps/fabrika/node_modules/playwright/index.mjs")).href
  ));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = async (name, fn) => {
  let r;
  try {
    r = await fn();
  } catch (e) {
    r = { ok: false, detail: `threw: ${e?.message ?? e}` };
  }
  results.push(r.ok);
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${name}\n      ${r.detail}`);
};

// ---- the server and its pids ----
function startServer() {
  const keylog = join(mkdtempSync(join(tmpdir(), "tile-check-")), "keys.log");
  const proc = spawn(process.execPath, [join(here, "tile.mjs"), `--keylog=${keylog}`], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const info = { proc, pid: proc.pid, keylog, url: null, pids: new Set() };
  proc.stderr.on("data", (d) => process.stderr.write(`[server stderr] ${d}`));
  return new Promise((resolve, reject) => {
    proc.stdout.on("data", (d) => {
      for (const line of String(d).split("\n")) {
        const open = line.match(/open (http\S+)/);
        const pids = line.match(/bridge pid (\d+): child (\d+)/);
        if (pids) {
          info.pids.add(Number(pids[1]));
          info.pids.add(Number(pids[2]));
        }
        if (open) {
          info.url = open[1];
          resolve(info);
        }
      }
    });
    proc.on("exit", () => reject(new Error("server exited early")));
    setTimeout(() => reject(new Error("server did not start")), 10000);
  });
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function stopServer(info) {
  const gone = new Promise((r) => info.proc.once("exit", r));
  info.proc.removeAllListeners("exit");
  if (alive(info.pid)) process.kill(info.pid, "SIGTERM"); // the server hangs up its bridges, and they hang up the programs
  await Promise.race([gone, sleep(4000)]);
  await sleep(300);
  const left = [info.pid, ...info.pids].filter(alive);
  for (const pid of left) process.kill(pid, "SIGKILL"); // only pids this check started
  return { pids: [info.pid, ...info.pids], left };
}

const server = await startServer();
const keysAll = () =>
  existsSync(server.keylog)
    ? readFileSync(server.keylog, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
        .join("")
    : "";
const waitKeys = async (mark, n, ms = 4000) => {
  for (let t = 0; t < ms; t += 50) {
    const got = keysAll().slice(mark);
    if (got.length >= n) return got;
    await sleep(50);
  }
  return keysAll().slice(mark);
};
const esc = (s) => JSON.stringify(s).slice(1, -1).replace(/\x7f/g, "\\x7f");

const browser = await chromium.launch();
let code = 1;
try {
  const ctx = await browser.newContext({
    viewport: { width: 1500, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
  console.log(`server ${server.url}, chromium ${browser.version()}`);

  const st = () => page.evaluate(() => window.__tile.state());
  const dom = () => page.evaluate(() => window.__tile.text());
  const until = (fn, arg, timeout = 10000) => page.waitForFunction(fn, arg, { timeout });
  const domHas = (text) => until((t) => window.__tile.text().some((r) => r.text.includes(t)), text);
  const promptOf = async (p) =>
    (await p.evaluate(() => window.__tile.text().map((r) => r.text)))
      .findLast((t) => t.startsWith("land-7>"))
      ?.trimEnd() ?? null;
  const prompt = () => promptOf(page);
  const shot = (name) => page.screenshot({ path: join(here, `screenshot-tile-${name}.png`) });
  // Scroll the tile so that block `id` is on screen, wait until it is drawn.
  const goTo = async (id) => {
    await page.evaluate(
      (id) => window.__tile.scrollToDisplay(Math.max(0, window.__tile.displayIndexOfBlock(id) - 3)),
      id,
    );
    await until((id) => window.__tile.text().some((r) => r.b === id), id, 5000);
  };
  // What the tile holds and shows for block `id`: its rows read from the terminal, and the DOM around its first row.
  const shape = async (id) => {
    await goTo(id);
    // the DOM catches up with the tile's state on the next frame
    await until(
      (id) =>
        window.__tile.state().folds.includes(id) ===
        window.__tile.text().some((r) => r.cls.includes("fold") && r.b === id),
      id,
      5000,
    );
    return page.evaluate((id) => {
      const br = window.__tile.blockRows(id);
      const t = window.__tile.text();
      const i = t.findIndex((r) => r.y === br.start);
      return {
        start: br.start,
        end: br.end,
        rows: br.rows.length,
        lines: br.lines,
        first: t[i]?.text ?? null,
        fold: t[i + 1]?.cls.includes("fold") ? t[i + 1].text : null,
        afterY: t[i + 2]?.y ?? null,
        hiddenDrawn: t.filter((r) => r.y !== null && r.y > br.start && r.y < br.end).length,
      };
    }, id);
  };
  const focusTile = () => page.evaluate(() => window.__tile.focus());
  // A click can be lost if the row is redrawn between the press and the release, so try again.
  const clickFold = async (id) => {
    for (let i = 0; i < 6; i++) {
      await goTo(id);
      await page.click(`.row[data-b="${id}"]`).catch(() => {});
      await sleep(250);
      if ((await st()).folds.includes(id)) return i;
    }
    throw new Error(`the click on block ${id} never folded it`);
  };
  const blockOf = (s, from, nth = 0) => s.blocks.filter((b) => b.from === from)[nth];
  const copySelection = async () => {
    await page.evaluate(() => navigator.clipboard.writeText("(unchanged)"));
    await page.keyboard.press("Meta+c");
    let text = await page.evaluate(() => navigator.clipboard.readText());
    let how = "Meta+C";
    if (text === "(unchanged)") {
      await page.evaluate(() => document.execCommand("copy"));
      text = await page.evaluate(() => navigator.clipboard.readText());
      how = "execCommand copy (the key did not reach it)";
    }
    return { text, how };
  };

  // ================= session 1: fabsh-try fast, with a few tall blocks printed at the start =================
  await page.goto(`${server.url}?fast=1&demo=1`);
  await until(() => window.__tile && window.__tile.state().heard >= 6);
  await check("0  page loads, fabsh-try runs in a real pty, markers arrive", async () => {
    const s = await st();
    return {
      ok: s.program.startsWith("running") && s.heard >= 6 && s.cols === 80,
      detail: `${s.program}; ${s.cols}x${s.rows}; markers heard ${s.heard}, alive ${s.alive}; ids ${s.blocks
        .slice(0, 5)
        .map((b) => `#${b.id}/${b.from}/${b.loud}`)
        .join(" ")}`,
    };
  });

  // ---- C: typing while rows arrive ----
  await check("C  typing a line while rows arrive, then Enter", async () => {
    const line = "# one two three four five six";
    const mark = keysAll().length;
    const before = (await st()).heard;
    await page.keyboard.type(line, { delay: 50 });
    const during = (await st()).heard - before;
    const p = await prompt();
    await page.keyboard.press("Enter");
    const got = await waitKeys(mark, line.length + 1);
    await domHas("one two three four five six");
    const rowsWith = (await dom()).filter((r) =>
      r.text.includes("one two three four five six"),
    ).length;
    return {
      ok: p === `land-7> ${line}` && got === `${line}\r` && rowsWith >= 1,
      detail: `${during} new blocks arrived while typing; prompt row "${p}"; the program got ${esc(got)}; the line is in the room after Enter (${rowsWith} row)`,
    };
  });

  // ---- A: text, columns, styles ----
  await page.evaluate(() => window.__tile.scrollToDisplay(0));
  await until(() => window.__tile.text().some((r) => r.y === 2));
  const s0 = await st();
  const styles = blockOf(s0, "styles");
  const longB = blockOf(s0, "long");
  const tallB = blockOf(s0, "tall");
  await check("A  a wide character and an emoji sit in the right columns", async () => {
    const y = styles.row + 2; // "AB宽字CD emoji 😀 end"
    const cells = await page.evaluate((y) => window.__tile.cellRects(y), y);
    const at = (ch) => cells.find((c) => c.ch === ch)?.col;
    const want = { A: 0, B: 1, 宽: 2, 字: 4, C: 6, D: 7, "😀": 15 };
    const bad = Object.entries(want).filter(([ch, col]) => Math.abs((at(ch) ?? -9) - col) > 0.2);
    const endCol = cells.filter((c) => "end".includes(c.ch)).at(-3)?.col;
    return {
      ok: !bad.length && Math.abs(endCol - 18) < 0.2,
      detail: `DOM columns: ${Object.keys(want)
        .map((ch) => `${ch}=${at(ch)}`)
        .join(" ")} end=${endCol}; wanted ${Object.entries(want)
        .map(([c, n]) => `${c}=${n}`)
        .join(" ")} end=18${bad.length ? `; off: ${bad.map((b) => b[0]).join("")}` : ""}`,
    };
  });
  await check(
    "A  colors, bold, italic, underline, strike, inverse, faint and the cursor show",
    async () => {
      const got = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#rows .row")];
        const spans = (sel) =>
          [...document.querySelectorAll(`#rows ${sel}`)].map((e) => e.textContent);
        const css = (t) =>
          [...document.querySelectorAll("#rows span")].find((e) => e.textContent === t);
        const prompt = rows.findLast((r) => r.textContent.startsWith("land-7>"));
        const cur = document.getElementById("cursor");
        return {
          bold: spans("span.b").includes("bold"),
          italic: spans("span.i").includes("italic"),
          faint: spans("span.f").includes("faint"),
          underline: css("underline")?.style.textDecoration,
          strike: css("strike")?.style.textDecoration,
          inverse: css("inverse")?.style.cssText,
          c256: css("C256")?.style.color,
          truecolor: css("TRUE")?.style.color,
          redbg: css(" red bg ")?.style.cssText,
          cursorShown: getComputedStyle(cur).display !== "none",
          cursorOnPrompt:
            !!prompt &&
            Math.abs(cur.getBoundingClientRect().top - prompt.getBoundingClientRect().top) < 1.5,
        };
      });
      return {
        ok:
          got.bold &&
          got.italic &&
          got.faint &&
          /underline/.test(got.underline) &&
          /line-through/.test(got.strike) &&
          /background/.test(got.inverse) &&
          got.c256 === "rgb(255, 135, 0)" &&
          got.truecolor === "rgb(10, 200, 30)" &&
          /background/.test(got.redbg) &&
          got.cursorShown &&
          got.cursorOnPrompt,
        detail: `bold ${got.bold}, italic ${got.italic}, faint ${got.faint}, underline "${got.underline}", strike "${got.strike}", inverse "${got.inverse}", 256-color ${got.c256}, truecolor ${got.truecolor}, red bg "${got.redbg}", cursor shown ${got.cursorShown} and on the prompt row ${got.cursorOnPrompt}`,
      };
    },
  );
  await check("A  a long line that wraps over several rows copies as one line", async () => {
    const want = `LONG ${"0123456789 ".repeat(21)}end`;
    const b = await shape(longB.id);
    await page.evaluate(({ a, z }) => window.__tile.selectRows(a, z), { a: b.start, z: b.end - 1 });
    const { text, how } = await copySelection();
    return {
      ok: b.rows >= 2 && b.lines.length === 1 && b.lines[0] === want && text === want,
      detail: `${b.rows} rows at 80 columns, the terminal joins them into ${b.lines.length} line by the wrap flags; copied (${how}) ${text.length} chars, ${text.includes("\n") ? "WITH a newline" : "no newline"}, equal to the original: ${text === want}`,
    };
  });
  await page.evaluate(() => window.__tile.scrollToDisplay(0));
  await sleep(300);
  await shot("styles");

  // ---- A: own scrolling over all the history, drawing only rows near the viewport; the burst ----
  await check("A  burst: print 5,000 rows fast", async () => {
    await page.click("#b-burst");
    let last = -1;
    for (let i = 0; i < 400; i++) {
      await sleep(150);
      const s = await st();
      if (s.stats.feedBytes === last && s.history >= 4900) break;
      last = s.stats.feedBytes;
    }
    const s = await st();
    const bench = await page.evaluate(() => window.__tile.bench(2000, 60, 20));
    const mean = s.stats.drawTotalMs / s.stats.frames;
    return {
      ok: s.history >= 4900 && s.stats.frames > 0,
      detail: `history ${s.history} rows; ${s.stats.blocksMade} markers made in ${s.stats.markMs.toFixed(1)} ms; feed ${s.stats.feedMs.toFixed(0)} ms for ${(s.stats.feedBytes / 1024).toFixed(0)} KB in ${s.stats.feeds} chunks; ${s.stats.frames} frames, draw mean ${mean.toFixed(2)} ms, max ${s.stats.drawMaxMs.toFixed(1)} ms; block refresh max ${s.stats.refreshMaxMs.toFixed(1)} ms; reading 60 rows: render state ${bench.renderMsPerRow.toFixed(4)} ms/row, grid refs ${bench.gridMsPerRow.toFixed(4)} ms/row`,
    };
  });
  await check(
    "A  the tile scrolls over the whole history and draws only the rows near the viewport",
    async () => {
      const s = await st();
      const out = [];
      for (const frac of [0, 0.5, 0.97]) {
        await page.evaluate(
          (f) => window.__tile.scrollToDisplay(Math.floor(f * window.__tile.state().totalRows)),
          frac,
        );
        await sleep(250);
        const t = (await dom()).filter((r) => r.y !== null);
        out.push({ frac, n: t.length, first: t[0].y, last: t.at(-1).y });
      }
      const want =
        out[1].first <= Math.floor(0.5 * s.totalRows) &&
        out[1].last >= Math.floor(0.5 * s.totalRows);
      return {
        ok: out.every((o) => o.n <= 70) && out[0].first === 0 && want && s.totalRows > 4900,
        detail: `${s.totalRows} rows in all; drawn at top ${out[0].n} (rows ${out[0].first}..${out[0].last}), at the middle ${out[1].n} (${out[1].first}..${out[1].last}), near the end ${out[2].n} (${out[2].first}..${out[2].last})`,
      };
    },
  );

  // ---- B: a fold far up the history ----
  let foldedTall;
  await check(
    "B  a fold far up the history: the block's other rows are not drawn and history does not change",
    async () => {
      const s = await st();
      const before = await shape(tallB.id);
      const total0 = s.totalRows;
      const digest = (n) => page.evaluate((n) => window.__tile.digest(0, n), n);
      const upto = total0 - 80; // rows far above the bottom, where the program is still writing
      const d0 = await digest(upto);
      await clickFold(tallB.id);
      const after = await shape(tallB.id);
      const s1 = await st();
      foldedTall = after;
      await shot("fold");
      return {
        ok:
          before.rows === 12 &&
          after.fold?.includes("11 rows hidden") &&
          after.hiddenDrawn === 0 &&
          after.afterY === after.end &&
          d0 === (await digest(upto)) &&
          s1.totalRows >= total0,
        detail: `block #${tallB.id} (${before.rows} rows) is at row ${before.start}, ${s.totalRows - before.start} rows above the bottom; after the click the DOM shows row ${after.start}, then "${after.fold}", then row ${after.afterY} (the next block starts at ${after.end}); rows drawn from inside the block: ${after.hiddenDrawn}; the text and wrap flags of terminal rows 0..${upto} hash the same before and after (${d0 === (await digest(upto)) ? "equal" : "DIFFERENT"}); total rows ${total0} -> ${s1.totalRows} (the program kept writing at the bottom)`,
      };
    },
  );
  await check(
    "B  a fold over a block with wrapped lines, then resize narrower and wider: same block every time",
    async () => {
      await clickFold(longB.id);
      const want = `LONG ${"0123456789 ".repeat(21)}end`;
      const steps = [];
      const at = async (label) => {
        const a = await shape(longB.id);
        const b = await shape(tallB.id);
        const s = await st();
        steps.push({ label, cols: s.cols, long: a, tall: b });
      };
      await at("80");
      for (const [btn, cols] of [
        ["#b-narrow", 40],
        ["#b-wide", 100],
        ["#b-normal", 80],
      ]) {
        await page.click(btn);
        await until((c) => window.__tile.state().cols === c, cols, 5000);
        await sleep(300);
        await at(String(cols));
      }
      const exact = (x) =>
        x.lines.length === 1 &&
        x.lines[0] === want &&
        x.fold === `⋯ ${x.rows - 1} rows hidden (long)` &&
        x.hiddenDrawn === 0 &&
        x.afterY === x.end;
      const tallOk = steps.every(
        (x) =>
          x.tall.fold === "⋯ 11 rows hidden (tall)" &&
          x.tall.hiddenDrawn === 0 &&
          x.tall.afterY === x.tall.end &&
          x.tall.lines.join("|") === foldedTall.lines.join("|"),
      );
      return {
        ok:
          steps.every((x) => exact(x.long)) &&
          tallOk &&
          new Set(steps.map((x) => x.long.rows)).size > 1,
        detail: steps
          .map(
            (x) =>
              `${x.label} cols: long block ${x.long.rows} rows at row ${x.long.start}, hidden ${x.long.rows - 1}, one line ${x.long.lines.length === 1 && x.long.lines[0] === want}, DOM [row, "${x.long.fold}", row ${x.long.afterY}=end ${x.long.end}]; tall block at row ${x.tall.start}, hidden ${x.tall.rows - 1}`,
          )
          .join("\n      "),
      };
    },
  );

  // ---- C: keys ----
  await page.evaluate(() => (window.__tile.focus(), window.__tile.scrollToDisplay(1e9)));
  await sleep(300);
  await check("C  Tab completes, and Backspace takes the line back", async () => {
    const mark = keysAll().length;
    await page.keyboard.type("he");
    await page.keyboard.press("Tab");
    await sleep(250);
    const p1 = await prompt();
    for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");
    await sleep(250);
    const p2 = await prompt();
    const got = await waitKeys(mark, 8);
    return {
      ok: p1 === "land-7> help" && p2 === "land-7>" && got === "he\t\x7f\x7f\x7f\x7f\x7f",
      detail: `after "he" and Tab the prompt row reads "${p1}"; after 5 Backspace "${p2}"; the program got ${esc(got)}`,
    };
  });
  await check("C  Shift+Tab, Tab and Escape step through the waiting questions", async () => {
    await until(() => window.__tile.bottom(8).some((t) => t.startsWith("?")), null, 8000);
    const mark = keysAll().length;
    await page.keyboard.press("Shift+Tab");
    await sleep(250);
    const a = await prompt();
    await page.keyboard.press("Escape");
    await sleep(250);
    const b = await prompt();
    await page.keyboard.press("Tab");
    await sleep(250);
    const c = await prompt();
    await page.keyboard.press("Escape");
    await sleep(250);
    const d = await prompt();
    const got = await waitKeys(mark, 7);
    return {
      ok:
        /^land-7> @t\d+ \w+$/.test(a) &&
        b === "land-7>" &&
        /^land-7> @t\d+ \w+$/.test(c) &&
        a !== c &&
        d === "land-7>" &&
        got === "\x1b[Z\x1b\t\x1b",
      detail: `Shift+Tab "${a}", Escape "${b}", Tab "${c}", Escape "${d}"; the program got ${esc(got)}`,
    };
  });
  await check("C  arrow keys reach the program", async () => {
    const mark = keysAll().length;
    for (const k of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"])
      await page.keyboard.press(k);
    const got = await waitKeys(mark, 12);
    return { ok: got === "\x1b[A\x1b[B\x1b[D\x1b[C", detail: `the program got ${esc(got)}` };
  });
  await check(
    "C  the wheel on the main screen scrolls the tile's own history and sends nothing",
    async () => {
      const box = await page.locator("#tile").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const mark = keysAll().length;
      const a = await st();
      await page.mouse.wheel(0, -900);
      await sleep(400);
      const b = await st();
      await page.mouse.wheel(0, 1e6);
      await sleep(400);
      const c = await st();
      const got = keysAll().slice(mark);
      return {
        ok: b.scrollTop < a.scrollTop - 300 && !b.following && c.following && got === "",
        detail: `scrollTop ${Math.round(a.scrollTop)} -> ${Math.round(b.scrollTop)} after wheel up (following ${b.following}), back to ${Math.round(c.scrollTop)} after wheel down (following ${c.following}); bytes to the program: ${esc(got) || "none"}`,
      };
    },
  );
  await check(
    "C  mouse tracking: the core's mouse encoder turns the wheel into reports (dry run, not sent)",
    async () => {
      await page.evaluate(
        () => (window.__tile.feedLocal("\x1b[?1000h\x1b[?1006h"), window.__tile.dry(true)),
      );
      await sleep(200);
      const box = await page.locator("#tile").boundingBox();
      await page.mouse.move(box.x + 100, box.y + 50);
      await page.mouse.wheel(0, -100);
      await sleep(200);
      const s = await st();
      await page.mouse.wheel(0, 100);
      await sleep(200);
      const s2 = await st();
      await page.evaluate(
        () => (window.__tile.dry(false), window.__tile.feedLocal("\x1b[?1000l\x1b[?1006l")),
      );
      return {
        ok:
          s.modes.mouseTracking &&
          /\\u001b\[<64;\d+;\d+M/.test(s.lastSent.text) &&
          /\\u001b\[<65;\d+;\d+M/.test(s2.lastSent.text),
        detail: `with tracking on, wheel up -> ${s.lastSent.text} (x3), wheel down -> ${s2.lastSent.text}`,
      };
    },
  );

  // ---- B: lost marker, arrival, alternate screen ----
  await focusTile();
  await page.keyboard.type("tall 6");
  await page.keyboard.press("Enter");
  await domHas("tall line 6 of 6");
  const s1 = await st();
  const t6 = s1.blocks.filter((b) => b.from === "tall").at(-1);
  await sleep(500);
  let t6before;
  await check("B  a fold on a recent block, while new rows keep arriving", async () => {
    await clickFold(t6.id);
    await goTo(t6.id);
    t6before = await shape(t6.id);
    // the three rows above the fold and the fold itself (the window around them moves, these do not)
    const around = async () =>
      (await dom())
        .filter(
          (r) =>
            (r.y !== null && r.y >= t6before.start - 3 && r.y <= t6before.start) ||
            (r.b === t6.id && r.cls.includes("fold")),
        )
        .map((r) => `${r.y}:${r.text}`)
        .join("|");
    const snap1 = await around();
    const heard0 = (await st()).heard;
    await page.click("#b-flood"); // 500 more rows while the fast try also prints
    await sleep(2500);
    await goTo(t6.id);
    const after = await shape(t6.id);
    const snap2 = await around();
    const heard1 = (await st()).heard;
    return {
      ok:
        after.lines.join("|") === t6before.lines.join("|") &&
        after.fold === "⋯ 5 rows hidden (tall)" &&
        after.hiddenDrawn === 0 &&
        after.afterY === after.end &&
        snap1 === snap2 &&
        heard1 > heard0,
      detail: `block #${t6.id} (6 rows) folded; ${heard1 - heard0} more blocks arrived; still rows ${after.start}..${after.end - 1}, same text (${after.lines.length} lines), "${after.fold}", the drawn rows around the fold are identical before and after`,
    };
  });
  // a fold on a block printed after the flood: it survives the prune below, and block #t6 does not
  await focusTile();
  await page.keyboard.type("tall 7");
  await page.keyboard.press("Enter");
  await domHas("tall line 7 of 7");
  await sleep(500);
  const t7 = (await st()).blocks.filter((b) => b.from === "tall").at(-1);
  await clickFold(t7.id);
  await check(
    "B  a marker whose row was pruned lets go, and its fold goes with it; a fold on a surviving block stays",
    async () => {
      const pre = await st();
      const oldFolded = pre.folds.filter((id) => id !== t7.id);
      await page.click("#b-prune");
      await sleep(500);
      const post = await st();
      const lostIds = post.blocks.filter((b) => b.lost).map((b) => b.id);
      const aliveIds = post.blocks.filter((b) => !b.lost).map((b) => b.id);
      const prefix = Math.max(...lostIds, 0) < Math.min(...aliveIds);
      const after = await shape(t7.id);
      // the text under every surviving flood or tall block still belongs to it
      const wrong = await page.evaluate(
        (ids) =>
          ids.filter((id) => {
            const b = window.__tile.state().blocks.find((x) => x.id === id);
            const l = window.__tile.blockRows(id)?.lines[0] ?? "";
            return (
              (b.from === "flood" && !/flood \d{5}/.test(l)) ||
              (b.from === "tall" && !/tall line 1 of/.test(l))
            );
          }),
        aliveIds.filter((_, i) => i % 7 === 0),
      );
      return {
        ok:
          post.history < pre.history &&
          lostIds.length > 0 &&
          prefix &&
          oldFolded.every((id) => !post.folds.includes(id)) &&
          post.droppedFolds >= oldFolded.length &&
          oldFolded.length > 0 &&
          post.folds.includes(t7.id) &&
          !post.blocks.find((b) => b.id === t6.id).row &&
          after.fold === "⋯ 6 rows hidden (tall)" &&
          after.afterY === after.end &&
          !wrong.length,
        detail: `history ${pre.history} -> ${post.history} rows; markers lost ${lostIds.length} of ${post.heard} (ids ${Math.min(...lostIds)}..${Math.max(...lostIds)}, all older than the ${aliveIds.length} that survive: ${prefix}); folds that were on lost blocks ${JSON.stringify(oldFolded)} dropped, count ${post.droppedFolds}; block #${t6.id}, folded before the flood, is ${post.blocks.find((b) => b.id === t6.id).lost ? "lost" : "alive"}; fold #${t7.id}, on a recent block, still there (${after.fold}); wrong text under a surviving block: ${wrong.length}; panel says "${post.lastAction}"`,
      };
    },
  );
  // The small limit keeps pruning whole pages, so raise it again and fold a new block for the alternate screen cases.
  await page.evaluate(() => window.__tile.limit(20000));
  await focusTile();
  await page.keyboard.type("tall 8");
  await page.keyboard.press("Enter");
  await domHas("tall line 8 of 8");
  await sleep(500);
  const t8 = (await st()).blocks.filter((b) => b.from === "tall").at(-1);
  await clickFold(t8.id);
  await focusTile();
  await check(
    "B/C  PgUp opens look-back on the alternate screen: folds are not drawn there, and they are back after q",
    async () => {
      await page.evaluate(() => window.__tile.scrollToDisplay(1e9));
      await goTo(t8.id);
      const pre = await st();
      const mark = keysAll().length;
      await page.keyboard.press("PageUp");
      await until(() => window.__tile.state().screen === "alternate", null, 4000);
      await sleep(400);
      const alt = await st();
      const rowsAlt = await dom();
      const got1 = await waitKeys(mark, 4);
      await shot("lookback");
      await page.keyboard.press("q");
      await until(() => window.__tile.state().screen === "primary", null, 4000);
      await sleep(300);
      const back = await st();
      const after = await shape(t8.id);
      return {
        ok:
          alt.screen === "alternate" &&
          rowsAlt.some((r) => r.text.includes("LOOK BACK")) &&
          !rowsAlt.some((r) => r.cls.includes("fold")) &&
          alt.folds.includes(t8.id) &&
          back.screen === "primary" &&
          back.folds.includes(t8.id) &&
          after.fold === "⋯ 7 rows hidden (tall)" &&
          got1 === "\x1b[5~",
        detail: `PgUp sent ${esc(got1)}; alternate screen up: ${rowsAlt.length} rows drawn, "-- LOOK BACK --" shown, fold rows drawn ${rowsAlt.filter((r) => r.cls.includes("fold")).length}, folds kept in the tile's state ${JSON.stringify(alt.folds)}; after q: primary again (history ${pre.history} -> ${back.history}), fold #${t8.id} drawn again ("${after.fold}"); markers ignored while alternate: ${alt.ignoredOnAlt} (look-back writes none)`,
      };
    },
  );
  await check(
    "C  the wheel on the alternate screen becomes arrow keys for the program (alternate scroll mode 1007)",
    async () => {
      await focusTile();
      await page.keyboard.press("PageUp");
      await until(() => window.__tile.state().screen === "alternate", null, 4000);
      await sleep(300);
      const box = await page.locator("#tile").boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const litAt = async () => {
        const t = await dom();
        const i = t.findIndex((r) => r.lit);
        return { i, text: t[i]?.text };
      };
      const lit0 = await litAt();
      const mark = keysAll().length;
      await page.mouse.wheel(0, -200);
      const up = await waitKeys(mark, 18);
      await sleep(300);
      const lit1 = await litAt();
      const mark2 = keysAll().length;
      await page.mouse.wheel(0, 100);
      const down = await waitKeys(mark2, 9);
      const s = await st();
      await page.keyboard.press("q");
      await until(() => window.__tile.state().screen === "primary", null, 4000);
      return {
        ok:
          up === "\x1b[A".repeat(6) &&
          down === "\x1b[B".repeat(3) &&
          lit0.text !== lit1.text &&
          s.modes.alternateScroll &&
          !s.modes.mouseTracking,
        detail: `alternate scroll mode ${s.modes.alternateScroll ? "on" : "off"}, mouse tracking ${s.modes.mouseTracking ? "on" : "off"}; wheel up x6 sent ${esc(up)}, wheel down x3 sent ${esc(down)}; the highlighted look-back row moved from "${lit0.text?.trim()}" to "${lit1.text?.trim()}"`,
      };
    },
  );

  // ---- D: how loud ----
  await check("D  a block's first line goes to the live region its loud value names", async () => {
    const said = await page.evaluate(() => window.__tile.said());
    const want = { hum: "none", note: "polite", say: "polite", ask: "assertive" };
    const wrong = said.filter((x) => want[x.loud] !== x.region);
    const s = await st();
    const dom = await page.evaluate(() => ({
      none: [
        document.getElementById("live-none").getAttribute("aria-live"),
        document.getElementById("live-none").children.length,
      ],
      polite: [
        document.getElementById("live-polite").getAttribute("aria-live"),
        document.getElementById("live-polite").children.length,
      ],
      assertive: [
        document.getElementById("live-assertive").getAttribute("aria-live"),
        document.getElementById("live-assertive").children.length,
      ],
    }));
    const by = s.saidBy;
    const oneEach = Object.entries(by).every(([, regions]) => Object.keys(regions).length === 1);
    return {
      ok:
        !wrong.length &&
        s.said.none > 0 &&
        s.said.polite > 0 &&
        s.said.assertive > 0 &&
        oneEach &&
        ["hum", "say", "ask"].every((k) => by[k]) &&
        dom.none[0] === "off" &&
        dom.polite[0] === "polite" &&
        dom.assertive[0] === "assertive",
      detail: `sent to none ${s.said.none}, polite ${s.said.polite}, assertive ${s.said.assertive}; ${s.skippedAnnounce} blocks of a flood were counted and not read; wrong region: ${wrong.length} of the last ${said.length}, and by loud value ${JSON.stringify(by)}; regions aria-live ${dom.none[0]}/${dom.polite[0]}/${dom.assertive[0]}; last: ${s.lastSaid.map((x) => `${x.loud}->${x.region}`).join(", ")}`,
    };
  });

  await check("C  Ctrl+D leaves the program, and the tile says so", async () => {
    await focusTile();
    const mark = keysAll().length;
    await page.keyboard.press("Control+d");
    const got = await waitKeys(mark, 1);
    await until(() => window.__tile.state().program.startsWith("exited"), null, 6000);
    const s = await st();
    return {
      ok: got === "\x04" && s.program === "exited with 0",
      detail: `the program got ${esc(got)}; the panel says "${s.program}"`,
    };
  });
  await check(
    "B  the newest block cannot be folded: it has no next marker yet, and the program's live rows sit under it",
    async () => {
      const s = await st();
      const last = s.blocks.at(-1);
      await goTo(last.id);
      await page.click(`.row[data-b="${last.id}"]`);
      await sleep(300);
      const after = await st();
      return {
        ok: !after.folds.includes(last.id) && /still open/.test(after.lastAction),
        detail: `click on the first row of #${last.id}, the newest block: folds ${JSON.stringify(after.folds)}, panel says "${after.lastAction}"`,
      };
    },
  );
  await page.close();

  // ================= session 2: paste. Without and with bracketed paste. =================
  const paste = async (p, text) => {
    await p.evaluate((t) => navigator.clipboard.writeText(t), text);
    await p.click("#tile");
    await p.keyboard.press("Meta+v");
    await sleep(500);
  };
  const p1 = await ctx.newPage();
  await p1.goto(`${server.url}?fast=1`);
  await p1.waitForFunction(
    () => window.__tile && window.__tile.state().program.startsWith("running"),
  );
  await sleep(300);
  await check(
    "C  paste of two lines, program has not asked for bracketed paste: lines go as typed, newline as Enter",
    async () => {
      const mark = keysAll().length;
      await paste(p1, "echo one\nhelp");
      const got = await waitKeys(mark, 13);
      const s = await p1.evaluate(() => window.__tile.state());
      const rows = await p1.evaluate(() => window.__tile.text().map((r) => r.text));
      return {
        ok:
          got === "echo one\rhelp" &&
          !s.modes.bracketedPaste &&
          rows.some((t) => t.includes("no program echo here")) &&
          s.lastSent.label.includes("plain"),
        detail: `bracketed paste mode ${s.modes.bracketedPaste ? "on" : "off"}; the program got ${esc(got)}; it ran the first line ("no program echo here" is shown: ${rows.some((t) => t.includes("no program echo here"))}); panel: ${s.lastSent.label}`,
      };
    },
  );
  await p1.close();
  const p2 = await ctx.newPage();
  await p2.goto(`${server.url}?bpaste=1`);
  await p2
    .waitForFunction(
      () => window.__tile && window.__tile.state().modes.bracketedPaste === true,
      null,
      { timeout: 8000 },
    )
    .catch(() => {});
  await check(
    "C  paste of two lines after the program asked for bracketed paste: wrapped, and nothing runs",
    async () => {
      const mark = keysAll().length;
      const asked = await p2.evaluate(() => window.__tile.state().modes.bracketedPaste);
      await paste(p2, "echo one\nhelp");
      const got = await waitKeys(mark, 24);
      const p = await promptOf(p2);
      const ran = (await p2.evaluate(() => window.__tile.text().map((r) => r.text))).some((t) =>
        t.includes("no program echo here"),
      );
      return {
        ok:
          asked &&
          got === "\x1b[200~echo one\nhelp\x1b[201~" &&
          p === "land-7> echo one help" &&
          !ran,
        detail: `the core reports mode 2004 ${asked ? "on" : "off"} (the program asked); the program got ${esc(got)}; prompt row "${p}"; first line ran: ${ran}`,
      };
    },
  );
  await p2.close();
  code = results.every(Boolean) ? 0 : 1;
} catch (e) {
  console.log(`check run failed: ${e?.stack ?? e}`);
} finally {
  await browser.close();
  const stopped = await stopServer(server);
  console.log(
    `\ncleanup: browser closed; server pid ${server.pid} stopped; pids started by it: ${stopped.pids.slice(1).join(", ") || "none"}; still running after stop: ${stopped.left.length ? stopped.left.join(", ") + " (killed)" : "none"}`,
  );
  const failed = results.filter((r) => !r).length;
  console.log(`${results.length - failed} passed, ${failed} failed`);
}
process.exit(code);
