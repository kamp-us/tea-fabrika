// Throwaway. The scenario supplies the outside facts about a ticket and its one-copy order.
// Two deliberately small in-memory substitutes. Each object models one ticket.
// The issue has mutable fields and a timeline. The ledger file only grows.
function observe(s) {
  const host = s.host;
  if (host.issue) {
    const issue = host.issue;
    s.status = issue.state === "open" ? "open" : issue.state_reason === "completed" ? "done" : "canceled";
    s.opening = 1 + host.timeline.filter((x) => x.event === "reopened").length;
    s.notes = Object.fromEntries(host.comments.map((c) => [c.marker, c.body]));
  } else {
    s.status = "open";
    s.opening = 1;
    s.notes = {};
    for (const line of host.file) {
      if (line.note) s.notes[line.note] = line.text;
      else {
        if (line.status === "open") s.opening++;
        s.status = line.status;
      }
    }
  }
}
export function setStatus(s, status) {
  const host = s.host;
  if (host.issue) {
    host.issue =
      status === "open"
        ? { state: "open", state_reason: "reopened" }
        : { state: "closed", state_reason: status === "done" ? "completed" : "not_planned" };
    host.timeline.push({ event: status === "open" ? "reopened" : "closed" });
  } else host.file.push({ status });
  observe(s);
}
export function initial(provider = "github") {
  const host =
    provider === "github" ? { issue: { state: "open", state_reason: null }, timeline: [], comments: [] } : { file: [] };
  const s = {
    host,
    seen: 1,
    writes: 0,
    west: null,
    east: null,
    matched: false,
    waiting: null,
    choice: null,
    questions: 0,
    orders: {},
    prints: 0,
    cost: 0,
    unconfirmed: false,
  };
  observe(s);
  return s;
}

// In memory, an unchanged title can still belong to a new opening.
// A provider unable to tell what happened must report uncertainty.
function changed(s) {
  if (s.seen !== s.opening) return ["changed", { why: "Reopened since this run began" }];
  if (s.status === "canceled") return ["changed", { why: "Canceled by someone else" }];
  return null;
}
export function readClose(s, ticket) {
  return (
    changed(s) ?? (s.status === "done" ? ["closed", { ticket }] : ["failed", { why: "Cannot confirm the last close" }])
  );
}
export function closeTicket(s, ticket, mode = "normal") {
  if (mode === "unknown" || changed(s) || s.status === "done") return readClose(s, ticket);
  if (mode === "race") {
    // Someone closes and reopens after the last read, before the write.
    setStatus(s, "done");
    setStatus(s, "open");
    // Only the simulated ledger checks the opening in the same operation as the append.
    if (s.host.file) return readClose(s, ticket);
  }
  setStatus(s, "done");
  s.writes++;
  if (changed(s)) return ["overwrote", { why: "The stale write closed a reopened ticket. A person needs to check." }];
  return mode === "lost" ? null : readClose(s, ticket);
}
export function capture(s, roof, meteor, clip) {
  if (s.matched || s[roof]) return null;
  s[roof] = { meteor, clip };
  if (!s.west || !s.east) return null;
  if (s.west.meteor !== s.east.meteor) return ["mismatch", { why: "Different meteors" }];
  s.matched = true;
  return ["pair", { meteor, west: s.west.clip, east: s.east.clip }];
}
export function ask(s, ticket, judge, pair) {
  if (s.waiting || s.choice) return null;
  const id = "q-" + ticket + "-" + s.opening + "-" + ++s.questions;
  s.waiting = { id, judge, pair, ticket, price: 8, published: false };
  const body =
    judge +
    ", choose west or east for " +
    pair.meteor +
    " before 02:15. One copy costs $8. Use " +
    id +
    " to confirm west, east or skip.";
  return ["offered", { key: id, body }];
}
// A generic Tracker operation. Posting the same note twice should return the same receipt.
export function comment(s, { key, body }, mode = "normal") {
  if (mode === "failed") return ["failed", { why: "Cannot confirm the comment" }];
  if (s.notes[key] && s.notes[key] !== body) return ["failed", { why: "Changed text for an existing comment" }];
  if (!s.notes[key]) {
    if (s.host.issue) s.host.comments.push({ marker: key, body });
    else s.host.file.push({ note: key, text: body });
    observe(s);
  }
  return ["posted", { key }];
}
// Identity and explicit confirmation are inputs from the simulation, never read from the comment text.
export function pick(s, { id, person, side, verified, confirmed }) {
  const q = s.waiting;
  if (!q?.published || id !== q.id || !verified || person !== q.judge || s.status !== "open" || s.seen !== s.opening)
    return null;
  if (!["west", "east", "skip"].includes(side) || (side !== "skip" && !confirmed)) return null;
  s.waiting = null;
  s.choice = side;
  // A reopened ticket gets a fresh question. It still buys only one copy in this shop.
  return side === "skip"
    ? ["declined", { why: "No print requested" }]
    : ["picked", { clip: q.pair[side], order: "book-" + q.ticket }];
}
export function press(s, { clip, order }, mode = "normal") {
  if (s.orders[order] && s.orders[order] !== clip) return ["failed", { why: "Order already names another clip" }];
  if (mode === "unknown") s.unconfirmed = true;
  if (!s.orders[order] && !s.unconfirmed) {
    s.orders[order] = clip;
    s.prints++;
    s.cost += 8;
  }
  return mode === "normal" && !s.unconfirmed ? ["printed", { order }] : ["uncertain", { order }];
}
export function lookup(s, order) {
  if (!s.orders[order]) return ["unknown", { why: "No receipt. Check the press before trying again." }];
  s.unconfirmed = false;
  return ["printed", { order }];
}
// A person starts the same order again. Keep the store's receipts and the ticket's history.
export function startAgain(s) {
  return {
    ...structuredClone(s),
    seen: s.opening,
    west: null,
    east: null,
    matched: false,
    waiting: null,
    choice: null,
  };
}
