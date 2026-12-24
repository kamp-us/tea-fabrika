# The author's code, side by side

Written by `size.py` from `author/*.ts`. Every block was run. Imports are left out.

## ci

### ci, Today

```ts
const report = (answer: Report) =>
  Program.gen(function* () {
    const { result } = answer;
    if (result._tag === "success")
      yield* Observation.match(result.value, {
        passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
        failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
        canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
        unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
      });
  });
export const ci = Program.implement(c.declaration, {
  inputs: {
    observe: ({ commit }) =>
      Program.gen(function* () {
        yield* c.observed({ commit, id: (yield* Program.Step).id });
      }),
    check: ({ commit }) =>
      Program.gen(function* () {
        yield* c.checked({ commit, id: (yield* Program.Step).id });
      }),
    "@checked": report,
    "@observed": report,
  },
});
```

### ci, A1: `.of` returned by setup

```ts
export const ci = implementOf(
  Ci,
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return Ci.of({
      inputs: {
        observe: ({ commit }) =>
          Program.gen(function* () {
            yield* c.observed({ commit, id: (yield* Program.Step).id });
          }),
        check: ({ commit }) =>
          Program.gen(function* () {
            yield* c.checked({ commit, id: (yield* Program.Step).id });
          }),
        "@checked": report,
        "@observed": report,
      },
    });
  }),
);
```

### ci, A2 names: a list of names, then A1

```ts
export const ci = implementNames(
  Ci,
  { inputs: ["observe", "check", "@checked", "@observed"] },
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return Ci.of({
      inputs: {
        observe: ({ commit }) =>
          Program.gen(function* () {
            yield* c.observed({ commit, id: (yield* Program.Step).id });
          }),
        check: ({ commit }) =>
          Program.gen(function* () {
            yield* c.checked({ commit, id: (yield* Program.Step).id });
          }),
        "@checked": report,
        "@observed": report,
      },
    });
  }),
);
```

### ci, A2 table: `.of` in a plain function of what setup made

```ts
export const ci = implementTable(
  Ci,
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return { report };
  }),
  ({ report }) =>
    Ci.of({
      inputs: {
        observe: ({ commit }) =>
          Program.gen(function* () {
            yield* c.observed({ commit, id: (yield* Program.Step).id });
          }),
        check: ({ commit }) =>
          Program.gen(function* () {
            yield* c.checked({ commit, id: (yield* Program.Step).id });
          }),
        "@checked": report,
        "@observed": report,
      },
    }),
);
```

### ci, A2 given: each handler is handed what setup made

```ts
export const ci = implementGiven(
  c.declaration,
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return { report };
  }),
  {
    inputs: {
      observe: ({ commit }) =>
        Program.gen(function* () {
          yield* c.observed({ commit, id: (yield* Program.Step).id });
        }),
      check: ({ commit }) =>
        Program.gen(function* () {
          yield* c.checked({ commit, id: (yield* Program.Step).id });
        }),
      "@checked": (answer, _given, { report }) => report(answer),
      "@observed": (answer, _given, { report }) => report(answer),
    },
  },
);
```

### ci, A2 each: each entry makes its handler

```ts
export const ci = implementEach(
  c.declaration,
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return { report };
  }),
  {
    inputs: {
      observe:
        () =>
        ({ commit }) =>
          Program.gen(function* () {
            yield* c.observed({ commit, id: (yield* Program.Step).id });
          }),
      check:
        () =>
        ({ commit }) =>
          Program.gen(function* () {
            yield* c.checked({ commit, id: (yield* Program.Step).id });
          }),
      "@checked": ({ report }) => report,
      "@observed": ({ report }) => report,
    },
  },
);
```

### ci, A2 yield: today's `implement`, and a private Effect

```ts
const ciPrivate = privately(
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return { report };
  }),
);
export const ci = Program.implement(c.declaration, {
  inputs: {
    observe: ({ commit }) =>
      Program.gen(function* () {
        yield* c.observed({ commit, id: (yield* Program.Step).id });
      }),
    check: ({ commit }) =>
      Program.gen(function* () {
        yield* c.checked({ commit, id: (yield* Program.Step).id });
      }),
    "@checked": (answer) =>
      Program.gen(function* () {
        yield* (yield* ciPrivate).report(answer);
      }),
    "@observed": (answer) =>
      Program.gen(function* () {
        yield* (yield* ciPrivate).report(answer);
      }),
  },
});
```

## read_ticket

### read_ticket, Today

```ts
export const read_ticket = Program.implement(rt.declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const host = yield* rt.ReadTicket;
        const result = yield* Program.ask(() => host.call({ args, id, metadata }));
        yield* latest.set(result);
        yield* Found.match(result, {
          found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
          missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
```

### read_ticket, A1: `.of` returned by setup

```ts
export const read_ticket = implementOf(
  ReadTicket,
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return ReadTicket.of({
      inputs: {
        "@wake": (_, { args }) =>
          Program.gen(function* () {
            const { id, metadata } = yield* Program.Step;
            const result = yield* Program.ask(() => host.call({ args, id, metadata }));
            yield* latest.set(result);
            yield* Found.match(result, {
              found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
              missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
            });
          }),
      },
      outputs: () =>
        Program.gen(function* () {
          return { answer: yield* latest };
        }),
    });
  }),
);
```

### read_ticket, A2 names: a list of names, then A1

```ts
export const read_ticket = implementNames(
  ReadTicket,
  { inputs: ["@wake"], rest: ["outputs"] },
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return ReadTicket.of({
      inputs: {
        "@wake": (_, { args }) =>
          Program.gen(function* () {
            const { id, metadata } = yield* Program.Step;
            const result = yield* Program.ask(() => host.call({ args, id, metadata }));
            yield* latest.set(result);
            yield* Found.match(result, {
              found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
              missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
            });
          }),
      },
      outputs: () =>
        Program.gen(function* () {
          return { answer: yield* latest };
        }),
    });
  }),
);
```

### read_ticket, A2 table: `.of` in a plain function of what setup made

```ts
export const read_ticket = implementTable(
  ReadTicket,
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return { host };
  }),
  ({ host }) =>
    ReadTicket.of({
      inputs: {
        "@wake": (_, { args }) =>
          Program.gen(function* () {
            const { id, metadata } = yield* Program.Step;
            const result = yield* Program.ask(() => host.call({ args, id, metadata }));
            yield* latest.set(result);
            yield* Found.match(result, {
              found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
              missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
            });
          }),
      },
      outputs: () =>
        Program.gen(function* () {
          return { answer: yield* latest };
        }),
    }),
);
```

### read_ticket, A2 given: each handler is handed what setup made

```ts
export const read_ticket = implementGiven(
  rt.declaration,
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return { host };
  }),
  {
    inputs: {
      "@wake": (_, { args }, { host }) =>
        Program.gen(function* () {
          const { id, metadata } = yield* Program.Step;
          const result = yield* Program.ask(() => host.call({ args, id, metadata }));
          yield* latest.set(result);
          yield* Found.match(result, {
            found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
            missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
          });
        }),
    },
    outputs: () =>
      Program.gen(function* () {
        return { answer: yield* latest };
      }),
  },
);
```

### read_ticket, A2 each: each entry makes its handler

```ts
export const read_ticket = implementEach(
  rt.declaration,
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return { host };
  }),
  {
    inputs: {
      "@wake":
        ({ host }) =>
        (_, { args }) =>
          Program.gen(function* () {
            const { id, metadata } = yield* Program.Step;
            const result = yield* Program.ask(() => host.call({ args, id, metadata }));
            yield* latest.set(result);
            yield* Found.match(result, {
              found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
              missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
            });
          }),
    },
    outputs: () => () =>
      Program.gen(function* () {
        return { answer: yield* latest };
      }),
  },
);
```

### read_ticket, A2 yield: today's `implement`, and a private Effect

```ts
const rtPrivate = privately(
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return { host };
  }),
);
export const read_ticket = Program.implement(rt.declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const { host } = yield* rtPrivate;
        const result = yield* Program.ask(() => host.call({ args, id, metadata }));
        yield* latest.set(result);
        yield* Found.match(result, {
          found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
          missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
```

## changerequest

### changerequest, Today

```ts
const ports: Ports = {
  publish: cr.published,
  found: () => look({}),
  outcome: (request) => ended({ request }),
  emit: (event) =>
    Event.match(event, {
      pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
      refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
      moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
    }),
};
const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
  Program.gen(function* () {
    const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
    const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
    yield* Saved.set(writer);
    yield* Kept.set(kept);
    yield* ToldTo.set(told);
  });
const ask = (args: cr.Args, message: cr.Message) =>
  Program.gen(function* () {
    yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
  });
export const changerequest = Program.implement(cr.declaration, {
  inputs: {
    propose: (data, { args }) => ask(args, { _tag: "propose", data }),
    push: (data, { args }) => ask(args, { _tag: "push", data }),
    "@published": ({ result }, { args }) =>
      Program.gen(function* () {
        if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
      }),
    "@wake": (_empty, { args }) => run(args, { _tag: "Woken" }),
  },
  outputs: () =>
    Program.gen(function* () {
      return yield* Saved;
    }),
});
```

### changerequest, A1: `.of` returned by setup

```ts
export const changerequest = implementOf(
  ChangeRequest,
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return ChangeRequest.of({
      inputs: {
        propose: (data, { args }) => ask(args, { _tag: "propose", data }),
        push: (data, { args }) => ask(args, { _tag: "push", data }),
        "@published": ({ result }, { args }) =>
          Program.gen(function* () {
            if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
          }),
        "@wake": (_empty, { args }) => run(args, { _tag: "Woken" }),
      },
      outputs: () =>
        Program.gen(function* () {
          return yield* Saved;
        }),
    });
  }),
);
```

### changerequest, A2 names: a list of names, then A1

```ts
export const changerequest = implementNames(
  ChangeRequest,
  { inputs: ["propose", "push", "@published", "@wake"], rest: ["outputs"] },
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return ChangeRequest.of({
      inputs: {
        propose: (data, { args }) => ask(args, { _tag: "propose", data }),
        push: (data, { args }) => ask(args, { _tag: "push", data }),
        "@published": ({ result }, { args }) =>
          Program.gen(function* () {
            if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
          }),
        "@wake": (_empty, { args }) => run(args, { _tag: "Woken" }),
      },
      outputs: () =>
        Program.gen(function* () {
          return yield* Saved;
        }),
    });
  }),
);
```

### changerequest, A2 table: `.of` in a plain function of what setup made

```ts
export const changerequest = implementTable(
  ChangeRequest,
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return { run, ask };
  }),
  ({ run, ask }) =>
    ChangeRequest.of({
      inputs: {
        propose: (data, { args }) => ask(args, { _tag: "propose", data }),
        push: (data, { args }) => ask(args, { _tag: "push", data }),
        "@published": ({ result }, { args }) =>
          Program.gen(function* () {
            if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
          }),
        "@wake": (_empty, { args }) => run(args, { _tag: "Woken" }),
      },
      outputs: () =>
        Program.gen(function* () {
          return yield* Saved;
        }),
    }),
);
```

### changerequest, A2 given: each handler is handed what setup made

```ts
export const changerequest = implementGiven(
  cr.declaration,
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return { run, ask };
  }),
  {
    inputs: {
      propose: (data, { args }, { ask }) => ask(args, { _tag: "propose", data }),
      push: (data, { args }, { ask }) => ask(args, { _tag: "push", data }),
      "@published": ({ result }, { args }, { run }) =>
        Program.gen(function* () {
          if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
        }),
      "@wake": (_empty, { args }, { run }) => run(args, { _tag: "Woken" }),
    },
    outputs: () =>
      Program.gen(function* () {
        return yield* Saved;
      }),
  },
);
```

### changerequest, A2 each: each entry makes its handler

```ts
export const changerequest = implementEach(
  cr.declaration,
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return { run, ask };
  }),
  {
    inputs: {
      propose:
        ({ ask }) =>
        (data, { args }) =>
          ask(args, { _tag: "propose", data }),
      push:
        ({ ask }) =>
        (data, { args }) =>
          ask(args, { _tag: "push", data }),
      "@published":
        ({ run }) =>
        ({ result }, { args }) =>
          Program.gen(function* () {
            if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
          }),
      "@wake":
        ({ run }) =>
        (_empty, { args }) =>
          run(args, { _tag: "Woken" }),
    },
    outputs: () => () =>
      Program.gen(function* () {
        return yield* Saved;
      }),
  },
);
```

### changerequest, A2 yield: today's `implement`, and a private Effect

```ts
const crPrivate = privately(
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return { run, ask };
  }),
);
export const changerequest = Program.implement(cr.declaration, {
  inputs: {
    propose: (data, { args }) =>
      Program.gen(function* () {
        yield* (yield* crPrivate).ask(args, { _tag: "propose", data });
      }),
    push: (data, { args }) =>
      Program.gen(function* () {
        yield* (yield* crPrivate).ask(args, { _tag: "push", data });
      }),
    "@published": ({ result }, { args }) =>
      Program.gen(function* () {
        if (result._tag === "success")
          yield* (yield* crPrivate).run(args, { _tag: "Answered", ...result.value });
      }),
    "@wake": (_empty, { args }) =>
      Program.gen(function* () {
        yield* (yield* crPrivate).run(args, { _tag: "Woken" });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return yield* Saved;
    }),
});
```
