import { expect, it } from "@effect/vitest";

import { hint, read } from "./index.ts";
import {
  checks,
  entries,
  from,
  gap,
  identifier,
  integer,
  note,
  placed,
  quote,
  yesPlaces,
} from "./Line.test-support.ts";

it.prop(
  "L1 reconstructs the source and shares the grammar",
  { gap, name: identifier, note, break: from("\r\n", "\n", "\r") },
  ({ gap, name, note, break: lineBreak }) => {
    const line = `${gap}schedule${gap}--step${gap}(${name}${gap}--note${gap}${quote(note + " 🌿")})${gap}as job${gap}`;
    const syntax = read(line, "prompt").nodes;
    expect(syntax).toHaveLength(1);
    for (const entry of entries) {
      expect(read(line, entry).faults).toEqual([]);
      expect(read(line, entry).nodes).toEqual(syntax);
    }
    const file = `${line}${lineBreak}${line}`;
    for (let end = 0; end <= file.length; end++) {
      const prefix = file.slice(0, end);
      const reading = read(prefix, "script");
      expect(reading.source).toBe(prefix);
      let offset = 0;
      for (const token of reading.tokens) {
        expect(token.range.start).toBe(offset);
        expect(prefix.slice(offset, token.range.end)).toBe(token.raw);
        offset = token.range.end;
      }
      expect(offset).toBe(end);
      const draft = hint(file, "script", end);
      expect(draft.range.start).toBeLessThanOrEqual(draft.range.end);
      expect(draft.range.end).toBeLessThanOrEqual(file.length);
    }
    expect(read(file, "script").nodes).toEqual([
      syntax[0],
      expect.objectContaining({
        range: {
          start: line.length + lineBreak.length + gap.length,
          end: file.length - gap.length,
        },
      }),
    ]);
  },
  checks,
);

it.prop(
  "L2 keeps whole comments, posts and literal punctuation",
  { gap, note, literal: from("https://example.org", "a//b", "https://example.org/v(2)?a=1&b=2") },
  ({ gap, note, literal }) => {
    const command = `write --notes ${quote(note)} --url ${literal}`;
    expect(read(`${gap}// ${command} "`, "prompt")).toMatchObject({ nodes: [], faults: [] });
    expect(read(`${gap}# ${command} // keep`, "prompt").nodes).toMatchObject([
      { _tag: "post", text: ` ${command} // keep` },
    ]);
    expect(read(command, "prompt")).toMatchObject({
      faults: [],
      nodes: [{ args: [{ value: { text: note } }, { value: { text: literal } }] }],
    });
    for (const suffix of ["// explain", "&& other", ";", "| other", "|| other", "&", "$(other)"]) {
      const bad = `${command}${gap}${suffix}`;
      expect(read(bad, "prompt").faults[0]?.range.start).toBe(command.length + gap.length);
    }
    const unfinished = `write --notes "${note.replaceAll('"', "")}`;
    expect(read(unfinished, "prompt").faults[0]?.range).toEqual({ start: 14, end: 15 });
  },
  checks,
);

it.prop(
  "L3 normalizes only import grouping and preserves declarations",
  {
    first: identifier,
    second: identifier,
    path: from(".", "..", "./work", "/public/v(2)", "/public/v.2", "~/bin", "../work"),
    break: from("\r\n", "\n"),
  },
  ({ first, second, path, break: lineBreak }) => {
    const handle = { path: "/etc/start.fab", revision: "7" };
    const grouped = read(`from ${path} use ${first}, ${second}`, "script", handle);
    const separate = read(
      `from ${path} use ${first}${lineBreak}from ${path} use ${second}`,
      "script",
    );
    const meaning = (reading: typeof grouped) =>
      reading.normalized.map((node) => {
        if (node._tag !== "import") throw new Error("Expected an import");
        return [node.room.text, node.name.text];
      });
    expect(grouped.faults).toEqual([]);
    expect(meaning(grouped)).toEqual([
      [path, first],
      [path, second],
    ]);
    expect(meaning(grouped)).toEqual(meaning(separate));
    expect(grouped.normalized).toMatchObject([
      { group: { source: handle }, room: { range: { source: handle } } },
      { group: { source: handle }, room: { range: { source: handle } } },
    ]);
    expect(read(`from ${path} use ${first}, ${first}`, "script").normalized).toHaveLength(2);
    expect(
      read(`inputs rerun step.retry${lineBreak}from ${path} use ${first}`, "script"),
    ).toMatchObject({
      faults: [],
      nodes: [{ _tag: "inputs" }, { _tag: "imports" }],
    });

    const file = [
      "use @config",
      "args --ticket land.ticket",
      "     --age = @config.reviewMaxAge",
      "     --inferred",
      "inputs answer start.answer",
      "       fix builder.fix",
      "outputs done { commit }",
      "        stopped {}",
      `from ${path} use ${first}`,
    ].join(lineBreak);
    expect(read(file, "script")).toMatchObject({
      faults: [],
      nodes: [
        { _tag: "requirement", actor: { text: "config" } },
        {
          _tag: "args",
          items: [
            {
              name: { text: "ticket" },
              type: { program: { text: "land" }, field: { text: "ticket" } },
            },
            {
              name: { text: "age" },
              default: { actor: { text: "config" }, field: { text: "reviewMaxAge" } },
            },
            { name: { text: "inferred" } },
          ],
        },
        { _tag: "inputs", items: [{ name: { text: "answer" } }, { name: { text: "fix" } }] },
        { _tag: "outputs", items: [{ fields: [{ text: "commit" }] }, { fields: [] }] },
        { _tag: "imports" },
      ],
    });
    for (const source of [
      `from ${path} use`,
      `from use ${first}`,
      `use ${first}`,
      `from ${path} use ${first},`,
    ]) {
      expect(read(source, "script").faults).toHaveLength(1);
    }
    for (const entry of ["prompt", "exec"] as const) {
      expect(read("use @config", entry).faults).toHaveLength(1);
      expect(read("args --ticket", entry).faults).toHaveLength(1);
    }
  },
  checks,
);

it.prop(
  "L4 keeps controls, deliveries, questions and cap branches distinct",
  {
    actor: identifier,
    count: integer(1, 100),
    map: from("", " {}", " { notes: why }"),
    continuation: from(" ", "\r\n  "),
    fallback: from("stopped!", "noticed", "? -> @next.fix"),
  },
  ({ actor, count, map, continuation, fallback }) => {
    expect(read(`@${actor} pause`, "prompt").nodes).toMatchObject([
      { _tag: "input", input: { text: "pause" } },
    ]);
    for (const action of ["pause", "resume", "stop", "kill"]) {
      expect(read(`${action} @${actor}`, "exec").nodes).toMatchObject([
        { _tag: "control", action },
      ]);
    }
    for (const action of ["ps", "exit"]) {
      expect(read(action, "prompt").nodes).toMatchObject([{ _tag: "word", action }]);
    }
    expect(read("stop @work --yes", "exec").nodes).toMatchObject([
      { _tag: "control", yes: { text: "--yes" } },
    ]);
    expect(read("stop --request r7", "exec").nodes).toMatchObject([
      { _tag: "cancel", request: { text: "r7" } },
    ]);
    expect(read(`summon watch as ${actor}`, "script").nodes).toMatchObject([
      { _tag: "summon", start: { alias: { text: actor } } },
    ]);
    const edge = `@${actor}: ready -> @next.fix${map} max ${count} per @review: changed${continuation}then -> ${fallback}`;
    const reading = read(edge, "script");
    expect(reading).toMatchObject({
      faults: [],
      nodes: [
        {
          _tag: "edge",
          from: { actor: { text: actor }, event: { text: "ready" } },
          to: { _tag: "send", actor: { text: "next" }, input: { text: "fix" } },
          cap: {
            count: { text: String(count) },
            refill: { actor: { text: "review" }, event: { text: "changed" } },
          },
        },
      ],
    });
    const node = reading.nodes[0];
    if (node?._tag !== "edge" || node.to._tag !== "send")
      throw new Error("Expected an edge to an input");
    expect(node.to.map).toEqual(
      map === ""
        ? undefined
        : map === " {}"
          ? []
          : [
              {
                field: expect.objectContaining({ text: "notes" }),
                value: expect.objectContaining({ text: "why" }),
              },
            ],
    );
    expect(node.cap?.otherwise._tag).toBe(
      fallback.endsWith("!") ? "ending" : fallback.startsWith("?") ? "question" : "event",
    );
    for (const bad of [
      edge + " then -> stopped!",
      edge.replace(": ready", " ready"),
      edge.replace("-> @next.fix", "-> ?"),
      edge.replace("per @review:", "per @review"),
      edge.replace("then ->", "then"),
      `@${actor}: ready -> ?`,
    ]) {
      expect(read(bad, "script").faults).not.toEqual([]);
    }
  },
  checks,
);

const bare = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, item: unknown) => (key === "range" ? undefined : item)));

// Plants: accept words after the connection; take a line that is no connection; read it in a file.
it.prop(
  "R11 disconnect takes any connection or stands alone, and every other line hears what it takes",
  {
    actor: identifier,
    input: identifier,
    count: integer(1, 100),
    gap,
    map: from("", " {}", " { notes: why }"),
    limit: from("", "max", "per"),
    other: from("", "land", "@", "@ fix --note 1", "--note 1", "disconnect"),
  },
  ({ actor, input, count, gap, map, limit, other }) => {
    const cap =
      limit &&
      ` max ${count}${limit === "per" ? " per @review: changed" : ""} then -> @next.note${map}`;
    const edge = `@${actor}: ready -> @next.${input}${map}${cap}`;
    const takes =
      "disconnect takes a connection, such as disconnect @ci: passed -> @reviewer.check";
    for (const entry of ["prompt", "exec"] as const) {
      const removal = read("disconnect" + gap + edge, entry);
      expect(removal.faults).toEqual([]);
      expect(bare(removal.nodes)).toEqual([
        { _tag: "disconnect", edge: bare(read(edge, entry).nodes[0]) },
      ]);
      expect(bare(read("disconnect" + gap, entry))).toMatchObject({
        faults: [],
        nodes: [{ _tag: "disconnect" }],
      });
      expect(read("disconnect", entry).nodes[0]).not.toHaveProperty("edge");
      // An actor alone is a job, and a bare word or a flag is a program's line.
      const line = "disconnect " + (other.replace("@", "@" + actor) || "@" + actor);
      expect(read(line, entry).faults[0]?.explanation, line).toBe(takes);
      for (const more of [" now", " disconnect", " --yes"])
        expect(read("disconnect " + edge + more, entry).faults).not.toEqual([]);
      for (const [word, does] of [
        ["stop", "stop ends a job."],
        ["kill", "kill ends a job at once."],
        ["pause", "pause holds a job."],
        ["resume", "resume lets a paused job go on."],
      ] as const)
        expect(read(word + gap + edge, entry)).toMatchObject({
          nodes: [],
          faults: [{ explanation: `${does} To remove a connection: disconnect ${edge}` }],
        });
    }
    for (const line of ["disconnect", "disconnect " + edge, "disconnect land"])
      expect(read(line, "script").faults).toMatchObject([
        { explanation: "Type disconnect at a room's prompt." },
      ]);
  },
  checks,
);

it.prop(
  "L9 carries the expected form from a token through its following gap",
  { gap, room: from(".", "../work", "/public/v.2", "~/bin"), entry: from(...entries) },
  ({ gap, room, entry }) => {
    const cases = [
      { prefix: "land --ticket", expected: { expected: "value" }, value: "7" },
      { prefix: `from ${room} use`, expected: { expected: "import", room }, value: "land" },
    ];
    for (const { prefix, expected, value } of cases) {
      const draft = prefix + gap;
      for (let position = prefix.length + 1; position <= draft.length; position++) {
        expect(hint(draft, entry, position)).toMatchObject({
          ...expected,
          range: { start: position, end: position },
        });
        expect(hint(draft + value, entry, position)).toMatchObject({
          ...expected,
          range: {
            start: position,
            end: position === draft.length ? position + value.length : position,
          },
        });
      }
    }
  },
  checks,
);

it.prop(
  "L3 reads control names as declared inputs and outputs in either order",
  {
    control: from("ps", "pause", "resume", "summon", "stop", "kill", "disconnect", "exit"),
    ordinary: identifier,
    path: from(".", "..", "./work", "/public/v.2", "~/bin"),
    gap,
    break: from("\n", "\r\n"),
  },
  ({ control, ordinary, path, gap, break: lineBreak }) => {
    for (const names of [
      [control, ordinary],
      [ordinary, control],
    ]) {
      for (const kind of ["inputs", "outputs"] as const) {
        const item = (name: string) => (kind === "inputs" ? `${name} step.${name}` : `${name} {}`);
        const source = [
          `${kind} ${names.map(item).join(lineBreak + gap)}`,
          `from ${path} use join`,
        ].join(lineBreak);
        expect(read(source, "script")).toMatchObject({
          faults: [],
          nodes: [
            { _tag: kind, items: names.map((name) => ({ name: { text: name } })) },
            { _tag: "imports", room: { text: path } },
          ],
        });
      }
    }
  },
  checks,
);

it.prop(
  "L10 --yes stands alone wherever an argument may stand, and only --yes does",
  yesPlaces,
  ({ gap, first, second, place, tail, entry, value }) => {
    const others = [`--${first} ${value}`, `--${second} ${value}`];
    const args = placed(others, place, gap, "--yes");
    const end = tail === "" ? "" : gap + tail;
    const words = placed([first, second], place, " ", "yes").split(" ");
    const wanted = words.map((name) => ({
      name: { text: name },
      value: name === "yes" ? { _tag: "yes", text: "--yes" } : { _tag: "word" },
    }));
    const start = `land${gap}${args}`;
    for (const [line, node] of [
      [start + end, { _tag: "start", args: wanted }],
      [`summon ${start}${end}`, { _tag: "summon", start: { args: wanted } }],
      [`@builder fix${gap}${args}`, { _tag: "input", args: wanted }],
      [
        `schedule --step (${start}) --yes${end}`,
        {
          _tag: "start",
          args: [{ value: { _tag: "step", start: { args: wanted } } }, { value: { _tag: "yes" } }],
        },
      ],
    ] as const) {
      const reading = read(line, entry);
      expect(reading.faults).toEqual([]);
      expect(reading.nodes).toMatchObject([node]);
      const [found] = reading.nodes;
      const given = found?._tag === "start" || found?._tag === "input" ? found.args : [];
      for (const { value } of given)
        if (value._tag === "yes")
          expect(line.slice(value.range.start, value.range.end)).toBe("--yes");
    }
    for (const [head, close] of [
      [`${start} --yes`, ""],
      [`schedule --step (${start} --yes`, ")"],
    ]) {
      const fault = read(`${head}${gap}now${close}`, entry).faults[0];
      expect(fault?.range).toEqual({
        start: head!.length + gap.length,
        end: head!.length + gap.length + "now".length,
      });
    }
    for (const flag of ["--later", "--yess", "--YES", "--y"])
      for (const [head, close] of [
        ["land ", ""],
        ["schedule --step (land ", ")"],
      ]) {
        const line = `${head}${placed(others, place, gap, flag)}${close}`;
        expect(read(line, entry).faults[0]).toMatchObject({
          code: "missing-value",
          expected: "value",
          related: [{ start: line.indexOf(flag + (place < 2 ? gap : "")) }],
        });
      }
  },
  checks,
);
