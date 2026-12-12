// Independent expected histories from Part 8 §§5,7–9, P8-L6/L12/L13; synthetic sources and
// scripted candidates, not a production engine. G3 is tested against changed histories as
// well as the reference's clean/faulted histories; a green self-comparison alone is not a test.
import { describe, it } from 'node:test';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { occasionsReference as R, judgeOccasions as G, compareOccasions as compare, submissionToken,
  type OccasionSchedule, type OccasionInput, type OccasionHistory, type OccasionRecord, type RunId, type OccasionKind } from './request-reference.ts';
const key=(kind:string,name:string)=>JSON.stringify([kind,name]);
const pass=key('pass','summer'), finding=key('finding','well'), answer=key('answer','letter'), ruling=key('ruling','divergence');
const id=(key:string,number=1,life=1):RunId=>({key,number,life,generation:1});
const source=(key:string,kind:OccasionKind,at=0,hold=false):OccasionInput=>({do:hold?'next':'source',key,kind,at});
const sub=(at:number,run:RunId,ordinal=1,verdict:'accept'|'refuse'='accept',candidate='prepared',lose=false):OccasionInput=>({do:'submit',at,run,ordinal,verdict,candidate,lose});
const release=(at:number,token:string):OccasionInput=>({do:'release',at,token,key:finding});
const schedule=(inputs:OccasionInput[],until=900):OccasionSchedule=>({inputs,until});
const recs=(h:OccasionHistory)=>h.store.flatMap(c=>c.records);
const starts=(h:OccasionHistory)=>recs(h).filter(r=>r.kind==='start');
const ends=(h:OccasionHistory)=>recs(h).filter(r=>r.kind==='run end');
const shape=(h:OccasionHistory)=>ends(h).map(e=>[e.run.number,e.run.life,e.outcome,e.why]);
const books=(h:OccasionHistory)=>h.store.flatMap(c=>c.entries);
const status=(h:OccasionHistory,t:string)=>h.trace.filter(m=>m.id===t).map(m=>m.what==='reply'?JSON.parse(m.content).answer:m.content);
const checked=(s:OccasionSchedule,f?:Parameters<typeof R>[1])=>{const h=R(s,f);deepStrictEqual(G(R(s),h,s),[]);return h;};

describe('R part 3: preparer occasions, releases and notices',()=>{
  it('derived token uses the domain separator, canonical tuple, and life',()=>{
    equal(submissionToken(id(finding,3,2),5),'sub-c0d9e25fa643311467d0f873b09801525eb5c5c13c75ecefbe92a4b0cde0');
    ok(submissionToken(id(finding,3,3),5)!==submissionToken(id(finding,3,2),5));
  });
  it('pass fails twice, second failure, empty batch and notice in one commit',()=>{
    const h=checked(schedule([source(pass,'pass')],700));
    deepStrictEqual(shape(h),[[1,1,'failed','timed out'],[2,1,'failed','timed out']]);
    const c=h.store.find(c=>c.entries.some(e=>e.kind==='empty'))!;
    deepStrictEqual(c.records.map(r=>r.kind),['run end','close','notice']);
    equal(c.at,600);equal(h.trace.find(m=>m.what==='notice')?.after,c.n);
  });
  it('a completed failure survives; an interrupted number repeats with the original cutoff',()=>{
    const s=schedule([source(pass,'pass'),{do:'play',at:100,token:'new play'},sub(500,id(pass,2,2))],800);
    const h=checked(s,{at:350,down:50});
    deepStrictEqual(shape(h),[[1,1,'failed','timed out'],[2,1,'interrupted',undefined],[2,2,'committed',undefined]]);
    deepStrictEqual(starts(h).map(r=>[r.run.number,r.run.life,r.cutoff,r.deadline]),[[1,1,1,300],[2,1,1,600],[2,2,1,700]]);
  });
  it('late old-life candidate is not admitted; rerun candidate is the one committed; accepted resend after closure',()=>{
    const old=id(answer), fresh=id(answer,1,2), a=submissionToken(old,1), b=submissionToken(fresh,1);
    const s=schedule([source(answer,'answer'),sub(30,old,1,'accept','STALE'),sub(40,fresh,1,'accept','FRESH',true),sub(50,fresh,1,'accept','FRESH'),sub(60,fresh,1,'accept','CHANGED')],100);
    const h=checked(s,{at:10,down:10});
    deepStrictEqual(status(h,a),['attempt-closed']);deepStrictEqual(status(h,b),['accepted','accepted','token-mismatch']);
    equal(recs(h).filter(r=>r.kind==='admission'&&r.token===a).length,0);
    deepStrictEqual(books(h).filter(e=>e.kind==='prepared').map(e=>e.content),['FRESH']);
    equal(recs(h).filter(r=>r.kind==='receipt'&&r.token===b).length,1);
    deepStrictEqual(shape(h),[[1,1,'interrupted',undefined],[1,2,'committed',undefined]]);
  });
  it('a conformance script is keyed by occasion, number and ordinal; a retransmission does not run it twice',()=>{
    const s:OccasionSchedule={inputs:[source(answer,'answer')],until:150,scripts:[{key:answer,number:1,ordinal:1,after:60,verdict:'accept',candidate:'same scripted answer'}]};
    const clean=checked(s);
    deepStrictEqual(books(clean).filter(e=>e.kind==='prepared').map(e=>e.content),['same scripted answer']);
    const h=checked(s,{at:20,down:10});
    deepStrictEqual(shape(h),[[1,1,'interrupted',undefined],[1,2,'committed',undefined]]);
    deepStrictEqual(books(h).filter(e=>e.kind==='prepared').map(e=>e.content),['same scripted answer']);
    deepStrictEqual(status(h,submissionToken(id(answer),1)),['attempt-closed']);
    const accepted=h.trace.filter(m=>m.id===submissionToken(id(answer,1,2),1));
    equal(accepted.length,1);equal(accepted[0]?.at,90);
    equal(recs(h).filter(r=>r.kind==='admission').length,1);
  });
  it('five distinct refusals, not a resend, end the run atomically',()=>{
    const s=schedule([source(answer,'answer'),...([1,1,2,3,4,5] as const).map((n,i)=>sub(10+i*5,id(answer),n,'refuse','bad '+n))],50);
    const h=checked(s);
    equal(ends(h).length,1);deepStrictEqual(shape(h),[[1,1,'failed','submissions refused']]);
    const c=h.store.find(c=>c.records.some(r=>r.kind==='run end'))!;
    deepStrictEqual(c.records.map(r=>r.kind),['admission','receipt','run end']);
    const absent=checked(s,{call:c.n,present:false,down:5});
    const present=checked(s,{call:c.n,present:true,down:5});
    deepStrictEqual(shape(absent),[[1,1,'interrupted',undefined]]);
    deepStrictEqual(shape(present),[[1,1,'failed','submissions refused']]);
    equal(recs(absent).filter(r=>r.kind==='receipt').length,4);
    equal(recs(present).filter(r=>r.kind==='receipt').length,5);
  });
  it('confirmed death counts once; loss of connectivity is not death; deadline wins a same-instant confirmation',()=>{
    const s=schedule([source(pass,'pass'),{do:'disconnect',at:10},{do:'connect',at:20},{do:'died',at:50,run:id(pass)},sub(60,id(pass,2))],100);
    const h=checked(s);deepStrictEqual(shape(h),[[1,1,'failed','preparer died'],[2,1,'committed',undefined]]);
    const tie=checked(schedule([source(pass,'pass'),{do:'died',at:300,run:id(pass)},{do:'died',at:301,run:id(pass)}],310));
    deepStrictEqual(shape(tie),[[1,1,'failed','timed out']]);
    equal(starts(tie).length,2);
    const disconnected=checked(schedule([{do:'disconnect',at:0},source(answer,'answer'),{do:'connect',at:20},sub(35,id(answer))],100));
    deepStrictEqual(disconnected.trace.filter(m=>m.what==='run request').map(m=>[m.at,m.delivered]),[[0,false],[30,true]]);
    deepStrictEqual(shape(disconnected),[[1,1,'committed',undefined]]);
    const death= h.store.find(c=>c.records.some(r=>r.kind==='run end'&&r.why==='preparer died'))!;
    const killed=checked(s,{call:death.n,present:false,down:5});
    equal(ends(killed)[0]?.outcome,'interrupted');
    const durable=checked(s,{call:death.n,present:true,down:5});
    equal(ends(durable)[0]?.why,'preparer died');
    equal(ends(durable).filter(e=>e.why==='preparer died').length,1);
  });
  it('exhaustion and the grant survive interruption; second release refused; fresh grant for number four',()=>{
    const s=schedule([source(finding,'finding'),release(650,'grant-a'),release(660,'no-b'),release(710,'no-c'),release(1020,'grant-d'),release(1030,'grant-a')],1040);
    const h=checked(s,{at:675,down:25});
    deepStrictEqual(shape(h),[[1,1,'failed','timed out'],[2,1,'failed','timed out'],[3,1,'interrupted',undefined],[3,2,'failed','timed out']]);
    deepStrictEqual(starts(h).map(r=>[r.run.number,r.run.life]),[[1,1],[2,1],[3,1],[3,2],[4,2]]);
    const grants=h.store.filter(c=>c.records.some(r=>r.kind==='grant'));
    equal(grants.length,2);equal(starts(h)[2]?.grant,grants[0]?.n);equal(starts(h)[3]?.grant,grants[0]?.n);
    equal(recs(h).filter(r=>r.kind==='use').length,2);
    deepStrictEqual(status(h,'grant-a'),['release granted','release granted']);
    deepStrictEqual(status(h,'no-b'),['release-pending']);deepStrictEqual(status(h,'no-c'),['release-pending']);
    deepStrictEqual(recs(h).filter(r=>r.kind==='notice').map(r=>r.failures),[2,3]);
  });
  it('acknowledgements do not release exhausted findings; two tokens each commit once; resend replays',()=>{
    // Opening 1, source 2, start 3, fail 4, start 5, second failure+notice 6.
    const s=schedule([source(finding,'finding'),{do:'steward-connect',at:620},{do:'ack',at:680,notice:6,token:'ack-a'},
      {do:'ack',at:690,notice:6,token:'ack-b'},{do:'ack',at:700,notice:6,token:'ack-a'},{do:'steward-connect',at:710}],800);
    const h=checked(s);
    deepStrictEqual(h.trace.filter(m=>m.what==='notice').map(m=>[m.at,m.id,m.to]),[[600,'6','steward'],[620,'6','steward'],[680,'6','steward']]);
    // The resend timer and the first acknowledgement are eligible together at 680:
    // the timer is first (Part 8 §8); the acknowledgement stops all later resends.
    equal(recs(h).filter(r=>r.kind==='ack').length,2);equal(starts(h).length,2);equal(recs(h).filter(r=>r.kind==='grant').length,0);
    deepStrictEqual(status(h,'ack-a'),['acknowledged','acknowledged']);
  });
  it('finding source and rerun precede unrelated play while next remains open; cutoff remains fixed',()=>{
    const s=schedule([source(finding,'finding',0,true),{do:'play',at:5,token:'held play'},source(answer,'answer',6),
      sub(30,id(finding,1,1),1,'accept','stale'),sub(40,id(finding,1,2),1,'accept','found')],80);
    const h=checked(s,{at:10,down:10});
    deepStrictEqual(books(h).map(e=>[e.kind,e.key]),[['head',finding],['source',finding],['prepared',finding],['end',finding],['play','held play'],['source',answer]]);
    deepStrictEqual(starts(h).filter(r=>r.run.key===finding).map(r=>[r.run.life,r.cutoff]),[[1,2],[2,2]]);
    const found=h.store.find(c=>c.entries.some(e=>e.kind==='prepared'))!;
    ok(found.records.some(r=>r.kind==='settled'&&r.how==='found'));
  });
  it('a due search wait releases next; late finding commits after next and before later delivery',()=>{
    const s=schedule([source(finding,'finding',0,true),{do:'play',at:10,token:'held play'},sub(100,id(finding))],110);
    const h=checked(s);
    deepStrictEqual(books(h).map(e=>e.kind),['head','source','end','play','prepared']);
    equal(h.store.find(c=>c.records.some(r=>r.kind==='settled'))?.at,90);
    deepStrictEqual(recs(h).filter(r=>r.kind==='settled').map(r=>r.how),['waiting']);
  });
  it('opening settles an expired dependency wait before ending next and restarting the finding',()=>{
    const s=schedule([source(finding,'finding',0,true),{do:'play',at:5,token:'held play'}],200);
    const h=checked(s,{at:50,down:100});
    // Phase 1 ends at 150, but the wait was already eligible at 90.
    // This is a hand-enumerated durable history, not another call to R.
    deepStrictEqual(h.store.map(c=>[c.at,c.records.map(r=>r.kind),c.entries.map(e=>e.kind)]),[
      [0,['opening'],[]],[0,['head'],['head']],[0,['source','wait'],['source']],[0,['start'],[]],
      [150,['opening','run end'],[]],[150,['settled'],[]],[150,['next end'],['end']],[150,['start'],[]],[150,[],['play']],
    ]);
    deepStrictEqual(shape(h),[[1,1,'interrupted',undefined]]);
    deepStrictEqual(starts(h).map(r=>[r.run.number,r.run.life,r.cutoff,r.deadline]),[[1,1,2,300],[1,2,2,450]]);
    equal(recs(h).find(r=>r.kind==='settled')?.how,'waiting');
    const [opening,head,sourceBatch,firstStart,reopen,wait,end,restart,play]=h.store;
    // Recreate the old R history, including the run request's observed
    // durable position. Then move just the restart between wait and end.
    for(const [order,expected] of [
      [[restart,wait,end],'eligible overdue wait'],
      [[wait,restart,end],'settled next ended'],
    ] as const){
      const store=[opening,head,sourceBatch,firstStart,reopen,...order,play].map((c,i)=>({...c,n:i+1}));
      const moved=store.find(c=>c.records.some(r=>r.kind==='start'&&r.run.life===2))!;
      const bad={...h,store,trace:h.trace.map(m=>m.what==='run request'&&m.at===150?{...m,after:moved.n}:m)};
      ok(G(R(s),bad,s).some(x=>x.includes(expected)),expected);
      ok(compare(h,bad).includes('store'));
    }
  });
  it('phase 2 follows a pass through its logged divergence ruling before unrelated play',()=>{
    const s=schedule([source(pass,'pass',0,true),{do:'play',at:5,token:'held play'},
      {do:'submit',at:10,run:id(pass),ordinal:1,verdict:'accept',candidate:'divergence',divergence:{key:ruling,read:true}},
      sub(20,id(ruling))],100);
    const h=checked(s);
    deepStrictEqual(books(h).map(e=>[e.kind,e.key]),[['head',pass],['source',pass],['prepared',pass],['source',ruling],['prepared',ruling],['end',pass],['play','held play']]);
    equal(starts(h)[1]?.cutoff,4);
  });
  it('a notice durable but unreported at a kill is owed on opening; never sent before the store reports it',()=>{
    const s=schedule([source(finding,'finding')],650);
    const h=checked(s,{call:6,present:true,down:10});
    deepStrictEqual(h.trace.filter(m=>m.what==='notice').map(m=>[m.at,m.id,m.after]),[[610,'6',7]]);
    equal(starts(h).length,2);
  });
  it('an exact accepted resend and a closed-attempt refusal are reads even under another next hold',()=>{
    const s=schedule([source(answer,'answer'),sub(5,id(answer),1,'accept','earlier'),source(finding,'finding',10,true),
      sub(20,id(answer),1,'accept','earlier'),sub(21,id(answer),2,'accept','late'),sub(50,id(finding))],100);
    const h=checked(s);
    const replay=h.trace.filter(m=>m.id===submissionToken(id(answer),1));
    deepStrictEqual(replay.map(m=>[m.at,JSON.parse(m.content).answer]),[[5,'accepted'],[20,'accepted']]);
    deepStrictEqual(status(h,submissionToken(id(answer),2)),['attempt-closed']);
    equal(h.trace.find(m=>m.id===submissionToken(id(answer),2))?.at,21);
    equal(recs(h).filter(r=>r.kind==='admission'&&r.run?.key===answer).length,1);
  });
  it('G3 checks every store boundary of a two-failure passage, including absent/present and write failure',()=>{
    const s=schedule([source(pass,'pass')],1100), clean=R(s);
    deepStrictEqual(G(clean,clean,s),[]);
    for(const c of clean.store)for(const present of [false,true]){
      const h=checked(s,{call:c.n,present,down:30});ok(h.atFault);equal(ends(h).filter(e=>e.outcome==='failed').length,2);
      equal(books(h).filter(e=>e.kind==='empty').length,1);
    }
    for(const c of clean.store)checked(s,{call:c.n,present:false,down:0,failed:true});
  });
  it('G3 catches independent history mutations; R comparison notices changed book or trace',()=>{
    const s=schedule([source(pass,'pass')],700), clean=R(s);
    const mutate=(fn:(r:OccasionRecord)=>OccasionRecord|undefined):OccasionHistory=>({...clean,store:clean.store.map(c=>({...c,records:c.records.flatMap(r=>{const m=fn(r);return m?[m]:[]})}))});
    const mutants=[
      mutate(r=>r.kind==='start'&&r.run.number===2?{...r,run:{...r.run,number:1}}:r),
      mutate(r=>r.kind==='start'&&r.run.number===2?{...r,cutoff:r.cutoff+1}:r),
      mutate(r=>r.kind==='run end'&&r.run.number===1?undefined:r),
      mutate(r=>r.kind==='close'?undefined:r),
      mutate(r=>r.kind==='notice'?undefined:r),
      {...clean,trace:clean.trace.map(m=>m.what==='notice'?{...m,to:'preparer' as const}:m)},
      {...clean,trace:clean.trace.map(m=>m.what==='run request'?{...m,after:0}:m)},
      {...clean,trace:clean.trace.filter(m=>m.what!=='notice')},
      {...clean,trace:clean.trace.filter(m=>m.what!=='run request'||m.at!==30)},
    ];
    for(const m of mutants){ok(G(clean,m,s).length>0);ok(compare(clean,m).length>0);}
    const interrupted=checked(schedule([source(answer,'answer')],50),{at:10,down:10});
    const counted={...interrupted,store:interrupted.store.map(c=>({...c,records:c.records.map(r=>r.kind==='run end'&&r.outcome==='interrupted'?{...r,outcome:'failed' as const,why:'preparer died' as const}:r)}))};
    ok(G(R(schedule([source(answer,'answer')],50)),counted,schedule([source(answer,'answer')],50)).some(x=>x.includes('G3')));
  });
});


describe('M1.26o: executable broken occasion engines on existing matrix histories',()=>{
  it('X3: G4 rejects writing a completed next again at opening',()=>{
    const s=schedule([source(finding,'finding',0,true),sub(20,id(finding))],100);
    const fault={at:40,down:10}, good=checked(s,fault), bad=R(s,fault,'X3');
    equal(bad.faults?.length,1);
    equal(books(good).filter(e=>e.kind==='end').length,1);
    equal(books(bad).filter(e=>e.kind==='end').length,2);
    ok(G(R(s),bad,s).includes('G4: next end not owed'));
  });
  it('X6: G3 rejects holding a live dependency submission during opening',()=>{
    const s=schedule([source(finding,'finding',0,true),sub(40,id(finding,1,2))],120);
    const fault={at:10,down:10}, good=checked(s,fault), bad=R(s,fault,'X6');
    equal(bad.faults?.length,1);
    equal(books(good).findIndex(e=>e.kind==='prepared')<books(good).findIndex(e=>e.kind==='end'),true);
    equal(books(bad).findIndex(e=>e.kind==='prepared')>books(bad).findIndex(e=>e.kind==='end'),true);
    ok(G(R(s),bad,s).includes('G3: eligible dependency submission held until next ended'));
  });
  it('X15: R rejects committing another occasion submission inside next',()=>{
    const s=schedule([source(answer,'answer'),source(finding,'finding',10,true),
      sub(20,id(answer)),sub(30,id(finding))],100);
    const good=checked(s), bad=R(s,undefined,'X15');
    const order=(h:OccasionHistory)=>books(h).filter(e=>e.kind==='prepared'||e.kind==='end').map(e=>[e.kind,e.key]);
    deepStrictEqual(order(good),[['prepared',finding],['end',finding],['prepared',answer]]);
    deepStrictEqual(order(bad),[['prepared',answer],['prepared',finding],['end',finding]]);
    ok(compare(good,bad).includes('store'));
    ok(G(good,bad,s).includes('G3: unrelated submission under next hold'));
  });
  it('X4: G3 rejects forgetting a completed failure across opening',()=>{
    const s=schedule([source(pass,'pass')],700), fault={at:350,down:50};
    const clean=R(s), good=checked(s,fault);
    deepStrictEqual(R(s,undefined,'X4'),clean);
    const bad=R(s,fault,'X4');
    equal(bad.faults?.length,1);
    equal(ends(good)[0]?.outcome,'failed');
    equal(starts(bad).find(r=>r.run.life===2)?.run.number,1);
    ok(G(clean,bad,s).includes('G3: illegal start/attempt number'));
  });
  it('X5: G3 rejects charging an interrupted run as a failure',()=>{
    const s=schedule([source(pass,'pass')],100), fault={at:10,down:10};
    const clean=R(s), good=checked(s,fault);
    deepStrictEqual(R(s,undefined,'X5'),clean);
    const bad=R(s,fault,'X5');
    equal(bad.faults?.length,1);
    equal(ends(good)[0]?.outcome,'interrupted');
    equal(ends(bad)[0]?.outcome,'failed');
    ok(G(clean,bad,s).includes('G3: death not confirmed'));
  });
  it('X12: R rejects accepting the late candidate from the interrupted life',()=>{
    const s=schedule([source(finding,'finding'),sub(30,id(finding),1,'accept','STALE'),sub(40,id(finding,1,2),1,'accept','FRESH')],100);
    const fault={at:10,down:10}, good=checked(s,fault), bad=R(s,fault,'X12');
    equal(bad.faults?.length,1);
    deepStrictEqual(books(good).filter(e=>e.kind==='prepared').map(e=>e.content),['FRESH']);
    deepStrictEqual(books(bad).filter(e=>e.kind==='prepared').map(e=>e.content),['STALE']);
    ok(compare(good,bad).includes('store'));
    ok(G(R(s),bad,s).includes('G3: late or foreign-run submission admitted'));
  });
  it('X16: G3 rejects the steward being told a volatile release was granted',()=>{
    const s=schedule([source(finding,'finding'),release(650,'grant-a')],800), clean=R(s);
    const boundary=clean.boundaries!.find(b=>b.what==='send'&&b.id==='grant-a');
    ok(boundary);
    const fault={boundary:boundary.i,down:25};
    const good=checked(s,fault), bad=R(s,fault,'X16');
    equal(bad.faults?.length,1);
    deepStrictEqual(status(bad,'grant-a'),['release granted']);
    ok(starts(good).some(r=>r.run.life===2&&r.run.number===3));
    ok(!starts(bad).some(r=>r.run.number===3));
    ok(G(clean,bad,s).includes('G3: granted reply without durable grant'));
  });
});
