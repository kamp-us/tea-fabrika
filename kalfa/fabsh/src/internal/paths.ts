import type { Process, Program } from "@kalfa/program";
import { Result, Schema, SchemaAST } from "effect";

import { Target, type Range, type SourceHandle, type Start, type Text } from "../Syntax.ts";
import { limits, type Allowance, type Hop } from "./cycles.ts";
import { fault } from "./location.ts";
import { fits, invalid, overlap, routesFor, unreachable, type Route, type Send } from "./routes.ts";

interface Selection {
  readonly version: string;
  readonly registration: string;
  readonly declaration: Program.Declaration;
  readonly paths?: Paths;
}
interface Script {
  readonly handle: SourceHandle;
  readonly declaration: Program.Declaration;
  readonly slots: readonly (Selection & { readonly start: Start })[];
  readonly roles: readonly (Selection & { readonly alias: Text })[];
  readonly inputs: ReadonlyMap<string, Send>;
  readonly routes: readonly Route[];
}
type Path = readonly number[];
interface Question {
  readonly path: Path;
  readonly line: number;
  readonly otherwise: boolean;
  readonly answer: Send;
  readonly range: Range;
  readonly publicInputs: readonly [string, ...string[]];
  // Ordinary events emitted by the same occurrence can still end an enclosing caller.
  readonly emitted: readonly string[];
}
export interface Paths extends Script {
  readonly questions: readonly Question[];
}
interface Connection {
  readonly paths: Paths;
  readonly bindings?: ReadonlyMap<string, typeof Process.Id.Type>;
  readonly counts?: readonly {
    readonly path: Path;
    readonly line: number;
    readonly remaining: number;
  }[];
  readonly canAnswer?: (question: Question) => boolean;
}
interface Options extends Omit<Connection, "paths"> {
  readonly existing?: readonly Connection[];
}

// A derived declaration must travel with the checked file that produced it.
// Losing that evidence must never turn a script into an opaque native handler.
const scripts = new WeakMap<Program.Declaration, Paths>();
function sameChoice({ declaration, registration, version, paths }: Selection) {
  return (
    scripts.get(declaration) === paths &&
    (!paths ||
      (paths.declaration === declaration &&
        paths.handle.path === registration &&
        paths.handle.revision === version))
  );
}

function questionsOf(script: Script) {
  return Result.gen(function* () {
    const questions: Question[] = [];
    const expose = (
      slot: number,
      inputs: readonly string[],
      q: Omit<Question, "publicInputs" | "emitted">,
      siblings: readonly Route[],
    ) =>
      Result.gen(function* () {
        const [first, ...rest] = [...script.inputs]
          .filter(([, send]) => send.slot === slot && inputs.includes(send.input))
          .map(([name]) => name);
        if (!first)
          return yield* Result.fail(
            fault("question", "Expose the input that takes this answer.", q.range, {
              related: script.slots[slot] ? [script.slots[slot].start.range] : [],
            }),
          );
        const ending = siblings.find((r) => Target.guards.ending(r.target));
        if (ending && q.path.length) return yield* invalid(ending.target.range, [q.range]);
        const emitted = siblings.flatMap((r) =>
          Target.guards.event(r.target) ? [r.target.event.text] : [],
        );
        questions.push({ ...q, publicInputs: [first, ...rest], emitted });
      });
    for (const route of script.routes) {
      const { answer, line, otherwise, target } = route;
      if (!answer || unreachable(route)) continue;
      yield* expose(
        answer.slot,
        [answer.input],
        { path: [], line, otherwise, answer, range: target.range },
        script.routes.filter(
          (r) => r.source === route.source && r.event === route.event && overlap(r, route),
        ),
      );
    }
    for (const [slot, child] of script.slots.entries()) {
      for (const q of child.paths?.questions ?? []) {
        yield* expose(
          slot,
          q.publicInputs,
          { ...q, path: [slot, ...q.path] },
          script.routes.filter(
            (r) => r.source === slot && q.emitted.includes(r.event) && !unreachable(r),
          ),
        );
      }
    }
    return questions;
  });
}

const input = (key: string, name: string) => key + "/in/" + name;
const event = (key: string, name: string) => key + "/out/" + name;
const root = (index: number) => "script/" + index;
function expand(connection: Connection, index: number, hops: Hop[], caps: Allowance[]) {
  const { bindings, counts, canAnswer } = connection;
  const delegated = connection.paths.questions.filter((q) => canAnswer?.(q));
  const visit = (paths: Paths, path: Path, key: string) => {
    const ids: string[] = [];
    const question = (route: Route) =>
      !!route.answer &&
      !delegated.some(
        (q) =>
          q.line === route.line &&
          q.otherwise === route.otherwise &&
          q.path.join("/") === path.join("/"),
      );
    const add = (child: Selection, id: string, range: Range) => {
      ids.push(id);
      if (child.paths) visit(child.paths, [...path, ids.length - 1], id);
      else
        for (const name of Object.keys(child.declaration.inputs)) {
          for (const [out, schema] of Object.entries(child.declaration.events)) {
            hops.push({
              from: input(id, name),
              to: event(id, out),
              range,
              opaque: true,
              terminal: Schema.resolveAnnotations(schema)?.final === true,
            });
          }
        }
    };
    for (const [i, child] of paths.slots.entries()) add(child, key + "/" + i, child.start.range);
    for (const child of paths.roles) {
      const role = child.alias.text;
      const id = bindings?.get(role);
      const key = id ? "process/" + id : root(index) + "/role/" + role;
      const slot = ids.length;
      if (
        paths.routes.some(
          (r) => r.source === slot || r.send?.slot === slot || r.limit?.refill?.source === slot,
        )
      )
        add(child, key, child.alias.range);
      else ids.push(key);
    }
    for (const [name, send] of paths.inputs)
      hops.push({
        from: input(key, name),
        to: input(ids[send.slot]!, send.input),
        range: send.range,
      });
    const origin = (source: number, name: string) => event(ids[source]!, name);
    for (const r of paths.routes) {
      const { line, limit, source, target, otherwise, answer } = r;
      const from = origin(source, r.event);
      const to = r.send ?? answer;
      const destination = to
        ? input(ids[to.slot]!, to.input)
        : event(key, "event" in target ? target.event.text : "");
      const refill = limit?.refill;
      const sourceOfRefill = refill && origin(refill.source, refill.event);
      if (otherwise && sourceOfRefill === from) continue;
      let allowance: Allowance | undefined;
      if (limit && !otherwise) {
        const fallback = paths.routes.find((f) => f.line === line && f.otherwise)!;
        allowance = {
          source: from,
          path,
          line,
          range: r.range,
          ...(sourceOfRefill ? { refill: sourceOfRefill } : {}),
          count: limit.count,
          remaining:
            counts?.find((c) => c.line === line && c.path.join("/") === path.join("/"))
              ?.remaining ?? limit.count,
          stops: Target.guards.ending(fallback.target) || question(fallback),
          automatic: !!to && !question(r),
        };
        caps.push(allowance);
      }
      hops.push({
        from,
        to: destination,
        range: target.range,
        question: question(r),
        terminal:
          Target.guards.ending(target) ||
          (!!r.send &&
            paths.routes.some(
              (sibling) =>
                sibling.source === r.source &&
                sibling.event === r.event &&
                !sibling.limit &&
                Target.guards.ending(sibling.target),
            )),
        ...(allowance ? { allowance } : {}),
      });
    }
  };
  visit(connection.paths, [], root(index));
}

interface Outcome {
  readonly event: string;
  readonly final: boolean;
  readonly via: readonly Range[];
  readonly unverified: readonly Range[];
}

function carriesCommit(schema: Program.Declaration["events"][string]) {
  return routesFor(schema)?.every((fields) => {
    const commit = fields.get("commit");
    return (
      commit &&
      !SchemaAST.isOptional(commit.ast) &&
      SchemaAST.isString(SchemaAST.toType(commit.ast))
    );
  });
}

function outcomesOf(paths: Paths, hops: readonly Hop[]) {
  return Result.gen(function* () {
    const outcomes = new Map<string, readonly Outcome[]>();
    const { events, outputs } = paths.declaration;
    for (const [name, send] of paths.inputs) {
      const reached = new Map<string, { via: Range[]; unverified: Range[] }>([
        [input(root(0), name), { via: [], unverified: [] }],
      ]);
      const related: Range[] = [];
      for (const [from, prior] of reached) {
        for (const hop of hops) {
          if (
            hop.from !== from ||
            hop.question ||
            (hop.allowance?.remaining === 0 && !hop.allowance.refill)
          )
            continue;
          related.push(hop.range);
          if (!reached.has(hop.to))
            reached.set(hop.to, {
              via: [...prior.via, hop.range],
              unverified: hop.opaque ? [...prior.unverified, hop.range] : prior.unverified,
            });
        }
      }
      const possible = Object.keys(events).flatMap((out) => {
        const trace = reached.get(event(root(0), out));
        return trace ? [{ ...trace, event: out, final: Object.hasOwn(outputs, out) }] : [];
      });
      outcomes.set(name, possible);
      if (name !== "fix") continue;
      // A continuing builder owes an ordinary push. An enclosing flow can
      // consume that push and declare its own final answer instead.
      const builder = Object.hasOwn(events, "pushed") || !Object.keys(outputs).length;
      const results = Object.keys(outputs).filter((out) => carriesCommit(events[out]!));
      const success = builder
        ? fits(Schema.Struct({ notes: Schema.String }), send.schema) &&
          possible.some((o) => o.event === "pushed" && !o.final) &&
          carriesCommit(events.pushed!) &&
          !Object.hasOwn(outputs, "stuck")
        : possible.some((o) => o.final && (!results.length || results.includes(o.event)));
      if (!success)
        return yield* Result.fail(
          fault("fix", "This fix cannot reach its promised result.", send.range, { related }),
        );
    }
    return outcomes;
  });
}

/** Recheck the selected calls with the actual bindings, saved counts and answer policy. */
export function checkPaths(paths: Paths, options: Options = {}) {
  return Result.gen(function* () {
    const hops: Hop[] = [];
    const caps: Allowance[] = [];
    for (const [index, connection] of [
      { paths, ...options },
      ...(options.existing ?? []),
    ].entries())
      expand(connection, index, hops, caps);
    const worstCase = yield* limits(hops, caps);
    const outcomes = yield* outcomesOf(paths, hops);
    return { worstCase, outcomes, caps };
  });
}

export function inspectPaths(script: Script) {
  return Result.gen(function* () {
    for (const slot of script.slots) if (!sameChoice(slot)) return yield* invalid(slot.start.range);
    for (const role of script.roles) if (!sameChoice(role)) return yield* invalid(role.alias.range);
    const questions = yield* questionsOf(script);
    const paths = { ...script, questions };
    const checked = yield* checkPaths(paths);
    scripts.set(script.declaration, paths);
    return { paths, questions, ...checked };
  });
}
