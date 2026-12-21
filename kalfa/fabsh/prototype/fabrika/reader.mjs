// Reused handwritten parser from the approved fabsh reader trial:
// https://github.com/kamp-us/tea-fabrika/blob/9227e84e7dcec2d418bc2b97e4f1fb5510a85ad7/kalfa/fabsh/prototype/parser/reader.mjs
// The 3793 trial adds relative rooms and the later args default syntax.
// All offsets, grammar rules, recovery and normalized node shapes come from the archived reader.
// Throwaway. A document keeps the original text. Offsets count UTF-16 units.
// A nested step shares the source and scanner with its caller.
function fail(at, message, code = "syntax") {
  throw { code, message, start: at.start, end: at.end };
}
function scan(text, delimiters = "()") {
  const tokens = [],
    errors = [];
  let i = 0,
    first = true;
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
      tokens.push({ kind, value: text.slice(a, i), start: a, end: i, ...extra });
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
              start: b,
              end: i,
            });
          } else {
            value += text[i++];
            continue;
          }
        }
        value += q;
      }
      if (!closed)
        errors.push({
          code: "quote",
          message: "Close this quote before the end of the line.",
          start: a,
          end: a + 1,
        });
      emit("quoted", { value });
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
  return { tokens, errors, end: i };
}

// A step can arrive whole as a value. Both reading and checking enforce this trial limit.
function enterStep(depth, at) {
  if (depth >= 64) fail(at, "Steps are nested too deeply in this trial.", "depth");
  return depth + 1;
}
function parseFab(source, entry, delimiters = "()", offer) {
  const [open, close] = delimiters;
  const { tokens, errors, end } = scan(source, delimiters);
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
    const pairs = at("}")
      ? []
      : list(() => {
          const key = name();
          want(":");
          return { key, value: name(roles ? "@" : "") };
        });
    want("}");
    return pairs;
  }
  let nesting = 0;
  function args(program) {
    const fields = [];
    for (;;) {
      if (program && (flag() || lineEnd() || at(close)))
        offer?.(peek(), { kind: "argument", program: program.value, fields });
      if (!flag()) break;
      const key = name("--");
      if (key.end === peek().start && !lineEnd())
        fail(peek(), "Separate the argument and value with a space.");
      if (program && !flag())
        offer?.(peek(), { kind: "value", program: program.value, key: key.value });
      if (flag() || lineEnd()) fail(peek(), "Give " + key.value + " a value.");
      let t = peek();
      if (open && at(open)) {
        const left = pop();
        nesting = enterStep(nesting, left);
        let child;
        try {
          child = line(true);
        } finally {
          nesting--;
        }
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
    offer?.(peek(), { kind: "program" });
    const program = peek().value.startsWith("$") ? name("$") : name(),
      fields = args(program);
    const bindings = eat("with") ? pairs(true) : [];
    const as = eat("as");
    if (as && !nesting) offer?.(peek(), { kind: "new-name" });
    const alias = as ? name() : null;
    return { kind: "start", program, fields, bindings, alias };
  }
  function target(actor, sourceEvent) {
    if (lineEnd() || peek().value.startsWith("@"))
      offer?.(peek(), { kind: "destination", actor: actor.value, event: sourceEvent.value });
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
    if (eat("!")) return { kind: "ending", event, map: at("{") ? pairs(false) : null };
    return { kind: "event", event, map: at("{") ? pairs(false) : null };
  }
  function addressed() {
    offer?.(peek(), { kind: "address" });
    const actor = name("@");
    if (!eat(":")) {
      offer?.(peek(), { kind: "input", actor: actor.value });
      return { kind: "input", actor, input: name(), fields: args() };
    }
    const expected = { kind: "event", actor: actor.value };
    offer?.(peek(), expected);
    if (lineEnd() || !validName(peek().value) || peek().kind !== "word") {
      throw {
        code: "expected-event",
        expected,
        message: "Choose an event from " + actor.value + ".",
        start: peek().start,
        end: peek().end,
      };
    }
    const event = name();
    want("->");
    const to = target(actor, event);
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
      cap = { count, refill, otherwise: target(actor, event) };
      if (at("then")) fail(peek(), "This edge already has a fallback.", "second-then");
    }
    return { kind: "edge", actor, event, to, cap };
  }
  // A default is literal data or a reference to a setting, never a call.
  function argumentDefault() {
    const t = peek();
    if (t.kind === "quoted") return pop();
    if (t.value.startsWith("@")) return qualified(true);
    if (flag() || lineEnd()) fail(t, "Give the argument a default value.");
    word("a default value");
    if ([...t.value].some((c) => ";&|<>`$()".includes(c))) fail(t, "Quote this value.");
    return t;
  }
  function declaration() {
    const kind = pop().value,
      items = [];
    function more(n) {
      const t = peek(n),
        next = peek(n + 1);
      if (t.kind !== "word") return false;
      // At the start of a new line, a path such as /public/v.2 is not a field.
      if (n === 1 && (t.value === "from" || t.value === "use")) return false;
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
        const type = !lineEnd() && !flag() && !at("=") ? qualified() : null;
        const defaultValue = eat("=") ? argumentDefault() : null;
        items.push({ key, type, defaultValue });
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
  function line(inStep = false) {
    const first = peek();
    if (first.kind === "post") return { kind: "post", body: pop() };
    if (inStep && (at("from") || at("use")))
      fail(first, "A step needs one unnamed program call. Put declarations on their own lines.");
    if (eat("from")) {
      const room = { kind: "room" };
      offer?.(peek(), room);
      if (lineEnd())
        throw {
          code: "expected-room",
          expected: room,
          message: "Choose a room. A dot means the room this line is in.",
          start: peek().start,
          end: peek().start,
        };
      const path = word("a room path");
      if (
        ![".", ".."].includes(path.value) &&
        !["/", "~/", "./", "../"].some((prefix) => path.value.startsWith(prefix))
      )
        fail(path, "Use a project or relative room path.");
      if (path.value.includes("//")) fail(path, "A room path cannot contain //.");
      want("use");
      const names = list(() => {
        const t = peek();
        const expected = { kind: "import", room: path.value };
        offer?.(t, expected);
        if (lineEnd())
          throw {
            code: "expected-import",
            expected,
            message:
              "Give a name to bring in from " +
              (path.value === "." ? "this room" : path.value) +
              ".",
            start: t.start,
            end: t.start,
          };
        if (t.kind === "word" && t.value.startsWith("@"))
          fail(t, "Give a program or script name here. Actor names do not belong in an import.");
        return name();
      });
      return { kind: "imports", path, names };
    }
    if (eat("use")) {
      const t = peek();
      const expected = { kind: "actor" };
      if (entry === "script") offer?.(t, expected);
      if (entry === "script" && (lineEnd() || at("@")))
        throw {
          code: "expected-actor",
          expected,
          message: "Name a required actor, as in “use @github”.",
          start: t.start,
          end: lineEnd() ? t.start : t.end,
        };
      if (t.kind === "word" && t.value.startsWith("@")) {
        if (entry !== "script") fail(first, "Only a script can declare a required actor.");
        return { kind: "requires", actor: name("@") };
      }
      if (t.kind === "word" && validName(t.value)) {
        if (peek(1).value === ",")
          fail(first, "Put “from .” before “use” to bring in these names.", "missing-room");
        const extra =
          entry === "script" ? " To require an actor, write “use @" + t.value + "”." : "";
        fail(
          first,
          "To import from this room, write “from . use " + t.value + "”." + extra,
          "missing-room",
        );
      }
      fail(first, "Start an import with “from”, as in “from . use land”.", "missing-room");
    }
    if (first.value.startsWith("@")) return addressed();
    if (at("args") || at("inputs") || at("outputs")) return declaration();
    if (eat("summon")) return { kind: "summon", step: start() };
    if (at("ps") || at("exit")) return { kind: "word", action: pop() };
    if (at("pause") || at("resume") || at("stop") || at("kill")) {
      const action = pop();
      if (action.value === "stop" && eat("--request")) return { kind: "cancel", request: name() };
      offer?.(peek(), { kind: "process", action: action.value });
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
      if (entry !== "script" && ["args", "inputs", "outputs"].includes(parsed.kind))
        fail(first, "Declare this in a script.");
      lines.push({ ...parsed, start: first.start, end: stream[i - 1].end });
    } catch (e) {
      if (!e.code) throw e;
      errors.push(e);
      while (!lineEnd()) pop();
    }
  }
  return { source, tokens, lines, errors };
}

// Normalize only sugar. Keep token identities and ordered fields until checked.
function normalize(tree) {
  return tree.lines.flatMap((line) =>
    line.kind === "imports"
      ? line.names.map((name) => ({
          kind: "import",
          room: line.path.value,
          name,
          origin: line,
        }))
      : [line],
  );
}
function readFab(source, entry = "script", delimiters = "()") {
  const tree = parseFab(source, entry, delimiters);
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
    checkNames(n.kind === "summon" ? n.step : n);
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
export { readFab, parseFab, normalize, fail, enterStep };
