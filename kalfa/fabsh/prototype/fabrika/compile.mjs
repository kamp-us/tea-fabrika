// Check the archived reader's nodes against this trial's named type contracts.
import { posix } from "node:path";

import { readFab } from "./reader.mjs";

const own = (object, name) => Object.hasOwn(object ?? {}, name);
const table = () => Object.create(null);
const spelling = (token, prefix = "") => token.value.slice(prefix.length);
const pair = (token, prefix = "") => spelling(token, prefix).split(".");
const routes = (declaration) => ({ ...declaration.events, ...declaration.outputs });

// A required role may expose a subset of the provider's declared operations.
function checkRole(required, offered, fail, location, role) {
  for (const map of ["inputs", "events", "outputs"]) {
    for (const [operation, fields] of Object.entries(required[map] ?? {})) {
      const actual = offered[map]?.[operation];
      if (!actual) fail(location, "Role " + role + " is missing " + map + "." + operation);
      for (const [field, type] of Object.entries(fields)) {
        if (actual[field] !== type)
          fail(location, "Role " + role + "." + operation + "." + field + " requires " + type);
      }
      if (map === "inputs" && Object.keys(actual).length !== Object.keys(fields).length)
        fail(location, "Role " + role + "." + operation + " takes different input fields");
    }
  }
  for (const [field, type] of Object.entries(required.settings ?? {})) {
    if (offered.settings?.[field] !== type)
      fail(location, "Role " + role + " is missing setting " + field + " of type " + type);
  }
}

function sameFields(a, b) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([field, type]) => b[field] === type)
  );
}

function literal(token, type, fail) {
  if (token.kind === "step") fail(token, "Step literals are outside this trial");
  const value = token.value;
  if (token.kind === "quoted" && value.startsWith("$"))
    fail(token, "Quoted values beginning with $ are outside this trial");
  if (token.kind !== "quoted" && value.startsWith("$")) return value;
  if (token.kind !== "quoted" && /^@[^.]+\.[^.]+$/.test(value)) return value;
  if (type === "agent") {
    if (token.kind === "quoted" || !/^@[^@\s]+$/.test(value)) fail(token, "Expected an @agent");
    return value;
  }
  if (type === "number" || type === "integer" || type === "ticket") {
    const number = Number(value);
    if (
      token.kind === "quoted" ||
      !/^-?\d+(?:\.\d+)?$/.test(value) ||
      !Number.isFinite(number) ||
      (type !== "number" && !Number.isSafeInteger(number)) ||
      (type === "ticket" && number <= 0)
    )
      fail(token, "Expected " + type + ", got " + value);
    return number;
  }
  if (type === "boolean") {
    if (token.kind === "quoted" || (value !== "true" && value !== "false"))
      fail(token, "Expected a boolean");
    return value === "true";
  }
  if (
    type === "duration" &&
    !/^\d+(?:\.\d+)?\s*(?:ms|sec|min|hours?|hrs?|days?|seconds?|minutes?)$/.test(value)
  )
    fail(token, "Expected a duration, got " + value);
  if (type === "commit" && value.length === 0) fail(token, "Expected a commit");
  return value;
}

function publicQuestions(flow) {
  const questions = new Set();
  for (const edge of Object.values(flow.edges)) {
    for (const target of [edge.to, edge.cap?.otherwise]) {
      if (target?.kind === "question") questions.add(target.name);
    }
  }
  for (const [alias, step] of Object.entries(flow.steps)) {
    if (!step.child) continue;
    for (const destination of publicQuestions(step.child)) {
      const publicInputs = Object.keys(step.child.forwards).filter(
        (input) => step.child.forwards[input] === destination,
      );
      const chosen = publicInputs.find((input) =>
        Object.values(flow.forwards).includes(alias + "." + input),
      );
      if (chosen ?? publicInputs[0]) questions.add(alias + "." + (chosen ?? publicInputs[0]));
    }
  }
  return questions;
}

export function compile(name, sources, declarations) {
  const checked = new Map();
  const calling = new Set();
  function visit(name) {
    if (checked.has(name)) return checked.get(name);
    if (!own(sources, name)) {
      if (own(declarations, name)) return declarations[name];
      throw new Error(name + ":1: Unknown program");
    }
    if (calling.has(name)) throw new Error(name + ":1: Recursive imports are outside this trial");
    calling.add(name);
    const source = sources[name];
    const fail = (location, message) => {
      const line = source.slice(0, location?.start ?? 0).split(/\r\n|\n|\r/).length;
      throw new Error(name + ":" + line + ": " + message);
    };
    const { nodes, errors } = readFab(source);
    if (errors.length) fail(errors[0], errors[0].message);

    const flow = {
      name,
      args: table(),
      inputs: table(),
      events: table(),
      outputs: table(),
      roles: table(),
      powers: [],
      settings: table(),
      defaults: table(),
      steps: table(),
      forwards: table(),
      edges: table(),
    };
    const imports = table();
    const declaredArgs = table();
    const declaredOutputs = table();
    const requirements = table();
    const signatures = table();
    const starts = table();
    const edgeNodes = [];

    function put(object, key, value, location) {
      if (own(object, key)) fail(location, "Already declared " + key);
      object[key] = value;
    }
    function roleContract(role, location) {
      if (!own(declarations, "@" + role)) fail(location, "Unknown actor contract @" + role);
      return declarations["@" + role];
    }
    function inherit(role, contract, location) {
      if (own(flow.roles, role)) {
        // An explicit common contract can satisfy each child's needs.
        const shared = declarations["@" + role] ?? flow.roles[role];
        checkRole(flow.roles[role], shared, fail, location, role);
        checkRole(contract, shared, fail, location, role);
        flow.roles[role] = shared;
      } else flow.roles[role] = contract;
    }
    function program(token) {
      const identifier = spelling(token);
      if (!own(imports, identifier)) fail(token, "Import " + identifier + " before using it");
      return imports[identifier];
    }
    function signature(actor, location) {
      if (!own(signatures, actor)) fail(location, "Unknown actor @" + actor);
      return signatures[actor];
    }
    function eventSchema(actor, event, location) {
      if (event === "ended") return { reason: "reason" };
      const available = routes(signature(actor, location));
      if (!own(available, event)) fail(location, "@" + actor + " has no event " + event);
      return available[event];
    }
    function inputSchema(qualified, location) {
      const [actor, input] = qualified.split(".");
      const available = signature(actor, location).inputs;
      if (!own(available, input)) fail(location, "@" + actor + " has no input " + input);
      return available[input];
    }

    // Resolve imports first; declaration and edge checks are independent of line order.
    for (const node of nodes) {
      if (node.kind !== "import") continue;
      if (node.room.startsWith("~/")) fail(node.name, "Home imports are outside this trial");
      const room = posix.resolve(posix.dirname(name), node.room);
      const imported = posix.join(room, spelling(node.name));
      if (!own(sources, imported) && !own(declarations, imported))
        fail(node.name, "Unknown import " + imported);
      put(
        imports,
        spelling(node.name),
        { name: imported, declaration: visit(imported) },
        node.name,
      );
    }
    for (const node of nodes) {
      if (node.kind === "import") continue;
      if (node.kind === "args") {
        for (const item of node.items) put(declaredArgs, spelling(item.key, "--"), item, item.key);
      } else if (node.kind === "outputs") {
        for (const item of node.items) {
          const fields = item.fields.map((field) => field.value);
          if (new Set(fields).size !== fields.length) fail(item.key, "Repeated output field");
          put(declaredOutputs, spelling(item.key), fields, item.key);
        }
      } else if (node.kind === "inputs") {
        for (const item of node.items)
          put(flow.forwards, spelling(item.key), spelling(item.input), item.key);
      } else if (node.kind === "requires") {
        const role = spelling(node.actor, "@");
        const contract = roleContract(role, node.actor);
        put(requirements, role, contract, node.actor);
        put(signatures, role, contract, node.actor);
        inherit(role, contract, node.actor);
      } else if (node.kind === "start" || node.kind === "summon") {
        const syntax = node.kind === "summon" ? node.step : node;
        if (!syntax.alias) fail(syntax.program, "This trial requires a named step");
        const alias = spelling(syntax.alias);
        const selected = program(syntax.program);
        put(signatures, alias, selected.declaration, syntax.alias);
        put(starts, alias, syntax, syntax.alias);
        flow.steps[alias] = {
          name: selected.name,
          args: table(),
          bindings: table(),
          summon: node.kind === "summon",
          child: own(sources, selected.name) ? selected.declaration : null,
        };
      } else if (node.kind === "edge") edgeNodes.push(node);
      else fail(node, "Unsupported line: " + node.kind);
    }

    // Check starts and collect every typed argument use.
    for (const [arg, item] of Object.entries(declaredArgs)) {
      if (item.type) {
        const [programName, field] = pair(item.type);
        const selected = program({ ...item.type, value: programName });
        if (!own(selected.declaration.args, field))
          fail(item.type, "Unknown argument type " + item.type.value);
        flow.args[arg] = selected.declaration.args[field];
      }
    }
    for (const [alias, syntax] of Object.entries(starts)) {
      const declaration = signatures[alias];
      const step = flow.steps[alias];
      for (const { key, value } of syntax.fields) {
        const arg = spelling(key, "--");
        if (!own(declaration.args, arg)) fail(key, step.name + " has no argument " + arg);
        const type = declaration.args[arg];
        if (value.kind !== "quoted" && value.value?.startsWith("$")) {
          const variable = spelling(value, "$");
          if (!own(declaredArgs, variable)) fail(value, "Undeclared argument $" + variable);
          if (own(flow.args, variable) && flow.args[variable] !== type)
            fail(
              value,
              "Argument $" + variable + " requires both " + flow.args[variable] + " and " + type,
            );
          flow.args[variable] = type;
        }
        step.args[arg] = literal(value, type, fail);
      }
      for (const arg of Object.keys(declaration.args))
        if (!own(step.args, arg) && !own(declaration.defaults, arg))
          fail(syntax.program, "Missing required --" + arg + " for " + alias);
      for (const { key, value } of syntax.bindings) {
        const role = spelling(key);
        const provided = spelling(value, "@");
        if (!own(declaration.roles, role)) fail(key, step.name + " has no role " + role);
        checkRole(declaration.roles[role], signature(provided, value), fail, value, role);
        step.bindings[role] = provided;
      }
      for (const [role, contract] of Object.entries(declaration.roles ?? {}))
        if (!own(step.bindings, role)) inherit(role, contract, syntax.program);
      for (const power of declaration.powers ?? [])
        if (!flow.powers.includes(power)) flow.powers.push(power);
    }
    for (const [arg, item] of Object.entries(declaredArgs)) {
      if (!own(flow.args, arg)) fail(item.key, "Cannot infer type of --" + arg);
      if (!item.defaultValue) continue;
      const token = item.defaultValue;
      if (token.kind !== "quoted" && token.value.startsWith("@")) {
        const [role, field] = pair(token, "@");
        if (!own(requirements, role)) fail(token, "Declare use @" + role + " for this setting");
        const contract = requirements[role];
        if (contract.settings?.[field] !== flow.args[arg])
          fail(token, "Setting " + token.value + " does not supply " + flow.args[arg]);
        inherit(role, contract, token);
      }
      flow.defaults[arg] = literal(token, flow.args[arg], fail);
    }
    for (const [input, destination] of Object.entries(flow.forwards))
      flow.inputs[input] = inputSchema(
        destination,
        nodes.find((n) => n.kind === "inputs" && n.items.some((i) => i.key.value === input)),
      );

    function targetPlan(target, sourceFields, location) {
      const map =
        target.map === null || target.map === undefined
          ? null
          : Object.fromEntries(target.map.map(({ key, value }) => [key.value, value.value]));
      const name = target.input ? spelling(target.input, "@") : spelling(target.event);
      const result = { kind: target.kind, name, map };
      if (target.kind === "question") {
        inputSchema(name, target.input);
        if (map) fail(location, "Question answers take fresh fields");
        return result;
      }
      const projected = table();
      const expect = target.kind === "send" ? inputSchema(name, target.input) : null;
      let fields;
      if (target.kind === "ending") {
        if (!own(declaredOutputs, name)) fail(location, "Undeclared ending " + name);
        fields = declaredOutputs[name];
      } else fields = expect ? Object.keys(expect) : Object.keys(map ?? sourceFields);
      if (map)
        for (const [dest, source] of Object.entries(map)) {
          if (!fields.includes(dest)) fail(location, "Unknown destination field " + dest);
          if (!own(sourceFields, source)) fail(location, "Unknown source field " + source);
        }
      for (const field of fields) {
        const from = map === null ? field : map[field];
        if (!from || !own(sourceFields, from))
          fail(location, "Missing field " + field + " for " + name);
        const type = sourceFields[from];
        if (expect && type !== expect[field])
          fail(location, name + "." + field + " needs " + expect[field] + ", got " + type);
        projected[field] = type;
      }
      if (!expect) {
        const declarations = target.kind === "ending" ? flow.outputs : flow.events;
        if (own(declarations, name) && !sameFields(declarations[name], projected))
          fail(location, "Incompatible fields on " + name);
        declarations[name] = projected;
      }
      return result;
    }
    for (const edge of edgeNodes) {
      const actor = spelling(edge.actor, "@");
      const event = spelling(edge.event);
      const schema = eventSchema(actor, event, edge.actor);
      const to = targetPlan(edge.to, schema, edge.to.input ?? edge.to.event);
      let cap = null;
      if (edge.cap) {
        const refill = edge.cap.refill;
        if (refill) eventSchema(spelling(refill.actor, "@"), spelling(refill.event), refill.event);
        cap = {
          count: Number(edge.cap.count.value),
          refill: refill ? spelling(refill.actor, "@") + "." + spelling(refill.event) : null,
          otherwise: targetPlan(
            edge.cap.otherwise,
            schema,
            edge.cap.otherwise.input ?? edge.cap.otherwise.event,
          ),
        };
      }
      const key = actor + "." + event;
      put(
        flow.edges,
        key,
        {
          line: source.slice(0, edge.start).split(/\r\n|\n|\r/).length,
          to,
          cap,
        },
        edge.actor,
      );
    }
    for (const [alias, declaration] of Object.entries(signatures)) {
      if (flow.steps[alias]?.summon) continue;
      if (!own(starts, alias) && !own(requirements, alias)) continue;
      for (const event of Object.keys(routes(declaration)))
        if (!own(flow.edges, alias + "." + event))
          fail(starts[alias]?.alias, "Unhandled event @" + alias + ": " + event);
    }
    for (const output of Object.keys(declaredOutputs))
      if (!own(flow.outputs, output)) fail(null, "No route supplies ending " + output);

    // Every automatic uncapped cycle can repeat without a person. Treat a capped
    // fallback as automatic too, since exhaustion does not disable that route.
    const automatic = table();
    for (const [source, edge] of Object.entries(flow.edges)) {
      const from = source.split(".")[0];
      const target = edge.cap ? edge.cap.otherwise : edge.to;
      if (target.kind === "send") (automatic[from] ??= []).push(target.name.split(".")[0]);
    }
    const visiting = new Set(),
      done = new Set();
    function cycle(actor) {
      if (done.has(actor)) return;
      if (visiting.has(actor))
        fail(starts[actor]?.alias, "Uncapped automatic loop through @" + actor);
      visiting.add(actor);
      for (const next of automatic[actor] ?? []) cycle(next);
      visiting.delete(actor);
      done.add(actor);
    }
    for (const actor of Object.keys(automatic)) cycle(actor);

    // A refill can make a cap meaningless. With no per-input event promises,
    // conservatively assume any emitted event of the target actor is possible.
    // This checks an automatic path back to the refilling actor, including
    // paths through other refilled caps.
    const renewable = table();
    for (const [source, edge] of Object.entries(flow.edges)) {
      const from = source.split(".")[0];
      const possible = edge.cap?.refill
        ? [edge.to, edge.cap.otherwise]
        : [edge.cap ? edge.cap.otherwise : edge.to];
      for (const target of possible)
        if (target.kind === "send") (renewable[from] ??= []).push(target.name.split(".")[0]);
    }
    function reaches(actor, sought, seen = new Set()) {
      if (actor === sought) return true;
      if (seen.has(actor)) return false;
      seen.add(actor);
      return (renewable[actor] ?? []).some((next) => reaches(next, sought, seen));
    }
    for (const [source, edge] of Object.entries(flow.edges)) {
      if (edge.to.kind !== "send" || !edge.cap?.refill) continue;
      const destination = edge.to.name.split(".")[0];
      if (
        reaches(destination, edge.cap.refill.split(".")[0]) &&
        reaches(edge.cap.refill.split(".")[0], source.split(".")[0])
      )
        fail(
          starts[source.split(".")[0]]?.alias,
          "Cap can refill its own automatic loop: " + source,
        );
    }

    for (const destination of publicQuestions(flow)) {
      if (!Object.values(flow.forwards).includes(destination))
        fail(null, "No public input answers @" + destination);
    }
    calling.delete(name);
    checked.set(name, flow);
    return flow;
  }
  return visit(name);
}
