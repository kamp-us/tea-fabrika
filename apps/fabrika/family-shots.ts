import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import { bundlesOf, common } from "./bundles.ts";
import { type ContainerNode, createContainer, createTile, type LayoutNode } from "./src/desk/layout/node.ts";
import { readToPage } from "./src/messages.ts";
import { MOMENT } from "./src/window/tryout/family/data.ts";

// Round 3 of the family language study: today's real pipe `tracker | ticket | trace`, and one new
// source beside it, `who | trace`, in the family's look. A tryout in today's app, shot the way
// shots.ts shoots, with no Electron and no host. It builds the desk's page again into its own
// folder, with the tryout's window list (src/window/tryout/family/registry.tsx) in place of the
// app's, so the app's own dist/ and bundle are untouched. Then it opens that page in headless
// Chromium at five layouts, dark and light. Fixtures only: no network.
//
//   FAMILY_SHOTS=<folder> node family-shots.ts   writes <moment>-<layout>-<look>.png there, and
//                                                aria/<same>.yml (default: the system temp folder)
//
//   ask        #1952 picked in the tracker; @lead asks you to land #3130, in the ticket's card
//   evidence   the same, after a press of Evidence: the checks, the recheck, the diff
//   answered   after a press of Take rec: the card says what you said and what runs now
//   running    who focused, stryker picked: its check runs 23 min with no output, and the trace
//              on who's line shows #1952's lanes with the bar still open
//   unknown    #2824 picked a day later: GitHub says #3134's config check is in progress and
//              passed, so the ticket and the trace say "not known", never done
//
// Each shot checks P2 before it is taken: every element in a view drawn in an accent color is
// found, and grouped by its ask card. While an ask waits there is exactly one such place, inside
// the ticket's tile and on screen; once answered, none. A trace holds no button at all. A miss fails
// the run, and the first shot proves the trace check by planting a button and seeing it caught.

const here = import.meta.dirname;
const OUT = process.env.FAMILY_SHOTS ?? join(tmpdir(), "family-shots");
const DIST = join(OUT, ".page");
const ORIGIN = "http://fabrika.test";
const TYPES: Readonly<Record<string, string>> = { html: "text/html", js: "text/javascript", css: "text/css" };

/** The desk's page bundle, with the tryout's window list where the app's would be. */
const page = async () => {
  const desk = bundlesOf((...p) => join(here, ...p)).find((b) => String(b.outfile).endsWith("desk.js"));

  if (desk === undefined) {
    throw new Error("no desk bundle in bundles.ts");
  }

  await mkdir(DIST, { recursive: true });
  await build({
    ...common(here),
    ...desk,
    outfile: join(DIST, "desk.js"),
    define: { ...desk.define, FABRIKA_BUILD: '"family-tryout"' },
    plugins: [
      {
        name: "family-windows",
        setup: (b) => {
          b.onResolve({ filter: /^\.\/windows\.tsx$/ }, (args) =>
            args.importer.endsWith(join("src", "window", "desk.tsx"))
              ? { path: join(here, "src/window/tryout/family/registry.tsx") }
              : undefined,
          );
        },
      },
    ],
  });
  const read = (pkg: string) => readFile(fileURLToPath(import.meta.resolve(pkg)), "utf8");
  const css = await Promise.all([
    read("@manti-ui/styles/index.css"),
    read("@xyflow/react/dist/base.css"),
    read("@kampus/fabrika-design/tokens.css"),
    readFile(join(here, "src/window/manti-reset.css"), "utf8"),
    readFile(join(here, "src/window/window.css"), "utf8"),
    readFile(join(here, "src/window/tryout/family/family.css"), "utf8"),
  ]);
  await writeFile(join(DIST, "window.css"), css.join("\n"));
  await writeFile(join(DIST, "desk.html"), await readFile(join(here, "src/window/desk.html")));
};

const A = { id: "l1", from: "t1", tint: 0, letter: "A" } as const;
const B = { id: "l2", from: "t4", tint: 1, letter: "B" } as const;
const tracker = createTile("t1", { kind: "line", run: { id: "1", program: "tracker" }, line: A });
const ticket = createTile("t2", { kind: "window", run: { id: "2", program: "ticket" }, line: A });
const traceA = createTile("t3", { kind: "window", run: { id: "3", program: "trace" }, line: A });
const who = createTile("t4", { kind: "line", run: { id: "4", program: "who" }, line: B });
const traceB = createTile("t5", { kind: "window", run: { id: "5", program: "trace" }, line: B });

const VIEWS = {
  1: { type: "view", program: "tracker", data: {} },
  2: { type: "view", program: "ticket", data: {} },
  3: { type: "view", program: "trace", data: { from: "ticket" } },
  4: { type: "view", program: "who", data: {} },
  5: { type: "view", program: "trace", data: { from: "who" } },
} as const;

/** Which line a moment looks at: the ticket's, or who's. */
type Line = "ticket" | "who";

interface Layout {
  readonly root: (line: Line) => ContainerNode;
  readonly size: { width: number; height: number };
  /** Zoom the focused tile: the desk's own answer to one tile on screen. */
  readonly zoom: boolean;
}

const WIDE = { width: 1440, height: 900 };
const row = (line: Line, dir: "horizontal" | "vertical") =>
  line === "ticket"
    ? createContainer(
        "c1",
        dir,
        [tracker, ticket, traceA],
        dir === "horizontal" ? { t1: 27, t2: 39, t3: 34 } : { t1: 26, t2: 40, t3: 34 },
      )
    : createContainer("c1", dir, [who, traceB], { t4: 42, t5: 58 });
/** Both lines at once: the ticket's three tiles on top, who's two under them. */
const both = () =>
  createContainer(
    "c1",
    "vertical",
    [
      createContainer("c2", "horizontal", [tracker, ticket, traceA] as LayoutNode[], { t1: 27, t2: 39, t3: 34 }),
      createContainer("c3", "horizontal", [who, traceB] as LayoutNode[], { t4: 40, t5: 60 }),
    ],
    { c2: 58, c3: 42 },
  );

const LAYOUTS: Readonly<Record<string, Layout>> = {
  one: { root: (l) => row(l, "horizontal"), size: WIDE, zoom: true },
  side: { root: (l) => row(l, "horizontal"), size: WIDE, zoom: false },
  stacked: { root: (l) => row(l, "vertical"), size: WIDE, zoom: false },
  grid: { root: () => both(), size: WIDE, zoom: false },
  small: { root: (l) => row(l, "horizontal"), size: { width: 1024, height: 700 }, zoom: true },
};

const deskOf = (root: ContainerNode, focused: string, zoomed: string | null) => {
  const msg = {
    type: "desk",
    desk: {
      at: "open",
      workspaces: [{ id: "1", layout: { root, zoomed }, focused }],
      active: "1",
      prefix: { armed: false },
      ask: null,
      jobs: {},
      closing: [],
      next: 6,
      area: null,
    },
    takes: { all: false, keys: ["<c-b>"] },
  };
  const read = readToPage(JSON.parse(JSON.stringify(msg)));

  if (read.kind === "refused") {
    throw new Error(`the desk does not read: ${read.why}`);
  }

  return msg;
};

/** The bridge preload.cjs gives the page, with the host's messages played into it. */
const bridge = (arg: { desk: unknown; views: Readonly<Record<string, unknown>>; start: unknown }) => {
  Reflect.set(globalThis, "FAMILY_START", arg.start);

  // The page is served over plain http here, where Chromium keeps randomUUID from it; Electron's
  // file page has it. AskView names each attention run with it.
  if (typeof crypto.randomUUID !== "function") {
    let n = 0;
    Reflect.set(crypto, "randomUUID", () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`);
  }

  const send = (fn: (raw: unknown) => void, raw: unknown) => setTimeout(() => fn(raw), 0);
  Object.defineProperty(window, "fabrika", {
    value: {
      send: () => {},
      forget: () => {},
      onMessage: (port: string, fn: (raw: unknown) => void) => {
        if (port === "desk") {
          send(fn, arg.desk);
        }

        const view = port.startsWith("run:") ? arg.views[port.slice(4)] : undefined;

        if (view !== undefined) {
          send(fn, view);
        }
      },
    },
  });
};

interface Shot {
  readonly moment: string;
  readonly start: Readonly<Record<string, unknown>>;
  readonly now: number;
  readonly line: Line;
  /** How many accent places P2 allows: one while an ask waits, none once answered. */
  readonly accents: 0 | 1;
  readonly act?: (p: Page) => Promise<void>;
}

const A_START = { moment: "a", now: MOMENT.ask.now, answered: null, ticket: 1952, who: "you" };

const SHOTS: readonly Shot[] = [
  { moment: "ask", start: A_START, now: MOMENT.ask.now, line: "ticket", accents: 1 },
  {
    moment: "evidence",
    start: A_START,
    now: MOMENT.ask.now,
    line: "ticket",
    accents: 1,
    act: async (p) => {
      await p
        .getByRole("button", { name: /^Evidence/ })
        .first()
        .click();
    },
  },
  {
    moment: "answered",
    start: A_START,
    now: MOMENT.ask.now,
    line: "ticket",
    accents: 0,
    act: async (p) => {
      await p
        .getByRole("button", { name: /^Take rec/ })
        .first()
        .click();
      await p.getByText("Took the rec: land #3130").first().waitFor();
    },
  },
  {
    moment: "running",
    start: { moment: "a", ...MOMENT.running, ticket: 1952, who: "stryker" },
    now: MOMENT.running.now,
    line: "who",
    accents: 0,
  },
  {
    moment: "unknown",
    start: { moment: "b", ticket: 2824, who: "config" },
    now: MOMENT.unknown,
    line: "ticket",
    accents: 0,
  },
];

/**
 * P2 on the page. Every element inside a view whose text, fill or border is an accent token is
 * found; those inside one ask card are one place. For each place: its tile's program, and whether
 * it is inside the window and every scrolling box around it. And the controls in each trace.
 */
const accentsOn = (p: Page) =>
  p.evaluate(() => {
    const probe = document.createElement("span");
    document.body.append(probe);
    const colorOf = (token: string) => {
      probe.style.color = `var(${token})`;
      return getComputedStyle(probe).color;
    };
    const accent = new Set(["--turn-fill", "--turn-fill-hover", "--turn-text"].map(colorOf));
    probe.remove();
    const inside = (el: Element) => {
      const r = el.getBoundingClientRect();
      const boxes = [{ top: 0, left: 0, bottom: innerHeight, right: innerWidth }];

      for (let at = el.parentElement; at !== null; at = at.parentElement) {
        const o = getComputedStyle(at).overflowY;

        if (o === "auto" || o === "scroll" || o === "hidden") {
          boxes.push(at.getBoundingClientRect());
        }
      }

      return boxes.every(
        (b) => r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.left >= b.left - 1 && r.right <= b.right + 1,
      );
    };
    const programOf = (el: Element) =>
      (el.closest("[data-view]")?.getAttribute("aria-label") ?? "").replace(/ view$/, "");
    const lit = [...document.querySelectorAll("[data-view] *")].filter((el) => {
      if (el.getClientRects().length === 0) {
        return false;
      }

      const cs = getComputedStyle(el);
      const border = Number.parseFloat(cs.borderTopWidth) > 0 && accent.has(cs.borderTopColor);
      return accent.has(cs.color) || accent.has(cs.backgroundColor) || border;
    });
    const places = new Set(lit.map((el) => el.closest(".ask-view") ?? el));
    const accents = [...places].map((el) => ({
      text: (el.textContent ?? "").trim().slice(0, 40),
      program: programOf(el),
      inside: inside(el.querySelector('[data-variant="primary"]') ?? el),
    }));
    const traceControls = [...document.querySelectorAll("[data-view]")]
      .filter((v) => v.querySelector(".fl-trace") !== null)
      .reduce((n, v) => n + v.querySelectorAll('button, [role="button"], input, textarea, select').length, 0);
    return { accents, traceControls };
  });

/** What P2 says of one page: each miss, in words. */
const missesOf = (name: string, want: 0 | 1, seen: Awaited<ReturnType<typeof accentsOn>>): string[] => {
  const out: string[] = [];
  const { accents } = seen;
  const off = accents.filter((a) => !a.inside);
  const astray = accents.filter((a) => a.program !== "ticket");

  if (accents.length !== want || off.length > 0 || astray.length > 0) {
    out.push(`${name}: ${accents.length} accent places, want ${want} in the ticket: ${JSON.stringify(accents)}`);
  }

  if (seen.traceControls > 0) {
    out.push(`${name}: a trace holds ${seen.traceControls} controls, want none`);
  }

  return out;
};

await page();
await mkdir(join(OUT, "aria"), { recursive: true });
const misses: string[] = [];
const browser = await chromium.launch({ headless: true });
let proved = false;

try {
  for (const shot of SHOTS) {
    for (const [layout, at] of Object.entries(LAYOUTS)) {
      for (const look of ["dark", "light"] as const) {
        const name = `${shot.moment}-${layout}-${look}`;
        const focused = shot.line === "who" ? "t4" : "t2";
        const context = await browser.newContext({
          viewport: at.size,
          deviceScaleFactor: 2,
          timezoneId: "UTC",
          colorScheme: look,
        });
        const p = await context.newPage();
        p.on("pageerror", (e) => console.error(`${name}: ${e.message}`));
        await p.route(`${ORIGIN}/**`, async (route) => {
          const file = new URL(route.request().url()).pathname.slice(1);
          const type = TYPES[file.split(".").at(-1) ?? ""];

          if (type === undefined || file.includes("/")) {
            return route.fulfill({ status: 404 });
          }

          return route.fulfill({ contentType: type, body: await readFile(join(DIST, file)) });
        });
        await p.route(/^(?!http:\/\/fabrika\.test\/)/, (route) => route.abort());
        await p.addInitScript(bridge, {
          desk: deskOf(at.root(shot.line), focused, at.zoom ? focused : null),
          views: VIEWS,
          start: shot.start,
        });
        await p.clock.setFixedTime(shot.now);
        await p.goto(`${ORIGIN}/desk.html`);
        await p.waitForSelector("[data-view] .view");
        await p.waitForTimeout(400);
        await shot.act?.(p);
        await p.waitForTimeout(200);

        // The check must fail on a button in a trace: plant one once, and see it caught.
        if (!proved && (await p.locator(".fl-trace").count()) > 0) {
          await p.evaluate(() => document.querySelector(".fl-trace")?.append(document.createElement("button")));
          const planted = missesOf(name, shot.accents, await accentsOn(p));

          if (!planted.some((m) => m.includes("a trace holds"))) {
            throw new Error("the trace check let a planted button through");
          }

          await p.evaluate(() => document.querySelector(".fl-trace > button:last-child")?.remove());
          proved = true;
        }

        misses.push(...missesOf(name, shot.accents, await accentsOn(p)));
        await writeFile(join(OUT, "aria", `${name}.yml`), await p.locator("body").ariaSnapshot());
        await p.screenshot({ path: join(OUT, `${name}.png`) });
        console.log(`${name}.png`);
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}

if (!proved) {
  throw new Error("no shot had a trace to prove the trace check on");
}

if (misses.length > 0) {
  throw new Error(`P2 broken:\n${misses.join("\n")}`);
}
