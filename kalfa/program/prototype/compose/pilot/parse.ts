// PROTOTYPE, throwaway, never merged. fabsh's parser: one line of text to a tree, with a column range on every word.
// Pure: no Effect, no program, no declarations. A checker (check.ts, compose/check.ts) gives the tree its meaning.
//
// The grammar, the most explicit form only:
//   line      = statement (";" statement)*                          `//` starts a comment; a newline is a space
//   statement = args | gate | chain | joins
//   args      = "args" ("--" name type)*                              a script's args, first statement (tryout 3)
//   gate      = count "of" "(" member ("," member)* ")" ("." case)? "as" name ("stop" "open")? "{" routes "}"
//   count     = N | "all" | "first"            member = step | step "[*]"      (tryout 3, all spellings are placeholders)
//   chain     = step ("|" step)*
//   step      = program ("." input)? ("--" arg value)* ("as" name ("[" key "]")?)? ("{" (route ("," route)*)? "}")?
//   route     = case ("max" N)? "->" target ("&" target)*          inside a step's braces
//   joins     = "{" join ("," join)* "}"                              a block of its own
//   join      = step "." case ("&" step "." case)* ("max" N)? "->" target ("&" target)*
//   target    = ("done" | "stopped" | step ("[" path "]")? "." input) mapping?    `r[owners].check`: one per item
//   mapping   = "{" field ("," field)* "}"                            the value sent is exactly these fields
//   field     = name (":" expr)?                                      `{ head }` is short for `{ head: head }`
//   expr      = path | "$" name | "text" | number | "[" expr ("," expr)* "]" | mapping   a mapping builds a record
//   path      = name ("." name | "[]")*                               `comments[].text`: each comment's text
//   value     = word | @handle | number | "text" | "$" name           an arg's value; `$name` is the script's arg

export type Span = readonly [from: number, to: number];

export interface Word {
  readonly text: string;
  readonly span: Span;
}

export interface Arg {
  readonly name: Word;
  readonly value: Word;
}

/** One part of a mapping's right side. */
export type Expr =
  | { readonly _tag: "path"; readonly parts: ReadonlyArray<Word | { readonly each: Span }>; readonly span: Span }
  | { readonly _tag: "var"; readonly name: Word; readonly span: Span }
  | { readonly _tag: "text"; readonly word: Word; readonly span: Span }
  | { readonly _tag: "number"; readonly word: Word; readonly span: Span }
  | { readonly _tag: "list"; readonly items: ReadonlyArray<Expr>; readonly span: Span }
  | { readonly _tag: "record"; readonly map: Mapping; readonly span: Span };

export interface Mapping {
  readonly fields: ReadonlyArray<{ readonly name: Word; readonly expr: Expr }>;
  readonly span: Span;
}

export type Target =
  | { readonly _tag: "end"; readonly word: Word; readonly map?: Mapping; readonly span: Span }
  | {
      readonly _tag: "input";
      readonly step: Word;
      readonly input: Word;
      readonly map?: Mapping;
      readonly span: Span;
      /** `r[owners].check`: the answer's list that names the family's keys. */
      readonly each?: Expr;
    };

export interface Route {
  /** One case for a step's own route; for a join, each `step.case` that must all arrive. */
  readonly when: ReadonlyArray<{ readonly step?: Word; readonly case: Word }>;
  readonly max?: Word;
  readonly to: ReadonlyArray<Target>;
  readonly span: Span;
}

export interface Step {
  readonly program: Word;
  readonly input?: Word;
  readonly args: ReadonlyArray<Arg>;
  readonly as?: Word;
  /** `as r[owner]`: the step is a family, one per key, and `owner` is the key's name in this step's args. */
  readonly key?: Word;
  readonly routes: ReadonlyArray<Route>;
  readonly span: Span;
}

export interface Gate {
  readonly _tag: "gate";
  readonly count: Word;
  readonly members: ReadonlyArray<{ readonly name: Word; readonly all: boolean }>;
  readonly answer?: Word;
  readonly as?: Word;
  readonly stopOpen?: Span;
  readonly routes: ReadonlyArray<Route>;
  readonly span: Span;
}

export type Statement =
  | { readonly _tag: "chain"; readonly steps: ReadonlyArray<Step> }
  | { readonly _tag: "joins"; readonly routes: ReadonlyArray<Route> }
  | { readonly _tag: "args"; readonly args: ReadonlyArray<{ readonly name: Word; readonly type: Word }>; readonly span: Span }
  | Gate;

export interface Line {
  readonly text: string;
  readonly statements: ReadonlyArray<Statement>;
}

export interface Problem {
  readonly span: Span;
  readonly message: string;
  readonly expected: string;
  readonly found: string;
  /** The nearest sheet form, or the habit this looks like and what to write instead (tryout 3, D28). */
  readonly hint?: string;
}

type Token = { readonly kind: string; readonly text: string; readonly span: Span };

const TOKEN =
  /\s+|(?<comment>\/\/[^\n]*)|(?<arrow>->)|(?<flag>--[a-z][a-z0-9-]*)|(?<each>\[\])|(?<punct>[|{},;.&:[\]()*])|(?<handle>@[a-z][a-z0-9-]*)|(?<var>\$[a-z][a-z0-9_]*)|(?<number>\d+(?:\.\d+)?)|(?<word>[A-Za-z_][A-Za-z0-9_-]*)|(?<string>"[^"]*")|(?<bad>\S)/gy;

const tokenize = (text: string): Array<Token> => {
  const out: Array<Token> = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m !== null && m[0] !== ""; m = TOKEN.exec(text)) {
    const kind = Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0];
    if (kind !== undefined && kind !== "comment") out.push({ kind, text: m[0], span: [m.index, m.index + m[0].length] });
  }
  return out;
};

class Stop {
  readonly problem: Problem;
  constructor(problem: Problem) {
    this.problem = problem;
  }
}

export const parse = (
  text: string,
):
  | { readonly _tag: "parsed"; readonly line: Line }
  | { readonly _tag: "failed"; readonly problems: ReadonlyArray<Problem> } => {
  const tokens = tokenize(text);
  let at = 0;
  const end: Span = [text.length, text.length];
  const peek = () => tokens[at];
  // The sheet form being read now, so that any failure can name the nearest one (tryout 3, D28).
  let form = "";
  const FORM = {
    step: "a step is `program --arg value as name { answer -> step.input }`, for example `review --by @kit as r { approved -> done }`",
    route: "a route is `answer -> step.input { field: path }`, `answer -> done`, or `answer max 2 -> step.input`",
    wait: "a wait block is `{ a.approved & b.green -> m.go { head: b.sha } }`: every answer in it must arrive",
    count: "a count gate is `2 of (r1, r2, r3).approved as q { met -> m.go { head: commit }, unmet -> stopped }`",
    all: "a gate over a family is `all of (r[*]).approved as q { met -> ..., unmet -> stopped, empty -> stopped, limit -> stopped }`",
    first: "a race is `first of (r1, r2) as w stop open { approved -> m.go { head: commit }, changes -> stopped }`",
    family: "a family is `review --by owner as r[owner]`; send to it with `pushed -> r[owners].check { commit: head }`",
    args: "the args line comes first: `args --ticket integer ; build --ticket $ticket as b { ... }`",
    mapping: 'a mapping is `{ field: path, other: "text" }`: write both sides of every field',
  } as const;
  const HABIT_WORDS: Record<string, string> = {
    for: "a line has no loop; one step per item of a list is a family: `review --by owner as r[owner]`, sent to with `r[owners].check`",
    foreach: "a line has no loop; one step per item of a list is a family: `review --by owner as r[owner]`, sent to with `r[owners].check`",
    each: "a line has no loop; one step per item of a list is a family: `review --by owner as r[owner]`, sent to with `r[owners].check`",
    while: "a line has no loop; a repeat is a route back with a cap: `red max 3 -> b.fix { ... }`",
    if: "a line has no `if`; each answer has its own route: `a { yes -> s.input, no -> stopped }`",
    else: "a line has no `else`; each answer has its own route: `a { yes -> s.input, no -> stopped }`",
    then: "a line has no `then`; a route is `answer -> step.input`",
    any: "write the count first: `2 of (r1, r2, r3).approved as q { met -> ..., unmet -> ... }`",
    quorum: "write the count first: `2 of (r1, r2, r3).approved as q { met -> ..., unmet -> ... }`",
    majority: "write the count first: `2 of (r1, r2, r3).approved as q { met -> ..., unmet -> ... }`",
    parallel: "to start several steps at once send one answer to all: `pushed -> r1.check & c.run`",
    stop: "`stop open` goes after a race's name: `first of (r1, r2) as w stop open { ... }`",
    open: "`stop open` goes after a race's name: `first of (r1, r2) as w stop open { ... }`",
    of: "a gate starts with its count: `2 of (r1, r2, r3).approved as q { ... }`, `all of (r[*])...` or `first of (r1, r2)...`",
    retry: "a repeat is a route back with a cap: `red max 3 -> b.fix { ... }`",
    wait: "to wait for several answers use a block of its own: `{ a.approved & b.green -> m.go { ... } }`",
  };
  const habit = (t: Token | undefined, next: Token | undefined): { message?: string; hint: string } | undefined => {
    if (t === undefined) return undefined;
    const touching = next !== undefined && next.span[0] === t.span[1];
    if (t.text === "&" && next?.text === "&" && touching) return { message: "`&&` is not fabsh", hint: "steps are separated by `;`: `a { ... } ; b { ... }`. A single `&` sends one answer to several steps: `pushed -> r1.check & c.run`" };
    if (t.text === "|" && next?.text === "|" && touching) return { message: "`||` is not fabsh", hint: "a choice is one route per answer: `a { yes -> s.input, no -> stopped }`; to take whichever answers first, use `first of (r1, r2) as w { ... }`" };
    if (t.text === "|" && (form === FORM.wait || form === FORM.route)) return { message: "`|` is not an `or`", hint: `${form === FORM.wait ? "a wait block needs every answer in it (`&`); " : ""}to take whichever answer comes first use \`first of (r1, r2) as w { ... }\`, or give each answer its own route` };
    if (t.text === ":" && (at === 1 || tokens[at - 2]?.text === ";")) return { message: "a line has no name", hint: "the script's name is given where you save it; start with the first step, for example `build --ticket 7 as b { ... }`" };
    if (t.text === "(" || t.text === ")") return { hint: "parentheses only list a gate's steps: `2 of (r1, r2, r3).approved as q { ... }`" };
    if (t.kind === "word" && HABIT_WORDS[t.text]) return { hint: HABIT_WORDS[t.text]! };
    return undefined;
  };
  const fail = (expected: string, shape: string = form): never => {
    const t = peek();
    const h = habit(t, tokens[at + 1]);
    throw new Stop({
      span: t?.span ?? end,
      message: h?.message ?? (t?.kind === "word" && HABIT_WORDS[t.text] ? `\`${t.text}\` is not allowed here` : `expected ${expected}`),
      expected,
      found: t === undefined ? "the end of the line" : `\`${t.text}\``,
      ...((h?.hint ?? shape) ? { hint: h?.hint ?? shape } : {}),
    });
  };
  const within = <A>(f: string, run: () => A): A => {
    const saved = form;
    form = f;
    const out = run();
    form = saved;
    return out;
  };
  const isText = (s: string) => peek()?.text === s;
  const take = (s: string) => (isText(s) ? tokens[at++]! : fail(`\`${s}\``));
  const lastEnd = () => tokens[at - 1]!.span[1];
  const word = (what: string): Word => {
    const t = peek();
    if (t?.kind !== "word") return fail(what);
    at++;
    return { text: t.text, span: t.span };
  };
  const value = (): Word => {
    const t = peek();
    if (t === undefined || !["word", "handle", "number", "string", "var"].includes(t.kind)) return fail("a value");
    at++;
    return { text: t.kind === "string" ? t.text.slice(1, -1) : t.text, span: t.span };
  };

  const expr = (): Expr => {
    const t = peek();
    if (t?.kind === "var") {
      at++;
      return { _tag: "var", name: { text: t.text.slice(1), span: t.span }, span: t.span };
    }
    if (t?.kind === "string") {
      at++;
      return { _tag: "text", word: { text: t.text.slice(1, -1), span: t.span }, span: t.span };
    }
    if (t?.kind === "number") {
      at++;
      return { _tag: "number", word: { text: t.text, span: t.span }, span: t.span };
    }
    if (isText("{")) {
      const map = mapping();
      return { _tag: "record", map, span: map.span };
    }
    if (isText("[")) {
      const start = tokens[at++]!.span[0];
      const items = [expr()];
      while (isText(",")) {
        at++;
        items.push(expr());
      }
      take("]");
      return { _tag: "list", items, span: [start, lastEnd()] };
    }
    const first = word('a field, `$name`, "text", a number or `[`');
    const parts: Array<Word | { each: Span }> = [first];
    for (;;) {
      if (peek()?.kind === "each") {
        parts.push({ each: tokens[at++]!.span });
      } else if (isText(".")) {
        at++;
        parts.push(word("a field name after `.`"));
      } else break;
    }
    return { _tag: "path", parts, span: [first.span[0], lastEnd()] };
  };

  const mapping = (): Mapping => within(FORM.mapping, () => {
    const start = take("{").span[0];
    const fields: Array<{ name: Word; expr: Expr }> = [];
    do {
      if (fields.length) at++;
      const name = word("a field name");
      if (isText(":")) {
        at++;
        fields.push({ name, expr: expr() });
      } else {
        fields.push({ name, expr: { _tag: "path", parts: [name], span: name.span } });
      }
    } while (isText(","));
    take("}");
    return { fields, span: [start, lastEnd()] };
  });

  const target = (): Target => {
    const first = word("`done`, `stopped` or step.input");
    if ((first.text === "done" || first.text === "stopped") && !isText(".")) {
      const map = isText("{") ? mapping() : undefined;
      return { _tag: "end", word: first, ...(map ? { map } : {}), span: [first.span[0], lastEnd()] };
    }
    let each: Expr | undefined;
    if (isText("[")) {
      at++;
      each = within(FORM.family, () => expr());
      take("]");
    }
    take(".");
    const input = word("an input name after `.`");
    const map = isText("{") ? mapping() : undefined;
    return { _tag: "input", step: first, input, ...(each ? { each } : {}), ...(map ? { map } : {}), span: [first.span[0], lastEnd()] };
  };

  const rest = (start: number, when: Route["when"]): Route => {
    let max: Word | undefined;
    if (isText("max")) {
      at++;
      const t = peek();
      if (t?.kind !== "number") return fail("a number after `max`");
      at++;
      max = { text: t.text, span: t.span };
    }
    take("->");
    const to = [target()];
    while (isText("&")) {
      at++;
      to.push(target());
    }
    return { when, ...(max ? { max } : {}), to, span: [start, lastEnd()] };
  };

  const stepRoute = (): Route =>
    within(FORM.route, () => {
      const kase = word("an answer name");
      return rest(kase.span[0], [{ case: kase }]);
    });

  const join = (): Route => within(FORM.wait, () => {
    const when: Array<{ step: Word; case: Word }> = [];
    do {
      if (when.length) at++;
      const step = word("step.answer");
      take(".");
      when.push({ step, case: word("an answer name after `.`") });
    } while (isText("&"));
    return rest(when[0]!.step.span[0], when);
  });

  const braces = <A>(item: () => A): Array<A> => {
    take("{");
    const items = [item()];
    while (isText(",")) {
      at++;
      items.push(item());
    }
    take("}");
    return items;
  };

  const step = (): Step => within(FORM.step, () => {
    const program = word("a program name");
    let input: Word | undefined;
    if (isText(".")) {
      at++;
      input = word("an input name after `.`");
    }
    const args: Array<Arg> = [];
    while (peek()?.kind === "flag") {
      const flag = tokens[at++]!;
      args.push({ name: { text: flag.text.slice(2), span: flag.span }, value: value() });
    }
    let as: Word | undefined;
    let key: Word | undefined;
    if (isText("as")) {
      at++;
      as = word("a name after `as`");
      if (isText("[")) {
        at++;
        key = within(FORM.family, () => word("the key's name"));
        take("]");
      }
    }
    // `{ }` is a step with no routes: an agent wrote it unasked, and it says nothing wrong
    const routes = isText("{") && tokens[at + 1]?.text === "}" ? (at += 2, []) : isText("{") ? braces(stepRoute) : [];
    return {
      program,
      ...(input ? { input } : {}),
      args,
      ...(as ? { as } : {}),
      ...(key ? { key } : {}),
      routes,
      span: [program.span[0], lastEnd()],
    };
  });

  const argsLine = (): Statement =>
    within(FORM.args, () => {
      const start = tokens[at++]!.span[0];
      const list: Array<{ name: Word; type: Word }> = [];
      while (peek()?.kind === "flag") {
        const flag = tokens[at++]!;
        list.push({ name: { text: flag.text.slice(2), span: flag.span }, type: word("a type: integer, number, string or boolean") });
      }
      return { _tag: "args", args: list, span: [start, lastEnd()] };
    });

  const gateAhead = () => {
    const t = peek();
    return tokens[at + 1]?.text === "of" && (t?.kind === "number" || t?.text === "all" || t?.text === "first");
  };

  const gate = (): Gate => {
    const count = tokens[at++]!;
    at++; // `of`
    return within(count.text === "all" ? FORM.all : count.text === "first" ? FORM.first : FORM.count, () => {
      if (!isText("(")) fail("`(` after `of`: a gate lists its steps in parentheses");
      at++;
      const members: Array<{ name: Word; all: boolean }> = [];
      do {
        if (members.length) at++;
        const name = word("a step name");
        let all = false;
        if (isText("[")) {
          at++;
          take("*");
          take("]");
          all = true;
        }
        members.push({ name, all });
      } while (isText(","));
      take(")");
      let answer: Word | undefined;
      if (isText(".")) {
        at++;
        answer = word("an answer name after `.`");
      }
      if (!isText("as")) fail("`as` and a name for the gate");
      at++;
      const as = word("a name after `as`");
      let stopOpen: Span | undefined;
      if (isText("stop")) {
        const s = tokens[at++]!;
        take("open");
        stopOpen = [s.span[0], lastEnd()];
      }
      const routes = braces(stepRoute);
      return {
        _tag: "gate",
        count: { text: count.text, span: count.span },
        members,
        ...(answer ? { answer } : {}),
        as,
        ...(stopOpen ? { stopOpen } : {}),
        routes,
        span: [count.span[0], lastEnd()],
      };
    });
  };

  const statement = (): Statement => {
    const first = peek();
    const second = tokens[at + 1];
    if (first?.kind === "word" && HABIT_WORDS[first.text] && (second?.kind === "word" || second?.kind === "number") && second.text !== "as" && second.text !== "of") {
      fail("a program name", FORM.step);
    }
    if (peek()?.text === "args" && (tokens[at + 1]?.kind === "flag" || tokens[at + 1]?.text === ";" || tokens[at + 1] === undefined)) return argsLine();
    if (gateAhead()) return gate();
    if (isText("{")) return { _tag: "joins", routes: braces(join) };
    const steps = [step()];
    while (isText("|")) {
      at++;
      steps.push(step());
    }
    return { _tag: "chain", steps };
  };

  try {
    const bad = tokens.find((t) => t.kind === "bad");
    if (bad) {
      const hints: Record<string, string> = {
        "=": "a route is written `answer -> step.input`, and a field `name: path`",
        "<": "a route is written `answer -> step.input`",
        ">": "a route is written `answer -> step.input`",
        "'": 'text goes in double quotes: `"ship it?"`',
        "!": "there is no `not`: give the other answer its own route",
        "?": "there is no `?`; an optional field is marked on the program's card",
        "#": "a comment starts with `//`",
      };
      throw new Stop({
        span: bad.span,
        message: "a character fabsh does not read",
        expected: "a word, a value or one of | { } , ; . & -> : [ ] ( )",
        found: `\`${bad.text}\``,
        hint: hints[bad.text] ?? "a line is made of steps, `{ ... }` routes, `;`, `&` and `->`",
      });
    }
    const statements = [statement()];
    while (isText(";")) {
      at++;
      if (at < tokens.length) statements.push(statement());
    }
    if (at < tokens.length) fail("`;` or the end of the line", "a line is steps, wait blocks and gates separated by `;`: `build ... as b { ... } ; review ... as r { ... } ; { a.x & b.y -> ... }`");
    return { _tag: "parsed", line: { text, statements } };
  } catch (e) {
    if (e instanceof Stop) return { _tag: "failed", problems: [e.problem] };
    throw e;
  }
};
