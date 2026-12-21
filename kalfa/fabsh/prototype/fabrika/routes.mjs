// Follow only deliveries caused by this input. A successful startup is irrelevant.
// A native handler is opaque. Its declaration can rule a route out, never guarantee a reply.
export function possible(flow, input, declarations) {
  const native = new Set();
  function visit(script, forwarded) {
    const possible = new Set();
    const visited = new Set();
    function follow(target) {
      if (!target) return;
      if (target.kind === "event" || target.kind === "ending") possible.add(target.name);
      if (target.kind === "send") send(target.name);
      // A question requires an independent answer. It is not an automatic route.
    }
    function send(destination) {
      if (visited.has(destination)) return;
      visited.add(destination);
      const [actor, operation] = destination.split(".");
      const step = script.steps[actor];
      let replies;
      if (step?.child) {
        replies = visit(step.child, operation);
      } else {
        const name = step?.name ?? "@" + actor;
        native.add(name);
        const contract = step ? declarations[name] : script.roles[actor];
        replies = Object.keys({ ...contract.events, ...contract.outputs });
      }
      for (const reply of replies) {
        const edge = script.edges[actor + "." + reply];
        follow(edge?.to);
        follow(edge?.cap?.otherwise);
      }
    }
    const start = script.forwards[forwarded];
    if (!start) throw new Error(script.name + " has no forwarded input " + forwarded);
    send(start);
    return possible;
  }
  return { events: [...visit(flow, input)].sort(), unverified: [...native].sort() };
}

// These are pack acceptance checks. They do not add a word or rule to fabsh.
export function checkBuilders(script, declarations) {
  const builders = ["/packs/fabrika/build", "/packs/fabrika/work/build_change"];
  if (builders.includes(script.name)) {
    const path = possible(script, "fix", declarations);
    if (!path.events.includes("pushed") || !script.events.pushed)
      throw new Error(script.name + " has no route from fix to a continuing pushed event");
  }
  for (const step of Object.values(script.steps)) {
    if (step.child) checkBuilders(step.child, declarations);
  }
}
