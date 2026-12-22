// Scratch model for ticket 3344: hosted reverse shutdown across wakes.
// Every actor is a function of saved facts only. Each transition makes at most one saved write, so a lost
// reply or a sleep between any two saved facts is an interleaving the search already walks.
//
// Slots: 0 builder, 1 ci, 2 reviewer (fails to start in mode "fail3"), 3 merger (must never be asked for).
// S is the shutdown time in ticks. e counts ticks since the child's own ask, capped at S.

const S = Number(process.env.SHUTDOWN_TICKS ?? 2);
const clone = (s) => JSON.parse(JSON.stringify(s));
const key = (s) => JSON.stringify(s);

const child = () => ({
  listed: 0, // the list entry under the parent's id
  claim: 0, // 0 none, 1 in flight (sent at the head read, reply never seen), 2 holds the name, 3 refused by the kernel, 4 answered: name held by another
  told: 0, // the child's own object has its row
  life: 0, // 0 none, 1 live, 2 exited
  rel: 0, // released:<id>
  rcpt: 0, // a stop receipt for this exact id
  asked: 0, // stopping:<id>
  e: 0, // ticks since asked
  kill: 0, // kill:<id>
  boots: 0,
  notStarted: 0, // an `answered not_started` for its start request
});

const initial = (p) => ({
  f: { life: 1, kill: 0, rel: 0, told: 0, sa: [0, 0, 0, 0], ta: [0, 0], eF: 0, l3: 0, l4: 0 },
  c: [child(), child()],
  // foreign holder of the slot's name: 0 none, 1 borrowed (held before the flow asked), 3 new holder after our release, 2 or 4: hit
  fo: [0, p.borrowed ? 1 : 0],
});

// ---- the shared end procedure (terminateChild and the kernel's cleanup both use it)
// returns { done } | { next: [states] } ; an empty next means: wait
const end = (s, i, p) => {
  const c = s.c[i];
  if (p.plant === "F5" && c.rel && s.fo[i] === 3) {
    // resume by name: whoever holds the name now is asked
    const n = clone(s);
    n.fo[i] = 4;
    return { next: [n] };
  }
  if (p.plant === "F3" ? c.life === 2 || c.rel : c.rel) return { done: true };
  const out = [];
  if (!c.rcpt) {
    const n = clone(s);
    n.c[i].rcpt = 1;
    return { next: [n] };
  }
  if (!c.asked) {
    const n = clone(s);
    n.c[i].asked = 1;
    n.c[i].e = 0;
    return { next: [n] };
  }
  const due = p.plant === "F7b" ? s.f.eF >= S : c.e >= S;
  if (c.life === 1 && !c.kill && due && p.plant !== "F7a") {
    const n = clone(s);
    n.c[i].kill = 1;
    out.push(n);
  }
  return { next: out };
};

// ---- the flow's own step: Process.startChildren, replayed from its journal
const flowStep = (s, p) => {
  if (s.f.life !== 1) return [];
  const slots = p.mode === "fail3" ? [0, 1, 2, 3] : [0, 1];
  const acquired = [];
  let broke = false;
  for (const i of slots) {
    if (s.f.sa[i] === 0) return start(s, i, p);
    if (s.f.sa[i] !== 1) {
      if (p.plant === "F0") continue;
      broke = true;
      break;
    }
    acquired.push(i);
  }
  const finish = () => {
    const n = clone(s);
    n.f.life = 2;
    return [n];
  };
  if (!broke && p.plant !== "F0") return finish(); // all started: the flow may end for good at any time
  for (const i of acquired.toReversed()) {
    if (i > 1 || s.f.ta[i]) continue;
    const r = end(s, i, p);
    if (r.done) {
      const n = clone(s);
      n.f.ta[i] = 1;
      return [n];
    }
    return r.next;
  }
  return finish();
};

const start = (s, i, p) => {
  const n = clone(s);
  if (i === 2) {
    if (!s.f.l3) n.f.l3 = 1;
    else n.f.sa[2] = 2; // claimed, init failed, answered not_started and released by its own object
    return [n];
  }
  if (i === 3) {
    if (!s.f.l4) n.f.l4 = 1;
    else n.f.sa[3] = 1;
    return [n];
  }
  const c = s.c[i];
  if (!c.listed) {
    n.c[i].listed = 1;
    return [n];
  }
  if (c.notStarted) {
    n.f.sa[i] = 2;
    return [n];
  }
  if (c.claim === 0) {
    if (s.fo[i] === 1) {
      n.c[i].claim = 4;
      return [n];
    }
    const lost = clone(s);
    lost.c[i].claim = 1;
    n.c[i].claim = 2;
    return [n, lost];
  }
  if (c.claim === 1) {
    n.c[i].claim = 2; // the retry reads the saved receipt and claims the same id
    return [n];
  }
  if (c.claim === 4 || c.claim === 3) {
    n.f.sa[i] = 2;
    return [n];
  }
  if (c.life === 0 && !c.rel) {
    if (c.told) return [];
    n.c[i].told = 1;
    return [n];
  }
  n.f.sa[i] = 1;
  return [n];
};

// ---- the kernel's cleanup in the flow's own object, once the flow's life has ended for good
const cleanup = (s, p) => {
  if (s.f.life !== 2 || s.f.rel) return [];
  const order = p.plant === "F1" ? [0, 1] : [1, 0];
  for (const i of order) {
    const c = s.c[i];
    if (!c.listed || c.rel) continue;
    if (c.claim === 3 || c.claim === 4) continue;
    if (c.boots === 0 || (p.plant === "F2" && s.f.sa[i] === 0 && !c.notStarted)) {
      // no `started` fact for this id at the head read
      if (c.claim === 0 || c.claim === 1) {
        if (p.plant === "F4" && s.fo[i] === 1) {
          const n = clone(s);
          n.fo[i] = 2;
          return [n];
        }
        if (p.plant === "F6") continue;
        const n = clone(s);
        n.c[i].claim = 3;
        n.c[i].notStarted = 1;
        return [n];
      }
      // holds the name, never started: refuse it at the head read, then release it
      const n = clone(s);
      if (!c.notStarted) n.c[i].notStarted = 1;
      else n.c[i].rel = 1;
      return [n];
    }
    const r = end(s, i, p);
    if (r.done) continue;
    return r.next;
  }
  const n = clone(s);
  n.f.rel = 1;
  return [n];
};

// ---- a child's own object
const childStep = (s, i, p) => {
  const c = s.c[i];
  const out = [];
  if (c.rel) return out;
  if (c.told && c.claim === 2 && c.life === 0 && !c.notStarted) {
    const n = clone(s);
    n.c[i].life = 1;
    n.c[i].boots += 1;
    out.push(n);
  }
  if (c.told && c.claim === 2 && c.life === 0 && c.notStarted) {
    const n = clone(s);
    n.c[i].rel = 1; // its own object finds the refusal and releases
    out.push(n);
  }
  if (c.life === 1 && (c.kill || (c.asked && p.trap[i] !== 2))) {
    const n = clone(s);
    n.c[i].life = 2;
    out.push(n);
  }
  if (c.life === 2) {
    const n = clone(s);
    n.c[i].rel = 1;
    out.push(n);
  }
  return out;
};

// ---- everything the search may do that no actor chose
const adversary = (s, p) => {
  const out = [];
  if (s.f.life === 1 && !s.f.kill) {
    const n = clone(s);
    n.f.kill = 1;
    out.push(n);
  }
  if (s.f.life === 1 && s.f.kill) {
    const n = clone(s);
    n.f.life = 2; // the flow's object sees the kill at its next wake
    out.push(n);
  }
  // time passes: every running clock moves one tick
  const runs = (c) => c.asked && !c.rel && c.e < S;
  if (s.c.some(runs) || (s.f.life === 2 && !s.f.rel && s.f.eF < S)) {
    const n = clone(s);
    for (const c of n.c) if (runs(c)) c.e += 1;
    if (n.f.life === 2 && !n.f.rel && n.f.eF < S) n.f.eF += 1;
    out.push(n);
  }
  for (const i of [0, 1]) {
    const c = s.c[i];
    // the append sent before a cut wake lands late, if the stream head has not moved since
    if (c.claim === 1) {
      const n = clone(s);
      n.c[i].claim = 2;
      out.push(n);
    }
    // someone else claims the freed name
    if (p.reuse && c.rel && s.fo[i] === 0) {
      const n = clone(s);
      n.fo[i] = 3;
      out.push(n);
    }
  }
  return out;
};

const settled = (c) => !c.listed || c.rel || c.claim === 3 || c.claim === 4;
// what a reader of the Ledger can see: this id holds the name and is not released
const holds = (c) => c.claim === 2 && !c.rel;

// each property: (prev, next) => undefined | reason
const properties = {
  P0: (a, b) => (b.f.l4 ? "a start was asked for after an earlier start failed" : undefined),
  P1: (a, b) => {
    const touched = (c) => c.asked || c.notStarted || c.rel;
    if (!touched(a.c[0]) && touched(b.c[0]) && holds(b.c[1]) && (b.f.life === 2 || b.f.sa[1] === 1))
      return "the first child was stopped while the second still held its name";
    return undefined;
  },
  P2: (a, b) => {
    for (const c of b.c) {
      if (c.boots > 1) return "one start request booted twice";
      if (c.boots && c.notStarted) return "one start request has two answers: started and not_started";
    }
    return undefined;
  },
  P3: (a, b) => {
    for (const i of [0, 1]) {
      if (b.f.ta[i] && !b.c[i].rel) return "terminateChild answered before the child's released";
      if (b.c[i].rel && b.c[i].life === 1) return "a child is released while its life is live";
    }
    if (!a.f.rel && b.f.rel && b.c.some(holds)) return "the flow is released while a child it started still holds its name";
    return undefined;
  },
  P4: (a, b) => (b.fo.includes(2) ? "a borrowed service was asked to stop" : undefined),
  P5: (a, b) => (b.fo.includes(4) ? "a new holder of an old child name was asked to stop" : undefined),
  P6: (a, b) =>
    a.f.rel && key({ ...a.c, fo: 0 }) !== key({ ...b.c, fo: 0 })
      ? "a child's facts changed after the flow's released"
      : undefined,
  P8: (a, b) => {
    if (b.f.told > 1) return "the flow's ended was told twice";
    if (b.f.told > a.f.told && b.c.some(holds)) return "the flow's ended was told while a child it started still held its name";
    return undefined;
  },
  P7: (a, b) => {
    for (const i of [0, 1])
      if (!a.c[i].kill && b.c[i].kill && !(b.c[i].asked && b.c[i].e >= S))
        return "a child was killed before its shutdown time ran out";
    return undefined;
  },
};

const goal = (s) => s.f.rel && s.c.every(settled);

// What a reader is told: the flow's "ended" is read at its released row. Plant F8 reads it at its exited row.
const told = (s, p) => (pair) => {
  const n = pair[1];
  if (p.plant === "F8" ? s.f.life === 1 && n.f.life === 2 : !s.f.rel && n.f.rel) n.f.told += 1;
  return pair;
};
const successors = (s, p) =>
  [
    ...flowStep(s, p).map((n) => ["flow", n]),
    ...cleanup(s, p).map((n) => ["kernel", n]),
    ...childStep(s, 0, p).map((n) => ["child0", n]),
    ...childStep(s, 1, p).map((n) => ["child1", n]),
    ...adversary(s, p).map((n) => ["world", n]),
  ].map(told(s, p));

const describe = (a, b) => {
  const d = [];
  const walk = (x, y, path) => {
    for (const k of Object.keys(y)) {
      if (typeof y[k] === "object") walk(x[k], y[k], path + k + ".");
      else if (x[k] !== y[k]) d.push(path + k + "=" + y[k]);
    }
  };
  walk(a, b, "");
  return d.join(",");
};

const explore = (p) => {
  const first = initial(p);
  const seen = new Map([[key(first), { prev: undefined, how: "start", state: first }]]);
  const queue = [first];
  const edges = new Map();
  let transitions = 0;
  let violation;
  while (queue.length && !violation) {
    const s = queue.shift();
    const k = key(s);
    const next = successors(s, p);
    edges.set(k, next.map(([, n]) => key(n)));
    for (const [who, n] of next) {
      transitions += 1;
      for (const [name, check] of Object.entries(properties)) {
        const why = check(s, n);
        if (why && !violation) violation = { name, why, from: k, who, to: n };
      }
      const nk = key(n);
      if (!seen.has(nk)) {
        seen.set(nk, { prev: k, how: who + ": " + describe(s, n), state: n });
        queue.push(n);
      }
    }
  }
  let trace;
  if (violation) {
    trace = [violation.who + ": " + describe(JSON.parse(violation.from), violation.to)];
    for (let k = violation.from; seen.get(k).prev !== undefined; k = seen.get(k).prev)
      trace.unshift(seen.get(k).how);
  }
  // L1: from every reachable state the shutdown can still finish
  let stuck;
  if (!violation) {
    const can = new Set([...seen.keys()].filter((k) => goal(seen.get(k).state)));
    const back = new Map();
    for (const [k, outs] of edges) for (const o of outs) back.set(o, [...(back.get(o) ?? []), k]);
    const work = [...can];
    while (work.length) for (const b of back.get(work.pop()) ?? []) if (!can.has(b)) (can.add(b), work.push(b));
    // only states where the flow has ended for good, or is unwinding, owe a finish: every state does here
    const lost = [...seen.keys()].find((k) => !can.has(k));
    if (lost) {
      stuck = [];
      for (let k = lost; seen.get(k).prev !== undefined; k = seen.get(k).prev) stuck.unshift(seen.get(k).how);
    }
  }
  const cover = {};
  const mark = (name, test) => {
    cover[name] = [...seen.values()].filter((v) => test(v.state)).length;
  };
  mark("finished", goal);
  mark("kill written", (s) => s.c.some((c) => c.kill));
  mark("never-claimed start refused", (s) => s.c.some((c) => c.claim === 3));
  mark("claimed, unstarted child refused", (s) => s.c.some((c) => c.claim === 2 && c.notStarted));
  mark("late claim landed after the flow ended", (s) => s.f.life === 2 && s.c.some((c) => c.claim === 2 && !c.told));
  mark("new holder present", (s) => s.fo.includes(3));
  mark("flow killed while unwinding", (s) => s.f.life === 2 && s.f.sa.includes(2) && s.c.some((c) => c.asked && !c.rel));
  mark("unwind answered by the flow's own step", (s) => s.f.ta.includes(1));
  return { states: seen.size, transitions, violation, trace, stuck, cover };
};

const traps = [0, 1, 2];
const configs = [];
for (const mode of ["fail3", "allok"])
  for (const t0 of traps)
    for (const t1 of traps)
      for (const borrowed of [false, true])
        for (const reuse of [false, true]) configs.push({ mode, trap: [t0, t1], borrowed, reuse });

const run = (plant) => {
  let states = 0;
  let transitions = 0;
  let first;
  const failed = new Map();
  const cover = {};
  for (const c of configs) {
    const r = explore({ ...c, plant });
    states += r.states;
    transitions += r.transitions;
    for (const [k, v] of Object.entries(r.cover)) cover[k] = (cover[k] ?? 0) + v;
    if (r.violation || r.stuck) {
      const name = r.violation ? r.violation.name : "L1";
      failed.set(name, (failed.get(name) ?? 0) + 1);
      if (!first || (r.trace ?? r.stuck).length < (first.trace ?? first.stuck).length) first = { config: c, ...r };
    }
  }
  return { states, transitions, first, failed, cover };
};

const show = (plant) => {
  const r = run(plant);
  const head = (plant ?? "no plant").padEnd(8) + " states " + r.states + " transitions " + r.transitions;
  if (!r.first) {
    console.log(head + "  every property holds, and every state can still finish");
    if (!plant) console.log("    states reached, by case: " + JSON.stringify(r.cover));
    return;
  }
  const f = r.first;
  console.log(
    head +
      "  failing configs by property " + JSON.stringify([...r.failed]) + "  SHORTEST " +
      (f.violation ? f.violation.name + ": " + f.violation.why : "L1: a state that can never finish") +
      "  in " +
      JSON.stringify(f.config),
  );
  console.log("    trace: " + (f.trace ?? f.stuck).join(" | "));
};

console.log("configs " + configs.length + ", shutdown time " + S + " ticks");
for (const plant of [undefined, "F0", "F1", "F2", "F3", "F4", "F5", "F6", "F7a", "F7b", "F8"]) show(plant);
