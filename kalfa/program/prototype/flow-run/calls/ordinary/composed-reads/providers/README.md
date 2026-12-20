# One review read, two hosts

[reviews.ts](reviews.ts) asks only for `CodeHost`. [example.ts](example.ts) runs the same
Effect twice, once on a memory host and once on the GitHub adapter. The GitHub code host
and CI build host share one fake `GitHub.GitHub` service. [fixtures.ts](fixtures.ts) supplies
the changes, reviews and fake REST responses.

[scopes.ts](scopes.ts) counts successful builds of the fake GitHub service. Two concurrent
reads share one acquisition when their parent provides the project layer once. Running
each read with its own top-level provision builds that same layer twice. In both cases
pull request 41 has an approval and 42 has a request for changes.

Use Node 26.13.0 and a [checkout at 61e199b](https://github.com/kamp-us/tea-fabrika/tree/61e199ba2dc278adf4281695b56be7ebdccf5179)
with its locked dependencies installed. The checkout supplies the workspace packages,
including the private `@kalfa/ci`, and its patched TypeScript compiler.

```sh
bash check.sh /absolute/path/to/tea-fabrika
```

The script creates package links in this example's own `node_modules`, type-checks the
examples, then runs them with Node's network access disabled. It checks that both hosts
return the same approval and that CI finds the reviewed commit.

The last check intentionally compiles [missing.ts](missing.ts) without providing GitHub.
Each call must fail with TS2379 and Effect TS377004. The script exits successfully only
if both calls fail as expected.

This tests Effect scopes in one Node process. It says nothing about deployment, process
count, permissions, live login, another remote provider or a shell command.
