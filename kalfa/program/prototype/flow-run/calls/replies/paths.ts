// Throwaway check limited to a single path per reply, like the builder in this folder.
// A caller asking for evidence must get a complete path, or get an error.
import { lookup } from "../../declare.ts";
import type { compileEndings } from "../endings/compile.ts";
import type { Stages } from "./stages.ts";

export type Script = ReturnType<typeof compileEndings>;

export function pathsFrom(script: Script, inputName: string, stages: Stages) {
  if (script.visible.invalid) throw Error("invalid script");
  const source = script.data.inputs.find((input) => input.name === inputName);
  if (!source) throw Error("no public input " + inputName);
  const paths: { event: string; hops: string[] }[] = [];
  const active = new Set<string>();

  function follow(to: string, input: string, hops: string[]) {
    const step = script.data.steps.find((step) => step.name === to);
    const stage = step && lookup(stages, step.program);
    const at = to + "." + input;
    if (active.has(at)) throw Error("cycle requires a separate proof at " + at);
    if (!stage || !lookup(stage.inputs, input)) throw Error("unknown input " + at);
    const answers = lookup(stage.answers, input);
    if (!answers?.length) throw Error("no reply promise at " + at);
    active.add(at);
    for (const event of answers) {
      if (!lookup(stage.events, event)) throw Error("unknown reply at " + at);
      const routes = script.data.edges.filter((edge) => edge.from === to && edge.event === event);
      const route = routes[0];
      if (routes.length !== 1 || !route || route.cap)
        throw Error("need one uncapped route at " + at + " for " + event);
      const next = [...hops, at + " → " + event];
      const target = route.target;
      if (target._tag === "send") follow(target.to, target.input, next);
      else if (target._tag === "emit" && !target.final)
        paths.push({ event: target.event, hops: next });
      else throw Error("no ordinary reply at " + at + " for " + event);
    }
    active.delete(at);
  }
  follow(source.to, source.input, []);
  return paths;
}
