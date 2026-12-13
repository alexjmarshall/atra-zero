// M1.AMSo: independently specified shape controls, Part 8 §§5, 7, 9, 10, 40.
 // Adopted atra-rpg revision 1582726cf977395df21e71aefeefd28b20769525.
import { strictEqual } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SchemaSet, type SchemaBundle } from '../../src/core/schema.ts';

const schemas = new SchemaSet(JSON.parse(readFileSync(new URL('../../schemas/spec.json', import.meta.url), 'utf8')) as SchemaBundle);
const cases: readonly (readonly [string, string, Record<string, unknown>, boolean])[] = [
  [
    "release",
    "canonical key",
    {
      "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]"
    },
    true
  ],
  [
    "release",
    "unknown but well-formed key",
    {
      "occasion": "[\"barbara\",[\"cellar\"],\"search\",9]"
    },
    true
  ],
  [
    "release",
    "legacy field",
    {
      "key": "[\"lienhart\",[\"cellar\"],\"search\",9]"
    },
    false
  ],
  [
    "release",
    "absent key",
    {},
    false
  ],
  [
    "release",
    "empty key",
    {
      "occasion": ""
    },
    false
  ],
  [
    "release",
    "short key",
    {
      "occasion": "x"
    },
    false
  ],
  [
    "release",
    "array instead of canonical string",
    {
      "occasion": [
        "lienhart",
        [
          "cellar"
        ],
        "search",
        9
      ]
    },
    false
  ],
  [
    "release",
    "extra field",
    {
      "occasion": "[\"lienhart\",[\"cellar\"],\"search\",9]",
      "generation": 1
    },
    false
  ],
  [
    "acknowledgement",
    "complete notice",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    true
  ],
  [
    "acknowledgement",
    "inherited identity (request generation is independent)",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    true
  ],
  [
    "acknowledgement",
    "other campaign is schema-valid but may be unknown",
    {
      "notice": {
        "campaign": "p06",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    true
  ],
  [
    "acknowledgement",
    "other generation is schema-valid but may be unknown",
    {
      "notice": {
        "campaign": "p05",
        "generation": 2,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    true
  ],
  [
    "acknowledgement",
    "other at is schema-valid but may be unknown",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 10,
          "n": 0
        }
      }
    },
    true
  ],
  [
    "acknowledgement",
    "legacy string",
    {
      "notice": "exhausted-cellar"
    },
    false
  ],
  [
    "acknowledgement",
    "absent notice",
    {},
    false
  ],
  [
    "acknowledgement",
    "missing generation",
    {
      "notice": {
        "campaign": "p05",
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "missing campaign",
    {
      "notice": {
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "missing cause",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1
      }
    },
    false
  ],
  [
    "acknowledgement",
    "bad campaign",
    {
      "notice": {
        "campaign": "P05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "zero generation",
    {
      "notice": {
        "campaign": "p05",
        "generation": 0,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "fractional generation",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1.5,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "missing commit",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "zero commit",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 0,
          "at": 9,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "negative at",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": -1,
          "n": 0
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "negative n",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": -1
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "extra cause member",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0,
          "other": 1
        }
      }
    },
    false
  ],
  [
    "acknowledgement",
    "extra notice member",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        },
        "kind": "preparer-exhausted"
      }
    },
    false
  ],
  [
    "acknowledgement",
    "extra outer member",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": {
          "commit": 12,
          "at": 9,
          "n": 0
        }
      },
      "generation": 2
    },
    false
  ],
  [
    "acknowledgement",
    "book-damaged report cause",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": "damage report"
      }
    },
    false
  ],
  [
    "acknowledgement",
    "null cause",
    {
      "notice": {
        "campaign": "p05",
        "generation": 1,
        "cause": null
      }
    },
    false
  ]
];

for (const [operation, name, payload, valid] of cases) test('steward target schema: ' + operation + ': ' + name, () => {
  strictEqual(schemas.validate('urn:atra:zero:crash:request:' + operation, payload).valid, valid);
  const sender = { party: 'steward', campaign: 'p05' };
  const token = 'steward-schema-token-01';
  strictEqual(schemas.validate('urn:atra:zero:crash:outbox-item', {
    sender, generation: 2, seq: 1, token, operation, payload, state: 'queued',
  }).valid, true, 'outbox retains malformed objects for refusal');
  strictEqual(schemas.validate('urn:atra:zero:crash:record:admission', {
    position: { commit: 20, at: 9, n: 0 }, kind: 'admission', sender, token, generation: 2,
    operation, digest: '0'.repeat(64), request: payload,
  }).valid, true, 'admission retains malformed objects for refusal');
});
