"""Disposable, independent SQLite experiment. Run with Python 3.11+.
Each computer has its own WAL database. Authentication is a precondition
represented by a boolean and a trusted origin. No signing or network code.
All requests are examples, with no user data. No changes outside a temp dir.
"""
from __future__ import annotations

import concurrent.futures as threads
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
from threading import Barrier
from contextlib import contextmanager

def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)

def request(n=42, *, issuer='fabsh-1', home='mac', destination='team', target='t7-v1',
            name='t7', sender=('sender-1',), message=None):
    return dict(home=home, issuer=issuer, n=str(n), sender=list(sender),
                destination=destination, target=target, name=name,
                message={'input':'fix', 'notes':'rename the flag'} if message is None else message)

def key(r):
    return encode([r['home'], r['issuer'], r['n']])

@contextmanager
def transaction(db):
    c = sqlite3.connect(db, timeout=15, isolation_level=None)
    try:
        c.execute('PRAGMA synchronous=FULL')
        c.execute('BEGIN IMMEDIATE')
        yield c
        c.execute('COMMIT')
    except BaseException:
        if c.in_transaction:
            c.execute('ROLLBACK')
        raise
    finally:
        c.close()

def init(path):
    c = sqlite3.connect(path)
    assert c.execute('PRAGMA journal_mode=WAL').fetchone()[0] == 'wal'
    c.close()
    with transaction(path) as c:
        c.execute('CREATE TABLE sends (id TEXT PRIMARY KEY, body TEXT NOT NULL, answer TEXT)')
        c.execute('CREATE TABLE facts (name TEXT PRIMARY KEY, target TEXT, allowed INTEGER)')
        c.execute('CREATE TABLE decisions (id TEXT PRIMARY KEY, body TEXT NOT NULL, answer TEXT NOT NULL)')
        c.execute('CREATE TABLE inbox (pos INTEGER PRIMARY KEY, id TEXT UNIQUE, body TEXT NOT NULL)')
        c.execute("INSERT INTO facts VALUES ('t7','t7-v1',1), ('t8','t8-v1',1)")

def crash(actual, expected):
    if actual == expected:
        os._exit(72)  # only a disposable child, intentionally without cleanup

def bind(db, r, *, retry=False, cut=None):
    with transaction(db) as c:
        found = c.execute('SELECT body FROM sends WHERE id=?',(key(r),)).fetchone()
        if found:
            if found[0] != encode(r):
                return 'changed'
            return json.loads(found[0])
        if retry:
            return 'missing'
        c.execute('INSERT INTO sends VALUES (?,?,NULL)', (key(r),encode(r)))
        crash(cut, 'source uncommitted')
    crash(cut, 'source committed')
    return json.loads(encode(r))

def receive(db, r, *, authenticated=True, origin='mac', keep_denials=True, cut=None):
    if not authenticated or origin!=r['home'] or db.stem!=r['destination']:
        return 'unauthenticated or misrouted'
    with transaction(db) as c:
        row = c.execute('SELECT body,answer FROM decisions WHERE id=?',(key(r),)).fetchone()
        if row:
            return row[1] if row[0]==encode(r) else 'changed'
        facts=c.execute('SELECT target,allowed FROM facts WHERE name=?',(r['name'],)).fetchone()
        if not facts or facts[0]!=r['target']:
            answer='gone'
        elif not facts[1]:
            answer='denied'
        else:
            pos=c.execute('INSERT INTO inbox(id,body) VALUES (?,?)',(key(r),encode(r))).lastrowid
            answer='kept '+str(pos)
            crash(cut, 'inbox written before decision')
        if keep_denials or answer.startswith('kept'):
            c.execute('INSERT INTO decisions VALUES (?,?,?)',(key(r),encode(r),answer))
        crash(cut, 'decision written before commit')
    crash(cut, 'decision committed before reply')
    return answer

def finish(db, r, reply, cut=None):
    with transaction(db) as c:
        old=c.execute('SELECT answer FROM sends WHERE id=? AND body=?',(key(r),encode(r))).fetchone()
        assert old and old[0] in (None,reply)
        c.execute('UPDATE sends SET answer=? WHERE id=?',(reply,key(r)))
        crash(cut,'answer written before commit')
    crash(cut,'answer committed')

def facts(db, target='t7-v1', allowed=True):
    with transaction(db) as c:
        c.execute("UPDATE facts SET target=?, allowed=? WHERE name='t7'",(target,allowed))

def count(db, table='inbox'):
    with transaction(db) as c:
        assert c.execute('PRAGMA quick_check').fetchone()[0]=='ok'
        return c.execute('SELECT count(*) FROM '+table).fetchone()[0]

def child(folder, cut):
    mac=folder/'mac.db'
    team=folder/'team.db'
    saved=bind(mac,request(),cut=cut)
    ans=receive(team,saved,cut=cut)
    finish(mac,saved,ans,cut=cut)
    raise AssertionError('fault injection was not reached')

def crash_trials(work):
    cuts=['source uncommitted','source committed','inbox written before decision',
          'decision written before commit','decision committed before reply',
          'answer written before commit','answer committed']
    outcomes={}
    for i,cut in enumerate(cuts):
        for reuse in (False,True):
            root=work/('crash-%s-%s'%(i,reuse))
            root.mkdir()
            mac=root/'mac.db'
            team=root/'team.db'
            init(mac)
            init(team)
            code=subprocess.run([sys.executable,__file__,'child',str(root),cut]).returncode
            assert code==72, (code,cut)
            assert count(mac,'sends')==int(i>0)
            assert count(team)==count(team,'decisions')==int(i>=4)
            if reuse:
                facts(team,'t7-v2')
            r=bind(mac,request(),retry=True)
            if r=='missing':
                assert i==0 and count(team)==0
                result='missing'
            else:
                result=receive(team,r)
                assert result==('gone' if reuse and i<4 else 'kept 1'),(cut,reuse,result)
                finish(mac,r,result)
                for _ in range(4):
                    assert receive(team,bind(mac,r,retry=True))==result
                assert count(team)==int(result=='kept 1')
            outcomes[cut+(' + new holder' if reuse else ' + same holder')]=result
    return outcomes

def race(root):
    mac,team,other=[root/(x+'.db') for x in ('mac','team','other')]
    for db in (mac,team,other):
        init(db)
    wins={}
    # Two threads on separate connections race to spend an issuer's number.
    # The winning commit can be delayed. The loser sees the persisted binding.
    with threads.ThreadPoolExecutor(max_workers=8) as pool:
        for i in range(100):
            gate=Barrier(2)
            def attempt(dest):
                req=request(i,destination=dest)
                gate.wait()
                record=bind(mac,req)
                if record=='changed':
                    return 'changed'
                assert receive(root/(dest+'.db'),record).startswith('kept ')
                return dest
            result=list(pool.map(attempt, ['team','other']))
            assert result.count('changed')==1
            dest=next(r for r in result if r!='changed')
            wins[dest]=wins.get(dest,0)+1
        assert count(team)+count(other)==100
        # Sender issues two independent requests with number 800, one per process.
        for issuer in ['fabsh-1','fabsh-2']:
            saved=bind(mac, request(800,issuer=issuer))
            replies=list(pool.map(lambda _: receive(team,saved), range(128)))
            assert len(set(replies))==1 and replies[0].startswith('kept ')
    assert count(team)+count(other)==102
    r=request(800)
    assert receive(team,r,authenticated=False)=='unauthenticated or misrouted'
    assert receive(team,r,origin='other')=='unauthenticated or misrouted'
    assert receive(other,r)=='unauthenticated or misrouted'
    for change in [dict(sender=('sender-2',)),dict(sender=('sender-1','scout')),dict(name='t8',target='t8-v1'),
                   dict(target='t7-v2'),dict(message={'input':'fix','notes':'change tests'})]:
        changed=request(800,**change)
        assert bind(mac, changed, retry=True)=='changed'
        assert receive(team,changed)=='changed'
    assert count(team)+count(other)==102
    # Construct the same JSON with a different object member order.
    assert bind(mac,request(800,message={'notes':'rename the flag','input':'fix'}),retry=True)==r
    return {'distinct_races':100,'one_commit_each':sum(wins.values()),'winning_computers':wins,
            'exact_copies':256,'distinct_issuers':2,'additional_deliveries':2,
            'changed_request_cases':5,'rejected_unauthenticated_or_misrouted_cases':3}

def denial(root):
    ans={}
    for keep in [False,True]:
        dest=root/('deny_'+str(keep)+'.db')
        init(dest)
        r=request(destination=dest.stem)
        facts(dest,allowed=False)
        first=receive(dest,r,keep_denials=keep)
        assert first=='denied'
        # Same packet outstanding when the first reply arrives.
        facts(dest,allowed=True)
        late=receive(dest,r,keep_denials=keep)
        assert late==('denied' if keep else 'kept 1')
        fresh=receive(dest,request(43,destination=dest.stem),keep_denials=keep)
        assert fresh.startswith('kept ')
        ans['remember rejection' if keep else 'success only']=dict(first=first,late_copy=late,new_number=fresh)
    return ans

def rollback(root):
    d=root/'restore'
    d.mkdir()
    home,restored,first,second=[d/(s+'.db') for s in ['home','restored','first','second']]
    for db in (home,first,second):
        init(db)
    # snapshot taken immediately before the original send
    a,b=sqlite3.connect(home),sqlite3.connect(restored)
    a.backup(b)
    a.close()
    b.close()
    one=bind(home,request(destination='first'))
    assert receive(first,one)=='kept 1'
    replacement=request(destination='second',target='t8-v1',name='t8')
    assert bind(home,replacement)=='changed'
    assert bind(restored,replacement,retry=True)=='missing'
    # A rolled-back local counter can generate the *same* number as new.
    # This is deliberately a failing design. Neither receiver sees the other.
    two=bind(restored,replacement)
    assert key(one)==key(two)
    assert receive(second,two)=='kept 1'
    assert count(first)+count(second)==2
    return {'normal_home':'changed','explicit_retry_after_restore':'missing',
            'if_restored_home_reissues_old_number_as_new':'two separate acceptances'}

def main():
    with tempfile.TemporaryDirectory(prefix='inbox-lab-') as tmp:
        root=Path(tmp)
        print(json.dumps(dict(crash=crash_trials(root),concurrent=race(root),
                              permission=denial(root),restored_snapshot=rollback(root)),indent=2))

if __name__=='__main__':
    if not __debug__:
        raise RuntimeError('Remove -O. Assertions are part of this experiment.')
    if len(sys.argv)==4 and sys.argv[1]=='child':
        child(Path(sys.argv[2]),sys.argv[3])
    else:
        main()
