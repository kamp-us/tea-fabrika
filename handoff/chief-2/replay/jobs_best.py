"""Every way to put seven groups of tasks into three jobs; the best by the slowest of seven runs, then by their mean."""
import itertools, statistics as st
from jobs import *
G={'plain os1':('P',('os1',)),'plain os2':('P',('os2',)),'plain rest':('P',('git','config','codehost','ledger','program','ci','identity','agents','other','app')),
   'int os':('I',('os',)),'app1':('I',('app1',)),'app2':('I',('app2',)),'int rest':('I',('reuse','git','container','transport','ledger','agents','other'))}
def make(i,a,n):
    out=[]
    for j in range(n):
        ts=[]
        for leg,T in (('P',P),('I',I)):
            for k in ORDER[leg]:
                if any(k in ks and l==leg and a[g]==j for g,(l,ks) in G.items()): ts.append((k,T[k][i]))
        out.append(job(ts))
    return out
def best(n,m=3):
    r={}
    for c in itertools.product(range(n),repeat=len(G)):
        a=dict(zip(G,c)); key=tuple(sorted(tuple(g for g in G if a[g]==j) for j in range(n)))
        if key in r or any(not k for k in key): continue
        t=[make(i,a,n) for i in range(7)]; r[key]=(max(max(x) for x in t),st.mean(max(x) for x in t),[round(max(x)) for x in t],round(st.mean(sum(x) for x in t)))
    for k,v in sorted(r.items(),key=lambda x:x[1][:2])[:m]: print(n,'%.0f %.0f'%v[:2],v[2],'minutes',v[3],k)
best(2); best(3); best(4)
