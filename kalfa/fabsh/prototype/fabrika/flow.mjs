// Small synchronous interpreter. It uses checked declarations and a FIFO queue,
// not the production Ledger or runner. A native handler supplies outside evidence.
export function run(flow, args, invoke, options = {}) {
  const declarations = options.declarations ?? {};
  const messages = [...(options.messages ?? [])];
  const queue = [];
  const trace = options.trace ?? [];
  const frames = [];

  let turns = 0;
  let waiting = null;

  function fits(type, value) {
    switch (type) {
      case "text":
      case "string":
        return typeof value === "string";
      case "commit":
        return typeof value === "string" && value.length > 0;
      case "ticket":
        return Number.isSafeInteger(value) && value > 0;
      case "agent":
        return typeof value === "string" && /^@[^@\s]+$/.test(value);
      case "duration":
        return (
          typeof value === "string" &&
          /^\d+(?:\.\d+)?\s*(?:ms|sec|min|hours?|hrs?|days?|seconds?|minutes?)$/.test(value)
        );
      case "number":
        return typeof value === "number" && Number.isFinite(value);
      case "integer":
        return Number.isSafeInteger(value);
      case "boolean":
        return typeof value === "boolean";
      default:
        return value !== undefined && value !== null;
    }
  }

  function check(shape, data, place) {
    if (!shape) throw new Error(`${place}: undeclared input or event`);
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error(`${place}: expected fields`);
    for (const field of Object.keys(shape)) {
      if (!Object.hasOwn(data, field) || data[field] === undefined)
        throw new Error(`${place}: missing ${field}`);
      if (!fits(shape[field], data[field]))
        throw new Error(`${place}: invalid ${field} (${shape[field]})`);
    }
    for (const field of Object.keys(data)) {
      if (!Object.hasOwn(shape, field)) throw new Error(`${place}: unexpected ${field}`);
    }
  }

  function project(shape, mapping, data, place) {
    if (!shape) throw new Error(`${place}: undeclared destination`);
    const result = Object.fromEntries(
      Object.keys(shape).map((field) => [field, data[mapping ? mapping[field] : field]]),
    );
    check(shape, result, place);
    return result;
  }

  function values(raw, scope) {
    return Object.fromEntries(
      Object.entries(raw).map(([key, value]) => {
        if (typeof value === "string" && value.startsWith("$")) {
          const name = value.slice(1);
          if (!Object.hasOwn(scope, name)) throw new Error(`missing argument ${name}`);
          return [key, scope[name]];
        }
        return [key, value];
      }),
    );
  }

  function argumentsFor(script, provided) {
    const result = { ...provided };
    for (const [key, defaultValue] of Object.entries(script.defaults ?? {})) {
      if (Object.hasOwn(result, key)) continue;
      result[key] =
        typeof defaultValue === "string" && /^@[^.]+\.[^.]+$/.test(defaultValue)
          ? options.settings?.[defaultValue]
          : defaultValue;
    }
    check(script.args, result, `${script.name ?? "program"} arguments`);
    return result;
  }

  function makeFrame(script, supplied, parent = null, label = "", roles = {}) {
    const path = parent ? (parent.path ? `${parent.path}/${label}` : label) : "";
    const frame = {
      script,
      args: argumentsFor(script, supplied),
      parent,
      label,
      path,
      roles,
      steps: {},
      counts: {},
      ending: null,
      events: [],
    };
    frames.push(frame);
    // Register every actor before resolving bindings or invoking anything.
    for (const [alias, step] of Object.entries(script.steps)) {
      frame.steps[alias] = {
        owner: frame,
        alias,
        path: path ? `${path}/${alias}` : alias,
        name: step.name,
        args: values(step.args, frame.args),
        declaration: step.child ?? declarations[step.name],
        summon: step.summon,
        child: null,
        ended: false,
        sequence: 0,
      };
      if (!frame.steps[alias].declaration) throw new Error(`${step.name}: missing declaration`);
      if (!step.child)
        frame.steps[alias].args = argumentsFor(
          frame.steps[alias].declaration,
          frame.steps[alias].args,
        );
    }
    for (const [alias, step] of Object.entries(script.steps)) {
      const actor = frame.steps[alias];
      if (!step.child) {
        queue.push({ kind: "input", actor, input: "start", data: {} });
        continue;
      }
      const borrowed = { ...roles };
      for (const [role, target] of Object.entries(step.bindings ?? {})) {
        borrowed[role] = actorAt(frame, target);
      }
      actor.child = makeFrame(step.child, actor.args, frame, alias, borrowed);
    }
    return frame;
  }

  function actorAt(frame, alias) {
    const actor = frame.steps[alias] ?? frame.roles[alias];
    if (!actor) throw new Error(`${frame.script.name}: unknown actor ${alias}`);
    return actor;
  }

  function targetAt(frame, name) {
    const [alias, input] = name.split(".");
    return { actor: actorAt(frame, alias), input };
  }

  function closed(frame) {
    return frame.ending !== null || (frame.parent !== null && closed(frame.parent));
  }

  function deliver(actor, input, data, via) {
    if (closed(actor.owner) && !actor.summon) return;
    if (actor.ended) throw new Error(`${actor.path}: input to an ended step`);
    if (input !== "start") check(actor.declaration.inputs[input], data, `${actor.path}.${input}`);
    if (actor.child) {
      if (actor.child.ending) throw new Error(`${actor.path}: input to an ended step`);
      forward(actor.child, input, data, via);
      return;
    }
    const call = {
      name: actor.name,
      path: actor.path,
      args: actor.args,
      input,
      data,
      ...(via ? { via } : {}),
      id: [options.runId ?? "run", actor.path.replaceAll("/", "."), ++actor.sequence].join(":"),
    };
    let replies;
    try {
      replies = invoke(call);
    } catch (cause) {
      const error =
        cause instanceof Error ? cause : new Error(`${actor.path}.${input}: ${cause}`, { cause });
      error.trace = trace;
      error.pending = call;
      throw error;
    }
    for (const reply of replies == null ? [] : Array.isArray(replies) ? replies : [replies]) {
      if (!reply || typeof reply.event !== "string")
        throw new Error(`${actor.path}: malformed native event`);
      const body = reply.data ?? {};
      if (actor.ended) throw new Error(`${actor.path}: event after its final answer`);
      check(
        actor.declaration.events[reply.event] ?? actor.declaration.outputs?.[reply.event],
        body,
        `${actor.path}:${reply.event}`,
      );
      emit(actor, reply.event, body, call.id);
      if (Object.hasOwn(actor.declaration.outputs ?? {}, reply.event)) actor.ended = true;
    }
  }

  function emit(actor, event, data, receipt) {
    queue.push({
      kind: "event",
      receipt,
      frame: actor.owner,
      source: `${actor.alias}.${event}`,
      data,
    });
    for (const frame of frames) {
      for (const [role, target] of Object.entries(frame.roles)) {
        if (target === actor && Object.hasOwn(frame.script.roles, role)) {
          queue.push({ kind: "event", receipt, frame, source: `${role}.${event}`, data });
        }
      }
    }
  }

  function forward(frame, input, data, via) {
    check(frame.script.inputs[input], data, `${frame.script.name}.${input}`);
    const destination = frame.script.forwards[input];
    if (!destination) throw new Error(`${frame.script.name}: no forwarding path for ${input}`);
    queue.push({ kind: "input", ...targetAt(frame, destination), data, via });
  }

  function publicQuestionInputs(frame, destination) {
    const inputs = Object.keys(frame.script.forwards).filter(
      (input) => frame.script.forwards[input] === destination,
    );
    return frame.parent
      ? inputs.flatMap((input) => publicQuestionInputs(frame.parent, `${frame.label}.${input}`))
      : inputs;
  }

  function route(frame, source, data, receipt) {
    if (closed(frame)) return;
    for (const [key, edge] of Object.entries(frame.script.edges)) {
      if (edge.cap?.refill === source) frame.counts[key] = 0;
    }
    const edge = frame.script.edges[source];
    if (!edge) return;
    let target = edge.to;
    if (edge.cap) {
      const count = frame.counts[source] ?? 0;
      if (count >= edge.cap.count) target = edge.cap.otherwise;
      else frame.counts[source] = count + 1;
    }
    const via = { script: frame.script.name, line: edge.line, source, receipt };
    trace.push({
      ...via,
      data,
      target: target.name,
      kind: target.kind,
      ...(edge.cap ? { count: frame.counts[source] ?? 0 } : {}),
    });
    switch (target.kind) {
      case "send": {
        const { actor, input } = targetAt(frame, target.name);
        const body = project(
          actor.declaration.inputs[input],
          target.map,
          data,
          `${actor.path}.${input}`,
        );
        queue.push({ kind: "input", actor, input, data: body, via });
        break;
      }
      case "event":
      case "ending": {
        const shape = (target.kind === "ending" ? frame.script.outputs : frame.script.events)[
          target.name
        ];
        const body = project(shape, target.map, data, `${frame.script.name}:${target.name}`);
        const result = { event: target.name, data: body };
        if (target.kind === "ending") frame.ending = result;
        else frame.events.push(result);
        if (frame.parent) emit(frame.parent.steps[frame.label], target.name, body, receipt);
        break;
      }
      case "question": {
        if (waiting) throw new Error("more than one open question is outside this prototype");
        const inputs = publicQuestionInputs(frame, target.name);
        if (!inputs.length) throw new Error(`${frame.script.name}: question has no public answer`);
        waiting = { frame, inputs };
        break;
      }
      default:
        throw new Error(`unsupported target ${target.kind}`);
    }
  }

  const root = makeFrame(flow, args, null, "", options.roles ?? {});
  while (!root.ending) {
    if (++turns > (options.maxTurns ?? 1000))
      throw new Error("flow exceeded interpreter turn limit");
    if (waiting && closed(waiting.frame)) waiting = null;
    const next = queue.shift();
    if (next) {
      if (next.kind === "input") deliver(next.actor, next.input, next.data, next.via);
      else route(next.frame, next.source, next.data, next.receipt);
      continue;
    }
    const message = messages.shift();
    if (!message) break;
    if (waiting && !waiting.inputs.includes(message.input))
      throw new Error(`question waits for ${waiting.inputs.join(" or ")}`);
    forward(root, message.input, message.data, message.id ? { question: message.id } : null);
    if (waiting) waiting = null;
  }
  return {
    ending: root.ending,
    events: root.events,
    waiting: root.ending ? null : (waiting?.inputs[0] ?? null),
    trace,
  };
}
