import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { ROOT, entry, makeRepo, sandbox, skillMd } from './helpers.mjs';

const UP = 'up/design';
const REPO = 'REPO=https://github.com/up/design.git';

function upstream(files, meta = {}) {
  const r = makeRepo(files);
  return {
    url: r.url,
    sha: r.sha,
    repo: { full_name: UP, html_url: 'https://github.com/up/design', clone_url: r.url, default_branch: 'main', license: { spdx_id: 'MIT' }, fork: false, head: r.sha, ...meta },
  };
}

const forkOf = (u, over = {}) => ({
  full_name: 'me/design', html_url: 'https://github.com/me/design', clone_url: u.url, default_branch: 'main', fork: true, parent: { full_name: UP }, ...over,
});

// State for the fake gh: authenticated as "me", upstream exists, fork does not yet.
function setup(files = { 'SKILL.md': skillMd('solo'), LICENSE: 'MIT' }, { meta, state = {}, skills = [] } = {}) {
  const u = upstream(files, meta);
  const s = sandbox(skills, { login: 'me', repos: { [UP]: u.repo }, forkResult: forkOf(u), ...state });
  return { s, u };
}

test('preview is read-only: shows metadata, sha, license, skills, expected fork and side-effect note', () => {
  const { s, u } = setup();
  const before = s.readManifest();
  const r = s.run('add.mjs', REPO);
  assert.equal(r.code, 0, r.out);
  for (const want of ['https://github.com/up/design', `main @ ${u.sha}`, 'MIT', '1. solo  — ./SKILL.md', 'https://github.com/me/design (APPLY=1 시 생성)', '기존 등록:    없음', '외부에 남는 부작용']) assert.ok(r.out.includes(want), want);
  assert.equal(s.readManifest(), before);
  assert.ok(!s.gh().forked);
});

test('APPLY=1 forks, registers a pending entry; install skips it until approved', () => {
  const { s, u } = setup();
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 0, r.out);
  assert.ok(s.gh().forked);
  assert.match(r.out, /fork 생성됨/);
  const [e] = JSON.parse(s.readManifest()).skills;
  assert.deepEqual([e.id, e.skill, e.fork, e.upstream, e.sha, e.path, e.license, e.review.status, e.compat.codex.status],
    ['solo', 'solo', 'https://github.com/me/design', 'https://github.com/up/design', u.sha, '.', 'MIT', 'pending', 'unverified']);

  const skip = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.match(skip.out, /SKIP  solo/);
  assert.equal(s.run('catalog.mjs', 'install-one', `TARGET_DIR=${s.project}`, 'SKILL=solo').code, 1);

  // Approve (and point the fork at the local fixture) -> the same install command picks it up.
  const m = JSON.parse(s.readManifest());
  Object.assign(m.skills[0], { fork: u.url, review: { status: 'approved', reviewed_at: '2026-12-04', notes: 'ok' } });
  writeFileSync(s.manifest, JSON.stringify(m));
  const ok = s.run('catalog.mjs', 'install', `TARGET_DIR=${s.project}`);
  assert.equal(ok.code, 0, ok.out);
  assert.equal(readFileSync(`${s.project}/.claude/skills/solo/SKILL.md`, 'utf8'), skillMd('solo'));
});

const multi = { 'a/SKILL.md': skillMd('alpha'), 'b/SKILL.md': skillMd('beta'), LICENSE: 'MIT' };

test('multiple skills: non-interactive needs SKILL, wrong SKILL fails, exact SKILL registers', () => {
  const { s } = setup(multi);
  const before = s.readManifest();
  const none = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(none.code, 1);
  assert.match(none.out, /SKILL=<정확한 skill name> 이 필요합니다/);
  const wrong = s.run('add.mjs', REPO, 'APPLY=1', 'SKILL=gamma');
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /찾을 수 없습니다/);
  assert.equal(s.readManifest(), before);
  assert.ok(!s.gh().forked);
  const ok = s.run('add.mjs', REPO, 'APPLY=1', 'SKILL=beta');
  assert.equal(ok.code, 0, ok.out);
  const [e] = JSON.parse(s.readManifest()).skills;
  assert.deepEqual([e.skill, e.path], ['beta', 'b']);
});

test('ambiguous skill name (same name in two paths) fails', () => {
  const { s } = setup({ 'a/SKILL.md': skillMd('dup'), 'b/SKILL.md': skillMd('dup'), LICENSE: 'MIT' });
  const r = s.run('add.mjs', REPO, 'APPLY=1', 'SKILL=dup');
  assert.equal(r.code, 1);
  assert.match(r.out, /모호/);
});

test('unauthenticated and unreachable gh stop with an explanation', () => {
  const unauth = setup(undefined, { state: { login: null } }).s;
  const a = unauth.run('add.mjs', REPO);
  assert.equal(a.code, 1);
  assert.match(a.out, /gh auth login/);
  const offline = setup(undefined, { state: { network: true } }).s;
  const b = offline.run('add.mjs', REPO);
  assert.equal(b.code, 1);
  assert.match(b.out, /네트워크/);
  const missing = sandbox([], { login: 'me', repos: {} });
  const c = missing.run('add.mjs', REPO);
  assert.equal(c.code, 1);
  assert.match(c.out, /찾을 수 없거나 접근 권한이 없습니다/);
});

test('unreachable clone URL stops', () => {
  const { s } = setup(undefined, { meta: { clone_url: 'file:///nonexistent/x.git' } });
  const r = s.run('add.mjs', REPO);
  assert.equal(r.code, 1);
  assert.match(r.out, /upstream 을 가져올 수 없습니다/);
});

test('same-name repo that is a fork of another upstream, or not a fork, stops', () => {
  const base = setup();
  const wrong = setup(undefined, { state: { repos: { [UP]: base.u.repo, 'me/design': { ...forkOf(base.u), fork: true, parent: { full_name: 'other/design' } } } } }).s;
  const r = wrong.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 1);
  assert.match(r.out, /other\/design 의 fork 입니다/);
  const plain = setup(undefined, { state: { repos: { [UP]: base.u.repo, 'me/design': { ...forkOf(base.u), fork: false, parent: undefined } } } }).s;
  const p = plain.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(p.code, 1);
  assert.match(p.out, /fork 가 아닙니다/);
  for (const s of [wrong, plain]) {
    assert.equal(JSON.parse(s.readManifest()).skills.length, 0);
    assert.ok(!s.gh().forked);
  }
});

test('an existing fork with a different name is reused', () => {
  const base = setup();
  const renamed = forkOf(base.u, { full_name: 'me/up-design', html_url: 'https://github.com/me/up-design' });
  const { s } = setup(undefined, { state: { repos: { [UP]: base.u.repo, 'me/up-design': renamed } } });
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /기존 fork 재사용: https:\/\/github.com\/me\/up-design/);
  assert.ok(!s.gh().forked);
  assert.equal(JSON.parse(s.readManifest()).skills[0].fork, 'https://github.com/me/up-design');
});

test('re-registering the same upstream+skill shows the entry and changes nothing', () => {
  const { s } = setup();
  assert.equal(s.run('add.mjs', REPO, 'APPLY=1').code, 0);
  const before = s.readManifest();
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /이미 등록된 항목입니다/);
  assert.equal(s.readManifest(), before);
});

test('id or skill-name collision with another entry stops without changes', () => {
  const other = entry({ id: 'x', skill: 'solo', upstream: 'https://github.com/someone/else' });
  const { s } = setup(undefined, { skills: [other] });
  const before = s.readManifest();
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 1);
  assert.match(r.out, /이름 충돌/);
  assert.equal(s.readManifest(), before);
  assert.ok(!s.gh().forked);

  const idClash = setup(undefined, { skills: [entry({ id: 'solo', skill: 'different' })] }).s;
  assert.match(idClash.run('add.mjs', REPO, 'APPLY=1').out, /이름 충돌/);
  const renamed = idClash.run('add.mjs', REPO, 'APPLY=1', 'ID=solo2');
  assert.equal(renamed.code, 0, renamed.out);
  assert.equal(JSON.parse(idClash.readManifest()).skills[1].id, 'solo2');
});

test('invalid skill name or ID stops before forking', () => {
  for (const [files, ...extra] of [[{ 'SKILL.md': skillMd('My Skill'), LICENSE: 'MIT' }], [undefined, 'ID=Bad Id']]) {
    const { s } = setup(files);
    const r = s.run('add.mjs', REPO, 'APPLY=1', ...extra);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /형식 오류/);
    assert.ok(!s.gh().forked);
  }
});

test('a redirected (renamed) upstream URL resolves to the canonical repo', () => {
  const base = setup();
  const { s } = setup(undefined, { state: { repos: { 'up/old': base.u.repo, 'me/design': forkOf(base.u) } } });
  const r = s.run('add.mjs', 'REPO=https://github.com/up/old', 'APPLY=1');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /기존 fork 재사용/);
  assert.ok(!s.gh().forked);
});

test('missing license: preview says why, apply does not register', () => {
  const { s } = setup({ 'SKILL.md': skillMd('solo') }, { meta: { license: null } });
  const p = s.run('add.mjs', REPO);
  assert.match(p.out, /확인 불가/);
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 1);
  assert.match(r.out, /라이선스를 확인할 수 없어 등록하지 않습니다/);
  assert.equal(JSON.parse(s.readManifest()).skills.length, 0);
  assert.ok(!s.gh().forked);
});

test('no SKILL.md: not registered', () => {
  const { s } = setup({ 'README.md': 'x', LICENSE: 'MIT' });
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 1);
  assert.match(r.out, /SKILL.md\(name 포함\)를 찾지 못해/);
});

test('failure after fork creation keeps the fork, leaves the manifest intact and prints a rerun command', () => {
  const keep = entry({ id: 'keep', skill: 'keep-skill' });
  const { s } = setup(undefined, { skills: [keep], state: { compare: 'behind' } });
  const before = s.readManifest();
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 1);
  assert.ok(s.gh().forked);
  assert.match(r.out, /fork 는 삭제하지 않았습니다/);
  assert.match(r.out, /gh repo sync me\/design/);
  assert.match(r.out, /make add REPO=https:\/\/github.com\/up\/design.git SKILL=solo APPLY=1/);
  assert.equal(s.readManifest(), before);
  assert.ok(!s.gh().calls.some((c) => c.includes('delete')));

  // Rerun after the fork is synced reuses it and registers.
  const fixed = s.gh();
  fixed.compare = 'ahead';
  writeFileSync(s.ghState, JSON.stringify(fixed));
  const again = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(again.code, 0, again.out);
  assert.match(again.out, /기존 fork 재사용/);
  assert.equal(JSON.parse(s.readManifest()).skills.length, 2);
});

test('fork creation error stops without touching the manifest', () => {
  const { s } = setup(undefined, { state: { forkError: 'HTTP 403: Resource not accessible' } });
  const before = s.readManifest();
  const r = s.run('add.mjs', REPO, 'APPLY=1');
  assert.equal(r.code, 1);
  assert.match(r.out, /fork 생성 실패/);
  assert.equal(s.readManifest(), before);
});


test('stale existing fork (sha not in its branch) stops with a gh repo sync hint', () => {
  const base = setup();
  for (const status of ['behind', 'diverged']) {
    const { s } = setup(undefined, { state: { compare: status, repos: { [UP]: base.u.repo, 'me/design': forkOf(base.u) } } });
    const r = s.run('add.mjs', REPO, 'APPLY=1');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, new RegExp(`compare: ${status}`));
    assert.match(r.out, /gh repo sync me\/design/);
    assert.equal(JSON.parse(s.readManifest()).skills.length, 0);
    assert.ok(s.gh().calls.some((c) => c === `api repos/me/design/compare/${base.u.sha}...main`));
  }
});

test('every gh call is pinned to github.com even with an inherited GH_HOST', () => {
  const { s } = setup();
  s.env.GH_HOST = 'other.example';
  assert.equal(s.run('add.mjs', REPO, 'APPLY=1').code, 0);
  const { hosts } = s.gh();
  assert.ok(hosts.length > 3);
  assert.ok(hosts.every((h) => h === 'github.com'), hosts.join());
});

test('preview says APPLY=1 will stop when the same-name repo is not a fork of this upstream', () => {
  const base = setup();
  for (const [over, want] of [[{ fork: false, parent: undefined }, 'fork 아님'], [{ parent: { full_name: 'other/design' } }, 'other/design 의 fork']]) {
    const { s } = setup(undefined, { state: { repos: { [UP]: base.u.repo, 'me/design': forkOf(base.u, over) } } });
    const r = s.run('add.mjs', REPO);
    assert.equal(r.code, 0, r.out);
    assert.ok(r.out.includes(`${want} (APPLY=1 은 중단됩니다)`), r.out);
    assert.ok(!r.out.includes('APPLY=1 시 생성'));
  }
});

test('DRY_RUN=1 with APPLY=1 is refused before any gh call', () => {
  const { s } = setup();
  const r = s.run('add.mjs', REPO, 'APPLY=1', 'DRY_RUN=1');
  assert.equal(r.code, 1);
  assert.match(r.out, /함께 쓸 수 없습니다/);
  assert.equal(s.gh().calls?.length ?? 0, 0);
});

test('make add honours APPLY/DRY_RUN only from the command line and passes values unexpanded', { skip: spawnSync('make', ['--version']).error && 'make not installed' }, () => {
  const mk = (env, ...args) => spawnSync('make', ['-s', '-n', '-C', ROOT, 'add', ...args], { env: { ...process.env, ...env }, encoding: 'utf8' }).stdout;
  assert.match(mk({ APPLY: '1', DRY_RUN: '1' }, 'REPO=x'), /APPLY= DRY_RUN= /);
  assert.match(mk({}, 'REPO=x', 'APPLY=1'), /APPLY='1'/);
  assert.ok(mk({}, "REPO=a$(shell echo PWN)`id`'q").includes("REPO='a$(shell echo PWN)`id`'\\''q'"));
});
