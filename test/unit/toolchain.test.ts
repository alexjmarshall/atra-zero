import { strictEqual } from 'node:assert';
import { versions } from 'node:process';
import { test } from 'node:test';

test('the TypeScript test suite runs on Node 26', () => {
  const major: string | undefined = versions.node.split('.')[0];
  strictEqual(major, '26');
});
