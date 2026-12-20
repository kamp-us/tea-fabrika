// Throwaway. A document keeps the original text. Offsets count UTF-16 units.
// A quoted token carries a boundary map, already composed with its parent's.
function fail(at, message, code = "syntax") {
  throw { code, message, start: at.start, end: at.end };
}
function scan(text, origin, delimiters = "") {
  const tokens = [],
    errors = [];
  let i = 0,
    first = true;
  const offset = (j) => (origin ? origin[j] : j);
  const newline = (c) => c === "\n" || c === "\r";
  const space = (c) => c === " " || c === "\t";
  // Only a token boundary can open a step. Keep punctuation inside existing
  // words (including a room path) when no matching close is pending.
  let depth = 0;
  const mark = (c) =>
    c !== undefined && ("{}:,?!".includes(c) || (depth > 0 && c === delimiters[1]));
  while (i < text.length) {
    const a = i,
      c = text[i++];
    const emit = (kind, extra = {}) =>
      tokens.push({ kind, value: text.slice(a, i), start: offset(a), end: offset(i), ...extra });
    if (newline(c)) {
      depth = 0;
      if (c === "\r" && text[i] === "\n") i++;
      emit("break");
      first = true;
      continue;
    }
    if (space(c)) {
      while (space(text[i])) i++;
      emit("space");
      continue;
    }
    const post = first && c === "#";
    if (post || (c === "/" && text[i] === "/" && first)) {
      while (i < text.length && !newline(text[i])) i++;
      emit(post ? "post" : "comment");
      first = false;
      continue;
    }
    first = false;
    if (c === '"') {
      let value = "",
        map = [offset(i)],
        closed = false;
      while (i < text.length && !newline(text[i])) {
        const b = i,
          q = text[i++];
        if (q === '"') {
          closed = true;
          break;
        }
        if (q === "\\") {
          if (text[i] !== '"' && text[i] !== "\\") {
            errors.push({
              code: "escape",
              message: "Escape a quote or a backslash here.",
              start: offset(b),
              end: offset(i),
            });
          } else {
            value += text[i++];
            map.push(offset(i));
            continue;
          }
        }
        value += q;
        map.push(offset(i));
      }
      if (!closed)
        errors.push({
          code: "quote",
          message: "Close this quote before the end of the line.",
          start: offset(a),
          end: offset(a + 1),
        });
      emit("quoted", { value, map });
      continue;
    }
    if (c === "-" && text[i] === ">") {
      i++;
      emit("sign");
      continue;
    }
    if (c === delimiters[0]) {
      depth++;
      emit("sign");
      continue;
    }
    if (mark(c)) {
      if (depth > 0 && c === delimiters[1]) depth--;
      emit("sign");
      continue;
    }
    while (
      i < text.length &&
      !space(text[i]) &&
      !newline(text[i]) &&
      text[i] !== '"' &&
      !text.startsWith("->", i)
    ) {
      if (text.startsWith("://", i)) {
        i += 3;
        continue;
      }
      if (mark(text[i])) break;
      i++;
    }
    emit("word");
  }
  return { tokens, errors, end: offset(i) };
}

function parseFab(source, entry, origin, delimiters = "") {
  const [open, close] = delimiters;
  const { tokens, errors, end } = scan(source, origin, delimiters);
  const stream = tokens.filter((t) => t.kind !== "space" && t.kind !== "comment");
  const eof = { kind: "end", value: "", start: end, end };
  let i = 0;
  const peek = (n = 0) => stream[i + n] ?? eof;
  const at = (s) => peek().kind !== "quoted" && peek().value === s;
  const lineEnd = () => ["break", "end"].includes(peek().kind);
  const pop = () => stream[i++];
  const eat = (s) => (at(s) ? pop() : null);
  const want = (s) => eat(s) ?? fail(peek(), "Expected " + s + ".");
  const word = (label = "a name") =>
    peek().kind === "word" ? pop() : fail(peek(), "Expected " + label + ".");
  function name(prefix = "") {
    const t = word(prefix + "name");
    if (!t.value.startsWith(prefix) || !validName(t.value.slice(prefix.length)))
      fail(t, "Expected " + prefix + "name.");
    return t;
  }
  function validName(s) {
    return (
      s.length > 0 &&
      [...s].every((c) =>
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-".includes(c),
      ) &&
      !s.startsWith("-")
    );
  }
  const flag = () => peek().kind === "word" && peek().value.startsWith("--");
  function qualified(actor = false) {
    const t = word(),
      p = t.value.indexOf(".");
    if (
      (actor && !t.value.startsWith("@")) ||
      p < 1 ||
      !validName(t.value.slice(actor ? 1 : 0, p)) ||
      !validName(t.value.slice(p + 1))
    )
      fail(t, actor ? "Expected @step.input." : "Expected two names separated by a dot.");
    return t;
  }
  function list(item) {
    const values = [item()];
    while (eat(",")) values.push(item());
    return values;
  }
  function pairs(roles) {
    want("{");
    const pairs = list(() => {
      const key = name();
      want(":");
      return { key, value: name(roles ? "@" : "") };
    });
    want("}");
    return pairs;
  }
  function args() {
    const fields = [];
    while (flag()) {
      const key = name("--");
      if (key.end === peek().start && !lineEnd())
        fail(peek(), "Separate the argument and value with a space.");
      if (flag() || lineEnd()) fail(peek(), "Give " + key.value + " a value.");
      let t = peek();
      if (open && at(open)) {
        const left = pop();
        const child = line();
        if (child.kind !== "start" || child.alias)
          fail(child.alias ?? left, "Supply one unnamed step.");
        const right = want(close);
        t = { kind: "step", child, start: left.start, end: right.end };
      } else if (t.kind === "quoted") pop();
      else if (t.value.startsWith("@")) name("@");
      else if (t.value.startsWith("$")) name("$");
      else {
        word("a value");
        if ([...t.value].some((c) => ";&|<>`$()".includes(c))) fail(t, "Quote this value.");
      }
      if (peek().start === t.end && !lineEnd() && !(close && at(close)))
        fail(peek(), "Separate values with a space.");
      fields.push({ key, value: t });
    }
    return fields;
  }
  function start() {
    const program = peek().value.startsWith("$") ? name("$") : name(),
      fields = args();
    const bindings = eat("with") ? pairs(true) : [];
    const alias = eat("as") ? name() : null;
    return { kind: "start", program, fields, bindings, alias };
  }
  function target() {
    const question = eat("?");
    if (question) want("->");
    if (question || peek().value.startsWith("@")) {
      const input = qualified(true);
      return {
        kind: question ? "question" : "send",
        question,
        input,
        map: at("{") ? pairs(false) : null,
      };
    }
    const event = name();
    if (eat("!")) return { kind: "ending", event };
    return { kind: "event", event, map: at("{") ? pairs(false) : null };
  }
  function addressed() {
    const actor = name("@");
    if (!eat(":")) return { kind: "input", actor, input: name(), fields: args() };
    if (lineEnd() || !validName(peek().value) || peek().kind !== "word") {
      throw {
        code: "expected-event",
        expected: { kind: "event", actor: actor.value },
        message: "Choose an event from " + actor.value + ".",
        start: peek().start,
        end: peek().end,
      };
    }
    const event = name();
    want("->");
    const to = target();
    let cap = null;
    if (eat("max")) {
      const count = word("a count");
      if (
        !Number.isSafeInteger(Number(count.value)) ||
        Number(count.value) < 1 ||
        ![...count.value].every((c) => "0123456789".includes(c))
      )
        fail(count, "Expected a whole count.");
      let refill = null;
      if (eat("per")) {
        const actor = name("@");
        want(":");
        refill = { actor, event: name() };
      }
      if (entry === "script" && peek().kind === "break" && peek(1).value === "then") pop();
      want("then");
      want("->");
      cap = { count, refill, otherwise: target() };
      if (at("then")) fail(peek(), "This edge already has a fallback.", "second-then");
    }
    return { kind: "edge", actor, event, to, cap };
  }
  function declaration() {
    const kind = pop().value,
      items = [];
    function more(n) {
      const t = peek(n),
        next = peek(n + 1);
      if (t.kind !== "word") return false;
      if (kind === "args") return t.value.startsWith("--");
      return (
        validName(t.value) &&
        (kind === "inputs"
          ? next.kind === "word" && next.value.indexOf(".") > 0 && !next.value.startsWith("--")
          : next.value === "{")
      );
    }
    do {
      if (kind === "args") {
        const key = name("--");
        items.push({ key, type: !lineEnd() && !flag() ? qualified() : null });
      } else if (kind === "inputs") items.push({ key: name(), input: qualified() });
      else {
        const key = name();
        want("{");
        const fields = at("}") ? [] : list(() => name());
        want("}");
        items.push({ key, fields });
      }
      if (peek().kind === "break" && more(1)) pop();
    } while (more(0));
    return { kind, items };
  }
  function line() {
    const first = peek();
    if (first.kind === "post") return { kind: "post", body: pop() };
    if (at("use") || at("from")) {
      const path = eat("from") ? word("a room path") : null;
      if (
        path &&
        path.value !== "." &&
        !(path.value.startsWith("/") || path.value.startsWith("~/"))
      )
        fail(path, "Use a project path, ~/ or .");
      if (path?.value.includes("//")) fail(path, "A room path cannot contain //.");
      want("use");
      if (lineEnd())
        throw {
          code: "expected-import",
          expected: { kind: "import", room: path?.value ?? "." },
          message: "Give use a name to bring in.",
          start: peek().start,
          end: peek().end,
        };
      if (!path && peek().value.startsWith("@")) return { kind: "requires", actor: name("@") };
      return { kind: "use", path, names: list(() => name()) };
    }
    if (first.value.startsWith("@")) return addressed();
    if (at("args") || at("inputs") || at("outputs")) return declaration();
    if (eat("summon")) return { kind: "summon", step: start() };
    if (at("ps") || at("exit")) return { kind: "word", action: pop() };
    if (at("pause") || at("resume") || at("stop") || at("kill")) {
      const action = pop();
      if (action.value === "stop" && eat("--request")) return { kind: "cancel", request: name() };
      const actor = name("@");
      return {
        kind: "control",
        action,
        actor,
        yes: ["stop", "kill"].includes(action.value) ? eat("--yes") : null,
      };
    }
    return start();
  }
  const lines = [];
  while (i < stream.length) {
    if (peek().kind === "break") {
      if (entry !== "script")
        errors.push({ ...peek(), code: "newline", message: "Submit one line." });
      pop();
      continue;
    }
    const first = peek();
    try {
      const parsed = line();
      if (!lineEnd())
        fail(
          peek(),
          peek().value.startsWith("//")
            ? "Move the comment to its own line."
            : "Unexpected text at the end of this line.",
        );
      if (entry === "child" && (parsed.kind !== "start" || parsed.alias))
        fail(parsed.alias ?? first, "Supply an unnamed step.");
      if (entry !== "script" && ["args", "inputs", "outputs", "requires"].includes(parsed.kind))
        fail(first, "Declare this in a script.");
      lines.push({ ...parsed, start: first.start, end: stream[i - 1].end });
    } catch (e) {
      if (!e.code) throw e;
      errors.push(e);
      while (!lineEnd()) pop();
    }
  }
  if (entry === "child" && !lines.length && !errors.length)
    errors.push({ code: "step", message: "Expected a step.", start: end, end });
  return { source, tokens, lines, errors };
}

// Normalize only sugar. Keep token identities and ordered fields until checked.
function normalize(tree) {
  return tree.lines.flatMap((line) =>
    line.kind === "use"
      ? line.names.map((name) => ({
          kind: "import",
          room: line.path?.value ?? ".",
          name,
          origin: line,
        }))
      : [line],
  );
}
function readFab(source, entry = "script", origin, delimiters = "") {
  const tree = parseFab(source, entry, origin, delimiters);
  const nodes = normalize(tree),
    errors = [...tree.errors];
  const inputs = nodes.filter((n) => n.kind === "inputs").flatMap((n) => n.items);
  function distinct(values) {
    const seen = new Set();
    for (const { key } of values ?? []) {
      if (seen.has(key.value))
        errors.push({
          code: "duplicate",
          message: "Already supplied " + key.value + ".",
          start: key.start,
          end: key.end,
        });
      seen.add(key.value);
    }
  }
  function checkNames(n) {
    distinct(n.fields);
    distinct(n.bindings);
    for (const { value } of n.fields ?? []) if (value.kind === "step") checkNames(value.child);
  }
  for (const n of nodes) {
    checkNames(n);
    distinct(n.items);
    for (const t of [n.to, n.cap?.otherwise]) {
      distinct(t?.map);
      if (
        entry === "script" &&
        t?.kind === "question" &&
        !inputs.some((i) => i.input.value === t.input.value.slice(1))
      ) {
        errors.push({
          code: "question-without-answer",
          message: "No public input answers " + t.input.value + ".",
          start: t.question.start,
          end: t.input.end,
        });
      }
    }
  }
  return { tree, nodes, errors };
}
export { readFab, parseFab, normalize, fail };
