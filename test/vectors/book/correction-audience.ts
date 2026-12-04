// Ruling #31, adopted in atra-rpg c2e199bbac664b98370b326dd3e90763cccbf2fb.
// Part 1 §§4, 6, 7, 10 and 19 govern the book; Part 5 §§2, 7, 11 and 22 govern reach.
// These are book slices for audience tests. The chain links and scene setup are
// supplied by the caller if it runs through the durable writer.
const day = { day: '1495-10-17' };
const players = { alex: 'lienhart', bea: 'veit', cy: 'dorle', dan: 'hans' };

type Mark = 'within-call' | 'drunk';
type Present = { who: string; marks?: readonly Mark[] } | { crowd: string };
type Audience = { present: readonly Present[] };

function shown(seq: number, audience: Audience, text: string) {
  return {
    seq, batch: seq, kind: 'shown', writer: 'narrator', class: 'patent',
    audience, fiction: day, payload: { text },
  } as const;
}

function correction(seq: number, audience: Audience, concerns: readonly number[], text: string,
  narrows?: { entry: number; to: readonly string[] }) {
  return {
    seq, batch: seq, kind: 'correction', writer: 'steward', class: 'patent',
    audience, fiction: day, cites: concerns, request: 'steward-correction-' + seq,
    payload: {
      concerns, speaks_of: day, text,
      ...(narrows === undefined ? { does: 'clarify' } : { does: 'narrow', narrows }),
    },
  } as const;
}

const firstMarks = ['within-call'] as const;
const bothMarks = ['within-call', 'drunk'] as const;
const drinkMark = ['drunk'] as const;

const stair = shown(1, { present: [
  { who: 'lienhart', marks: drinkMark }, { who: 'veit', marks: firstMarks },
  { who: 'hug', marks: bothMarks },
] }, 'The lid of the chest is painted green.');
const room = shown(2, { present: [
  { who: 'lienhart', marks: drinkMark }, { who: 'veit', marks: drinkMark },
  { who: 'hug', marks: bothMarks },
] }, 'The lid of the chest is painted grey.');
const colour = correction(3, {
  present: [{ who: 'lienhart' }, { who: 'veit' }, { who: 'hug' }],
}, [1, 2], 'The chest lid is green.');

// M1.1oa consumes these expected written envelopes and book deliveries. The
// expected reach probes below are for the readers of Part 5 when available.
// Each read is a fresh delivery. The cut is the last entry in its prefix.
// Compare audience members and marks as sets.
export const markedCorrection = {
  players,
  entries: [stair, room, colour],
  expectedCorrection: {
    seq: 3,
    audience: { present: [{ who: 'lienhart' }, { who: 'veit' }, { who: 'hug' }] },
    allowedPlayers: ['alex', 'bea'],
  },
  sourceDeliveries: [
    {
      seq: 1, asOf: 3, player: 'bea',
      audience: { present: [
        { who: 'lienhart', marks: ['drunk'] }, { who: 'veit', marks: ['within-call'] },
        { who: 'hug', marks: ['within-call', 'drunk'] },
      ] },
    },
    {
      seq: 2, asOf: 3, player: 'bea',
      audience: { present: [
        { who: 'lienhart', marks: ['drunk'] }, { who: 'veit', marks: ['drunk'] },
        { who: 'hug', marks: ['within-call', 'drunk'] },
      ] },
    },
  ],
  // At both cuts, these are the complete reach items for the fixture's
  // passages. All are ordinary observations, with no cries or landings.
  // Word-key sources are eligible when the memory is still undrawn. For a
  // page that selects Hug's sources, these are the permitted anchors.
  // The clarification itself is never a passage.
  reachCuts: [2, 3],
  reach: [
    {
      person: 'veit',
      items: [{ entry: 1, route: 'present', marks: ['within-call'] },
        { entry: 2, route: 'present', marks: ['drunk'] }],
      proof: [2], unseen: [1, 2], memoryWordSources: [2],
    },
    {
      person: 'hug',
      items: [{ entry: 1, route: 'present', marks: ['within-call', 'drunk'] },
        { entry: 2, route: 'present', marks: ['within-call', 'drunk'] }],
      proof: [], unseen: [1, 2], memoryWordSources: [],
      clarificationBeside: [1, 2],
    },
    {
      person: 'hans',
      items: [], proof: [], unseen: [], memoryWordSources: [],
      clarificationBeside: [],
    },
  ],
  memoryWordKey: 'chest',
} as const;

const three = { present: [
  { who: 'lienhart' }, { who: 'veit' }, { who: 'dorle', marks: drinkMark },
] };
const narrowedNote = correction(4, { present: [{ who: 'lienhart' }, { who: 'dorle' }] },
  [1, 2], 'The tally is for the same sack.');

export const narrowedCorrection = {
  players,
  entries: [
    shown(1, three, 'A sack stands by the door.'),
    shown(2, three, 'The tally names one sack.'),
    correction(3, { present: [{ who: 'lienhart' }, { who: 'veit' }, { who: 'dorle' }] },
      [1], 'Only Lienhart and Dorle saw the sack.', { entry: 1, to: ['lienhart', 'dorle'] }),
    narrowedNote,
    correction(5, { present: [{ who: 'lienhart' }, { who: 'veit' }, { who: 'dorle' }] },
      [2], 'Only Lienhart and Veit heard the tally.', { entry: 2, to: ['lienhart', 'veit'] }),
  ],
  expectedCorrection: { seq: 4, audience: { present: [{ who: 'lienhart' }, { who: 'dorle' }] } },
  deliveries: [
    { seq: 1, asOf: 2, allowedPlayers: ['alex', 'bea', 'cy'] },
    { seq: 1, asOf: 4, allowedPlayers: ['alex', 'cy'] },
    { seq: 2, asOf: 4, allowedPlayers: ['alex', 'bea', 'cy'] },
    { seq: 4, asOf: 4, allowedPlayers: ['alex', 'cy'] },
    { seq: 1, asOf: 5, allowedPlayers: ['alex', 'cy'] },
    { seq: 2, asOf: 5, allowedPlayers: ['alex', 'bea'] },
    { seq: 4, asOf: 5, allowedPlayers: ['alex'] },
  ],
  sourceDelivery: {
    seq: 1, asOf: 5, player: 'cy',
    audience: { present: [{ who: 'lienhart' }, { who: 'dorle', marks: ['drunk'] }] },
  },
  // Veit can still see the second source. The clarification must not teach
  // him the contents of the first or grant him independent reach of its own.
  reach: [
    { asOf: 2, person: 'veit', present: [1, 2] },
    { asOf: 4, person: 'veit', present: [2] },
    { asOf: 4, person: 'dorle', present: [1, 2] },
    { asOf: 5, person: 'dorle', present: [1] },
  ],
} as const;

const mutualCrowd = { crowd: 'steltz-drinkers' };
const namedObserver = { who: 'lienhart' };
const crowdCorrection = correction(4, { present: [namedObserver, mutualCrowd] },
  [1, 2], 'The cup fell against the bench.');

export const frozenCrowdCorrection = {
  players,
  entries: [
    shown(1, { present: [namedObserver, mutualCrowd, { crowd: 'visitors' }] },
      'A cup strikes the floor.'),
    shown(2, { present: [namedObserver, mutualCrowd, { crowd: 'servants' }] },
      'A cup strikes the bench.'),
    // Hans is first named between #2 and #3. His individual presence now
    // reaches #3. Even with his membership known, it cannot reach #1 or #2.
    shown(3, { present: [namedObserver, { who: 'hans' }, mutualCrowd] },
      'Hans sees the pieces being swept away.'),
    crowdCorrection,
  ],
  crowdMembers: { 'steltz-drinkers': ['hans'] },
  expectedCorrection: {
    seq: 4, audience: { present: [{ who: 'lienhart' }, { crowd: 'steltz-drinkers' }] },
  },
  deliveries: [
    { seq: 1, asOf: 4, allowedPlayers: ['alex'] },
    { seq: 2, asOf: 4, allowedPlayers: ['alex'] },
    { seq: 3, asOf: 4, allowedPlayers: ['alex', 'dan'] },
    { seq: 4, asOf: 4, allowedPlayers: ['alex'] },
  ],
  // Both cuts are on the day of the passages, before any talk can land.
  reachCuts: [3, 4],
  reach: { person: 'hans', present: [3], proof: [3], unseen: [3], clarificationBeside: [] },
} as const;


// A close correction still needs every citation to be readable. Alex is the
// close reader in both cases, with access to #2 and #3 but without access to #1.
const closeClass = { close: 'alex' };

export const closeCorrection = {
  players,
  entries: [
    shown(1, { present: [{ who: 'veit' }] }, 'Veit sees the tally through the door.'),
    {
      seq: 2, batch: 2, kind: 'whispered', writer: 'narrator', class: closeClass,
      audience: { present: [{ who: 'lienhart' }] }, fiction: day,
      payload: { player: 'alex', voice: 'sense', text: 'You can make out the tally mark.' },
    },
    shown(3, { present: [{ who: 'lienhart' }, { who: 'veit' }] }, 'The tally hangs by the door.'),
    {
      ...correction(4, { present: [{ who: 'lienhart' }] }, [2, 3], 'The mark sits above the notch.'),
      class: closeClass,
    },
    {
      ...correction(5, { present: [] }, [1, 2], 'Both passages concern the door tally.'),
      class: closeClass, audience: { none: true },
    },
  ],
  // For #5 the expectation is an empty intersection of people, independent
  // of the envelope's representation of an empty audience.
  expectedCorrection: { seq: 4, audience: { present: [{ who: 'lienhart' }] } },
  deliveries: [
    { seq: 1, asOf: 5, allowedPlayers: ['bea'] },
    { seq: 2, asOf: 5, allowedPlayers: ['alex'] },
    { seq: 3, asOf: 5, allowedPlayers: ['alex', 'bea'] },
    { seq: 4, asOf: 5, allowedPlayers: ['alex'] },
    { seq: 5, asOf: 5, allowedPlayers: [] },
  ],
} as const;
