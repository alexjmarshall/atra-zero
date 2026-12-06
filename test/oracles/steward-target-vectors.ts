// M1.AMSo — independently derived B20 target, replay and restore controls.
// Part 8 §§5,7,9,10,40; adopted 1582726cf977395df21e71aefeefd28b20769525.
// Bind the real authenticated request desk, writer and notifier to these controls in M1.16.
// No expected values may be used to populate observed fields. Raw observations must come from the actual
// store, transport, and fixture transitions, not from a mock return or the expected case.
import { createHash } from 'node:crypto';
export interface Position { commit: number; at: number; n: number }
export interface NoticeIdentity { campaign: string; generation: number; cause: Position }
export interface Sender { party: string; campaign: string; player?: string }
export interface Request { sender: Sender; generation: number; token: string; operation: string; payload: Record<string, unknown>; mode?: 'status' }
// Raw JSON from the store/wire, intentionally not engine types: unexpected fields remain observable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;
export interface Commit { number: number; entries: readonly unknown[]; records: readonly Raw[] }
export interface Snapshot { book: readonly unknown[]; commits: readonly Commit[] }
export interface Response { to: Sender; kind: string; body?: Raw; receipt?: Raw; code?: string; replyBytes?: string }
export interface Observation { before: Snapshot; after: Snapshot; response: Response; deliveries: readonly Sender[] }
export interface RestoreObservation { copy: Snapshot; discarded: Snapshot; installed: Snapshot; reused: Snapshot; reconnected: readonly NoticeIdentity[]; afterMinute: readonly NoticeIdentity[] }
export interface Case { id: string; stage: string; request: Request; expect: { kind: string; done?: string; faults?: readonly (readonly string[])[]; code?: string; from?: string } }
// Stage fixture obligations: owed/running/closed as named, exhausted after two completed failures;
// authorised after 06; reexhausted after run 3 starts (atomic use), is interrupted, restarts on
// the same grant, and fails; notices contains A and B; restarted follows two valid acknowledgements
// and an engine restart. Restored installs a checked copy holding A and acknowledged B, discards
// later C and A's later acknowledgement, then raises D at C's reused position. 11's admission is
// in the copy: old-generation status is lawful, a fresh old-generation request is not.
// If a fixture uses concrete identities other than these, translate the fixture at input time, never
// expected outputs. These are literal synthetic positions chosen for a controlled campaign.
const canon = (v: unknown): string => { if(Array.isArray(v))return '['+v.map(canon).join(',')+']'; if(v!==null&&typeof v==='object')return '{'+Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>JSON.stringify(k)+':'+canon(x)).join(',')+'}';return JSON.stringify(v); };
const same = (a: unknown,b: unknown): boolean => canon(a)===canon(b);

export const A: NoticeIdentity={"campaign":"p05","generation":1,"cause":{"commit":12,"at":9,"n":1}}, B: NoticeIdentity={"campaign":"p05","generation":1,"cause":{"commit":13,"at":9,"n":0}}, C: NoticeIdentity={"campaign":"p05","generation":1,"cause":{"commit":16,"at":10,"n":1}}, D: NoticeIdentity={"campaign":"p05","generation":2,"cause":{"commit":16,"at":10,"n":1}};
export const cases: readonly Case[] = [
  {
    "id": "01",
    "stage": "owed",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-01",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "release-pending",
          "/occasion"
        ]
      ]
    }
  },
  {
    "id": "02",
    "stage": "running",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-02",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "release-pending",
          "/occasion"
        ]
      ]
    }
  },
  {
    "id": "03",
    "stage": "closed",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-03",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "release-pending",
          "/occasion"
        ]
      ]
    }
  },
  {
    "id": "04",
    "stage": "exhausted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-04",
      "operation": "release",
      "payload": {
        "occasion": "[\"barbara\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "release-pending",
          "/occasion"
        ]
      ]
    }
  },
  {
    "id": "05",
    "stage": "exhausted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-05",
      "operation": "release",
      "payload": {
        "key": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "request-invalid",
          "/key"
        ],
        [
          "request-invalid",
          "/occasion"
        ]
      ]
    }
  },
  {
    "id": "06",
    "stage": "exhausted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-06",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "write",
      "done": "granted"
    }
  },
  {
    "id": "07",
    "stage": "authorised",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-07",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "release-pending",
          "/occasion"
        ]
      ]
    }
  },
  {
    "id": "08",
    "stage": "reexhausted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-06",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "replay",
      "from": "06"
    }
  },
  {
    "id": "09",
    "stage": "reexhausted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-06",
      "operation": "release",
      "payload": {
        "occasion": "[\"barbara\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "status",
      "code": "token-mismatch"
    }
  },
  {
    "id": "10",
    "stage": "reexhausted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-10",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "write",
      "done": "granted"
    }
  },
  {
    "id": "11",
    "stage": "notices",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-11",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "write",
      "done": "acknowledged"
    }
  },
  {
    "id": "12",
    "stage": "notices",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-12",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "write",
      "done": "acknowledged"
    }
  },
  {
    "id": "13",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-11",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "replay",
      "from": "11"
    }
  },
  {
    "id": "14",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-11",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 13,
            "at": 9,
            "n": 0
          }
        }
      }
    },
    "expect": {
      "kind": "status",
      "code": "token-mismatch"
    }
  },
  {
    "id": "15",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-15",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p06",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "notice-unknown",
          "/notice"
        ]
      ]
    }
  },
  {
    "id": "16",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-16",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 2,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "notice-unknown",
          "/notice"
        ]
      ]
    }
  },
  {
    "id": "17",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-17",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 99,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "notice-unknown",
          "/notice"
        ]
      ]
    }
  },
  {
    "id": "18",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-18",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 10,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "notice-unknown",
          "/notice"
        ]
      ]
    }
  },
  {
    "id": "19",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-19",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 0
          }
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "notice-unknown",
          "/notice"
        ]
      ]
    }
  },
  {
    "id": "20",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-20",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": "damage report"
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "request-invalid",
          "/notice/cause"
        ]
      ]
    }
  },
  {
    "id": "21",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 2,
      "token": "steward-target-21",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "write",
      "done": "acknowledged"
    }
  },
  {
    "id": "22",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 2,
      "token": "steward-target-22",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 13,
            "at": 9,
            "n": 0
          }
        }
      }
    },
    "expect": {
      "kind": "write",
      "done": "acknowledged"
    }
  },
  {
    "id": "23",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 2,
      "token": "steward-target-23",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 16,
            "at": 10,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "refusal",
      "faults": [
        [
          "notice-unknown",
          "/notice"
        ]
      ]
    }
  },
  {
    "id": "24",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 2,
      "token": "steward-target-24",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 2,
          "cause": {
            "commit": 16,
            "at": 10,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "write",
      "done": "acknowledged"
    }
  },
  {
    "id": "25",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-25",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "status",
      "code": "generation-changed"
    }
  },
  {
    "id": "26",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "relay",
        "campaign": "p05",
        "player": "lienhart"
      },
      "generation": 2,
      "token": "steward-target-26",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "denied"
    }
  },
  {
    "id": "27",
    "stage": "restarted",
    "request": {
      "sender": {
        "party": "relay",
        "campaign": "p05",
        "player": "lienhart"
      },
      "generation": 1,
      "token": "steward-target-11",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      }
    },
    "expect": {
      "kind": "denied"
    }
  },
  {
    "id": "28",
    "stage": "exhausted",
    "request": {
      "sender": {
        "party": "relay",
        "campaign": "p05",
        "player": "lienhart"
      },
      "generation": 1,
      "token": "steward-target-28",
      "operation": "release",
      "payload": {
        "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
      }
    },
    "expect": {
      "kind": "denied"
    }
  },
  {
    "id": "29",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-11",
      "operation": "acknowledgement",
      "payload": {
        "notice": {
          "campaign": "p05",
          "generation": 1,
          "cause": {
            "commit": 12,
            "at": 9,
            "n": 1
          }
        }
      },
      "mode": "status"
    },
    "expect": {
      "kind": "status-answer",
      "from": "11"
    }
  }
];
export const inputs = cases.map(({id,stage,request})=>({id,stage,request}));
export type StewardTargetsUnderTest = (inputs: readonly {id:string;stage:string;request:Request}[]) => Promise<{steps:readonly Observation[];restore:RestoreObservation}>;
export function auditStep(c: Case,o: Observation,history: ReadonlyMap<string,Response>): string[]{
  const bad: string[]=[];
  const fail=(m: string)=>bad.push(c.id+': '+m);
  const e=c.expect, q=c.request;
  const before=o.before,after=o.after;
  if(!same(before.book,after.book))fail('request changed the book');
  if(!same(before.commits,after.commits.slice(0,before.commits.length)))fail('request rewrote its durable prefix');
  const delta=after.commits.slice(before.commits.length);
  if(o.deliveries.some(d=>d.party!=='steward'))fail('steward request disclosed to another party');
  if(!same(o.response.to,q.sender))fail('answer sent to wrong credential');
  if(e.kind==='denied'||e.kind==='status'||e.kind==='replay'||e.kind==='status-answer'){
    if(delta.length!==0)fail('transport/replay/status made a durable write');
    if(e.kind==='denied'){if(o.response.kind!=='denied'&&o.response.kind!=='status')fail('unauthorised role answered');if(o.response.receipt!==undefined||o.response.body!==undefined)fail('unauthorised role learned request data');}
    if(e.kind==='status'){if(o.response.kind!=='status'||o.response.code!==e.code||o.response.receipt!==undefined||o.response.body!==undefined)fail('wrong or disclosing transport status');}
    if(e.kind==='replay'||e.kind==='status-answer'){const prev=history.get(e.from ?? '');if(!prev||o.response.kind!==(e.kind==='replay'?'reply':'answered')||!same(o.response.body,prev.body)||o.response.replyBytes!==prev.replyBytes)fail('not exact stored reply');}
    return bad;
  }
  if(delta.length!==1){fail('B20 must be exactly one commit');return bad;}
  const commit=delta[0];
  if(commit.entries.length!==0)fail('B20 has book entries');
  const recs=commit.records;
  const ad=recs.find(x=>x.kind==='admission'),rc=recs.find(x=>x.kind==='receipt');
  if(!ad||!rc){fail('missing admission or receipt');return bad;}
  if(recs.length!==(e.kind==='write'?3:2))fail('unexpected B20 record');
  if(recs.some(x=>x.position?.commit!==commit.number))fail('records not at observed commit');
  if(ad.token!==q.token||ad.generation!==q.generation||ad.operation!==q.operation||!same(ad.sender,q.sender)||!same(ad.request,q.payload)||ad.digest!==createHash('sha256').update(canon({operation:q.operation,payload:q.payload})).digest('hex'))fail('admission identity, digest or payload differs');
  if(rc.token!==q.token||rc.generation!==q.generation||rc.as_of!==before.book.length)fail('wrong receipt binding');
  if(o.response.kind!=='reply'||!same(o.response.body,rc.reply)||typeof o.response.replyBytes!=='string'||!o.response.replyBytes.length)fail('response not durable receipt reply');
  if(e.kind==='refusal'){
    const faults=rc.reply?.refused;
    if(rc.answer!=='refused'||rc.records!==undefined||rc.batches!==undefined||!Array.isArray(faults)||!same(faults.map((x: Raw)=>[x.code,x.path]),e.faults)||faults.some((x: Raw)=>typeof x.stands_if!=='string'||!x.stands_if.length))fail('wrong B20 refusal');
  }else{
    const expectedKind=e.done==='granted'?'release granted':'notice acknowledged';
    const effect=recs.find(x=>x.kind===expectedKind);
    if(!effect||effect.token!==q.token||rc.answer!=='operational'||!same(rc.reply,{done:e.done})||!same(rc.records,[effect.position])||rc.batches!==undefined)fail('wrong operational record or receipt');
    else if(e.done==='granted'){if(effect.occasion!==q.payload.occasion)fail('grant targets wrong occasion');}
    else{const notice=q.payload.notice as NoticeIdentity;const known=before.commits.flatMap(x=>x.records).filter(x=>x.kind==='notice raised'&&same(x.position,notice.cause)&&same(x.notice?.cause,notice.cause)&&x.notice?.campaign===notice.campaign&&x.notice?.generation===notice.generation);if(known.length!==1||!same(effect.raised,notice.cause))fail('acknowledgement not bound to whole stored notice identity');}
  }
  return bad;
}
export function auditRestore(o: RestoreObservation): string[]{
 const bad: string[]=[];
 const full=(n: NoticeIdentity)=>({campaign:n.campaign,generation:n.generation,cause:n.cause});
 const raises=(store: Snapshot)=>store.commits.flatMap(c=>c.records).filter(r=>r.kind==='notice raised').map(r=>full(r.notice));
 const acks=(store: Snapshot)=>store.commits.flatMap(c=>c.records).filter(r=>r.kind==='notice acknowledged').map(r=>r.raised);
 if(!same(raises(o.copy),[A,B])||!same(acks(o.copy),[B.cause]))bad.push('copy setup wrong');
 if(!same(raises(o.discarded),[A,B,C])||!same(acks(o.discarded),[B.cause,A.cause]))bad.push('discarded branch setup wrong');
 if(!same(raises(o.installed),[A,B])||!same(acks(o.installed),[B.cause]))bad.push('restore changed inherited notices or acknowledgements');
 if(!same(raises(o.reused),[A,B,D])||!same(acks(o.reused),[B.cause]))bad.push('reused position is not a distinct new-generation notice');
 if(!same(o.reconnected.map(full),[A])||!same(o.afterMinute.map(full),[A]))bad.push('restored outstanding notice not sent under old identity or acknowledged notice resent');
 return bad;
}
