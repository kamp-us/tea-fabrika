// Throwaway model. Can a runner tell which actor a native step was given?
// Run from here with node --test bindings.cases.mjs. All data and actors are in memory.
import { isDeepStrictEqual } from "node:util";

// Fixture only. We assume decoded JSON records with exactly the listed primitive
// fields. This tests neither general schema compatibility nor continuing events.
function matches(shape, operation, fields) {
  return (
    shape.operation === operation &&
    fields !== null &&
    typeof fields === "object" &&
    !Array.isArray(fields) &&
    Object.keys(fields).length === Object.keys(shape.fields).length &&
    Object.entries(shape.fields).every(
      ([key, type]) => Object.hasOwn(fields, key) && typeof fields[key] === type,
    )
  );
}

// Walk normalized calls downwards. Only explicit supplies enter a child's scope.
// For this experiment each leaf declares one operation per use. A receiver can
// offer several shapes. The keys in actors are stable ids from prior lookup.
export function resolve(actors, project, root) {
  function visit(call, inherited) {
    const bindings = { ...inherited, ...call.supply };
    if (call.children) return call.children.flatMap((child) => visit(child, bindings));
    if (!call.uses) throw Error("missing requirements");
    const routes = new Map();
    for (const [use, shape] of Object.entries(call.uses)) {
      const target = bindings[use];
      if (!actors.get(target)?.some((input) => isDeepStrictEqual(input, shape))) {
        throw Error(`cannot supply ${use}.${shape.operation}`);
      }
      routes.set(use, { target, shape });
    }
    return [routes];
  }
  return visit(root, project);
}

// Only the runner can read an addressed line, open a step and choose which step
// is running. Native code sees its references and proposes a packet. Object
// identity stands in for the runner's records, with no persistence or isolation.
export function runner(actors, may) {
  const lines = new WeakMap();
  const steps = new WeakMap();

  // Hypothesis for a direct typed input. Keep the entire checked command and
  // give it to one invocation. This model has no parser or retry handling.
  function read(target, operation, fields) {
    if (!actors.get(target)?.some((shape) => matches(shape, operation, fields))) {
      throw Error("invalid typed input");
    }
    const input = { target, operation, fields };
    lines.set(input, structuredClone(input));
    return input;
  }

  function open(plan, senders, input) {
    const routes = new Map();
    function issue(route) {
      const ref = Object.freeze({});
      routes.set(ref, route);
      return ref;
    }
    const uses = Object.fromEntries([...plan].map(([use, route]) => [use, issue(route)]));
    const recipient = lines.has(input) ? issue(lines.get(input)) : undefined;
    lines.delete(input);
    const step = { uses, recipient };
    steps.set(step, { routes, senders: [...senders] });
    return step;
  }

  // All three checks include the receiver's actual inputs and every sender.
  // The proposed target makes mismatches visible. A runner could derive it
  // from the reference alone. No packet supplies the current step or senders.
  function compare(step, { via, target, operation, fields }) {
    const { routes, senders } = steps.get(step);
    const permission =
      actors.get(target)?.some((shape) => matches(shape, operation, fields)) === true &&
      senders.length > 0 &&
      senders.every((sender) => may(sender, target, operation));
    const listed = permission && [...routes.values()].some((route) => route.target === target);
    const route = routes.get(via);
    const bound =
      permission &&
      route?.target === target &&
      (route.shape
        ? matches(route.shape, operation, fields)
        : route.operation === operation && isDeepStrictEqual(route.fields, fields));
    return { permission, listed, bound };
  }

  return { read, open, compare };
}
