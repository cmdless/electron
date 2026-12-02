import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { quoted, shortcut } from './shortcuts.js';

test('a shortcut is npx with the provider, quoted only where it has to be', () => {
  const provider = { kind: 'graph-app-folder', tenantId: 'tenant', clientId: 'client', folder: { type: 'drive', driveId: 'b!abc-DEF_1' } } as const;
  assert.equal(shortcut('@cmdless/gh-approvals', provider), "npx -y @cmdless/gh-approvals graph-app-folder tenant client drive 'b!abc-DEF_1'");
  assert.equal(shortcut('@cmdless/gh-approvals', undefined), 'npx -y @cmdless/gh-approvals none');
});

test('a quote in an argument is written for the platform', () => {
  assert.equal(quoted("it's", 'darwin'), "'it'\\''s'");
  assert.equal(quoted("it's", 'win32'), "'it''s'");
});

test('sh reads each quoted argument back as it was', () => {
  const args = ['b!abc', 'a b', "it's", '$HOME', '`x`', 'plain-1'];
  const echoed = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${args.map(arg => quoted(arg, 'darwin')).join(' ')}`], { encoding: 'utf8' });
  assert.deepEqual(echoed.trimEnd().split('\n'), args);
});
