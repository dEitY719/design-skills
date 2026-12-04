#!/usr/bin/env node
// list | install | install-one | check — driven by the manifest (skills.json).
import { existsSync, lstatSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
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

function list() {
  const rows = manifest().map((e) => [e.id, e.skill, e.review.status, e.sha.slice(0, 12), e.license, e.fork]);
  rows.unshift(['ID', 'SKILL', 'REVIEW', 'SHA', 'LICENSE', 'FORK']);
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  for (const r of rows) console.log(r.map((c, i) => c.padEnd(w[i])).join('  ').trimEnd());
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

function install(one) {
  const skills = manifest();
  const scope = args.SCOPE ?? 'project';
  if (!['project', 'global'].includes(scope)) fail(`SCOPE 는 project|global 이어야 합니다: ${scope}`, 2);
  const agents = [...new Set((args.AGENTS ?? AGENTS.join(' ')).split(/[\s,]+/).filter(Boolean))];
  const unknown = agents.filter((a) => !AGENTS.includes(a));
  if (unknown.length || !agents.length) fail(`AGENTS 는 ${AGENTS.join(' ')} 중에서 고릅니다: ${unknown.join(' ') || '(비어 있음)'}`, 2);
  let cwd = homedir();
  if (scope === 'project') {
    cwd = args.TARGET_DIR;
    if (!cwd) fail('SCOPE=project 는 TARGET_DIR=<대상 프로젝트 절대 경로> 가 필요합니다 (사용자 범위는 SCOPE=global 명시)', 2);
    if (!isAbsolute(cwd)) fail(`TARGET_DIR 는 절대 경로여야 합니다: ${cwd}`, 2);
    if (!existsSync(cwd) || !statSync(cwd).isDirectory()) fail(`TARGET_DIR 디렉터리가 없습니다: ${cwd}`, 2);
  }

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

  const dry = Boolean(args.DRY_RUN && args.DRY_RUN !== '0');
  const cli = command('CLI');
  const cliEnv = { ...process.env, DO_NOT_TRACK: '1', DISABLE_TELEMETRY: '1' };
  const where = scope === 'project' ? `TARGET_DIR=${cwd}` : `SCOPE=global (HOME=${cwd})`;
  console.log(`${dry ? '[DRY_RUN] ' : ''}설치 대상: ${where}`);
  console.log(`에이전트: ${agents.join(' ')}`);
  for (const e of pending) console.log(`SKIP  ${e.id}: review.status=${e.review.status} (승인 전 설치 제외)`);

  const results = [];
  for (const e of selected) {
    const cliArgs = (src, as) => ['add', src, '--skill', e.skill, '-a', ...as, ...(scope === 'global' ? ['-g'] : []), '-y', '--copy'];
    console.log(`\n== ${e.id}: ${e.skill}\n   fork ${e.fork} @ ${e.sha} (path ${e.path})`);
    for (const a of agents) console.log(`   ${a} -> ${join(agentSkillsDir(a, scope, cwd), e.skill)}`);
    if (dry) {
      console.log(`   $ git init -q <checkout> && git -C <checkout> -c core.hooksPath=/dev/null fetch -q --depth 1 ${e.fork} ${e.sha} && git -C <checkout> checkout -q --detach FETCH_HEAD`);
      console.log(`   $ (cd ${cwd} && DO_NOT_TRACK=1 DISABLE_TELEMETRY=1 ${[...cli, ...cliArgs(`<checkout>/${e.path}`, agents)].join(' ')})`);
      continue;
    }
    const dir = tempDir();
    try {
      checkoutAt(e.fork, e.sha, dir);
      const src = verifySkill(dir, e);
      removeDir(join(dir, '.git')); // HEAD already verified; keeps git metadata out of root-level skills
      const todo = [];
      const conflicts = [];
      for (const a of agents) {
        const target = join(agentSkillsDir(a, scope, cwd), e.skill);
        if (!lstatSync(target, { throwIfNoEntry: false })) todo.push(a);
        // a dangling symlink is a conflict, not a free slot
        else if (existsSync(target) && sameTree(src, target)) console.log(`   ${a}: 이미 설치됨 (같은 SHA 내용) — 건너뜀`);
        else conflicts.push(target);
      }
      if (conflicts.length) {
        throw new Error(`같은 이름의 다른 내용 스킬이 이미 있습니다 — 덮어쓰지 않습니다: ${conflicts.join(', ')}. 제거(npx skills remove) 후 재실행하세요`);
      }
      if (todo.length) {
        const r = run(cli, cliArgs(src, todo), { cwd, env: cliEnv, stdio: 'inherit' });
        if (r.code !== 0) throw new Error(`skills CLI 실패 (exit ${r.code}): ${r.stderr.trim()}`);
        const broken = todo.map((a) => join(agentSkillsDir(a, scope, cwd), e.skill)).filter((t) => !existsSync(t) || !sameTree(src, t));
        if (broken.length) throw new Error(`설치 결과가 고정 SHA 내용과 다릅니다: ${broken.join(', ')}`);
      }
      results.push([e.id, true, todo.length ? `설치: ${todo.join(' ')}` : '이미 설치됨']);
    } catch (err) {
      results.push([e.id, false, err.message]);
    } finally {
      removeDir(dir);
    }
  }
  if (dry) return console.log('\n[DRY_RUN] 변경 없음.');
  console.log('\n== 결과');
  for (const [id, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FAIL'}  ${id}: ${msg}`);
  for (const e of pending) console.log(`SKIP  ${e.id}: 검토 대기`);
  const failed = results.filter((r) => !r[1]).length;
  if (failed) fail(`${failed}/${results.length}개 항목 실패`);
}

const commands = { list, check, install: () => install(false), 'install-one': () => install(true) };
if (!commands[cmd]) fail(`사용법: catalog.mjs <${Object.keys(commands).join('|')}> [KEY=VALUE...]`, 2);
commands[cmd]();
