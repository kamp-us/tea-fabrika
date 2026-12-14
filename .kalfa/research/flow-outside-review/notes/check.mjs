// From the review folder, run node notes/check.mjs (tested on v26.13.0).
// Only the pure parser, checker, state changes and registry decision. No Effect, process runner, I/O
// from a program, package installation or rewriting of the prototype.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

const source = name => readFileSync(new URL('../prototype/' + name, import.meta.url), 'utf8')
const loadText = text => import('data:text/javascript;base64,' +
  Buffer.from(stripTypeScriptTypes(text)).toString('base64'))
const load = name => loadText(source(name))
const { parse, resolve } = await load('parse.ts')
const { first, open, check, handle, answer, worstCase, worstCaseBySearch } = await load('data.ts')

// Read the four literal declarations from fakes.ts. The pure checks only read
// the kind of each field. This deliberately excludes the handlers and codecs.
const defs = Object.fromEntries([...source('fakes.ts').matchAll(
  /^export const \w+ = declare\("(\w+)", (\{[^]*?^\})\);/gm
)].map(([, name, fields]) => [name, {
  name, ...JSON.parse(fields.replace(/\/\/.*$/gm, '').replace(/(\w+):/g, '"$1":')
    .replace(/F\.(\w+)/g, '{"kind":"$1"}').replace(/,(\s*})/g, '$1'))
}]))
assert.deepEqual(Object.keys(defs), ['build','ci','review','merge'])
const read = (script, args = {}, env = defs) => resolve(parse(script), args, env)
const errors = (data, env = defs) => check(data, env, {file:true}).map(d => d.code)
const valid = (data, env = defs) => {
  assert.deepEqual(errors(data,env), [])
  return data
}
const landText = source('land.fab')
const args = {ticket:'7'}
const land = valid(read(landText, args))
const event = (from, seq, event, fields = {}) => ({from,seq,event,fields})
const send = result => (result.actions ?? result.replies).filter(a => a._tag === 'send')
const summary = result => (result.actions ?? result.replies).map(a =>
  a._tag === 'send' ? a.to + '.' + a.input : a._tag === 'end' ? a.ending : a._tag)
const fix = (name, kind = 'person') => ({
  name:'fix', by:{name,kind}, fields:{notes:'try again'}, line:'@t7 fix --notes "try again"'
})
const changes = n => event('reviewer',n,'changes',{head:'a'+n,notes:'retry '+n})
const pushed = n => event('builder',n,'pushed',{head:'a'+n})
const red = n => event('ci',n,'red',{failed:2,log:'failed at a'+n})
const run = (data, events, state = first) => events.reduce((s,e) => handle(data,s,e).state, state)
function record(id, value) { console.log(id, JSON.stringify(value)) }

// The second calculation below is independent of the prototype search. Explore
// EVERY word over the three events that can spend or reset a fix cap, stopping
// before the first hole/end. Omit events leaving all three counters unchanged.
const witness = worstCaseBySearch(land, defs, 'builder')
const words = new Map()
function explore(state, spent, word) {
  const key = JSON.stringify([state.used,spent])
  if (words.has(key)) return
  words.set(key,word)
  assert.ok(spent <= 12)
  const i = word.length+1
  for (const [symbol,ev] of [['R',red(i)],['C',changes(i)],
      ['M',event('merger',i,'conflict',{why:'main changed'})]]) {
    // Supply consecutive sequence numbers per producer.
    const result = handle(land,state,{...ev,seq:(state.seen[ev.from]??0)+1})
    if (open(result.state).length || result.state.ended) continue
    assert.equal(send(result).length,1)
    explore(result.state,spent+1,word+symbol)
  }
}
explore(first,0,'')
const longest = [...words.values()].sort((a,b) => b.length-a.length)[0]
assert.deepEqual([worstCase(land).total,witness.most,longest.length],[12,12,12])
record('A1 land before a hole', {formula:12, search:witness.most, projectedMaximum:longest.length, witness:longest})
const noLine = read(landText.replace(/^@merger: merged.*$/m,''),args)
const noMap = read(landText.replace('{ head: sha }',''),args)
const badKind = read(landText.replace('notes: log','notes: failed'),args)
const noCap = read(landText.replace(/max 3 per[^\n]*\s+then -> stopped!/,''),args)
const diagnostics = [noLine,noMap,badKind,noCap].map(d => [...new Set(errors(d))])
assert.deepEqual(diagnostics,[['event-without-line'],['edge-does-not-fit'],['edge-does-not-fit'],['loop-without-cap']])
record('A2 controls (missing line, missing rename, wrong kind, no cap)',diagnostics)

const out = handle(land,first,pushed(1))
const retry = handle(land,structuredClone(out.state),pushed(1))
const next = handle(land,retry.state,{...pushed(1),seq:2})
const early = handle(land,first,pushed(2))
const late = handle(land,early.state,pushed(1))
assert.deepEqual([out,retry,next,early,late].map(r=>send(r).length),[1,0,1,1,0])
record('B1 sends after 1, retry 1, identical 2 vs 2 then 1',
  [[out,retry,next],[early,late]].map(rs=>rs.map(r=>send(r).map(s=>s.fields.head))))
const gone = handle(land,first,event('builder',0,'ended',{reason:'defect'}))
const after = handle(land,gone.state,pushed(1))
assert.equal(send(after).length,1)
record('B2 ended then late push from that step',[summary(gone),summary(after)])
const ends = ['done','stopped'].map(end => {
  const other = end === 'done' ? 'stopped' : 'done'
  const data = read(source('both.fab').replace(/^@ci: green\s+-> done!$/m,
    '@ci: green -> '+end+'!\n@ci: green -> '+other+'!'),args)
  assert.deepEqual(check(data,defs,{file:true}).filter(d => d.level==='error'),[])
  const step = handle(data,first,pushed(1))
  const result = handle(data,step.state,event('ci',1,'green',{sha:'a1'}))
  assert.deepEqual(summary(result),['reviewer.check',end])
  return result.state.ended.ending
})
assert.deepEqual(ends,['done','stopped'])
record('B3 reversed terminal edges',ends)
const endPlusQuestion = read(source('both.fab')+'\n@ci: green -> ?\n',args)
assert.deepEqual(check(endPlusQuestion,defs,{file:true}).filter(d => d.level==='error'),[])
const contradictory = handle(endPlusQuestion,run(endPlusQuestion,[pushed(1)]),event('ci',1,'green',{sha:'a1'}))
assert.deepEqual(summary(contradictory),['reviewer.check','hole','done'])
assert.equal(open(contradictory.state).length,1)
assert.deepEqual(summary(answer(endPlusQuestion,contradictory.state,fix('ada'))),['refused'])
record('B4 simultaneous question and success',summary(contradictory))

const direct = valid(read(landText.replace('@builder.fix max 2 then -> ?', '?'),args))
const question = handle(direct,first,changes(1))
const reply = answer(direct,question.state,fix('ada'))
assert.deepEqual([errors(direct).length,send(reply).length,open(reply.state).length],[0,1,1])
record('C1 explicit question', {diagnostics:errors(direct), to:open(question.state)[0].to,
  reply:summary(reply), open:open(reply.state).length})
const two = run(land,[1,2,3,4].map(changes))
const agent = answer(land,two,fix('scout','agent'))
const ada = answer(land,two,fix('ada'))
const noor = answer(land,ada.state,fix('noor'))
assert.deepEqual([open(two).length,send(agent).length,send(ada).length,open(ada.state).length,send(noor).length],[2,0,1,0,1])
assert.deepEqual(ada.state.used,two.used)
record('C2 two questions, two people', {waiting:open(two).map(h=>h.fields.head), agent:summary(agent),
  ada:summary(ada), noor:summary(noor), open:open(noor.state).length,used:noor.state.used})
const targetGone = handle(land,two,event('builder',0,'ended',{reason:'defect'}))
assert.deepEqual(summary(answer(land,targetGone.state,fix('ada'))),['refused'])
const third = run(land,[red(1),changes(1),red(2),changes(2),red(3),changes(3)])
const still = handle(land,third,red(4))
assert.deepEqual([open(third).length,send(still).length],[1,1])
record('C3 third change and another red already in flight', {before:third.used, open:open(third).length,
  red:summary(still), after:still.state.used})

// Synthetic, silent observer. All the other shapes are the actual fakes.
// Two pushes (fakes.ts allows several) per build, one green and one red,
// each for its own head. No invented external inputs, no cycles via the observer.
const env = {...defs,audit:{name:'audit',args:{},events:{},inputs:{
  first:{head:{kind:'commit'}},other:{head:{kind:'commit'}}}}}
const script = [
  'from "/packs/example" use build, ci, audit',
  'build --ticket 7 as b', 'ci as c', 'audit as a',
  '@b: pushed -> @c.check', '@b: stuck -> stopped!',
  '@c: green -> @a.first { head: sha } max 1 then -> @a.other { head: sha }',
  '@c: red -> @b.fix { notes: log } max 1 per @c: green then -> stopped!'
].join('\n')
const bad = valid(read(script,{},env),env)
let s = first, tally = 0
const totals = []
for (let i=1;i<=6;i+=2) {
  for (const ev of [{...pushed(i),from:'b'},{...pushed(i+1),from:'b'},
    event('c',i,'green',{sha:'a'+i}),{...red(i+1),from:'c'}]) {
    const result = handle(bad,s,ev)
    s = result.state
    assert.equal(send(result).length,1)
    const a = send(result)[0]
    if (a.input === 'fix' || a.input === 'first') ++tally
    assert.ok(!s.ended && !open(s).length)
  }
  totals.push(tally)
}
assert.deepEqual([worstCase(bad).total,...totals],[3,2,3,4])
record('D1 refill on overflow', {formula:worstCase(bad).total, search:worstCaseBySearch(bad,env,'b').most,
  primaryCounts:totals, open:open(s).length, ended:s.ended})
const uncappedFallback = valid(read(landText.replace('then -> ?','then -> @builder.fix'),args))
const forever = run(uncappedFallback,Array.from({length:13},(_,i)=>changes(i+1)))
assert.ok(!forever.ended && !open(forever).length)
record('D2 fallback goes back into a loop', {diagnostics:errors(uncappedFallback),
  formula:worstCase(uncappedFallback).total, thirteenth:summary(handle(uncappedFallback,run(uncappedFallback,Array.from({length:12},(_,i)=>changes(i+1))),changes(13)))})
const self = valid(read(landText.replace('per @reviewer: changes','per @ci: red'),args))
const repeated = run(self,Array.from({length:13},(_,i)=>red(i+1)))
assert.equal(worstCase(self).total,Infinity)
assert.equal(repeated.ended,null)
record('D3 self-refill', {diagnostics:errors(self), formula:String(worstCase(self).total),after13:repeated.used})

// Check two spellings separately from the counterexample.
const plainText = landText.replace(' per @reviewer: changes','')
const simple = valid(read(plainText,args))
assert.equal(worstCase(simple).total,6)
assert.throws(()=>read(plainText.replace('max 3','max 3 per flow'),args),/a cap|needs a cap/)
const extraThen = valid(read(landText.replace('then -> ?', 'then -> @builder.fix then -> stopped!'), args))
assert.deepEqual(summary(handle(extraThen,run(extraThen,[changes(1),changes(2)]),changes(3))),['builder.fix'])
record('D4 cap spellings', {plain:worstCase(simple).total,perFlow:'parse error',secondThen:'ignored'})

// My small rule, not part of the prototype. Bound only automatic sends to
// one operation strictly before the first turn with a question or ending.
// Accept only one guarding edge per refill. A guard goes to ? or ! on
// overflow. This exercise does not check unrelated cycles or billable work.
function requestBound(data,to,input) {
  const sends = t => t?._tag==='send' && t.to===to && t.input===input
  function credits(edge,path) {
    const cap = edge.cap
    if (!cap || path.includes(edge.id) || !Number.isSafeInteger(cap.max) || cap.max<0) return Infinity
    if (!cap.per) return cap.max
    const guards = data.edges.filter(e=>e.from===cap.per.step && e.event===cap.per.event &&
      e.cap && ['end','hole'].includes(e.cap.then._tag))
    if (guards.length!==1) return Infinity
    return cap.max * (1+credits(guards[0],[...path,edge.id]))
  }
  let total=0
  for (const e of data.edges) {
    if (sends(e.cap?.then)) return 'unknown'
    if (sends(e.target)) total += credits(e,[])
  }
  return Number.isSafeInteger(total) ? total : 'unknown'
}
const guarded = valid(read(script.replace('@a.other { head: sha }','stopped!'), {},env),env)
const limits = [[land,'builder'],[simple,'builder'],[bad,'b'],[uncappedFallback,'builder'],
  [self,'builder'],[guarded,'b']].map(([data,to])=>requestBound(data,to,'fix'))
assert.deepEqual(limits,[12,6,'unknown','unknown','unknown',2])
// Reach the last bound with red then green per pair of pushes.
let beforeEnd=first
const turns=[]
for (const i of [1,3]) {
  for (const ev of [{...pushed(i),from:'b'},{...pushed(i+1),from:'b'},
      {...red(i),from:'c'},event('c',i+1,'green',{sha:'a'+(i+1)})]) {
    const result = handle(guarded,beforeEnd,ev)
    turns.push(...summary(result).filter(a=>a!=='note'))
    beforeEnd=result.state
  }
}
assert.deepEqual(turns,['c.check','c.check','b.fix','a.first','c.check','c.check','b.fix','stopped'])
record('D5 proposed fix bounds for land, plain, D1, D2, D3 and guarded D1',limits)

const typo = valid(read(landText.replace('@ci.check','@ci.check { haed: missing }'),args))
const ignored = [
  landText.replace(/^from .*$/gm,''),
  landText.replace('build.ticket','ghost.missing'),
  landText.replace('@scout','@missing'),
  landText.replace('per @reviewer: changes','per @ghost: ended')
].map(text=>errors(valid(read(text,args))))
record('E1 missing imports, borrowed arg, agent, refill source',ignored)
record('E2 typo on explicit mapping', {diagnostics:errors(typo), fields:send(handle(typo,first,pushed(1)))[0].fields})
const both = read(source('both.fab'),args)
const fork = handle(both,first,pushed(1))
const final = handle(both,fork.state,event('ci',1,'green',{sha:'a1'}))
assert.deepEqual([summary(fork),summary(final)],[['ci.check','reviewer.check'],['reviewer.check','done']])
record('E3 both ordered actions',[summary(fork),summary(final)])

// The room is loading a slow ticket. Hear the same first push before or
// after a second editor adds one route. Only check the resulting actions.
// Identity and the host's response are outside this pure function.
const incoming = ['ci as ci', 'merge as merger', 'build --ticket 7 as builder',
  '@builder: pushed -> @ci.check'].join('\n')
const roomEdits = [incoming,incoming+'\n@builder: pushed -> @merger.queue'].map(text=>{
  const data = read(text)
  assert.deepEqual(check(data,defs,{file:false}),[])
  return send(handle(data,first,pushed(1))).map(a=>[a.to,a.input,a.fields.head])
})
assert.deepEqual(roomEdits,[[['ci','check','a1']],[['ci','check','a1'],['merger','queue','a1']]])
record('E4 first push before or after a room edit',roomEdits)

// Load just the pure declaration helpers from the fixed review copy. Supply
// parse and a stand-in for the field F.text. No Effect imports or runner.
function lines(name,first,last) {
  return source(name).split('\n').slice(first-1,last).join('\n')
}
const makeDeclarations = await loadText([
  lines('declare.ts',53,61),
  'const F = {text:{kind:"text"}}',
  lines('flow.ts',43,47),
  'export const readers = (parse) => {',
  lines('flow.ts',62,87).replaceAll('export const ','const '),
  'return {scriptDeclaration,declarationsOf}}'
].join('\n'))
const { scriptDeclaration, declarationsOf } = makeDeclarations.readers(parse)
const scripts = {land:landText, wrapper:'inputs retry job.fix\nland --ticket 7 as job'}
const registry = {declarations:defs,scripts}
const one = scriptDeclaration(registry,'land').inputs.fix
const twoDeep = scriptDeclaration(registry,'wrapper').inputs.retry
assert.deepEqual([Object.keys(one),Object.keys(twoDeep)],[['notes'],[]])
record('F1 public fields one and two scripts deep',[one,twoDeep])
const parent = read('land --ticket 7 as t7\nreview --by @scout as r\n@r: changes -> @t7.fix')
const decls = declarationsOf(registry,parent)
const diagnostics2 = check(parent,decls,{file:false})
const forwarded = send(handle(parent,first,{...changes(1),from:'r'}))[0]
assert.deepEqual(diagnostics2,[])
assert.deepEqual(forwarded.fields,{})
record('F2 checked room sends to child', {diagnostics:diagnostics2, expected:decls.land.inputs.fix,
  actual:{_tag:forwarded.input,...forwarded.fields}})
// Two possible orders of the same events after three fixes in land.fab.
// This comparison never changes order within a source.
const onLast = run(land,[red(1),red(2),red(3)])
const orders = [[red(4), changes(1)], [changes(1),red(4)]].map(order=>{
  let state = onLast
  return order.map(ev=>{
    const result = handle(land,state,ev)
    state = result.state
    return summary(result)
  })
})
assert.deepEqual(orders,[[['stopped'],['note']],[['note','builder.fix'],['builder.fix']]])
record('F3 red then changes vs changes then red at exhausted red budget',orders)

// Execute the registry's real pure fateOf and the live-name decision branch.
// Stand-ins replace only the Result representation, not the decision. The
// input is already decoded facts. There is no ledger, reader or send here.
const programLines = (name,start,end) =>
  readFileSync(new URL('../repo/kalfa/program/src/'+name,import.meta.url),'utf8')
    .split('\n').slice(start-1,end).join('\n')
const {fateOf, admitFacts} = await loadText([
  programLines('internal/facts.ts',83,109),
  'const Result = {fail:reason=>reason}, PASS = "allow"',
  'export const admitFacts = (facts) => {const read = {success:facts}',
  programLines('InboxLedger.ts',76,86),
  '}'
].join('\n'))
const started = (pid,journal) => ({_tag:'started',pid,place:'server',process:'t7',program:'flow',journal})
const a = started('a1','A')
const goneA = [a,{_tag:'exited',pid:'a1',reason:{_tag:'normal'}}]
const downA = [a,{_tag:'exited',pid:'a1',reason:{_tag:'defect',class:'Failure'},down:true}]
const owedA = [...downA,{_tag:'owed',pid:'a1'}]
const histories = [[a],downA,owedA,[...owedA,started('a2','A')],goneA,[...goneA,started('b1','B')]]
const decisions = histories.map(h => {
  const f = fateOf(h)
  return [f._tag,f.pid??f.last??null,admitFacts(h)]
})
assert.deepEqual(decisions,[['live','a1','allow'],['down','a1','down'],['owed','a1','allow'],
  ['live','a2','allow'],['gone',null,'no process'],['live','b1','allow']])
record('G1 fate and live-name admission for A / A restart / fresh B',decisions)
