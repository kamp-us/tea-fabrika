// Throwaway: probe B of ticket 4078. Nothing here goes to main.
//
// Reads one `.fab.ts` file with the TypeScript 7 API and says whether the table its setup returns has exactly one function for each declared
// input. It looks at the one place a table can come from, `<declaration>.of({ ... })` in a `return` of the setup, and it knows each name by its
// symbol, never by its text. What it does not understand it refuses, with the place and the reason.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { relative, resolve } from "node:path";

import {
  type ArrowFunction,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type MethodDeclaration,
  type Node,
  NodeFlags,
  type SourceFile,
  type Statement,
  SyntaxKind,
} from "typescript/unstable/ast";
import * as is from "typescript/unstable/ast/is";
import {
  API,
  type Project,
  SignatureKind,
  type Symbol,
  SymbolFlags,
  type Type,
  TypeFlags,
} from "typescript/unstable/sync";

/** What the check proves, and of which bytes. `files` holds each file of the author's that the answer was read from. */
export interface Checked {
  readonly _tag: "checked";
  readonly entry: string;
  readonly handlers: ReadonlyArray<string>;
  readonly files: Readonly<Record<string, string>>;
}
/** Today's form: the handlers are a plain object, so `Program.bind` checks the loaded functions themselves. */
export interface Plain {
  readonly _tag: "plain";
  readonly entry: string;
}
export class Refused extends Error {
  readonly _tag = "refused";
  readonly reason: string;
  constructor(file: string, line: number, column: number, reason: string) {
    super(`${file}:${line}:${column} ${reason}`);
    this.reason = reason;
  }
}
export type Answer = Checked | Plain | Refused;

type Callable = ArrowFunction | FunctionExpression | FunctionDeclaration | MethodDeclaration;

export const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const quoted = (names: Iterable<string>) => [...names].map((name) => `"${name}"`).join(", ");

export class Checker {
  private readonly api: API;
  /** The text the compiler was given for each file of the author's, read once. The answer is about these bytes and no others. */
  private readonly given = new Map<string, { readonly text: string; readonly hash: string }>();
  private project!: Project;
  private known!: { implement: Symbol; make: Symbol; gen: Symbol };
  private readonly options: {
    readonly root: string;
    readonly config: string;
    readonly library: string;
    readonly isOwn: (file: string) => boolean;
  };

  constructor(options: {
    readonly root: string;
    /** The pack's own tsconfig.json. */
    readonly config: string;
    /** The host's `Program.ts`. The author's import has to lead here. */
    readonly library: string;
    /** Which files are the author's. The rest are packages. */
    readonly isOwn?: (file: string) => boolean;
  }) {
    const root = realpathSync(options.root);
    const config = resolve(options.config);
    const folder = realpathSync(resolve(config, ".."));
    this.options = {
      root,
      config,
      library: realpathSync(options.library),
      isOwn:
        options.isOwn ?? ((file) => file.startsWith(folder + "/") && !file.includes("node_modules")),
    };
    this.api = new API({
      cwd: root,
      fs: { readFile: (file) => (this.options.isOwn(file) ? this.read(file) : undefined) },
    });
    this.open({ openProjects: [config] });
  }

  private read(file: string) {
    const found = this.given.get(file);
    if (found) return found.text;
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch {
      return null;
    }
    const text = bytes.toString("utf8");
    this.given.set(file, { text, hash: digest(bytes) });
    return text;
  }

  private open(params: Parameters<API["updateSnapshot"]>[0]) {
    const project = this.api.updateSnapshot(params).getProject(this.options.config);
    if (!project) throw new Error("no project " + this.options.config);
    this.project = project;
    const { checker, program } = project;
    const library = program.getSourceFile(this.options.library);
    const module = library && checker.getSymbolAtLocation(library);
    if (!module) throw new Error("the project does not reach " + this.options.library);
    const member = (name: string) => {
      const found = checker.getMemberInModuleExports(module, name);
      if (!found) throw new Error("the library has no " + name);
      return this.original(found);
    };
    this.known = { implement: member("implement"), make: member("make"), gen: member("gen") };
  }

  /** Reads these files again, as after an edit. */
  changed(files: ReadonlyArray<string>) {
    for (const file of files) this.given.delete(file);
    this.open({ fileChanges: { changed: [...files] } });
  }

  close() {
    this.api.close();
  }

  check(entry: string): Answer {
    const file = realpathSync(entry);
    const source = this.project.program.getSourceFile(file);
    if (!source)
      return new Refused(this.shown(file), 1, 1, "This file is not in the pack's tsconfig.json.");
    const files = new Set([file]);
    try {
      const handlers = this.entry(source, files);
      if (!handlers) return { _tag: "plain", entry: file };
      return {
        _tag: "checked",
        entry: file,
        handlers,
        files: Object.fromEntries([...files].map((name) => [name, this.hashOf(name)])),
      };
    } catch (error) {
      if (error instanceof Refused) return error;
      throw error;
    }
  }

  /** What the compiler itself says of a file, to compare. */
  diagnostics(file: string): ReadonlyArray<string> {
    return this.project.program
      .getSemanticDiagnostics(realpathSync(file))
      .filter(({ category }) => category === 1)
      .map(({ code, text }) => `TS${code} ${text}`);
  }

  private hashOf(file: string) {
    const found = this.given.get(file);
    if (!found) throw new Error("not a file of the author's: " + file);
    return found.hash;
  }

  private shown(file: string) {
    return relative(this.options.root, file);
  }

  private refuse(node: Node, reason: string): never {
    const source = node.getSourceFile();
    const before = source.text.slice(0, node.getStart(source)).split("\n");
    throw new Refused(this.shown(source.fileName), before.length, before.at(-1)!.length + 1, reason);
  }

  // ---- names

  private original(symbol: Symbol) {
    return symbol.flags & SymbolFlags.Alias
      ? this.project.checker.getAliasedSymbol(symbol)
      : symbol;
  }

  /** The symbol an expression names, through imports: a plain name, or a member of a module such as `Program.make`. */
  private named(node: Expression): Symbol | undefined {
    const { checker } = this.project;
    const at = is.isPropertyAccessExpression(node)
      ? node.questionDotToken || !this.isModule(node.expression)
        ? undefined
        : node.name
      : is.isIdentifier(node)
        ? node
        : undefined;
    const found = at && checker.getSymbolAtLocation(at);
    const symbol = found && this.original(found);
    return symbol && !checker.isUnknownSymbol(symbol) ? symbol : undefined;
  }

  private isModule(node: Expression) {
    const symbol = is.isIdentifier(node) ? this.named(node) : undefined;
    return !!symbol && !!(symbol.flags & SymbolFlags.ValueModule);
  }

  private isCallTo(node: Expression, known: Symbol) {
    return is.isCallExpression(node) && !node.questionDotToken
      ? this.named(plain(node.expression))?.id === known.id
      : false;
  }

  /** The one `const` a symbol stands for, with its value, or why there is none. Only a `const` cannot change after it was read here. */
  private constant(symbol: Symbol, at: Node, files: Set<string>) {
    const [handle, ...more] = symbol.declarations;
    const node = more.length === 0 ? handle?.resolve(this.project) : undefined;
    if (!node) return undefined;
    this.own(node, at, files);
    if (!is.isVariableDeclaration(node) || !is.isIdentifier(node.name) || !node.initializer)
      return undefined;
    const list = node.parent;
    if (!is.isVariableDeclarationList(list) || (list.flags & NodeFlags.BlockScoped) !== NodeFlags.Const)
      return undefined;
    // A name read before its line has run is an error, and one in a `case` may never have run at all.
    const block = list.parent.parent;
    if (is.isCaseClause(block) || is.isDefaultClause(block)) return undefined;
    const isLater = node.getSourceFile() === at.getSourceFile() && node.pos > at.pos;
    if (isLater && !is.isSourceFile(block)) return undefined;
    return { node, value: plain(node.initializer) };
  }

  private own(node: Node, at: Node, files: Set<string>) {
    const { fileName, isDeclarationFile } = node.getSourceFile();
    if (isDeclarationFile || !this.options.isOwn(fileName))
      this.refuse(
        at,
        `This comes from ${this.shown(fileName)}, which is outside the pack${isDeclarationFile ? " and holds types alone" : ""}. The build can only check code it reads. Write it in the pack.`,
      );
    files.add(fileName);
  }

  /** The `const` at the end of a chain of plain names: `const d = declaration` is `declaration`. */
  private root(node: Expression, files: Set<string>): Symbol | undefined {
    const symbol = this.named(plain(node));
    if (!symbol) return undefined;
    const found = this.constant(symbol, node, files);
    if (!found) return undefined;
    return is.isIdentifier(found.value) || is.isPropertyAccessExpression(found.value)
      ? this.root(found.value, files)
      : symbol;
  }

  private exported(source: SourceFile, name: string) {
    const module = this.project.checker.getSymbolAtLocation(source);
    const found = module && this.project.checker.getMemberInModuleExports(module, name);
    return found ? this.original(found) : undefined;
  }

  // ---- the entry

  private entry(source: SourceFile, files: Set<string>): ReadonlyArray<string> | undefined {
    const [declared, made] = ["declaration", "implementation"].map((name) => {
      const symbol = this.exported(source, name);
      const found = symbol && this.constant(symbol, source, files);
      if (!found)
        this.refuse(source, `A program file exports \`${name}\` as one const. This one does not.`);
      return found;
    }) as [Found, Found];
    const { checker } = this.project;
    const call = made.value;
    if (!is.isCallExpression(call) || !this.isCallTo(call, this.known.implement))
      this.refuse(
        call,
        "`implementation` must be a call of `Program.implement` from @kalfa/program, written here.",
      );
    const [target, given] = call.arguments;
    if (!target || !given || call.arguments.some(is.isSpreadElement))
      this.refuse(call, "`Program.implement` needs the declaration and the setup, one by one.");

    const setup = this.setup(given, files);
    if (!setup) return undefined;

    const root = this.root(declared.node.name as Expression, files);
    const declaration = root && this.constant(root, target, files);
    if (!root || !declaration || !this.isCallTo(declaration.value, this.known.make))
      this.refuse(
        declared.node,
        "`declaration` must be a call of `Program.make` from @kalfa/program, written here.",
      );
    if (this.root(target, files)?.id !== root.id)
      this.refuse(target, "This is another declaration than the one this file exports.");

    const type = checker.getTypeOfSymbol(root);
    const inputs = type && this.member(type, "inputs");
    if (!inputs || isLoose(inputs) || checker.getIndexInfosOfType(inputs).length > 0)
      this.refuse(
        declaration.node,
        "The build cannot tell which inputs this declares. Write `inputs` as an object with its names in place, with no `any`.",
      );
    const names = checker.getPropertiesOfType(inputs).map(({ name }) => name);
    const wanted = this.wanted(type, declaration.node);
    this.services(given, wanted.setup, "Setup");

    const returns = this.returns(setup);
    for (const one of returns) this.table(one, root, names, wanted.handlers, files);
    return names;
  }

  /** The body of the generator that makes the table, or nothing for today's plain object. */
  private setup(given: Expression, files: Set<string>): FunctionExpression | undefined {
    const value = plain(given);
    const symbol = this.named(value);
    const found = symbol && this.constant(symbol, given, files);
    if (found) return this.setup(found.value, files);
    if (is.isObjectLiteralExpression(value)) return undefined;
    if (!is.isCallExpression(value) || !this.isCallTo(value, this.known.gen))
      this.refuse(
        value,
        "Setup must be `Program.gen(function* () { ... })`, written here or as one const. The build cannot see which table any other form returns.",
      );
    const [body, ...more] = value.arguments;
    if (
      !body ||
      more.length > 0 ||
      !is.isFunctionExpression(body) ||
      !body.asteriskToken ||
      body.parameters.length > 0
    )
      this.refuse(value, "Setup must be `Program.gen` of one `function* () { ... }`, and nothing after it.");
    return body;
  }

  private returns(setup: FunctionExpression) {
    const found: Array<Expression> = [];
    const visit = (node: Node): void => {
      if (isFunctionLike(node)) return;
      if (is.isReturnStatement(node)) {
        if (!node.expression) this.refuse(node, noTable);
        found.push(node.expression);
        return;
      }
      node.forEachChild(visit);
    };
    setup.body.forEachChild(visit);
    if (!ends(setup.body))
      this.refuse(
        setup.body.statements.at(-1) ?? setup,
        "Setup can end here without a table. End every path with `return declaration.of({ ... })`.",
      );
    return found;
  }

  private table(
    returned: Expression,
    root: Symbol,
    names: ReadonlyArray<string>,
    wanted: Type,
    files: Set<string>,
  ) {
    const call = plain(returned);
    const callee = is.isCallExpression(call) ? plain(call.expression) : undefined;
    if (
      !is.isCallExpression(call) ||
      call.questionDotToken ||
      !callee ||
      !is.isPropertyAccessExpression(callee) ||
      callee.questionDotToken ||
      callee.name.text !== "of"
    )
      this.refuse(returned, noTable);
    const owner = this.root(callee.expression, files);
    if (owner?.id !== root.id)
      this.refuse(
        callee.expression,
        owner
          ? `This is the table of \`${owner.name}\`. This program is \`${root.name}\`.`
          : "The build cannot tell whose table this is. Call `.of` on the declaration itself.",
      );
    const [literal, ...more] = call.arguments;
    const table = literal && plain(literal);
    if (!table || more.length > 0 || !is.isObjectLiteralExpression(table))
      this.refuse(
        literal ?? call,
        "Write the handlers in place: `.of({ name: handler, ... })`. The build does not follow a table made somewhere else.",
      );
    const seen = new Set<string>();
    for (const property of table.properties) {
      if (is.isSpreadAssignment(property))
        this.refuse(
          property,
          "A spread can add or replace any handler, so the build does not follow it. Name each handler here.",
        );
      const name = property.name && nameOf(property.name);
      if (name === undefined)
        this.refuse(
          property,
          "The build does not work out this handler name. Write a plain name in place: `name: handler`.",
        );
      if (seen.has(name)) this.refuse(property, `Handler "${name}" is here twice.`);
      seen.add(name);
      if (!names.includes(name))
        this.refuse(
          property,
          `There is no input "${name}". The inputs of \`${root.name}\` are ${quoted(names)}.`,
        );
      const type = is.isPropertyAssignment(property)
        ? this.callable(property.initializer, name, files)
        : is.isShorthandPropertyAssignment(property)
          ? this.shorthand(property, name, files)
          : is.isMethodDeclaration(property)
            ? this.body(property, property, name)
            : this.refuse(property, `Handler "${name}" must be a function, not a getter or a setter.`);
      const target = this.member(wanted, name);
      if (!target) this.refuse(property, `The build cannot tell what handler "${name}" must be.`);
      this.fits(property, type, target, `Handler "${name}"`);
    }
    const missing = names.filter((name) => !seen.has(name));
    if (missing.length > 0)
      this.refuse(
        table,
        `${missing.length === 1 ? "Handler" : "Handlers"} ${quoted(missing)} ${missing.length === 1 ? "is" : "are"} missing. \`${root.name}\` declares ${missing.length === 1 ? "that input" : "those inputs"}, and each input needs one handler.`,
      );
  }

  // ---- functions

  private shorthand(property: Node, name: string, files: Set<string>) {
    const symbol = this.project.checker.getShorthandAssignmentValueSymbol(property);
    if (!symbol) this.refuse(property, notFunction(name));
    return this.named_(this.original(symbol), property, name, files);
  }

  private callable(expression: Expression, name: string, files: Set<string>): Type {
    const value = plain(expression);
    if (is.isArrowFunction(value) || is.isFunctionExpression(value))
      return this.body(value, value, name);
    const symbol = this.named(value);
    if (!symbol) this.refuse(value, notFunction(name));
    return this.named_(symbol, value, name, files);
  }

  private named_(symbol: Symbol, at: Node, name: string, files: Set<string>): Type {
    const [handle, ...more] = symbol.declarations;
    const node = handle?.resolve(this.project);
    if (node && more.length === 0 && is.isFunctionDeclaration(node) && node.body) {
      this.own(node, at, files);
      if (this.isWritten(symbol, node))
        this.refuse(at, `\`${symbol.name}\` is given another value somewhere, so it may be no function.`);
      return this.body(node, at, name);
    }
    const found = this.constant(symbol, at, files);
    if (!found) this.refuse(at, notFunction(name));
    return this.callable(found.value, name, files);
  }

  /** Whether the file assigns to a `function` name. Only its own module can. */
  private isWritten(symbol: Symbol, node: FunctionDeclaration) {
    return this.project.checker
      .getReferencesToSymbolInFile(node.getSourceFile().fileName, symbol)
      .some((handle) => {
        const at = handle.resolve(this.project);
        if (!at || at === node.name) return false;
        let up: Node = at;
        while (!is.isStatement(up) && !isFunctionLike(up)) {
          const { parent } = up;
          if (is.isBinaryExpression(parent) && parent.left === up)
            return is.isAssignmentOperatorToken(parent.operatorToken);
          if (is.isPrefixUnaryExpression(parent) || is.isPostfixUnaryExpression(parent)) {
            if (
              parent.operator === SyntaxKind.PlusPlusToken ||
              parent.operator === SyntaxKind.MinusMinusToken
            )
              return true;
          }
          if ((is.isForOfStatement(parent) || is.isForInStatement(parent)) && parent.initializer === up)
            return true;
          up = parent;
        }
        return false;
      });
  }

  private body(node: Callable, at: Node, name: string): Type {
    if (node.asteriskToken || node.modifiers?.some(({ kind }) => kind === SyntaxKind.AsyncKeyword))
      this.refuse(
        at,
        `Handler "${name}" must return an effect. A generator or an async function returns something else. Wrap it in \`Program.gen\`.`,
      );
    const { checker } = this.project;
    const signature = checker.getSignatureFromDeclaration(node);
    const type = signature && checker.getReturnTypeOfSignature(signature);
    if (!type) this.refuse(at, notFunction(name));
    this.services(at, undefined, `Handler "${name}"`, type);
    const whole = checker.getTypeAtLocation(is.isFunctionDeclaration(node) ? node.name! : node);
    if (!whole) this.refuse(at, notFunction(name));
    return whole;
  }

  // ---- types: what a handler and a setup may use

  private member(type: Type, name: string) {
    const symbol = this.project.checker.getPropertyOfType(type, name);
    return symbol && this.project.checker.getTypeOfSymbol(symbol);
  }

  /** What `.of` of this declaration asks, from the declaration's own type, so a cast at the call changes nothing. */
  private wanted(type: Type, at: Node) {
    const { checker } = this.project;
    const of = this.member(type, "of");
    const signature = of && checker.getSignaturesOfType(of, SignatureKind.Call)[0];
    const parameter = signature?.getTypeParameters()[0];
    const handlers = parameter && checker.getConstraintOfTypeParameter(parameter);
    const table = signature && checker.getReturnTypeOfSignature(signature);
    const id = table && checker.getPropertiesOfType(table)[0];
    const held = id && checker.getTypeOfSymbol(id);
    const setup = held && this.member(held, "services");
    if (!handlers || !setup) this.refuse(at, "The build cannot read the type of this declaration.");
    return { handlers, setup };
  }

  private services(at: Node, allowed: Type | undefined, who: string, type?: Type) {
    const { checker } = this.project;
    const effect = type ?? checker.getTypeAtLocation(at);
    for (const one of effect?.isUnionType() ? effect.getTypes()! : [effect]) {
      const needs = one?.isTypeReference() ? checker.getTypeArguments(one)[2] : undefined;
      if (!one || isLoose(one) || !needs || isLoose(needs))
        this.refuse(
          at,
          `${who} hides what it uses behind \`any\` or another type, so the build cannot tell which services it needs.`,
        );
      if (allowed && !checker.isTypeAssignableTo(needs, allowed))
        this.refuse(
          at,
          `${who} uses ${checker.typeToString(needs)}, and the declaration's \`needs\` allows it ${checker.typeToString(allowed)} alone.`,
        );
    }
  }

  private fits(at: Node, type: Type, wanted: Type, who: string) {
    const { checker } = this.project;
    if (checker.isTypeAssignableTo(type, wanted)) return;
    const needsOf = (one: Type) => {
      const signature = checker.getSignaturesOfType(one, SignatureKind.Call)[0];
      const effect = signature && checker.getReturnTypeOfSignature(signature);
      return effect?.isTypeReference() ? checker.getTypeArguments(effect)[2] : undefined;
    };
    const wantedNeeds = needsOf(wanted);
    const needs = needsOf(type);
    const extra = needs && wantedNeeds
      ? (needs.isUnionType() ? needs.getTypes()! : [needs]).filter(
          (one) => !checker.isTypeAssignableTo(one, wantedNeeds),
        )
      : [];
    this.refuse(
      at,
      extra.length > 0
        ? `${who} uses ${extra.map((one) => checker.typeToString(one)).join(" and ")}, which the declaration's \`needs\` does not list.`
        : `${who} does not take this input, or does not return an effect with no value: ${checker.typeToString(type)}.`,
    );
  }
}

interface Found {
  readonly node: import("typescript/unstable/ast").VariableDeclaration;
  readonly value: Expression;
}

const noTable =
  "Setup must return `declaration.of({ ... })` itself on every path, with the handlers in place.";
const notFunction = (name: string) =>
  `The build cannot see that handler "${name}" is a function. Write it here, or name a \`const\` or a \`function\` of this pack that is one.`;
const isLoose = (type: Type) => (type.flags & (TypeFlags.Any | TypeFlags.Unknown)) !== 0;

/** An expression without the brackets and the type words around it. They change no value when the code runs. */
function plain(node: Expression): Expression {
  return is.isParenthesizedExpression(node) ||
    is.isAsExpression(node) ||
    is.isSatisfiesExpression(node) ||
    is.isNonNullExpression(node) ||
    is.isTypeAssertion(node)
    ? plain(node.expression)
    : node;
}

/** A name written in place. `__proto__: x` sets the parent of the object and adds no handler. */
function nameOf(node: Node): string | undefined {
  const at = is.isComputedPropertyName(node) ? plain(node.expression) : node;
  const isText = is.isStringLiteral(at) || is.isNoSubstitutionTemplateLiteral(at);
  if (!isText && !(at === node && (is.isIdentifier(at) || is.isNumericLiteral(at)))) return undefined;
  const { text } = at as { readonly text: string };
  return text === "__proto__" ? undefined : text;
}

function isFunctionLike(node: Node) {
  return (
    is.isArrowFunction(node) ||
    is.isFunctionExpression(node) ||
    is.isFunctionDeclaration(node) ||
    is.isMethodDeclaration(node) ||
    is.isGetAccessorDeclaration(node) ||
    is.isSetAccessorDeclaration(node) ||
    is.isConstructorDeclaration(node) ||
    is.isClassExpression(node) ||
    is.isClassDeclaration(node)
  );
}

/** Whether no path runs past this statement. It says no when it is not sure. */
function ends(node: Statement | undefined): boolean {
  if (!node) return false;
  if (is.isReturnStatement(node) || is.isThrowStatement(node)) return true;
  if (is.isBlock(node)) return ends(node.statements.at(-1));
  return is.isIfStatement(node) && ends(node.thenStatement) && ends(node.elseStatement);
}
