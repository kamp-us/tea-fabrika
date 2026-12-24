"""Main's full run in two, three or four test jobs, from the task lengths of seven real runs (minutes).
A job has two places; a free place takes the next task in turbo's own order. e = estimated length of a cut task."""
import statistics as st
SETUP=0.45      # minutes from a job's start to its first task
ORDER={'P':['git','config','codehost','ledger','program','ci','identity','agents','other','os2','os1','app'],
       'I':['reuse','container','transport','ledger','git','agents','other','os','app2','app1']}
# integration, plain. Order of the columns: 1bca b881 d3f4 bc4e 0a3e-push 0a3e-daily 0f78
N=['1bcadadb4','b8813c375','d3f4d759e','bc4eb39bc','0a3e push','0a3e daily','0f7831e42']
CUT={'1bcadadb4':'I','b8813c375':'P','d3f4d759e':'I','0a3e push':'PI','0a3e daily':'PI'}
I={'reuse':[0,12.6,16.5,20.3,0,0,13.0],'git':[4.3,1.4,2.5,2.7,5.2,20.9,2.3],'container':[8.2,5.8,7.5,6.6,9.3,9.4,5.9],
 'transport':[4.3,4.0,4.1,4.0,4.2,4.1,4.0],'ledger':[3.2,2.7,3.1,3.1,3.1,3.2,2.6],'agents':[7.6,6.4,7.7,6.2,8.7,9.3,6.3],
 'other':[5.5,4.3,5.5,4.5,6.5,6.6,4.5],'os':[29.0,19.1,28.9,22.0,34.4,34.7,21.1]}
P={'git':[0,8.1,0,4.3,0,0,0],'config':[0,0,0,6.5,6.5,10.0,0],'codehost':[0,8.7,0,4.8,6.1,8.4,0],'ledger':[0,0,0,16.0,18.7,28.0,0],
 'program':[0,6.2,0,4.0,4.3,6.3,0],'ci':[0,9.7,0,5.1,5.8,8.7,0],'identity':[0,5.2,0,3.2,3.8,5.2,0],'agents':[0,None,6.4,4.7,4.9,6.9,0],
 'other':[3.1,8.7,7.0,12.7,11.8,14.2,.1],'os2':[45.5,None,61.6,44.2,51.0,None,41.2],'os1':[45.7,None,59.6,41.1,48.7,None,38.7],'app':[11.9,None,16.4,10.0,None,None,9.9]}
osI=I['os']; fast=(22.0+21.1)/2
I['app2']=[40.9 if i==3 else 44.7 if i==6 else round(42.8*osI[i]/fast,1) for i in range(7)]      # whole-file halves, scaled by os
I['app1']=[30.4 if i==3 else 29.9 if i==6 else round(30.1*osI[i]/fast,1) for i in range(7)]
def speed(i): return st.mean(P[k][i]/P[k][3] for k in ('config','codehost','program','ci','identity') if P[k][i]) if any(P[k][i] for k in ('config','codehost','program','ci','identity')) else 1.0
for k,v in P.items(): P[k]=[round(P[k][3]*speed(i),1) if x is None else x for i,x in enumerate(v)]
def job(ts,extra=1.0):
    free=[0,0]; end=0
    for name,d in ts:
        if d<=0: continue
        s=min(free); free[free.index(s)]=s+d*extra; end=max(end,s+d*extra)
    return end+SETUP if ts else 0
OS=('os1','os2'); APP=('app1','app2')
def split(i,o,big=1.0):
    p=[(k,P[k][i]) for k in ORDER['P']]; g=[(k,I[k][i]) for k in ORDER['I']]
    f=lambda ts,ks,neg=False: [(k,d) for k,d in ts if (k in ks)!=neg]
    if o=='2': js=[p,g]
    if o=='3 app apart': js=[p,f(g,APP,True),f(g,APP)]
    if o=='3 plain os apart': js=[f(p,OS,True),f(p,OS),g]
    if o=='3 big mixed': js=[f(p,OS,True)+f(g,APP,True),f(p,OS),f(g,APP)]
    if o=='3 best': js=[f(p,OS,True)+f(g,('os',)+APP,True),f(p,OS),f(g,('os',)+APP)]
    if o=='4': js=[f(p,OS,True),f(p,OS),f(g,APP,True),f(g,APP)]
    return [job(j) for j in js]
O=['2','3 app apart','3 plain os apart','3 big mixed','3 best','4']
if __name__=='__main__':
    print('check of the play against the real end: whole runs only'); 
    for i,leg,real in ((3,0,83),(3,1,73),(6,0,49),(6,1,68),(0,0,58),(2,0,82),(1,1,78)):
        print(' ',N[i],'plain' if leg==0 else 'integration','real',real,'play %.0f'%(split(i,'2')[leg]-SETUP))
    for o in O:
        print('\n'+o)
        for i,n in enumerate(N):
            js=split(i,o); print('  %-11s'%n,' '.join('%5.0f'%x for x in js),'| last %.0f'%max(js),'over 90: %d'%sum(x-SETUP>90 for x in js),'| minutes %.0f'%sum(js),'est' if n in CUT else '')
