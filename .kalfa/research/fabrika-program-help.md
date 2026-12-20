---
summary: How the Fabrika pack's list, help and dependencies can stay true to the programs, and why a process name cannot carry a program's grant.
---

# One public list

[The pack question](https://github.com/kamp-us/tea-fabrika/issues/3793) asks what a person or script can call and how a newcomer finds it. The map's existing rule puts the public names in the pack's `pack.toml`. [Pack composition](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958) first uses a list supplied by import and starts nothing by listing a pack. The root starts what the project's start file says.

The same published program declarations should supply the list's interface information and the checker. The [running-dependency decision](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) already gives two ordinary programs in Kalfa's `/bin`.

- `help --program land` resolves the qualified program and version in the originating prompt or script. It shows arguments, inputs, events, outputs and the roles needed. An unknown name is refused.
- `deps --program land` gives a typed final event with each requirement's path, role, versioned operation, fields, continuing events and age source. Short help lists a role once. The full list keeps distinct uses. The user can connect the result to another step. Adding a use to a child changes the results of both callers without their authors maintaining a separate list.
- `help --process @land` resolves the process by identity. It checks permission before disclosure and uses its actual saved start, including its version. The program and the process with the same name can refer to different versions or jobs.
- Inspecting a program starts no instance of it and reads no settings. The inspection alone cannot prove the project is ready to start it. Unknown dependency declarations block checking. An explicitly empty list is valid.

[The nested builder decision](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644) shows two callers of the same `build`: a landing that retries and a single try that stops. A result that claims a push requires independent saved evidence before going to CI, even if its sender and schema fit. Help shows this program's declared contract. The result is still checked when it arrives.

The old app used a hand-written map because its browser could not import programs using Node. [Its map test at 2a44e80](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/frozen/programs/map/src/map.test.ts) compares each listed program's actual name, lists of input/output names and port shapes. It checks both ends of each listed wire. This makes a changed port fail the test. The real-program table and drawn programs are both maintained by hand. The test does not discover omitted programs or prove which fitting connections run. A public list derived from registered declarations avoids that duplicate table. A hand-arranged visual map can still render the resulting data.

## What code already holds

Read at [2a44e80](https://github.com/kamp-us/tea-fabrika/tree/2a44e80cb8d3295b74f23875f25fd03aa39ba12e).

- [Program's interface and combinators](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/kalfa/program/src/Program.ts) carry the name, args, inputs, outputs, error and requirements in the type. [Parts](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/kalfa/program/src/internal/parts.ts) registers the actual args, input and output schemas under the Program object. This registry is internal. It is a starting point for exporting data, but the runtime has no help/deps or pack listing implementation.
- [Process.whereis and ChildSpec](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/kalfa/program/src/Process.ts) keep the process name separate from the program it starts. [Process.test.ts, R10](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/kalfa/program/src/Process.test.ts) tests two distinct named processes of one program and verifies that each lookup has its own pid and the program `tracker`.
- The newer `kalfa/fabsh`, `kalfa/fabos` and `kalfa/fabrika` folders currently hold glossaries only. The older `fabrika/` has a qualified [ProgramName schema](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/fabrika/packages/libfabrika/src/packs/ProgramName.ts). Its pack manifest fixture illustrates the old discovery work, which is different from discovery in the new Kalfa OS.

## A matching name can still be the wrong actor

The [program grant decision](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969) grants outside power to the resolved program, and requires a separate sender check. Its historical grant used a program named merger. The [approved landing example](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/.kalfa/guidelines/programs/fabsh.md#the-land-script) says `deliver as merger`.

| Event                                                        | Program that the door checks                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| A flow starts `deliver as merger`                            | `program:fabrika/deliver`, with sender permission too               |
| The same flow ends and another calls `ci as merger`          | `program:fabrika/ci`. The old grant to deliver gives CI nothing     |
| A new run of deliver uses `as release`                       | `program:fabrika/deliver`. Changing the local name changes no grant |
| Sender's authority is removed between start and outside work | Refuse at the later check, despite the program grant                |

This table applies the ruling. The current [fabrikalfa permission model](https://github.com/kamp-us/tea-fabrika/blob/2a44e80cb8d3295b74f23875f25fd03aa39ba12e/fabrikalfa/app/src/Model.ts) only has asker, app, repository and secret types. The first-run program subject and the sender check still need to be built.

## Runnable checks

Two actual historical checks show the difference between a name list and a checked dependency. In the [earlier compiler](https://github.com/kamp-us/tea-fabrika/tree/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run/calls/ordinary), removing a redundant requirement in each caller still leaves the builder's derived requirement. Both callers wrongly accept a clock with the required name. The [later binding experiment](https://github.com/kamp-us/tea-fabrika/tree/8a6cd7c877adb1577a788a178e5874c2f0140ff5/kalfa/program/prototype/flow-run/calls/ordinary/binding) checks the actual running declaration. Run from a repo with its workspace dependencies installed, using Node 26.13.0 and Effect 4.2.1.

```sh
repo=$PWD
probe=$(mktemp -d)
git archive c010947b034f817e513d03c63c55c94dc6bab7a3 kalfa/program/prototype/flow-run |
  tar -x -C "$probe"
ln -s "$repo/node_modules" "$probe/node_modules"
cd "$probe/kalfa/program/prototype/flow-run"
node calls/ordinary/check.ts
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileEndings} from './calls/endings/compile.ts';
import {landArgs} from './landing/programs.ts';
import {buildSteps, folder, leaves} from './calls/ordinary/programs.ts';

const source = name => readFileSync('./calls/ordinary/'+name+'.fab', 'utf8');
const good = {github: {}};
const compile = (name, text, progs, args, services=good) =>
  compileEndings(name, text, progs, args, services);
const read = compile('read_ticket', source('read_ticket'), leaves, {ticket:'7'});
const pack = {...leaves, read_ticket:{...read.visible,folder}};
const build = compile('build', source('build'), {...pack,...buildSteps},
  {ticket:'7',by:'@forge'});
const nested = {...pack,build:{...build.visible,folder}};

for (const name of ['land_with_builder','try_once']) {
  const text = source(name).replace(/^use @github\n/m,'');
  const args = name === 'try_once' ? {ticket:'7',builder:'@forge'} : landArgs;
  for (const [label, services] of [
    ['normal',good],['clock',{github:{tick:{}}}],['missing',{}]
  ]) {
    const result = compile(name,text,nested,args,services);
    console.log(name,label,result.visible.needs,result.diagnostics.map(d=>d.message));
    if (label === 'missing') assert.ok(result.diagnostics.length);
    else assert.deepEqual(result.diagnostics,[]);
    assert.ok(result.visible.needs.includes('github'));
  }
}
JS
cd "$repo"
probe=$(mktemp -d)
git archive 8a6cd7c877adb1577a788a178e5874c2f0140ff5 kalfa/program/prototype/flow-run |
  tar -x -C "$probe"
ln -s "$repo/node_modules" "$probe/node_modules"
base="$probe/kalfa/program/prototype/flow-run/calls/ordinary/binding"
node --test "$base/binding.test.mjs" "$base/connections.test.mjs"
```

## Results on December 20, 2026

| Case                                                        | Earlier compiler                         | Later checker                |
| ----------------------------------------------------------- | ---------------------------------------- | ---------------------------- |
| Remove both callers' redundant requirement                  | Both derive `[github]`                   | —                            |
| Missing project actor                                       | Both report `step builder needs @github` | Refuses missing actor        |
| Clock declared under expected name                          | Both wrongly pass                        | Refuses missing input        |
| Same name with missing update field or wrong failure fields | —                                        | Refuses                      |
| Start file updated, actual running actor still a clock      | —                                        | Refuses the live declaration |
| Different names for same actors forming a cycle             | —                                        | Refuses the joined cycle     |

The later suite passed all 17 tests, including lost acknowledgments, old answers after restart, another flow's result on the same ticket, false success with the right fields, and the stale binding that tries to switch implementations. The earlier compiler's own ordinary check passed (six graphs, two expected failures).

The experiments use sample declarations. They establish how deriving requirements and checking actual actor contracts can catch drift, but do not demonstrate the public manifest loader, real help/deps, permission enforcement on a program subject, external pushes or paid turns. The old map test was inspected without running the frozen workspace. Its names do not settle the new pack list.
