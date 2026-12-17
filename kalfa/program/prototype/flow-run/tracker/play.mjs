// The page uses the prototype parser and routing functions. A button supplies an outside result.
export const scenarios = {
  land: [
    [
      "Retry a build",
      "A red build costs a fix. The reviewer sees the new commit. A later change sends it through checks again.",
      "push fail push pass approve replace pass approve land close",
    ],
    [
      "Lost reply",
      "GitHub closes the ticket. The response goes missing. Read back the result before doing anything else.",
      "push pass approve land lose restart check",
    ],
    [
      "Noor reopens",
      "Try to undo a deliberate reopen with a stale request. Compare a blind retry with reading the ticket first.",
      "push pass approve land lose reopen check",
    ],
    [
      "Budget on GitHub",
      "A fix goes past $3. The budget question goes out separately. Scout tries to answer, then Ada raises the limit. A late reply changes nothing.",
      "push fail push fake raise late pass approve land close",
    ],
    ["Cancel CI", "Cancel the first CI build. A late success must leave the ticket open.", "push cancel pass"],
    [
      "Blocked question",
      "Try posting the budget question through an ordinary arrow like the one in meteor.fab. The paused flow holds the comment. Send it separately to let Ada answer.",
      "push fail push raise outside raise pass approve land close",
    ],
    [
      "Mid-write reopen",
      "Someone closes and reopens just after the last read. Play with each provider. Did the old write change the ticket before Tracker noticed?",
      "push pass approve land race",
    ],
  ],
  meteor: [
    [
      "A meteor in stereo",
      "Two roofs see M17. Noor chooses one view for an $8 flipbook. Look for the receipt before the ticket closes.",
      "west east eastPick print close",
    ],
    [
      "Lost print reply",
      "The press makes one book, then goes quiet. Look up the same order after a restart.",
      "east west eastPick lostPrint restart receipt close",
    ],
    [
      "Two replies",
      "The west camera reports twice. An old reply, an unconfirmed pick and a second choice arrive. Watch what reaches the press.",
      "west west east old unverified eastPick westPick print close",
    ],
    ["Different skies", "One camera sees M17, the other sees M18. There is no pair to offer.", "west wrong"],
    [
      "No receipt",
      "The shop cannot confirm the order. Leave it for a person. A second print could cost another $8.",
      "west east westPick unknown receipt",
    ],
    [
      "Past the deadline",
      "At 02:15 the choice expires. A late reply cannot order a book.",
      "east west deadline eastPick",
    ],
    [
      "A new choice",
      "The shop already printed east. Noor reopens the order, starts a fresh run and asks for west. Two questions, one order, no second bill.",
      "west east eastPick print lose reopen check again west east old westPick print",
    ],
    ["Skip the print", "Noor declines in fabsh. A later GitHub choice cannot change that.", "east west skip eastPick"],
  ],
};
export const labels = {
  push: "Builder pushes",
  fail: "CI fails",
  pass: "CI passes",
  cancel: "Cancel CI",
  approve: "Scout approves",
  replace: "New commit arrives",
  land: "Merge",
  outside: "Post separately",
  fake: "Scout tries to raise",
  raise: "Ada raises to $20 on GitHub",
  late: "Ada replies in fabsh",
  again: "Start fresh run",
  skip: "Noor skips in fabsh",
  west: "West sees M17",
  east: "East sees M17",
  wrong: "East sees M18",
  old: "Old GitHub reply",
  unverified: "Unconfirmed pick",
  eastPick: "Noor picks east on GitHub",
  westPick: "Noor picks west in fabsh",
  deadline: "Reach 02:15",
  print: "Print one copy",
  lostPrint: "Print, lose reply",
  unknown: "Press goes offline",
  receipt: "Look up order",
  race: "Reopen during close",
  close: "Close ticket",
  lose: "Close, lose reply",
  restart: "Restart flow",
  reopen: "Noor reopens",
  check: "Read back ticket",
  blind: "Retry blindly",
};
const common = "close lose restart reopen check blind race";
export const actions = {
  land: "push fail pass approve replace land cancel outside fake raise late " + common,
  meteor:
    "west east wrong old unverified eastPick westPick skip deadline print lostPrint unknown receipt again " + common,
};
export function setup(key, index, provider = "github") {
  const data = resolve(parse(scripts[key]), starts[key], declarations);
  const errors = check(data, declarations, { file: true });
  if (errors.length) throw Error(JSON.stringify(errors));
  const meter = key === "land" && [3, 5].includes(index);
  return {
    key,
    data,
    f: { ...first, budget: meter ? 3 : 50 },
    s: initial(provider),
    seq: {},
    log: [],
    head: 0,
    turn: 0,
    ready: key === "land" ? "builder.start" : "cameras",
    fields: {},
    waitingOn: null,
    blocked: meter && index === 5,
    order: null,
    ticket: starts[key].ticket,
  };
}
export function advance(previous, button) {
  const m = button === "restart" ? JSON.parse(JSON.stringify(previous)) : structuredClone(previous);
  const s = m.s;
  const log = (msg) => m.log.push(msg);
  const sends = (list) => {
    for (const a of list) {
      if (a._tag === "send") {
        m.ready = a.to + "." + a.input;
        m.fields = a.fields;
        if (m.ready === "sky.east" || m.ready === "sky.west") {
          const pair = capture(s, a.input, a.fields.meteor, a.fields.clip);
          m.ready = "cameras";
          if (pair) fire("sky", ...pair);
        } else if (m.ready === "proof.ask") {
          const offer = ask(s, m.ticket, "noor", a.fields);
          if (offer) fire("proof", ...offer);
        } else if (m.ready === "wall.comment") {
          fire("wall", ...comment(s, a.fields));
        } else if (m.ready === "proof.published" && s.waiting?.id === a.fields.key) {
          s.waiting.published = true;
          m.ready = "Noor’s choice";
          log("Ticket " + m.ticket + " · " + s.notes[a.fields.key]);
        }
      }
      if (a._tag === "end") m.ready = a.ending;
      if (a._tag === "hole") m.ready = "question";
    }
  };
  function fire(from, event, fields = {}) {
    const seq = (m.seq[from] = (m.seq[from] ?? 0) + 1);
    const result = handle(m.data, m.f, { from, event, fields, seq });
    m.f = result.state;
    const outgoing = result.actions
      .map((a) =>
        a._tag === "send" ? a.to + "." + a.input : a._tag === "end" ? a.ending + "!" : a._tag === "hole" ? "?" : a.note,
      )
      .join(" · ");
    log("@" + from + " " + event + " " + Object.values(fields).join(" ") + " → " + outgoing);
    sends(result.actions);
    if (m.f.asking) m.ready = "budget";
  }
  function postBudget() {
    const [event] = comment(s, m.waitingOn);
    if (event === "posted") log("Ticket " + m.ticket + " · " + m.waitingOn.body);
  }
  function charge(from, cost) {
    const result = spend(m.f, { from, turn: ++m.turn, cost });
    m.f = result.state;
    if (result.actions.some((a) => a._tag === "ask")) {
      const key = "budget-" + m.ticket + "-" + m.turn;
      m.waitingOn = {
        key,
        body: "Ada, $" + m.f.asking.spent + " spent. Raise the budget to $20? Reply to " + key + ".",
      };
      if (!m.blocked) postBudget();
      else {
        // A comparison only. Reuse meteor's comment arrow under the same pause, outside the live run.
        const data = resolve(parse(scripts.meteor), { ...starts.meteor, ticket: m.ticket }, declarations);
        const probe = handle(
          data,
          { ...first, asking: m.f.asking },
          { from: "proof", seq: 1, event: "offered", fields: m.waitingOn },
        );
        log("Ordinary arrow · " + probe.actions[0].note);
      }
    }
  }
  const at = (...places) => places.includes(m.ready);
  if (button === "restart") {
    log("Resumed the saved flow. Outside work kept its original IDs.");
  } else if (button === "reopen" && s.status === "done") {
    setStatus(s, "open");
    log("Noor reopened ticket " + m.ticket + ". Its title is unchanged.");
  } else if (button === "again" && m.key === "meteor" && m.f.ended && s.status === "open" && s.opening !== s.seen) {
    const next = setup("meteor", 0, s.host.file ? "ledger" : "github");
    next.s = startAgain(s);
    next.log = [...m.log, "New run for ticket " + m.ticket + ". Keep the receipt for book-" + m.ticket + "."];
    return next;
  } else if (m.f.ended) log("The flow ended. No new work.");
  else if (button === "push" && at("builder.start", "builder.fix")) {
    charge("builder", 2);
    fire("builder", "pushed", { head: "c" + ++m.head });
  } else if (at("ci.check") && ["pass", "fail", "cancel"].includes(button)) {
    if (button === "pass") fire("ci", "passed", { head: m.fields.head });
    else if (button === "fail") fire("ci", "failed", { why: "Test failed" });
    else fire("ci", "canceled", { account: "noor" });
  } else if (button === "approve" && at("reviewer.check")) {
    charge("reviewer", 1);
    fire("reviewer", "approved", { head: m.fields.head });
  } else if (at("merger.ready") && button === "replace") fire("merger", "replaced", { head: "c" + ++m.head });
  else if (at("merger.ready") && button === "land") fire("merger", "landed", { head: m.fields.head });
  else if (button === "outside" && m.f.asking) {
    postBudget();
  } else if (["raise", "fake", "late"].includes(button)) {
    if (!m.f.asking || !m.waitingOn) {
      log("No open budget question. Ignore the reply.");
      return m;
    }
    if (button !== "late" && !s.notes[m.waitingOn.key]) {
      log("No question on the ticket yet. The comment is waiting too.");
      return m;
    }
    const who = button === "fake" ? "scout" : "ada";
    const r = answer(m.data, m.f, {
      name: "budget",
      by: { kind: who === "scout" ? "agent" : "person", name: who },
      fields: { amount: 20 },
      line: "@t7 budget --amount 20",
    });
    m.f = r.state;
    log(
      who +
        " · " +
        (r.replies.some((a) => a._tag === "refused")
          ? "No valid pick. Nothing changed."
          : "$20 confirmed. Release the waiting send."),
    );
    if (!r.state.asking) m.waitingOn = null;
    sends(r.replies);
  } else if (at("cameras") && ["west", "east", "wrong"].includes(button)) {
    const side = button === "west" ? "west" : "east";
    const meteor = button === "wrong" ? "M18" : "M17";
    fire(side, "captured", { meteor, clip: side + "-" + meteor });
  } else if (button === "deadline" && s.waiting) {
    s.waiting = null;
    fire("proof", "expired", { why: "No choice by 02:15" });
  } else if (["old", "unverified", "westPick", "eastPick", "skip"].includes(button)) {
    const r = pick(s, {
      id: button === "old" ? (Object.keys(s.notes).find((id) => id !== s.waiting?.id) ?? "old") : s.waiting?.id,
      verified: true,
      person: "noor",
      side: button === "skip" ? "skip" : button === "westPick" ? "west" : "east",
      confirmed: button !== "unverified",
    });
    if (r) {
      log(labels[button].replace("GitHub", s.host.file ? "the ledger" : "GitHub") + " · Accepted.");
      fire("proof", ...r);
    } else
      log(
        labels[button].replace("GitHub", s.host.file ? "the ledger" : "GitHub") + " · No valid pick. Nothing changed.",
      );
  } else if (at("press.print") && ["print", "lostPrint", "unknown"].includes(button)) {
    m.order = m.fields.order;
    fire("press", ...press(s, m.fields, button === "print" ? "normal" : button === "unknown" ? "unknown" : "lost"));
  } else if (at("orders.lookup") && button === "receipt") fire("orders", ...lookup(s, m.fields.order));
  else if (at("ticket.close") && button === "race") {
    log("Noor closed and reopened the ticket between our read and write.");
    fire("ticket", ...closeTicket(s, m.ticket, "race"));
  } else if (at("ticket.close") && ["close", "lose"].includes(button)) {
    const r = closeTicket(s, m.ticket, button === "lose" ? "lost" : "normal");
    if (r) fire("ticket", ...r);
    else {
      m.ready = "read back";
      log("Ticket closed. The reply went missing.");
    }
  } else if (at("read back") && button === "check") {
    fire("ticket", ...readClose(s, m.ticket));
  } else if (at("read back") && button === "blind") {
    log("Unsafe example · send the old close again without checking.");
    s.seen = s.opening;
    fire("ticket", ...closeTicket(s, m.ticket));
  } else log(labels[button] + " · No matching work waiting.");
  return m;
}
