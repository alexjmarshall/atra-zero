import { test } from 'node:test';
import { passMatrix } from '../support/m1-crash-pass.ts';

test('M1.25o B20: pass restart and submission matrix', passMatrix('submission'));
