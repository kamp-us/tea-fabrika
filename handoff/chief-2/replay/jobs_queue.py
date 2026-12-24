"""What more test jobs of main's full run do to everybody else, in the CI replay. DATA=... python3 jobs_queue.py from to draws"""
import sys, statistics as st, compare
from dataclasses import replace
from window import *
from score import numbers
import jobs
T={o:[[jobs.split(i,o)[j] for i in range(7)] for j in range(len(jobs.split(0,o)))] for o in jobs.O}
base=sum(st.mean(x) for x in T['2']); old=compare.policy
def policy(name,runs,closed):
    if name in T and name!='2':
        out=[]
        for r in runs:
            ts=[j for j in r.jobs if j.id.startswith('tests')] if r.lane=='full' else []
            if len(ts)==2:
                tot=sum(j.dur for j in ts); new=[replace(ts[0],id='tests %d'%k,dur=tot*st.mean(x)/base) for k,x in enumerate(T[name])]
                ids=tuple(j.id for j in new); gone={j.id for j in ts}
                rest=[replace(j,needs=tuple(n for n in j.needs if n not in gone)+ids) if set(j.needs)&gone else j for j in r.jobs if j not in ts]
                r=replace(r,jobs=new+rest)
            out.append(r)
        return out,{}
    return old('now' if name=='2' else name,runs,closed)
compare.policy=policy
a,b,n=Z(sys.argv[1]),Z(sys.argv[2]),int(sys.argv[3]); K=('first answer','queue build','wait p95 queue','wait p95 pr','merges/h','full run','main age','machine min','busy','peak')
for cap in (20,17,14):
    b0=None
    for o in ('2','3 best','4'):
        d=[numbers(*measure.from_sim(run(a,b,name=o,seed=i,linked=True,cap=cap)),a,b,a-7200) for i in range(n)]
        m={k:st.mean(x[k] for x in d if x[k] is not None) if any(x[k] is not None for x in d) else float('nan') for k in K}
        print(cap,'%-17s'%o,' '.join('%s %.2f'%(k,m[k]) for k in K))
