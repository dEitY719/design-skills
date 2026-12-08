// Opt-in end-to-end run: real pinned skills CLI + real forks, isolated HOME.
// E2E=1 npm test   (network; downloads skills@1.10.0 into the isolated HOME's npm cache)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkoutAt, removeDir, sameTree, skillName, tempDir } from '../scripts/lib.mjs';
import { ROOT, sandbox } from './helpers.mjs';

const skip = process.env.E2E !== '1' && 'set E2E=1 to run (network, real skills CLI)';
const manifest = JSON.parse(readFileSync(join(ROOT, 'skills.json'), 'utf8')).skills;

function realSandbox() {
  const s = sandbox();
  s.env.DESIGN_SKILLS_MANIFEST = join(ROOT, 'skills.json');
  delete s.env.DESIGN_SKILLS_CLI;
  delete s.env.DESIGN_SKILLS_GH;
  return s;
}

function assertInstalled(base, e) {
  const ref = tempDir();
  try {
    checkoutAt(e.fork, e.sha, ref);
    for (const d of ['.claude', '.agents', '.hermes']) {
      const dir = join(base, d, 'skills', e.skill);
      assert.equal(skillName(join(dir, 'SKILL.md')), e.skill, dir);
      assert.ok(sameTree(join(ref, e.path), dir), `${dir} differs from ${e.fork}@${e.sha}`);
    }
  } finally {
    removeDir(ref);
  }
}

const approved = manifest.filter((e) => e.review.status === 'approved');
const lockPath = (s) => join(s.home, '.agents', '.skill-lock.json');

test('user install of all approved skills to four agents, then idempotent rerun', { skip, timeout: 600_000 }, () => {
  const s = realSandbox();
  const r = s.run('catalog.mjs', 'install');
  assert.equal(r.code, 0, r.out);
  for (const e of approved) assertInstalled(s.home, e);
  const lock = JSON.parse(readFileSync(lockPath(s), 'utf8'));
  for (const e of approved) assert.ok(lock.skills[e.skill], e.skill);
  const again = s.run('catalog.mjs', 'install');
  assert.equal(again.code, 0, again.out);
  assert.equal(again.out.match(/이미 설치됨 \(같은 SHA 내용\)/g).length, approved.length * 4);
});

test('partial uninstall preserves other copies and the lock entry until final removal', { skip, timeout: 600_000 }, () => {
  const s = realSandbox();
  const e = manifest.find((x) => x.id === 'baseline-ui');
  const r = s.run('catalog.mjs', 'install-one', 'SKILL=baseline-ui');
  assert.equal(r.code, 0, r.out);
  assertInstalled(s.home, e);
  assert.ok(JSON.parse(readFileSync(lockPath(s), 'utf8')).skills[e.skill]);
  const partial = s.run('catalog.mjs', 'uninstall', 'UNINSTALL_ID=baseline-ui', 'AGENTS=codex');
  assert.equal(partial.code, 0, partial.out);
  assert.ok(!existsSync(join(s.home, '.agents', 'skills', e.skill)));
  for (const d of ['.claude', '.hermes']) assert.ok(existsSync(join(s.home, d, 'skills', e.skill)), d);
  assert.ok(JSON.parse(readFileSync(lockPath(s), 'utf8')).skills[e.skill]);

  const u = s.run('catalog.mjs', 'uninstall', 'UNINSTALL_ID=baseline-ui', 'AGENTS=claude-code hermes-agent');
  assert.equal(u.code, 0, u.out);
  for (const d of ['.claude', '.agents', '.hermes']) assert.ok(!existsSync(join(s.home, d, 'skills', e.skill)), d);
  assert.ok(!JSON.parse(readFileSync(lockPath(s), 'utf8')).skills[e.skill]);
});
