import { Program } from "@kalfa/program";
import { Schema } from "effect";

const commit = Schema.Struct({ commit: Schema.String });
const go = { go: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) };
const native = (
  name: string,
  ordinary: readonly string[],
  final: readonly string[] = [],
  inputs: Partial<typeof go> = go,
) =>
  Program.make(name, {
    args: {},
    inputs,
    events: Object.fromEntries([
      ...ordinary.map((event) => [event, commit]),
      ...final.map((event) => [event, commit.annotate({ final: true })]),
    ]),
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
const one = native("one", ["a"]);
const two = native("two", ["a", "b"]);
const once = native("once", [], ["f"]);
const sink = native("sink", []);
const natives = [one, two, native("mixed", ["a"], ["f"]), native("rival", [], ["f", "g"]), once];

/** One script and all that it starts. */
export interface Job {
  readonly name: string;
  readonly text: string;
  readonly starts: readonly (Job | Program.Declaration)[];
  /** Its empty roles, and the program they are checked against. */
  readonly roles: readonly string[];
  readonly hears: Program.Declaration;
  readonly inputs: readonly string[];
  readonly events: readonly string[];
}
type Started = Job["starts"][number];
export const isJob = (program: Started): program is Job => "text" in program;
const inputsOf = (program: Started) => (isJob(program) ? program.inputs : ["go"]);
const eventsOf = (program: Started) =>
  isJob(program) ? program.events : Object.keys(program.events);

/** One step: its name, what it starts, and the steps it lends to the roles of that script. */
type Step = readonly [as: string, program: Started, lends?: Readonly<Record<string, string>>];
interface Parts {
  readonly steps: readonly Step[];
  /** Each public input and where it goes, such as `["fix", "p0.go"]`. */
  readonly inputs?: readonly (readonly [name: string, to: string])[];
  readonly hears?: Program.Declaration;
  readonly lines: readonly string[];
}
const N = "{ notes: commit }";
const unique = (names: readonly string[]) => [...new Set(names)];
const matches = (lines: readonly string[], pattern: RegExp) =>
  unique(lines.flatMap((line) => Array.from(line.matchAll(pattern), (m) => m[1]!)));

function script(name: string, { steps, inputs = [], hears = one, lines }: Parts): Job {
  const lent = steps
    .flatMap(([, , lends = {}]) => Object.values(lends))
    .filter((to) => /^[rq]$/.test(to));
  const roles = unique([...matches(lines, /@([rq]): /g), ...lent]);
  const outputs = matches(lines, /-> (\w+)!/g);
  const text = [
    "from . use " + unique(steps.map(([, program]) => program.name)).join(", "),
    ...roles.map((role) => "use @" + role),
    ...inputs.map(([input, to], i) => (i ? "       " : "inputs ") + input + " " + to),
    ...outputs.map((output, i) => `${i ? "        " : "outputs "}${output} { commit }`),
    ...steps.map(([as, program, lends = {}]) => {
      const given = Object.entries(lends).map(([role, step]) => `${role}: @${step}`);
      return `${program.name}${given.length ? ` with { ${given.join(", ")} }` : ""} as ${as}`;
    }),
    ...lines,
  ].join("\n");
  return {
    name,
    text,
    starts: steps.map(([, program]) => program),
    roles,
    hears,
    inputs: inputs.map(([input]) => input),
    events: matches(lines, /-> (\w+)/g),
  };
}

/** Each script of a job once, and every script after the ones it starts. */
export const scriptsOf = (job: Job): readonly Job[] => [
  ...new Set([...job.starts.filter(isJob).flatMap(scriptsOf), job]),
];
/** Every script of a job, so a failure can be read and run again as it stands. */
export const show = (job: Job) =>
  scriptsOf(job)
    .map(({ name, text }) => `# ${name}\n${text}`)
    .join("\n");

/** Some step of a script can come back to itself by the script's own sends. */
export function loops({ text }: Job) {
  const sends = new Map<string, readonly string[]>();
  for (const line of text.split("\n")) {
    const from = /^@(\w+):/.exec(line)?.[1];
    if (from) sends.set(from, [...(sends.get(from) ?? []), ...matches([line], /@(\w+)\./g)]);
  }
  return [...sends.keys()].some((step) => {
    const next = new Set(sends.get(step));
    for (const to of next) for (const further of sends.get(to) ?? []) next.add(further);
    return next.has(step);
  });
}
export const ends = ({ text }: Job) => /-> \w+!/.test(text);
/** What all its endings hear: only scripts it calls, only steps it borrows, or something else. */
export function endsBy({ text, starts }: Job) {
  const called = new Set(starts.filter(isJob).map(({ name }) => name));
  const steps = Array.from(text.matchAll(/^(\w+)(?: with .*)? as (\w+)$/gm), ([, name, as]) =>
    called.has(name!) ? as : undefined,
  );
  const sources = matches(text.split("\n"), /^@(\w+): .*-> \w+!/g);
  if (!sources.length) return "nothing";
  if (sources.every((source) => steps.includes(source))) return "called";
  return sources.every((source) => /^[rq]$/.test(source)) ? "borrowed" : "other";
}
/** It gives both roles of a script the same step. */
export const lendsOneTwice = ({ text }: Job) => /with \{ \w: (@\w+), \w: \1 \}/.test(text);

// The same seed always draws the same jobs, so the counts a law states can be checked again.
function dice(seed: number) {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (n: number) => Math.floor(random() * n);
  return {
    chance: (share: number) => random() < share,
    random,
    int,
    pick: <A>(items: readonly A[]) => items[int(items.length)]!,
    shuffle: <A>(items: readonly A[]) => {
      const all = [...items];
      for (let i = all.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [all[i], all[j]] = [all[j]!, all[i]!];
      }
      return all;
    },
  };
}
type Dice = ReturnType<typeof dice>;

/** One to three levels: caps, refills, questions, sends back, endings, and called scripts that hear a step of their caller. */
function mixed({ chance, random, int, pick, shuffle }: Dice): Job {
  let scripts = 0;
  const visit = (level: number, top: boolean): Job => {
    const name = "s" + scripts++;
    const starts: Started[] = [];
    const size = 1 + int(2);
    while (starts.length < size) {
      const called = level > 1 && (!starts.length || chance(0.4));
      const program = called ? visit(level - 1, false) : pick(natives);
      starts.push(program);
      if (called && starts.length < size && chance(0.3)) starts.push(program);
    }
    const hearing = starts.some((s) => isJob(s) && s.roles.length);
    if (hearing) starts.push(two);
    const at = starts.map((program, i) => ["p" + i, program] as const);
    const lent = at.at(-1)![0];
    const triggers = at.flatMap(([as, program]) => eventsOf(program).map((e) => `@${as}: ${e}`));
    if (!top && chance(0.35)) triggers.push("@r: a", ...(chance(0.5) ? ["@q: a"] : []));
    // A called script may only send, and then nothing here has a word to start from.
    if (!triggers.length) return visit(level, top);

    const record = "@sink.go " + N;
    const input = () => {
      const [as, program] = pick(at);
      return `@${as}.${pick(inputsOf(program))}`;
    };
    const target = () => {
      const kind = random();
      if (kind < 0.35) return record;
      if (kind < 0.42) return `${input()} ${N}`;
      if (kind < 0.72) return pick(["x", "pushed"]);
      if (kind < 0.85) return "? -> " + input();
      return pick(["z!", "w!"]);
    };
    const line = (from: string) => {
      if (chance(0.4)) return `${from} -> ${target()}`;
      const per = chance(0.5) ? " per " + (chance(0.3) ? from : pick(triggers)) : "";
      const to = chance(0.6) ? record : target();
      return `${from} -> ${to} max ${1 + int(3)}${per} then -> ${target()}`;
    };
    // A wrapper passes each event on, and its child's endings as its own.
    const wraps = level > 1 && chance(0.2);
    const lines = triggers.map((from) => {
      const event = from.slice(from.indexOf(" ") + 1);
      return wraps ? `${from} -> ${/^[zw]$/.test(event) ? event + "!" : "x"}` : line(from);
    });
    while (!wraps && lines.length < 5 && chance(0.55)) lines.push(line(pick(triggers)));
    const named = top && chance(0.3) ? "fix" : "i00";
    return script(name, {
      // A step stands before the steps it is lent to.
      steps: [
        ...at.slice(hearing ? -1 : at.length),
        ...at.slice(0, hearing ? -1 : at.length).map(([as, program]): Step => {
          const roles = isJob(program) ? program.roles : [];
          return [as, program, Object.fromEntries(roles.map((role) => [role, lent]))];
        }),
        ["sink", sink],
      ],
      inputs: at.flatMap(([as, program], i) =>
        inputsOf(program).map(
          (input, j) => [i || j ? `i${i}${j}` : named, `${as}.${input}`] as const,
        ),
      ),
      hears: two,
      lines: shuffle(lines),
    });
  };
  return visit(1 + int(3), true);
}

/** `count` relays between an event and an input. */
const relays = (tag: string, count: number, from: string, to: string) => ({
  steps: Array.from({ length: count }, (_, i): Step => [tag + i, one]),
  lines: Array.from({ length: count + 1 }, (_, i) => {
    const said = i ? `@${tag}${i - 1}: a` : from;
    return `${said} -> ${i < count ? `@${tag}${i}.go` : to} ${N}`;
  }),
});

/** Two routes of a fix meet at one relay. One of them has used up the child that the rest of the way needs. */
function meet({ chance, int, shuffle }: Dice): Job {
  const child = script("s1", {
    steps: [
      ["left", one],
      ["right", one],
    ],
    inputs: [
      ["begin", "left.go"],
      ["end", "right.go"],
    ],
    lines: ["@left: a -> over!", "@right: a -> said"],
  });
  const [need, other] = chance(0.75) ? ["j", "k"] : ["k", "j"];
  const parts = [
    relays("m", int(4), "@first: a", "@j.begin"),
    relays("n", int(4), "@j: over", "@relay.go"),
    // Without these only the first route is left.
    ...(chance(0.85)
      ? [relays("o", int(4), "@first: a", "@k.begin"), relays("q", int(4), "@k: over", "@relay.go")]
      : []),
  ];
  return script("s0", {
    steps: [
      ["first", one],
      ["relay", one],
      ["j", child],
      ["k", child],
      ...parts.flatMap(({ steps }) => steps),
    ],
    inputs: [["fix", "first.go"]],
    lines: [
      ...shuffle(parts.flatMap(({ lines }) => lines)),
      ...(parts.length < 4 ? ["@k: over -> x"] : []),
      `@relay: a -> @${need}.end ${N}`,
      `@${need}: said -> z!`,
      `@${other}: said -> x`,
    ],
  });
}

/** A called script asks a question to a step that has ended. On one of the two routes that ask it, the script has ended too. */
function asked({ chance, int, shuffle }: Dice): Job {
  const last = chance(0.8) ? "z!" : "y";
  const child = script("s1", {
    steps: [["job", once]],
    inputs: [["again", "job.go"]],
    lines: ["@job: f -> x", `@q: a -> ${last}`, "@r: a -> ? -> @job.go"],
  });
  const short = relays("n", int(6), "@m: x", "@p.go");
  const long = relays("o", int(3), "@m: " + last[0], "@p.go");
  return script("s0", {
    steps: [
      ["p", one],
      ["k", one],
      ...short.steps,
      ...long.steps,
      ["m", child, { r: "p", q: "k" }],
    ],
    inputs: [["again", "m.again"]],
    lines: [
      "@p: a -> seen",
      "@k: a -> seen",
      ...shuffle([...short.lines, ...long.lines, `@m: x -> @k.go ${N}`]),
    ],
  });
}

/**
 * One word of a step makes its script say `x` twice in one turn on one way, and once on the other. The caller ends on `x`, so
 * after the first way it has ended already. Both ways meet with the same scripts ended, and only what was said tells them apart.
 */
function said({ chance, int, shuffle }: Dice): Job {
  const cap = 1 + int(3);
  const twice = `@p: a -> @sink.go ${N} max ${cap} then -> x`;
  const inner = script("s2", {
    steps: [
      ["p", one],
      ["sink", sink],
    ],
    inputs: [["begin", "p.go"]],
    lines: chance(0.8) ? [twice, "@p: a -> x"] : ["@p: a -> x", twice],
  });
  const wrap = (name: string, program: Job) =>
    script(name, {
      steps: [["m", program]],
      inputs: [["begin", "m.begin"]],
      lines: ["@m: x -> x"],
    });
  const child = wrap("s1", chance(0.5) ? wrap("s3", inner) : inner);
  const last = chance(0.5) ? "@m: x -> z!" : `@m: x -> seen max ${1 + int(cap)} then -> z!`;
  return script("s0", {
    steps: [
      ["m", child],
      ["other", one],
    ],
    inputs: [[chance(0.5) ? "fix" : "begin", "m.begin"]],
    lines: shuffle([last, "@other: a -> y"]),
  });
}

/** The caller's fallback needs the last word of a script. What the script says before that must not count as its last word. */
function waits({ chance, pick, shuffle }: Dice): Job {
  const child = script("s1", {
    // This step can speak only once, so on this way the script itself never says its last word.
    steps: [["job", once]],
    inputs: [["begin", "job.go"]],
    lines: shuffle(["@job: f -> x", "@q: a -> x", "@r: a -> z!"]),
  });
  return script("s0", {
    steps: [
      ["p", chance(0.5) ? one : two],
      ["m", child, { r: "p", q: "p" }],
    ],
    inputs: [
      ["begin", "m.begin"],
      ["go", "p.go"],
    ],
    hears: one,
    lines: shuffle([
      "@m: x -> seen max 1 then -> w!",
      `@m: z -> ${pick(["w!", "y"])}`,
      "@p: a -> y",
    ]),
  });
}

/**
 * The answer to a fix comes from one role, and a called script on the way of the fix ends by a word of the other. So only a start
 * that gives both roles one process ends that script in the turn of the answer.
 */
function lent({ chance, int, shuffle }: Dice): Job {
  const last = chance(0.7) ? "z!" : `seen max ${1 + int(2)} then -> z!`;
  const child = script("s1", {
    steps: [["w", one]],
    inputs: [["begin", "w.go"]],
    lines: shuffle(["@w: a -> x", `@q: a -> ${last}`]),
  });
  const way = relays("n", int(3), "@m: x", "@r.go");
  return script("s0", {
    steps: [["m", child, { q: "q" }], ...way.steps],
    inputs: [["fix", "m.begin"]],
    lines: shuffle([...way.lines, "@r: a -> pushed", "@m: z -> y"]),
  });
}

/**
 * Each line ends a script, and each public input goes to a step that says nothing. So a walk is over at once, and it must not
 * pay for all those endings. With no `children` the script hears the many events itself.
 */
function short(children: number, endings: number, inputs: number): Job {
  const words = Array.from({ length: endings }, (_, i) => "a" + i);
  // It takes no input, so the lines are few and an old walk was cheap.
  const many = native("many", words, [], {});
  const all = (as: string, output: string) => words.map((word) => `@${as}: ${word} -> ${output}!`);
  const child = script("kid", { steps: [["w", many]], lines: all("w", "done") });
  const kids = Array.from({ length: children }, (_, i): Step => ["k" + i, child]);
  return script("s0", {
    steps: [...(children ? kids : [["k", many] as const]), ["s", sink]],
    inputs: Array.from({ length: inputs }, (_, i) => ["go" + i, "s.go"] as const),
    lines: children ? kids.map(([as]) => `@${as}: done -> fin!`) : all("k", "fin"),
  });
}
/** The most called scripts and public inputs that the check before this change let start: about 5 KB of text. */
export const widest = short(60, 10, 190);

const special = [
  ["meet", meet],
  ["asked", asked],
  ["said", said],
  ["waits", waits],
] as const;
/** The job of one seed. Half are mixed, and the special shapes share the rest. */
export function jobOf(seed: number) {
  const [shape, draw] =
    seed % 2 ? special[(seed >> 1) % special.length]! : (["mixed", mixed] as const);
  return { shape, job: draw(dice(77 + seed * 7919)) };
}
/** The same for a shape that takes no seed of the others. */
export const lentOf = (seed: number) =>
  ({ shape: "lent", job: lent(dice(77 + seed * 7919)) }) as const;
export const shortOf = (seed: number) => {
  const { int } = dice(77 + seed * 7919);
  return { shape: "short", job: short(int(5), 4 + int(7), 1 + int(4)) } as const;
};
