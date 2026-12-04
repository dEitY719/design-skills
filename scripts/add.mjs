#!/usr/bin/env node
// make add: preview (default, read-only) or APPLY=1 (fork + pending manifest entry) for a GitHub skill repo.
// Never installs or runs the skill; the clone runs with hooks disabled and nothing in it is executed.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  AGENTS, NAME_RE, checkoutAt, command, findLicense, loadManifest, manifestPath, parseArgs,
  removeDir, run, skillName, tempDir, validateManifest, writeManifestAtomic,
} from './lib.mjs';

const args = parseArgs(process.argv.slice(2));
const apply = args.APPLY === '1';
if (apply && args.DRY_RUN && args.DRY_RUN !== '0') {
  console.error('중단: DRY_RUN=1 과 APPLY=1 은 함께 쓸 수 없습니다 (미리보기는 APPLY 없이 실행).');
  process.exit(1);
}
const say = (s = '') => console.log(s);

function stop(msg, extra = '') {
  console.error(`중단: ${msg}${extra ? `\n${extra}` : ''}`);
  process.exit(1);
}

const norm = (u) => u.toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '');

function gh(argv) {
  // REPO only accepts github.com, so an inherited GH_HOST (GitHub Enterprise) must not redirect any call.
  const r = run(command('GH'), argv, { env: { ...process.env, GH_HOST: 'github.com' } });
  if (r.code === 0) return { ok: true, data: /^[[{]/.test(r.stdout.trim()) ? JSON.parse(r.stdout) : r.stdout };
  const err = r.stderr.trim();
  let why = `gh 오류: ${err}`;
  if (/auth login|not logged|authentication|HTTP 401/i.test(err)) why = 'gh 인증이 필요합니다: gh auth login (private 저장소는 접근 권한 필요)';
  else if (/HTTP 404|Not Found/i.test(err)) return { ok: false, notFound: true, why: `저장소를 찾을 수 없거나 접근 권한이 없습니다 (${argv.join(' ')})` };
  else if (/HTTP 403/i.test(err)) why = `권한 없음 (HTTP 403): ${err}`;
  else if (/connect|network|timeout|resolve/i.test(err) || r.code === 127) why = `네트워크/실행 오류: ${err}`;
  return { ok: false, why };
}

function discover(root) {
  const found = [];
  const walk = (dir) => {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory() && !['.git', 'node_modules'].includes(d.name)) walk(join(dir, d.name));
      else if (d.name === 'SKILL.md') found.push({ name: skillName(join(dir, d.name)), path: relative(root, dir) || '.' });
    }
  };
  walk(root);
  return found;
}

// listed = every SKILL.md as numbered in the preview; named = the registrable ones.
async function choose(listed, named) {
  if (args.SKILL) {
    const hits = named.filter((s) => s.name === args.SKILL);
    if (hits.length !== 1) stop(`SKILL=${args.SKILL} ${hits.length ? '이 여러 경로에 있어 모호합니다' : '을 찾을 수 없습니다'}. 정확한 이름: ${named.map((s) => s.name).join(', ')}`);
    return hits[0];
  }
  if (named.length === 1) return named[0];
  if (!process.stdin.isTTY) stop(`스킬이 ${named.length}개입니다. 비대화형 실행은 SKILL=<정확한 skill name> 이 필요합니다.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question('등록할 skill 번호 또는 정확한 이름: ')).trim();
  rl.close();
  const pick = listed[Number(answer) - 1] ?? named.find((s) => s.name === answer);
  if (!pick?.name || named.filter((s) => s.name === pick.name).length > 1) stop(`선택이 없거나 모호합니다: ${answer}`);
  return pick;
}

const m = (args.REPO ?? '').match(/^(?:https:\/\/github\.com\/|git@github\.com:)?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
if (!m) stop('REPO=https://github.com/OWNER/REPO(.git) 형식이 필요합니다');
const [owner, repo] = [m[1], m[2]];

const mfile = manifestPath();
const manifest = loadManifest(mfile);
const merrors = validateManifest(manifest);
if (merrors.length) stop(`기존 매니페스트가 유효하지 않습니다:\n  ${merrors.join('\n  ')}`);

const up = gh(['api', `repos/${owner}/${repo}`]);
if (!up.ok) stop(up.why);
const meta = up.data;
// Canonical name: REPO may be an old URL of a renamed/transferred repo, which the API redirects.
const upName = meta.full_name;
const upRepo = upName.split('/')[1];
const isUpstream = (name) => name?.toLowerCase() === upName.toLowerCase();
const branch = meta.default_branch;
const head = gh(['api', `repos/${owner}/${repo}/commits/${branch}`]);
if (!head.ok) stop(head.why);
const sha = head.data.sha;
const user = gh(['api', 'user']);
if (!user.ok) stop(user.why);
const login = user.data.login;
// A fork of this upstream may exist under another name (e.g. ibelick/skills -> dEitY719/ibelick-skills).
const forks = gh(['repo', 'list', login, '--fork', '--limit', '1000', '--json', 'nameWithOwner,url,parent']);
if (!forks.ok) stop(forks.why);
const existingFork = forks.data.find((f) => isUpstream(`${f.parent?.owner?.login}/${f.parent?.name}`));
const forkName = existingFork?.nameWithOwner ?? `${login}/${upRepo}`;
let fork = gh(['api', `repos/${forkName}`]);
const reusable = fork.ok && (existingFork || isUpstream(fork.data.parent?.full_name));

// process.exit skips finally blocks, so temp dirs are removed before any stop().
function inCheckout(url, fn) {
  const dir = tempDir();
  try {
    checkoutAt(url, sha, dir);
    return { value: fn(dir) };
  } catch (e) {
    return { error: e.message };
  } finally {
    removeDir(dir);
  }
}

const scan = inCheckout(meta.clone_url, (dir) => ({ skills: discover(dir), licenseFile: findLicense(dir) }));
if (scan.error) stop(`upstream 을 가져올 수 없습니다: ${scan.error}`);
const { skills, licenseFile } = scan.value;
const spdx = meta.license?.spdx_id && meta.license.spdx_id !== 'NOASSERTION' ? meta.license.spdx_id : null;
const license = spdx && licenseFile ? spdx : null;

say(`upstream:     ${meta.html_url}${meta.fork ? ` (이 저장소도 ${meta.parent?.full_name} 의 fork)` : ''}`);
say(`설명:         ${meta.description ?? '-'}`);
say(`기본 브랜치:  ${branch} @ ${sha}`);
say(`라이선스:     ${license ?? `확인 불가 (GitHub: ${meta.license?.spdx_id ?? '없음'}, LICENSE 파일: ${licenseFile ? '있음' : '없음'})`}`);
if (reusable) say(`기존 fork:    ${fork.data.html_url} (재사용)`);
else if (fork.ok) say(`기존 저장소:  ${fork.data.html_url} — ${fork.data.parent?.full_name ? `${fork.data.parent.full_name} 의 fork` : 'fork 아님'} (APPLY=1 은 중단됩니다)`);
else if (fork.notFound && !existingFork) say(`예상 fork:    https://github.com/${forkName} (APPLY=1 시 생성)`);
else say(`fork 확인 불가: ${fork.why}`);
say(`발견된 SKILL.md (${skills.length}):`);
skills.forEach((s, i) => say(`  ${i + 1}. ${s.name ?? '(name 없음)'}  — ${s.path}/SKILL.md`));
const registered = manifest.skills.filter((e) => norm(e.upstream) === norm(meta.html_url));
say(`기존 등록:    ${registered.length ? registered.map((e) => `${e.id}(${e.skill})`).join(', ') : '없음'}`);

if (!apply) {
  say('\n미리보기만 했습니다 (변경 없음). APPLY=1 은 GitHub 에 fork 를 만들 수 있습니다 — 외부에 남는 부작용입니다.');
  say(`적용: make add REPO=${args.REPO}${skills.length > 1 ? ' SKILL=<정확한 skill name>' : ''} APPLY=1`);
  process.exit(0);
}

const valid = skills.filter((s) => s.name);
if (!valid.length) stop('SKILL.md(name 포함)를 찾지 못해 등록하지 않습니다.');
const pick = await choose(skills, valid);
const same = registered.find((e) => e.skill === pick.name);
if (same) {
  say(`\n이미 등록된 항목입니다 — 변경하지 않습니다:\n${JSON.stringify(same, null, 2)}`);
  process.exit(0);
}
if (!license) stop('라이선스를 확인할 수 없어 등록하지 않습니다 (GitHub 라이선스 메타데이터와 LICENSE 파일 모두 필요).');
const id = args.ID ?? pick.name;
// Reject what the manifest would reject BEFORE forking: a fork is an external side effect.
for (const [key, v] of [['skill name', pick.name], ['id', id]]) {
  if (!NAME_RE.test(v)) stop(`${key} 형식 오류: "${v}" (소문자/숫자로 시작, 소문자 숫자 . _ - 만 허용)${key === 'id' ? ' — ID=<새 id> 로 지정하세요' : ''}`);
}
const clash = manifest.skills.find((e) => e.id === id || e.skill === pick.name);
if (clash) stop(`이름 충돌: 기존 항목 ${clash.id}(${clash.skill}) 와 id 또는 skill name 이 겹칩니다. 자동 변경하지 않습니다.`, 'id 만 겹치면 ID=<새 id> 로 재실행하세요. skill name 충돌은 설치 경로가 겹치므로 등록할 수 없습니다.');

// Fork: reuse only a real fork of this upstream; otherwise create one.
let created = false;
if (reusable) {
  say(`\n기존 fork 재사용: ${fork.data.html_url}`);
} else if (fork.ok) {
  const parent = fork.data.parent?.full_name;
  stop(parent
    ? `${login}/${upRepo} 는 ${parent} 의 fork 입니다 (기대: ${upName}). 임의로 변경하지 않습니다.`
    : `${login}/${upRepo} 가 이미 있지만 fork 가 아닙니다. 임의로 변경하지 않습니다.`);
} else if (fork.notFound && !existingFork) {
  const r = gh(['repo', 'fork', upName, '--clone=false']);
  if (!r.ok) stop(`fork 생성 실패: ${r.why}`);
  created = true;
  say(`\nfork 생성됨 (GitHub 에 남는 외부 변경): https://github.com/${login}/${upRepo}`);
  for (let i = 0; i < 10 && !(fork = gh(['api', `repos/${login}/${upRepo}`])).ok; i++) await new Promise((r) => setTimeout(r, 2000));
  if (!fork.ok) stop(`생성된 fork 를 조회할 수 없습니다: ${fork.why}`, rerunHint());
} else stop(fork.why);

function rerunHint() {
  return created
    ? `fork 는 삭제하지 않았습니다. 원인을 해결한 뒤 같은 명령으로 재실행하면 fork 를 재사용합니다:\n  make add REPO=${args.REPO} SKILL=${pick.name} APPLY=1${args.ID ? ` ID=${args.ID}` : ''}`
    : '';
}

// The pinned SHA must be in the fork's branch history. A fetch by SHA is not enough: forks share
// objects with upstream, so a stale fork serves it too. compare base...head: 'identical' or 'ahead'
// (branch ahead of sha) means sha is an ancestor; 'behind'/'diverged' means the fork lacks it.
const forkBranch = fork.data.default_branch ?? branch;
const cmp = gh(['api', `repos/${fork.data.full_name}/compare/${sha}...${forkBranch}`]);
if (!cmp.ok || !['identical', 'ahead'].includes(cmp.data.status)) {
  stop(`fork ${fork.data.full_name} 의 ${forkBranch} 에 SHA ${sha} 가 없습니다 (${cmp.ok ? `compare: ${cmp.data.status}` : cmp.why}).`,
    `fork 를 동기화하세요: gh repo sync ${fork.data.full_name}\n${rerunHint() || '그 뒤 같은 명령으로 재실행하세요 (fork 는 그대로 둡니다).'}`);
}

const entry = {
  id,
  skill: pick.name,
  upstream: meta.html_url,
  fork: fork.data.html_url,
  branch: forkBranch,
  sha,
  path: pick.path,
  license,
  review: { status: 'pending', reviewed_at: null, notes: 'make add 로 등록됨 — 검토 전 (docs/review.md)' },
  compat: Object.fromEntries(AGENTS.map((a) => [a, { status: 'unverified', note: '' }])),
  comparison: { status: 'pending' },
};
try {
  const latest = loadManifest(mfile); // re-read so concurrent edits are kept
  writeManifestAtomic(mfile, { ...latest, skills: [...latest.skills, entry] });
} catch (e) {
  stop(`매니페스트 기록 실패 (기존 매니페스트는 그대로입니다): ${e.message}`, rerunHint());
}
say(`\n등록 완료: ${id} (${pick.name} @ ${sha.slice(0, 12)}) review=pending, 호환성 unverified`);
say('다음: docs/review.md 절차로 검토 후 review.status=approved 로 바꾸면 make install 에 포함됩니다.');
