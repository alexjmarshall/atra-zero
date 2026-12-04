// The conformance build's entry point (Part 7, section 5, *The conformance genesis
// record*; A33). No play build includes this directory. A conformance run passes the
// record made here to the entry points play uses, so its mechanical code is play's.
//
// Checked here: the record against its schema, and a forcing table that forces one
// key or one person's state twice. Applying the table, and halting on a forcing that
// is unlawful or never used, is M3's, and belongs in this directory too.
import { canonicalJson, type Json } from '../core/canonical.ts';
import type { Secrets } from '../core/draw.ts';
import { AdmittedGenesis, GenesisRefused, secretsOf } from '../core/genesis.ts';
import type { SchemaSet } from '../core/schema.ts';
import { readJson } from '../core/strict-json.ts';

export interface ForcedDraw {
  readonly key: readonly Json[];
  readonly option?: string;
  readonly number?: number;
}

export interface ForcedState {
  readonly person: string;
  readonly state: 'grace' | 'hardness' | 'burden' | 'laxity';
  readonly at: string;
  /** Absent, the state is set under both accounts. */
  readonly account?: string;
}

/** A conformance campaign's genesis record, checked. */
export class ConformanceGenesis extends AdmittedGenesis {
  readonly text: string;
  readonly secrets: Secrets;
  readonly draws: readonly ForcedDraw[];
  readonly states: readonly ForcedState[];

  constructor(genesis: string, schemas: SchemaSet) {
    super();
    const value = readJson(genesis);
    const verdict = schemas.validate('urn:atra:zero:ledger:genesis', value);
    if (!verdict.valid) {
      const where = verdict.errors.map((e) => `${e.instanceLocation}: ${e.error}`).join('; ');
      throw new GenesisRefused(`not a conformance genesis record: ${where}`);
    }
    // The schema has just fixed this shape.
    const record = value as unknown as { readonly forcing?: { readonly draws?: readonly ForcedDraw[]; readonly states?: readonly ForcedState[] } };
    this.text = canonicalJson(value);
    this.secrets = secretsOf(value as { readonly [name: string]: Json });
    this.draws = record.forcing?.draws ?? [];
    this.states = record.forcing?.states ?? [];
    refuseTwice(this.draws, this.states);
  }
}

function refuseTwice(draws: readonly ForcedDraw[], states: readonly ForcedState[]): void {
  const keys = new Set<string>();
  for (const { key } of draws) {
    const text = canonicalJson(key);
    if (keys.has(text)) throw new GenesisRefused(`the draw ${text} is forced twice`);
    keys.add(text);
  }
  states.forEach((a, i) => {
    for (const b of states.slice(0, i)) {
      const overlap = a.account === undefined || b.account === undefined || a.account === b.account;
      if (a.person === b.person && a.state === b.state && overlap) {
        throw new GenesisRefused(`the ${a.state} of ${a.person} is forced twice`);
      }
    }
  });
}
