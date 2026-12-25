#!/bin/sh
# Copies the candidate, mends what can be mended without changing its shape, and runs the builder's tests, the shared
# suite and my breaks on the copy. A break that now fails was a shallow bug. One that still passes belongs to the shape,
# or needs more than a few lines. From lab/: sh redteam/component/fixed/patch.sh
set -eu
d=redteam/mended; rm -rf $d; mkdir -p $d/candidates $d/redteam/component
cp -r candidates/component $d/candidates/; cp -r conformance contenders $d/ 2>/dev/null; cp tsconfig.json $d/
cp -r redteam/component/breaks redteam/component/kit.ts redteam/component/conformance $d/redteam/component/
python3 - $d/candidates/component <<'P'
import sys
root = sys.argv[1]
def sub(file, *pairs):
    p = f"{root}/{file}"; s = open(p).read()
    for a, b in pairs:
        assert s.count(a) >= 1, (file, a); s = s.replace(a, b, 1)
    open(p, "w").write(s)
# F1 (L2, L3): a wrapper gets the step's Commands as part of `after`, may add its own, and may call `inner` on a later Model.
sub("kalfa/Library.ts",
  ("export interface After<Model, Events> { readonly model: Model; readonly events: ReadonlyArray<Events> }",
   "export interface After<Model, Events> { readonly model: Model; readonly events: ReadonlyArray<Events>; readonly commands?: ReadonlyArray<any> }"),
  ("readonly inner: (message: Msg) => After<Model, Events>", "readonly inner: (message: Msg, from?: Model) => After<Model, Events>"),
  ("      let commands: ReadonlyArray<any> = []\n", ""),
  ("inner: (message) => {", "inner: (message, from = $.model) => {"),
  ("self.update(without($.model), message", "self.update(without(from), message"),
  ("          commands = next.commands\n", ""),
  ("...only($.model) } as any, events: next.events }", "...only(from) } as any, events: next.events, commands: next.commands }"),
  (".run(...commands)", ".run(...(after.commands ?? []))"))
sub("lib/Audit.ts", ("const { events, model } = inner(message)", "const { commands = [], events, model } = inner(message)"), ("return { events, model:", "return { commands, events, model:"))
sub("lib/Undo.ts", ("events: after.events }", "events: after.events, commands: after.commands ?? [] }"))
# F2 (M1, M2): freeze all the way down, once for each object, and freeze what was read from the disk.
sub("kalfa/Encoding.ts",
  ("const cached = (encode", "const frozen = new WeakSet<object>()\n/** Plain data only: a class with inner slots, such as a Date, cannot be frozen. */\nexport const freeze = (value: unknown): void => {\n  if (typeof value !== \"object\" || value === null || frozen.has(value)) return\n  frozen.add(value)\n  Object.freeze(value)\n  for (const each of Object.values(value)) freeze(each)\n}\nconst cached = (encode"),
  ("      Object.freeze(value)\n    }", "      freeze(value)\n    }"))
sub("kalfa/Process.ts",
  ("import { decode, diff, encoder, type Json }", "import { decode, diff, encoder, freeze, type Json }"),
  ("  const current = yield* SubscriptionRef.make(saved)", "  freeze(saved.model)\n  const current = yield* SubscriptionRef.make(saved)"),
  # F3 (C7): a step's own id cannot be a sender's.
  ("id ?? `step-${seq}`", "id === null || id === undefined ? `step-${seq}` : `sent-${id}`"),
  # F4 (E1): the first message is kept beside its hash, and read by today's code before the two are compared.
  ("  readonly print?: number\n  readonly message?: Json", "  readonly print?: number\n  readonly sent?: Json\n  readonly message?: Json"),
  ("const { print } = entryOf(row)", "const { print: old, sent } = entryOf(row)\n        const print = sent === undefined ? old : yield* Effect.orElseSucceed(Effect.map(decode(program.message, sent), printOf), () => old)"),
  ("...(print === undefined ? undefined : { print }),", "...(print === undefined ? undefined : { print, sent: safe(job.message) }),"),
  # F6 (C9): an old Command that today's code cannot make again is put aside. It does not keep the process shut.
  ("    const model = first ? undefined : yield* decode(program.model, wait.before).pipe(unreadable(`the Model before step ${wait.seq}`))", "    const remade = yield* Effect.exit(Effect.gen(function*() {\n    const model = first ? undefined : yield* decode(program.model, wait.before).pipe(unreadable(`the Model before step ${wait.seq}`))"),
  ("    const found = take(program, model, message, props, wait.seq, { id: wait.id, at: wait.at }).asks.find((ask) => ask.key === key)", "    return take(program, model, message, props, wait.seq, { id: wait.id, at: wait.at }).asks.find((ask) => ask.key === key)\n    }))\n    const found = Exit.isSuccess(remade) ? remade.value : undefined"),
  # F5 (C4): a copy that is closed stops its outside work.
  ("  const outside = yield* (options.outside ?? Outside.upstream)({", "  const workScope = yield* Effect.acquireRelease(Scope.make(), (scope, exit) => Scope.close(scope, exit))\n  const outside = yield* (options.outside ?? Outside.upstream)({"),
  ("  }).pipe(Effect.provideContext(services as Context.Context<any>))\n  const subscriptionsOf", "  }).pipe(Effect.provideService(Scope.Scope, workScope), Effect.provideContext(services as Context.Context<any>))\n  yield* Effect.forkScoped(Effect.andThen(Effect.exit(Deferred.await(stopped)), Scope.close(workScope, Exit.void)))\n  const subscriptionsOf"),
  ("SchemaAST, type Scope, Stream", "SchemaAST, Scope, Stream"))
P
sed -i 's/, Effect.provideContext(services as Context.Context<any>))$/, Effect.provideContext(services as Context.Context<any>))/' $d/candidates/component/kalfa/Process.ts
# Two of the builder's tests are changed. One names the step's id, which F3 changes. The other ends each life after a
# fixed few turns of the scheduler, and F5 adds a fiber, so it gets more turns.
sed -i 's/\["m1", 0, "save"/["sent-m1", 0, "save"/' $d/candidates/component/test/libraries.test.ts
sed -i 's/Effect.andThen(TestClock.adjust(1), process.idle)/Effect.andThen(TestClock.adjust(1), Effect.andThen(Effect.forEach(Array.from({ length: 100 }), () => Effect.yieldNow), process.idle))/' $d/candidates/component/test/steps.test.ts
cp redteam/component/fixed/after.txt $d/redteam/component/breaks/after.test.ts
rm -f $d/redteam/component/conformance/*upstream.test.ts $d/redteam/component/conformance/kills-*
npx tsc --noEmit -p $d/candidates/component | grep -v compare || true
for part in redteam/component/breaks redteam/component/conformance candidates/component/test/ candidates/component/real; do
  npx vitest run "$d/$part" > "$d/$(basename $part).out" 2>&1 &
done
wait
grep -hE "^ +(×|Tests)" $d/*.out | cut -c1-200
rm -r $d
