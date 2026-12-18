import assert from "node:assert/strict";

// A small interpreter for the two tested paths. Only one-shot calls followed by
// an ending and then a send/stop in the caller are supported. No program names
// or sources of data are special to this interpreter.
import type { Compiled } from "../compile.ts";
type Values = Readonly<Record<string, unknown>>;

export function complete(child: Compiled, call: string, reply: string, fields: Values) {
  const route = child.data.edges.find((e) => e.from === call && e.event === reply);
  assert.ok(route && route.target._tag === "end", "unhandled reply");
  const outcome = route.target.ending;
  if (outcome === "stopped") return { outcome, why: fields.why };
  const saved: Record<string, unknown> = {};
  for (const name of child.data.outputs) {
    assert.ok(Object.hasOwn(fields, name), "missing output " + name);
    saved[name] = fields[name];
  }
  return { outcome, ...saved };
}

export function forward(parent: Compiled, childName: string, result: Values) {
  const route = parent.data.edges.find((e) => e.from === childName && e.event === result.outcome);
  assert.ok(route, "unhandled child result");
  const target = route.target;
  if (target._tag === "end") return { ending: target.ending, why: result.why };
  assert.equal(target._tag, "send");
  const payload: Record<string, unknown> = {};
  for (const [key, from] of Object.entries(target.take)) {
    assert.ok(Object.hasOwn(result, from), "caller needs " + from);
    payload[key] = result[from];
  }
  return { to: target.to, input: target.input, payload };
}

export class Root {
  private readonly lines = new Set<string>();
  private readonly running = new Map<string, string>();
  private next = 0;
  readonly starts: { name: string; id: string }[] = [];
  configure(name: string) {
    this.lines.add(name);
  }
  stop(name: string) {
    this.running.delete(name);
  }
  start(flow: Compiled) {
    assert.ok(!flow.visible.invalid);
    const needed = flow.visible.needs ?? [];
    for (const name of needed) if (!this.lines.has(name)) throw Error("no start line for @" + name);
    const bound = new Map<string, string>();
    for (const name of needed) {
      let id = this.running.get(name);
      if (!id) {
        id = name + "-" + ++this.next;
        this.starts.push({ name, id });
        this.running.set(name, id);
      }
      bound.set(name, id);
    }
    return bound;
  }
}
