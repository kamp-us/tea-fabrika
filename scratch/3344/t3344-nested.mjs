// Scratch model for ticket 3344, the nested tree: an outer flow O, one child flow I, and I's two steps a then b.
// Same rules as t3344-model.mjs: every actor is a function of saved facts, and each move writes at most one fact.
// The world may kill O at any point, also while I is unwinding. A reader is told a flow "ended" at its released row.

const S = Number(process.env.SHUTDOWN_TICKS ?? 2);
const clone = (s) => JSON.parse(JSON.stringify(s));
const key = (s) => JSON.stringify(s);
// st: 0 not asked for, 1 on the parent's list, 2 claimed, 3 started. life: 0 none, 1 live, 2 its own run has ended (`exited`).
const proc = () => ({ st: 0, life: 0, rel: 0, ref: 0, rcpt: 0, asked: 0, e: 0, kill: 0, told: 0 });
const initial = () => ({ o: { life: 1, kill: 0, rel: 0, stop: 0, told: 0 }, i: proc(), a: proc(), b: proc() });

const settled = (x) => x.st === 0 || x.rel || (x.ref && x.st === 1);
const holds = (x) => x.st >= 2 && !x.rel;
const KIDS = { o: ["i"], i: ["a", "b"] };
const PARENT = { i: "o", a: "i", b: "i" };

// what the reader is told: a flow at its released row, a step at its exited row
const tell = (n, name, p, at) => {
  const flow = name === "o" || name === "i";
  const when = flow ? (p.plant === "N-told" ? "exited" : "released") : "exited";
  if (at === when) n[name].told += 1;
};
const setLife2 = (n, name, p) => ((n[name].life = 2), tell(n, name, p, "exited"));
const setRel = (n, name, p) => ((n[name].rel = 1), tell(n, name, p, "released"));

// the shared end procedure: receipt, stopping:<id>, then the kill at the saved time
const end = (s, name, p) => {
  const x = s[name];
  if (p.plant === "N-early" ? x.rel || x.life === 2 : x.rel) return { done: true };
  const n = clone(s);
  if (!x.rcpt) return ((n[name].rcpt = 1), { next: [n] });
  if (!x.asked) return ((n[name].asked = 1), (n[name].e = 0), { next: [n] });
  const parent = s[PARENT[name]];
  const due = p.plant === "N-time" && parent.asked ? parent.e >= S : x.e >= S;
  const alive = p.plant === "N-dead" ? true : x.life === 1;
  if (alive && !x.kill && due && p.plant !== "N-nokill") return ((n[name].kill = 1), { next: [n] });
  return { next: [] };
};

// the kernel's cleanup in a flow's own object, once that flow's own run has ended for good
const cleanup = (s, flow, p) => {
  const f = s[flow];
  if (f.life !== 2 || f.rel) return [];
  if (p.plant === "N-skip" && f.kill) {
    const n = clone(s);
    setRel(n, flow, p);
    return [n];
  }
  const order = p.plant === "N-order" ? KIDS[flow] : KIDS[flow].toReversed();
  for (const name of order) {
    const x = s[name];
    if (settled(x)) continue;
    const n = clone(s);
    if (x.st === 1) return ((n[name].ref = 1), [n]);
    if (x.st === 2) {
      if (!x.ref) n[name].ref = 1;
      else setRel(n, name, p);
      return [n];
    }
    const r = end(s, name, p);
    if (r.done) continue;
    return r.next;
  }
  const n = clone(s);
  setRel(n, flow, p);
  return [n];
};

// a flow's own step while it is live: start its children one at a time
const starts = (s, flow) => {
  if (s[flow].life !== 1) return [];
  for (const name of KIDS[flow]) {
    const x = s[name];
    if (x.st === 3) continue;
    if (x.st === 0 || x.st === 1) {
      if (x.ref) return [];
      const n = clone(s);
      n[name].st += 1;
      return [n];
    }
    return []; // claimed: wait for its own object
  }
  return [];
};

// a process's own object
const own = (s, name, p) => {
  const x = s[name];
  const out = [];
  if (x.rel) return out;
  if (x.st === 2 && !x.ref) {
    const n = clone(s);
    n[name].st = 3;
    n[name].life = 1;
    out.push(n);
  }
  if (x.st === 2 && x.ref) {
    const n = clone(s);
    setRel(n, name, p);
    out.push(n);
  }
  if (x.life === 1 && (x.kill || (x.asked && p.trap[name] !== 2))) {
    const n = clone(s);
    setLife2(n, name, p);
    out.push(n);
  }
  if (name === "i") {
    out.push(...starts(s, "i"), ...cleanup(s, "i", p));
    if (x.life === 1 && s.a.st === 3 && s.b.st === 3) {
      const n = clone(s);
      setLife2(n, "i", p); // the inner flow ends on its own: done! or stopped!
      out.push(n);
    }
  } else if (x.life === 2) {
    const n = clone(s);
    setRel(n, name, p);
    out.push(n);
  }
  return out;
};

const outer = (s, p) => {
  const out = [...starts(s, "o"), ...cleanup(s, "o", p)];
  if (s.o.life === 1 && s.i.st === 3) {
    // the outer flow's own step stops the inner flow by id, and may be killed in the middle
    if (!s.o.stop) {
      const n = clone(s);
      n.o.stop = 1;
      out.push(n);
    } else {
      const r = end(s, "i", p);
      if (!r.done) out.push(...r.next);
    }
  }
  return out;
};

const world = (s) => {
  const out = [];
  if (s.o.life === 1) {
    const n = clone(s);
    if (!s.o.kill) n.o.kill = 1;
    else n.o.life = 2; // told below
    out.push(n);
    if (s.i.st === 3) {
      const m = clone(s);
      m.o.life = 2; // the outer flow ends on its own
      out.push(m);
    }
  }
  const runs = (x) => x.asked && !x.rel && x.e < S;
  if ([s.i, s.a, s.b].some(runs)) {
    const n = clone(s);
    for (const k of ["i", "a", "b"]) if (runs(n[k])) n[k].e += 1;
    out.push(n);
  }
  return out;
};

const properties = {
  N1: (x, y) => {
    const touched = (c) => c.asked || c.ref || c.rel;
    return !touched(x.a) && touched(y.a) && holds(y.b) ? "step a was stopped while step b still held its name" : undefined;
  },
  N2: (x, y) => {
    if (!x.i.rel && y.i.rel && (holds(y.a) || holds(y.b))) return "the inner flow is released while a step it started holds its name";
    if (!x.o.rel && y.o.rel && holds(y.i)) return "the outer flow is released while the inner flow holds its name";
    for (const k of ["i", "a", "b"]) if (y[k].rel && y[k].life === 1) return k + " is released while its life is live";
    return undefined;
  },
  N3: (x, y) => {
    if (y.i.told > x.i.told && (holds(y.a) || holds(y.b))) return "the inner flow's ended was told while one of its steps still held its name";
    if (y.o.told > x.o.told && (holds(y.i) || holds(y.a) || holds(y.b))) return "the outer flow's ended was told while something under it still held its name";
    for (const k of ["o", "i", "a", "b"]) if (y[k].told > 1) return k + "'s ended was told twice";
    return undefined;
  },
  N4: (x, y) => {
    for (const k of ["i", "a", "b"])
      if (!x[k].kill && y[k].kill && !(y[k].asked && y[k].e >= S)) return k + " was killed before its own shutdown time ran out";
    return undefined;
  },
  N5: (x, y) => {
    for (const k of ["i", "a", "b"]) if (!x[k].kill && y[k].kill && x[k].life !== 1) return k + " got a kill after its own run had ended";
    return undefined;
  },
  N6: (x, y) => (x.o.rel && key({ i: x.i, a: x.a, b: x.b }) !== key({ i: y.i, a: y.a, b: y.b }) ? "a fact changed under the outer flow after its released" : undefined),
};
const goal = (s) => s.o.rel && settled(s.i) && settled(s.a) && settled(s.b);

const successors = (s, p) => {
  const w = world(s).map((n) => {
    if (s.o.life === 1 && n.o.life === 2) tell(n, "o", p, "exited");
    return ["world", n];
  });
  return [...outer(s, p).map((n) => ["outer", n]), ...["i", "a", "b"].flatMap((k) => own(s, k, p).map((n) => [k, n])), ...w];
};
const describe = (a, b) => {
  const d = [];
  for (const k of Object.keys(b)) for (const f of Object.keys(b[k])) if (a[k][f] !== b[k][f]) d.push(k + "." + f + "=" + b[k][f]);
  return d.join(",");
};

const explore = (p) => {
  const first = initial();
  const seen = new Map([[key(first), { prev: undefined, how: "start", state: first }]]);
  const queue = [first];
  const edges = new Map();
  let moves = 0;
  let violation;
  while (queue.length && !violation) {
    const s = queue.shift();
    const k = key(s);
    const next = successors(s, p);
    edges.set(k, next.map(([, n]) => key(n)));
    for (const [who, n] of next) {
      moves += 1;
      for (const [name, check] of Object.entries(properties)) {
        const why = check(s, n);
        if (why && !violation) violation = { name, why, from: k, who, to: n };
      }
      const nk = key(n);
      if (!seen.has(nk)) (seen.set(nk, { prev: k, how: who + ": " + describe(s, n), state: n }), queue.push(n));
    }
  }
  let trace;
  if (violation) {
    trace = [violation.who + ": " + describe(JSON.parse(violation.from), violation.to)];
    for (let k = violation.from; seen.get(k).prev !== undefined; k = seen.get(k).prev) trace.unshift(seen.get(k).how);
  }
  let stuck;
  if (!violation) {
    const can = new Set([...seen.keys()].filter((k) => goal(seen.get(k).state)));
    const back = new Map();
    for (const [k, outs] of edges) for (const o of outs) back.set(o, [...(back.get(o) ?? []), k]);
    const work = [...can];
    while (work.length) for (const b of back.get(work.pop()) ?? []) if (!can.has(b)) (can.add(b), work.push(b));
    const lost = [...seen.keys()].find((k) => !can.has(k));
    if (lost) {
      stuck = [];
      for (let k = lost; seen.get(k).prev !== undefined; k = seen.get(k).prev) stuck.unshift(seen.get(k).how);
    }
  }
  const count = (test) => [...seen.values()].filter((v) => test(v.state)).length;
  const cover = {
    "outer gone while the inner flow is unwinding": count((s) => s.o.life === 2 && s.i.life === 2 && !s.i.rel && (holds(s.a) || holds(s.b))),
    "outer killed while its own step was stopping the inner flow": count((s) => s.o.life === 2 && s.o.kill && s.o.stop && !s.i.rel),
    "inner flow killed by the outer cleanup": count((s) => s.i.kill),
    "inner flow ended, waited for past its time, not killed": count((s) => s.i.life === 2 && !s.i.rel && s.i.asked && s.i.e >= S && !s.i.kill),
    "a step killed under a killed inner flow": count((s) => s.i.kill && (s.a.kill || s.b.kill)),
    "outer gone before the inner flow started": count((s) => s.o.life === 2 && s.i.st < 3 && s.i.st > 0),
    "inner flow gone with a step not started": count((s) => s.i.life === 2 && (s.a.ref || s.b.ref)),
    finished: count(goal),
  };
  return { states: seen.size, moves, violation, trace, stuck, cover };
};

const configs = [];
for (const ti of [0, 2]) for (const ta of [0, 2]) for (const tb of [0, 2]) configs.push({ trap: { i: ti, a: ta, b: tb } });
const show = (plant) => {
  let states = 0, moves = 0, first;
  const failed = new Map(), cover = {};
  for (const c of configs) {
    const r = explore({ ...c, plant });
    states += r.states;
    moves += r.moves;
    for (const [k, v] of Object.entries(r.cover)) cover[k] = (cover[k] ?? 0) + v;
    if (r.violation || r.stuck) {
      const name = r.violation ? r.violation.name : "L1";
      failed.set(name, (failed.get(name) ?? 0) + 1);
      if (!first || (r.trace ?? r.stuck).length < (first.trace ?? first.stuck).length) first = { config: c, ...r };
    }
  }
  const head = (plant ?? "no plant").padEnd(9) + " states " + states + " moves " + moves;
  if (!first) {
    console.log(head + "  every property holds, and every state can still finish");
    if (!plant) console.log("    states reached, by case: " + JSON.stringify(cover));
    return;
  }
  console.log(head + "  failing settings by property " + JSON.stringify([...failed]) + "  SHORTEST " + (first.violation ? first.violation.name + ": " + first.violation.why : "L1: a state that can never finish") + "  in " + JSON.stringify(first.config));
  console.log("    trace: " + (first.trace ?? first.stuck).join(" | "));
};
console.log("nested tree, settings " + configs.length + ", shutdown time " + S + " ticks");
for (const plant of [undefined, "N-order", "N-early", "N-skip", "N-told", "N-time", "N-dead", "N-nokill"]) show(plant);
