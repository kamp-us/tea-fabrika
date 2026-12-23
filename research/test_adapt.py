"""Round trip: a made-up day is run in the simulator, written out as GitHub rows, read back and replayed. Waits must agree."""
import random
from sim import Sim; import adapt, measure
def rows(s):
    RR, JJ = [], []
    for rid, q in s.rs.items():
        r = dict(s.runs[rid].info); r.update(id=rid, created=q['arrive'], ended=q['end'], result='cancelled' if q['state'] in ('cancelled','superseded') else 'success'); RR.append(r)
    for (rid, jid), x in s.st.items():
        if x['ready'] is None: continue
        j = s.job(rid, jid)
        JJ.append(dict(run=rid, name=jid, created=x['ready'], started=(x['start'] + j.start) if x['start'] is not None else x['end'], ended=x['end'],
                       result={'done':'success'}.get(x['state'], 'cancelled')))
    return RR, JJ
def day(seed, n=60):
    g = random.Random(seed); RR=[]; JJ=[]
    for i in range(n):
        t = g.uniform(0, 9000); k = g.random(); pr = g.randint(100, 118)
        w,e = ('check','pull_request') if k<.5 else ('mutation','pull_request') if k<.75 else ('check','merge_group') if k<.9 else ('scheduled','push')
        r = dict(id=str(i), wf=w, event=e, sha='s%d'%i, pr=pr if e=='pull_request' else None, branch='main', created=t, ended=t+1, result='success'); RR.append(r)
        L = {'check':[('freeze',4),('plan',60),('checks',200),('release',90),('workflows',40),('gitleaks',30),('ci-required',4)]+[('tests %d'%q, g.uniform(60,900)) for q in range(1,g.randint(2,6))],
             'mutation':[('mutator',g.uniform(300,3000))],'scheduled':[('tests (test)',900),('tests (integration)',2400),('visual',300),('dead-exports',120),('broken-main',5)]}[w]
        nd = adapt.needs(w,[a for a,_ in L]); end={}
        for a,d in sorted(L, key=lambda x: x[0] in ('ci-required','broken-main') and 9 or x[0].startswith('tests') and 5 or x[0]!='freeze'):
            c = max([end[m] for m in nd[a]], default=t); end[a]=c+d+3
            JJ.append(dict(run=str(i), name=a, created=c, started=c+3, ended=c+3+d, result='success'))
    return RR,JJ
for seed in range(8):
    tr = adapt.Trace(*day(seed)); g = random.Random(0)
    s = Sim([tr.build(r, g) for r in tr.runs], cap=20).run()
    t2 = adapt.Trace(*rows(s)); s2 = Sim([t2.build(r, g) for r in t2.runs], cap=20).run()
    A = measure.summary(*measure.from_trace(t2), 0, 9000); B = measure.summary(*measure.from_sim(s2), 0, 9000)
    a, b = [(x['jobs']['pr'][1], x['jobs']['pr'][2], x['verdict']['queue'][2], x['occ']['peak'], x['by']['mutation']) for x in (A, B)]
    print(seed, ' '.join(f'{x:.1f}/{y:.1f}' for x, y in zip(a, b)), 'runs replaced', sum(q['state']=='superseded' for q in s.rs.values()), sum(q['state']=='superseded' for q in s2.rs.values()))
