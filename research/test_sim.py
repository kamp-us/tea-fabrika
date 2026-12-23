from sim import Sim, Run, Job
R=lambda i,at,jobs,**k: Run(i,k.pop('lane','x'),jobs,at=at,**k)
def T(s,r,j): x=s.st[r,j]; return x['ready'],x['start'],x['end']

def test_fifo_two_slots():
    # 2 slots; a 10 s, b 4 s, c 3 s ready together: c starts at 4 and ends at 7. d (ready 5) starts at 7, ends 8.
    s=Sim([R('1',0,[Job('a',10),Job('b',4),Job('c',3)]),R('2',5,[Job('d',1)])],cap=2).run()
    assert T(s,'1','c')==(0,4,7) and T(s,'2','d')==(5,7,8) and max(o[1] for o in s.occ)==2

def test_needs_wait_is_not_slot_wait():
    s=Sim([R('1',0,[Job('a',5),Job('b',2,('a',),gap=1)])],cap=1).run()
    assert T(s,'1','b')==(6,6,8)

def test_long_first():
    # 2 slots, 3,3,4 s: fifo ends at 7, long first at 6
    js=[Job('a',3),Job('b',3),Job('c',4)]
    assert Sim([R('1',0,js)],cap=2).run().rs['1']['end']==7
    assert Sim([R('1',0,js)],cap=2,priority=lambda j,r:-j.dur).run().rs['1']['end']==6

def test_pending_run_is_replaced_and_holds_no_slot():
    rs=[R(str(i),i,[Job('a',10)],group='g',mode='pending1') for i in range(4)]
    s=Sim(rs,cap=5).run()
    assert [s.rs[str(i)]['state'] for i in range(4)]==['done','superseded','superseded','done']
    assert T(s,'3','a')==(10,10,20) and max(o[1] for o in s.occ)==1

def test_cancel_frees_slot_and_always_job_still_needs_one():
    # run 1's a runs from 0; run 2 cancels it at 4, grace 1 -> a ends 5; v (always, 2 s after cancel) runs 5-7; run 2 starts at 7
    rs=[R('1',0,[Job('a',100),Job('v',3,('a',),always=True,cancel_dur=2)],group='g',mode='cancel'),
        R('2',4,[Job('a',1)],group='g',mode='cancel')]
    s=Sim(rs,cap=1,grace=1).run()
    assert T(s,'1','a')==(0,0,5) and T(s,'1','v')==(5,5,7) and T(s,'2','a')==(7,7,8)

def test_job_group_queue_max_keeps_all():
    rs=[R(str(i),i,[Job('m',10,group='slot')]) for i in range(3)]
    s=Sim(rs,cap=20).run()
    assert [s.st[str(i),'m']['start'] for i in range(3)]==[0,10,20]

def test_outside_cancel_and_group_passes_on():
    rs=[R('0',0,[Job('m',100,group='s')],cancel_at=20),R('1',1,[Job('m',5,group='s')],cancel_at=10),R('2',2,[Job('m',5,group='s')])]
    s=Sim(rs,grace=0).run()
    assert s.st['0','m']['end']==20 and s.st['1','m']['start'] is None and T(s,'2','m')==(20,20,25)

def test_class_cap_leaves_room():
    # 3 slots, background may hold 2: the merge job at 1 starts at once
    rs=[R('b',0,[Job(f'b{i}',10,cls='bg') for i in range(4)]),R('q',1,[Job('m',1,cls='q')])]
    assert Sim(rs,cap=3).run().st['q','m']['start']==10
    s=Sim(rs,cap=3,caps={'bg':2}).run()
    assert s.st['q','m']['start']==1 and s.st['b','b3']['start']==10

def test_max_parallel_inside_one_run():
    rs=[R(str(i),0,[Job(f't{k}',10,cls='t') for k in range(4)]) for i in range(2)]
    s=Sim(rs,cap=20,runcaps={'t':2}).run()
    assert sorted(x['start'] for x in s.st.values())==[0]*4+[10]*4

def test_blocks_and_chain():
    # others hold 1 of 2 slots until 10; q arrives 3 s after p's verdict
    rs=[R('p',0,[Job('a',4),Job('b',4)],verdict_jobs=('a','b')),Run('q','x',[Job('c',1)],after=(('p',3),))]
    s=Sim(rs,cap=2,blocks=[(0,10,1)]).run()
    assert T(s,'p','b')==(0,4,8) and s.rs['q']['arrive']==11

def test_work_is_conserved_and_cap_holds():
    import random
    g=random.Random(1)
    for n in range(100):
        rs=[R(str(i),g.uniform(0,100),[Job(f'j{k}',g.uniform(1,20),(f'j{k-1}',) if k and g.random()<.5 else ()) for k in range(g.randint(1,6))]) for i in range(15)]
        c=g.randint(1,8); s=Sim(rs,cap=c,order=g.choice(['fifo','random','lifo'])).run()
        assert max(o[1] for o in s.occ)<=c and all(x['state']=='done' for x in s.st.values())
        area=sum((b[0]-a[0])*a[1] for a,b in zip(s.occ,s.occ[1:]))
        assert abs(area-sum(j.dur for r in rs for j in r.jobs))<1e-6
        # never idle while someone waits
        ev=sorted({x['start'] for x in s.st.values()})
        for x in s.st.values():
            if x['start']>x['ready']+1e-9:
                assert all(o[1]==c for o in s.occ if x['ready']<=o[0]<x['start']-1e-9)

if __name__=='__main__':
    for k,f in list(globals().items()):
        if k.startswith('test_'): f(); print('ok',k)
