# M1.24ob — independent rebuild obligations

Authority: atra-rpg main b52209c7cfa0564850f7db0c89cc4edb4937b727, Parts 1 §13, 7 §7 and 8 §§4, 5, 9, 10, 15 (P7-I11/P8-I3). Engine baseline de8990926185a72cee46e1266ecd2ada53259ed6. No engine source changed.

The checker accepts independently scripted expected views and actual held views, then invokes fresh rebuild probes with the fixed genesis and release and book bytes, with and without ledger. It separately checks operational identities, released projections, receipt answers and exact model deliveries (including nested ledger canaries). It requires an obligation for every receipt in the prefix. Broken probes demonstrate both self-consistent wrong caches and ledger dependence. The chain mechanism is exercised directly at every vector prefix. The operational fixture is deliberately synthetic, not a schema-valid complete engine trace; the transition legality oracle is M1.24of.

M1.24oh must bind this contract to every real M1 observation, including record/purse/bond/state views, class-filtered delivery, all synthetic outstanding operations and actual receipt/ledger rebuild when M1.4, M1.10 and M1.11 land. The code at this baseline does not yet contain those components. Actual candidate streams, released intervals, cursor, seed and release-dependent views belong to M2; procedure, scheduler, offers, examinations and agenda to M3. No coverage row is marked complete here. Exact-revision CI replaces local npm run check under the designer's direct chat authorisation, 5 December 2026; independent review still required.

## Round 0 answers

Release obligations and held history are keyed by reader and exact ledger position. Each projection receives only that reader's releases up to the selected record and book entries up to its position.at. Replies receive only their own receipt and the book/genesis/rule release. Positionless characteristic ledger record bodies fail model-delivery checking. M1.24oh must bind actual historical observations, including all readers and each record, not reconstruct held observations using the probe. Synthetic fixtures remain interface controls.
