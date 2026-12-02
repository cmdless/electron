import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { quoted, shortcut } from './shortcuts.js';

const provider = { kind: 'graph-app-folder', tenantId: 'tenant', clientId: 'client', folder: { type: 'drive', driveId: 'b!abc-DEF_1' } } as const;

test('a shortcut is npx with the provider, quoted only where it has to be', () => {
  assert.equal(shortcut('@cmdless/gh-approvals', provider, 'sh'), "npx -y @cmdless/gh-approvals graph-app-folder tenant client drive 'b!abc-DEF_1'");
  assert.equal(shortcut('@cmdless/gh-approvals', provider, 'powershell'), "npx -y @cmdless/gh-approvals graph-app-folder tenant client drive 'b!abc-DEF_1'");
  assert.equal(shortcut('@cmdless/gh-approvals', provider, 'cmd'), 'npx -y @cmdless/gh-approvals graph-app-folder tenant client drive "b!abc-DEF_1"');
  assert.equal(shortcut('@cmdless/gh-approvals', undefined, 'cmd'), 'npx -y @cmdless/gh-approvals none');
});

test('a quote in an argument is written for the shell', () => {
  assert.equal(quoted("it's", 'sh'), "'it'\\''s'");
  assert.equal(quoted("it's", 'powershell'), "'it''s'");
  assert.equal(quoted("it's", 'cmd'), '"it\'s"');
});

test("cmd can't take a % or a \"", () => {
  assert.equal(quoted('100%', 'cmd'), undefined);
  assert.equal(quoted('say "hi"', 'cmd'), undefined);
  assert.equal(shortcut('@cmdless/gh-approvals', { kind: 'folder', path: 'C:\\100%' }, 'cmd'), undefined);
});

test('sh reads each quoted argument back as it was', () => {
  const args = ['b!abc', 'a b', "it's", '$HOME', '`x`', 'back\\slash', 'plain-1'];
  const echoed = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${args.map(arg => quoted(arg, 'sh')).join(' ')}`], { encoding: 'utf8' });
  assert.deepEqual(echoed.trimEnd().split('\n'), args);
});
