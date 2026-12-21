// Exhaustive linear orders of this finite scenario. A permission claim and
// publication of its outstanding record are one atomic action in the good cases.
// Offered work during a drain counts as waiting; the new route cannot yet dispatch.
const events = {
  "old sees open": [],
  "old claims": ["old sees open"],
  "old host outcome": ["old claims"],
  "old reconciles": ["old host outcome"],
  "install requests switch": ["old sees open"],
  "old stale retry": ["install requests switch"],
  "worker retirement requested": ["old stale retry", "old claims"],
  "delivery reads": ["install requests switch"],
  "delivery claims": ["delivery reads"],
  "delivery finishes": ["delivery claims"],
  "unrelated claims": ["install requests switch"],
};

function* orders(prefix = []) {
  if (prefix.length === Object.keys(events).length) {
    yield prefix;
    return;
  }
  for (const [event, before] of Object.entries(events)) {
    if (!prefix.includes(event) && before.every((dependency) => prefix.includes(dependency))) {
      yield* orders([...prefix, event]);
    }
  }
}

const policies = ["deploy/open", "check only", "family drain", "durable per PR"];

function run(order, applies, policy) {
  let old = "no dispatch";
  let closed = false;
  let deliverySawOpen = false;
  let deliveryPending = false;
  let switched = false;
  let switchRequested = false;
  let retirementRequested = false;
  let retired = false;
  let sameWait = false;
  let sameOpenWait = false;
  let unrelatedWait = false;
  let staleGranted = false;
  let staleWhileNew = false;
  let reverseOffer = false;
  let competing = false;
  let closedDispatch = false;
  let oldAfterSwitch = false;
  const trace = [];
  const drain = policy === "family drain";
  const durable = policy === "durable per PR";
  const cached = policy === "deploy/open";

  for (const event of order) {
    let note = "";
    switch (event) {
      case "old sees open":
        note = "validated caller and request";
        break;
      case "old claims":
        if (cached || (!switchRequested && !closed)) {
          old = "pending";
          oldAfterSwitch = switched;
          competing ||= deliveryPending;
          note = "admitted";
        } else {
          note = "no dispatch";
        }
        break;
      case "old host outcome":
        if (old === "pending") {
          closed = applies;
          note = applies ? "close takes effect (reply lost)" : "definitely did not apply";
        } else {
          note = "no outside call";
        }
        break;
      case "old reconciles":
        if (old === "pending") {
          old = "stable";
          note = applies ? "recorded closed" : "recorded no effect";
        } else {
          note = "nothing to reconcile";
        }
        break;
      case "install requests switch":
        switchRequested = true;
        note = "stop old admissions for checked policies";
        break;
      case "old stale retry":
        // Validated before the switch. Read/cache alone cannot prove permission.
        // A retry is offered even if the original has not reached its claim.
        staleGranted = cached;
        reverseOffer = deliveryPending;
        staleWhileNew = staleGranted && reverseOffer;
        note = staleGranted ? "dispatch wrongly admitted" : `no new write, original: ${old}`;
        break;
      case "worker retirement requested":
        retirementRequested = true;
        note = "await control handoff before retiring old route";
        break;
      case "delivery reads":
        deliverySawOpen = !closed;
        note = deliverySawOpen ? "open" : "closed";
        break;
      case "delivery claims":
        if (!switched || (durable && old === "pending")) {
          sameWait = true;
          sameOpenWait = !closed;
          note = "wait";
        } else if (cached ? deliverySawOpen : !closed) {
          deliveryPending = true;
          competing ||= old === "pending";
          closedDispatch = closed;
          note = "admitted";
        } else {
          note = "no write (closed)";
        }
        break;
      case "delivery finishes":
        note = deliveryPending ? "release claim" : "no admitted work";
        deliveryPending = false;
        break;
      case "unrelated claims":
        unrelatedWait = !switched;
        note = unrelatedWait ? "wait despite different PR" : "admitted";
        break;
      default:
        throw new Error(event);
    }
    if (switchRequested && !switched && (!drain || old !== "pending")) {
      switched = true;
      note += "; new writer active";
    }
    if (retirementRequested && switched && !retired) {
      retired = true;
      note += "; old route retires (reconciler survives)";
    }
    trace.push(`${event}: ${note}`);
  }

  return {
    invalid: competing || closedDispatch || oldAfterSwitch || staleGranted,
    competing,
    closedDispatch,
    oldAfterSwitch,
    staleGranted,
    staleWhileNew,
    reverseOffer,
    sameWait,
    sameOpenWait,
    unrelatedWait,
    trace,
  };
}

const metrics = [
  "invalid",
  "competing",
  "closedDispatch",
  "oldAfterSwitch",
  "staleGranted",
  "staleWhileNew",
  "reverseOffer",
  "sameWait",
  "sameOpenWait",
  "unrelatedWait",
];

const rows = Object.fromEntries(
  policies.map((policy) => [policy, Object.fromEntries(metrics.map((metric) => [metric, 0]))]),
);
const examples = {};
let scenarios = 0;
for (const order of orders()) {
  for (const applies of [true, false]) {
    scenarios++;
    for (const policy of policies) {
      const result = run(order, applies, policy);
      for (const metric of metrics) {
        if (result[metric]) rows[policy][metric]++;
      }
      const lateClose =
        applies && order.indexOf("delivery claims") < order.indexOf("old host outcome");
      const witness =
        policy === "deploy/open" ? result.staleWhileNew : result.competing && lateClose;
      if (witness && !examples[policy]) examples[policy] = result.trace;
    }
    const drain = run(order, applies, "family drain");
    const durable = run(order, applies, "durable per PR");
    if (drain.unrelatedWait && !durable.unrelatedWait && !examples["drain cost"]) {
      examples["drain cost"] = { drain: drain.trace, durable: durable.trace };
    }
  }
}

for (const policy of ["family drain", "durable per PR"]) {
  if (rows[policy].invalid > 0) throw new Error(`${policy} violated dispatch safety`);
}
if (
  !rows["check only"].competing ||
  !rows["deploy/open"].staleWhileNew ||
  !rows["family drain"].reverseOffer ||
  !rows["durable per PR"].reverseOffer ||
  rows["durable per PR"].unrelatedWait
) {
  throw new Error("expected races or independent dispatch were not demonstrated");
}
console.log(`Compared ${scenarios} scenarios per policy (counts may overlap).`);
console.table(rows);
for (const [name, trace] of Object.entries(examples)) console.log(name, trace);
