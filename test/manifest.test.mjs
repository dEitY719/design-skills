import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateManifest } from '../scripts/lib.mjs';
import { ROOT, entry, sandbox } from './helpers.mjs';

test('repository skills.json is valid; the three initial entries exist and are approved', () => {
  const data = JSON.parse(readFileSync(join(ROOT, 'skills.json'), 'utf8'));
  delete process.env.DESIGN_SKILLS_ALLOW_FILE_URL; // the real manifest must pass without the test-only file:// allowance
  try {
    assert.deepEqual(validateManifest(data), []);
  } finally {
    process.env.DESIGN_SKILLS_ALLOW_FILE_URL = '1';
  }
  for (const [id, skill] of [['taste', 'design-taste-frontend'], ['baseline-ui', 'baseline-ui'], ['interface-design', 'interface-design']]) {
    const e = data.skills.find((x) => x.id === id);
    assert.equal(e?.skill, skill, id);
    assert.equal(e.review.status, 'approved', id);
  }
});

// Their SKILL.md files hand work to each other, so the nine must come from one reviewed fork commit.
// Checks the manifest only, not delegation at run time.
test('jakubkrehel bundle: nine approved entries pinned to the same fork and SHA', () => {
  const { skills } = JSON.parse(readFileSync(join(ROOT, 'skills.json'), 'utf8'));
  const names = ['better-accessibility', 'better-colors', 'better-interface', 'better-layout', 'better-motion',
    'better-typography', 'better-ui', 'better-writing', 'interface-review'];
  const bundle = skills.filter((e) => names.includes(e.skill));
  assert.deepEqual(bundle.map((e) => e.skill).sort(), names);
  for (const e of bundle) {
    assert.equal(e.id, e.skill);
    assert.equal(e.path, `skills/${e.skill}`, e.id);
    assert.equal(e.review.status, 'approved', e.id);
  }
  assert.equal(new Set(bundle.map((e) => `${e.fork}@${e.sha}`)).size, 1);
});

test('file:// URLs need DESIGN_SKILLS_ALLOW_FILE_URL=1', () => {
  delete process.env.DESIGN_SKILLS_ALLOW_FILE_URL;
  try {
    assert.match(validateManifest({ skills: [entry()] }).join(), /fork URL 은 https:\/\/ 여야 합니다: file:/);
  } finally {
    process.env.DESIGN_SKILLS_ALLOW_FILE_URL = '1';
  }
  assert.deepEqual(validateManifest({ skills: [entry()] }), []);
});

test('duplicate id is rejected', () => {
  const errs = validateManifest({ skills: [entry(), entry({ skill: 'other' })] });
  assert.match(errs.join(), /id 중복: "one"/);
});

test('duplicate skill name is rejected', () => {
  const errs = validateManifest({ skills: [entry(), entry({ id: 'two' })] });
  assert.match(errs.join(), /skill 중복: "one-skill"/);
});

test('bad sha, missing fields, bad review/compat are rejected', () => {
  const e = entry({ sha: 'abc123', review: { status: 'maybe' } });
  delete e.license;
  delete e.compat.codex;
  const errs = validateManifest({ skills: [e] }).join('\n');
  assert.match(errs, /sha 는 40자리/);
  assert.match(errs, /필수 필드 누락: license/);
  assert.match(errs, /review.status/);
  assert.match(errs, /compat.codex.status/);
  assert.deepEqual(validateManifest({}), ['manifest: "skills" 배열이 없습니다']);
});

test('approved entry needs reviewed_at; path must stay inside the repo', () => {
  const errs = validateManifest({ skills: [entry({ path: '../x', review: { status: 'approved' } })] }).join();
  assert.match(errs, /reviewed_at/);
  assert.match(errs, /상대 경로/);
});

test('invalid manifest stops list/install/check before anything runs', () => {
  const s = sandbox([entry(), entry()]);
  for (const cmd of [['list'], ['install'], ['check', '--offline']]) {
    const r = s.run('catalog.mjs', ...cmd);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /매니페스트 검증 실패/);
  }
  assert.equal(s.cliCalls().length, 0);
});

test('check --offline and list on the repository manifest', () => {
  const s = sandbox();
  s.env.DESIGN_SKILLS_MANIFEST = join(ROOT, 'skills.json');
  const c = s.run('catalog.mjs', 'check', '--offline');
  assert.equal(c.code, 0, c.out);
  assert.match(c.out, /\d+개 항목/);
  const l = s.run('catalog.mjs', 'list');
  assert.match(l.out, /taste\s+design-taste-frontend\s+approved/);
});
