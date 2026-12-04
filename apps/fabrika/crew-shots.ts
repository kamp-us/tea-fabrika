import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Page } from "playwright";
import { bundlesOf, common } from "./bundles.ts";
import { type ContainerNode, createContainer, createTile, type LayoutNode } from "./src/desk/layout/node.ts";
import { readToPage } from "./src/messages.ts";
import { NOW } from "./src/window/tryout/crew/crew.ts";

// Design B of the family language study, "the crew": a tryout in today's app, shot the way
// shots.ts shoots, with no Electron and no host. It builds the desk's page again into its own
// folder, with the tryout's window list (src/window/tryout/crew/registry.tsx) in place of the
// app's, so the app's own dist/ and bundle are untouched. Then it opens that page in headless
// Chromium at five layouts, dark and light. Fixtures only: no network.
//
//   CREW_SHOTS=<folder> node crew-shots.ts      writes <state>-<layout>-<look>.png there (default:
//                                              the system temp folder, crew-shots/)
//
//   ask       you picked: the ask on #7, in the trace, the one place it shows
//   stuck     @scout picked: the Demlik run stopped at review, its reason lost
//   running   @github picked: a check running 35 minutes with no output
//   approved  you picked, after a click on Take rec (alone, the crew starts with the answer given)
//   waiting   @lead picked: #7's lane, waiting on you
//   stamp     @ledger picked: a ledger entry stamped with build 9bbd88e
//   evidence  the ask, after Space and a press of "Needed me"
//   keys      the crew focused, then the down key and j: the pick moves to @scout
//
// Each shot checks P2 before it is taken: exactly one "your turn" accent while an ask waits, none
// once it is answered, and that one inside the window and its tile, not scrolled away. A miss
// fails the run. Each shot also writes its accessibility tree (Playwright's aria snapshot) to
// aria/<name>.yml, for the screen-reader pass.

const here = import.meta.dirname;
const OUT = process.env.CREW_SHOTS ?? join(tmpdir(), "crew-shots");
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
    define: { ...desk.define, FABRIKA_BUILD: '"crew-tryout"' },
    plugins: [
      {
        name: "crew-windows",
        setup: (b) => {
          b.onResolve({ filter: /^\.\/windows\.tsx$/ }, (args) =>
            args.importer.endsWith(join("src", "window", "desk.tsx"))
              ? { path: join(here, "src/window/tryout/crew/registry.tsx") }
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
    readFile(join(here, "src/window/tryout/crew/crew.css"), "utf8"),
  ]);
  await writeFile(join(DIST, "window.css"), css.join("\n"));
  await writeFile(join(DIST, "desk.html"), await readFile(join(here, "src/window/desk.html")));
};

const LINE = { id: "l1", from: "t1", tint: 0, letter: "A" } as const;
const crew = createTile("t1", { kind: "line", run: { id: "1", program: "crew" }, line: LINE });
const trace = createTile("t2", { kind: "window", run: { id: "2", program: "trace" }, line: LINE });
/** A trace typed on its own, `trace --who @scout`: it shows that member whatever the crew picks. */
const pinned = (tile: string, run: string) => createTile(tile, { kind: "tsh", run: { id: run, program: "trace" } });

const LAYOUTS: Readonly<Record<string, { root: ContainerNode; size: { width: number; height: number } }>> = {
  one: {
    root: createContainer("c1", "horizontal", [createTile("t1", { kind: "tsh", run: { id: "1", program: "crew" } })]),
    size: { width: 1440, height: 900 },
  },
  side: {
    root: createContainer("c1", "horizontal", [crew, trace], { t1: 38, t2: 62 }),
    size: { width: 1440, height: 900 },
  },
  stacked: {
    root: createContainer("c1", "vertical", [crew, trace], { t1: 46, t2: 54 }),
    size: { width: 1440, height: 900 },
  },
  grid: {
    root: createContainer("c1", "horizontal", [
      createContainer("c2", "vertical", [crew, pinned("t3", "3")] as LayoutNode[]),
      createContainer("c3", "vertical", [trace, pinned("t4", "4")] as LayoutNode[]),
    ]),
    size: { width: 1440, height: 900 },
  },
  small: {
    root: createContainer("c1", "horizontal", [crew, trace], { t1: 42, t2: 58 }),
    size: { width: 1024, height: 700 },
  },
};

const VIEWS = {
  1: { type: "view", program: "crew", data: {} },
  2: { type: "view", program: "trace", data: { who: null } },
  3: { type: "view", program: "trace", data: { who: "scout" } },
  4: { type: "view", program: "trace", data: { who: "github" } },
} as const;

const deskOf = (root: ContainerNode, focused: string) => {
  const msg = {
    type: "desk",
    desk: {
      at: "open",
      workspaces: [{ id: "1", layout: { root, zoomed: null }, focused }],
      active: "1",
      prefix: { armed: false },
      ask: null,
      jobs: {},
      closing: [],
      next: 5,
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
const bridge = (arg: {
  desk: unknown;
  views: Readonly<Record<string, unknown>>;
  start: string;
  answer: string | null;
}) => {
  Reflect.set(globalThis, "CREW_START", arg.start);
  Reflect.set(globalThis, "CREW_ANSWER", arg.answer);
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
  readonly state: string;
  readonly start: string;
  readonly layouts: readonly string[];
  readonly looks: readonly ("dark" | "light")[];
  /** How many accents P2 allows on screen: one while an ask waits, none once it is answered. */
  readonly accents: 0 | 1;
  /** Start with the person's answer given, for a layout with no trace to click it in. */
  readonly answered?: (layout: string) => boolean;
  readonly act?: (p: Page, layout: string) => Promise<void>;
}

const ALL = ["one", "side", "stacked", "grid", "small"];

const BOTH = ["dark", "light"] as const;

const SHOTS: readonly Shot[] = [
  { state: "ask", start: "you", layouts: ALL, looks: BOTH, accents: 1 },
  { state: "stuck", start: "scout", layouts: ALL, looks: BOTH, accents: 1 },
  { state: "running", start: "github", layouts: ALL, looks: BOTH, accents: 1 },
  {
    state: "approved",
    start: "you",
    layouts: ALL,
    looks: BOTH,
    accents: 0,
    answered: (layout) => layout === "one",
    act: async (p, layout) => {
      if (layout !== "one") {
        await p.getByRole("button", { name: "Take rec" }).first().click();
      }
    },
  },
  { state: "waiting", start: "lead", layouts: ["side", "small"], looks: ["dark"], accents: 1 },
  { state: "stamp", start: "ledger", layouts: ["side"], looks: ["dark"], accents: 1 },
  {
    state: "evidence",
    start: "you",
    layouts: ["side", "small"],
    looks: BOTH,
    accents: 1,
    act: async (p) => {
      await p.getByRole("button", { name: "Needed me" }).first().click();
      await p.getByRole("button", { name: "Evidence" }).first().click();
    },
  },
  {
    // Keys: focus is on the crew, and two presses of the down key move the pick to @scout.
    state: "keys",
    start: "you",
    layouts: ["side"],
    looks: ["dark"],
    accents: 1,
    act: async (p) => {
      await p.getByRole("listbox", { name: "crew: everyone at work" }).focus();
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("j");
    },
  },
];

/**
 * P2 on the page: the accents drawn, and for each whether it is inside the window and inside every
 * scrolling box around it. An accent is the your-turn words in a crew row or a primary button.
 */
const accentsOn = (p: Page) =>
  p.evaluate(() => {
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
    return [...document.querySelectorAll('.cw-turn, [data-variant="primary"]')]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({ text: (el.textContent ?? "").trim(), inside: inside(el) }));
  });

await page();
await mkdir(join(OUT, "aria"), { recursive: true });
const misses: string[] = [];
const browser = await chromium.launch({ headless: true });

try {
  for (const shot of SHOTS) {
    for (const layout of shot.layouts) {
      for (const look of shot.looks) {
        const { root, size } = LAYOUTS[layout] ?? {};

        if (root === undefined || size === undefined) {
          throw new Error(`no layout ${layout}`);
        }

        const name = `${shot.state}-${layout}-${look}`;
        const context = await browser.newContext({
          viewport: size,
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
          desk: deskOf(root, "t1"),
          views: VIEWS,
          start: shot.start,
          answer: shot.answered?.(layout) === true ? "approve" : null,
        });
        await p.clock.setFixedTime(NOW);
        await p.goto(`${ORIGIN}/desk.html`);
        await p.waitForSelector("[data-view] .view");
        await p.waitForTimeout(400);
        await shot.act?.(p, layout);
        await p.waitForTimeout(150);
        const accents = await accentsOn(p);
        const off = accents.filter((a) => !a.inside);

        if (accents.length !== shot.accents || off.length > 0) {
          misses.push(`${name}: ${accents.length} accents, want ${shot.accents}; off screen: ${JSON.stringify(off)}`);
        }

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

if (misses.length > 0) {
  throw new Error(`P2 broken:\n${misses.join("\n")}`);
}
