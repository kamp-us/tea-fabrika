"""The options side by side. python3 policies.py burst pol 12   (README.md says what each column means)"""
from window import *
import statistics as st, sys
WIN={'burst':('05:00','06:30',7200,None),'night':('02:30','04:30',5400,True),'busy':('07:00','09:30',7200,None),'day':('05:00','13:50',7200,None)}
def main_of(R,a0):
    m={r['info']['sha']:r['arrive'] for r in REAL[1].values() if r['lane']=='main-check' and r['arrive']<a0}
    m.update({r['info']['sha']:r['arrive'] for r in R.values() if r['lane']=='main-check'})
    return sorted((t,s) for s,t in m.items())
def judge(J,R,a,b,a0):
    R=dict(R)
    for k,r in REAL[1].items():
        if r['lane']=='full' and r['end']<a0: R['old%s'%k]=r
    s=measure.summary(J,R,a,b,main_of(R,a0))
    s['merges/h']=sum(bool(r['verdict']) and r['info'].get('sha') in MAINLOG and a<=r['verdict']<b for r in R.values() if r['lane']=='queue')/((b-a)/3600)
    s['mean']={l:st.mean([(r['verdict']-r['arrive'])/60 for r in R.values() if r['lane']==l and r['state']=='done' and r['verdict'] and a<=r['arrive']<b and r['end']>r['arrive']+1]) for l in ('pr','queue')}
    s['mutdone']=sum(r['lane']=='mutation' and r['state']=='done' and r['info'].get('result')!='skipped' and a<=r['arrive']<b for r in R.values())
    k={}
    for r in R.values():
        if r['lane']=='pr' and r['arrive'] is not None:
            c=r['info']['pr'],r['info']['sha']; x=k.setdefault(c,[r['arrive'],1e18]); x[0]=min(x[0],r['arrive'])
            if r['state']=='done' and r['verdict']: x[1]=min(x[1],r['verdict'])
    s['commit']=[(v-x)/60 for x,v in k.values() if a<=x<b and v<1e18]
    return s
def flat(s):
    o={}
    for l in ('pr','queue','main-check','full','mutation'):
        for k in ('jobs','verdict','red'): o[l,k,'p50'],o[l,k,'p95']=s[k][l][1],s[k][l][2]
    o['peak']=s['occ']['peak'];o['mean busy']=s['occ']['mean'];o['at19']=s['occ']['at19']*100;o['minutes']=s['minutes'];o['waste']=sum(s['waste'].values())
    for l in s['waste']: o['waste',l]=s['waste'][l]
    o['merges/h']=s['merges/h']; o['pr mean']=s['mean']['pr']; o['queue mean']=s['mean']['queue']; o['mutdone']=s['mutdone']
    o['commit p50'],o['commit p95']=measure.pct(s['commit'],.5),measure.pct(s['commit'],.95)
    for k in ('age finished','age green','age finished, oldest uncovered merge'): o[k,'p50'],o[k,'p95']=s[k]
    return o
def many(w,name,n=12,**k):
    a,b,warm,slots=WIN[w]; a,b=Z(a),Z(b); rs=[]
    for sd in range(n): rs.append(flat(judge(*measure.from_sim(run(a,b,name=name,seed=sd,warm=warm,slots=slots,linked=True,**k)),a,b,a-warm)))
    return {q:(st.mean(v) if (v:=[r[q] for r in rs if r[q] is not None]) else None) for q in rs[0]}
def actual(w): a,b,warm,_=WIN[w]; return flat(judge(*REAL,Z(a),Z(b),Z(a)-warm))
COL=[('pr wait',('pr','jobs')),('queue wait',('queue','jobs')),('main wait',('main-check','jobs')),('full wait',('full','jobs')),('mut wait',('mutation','jobs')),('pr verdict',('pr','verdict')),('queue verdict',('queue','verdict')),('main verdict',('main-check','verdict')),('full time',('full','verdict')),('pr red',('pr','red')),('queue red',('queue','red'))]
f=lambda x:'-' if x is None else '%.1f'%x
def show(label,o,cols=COL):
    g=lambda *k: f(o[k if len(k)>1 else k[0]])
    print('%-22s'%label,'wait pr %s/%s q %s/%s main %s/%s full %s/%s mut %s/%s'%tuple(g(l,'jobs',p) for l in ('pr','queue','main-check','full','mutation') for p in ('p50','p95')),'| verd pr %s/%s q %s/%s main %s/%s full %s/%s'%tuple(g(l,'verdict',p) for l in ('pr','queue','main-check','full') for p in ('p50','p95')),'| red pr %s/%s q %s/%s'%tuple(g(l,'red',p) for l in ('pr','queue') for p in ('p50','p95')),'| mean pr',g('pr mean'),'q',g('queue mean'),'commit',g('commit p50'),g('commit p95'),'| m/h',g('merges/h'),'pk',g('peak'),'busy',g('mean busy'),'19+',g('at19'),'min',g('minutes'),'waste',g('waste'),'mutdone',g('mutdone'),'| age',g('age finished','p50'),g('age finished','p95'),'green',g('age green','p50'),g('age green','p95'),'unc',g('age finished, oldest uncovered merge','p50'),g('age finished, oldest uncovered merge','p95'))
if __name__=='__main__':
    w,mode=sys.argv[1:3]; n=int(sys.argv[3])
    if mode=='pol':
        show('REAL',actual(w))
        part=sys.argv[4:]
        for p,k in (('now',{}),('obsolete',{}),('noready',{}),('mut3',{}),('mut2',{}),('bg8',{}),('par2',{}),('longrun',{}),('longall',{}),('queuefirst',{}),('noready+mut3',{}),('now',dict(cap=1000))):
          if not part or p in part: show(p+(' nolimit' if k else ''),many(w,p,n,**k))
    else:
        part=sys.argv[4:]
        for lab,k in (('slow 1.25',dict(slow=1.25)),('slow 1.5',dict(slow=1.5)),('others 3',dict(cap=17)),('others 6',dict(cap=14)),('slow1.25+oth3',dict(slow=1.25,cap=17)),('random order',dict(order='random'))):
            for p in part: show(lab+' '+p,many(w,p,n,**k))
