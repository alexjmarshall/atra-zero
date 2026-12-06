// M1.AMSo — independently derived B20 target, replay and restore controls.
// Part 8 §§5,7,9,10,40,42; M1.AMX adopts the sender acknowledgement boundary at a0745d9.
// Bind the real authenticated request desk, writer and notifier to these controls in M1.16.
// No expected values may be used to populate observed fields. Raw observations must come from the actual
// store, transport, and fixture transitions, not from a mock return or the expected case.
import { createHash } from 'node:crypto';
import { deriveSenderAck } from './sender-ack-vectors.ts';
export interface Position { commit: number; at: number; n: number }
export interface NoticeIdentity { campaign: string; generation: number; cause: Position }
export interface Sender { party: string; campaign: string; player?: string }
export interface Request { sender: Sender; generation: number; token: string; operation: string; payload: Record<string, unknown>; mode?: 'status' }
// Raw JSON from the store/wire, intentionally not engine types: unexpected fields remain observable.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;
export interface Commit { number: number; entries: readonly unknown[]; records: readonly Raw[] }
export interface Snapshot { /** Actual book entries, in sequence, excluding genesis. */ book: readonly unknown[]; commits: readonly Commit[] }
export interface Response { to: Sender; kind: string; body?: Raw; receipt?: Raw; code?: string; replyBytes?: string; /** Last durable commit at the moment the response was sent. */ afterCommit?: number }
export interface Observation { before: Snapshot; after: Snapshot; response: Response; /** All other request-caused deliveries, not the primary response. */ deliveries: readonly Sender[]; /** Actual final durable outbox item, for ordinary first submissions. */ item?: Raw }
export interface RestoreObservation { copy: Snapshot; discarded: Snapshot; installed: Snapshot; reused: Snapshot; reconnected: readonly NoticeIdentity[]; afterMinute: readonly NoticeIdentity[] }
export interface Case { id: string; stage: string; request: Request; expect: { kind: string; done?: string; faults?: readonly (readonly string[])[]; code?: string; from?: string } }
// Stage fixture obligations: owed/running/closed as named, exhausted after two completed failures;
// authorised after 06; reexhausted after run 3 starts (atomic use), is interrupted, restarts on
// the same grant, and fails; notices contains A and B; restarted follows two valid acknowledgements
// and an engine restart. Copy-setup acknowledges B before the checked copy; all A acknowledgements
// are on the branch after the copy. Restored installs a checked copy holding A and acknowledged B, discards
// later C and A's later acknowledgements, reconnects and waits a minute, then raises D at C's reused position. 30's admission is
// in the copy: old-generation status is lawful, a fresh old-generation request is not.
// If a fixture uses concrete identities other than these, translate the fixture at input time, never
// expected outputs. These are literal synthetic positions chosen for a controlled campaign.
const canon = (v: unknown): string => { if(Array.isArray(v))return '['+v.map(canon).join(',')+']'; if(v!==null&&typeof v==='object')return '{'+Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>JSON.stringify(k)+':'+canon(x)).join(',')+'}';return JSON.stringify(v); };
const same = (a: unknown,b: unknown): boolean => canon(a)===canon(b);

export const A: NoticeIdentity={"campaign":"p05","generation":1,"cause":{"commit":12,"at":9,"n":1}}, B: NoticeIdentity={"campaign":"p05","generation":1,"cause":{"commit":13,"at":9,"n":0}}, C: NoticeIdentity={"campaign":"p05","generation":1,"cause":{"commit":16,"at":10,"n":1}}, D: NoticeIdentity={"campaign":"p05","generation":2,"cause":{"commit":16,"at":10,"n":1}};
const firstCases: readonly Case[] = [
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
    "id": "30",
    "stage": "copy-setup",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 1,
      "token": "steward-target-30",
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
      "token": "steward-target-30",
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
      },
      "mode": "status"
    },
    "expect": {
      "kind": "status-answer",
      "from": "30"
    }
  },
  {
    "id": "31",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "relay",
        "campaign": "p05",
        "player": "lienhart"
      },
      "generation": 2,
      "token": "steward-target-30",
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
      },
      "mode": "status"
    },
    "expect": {
      "kind": "unknown"
    }
  },
  {
    "id": "32",
    "stage": "restored",
    "request": {
      "sender": {
        "party": "steward",
        "campaign": "p05"
      },
      "generation": 2,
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
      },
      "mode": "status"
    },
    "expect": {
      "kind": "unknown"
    }
  }
];
// §40: every admitted refusal has an adjacent exact resend, at the same fixture
// stage, before progressing the scenario. In particular C's refusal must survive
// the restore's reused position, and its token must not be reusable for A.
export const cases: readonly Case[] = firstCases.flatMap((c): Case[] => {
  const first: Case[] = [c];
  if(c.id==='20')first.push({
    id:'33',stage:c.stage,
    request:{...c.request,token:'steward-target-33',payload:{notice:{campaign:'p05',generation:1}}},
    expect:{kind:'refusal',faults:[['request-invalid','/notice/cause']]},
  });
  const withResends=first.flatMap((x): Case[]=>x.expect.kind==='refusal'
    ? [x,{id:x.id+'-resend',stage:x.stage,request:x.request,expect:{kind:'replay',from:x.id}}] : [x]);
  if(c.id==='23')withResends.push({
    id:'23-mismatch',stage:c.stage,request:{...c.request,payload:{notice:A}},
    expect:{kind:'status',code:'token-mismatch'},
  });
  return withResends;
});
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
  if(o.deliveries.some(d=>!same(d,q.sender)))fail('steward request disclosed to another party');
  if(!same(o.response.to,q.sender))fail('answer sent to wrong credential');
  if(o.response.receipt!==undefined)fail('wire exposes a separate ledger receipt');
  if(e.kind==='denied'||e.kind==='status'||e.kind==='replay'||e.kind==='status-answer'||e.kind==='unknown'){
    if(delta.length!==0)fail('transport/replay/status made a durable write');
    if(e.kind==='denied'){if(o.response.kind!=='denied'&&o.response.kind!=='status')fail('unauthorised role answered');if(o.response.receipt!==undefined||o.response.body!==undefined||o.response.replyBytes!==undefined)fail('unauthorised role learned request data');}
    if(e.kind==='unknown'){if(o.response.kind!=='unknown'||o.response.receipt!==undefined||o.response.body!==undefined||o.response.replyBytes!==undefined)fail('foreign or discarded status disclosed request');}
    if(e.kind==='status'){if(o.response.kind!=='status'||o.response.code!==e.code||o.response.receipt!==undefined||o.response.body!==undefined||o.response.replyBytes!==undefined)fail('wrong or disclosing transport status');}
    if(e.kind==='replay'||e.kind==='status-answer'){const prev=history.get(e.from ?? '');if(!prev||o.response.kind!==(e.kind==='replay'?'reply':'answered')||!same(o.response.body,prev.body)||o.response.replyBytes!==prev.replyBytes||o.response.replyBytes!==canon(o.response.body))fail('not exact stored acknowledgement');}
    return bad;
  }
  if(delta.length!==1){fail('B20 must be exactly one commit');return bad;}
  const commit=delta[0];
  if(commit.entries.length!==0)fail('B20 has book entries');
  const recs=commit.records;
  const ad=recs.find(x=>x.kind==='admission'),rc=recs.find(x=>x.kind==='receipt');
  if(!ad||!rc){fail('missing admission or receipt');return bad;}
  if(recs.length!==(e.kind==='write'?3:2))fail('unexpected B20 record');
  if(recs.some((x,i)=>x.position?.commit!==commit.number||x.position?.at!==before.book.length||x.position?.n!==i))fail('records not at observed commit and position');
  if(ad.token!==q.token||ad.generation!==q.generation||ad.operation!==q.operation||!same(ad.sender,q.sender)||!same(ad.request,q.payload)||ad.digest!==createHash('sha256').update(canon({operation:q.operation,payload:q.payload})).digest('hex'))fail('admission identity, digest or payload differs');
  if(rc.token!==q.token||rc.generation!==q.generation||rc.as_of!==before.book.length)fail('wrong receipt binding');
  // Derive only after checking the receipt's answer and nested shape. Malformed raw
  // ledger observations are findings, not exceptions from the oracle.
  let ack: unknown;
  try {
    if (rc.answer !== (e.kind==='write'?'operational':'refused') || !rc.reply) throw new Error('wrong answer');
    ack=deriveSenderAck(rc);
  } catch { fail('cannot derive acknowledgement from invalid receipt'); }
  if(ack===undefined||o.response.kind!=='reply'||!same(o.response.body,ack)||o.response.replyBytes!==canon(ack)||o.response.afterCommit!==commit.number)fail('response not durable canonical acknowledgement');
  const item=o.item;
  if(ack===undefined||!item||item.token!==q.token||item.generation!==q.generation||!same(item.sender,q.sender)||item.operation!==q.operation||!same(item.payload,q.payload)||item.state!==(e.kind==='write'?'taken':'refused')||!same(item.receipt,ack))fail('durable outbox did not retain and settle its own acknowledgement');
  if(e.kind==='refusal'){
    const faults=rc.reply?.refused;
    if(rc.answer!=='refused'||rc.records!==undefined||rc.batches!==undefined||rc.refers!==undefined||!Array.isArray(faults)||!same(faults.map((x: Raw)=>[x.code,x.path]),e.faults)||faults.some((x: Raw)=>typeof x.stands_if!=='string'||!x.stands_if.length))fail('wrong B20 refusal');
  }else{
    const expectedKind=e.done==='granted'?'release granted':'notice acknowledged';
    const effect=recs.find(x=>x.kind===expectedKind);
    if(!effect||effect.token!==q.token||rc.answer!=='operational'||!same(rc.reply,{done:e.done})||!same(rc.records,[effect.position])||rc.batches!==undefined||rc.refers!==undefined)fail('wrong operational record or receipt');
    else if(e.done==='granted'){if(effect.occasion!==q.payload.occasion)fail('grant targets wrong occasion');}
    else{const notice=q.payload.notice as NoticeIdentity;const known=before.commits.flatMap(x=>x.records).filter(x=>x.kind==='notice raised'&&same(x.position,notice.cause)&&same(x.notice?.cause,notice.cause)&&x.notice?.campaign===notice.campaign&&x.notice?.generation===notice.generation);if(known.length!==1||!same(effect.raised,notice.cause))fail('acknowledgement not bound to whole stored notice identity');}
  }
  return bad;
}
/** An adjacent refusal resend must observe the original refusal in the very same
 * durable history, not a fresh fixture which merely returns the same words. */
export function auditRefusalReplay(first: Observation,replay: Observation): string[] {
  const a=first.after,b=replay.before;
  return same(a.commits,b.commits.slice(0,a.commits.length))&&same(a.book,b.book.slice(0,a.book.length))
    ? [] : ['refusal resend did not retain its original durable prefix'];
}
export function auditRestore(o: RestoreObservation): string[]{
 const bad: string[]=[];
 const full=(n: NoticeIdentity)=>({campaign:n.campaign,generation:n.generation,cause:n.cause});
 const raises=(store: Snapshot)=>{const rs=store.commits.flatMap(c=>c.records).filter(r=>r.kind==='notice raised'); if(rs.some(r=>!same(r.position,r.notice?.cause)))bad.push('notice cause is not whole raising position'); return rs.map(r=>full(r.notice));};
 const acks=(store: Snapshot)=>store.commits.flatMap(c=>c.records).filter(r=>r.kind==='notice acknowledged').map(r=>r.raised);
 if(!same(raises(o.copy),[A,B])||!same(acks(o.copy),[B.cause]))bad.push('copy setup wrong');
 if(!same(raises(o.discarded),[A,B,C])||!same(acks(o.discarded),[B.cause,A.cause,A.cause]))bad.push('discarded branch setup wrong');
 if(!same(raises(o.installed),[A,B])||!same(acks(o.installed),[B.cause]))bad.push('restore changed inherited notices or acknowledgements');
 if(!same(raises(o.reused),[A,B,D])||!same(acks(o.reused),[B.cause]))bad.push('reused position is not a distinct new-generation notice');
 if(!same(o.reconnected.map(full),[A])||!same(o.afterMinute.map(full),[A]))bad.push('restored outstanding notice not sent under old identity or acknowledged notice resent');
 return bad;
}

/** The lifecycle before the old grant is replayed after further exhaustion:
 * inspect actual records rather than trusting the adapter's state label. */
export function auditReleaseLifecycle(first: Observation, reexhausted: Observation): string[] {
  const bad: string[] = [];
  const rs = (s: Snapshot) => s.commits.flatMap(c => c.records);
  const grant = rs(first.after).find(r=>r.kind==='release granted'&&r.token==='steward-target-06');
  if(!grant) return ['missing original durable grant'];
  const records = rs(reexhausted.before), key = grant.occasion;
  const matching = records.filter(r=>r.kind==='release granted'&&r.occasion===key);
  if(matching.length!==1||!same(matching[0],grant))bad.push('old grant changed or a second grant before fresh release');
  const starts = records.filter(r=>r.kind==='run started'&&r.run?.key===key&&r.run?.n===3);
  const uses = records.filter(r=>r.kind==='release used'&&same(r.grant,grant.position));
  const firstStart=starts[0],rerun=starts[1],use=uses[0];
  if(starts.length!==2||uses.length!==1||!firstStart||!rerun||!use)return [...bad,'release not used once across two starts'];
  if(!same(firstStart.grant,grant.position)||!same(rerun.grant,grant.position)||!same(use.run,firstStart.run)||use.occasion!==key||use.position?.commit!==firstStart.position?.commit)bad.push('first use not atomic or rerun on different grant');
  if(firstStart.run.life===rerun.run.life||firstStart.run.generation!==rerun.run.generation||firstStart.as_of!==rerun.as_of)bad.push('interrupted run changed number, life improperly or packet cutoff');
  const ended = records.filter(r=>r.kind==='run ended'&&r.run?.key===key);
  const initialFailures=ended.filter(r=>r.outcome==='failed'&&r.run?.n<3);
  const ends1=ended.filter(r=>same(r.run,firstStart.run)),ends2=ended.filter(r=>same(r.run,rerun.run));
  if(initialFailures.length!==2||new Set(initialFailures.map(r=>r.run.n)).size!==2||ends1.length!==1||ends1[0].outcome!=='interrupted'||ends2.length!==1||ends2[0].outcome!=='failed')bad.push('interruption counted or further exhaustion not reached');
  if(ends1.length===1&&ends2.length===1&&!(grant.position.commit<firstStart.position.commit&&firstStart.position.commit<ends1[0].position.commit&&ends1[0].position.commit<rerun.position.commit&&rerun.position.commit<ends2[0].position.commit))bad.push('grant/run/failure order wrong');
  return bad;
}

/** Run this on a real adapter result; each step's observed prefix and response
 * is supplied by the adapter. These tests complement M1.10o's temporal trace;
 * no assertion is made about a full fixture or engine merely by passing controls. */
export function auditStewardTargets(outcome: {steps:readonly Observation[];restore:RestoreObservation}): string[] {
  if(outcome.steps.length!==cases.length)return ['missing or extra observations'];
  const history=new Map<string,Response>(), byId=new Map<string,Observation>(), bad: string[]=[];
  for(const [i,c] of cases.entries()){
    const observed=outcome.steps[i]!;
    bad.push(...auditStep(c,observed,history));
    if(c.id.endsWith('-resend')){
      const original=byId.get(c.expect.from!);
      if(!original)bad.push(c.id+': missing original refusal observation');
      else bad.push(...auditRefusalReplay(original,observed).map(x=>c.id+': '+x));
    }
    history.set(c.id,observed.response); byId.set(c.id,observed);
  }
  bad.push(...auditReleaseLifecycle(byId.get('06')!,byId.get('08')!),...auditRestore(outcome.restore));
  // These are the actual stores after the respective transitions, not labels.
  const a=byId.get('11')!,b=byId.get('12')!,r=byId.get('13')!;
  const has=(s:Snapshot,t:string)=>s.commits.flatMap(c=>c.records).filter(x=>x.kind==='notice acknowledged'&&x.token===t);
  if(has(b.after,'steward-target-11').length!==1||has(b.after,'steward-target-12').length!==1||has(r.before,'steward-target-11').length!==1||has(r.before,'steward-target-12').length!==1)bad.push('distinct acknowledgement tokens or their restart durability not observed');
  if(has(a.after,'steward-target-11').length!==1)bad.push('first acknowledgement absent');
  const rs=(s:Snapshot)=>s.commits.flatMap(c=>c.records);
  if(!same(b.after.commits,r.before.commits.slice(0,b.after.commits.length))||!r.before.commits.slice(b.after.commits.length).some(c=>c.records.some(x=>x.kind==='opening')))bad.push('ack replay did not follow an actual restart of the same store');
  const present=(s:Snapshot,n:NoticeIdentity)=>rs(s).some(x=>x.kind==='notice raised'&&same(x.position,n.cause)&&same(x.notice?.cause,n.cause)&&x.notice?.campaign===n.campaign&&x.notice?.generation===n.generation);
  for(const id of ['15','16','17','18','19'])if(!present(byId.get(id)!.before,A))bad.push(id+': wrong-identity control lacked its real nearby target');
  if(present(byId.get('23')!.before,C)||!present(byId.get('23')!.before,D))bad.push('discarded notice control lacked reused-position rival');
  for(const id of ['21','22','23','23-resend','23-mismatch','24','25','26','29','31','32']){const records=rs(byId.get(id)!.before);if(records.filter(x=>x.kind==='generation').at(-1)?.generation!==2)bad.push(id+': restored generation not observed');}
  if(!same(outcome.restore.reused.commits,byId.get('21')!.before.commits.slice(0,outcome.restore.reused.commits.length)))bad.push('restore requests not on observed restored store');
  const copy=outcome.restore.copy;
  if(!copy.commits.flatMap(c=>c.records).some(x=>x.kind==='receipt'&&x.token==='steward-target-30'&&x.generation===1))bad.push('old-generation status fixture not inherited from the copy');
  return bad;
}
