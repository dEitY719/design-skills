import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sameTree, verifySkill } from '../scripts/lib.mjs';
import { entry, sandbox, skillMd, skillRepo, tmp } from './helpers.mjs';

const dirsFor = (base, skill) => ['.claude', '.agents', '.hermes'].map((d) => join(base, d, 'skills', skill));

test('dry-run shows target, fork, sha, skill, agents and commands without changing anything', () => {
  const e = skillRepo('one', 'one-skill');
  const s = sandbox([e]);
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`, 'DRY_RUN=1');
  assert.equal(r.code, 0, r.out);
  for (const want of [s.project, e.fork, e.sha, 'one-skill', 'claude-code codex opencode hermes-agent', '--copy', 'fetch -q --depth 1']) assert.ok(r.out.includes(want), want);
  assert.equal(s.cliCalls().length, 0);
  assert.ok(!existsSync(join(s.project, '.claude')));
});

test('installs approved entries to all four agents, skips pending ones', () => {
  const a = skillRepo('one', 'one-skill');
  const p = skillRepo('two', 'two-skill', { review: { status: 'pending', reviewed_at: null } });
  const s = sandbox([a, p]);
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 0, r.out);
  for (const d of dirsFor(s.project, 'one-skill')) assert.ok(existsSync(join(d, 'ref', 'a.md')), d);
  assert.match(r.out, /SKIP  two: review.status=pending/);
  assert.ok(!existsSync(join(s.project, '.claude', 'skills', 'two-skill')));
  const calls = s.cliCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cwd, s.project);
  assert.deepEqual(calls[0].args.slice(2), ['--skill', 'one-skill', '-a', 'claude-code', 'codex', 'opencode', 'hermes-agent', '-y', '--copy']);
});

test('rerun is idempotent: same content is skipped without calling the CLI', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  assert.equal(s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`).code, 0);
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /이미 설치됨 \(같은 SHA 내용\)/);
  assert.equal(s.cliCalls().length, 1);
});

test('existing skill with different content is preserved and the item fails', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  const mine = join(s.project, '.claude', 'skills', 'one-skill');
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, 'SKILL.md'), 'mine');
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /덮어쓰지 않습니다/);
  assert.equal(readFileSync(join(mine, 'SKILL.md'), 'utf8'), 'mine');
  assert.equal(s.cliCalls().length, 0);
});

test('a dangling symlink at the target is preserved; install rejects SKILL', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  const mine = join(s.project, '.claude', 'skills', 'one-skill');
  mkdirSync(join(s.project, '.claude', 'skills'), { recursive: true });
  symlinkSync('/nonexistent/skill', mine);
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 1, r.out);
  assert.equal(readlinkSync(mine), '/nonexistent/skill');
  assert.equal(s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`, 'SKILL=one').code, 2);
  assert.equal(s.cliCalls().length, 0);
});

test('only missing agents are installed when some already match', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  assert.equal(s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`, 'AGENTS=claude-code').code, 0);
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(s.cliCalls().map((c) => c.args.slice(5, -2)), [['claude-code'], ['codex', 'opencode', 'hermes-agent']]);
});

test('install-one installs one id; pending and unknown ids fail', () => {
  const s = sandbox([skillRepo('one', 'one-skill'), skillRepo('two', 'two-skill'), skillRepo('p', 'p-skill', { review: { status: 'pending', reviewed_at: null } })]);
  const r = s.run('catalog.mjs', 'install-one', `TARGET_DIR=${s.project}`, 'SKILL=two', 'AGENTS=codex');
  assert.equal(r.code, 0, r.out);
  assert.ok(existsSync(join(s.project, '.agents', 'skills', 'two-skill', 'SKILL.md')));
  assert.ok(!existsSync(join(s.project, '.agents', 'skills', 'one-skill')));
  const p = s.run('catalog.mjs', 'install-one', `TARGET_DIR=${s.project}`, 'SKILL=p');
  assert.equal(p.code, 1);
  assert.match(p.out, /review.status=pending/);
  assert.equal(s.run('catalog.mjs', 'install-one', `TARGET_DIR=${s.project}`, 'SKILL=nope').code, 2);
});

test('wrong SHA, missing skill and unreachable fork fail; partial failure exits non-zero', () => {
  const good = skillRepo('good', 'good-skill');
  const wrongSha = skillRepo('wrongsha', 'w-skill', { sha: 'b'.repeat(40) });
  const missing = skillRepo('missing', 'm-skill', { path: 'skills/nope' });
  const renamed = skillRepo('renamed', 'r-skill', { skill: 'other-name' });
  const offline = entry({ id: 'offline', skill: 'o-skill', fork: 'file:///nonexistent/repo.git' });
  const s = sandbox([good, wrongSha, missing, renamed, offline]);
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /OK    good: 설치/);
  assert.match(r.out, /FAIL  wrongsha: git fetch/);
  assert.match(r.out, /FAIL  missing: SKILL.md 없음/);
  assert.match(r.out, /FAIL  renamed: SKILL.md name 불일치/);
  assert.match(r.out, /FAIL  offline: git fetch/);
  assert.match(r.out, /4\/5개 항목 실패/);
  assert.ok(existsSync(join(s.project, '.claude', 'skills', 'good-skill', 'SKILL.md')));
  assert.equal(s.cliCalls().length, 1);
});

test('SCOPE=global installs under the (isolated) HOME with -g', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  const r = s.run('catalog.mjs', 'install', 'SCOPE=global');
  assert.equal(r.code, 0, r.out);
  for (const d of dirsFor(s.home, 'one-skill')) assert.ok(existsSync(join(d, 'SKILL.md')), d);
  assert.ok(s.cliCalls()[0].args.includes('-g'));
  assert.ok(!existsSync(join(s.project, '.claude')));
});

test('argument validation: TARGET_DIR required/absolute, AGENTS and SCOPE checked', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  for (const args of [[], ['TARGET_DIR=relative/dir'], [`TARGET_DIR=${s.project}`, 'AGENTS=cursor'], [`TARGET_DIR=${s.project}`, 'SCOPE=system']]) {
    assert.equal(s.run('catalog.mjs', 'install', ...args).code, 2, args.join(' '));
  }
  assert.equal(s.cliCalls().length, 0);
});

test('check verifies SKILL.md name and LICENSE at the pinned SHA', () => {
  const ok = skillRepo('one', 'one-skill');
  const bad = skillRepo('two', 'two-skill', { skill: 'wrong' });
  const s = sandbox([ok, bad]);
  const r = s.run('catalog.mjs', 'check');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /OK    one/);
  assert.match(r.out, /FAIL  two: SKILL.md name 불일치/);
});

test('post-install content mismatch fails the item', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  s.env.FAKE_SKILLS_CORRUPT = '1';
  const r = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`, 'AGENTS=codex');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /FAIL  one: 설치 결과가 고정 SHA 내용과 다릅니다/);
});

test('SCOPE=global honours CLAUDE_CONFIG_DIR and HERMES_HOME', () => {
  const s = sandbox([skillRepo('one', 'one-skill')]);
  Object.assign(s.env, { CLAUDE_CONFIG_DIR: tmp('ds-claude-'), HERMES_HOME: tmp('ds-hermes-') });
  const r = s.run('catalog.mjs', 'install', 'SCOPE=global');
  assert.equal(r.code, 0, r.out);
  for (const d of [s.env.CLAUDE_CONFIG_DIR, s.env.HERMES_HOME, join(s.home, '.agents')]) assert.ok(existsSync(join(d, 'skills', 'one-skill', 'SKILL.md')), d);
  assert.ok(!existsSync(join(s.home, '.claude')) && !existsSync(join(s.home, '.hermes')));
  assert.match(s.run('catalog.mjs', 'install', 'SCOPE=global').out, /이미 설치됨/);
});

function linkedSkill() {
  const root = tmp();
  const dir = join(root, 'skills', 's');
  mkdirSync(join(dir, 'ref'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), skillMd('s'));
  writeFileSync(join(dir, 'ref', 'a.md'), 'a');
  writeFileSync(join(root, 'LICENSE'), 'MIT');
  return { root, dir, e: entry({ skill: 's', path: 'skills/s' }) };
}

test('verifySkill rejects symlinks that are broken or leave the skill directory; inside links pass', () => {
  const ok = linkedSkill();
  symlinkSync('ref/a.md', join(ok.dir, 'alias.md'));
  symlinkSync('..', join(ok.dir, 'ref', 'loop'));
  assert.equal(verifySkill(ok.root, ok.e), ok.dir);
  for (const [name, to, want] of [['out.md', '/etc/hostname', /밖을 가리키는 symlink/], ['up', '../..', /밖을 가리키는 symlink/], ['gone.md', 'nope', /깨진 symlink/]]) {
    const t = linkedSkill();
    symlinkSync(to, join(t.dir, name));
    assert.throws(() => verifySkill(t.root, t.e), want, name);
  }
  const outside = linkedSkill();
  const elsewhere = tmp();
  writeFileSync(join(elsewhere, 'SKILL.md'), skillMd('s'));
  symlinkSync(elsewhere, join(outside.root, 'skills', 'x'));
  assert.throws(() => verifySkill(outside.root, { ...outside.e, path: 'skills/x' }), /checkout 밖/);
});

test('sameTree mirrors the CLI copy: follows inside links, skips cycles and CLI-excluded names, no crash on dangling links', () => {
  const src = linkedSkill();
  symlinkSync('ref/a.md', join(src.dir, 'alias.md'));
  symlinkSync('..', join(src.dir, 'ref', 'loop'));
  writeFileSync(join(src.dir, 'metadata.json'), '{}');
  mkdirSync(join(src.dir, '__pycache__'));
  writeFileSync(join(src.dir, '__pycache__', 'x.pyc'), 'x');
  const dst = tmp();
  mkdirSync(join(dst, 'ref'));
  writeFileSync(join(dst, 'SKILL.md'), skillMd('s'));
  writeFileSync(join(dst, 'ref', 'a.md'), 'a');
  writeFileSync(join(dst, 'alias.md'), 'a');
  assert.ok(sameTree(src.dir, dst));
  symlinkSync('/nonexistent', join(dst, 'dangling'));
  assert.equal(sameTree(src.dir, dst), false);
});
