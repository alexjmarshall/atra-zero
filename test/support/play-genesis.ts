// Play genesis records for the oracles (Part 4, section 7; Part 8, B0): two distinct
// 256-bit secrets, made here by SHA-256 and never by the engine. They are nobody's
// secrets, and never the published ones a conformance campaign uses.
import { createHash } from 'node:crypto';

export interface PlaySecrets {
  readonly seed: string;
  readonly confessional_key: string;
}

/** The two secrets of the campaign this label names, in hex. */
export function secretsFor(label: string): PlaySecrets {
  const hex = (name: string): string => createHash('sha256').update(`atra-zero:oracle:${label}:${name}`).digest('hex');
  return { seed: hex('seed'), confessional_key: hex('confessional_key') };
}

/** Its genesis record, in RFC 8785 form. */
export function playGenesis(label: string): string {
  const { seed, confessional_key } = secretsFor(label);
  return `{"confessional_key":"${confessional_key}","seed":"${seed}"}`;
}
