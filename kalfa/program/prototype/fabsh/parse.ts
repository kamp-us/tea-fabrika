// PROTOTYPE, throwaway, never merged. fabsh's parser: one line of text to a tree, with a column range on every word.
// Pure: no Effect, no program, no declarations. The checker (check.ts) gives the tree its meaning.
//
// The grammar, the most explicit form only:
//   line      = statement (";" statement)*
//   statement = chain | joins
//   chain     = step ("|" step)*
//   step      = program ("." input)? ("--" arg value)* ("as" name)? ("{" route ("," route)* "}")?
//   route     = case ("max" N)? "->" target ("&" target)*          inside a step's braces
//   joins     = "{" join ("," join)* "}"                              a block of its own
//   join      = step "." case ("&" step "." case)* ("max" N)? "->" target ("&" target)*
//   target    = "done" | "stopped" | step "." input

export type Span = readonly [from: number, to: number];

export interface Word {
  readonly text: string;
  readonly span: Span;
}

export interface Arg {
  readonly name: Word;
  readonly value: Word;
}

export type Target =
  | { readonly _tag: "end"; readonly word: Word }
  | { readonly _tag: "input"; readonly step: Word; readonly input: Word; readonly span: Span };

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
  readonly routes: ReadonlyArray<Route>;
  readonly span: Span;
}

export type Statement =
  | { readonly _tag: "chain"; readonly steps: ReadonlyArray<Step> }
  | { readonly _tag: "joins"; readonly routes: ReadonlyArray<Route> };

export interface Line {
  readonly text: string;
  readonly statements: ReadonlyArray<Statement>;
}

export interface Problem {
  readonly span: Span;
  readonly message: string;
  readonly expected: string;
  readonly found: string;
}

type Token = { readonly kind: string; readonly text: string; readonly span: Span };

const TOKEN =
  /\s+|(?<arrow>->)|(?<flag>--[a-z][a-z0-9-]*)|(?<punct>[|{},;.&])|(?<handle>@[a-z][a-z0-9-]*)|(?<number>\d+(?:\.\d+)?)|(?<word>[a-z][a-z0-9-]*)|(?<string>"[^"]*")|(?<bad>\S)/gy;

const tokenize = (text: string): Array<Token> => {
  const out: Array<Token> = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m !== null && m[0] !== ""; m = TOKEN.exec(text)) {
    const kind = Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0];
    if (kind !== undefined) out.push({ kind, text: m[0], span: [m.index, m.index + m[0].length] });
  }
  return out;
};

class Stop {
  readonly problem: Problem;
  constructor(problem: Problem) {
    this.problem = problem;
  }
}

export const parse = (text: string): { readonly _tag: "parsed"; readonly line: Line } | { readonly _tag: "failed"; readonly problems: ReadonlyArray<Problem> } => {
  const tokens = tokenize(text);
  let at = 0;
  const end: Span = [text.length, text.length];
  const peek = () => tokens[at];
  const fail = (expected: string): never => {
    const t = peek();
    throw new Stop({
      span: t?.span ?? end,
      message: `expected ${expected}`,
      expected,
      found: t === undefined ? "the end of the line" : `\`${t.text}\``,
    });
  };
  const isText = (s: string) => peek()?.text === s;
  const take = (s: string) => (isText(s) ? tokens[at++] : fail(`\`${s}\``));
  const word = (what: string): Word => {
    const t = peek();
    if (t?.kind !== "word") return fail(what);
    at++;
    return { text: t.text, span: t.span };
  };
  const value = (): Word => {
    const t = peek();
    if (t === undefined || !["word", "handle", "number", "string"].includes(t.kind)) return fail("a value");
    at++;
    return { text: t.kind === "string" ? t.text.slice(1, -1) : t.text, span: t.span };
  };

  const target = (): Target => {
    const first = word("`done`, `stopped` or step.input");
    if ((first.text === "done" || first.text === "stopped") && !isText(".")) return { _tag: "end", word: first };
    take(".");
    const input = word("an input name after `.`");
    return { _tag: "input", step: first, input, span: [first.span[0], input.span[1]] };
  };

  const rest = (start: number, when: Route["when"]): Route => {
    let max: Word | undefined;
    if (isText("max")) {
      at++;
      const t = peek();
      if (t?.kind !== "number") fail("a number after `max`");
      at++;
      max = { text: t!.text, span: t!.span };
    }
    take("->");
    const to = [target()];
    while (isText("&")) {
      at++;
      to.push(target());
    }
    const last = to[to.length - 1]!;
    return { when, ...(max ? { max } : {}), to, span: [start, last._tag === "end" ? last.word.span[1] : last.span[1]] };
  };

  const stepRoute = (): Route => {
    const kase = word("an answer name");
    return rest(kase.span[0], [{ case: kase }]);
  };

  const join = (): Route => {
    const when: Array<{ step: Word; case: Word }> = [];
    do {
      if (when.length) at++;
      const step = word("step.answer");
      take(".");
      when.push({ step, case: word("an answer name after `.`") });
    } while (isText("&"));
    return rest(when[0]!.step.span[0], when);
  };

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

  const step = (): Step => {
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
    if (isText("as")) {
      at++;
      as = word("a name after `as`");
    }
    const routes = isText("{") ? braces(stepRoute) : [];
    const endAt = tokens[at - 1]!.span[1];
    return { program, ...(input ? { input } : {}), args, ...(as ? { as } : {}), routes, span: [program.span[0], endAt] };
  };

  const statement = (): Statement => {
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
    if (bad) throw new Stop({ span: bad.span, message: "a character fabsh does not read", expected: "a word, a value or one of | { } , ; . & ->", found: `\`${bad.text}\`` });
    const statements = [statement()];
    while (isText(";")) {
      at++;
      statements.push(statement());
    }
    if (at < tokens.length) fail("`|`, `;` or the end of the line");
    return { _tag: "parsed", line: { text, statements } };
  } catch (e) {
    if (e instanceof Stop) return { _tag: "failed", problems: [e.problem] };
    throw e;
  }
};
