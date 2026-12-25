// Reads the subjects' transcripts and writes, for each trial, what it did: results/raw/<id>.json.
// usage: BENCH=... node collect.mjs <folder with the agents' .jsonl transcripts>
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const dir = process.argv[2],
  bench = process.env.BENCH,
  out = new URL("./results/raw/", import.meta.url).pathname,
  repo = new URL("../../../", import.meta.url).pathname.replace(/\/$/, "");
mkdirSync(out, { recursive: true });
const plan = new Map(
  JSON.parse(readFileSync(new URL("./results/plan.json", import.meta.url))).map((p) => [p.id, p]),
);
for (const file of readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
  const lines = readFileSync(join(dir, file), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const first = lines.find((l) => l.type === "user")?.message?.content;
  const id = (typeof first === "string" ? first : JSON.stringify(first ?? ""))?.match(
    /changelab\/ws\/(t\d+)\/TASK/,
  )?.[1];
  if (!id || !plan.has(id)) continue;
  const usage = new Map(),
    steps = [],
    session = new Set();
  let last = "";
  for (const l of lines) {
    const m = l.message;
    if (!m) continue;
    if (l.type === "assistant") {
      usage.set(m.id, m.usage);
      for (const b of m.content) {
        if (b.type === "text") {
          last = b.text;
          steps.push({ say: b.text });
        }
        if (b.type === "tool_use") {
          steps.push({ tool: b.name, input: b.input });
          if (b.name.startsWith("mcp__")) session.add(b.id);
        }
      }
    } else if (Array.isArray(m.content))
      for (const b of m.content)
        if (b.type === "tool_result") {
          const text =
            typeof b.content === "string"
              ? b.content
              : (b.content ?? []).map((c) => c.text ?? "").join("\n");
          // What a session tool answered is about this session and its neighbors, and is not kept.
          steps.push({
            result: session.has(b.tool_use_id)
              ? "(left out: the answer of a session tool)"
              : text.slice(0, 6000),
          });
        }
  }
  const home = join(bench, "ws", id);
  const touched = steps
    .filter((s) => s.tool)
    .map((s) => s.input.file_path ?? s.input.path ?? s.input.command ?? "");
  const outside = touched.filter(
    (t) =>
      /\/(home\/user|tmp)\/[^\s"']+/.test(t) &&
      [...t.matchAll(/\/(?:home\/user|tmp)\/[^\s"';|)&]+/g)].some(([p]) => !p.startsWith(home)),
  );
  const sum = (k) => [...usage.values()].reduce((n, u) => n + (u?.[k] ?? 0), 0);
  // List price of the subjects' model for each call: $0.10 in, $0.50 out, a cache write 1.25 and a cache read 0.1 of the input price, all
  // five times as much for a prompt over 100K tokens.
  const dollars = [...usage.values()].reduce((n, u) => {
    const [i, w, r, o] = [
      "input_tokens",
      "cache_creation_input_tokens",
      "cache_read_input_tokens",
      "output_tokens",
    ].map((k) => u?.[k] ?? 0);
    return n + (((i + 1.25 * w + 0.1 * r) * 0.1 + o * 0.5) * (i + w + r > 100_000 ? 5 : 1)) / 1e6;
  }, 0);
  writeFileSync(
    join(out, `${id}.json`),
    JSON.stringify(
      {
        ...plan.get(id),
        done: steps.some((s) => s.tool === "SubagentHandback"),
        turns: usage.size,
        seconds: (Date.parse(lines.at(-1).timestamp) - Date.parse(lines[0].timestamp)) / 1000,
        dollars: Number(dollars.toFixed(4)),
        // Writes that left the subject's own folder, which another trial could meet.
        strayWrites: steps.filter(
          (s) =>
            s.tool === "Bash" &&
            [
              ...(s.input.command ?? "").matchAll(/(?:cp|mv)\s[^;&|\n]*?\s(\/\S+)|>\s*(\/\S+)/g),
            ].some(
              (m) =>
                !(m[1] ?? m[2]).startsWith(home + "/") && !/^\/(dev|tmp\/[^c])/.test(m[1] ?? m[2]),
            ),
        ).length,
        tokens: {
          input: sum("input_tokens"),
          output: sum("output_tokens"),
          cacheWrite: sum("cache_creation_input_tokens"),
          cacheRead: sum("cache_read_input_tokens"),
        },
        // Whether a run in this folder showed a refused start, and in which copies.
        refusals: existsSync(join(bench, "snap", id))
          ? readdirSync(join(bench, "snap", id))
              .sort((a, b) => a - b)
              .filter((n) =>
                /NotOpened|was not opened|Refused|did not start|does not list it/.test(
                  existsSync(join(bench, "snap", id, n, "OUTPUT.txt"))
                    ? readFileSync(join(bench, "snap", id, n, "OUTPUT.txt"), "utf8")
                    : "",
                ),
              )
          : [],
        checks: existsSync(join(bench, "snap", id))
          ? readdirSync(join(bench, "snap", id)).length
          : 0,
        ownRuns: touched.filter(
          (t) => /\b(tsc|npx|vitest)\b|\bnode\s+(?!_modules)/.test(t) && !/^\S*\.\/check/.test(t),
        ),
        outside,
        answer: existsSync(join(home, "ANSWER.md"))
          ? readFileSync(join(home, "ANSWER.md"), "utf8")
          : (steps.findLast((s) => s.tool === "SubagentHandback")?.input ?? last),
        steps,
      },
      null,
      1,
    )
      .replaceAll(home, "<ws>")
      .replaceAll(bench, "<bench>")
      .replaceAll(repo, "<repo>"),
  );
}
