#!/usr/bin/env node
// list | status | install | install-one | uninstall | check — driven by the manifest (skills.json).
// Install and uninstall always target the user (global) scope: skills CLI -g, run from HOME.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  AGENTS, agentSkillsDir, checkoutAt, command, loadManifest, manifestPath, parseArgs,
  removeDir, run, sameTree, tempDir, validateManifest, verifySkill,
} from './lib.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);

function fail(msg, code = 1) {
  console.error(`오류: ${msg}`);
  process.exit(code);
}

function manifest() {
  let data;
  try {
    data = loadManifest();
  } catch (e) {
    fail(`매니페스트를 읽을 수 없습니다 (${manifestPath()}): ${e.message}`);
  }
  const errors = validateManifest(data);
  if (errors.length) fail(`매니페스트 검증 실패 — 아무것도 실행하지 않았습니다:\n  ${errors.join('\n  ')}`);
  return data.skills;
}

function printTable(rows) {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd());
}

function list() {
  const rows = manifest().map((e) => [e.id, e.skill, e.review.status, e.sha.slice(0, 12), e.license, e.fork]);
  printTable([['ID', 'SKILL', 'REVIEW', 'SHA', 'LICENSE', 'FORK'], ...rows]);
}

// shortcut: presence only (offline); comparing content with the pinned SHA needs a fetch per entry.
function status() {
  const agents = selectAgents();
  const mark = (p) => (existsSync(p) ? 'O' : exists(p) ? '깨짐' : '-');
  const rows = manifest().map((e) => [e.id, e.skill, ...agents.map((a) => mark(join(agentSkillsDir(a), e.skill)))]);
  printTable([['ID', 'SKILL', ...agents], ...rows]);
  console.log('');
  for (const a of agents) console.log(`${a}: ${agentSkillsDir(a)}`);
  console.log('O=있음 (내용이 고정 SHA 와 같은지는 확인하지 않음)  -=없음  깨짐=끊어진 symlink');
}

function check() {
  const skills = manifest();
  console.log(`매니페스트 형식 OK: ${skills.length}개 항목 (${manifestPath()})`);
  if (args.OFFLINE || rest.includes('--offline')) return;
  let failed = 0;
  for (const e of skills) {
    const dir = tempDir();
    try {
      checkoutAt(e.fork, e.sha, dir);
      verifySkill(dir, e);
      console.log(`OK    ${e.id}: ${e.skill} @ ${e.sha.slice(0, 12)} (${e.path}, LICENSE 있음)`);
    } catch (err) {
      failed++;
      console.log(`FAIL  ${e.id}: ${err.message}`);
    } finally {
      removeDir(dir);
    }
  }
  if (failed) fail(`${failed}개 항목 검증 실패`);
}

function selectAgents() {
  const agents = [...new Set((args.AGENTS ?? AGENTS.join(' ')).split(/[\s,]+/).filter(Boolean))];
  const unknown = agents.filter((a) => !AGENTS.includes(a));
  if (unknown.length || !agents.length) fail(`AGENTS 는 ${AGENTS.join(' ')} 중에서 고릅니다: ${unknown.join(' ') || '(비어 있음)'}`, 2);
  return agents;
}

const flag = (k) => Boolean(args[k] && args[k] !== '0');
const exists = (p) => Boolean(lstatSync(p, { throwIfNoEntry: false })); // true for a dangling symlink too

// Runs the pinned skills CLI from HOME (user scope) with telemetry off; throws on failure.
function runCli(cliArgs) {
  const r = run(command('CLI'), cliArgs, { cwd: homedir(), env: { ...process.env, DO_NOT_TRACK: '1', DISABLE_TELEMETRY: '1' }, stdio: 'inherit' });
  if (r.code !== 0) throw new Error(`skills CLI 실패 (exit ${r.code}): ${r.stderr.trim()}`);
}

// Checks out the pinned SHA, verifies it, and passes the skill directory to fn.
function withPinned(e, fn) {
  const dir = tempDir();
  try {
    checkoutAt(e.fork, e.sha, dir);
    const src = verifySkill(dir, e);
    removeDir(join(dir, '.git')); // HEAD already verified; keeps git metadata out of root-level skills
    return fn(src);
  } finally {
    removeDir(dir);
  }
}

function install(one) {
  // old project-scope invocations must not silently turn into a user-wide install
  if (args.TARGET_DIR || (args.SCOPE && args.SCOPE !== 'global')) fail('프로젝트 범위 설치는 지원하지 않습니다 (TARGET_DIR/SCOPE 를 명령줄과 환경 변수에서 모두 빼고 실행하면 사용자 범위에 설치)', 2);
  const skills = manifest();
  const agents = selectAgents();
  const cwd = homedir();

  let selected = skills;
  if (one) {
    if (!args.SKILL) fail('install-one 은 SKILL=<매니페스트 id> 가 필요합니다 (make list 참고)', 2);
    const e = skills.find((s) => s.id === args.SKILL);
    if (!e) fail(`매니페스트에 없는 id: ${args.SKILL}`, 2);
    if (e.review.status !== 'approved') fail(`${e.id} 는 review.status=${e.review.status} 입니다. 검토 승인(approved) 전에는 설치하지 않습니다 (docs/review.md)`);
    selected = [e];
  } else if (args.SKILL) fail('install 은 SKILL 을 받지 않습니다 (한 항목만 설치: install-one SKILL=<id>)', 2);
  const pending = selected.filter((e) => e.review.status !== 'approved');
  selected = selected.filter((e) => e.review.status === 'approved');

  const dry = flag('DRY_RUN');
  const cli = command('CLI');
  console.log(`${dry ? '[DRY_RUN] ' : ''}설치 대상: 사용자 범위 (HOME=${cwd})`);
  console.log(`에이전트: ${agents.join(' ')}`);
  for (const e of pending) console.log(`SKIP  ${e.id}: review.status=${e.review.status} (승인 전 설치 제외)`);

  const results = [];
  for (const e of selected) {
    const targetOf = (a) => join(agentSkillsDir(a), e.skill);
    const cliArgs = (src, as) => ['add', src, '--skill', e.skill, '-a', ...as, '-g', '-y', '--copy'];
    console.log(`\n== ${e.id}: ${e.skill}\n   fork ${e.fork} @ ${e.sha} (path ${e.path})`);
    // dry-run checks existence only (no fetch): a mismatched existing target fails the real install
    for (const a of agents) {
      const t = targetOf(a);
      const note = dry && exists(t) ? `  [이미 있음: 실제 설치 때 같은 내용이면 건너뛰고 다르면 실패 — 다르면 확인/백업 후 make uninstall ${e.id} AGENTS='${a}' FORCE=1]` : '';
      console.log(`   ${a} -> ${t}${note}`);
    }
    if (dry) {
      console.log(`   $ git init -q <checkout> && git -C <checkout> -c core.hooksPath=/dev/null fetch -q --depth 1 ${e.fork} ${e.sha} && git -C <checkout> checkout -q --detach FETCH_HEAD`);
      console.log(`   $ (cd ${cwd} && DO_NOT_TRACK=1 DISABLE_TELEMETRY=1 ${[...cli, ...cliArgs(`<checkout>/${e.path}`, agents)].join(' ')})`);
      continue;
    }
    try {
      withPinned(e, (src) => {
        const todo = [];
        const conflicts = [];
        for (const a of agents) {
          const target = targetOf(a);
          if (!exists(target)) todo.push(a);
          // a dangling symlink is a conflict, not a free slot
          else if (existsSync(target) && sameTree(src, target)) console.log(`   ${a}: 이미 설치됨 (같은 SHA 내용) — 건너뜀`);
          else conflicts.push([a, target]);
        }
        if (conflicts.length) {
          const where = conflicts.map(([, t]) => t).join(', ');
          const only = conflicts.map(([a]) => a).join(' ');
          throw new Error(`같은 이름의 다른 내용 스킬이 이미 있습니다 — 덮어쓰지 않습니다: ${where}. 먼저 내용을 확인/백업하고 제거(make uninstall ${e.id} AGENTS='${only}' FORCE=1 — 수정한 내용도 삭제됨) 후 재실행하세요`);
        }
        if (todo.length) {
          runCli(cliArgs(src, todo));
          const broken = todo.map(targetOf).filter((t) => !existsSync(t) || !sameTree(src, t));
          if (broken.length) throw new Error(`설치 결과가 고정 SHA 내용과 다릅니다: ${broken.join(', ')}`);
        }
        results.push([e.id, true, todo.length ? `설치: ${todo.join(' ')}` : '이미 설치됨']);
      });
    } catch (err) {
      results.push([e.id, false, err.message]);
    }
  }
  if (dry) return console.log('\n[DRY_RUN] 변경 없음.');
  console.log('\n== 결과');
  for (const [id, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FAIL'}  ${id}: ${msg}`);
  for (const e of pending) console.log(`SKIP  ${e.id}: 검토 대기`);
  const failed = results.filter((r) => !r[1]).length;
  if (failed) fail(`${failed}/${results.length}개 항목 실패`);
}

// make uninstall <ID>: removes one manifest entry's skill folder (pending entries too).
function uninstall() {
  const ids = (args.UNINSTALL_ID ?? '').split(/\s+/).filter(Boolean);
  if (ids.length !== 1) fail('사용법: make uninstall <ID> [AGENTS=...] [FORCE=1] [DRY_RUN=1]  (ID: make list 의 ID 열, 하나만)', 2);
  const e = manifest().find((s) => s.id === ids[0]);
  if (!e) fail(`매니페스트에 없는 id: ${ids[0]} (make list 참고)`, 2);
  // an explicitly empty AGENTS= must not widen a delete to every agent
  if (rest.includes('AGENTS=')) fail('AGENTS 가 비어 있습니다 (전체 제거는 AGENTS 를 빼고 실행)', 2);
  let agents = selectAgents();
  const shared = ['codex', 'opencode'];
  if (agents.some((a) => shared.includes(a))) {
    agents = [...new Set([...agents, ...shared])];
    console.log('참고: codex 와 opencode 는 ~/.agents/skills 를 공유합니다 — 둘 다에서 제거됩니다');
  }
  const dry = flag('DRY_RUN');
  const targetOf = (a) => join(agentSkillsDir(a), e.skill);
  const targets = [...new Set(agents.map(targetOf))];
  const present = targets.filter(exists);
  console.log(`${dry ? '[DRY_RUN] ' : ''}== ${e.id}: ${e.skill}  (에이전트: ${agents.join(' ')})`);
  if (!present.length) return console.log(`설치되지 않음: ${targets.join(', ')}`);

  try {
    if (!dry && !flag('FORCE')) {
      let modified;
      try {
        // a dangling symlink or edited copy counts as modified
        modified = withPinned(e, (src) => present.filter((t) => !existsSync(t) || !sameTree(src, t)));
      } catch (err) {
        throw new Error(`${err.message} — 고정 SHA 기준으로 수정 여부를 확인하지 못했습니다 (직접 수정하지 않은 것이 확실하면 FORCE=1)`);
      }
      if (modified.length) throw new Error(`고정 SHA 내용과 다른 설치본은 삭제하지 않습니다: ${modified.join(', ')} (삭제하려면 FORCE=1)`);
    }

    const kept = [...new Set(AGENTS.filter((a) => !agents.includes(a)).map(targetOf))].filter(exists);
    // Resolve links in the skills directory and in the skill entry itself.
    // For dangling entries, only the directory containing the link can be resolved.
    const location = (path) => existsSync(path) ? realpathSync(path) : join(realpathSync(dirname(path)), e.skill);
    const keptLocations = new Set(kept.map(location));
    const sharedTargets = present.filter((path) => keptLocations.has(location(path)));
    if (sharedTargets.length) {
      throw new Error(`선택하지 않은 에이전트와 설치 경로를 공유합니다: ${sharedTargets.join(', ')} (공유하는 에이전트를 모두 지정하세요)`);
    }
    for (const t of present) console.log(`   ${dry ? '제거 후보' : '삭제 대상'}: ${t}`);
    if (dry) return console.log('\n[DRY_RUN] 내용 비교 생략, 변경 없음.');

    // The CLI drops the skill's ~/.agents/.skill-lock.json entry and may delete an unselected
    // ~/.agents/skills copy, so it runs only when no unselected agent keeps a copy.
    if (kept.length) console.log(`   다른 에이전트 설치본이 남아 있어 CLI lock 항목은 유지: ${kept.join(', ')}`);
    else runCli(['remove', e.skill, '-g', '-a', ...agents, '-y']);
    // removes what the CLI was not asked to, or left because another detected agent still uses it
    for (const t of present) if (exists(t)) removeDir(t);
    const left = present.filter(exists);
    if (left.length) throw new Error(`제거되지 않은 경로: ${left.join(', ')}`);
  } catch (err) {
    console.log(`FAIL  ${e.id}: ${err.message}`);
    fail(`${e.id} 제거 실패`);
  }
  console.log(`OK    ${e.id}: 제거 (${present.join(', ')})`);
}

const commands = { list, status, check, install: () => install(false), 'install-one': () => install(true), uninstall };
if (!commands[cmd]) fail(`사용법: catalog.mjs <${Object.keys(commands).join('|')}> [KEY=VALUE...]`, 2);
commands[cmd]();
