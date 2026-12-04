// Opt-in end-to-end run: real pinned skills CLI + real forks, temp project, isolated HOME.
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

test('project install of all approved skills to four agents, then idempotent rerun', { skip, timeout: 600_000 }, () => {
  const s = realSandbox();
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 0, r.out);
  for (const e of manifest) assertInstalled(s.project, e);
  const lock = JSON.parse(readFileSync(join(s.project, 'skills-lock.json'), 'utf8'));
  for (const e of manifest) assert.equal(lock.skills[e.skill].sourceType, 'local');
  const again = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(again.code, 0, again.out);
  assert.equal(again.out.match(/이미 설치됨 \(같은 SHA 내용\)/g).length, manifest.length * 4);
});

test('global install of one skill under an isolated HOME', { skip, timeout: 600_000 }, () => {
  const s = realSandbox();
  const r = s.run('catalog.mjs', 'install-one', 'SCOPE=global', 'SKILL=baseline-ui');
  assert.equal(r.code, 0, r.out);
  assertInstalled(s.home, manifest.find((e) => e.id === 'baseline-ui'));
  assert.ok(existsSync(join(s.home, '.agents', '.skill-lock.json')));
  assert.ok(!existsSync(join(s.project, '.claude')));
});
