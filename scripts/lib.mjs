// Shared helpers: manifest, argument parsing, external commands, git checkout at a pinned SHA.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, isAbsolute, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const AGENTS = ['claude-code', 'codex', 'opencode', 'hermes-agent'];
export const CLI_PIN = 'skills@1.10.0';
export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const SHA_RE = /^[0-9a-f]{40}$/;
export const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;
const COMPAT = ['unverified', 'ok', 'fail'];

export const manifestPath = () => process.env.DESIGN_SKILLS_MANIFEST || join(ROOT, 'skills.json');

// KEY=VALUE arguments (what the Makefile passes); empty values count as unset.
export function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const i = a.indexOf('=');
    if (i > 0 && a.slice(i + 1) !== '') out[a.slice(0, i)] = a.slice(i + 1);
    else if (i < 0) (out._ ??= []).push(a);
  }
  return out;
}

// External commands are injectable for tests: DESIGN_SKILLS_GIT / _GH / _CLI.
// shortcut: split on whitespace, so the override command path must not contain spaces.
export function command(name) {
  const defaults = { GIT: 'git', GH: 'gh', CLI: `npx -y ${CLI_PIN}` };
  return (process.env[`DESIGN_SKILLS_${name}`] || defaults[name]).trim().split(/\s+/);
}

export function run(cmd, args, opts = {}) {
  const [bin, ...pre] = cmd;
  const r = spawnSync(bin, [...pre, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
  return { code: r.error ? 127 : r.status, stdout: r.stdout ?? '', stderr: r.error ? String(r.error.message) : (r.stderr ?? '') };
}

export function loadManifest(file = manifestPath()) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function validateManifest(data) {
  const errors = [];
  if (!data || !Array.isArray(data.skills)) return ['manifest: "skills" 배열이 없습니다'];
  const seenId = new Map();
  const seenSkill = new Map();
  data.skills.forEach((e, i) => {
    const at = `skills[${i}]${e?.id ? ` (${e.id})` : ''}`;
    const bad = (msg) => errors.push(`${at}: ${msg}`);
    if (!e || typeof e !== 'object') return bad('객체가 아닙니다');
    for (const k of ['id', 'skill', 'upstream', 'fork', 'branch', 'sha', 'path', 'license']) {
      if (typeof e[k] !== 'string' || !e[k].trim()) bad(`필수 필드 누락: ${k}`);
    }
    if (e.id && !NAME_RE.test(e.id)) bad(`id 형식 오류: ${e.id}`);
    if (e.skill && !NAME_RE.test(e.skill)) bad(`skill 형식 오류: ${e.skill}`);
    if (e.sha && !SHA_RE.test(e.sha)) bad(`sha 는 40자리 소문자 hex 여야 합니다: ${e.sha}`);
    for (const k of ['upstream', 'fork']) if (e[k] && !/^(https|file):\/\//.test(e[k])) bad(`${k} URL 은 https:// 여야 합니다: ${e[k]}`);
    if (typeof e.path === 'string' && (isAbsolute(e.path) || normalize(e.path).startsWith('..'))) bad(`path 는 저장소 내부 상대 경로여야 합니다: ${e.path}`);
    if (!['approved', 'pending'].includes(e.review?.status)) bad('review.status 는 approved|pending 이어야 합니다');
    if (e.review?.status === 'approved' && !e.review.reviewed_at) bad('approved 항목은 review.reviewed_at 이 필요합니다');
    for (const a of AGENTS) if (!COMPAT.includes(e.compat?.[a]?.status)) bad(`compat.${a}.status 는 ${COMPAT.join('|')} 이어야 합니다`);
    if (typeof e.comparison?.status !== 'string') bad('comparison.status 가 필요합니다');
    for (const [key, seen] of [['id', seenId], ['skill', seenSkill]]) {
      if (!e[key]) continue;
      if (seen.has(e[key])) bad(`${key} 중복: "${e[key]}" (${seen.get(e[key])} 와 충돌)`);
      else seen.set(e[key], at);
    }
  });
  return errors;
}

// Validate then write via temp file + rename so a failed write never leaves a half manifest.
export function writeManifestAtomic(file, data) {
  const errors = validateManifest(data);
  if (errors.length) throw new Error(`새 매니페스트 검증 실패:\n  ${errors.join('\n  ')}`);
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, file);
}

export const tempDir = () => mkdtempSync(join(tmpdir(), 'design-skills-'));
export const removeDir = (d) => rmSync(d, { recursive: true, force: true });

// Fetch exactly one commit into dir (hooks disabled, nothing executed) and verify HEAD == sha.
export function checkoutAt(url, sha, dir) {
  const git = command('GIT');
  const hooksOff = ['-C', dir, '-c', 'core.hooksPath=/dev/null'];
  const steps = [
    ['git init', ['init', '-q', dir]],
    [`git fetch ${url} ${sha}`, [...hooksOff, 'fetch', '-q', '--depth', '1', url, sha]],
    ['git checkout', [...hooksOff, 'checkout', '-q', '--detach', 'FETCH_HEAD']],
  ];
  for (const [label, args] of steps) {
    // No terminal prompt: a missing/private repo must fail the item, not hang on a username question.
    const r = run(git, args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    if (r.code !== 0) throw new Error(`${label} 실패: ${(r.stderr || r.stdout).trim()}`);
  }
  const head = run(git, ['-C', dir, 'rev-parse', 'HEAD']).stdout.trim();
  if (head !== sha) throw new Error(`checkout SHA 불일치: 기대 ${sha}, 실제 ${head}`);
}

export function skillName(skillMd) {
  const fm = readFileSync(skillMd, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return fm?.[1].match(/^name:[ \t]*["']?([^"'\r\n]+?)["']?[ \t\r]*$/m)?.[1] ?? null;
}

export function findLicense(...dirs) {
  for (const d of dirs) {
    const f = existsSync(d) && readdirSync(d).find((n) => /^(LICEN[CS]E|COPYING)(\.|$)/i.test(n));
    if (f) return join(d, f);
  }
  return null;
}

// Checks that checkout/<path>/SKILL.md exists, its name matches, and a LICENSE file exists.
export function verifySkill(checkout, entry) {
  const dir = join(checkout, entry.path);
  const md = join(dir, 'SKILL.md');
  if (!existsSync(md)) throw new Error(`SKILL.md 없음: ${entry.path}/SKILL.md`);
  const name = skillName(md);
  if (name !== entry.skill) throw new Error(`SKILL.md name 불일치: 기대 "${entry.skill}", 실제 "${name}"`);
  if (!findLicense(checkout, dir)) throw new Error('LICENSE 파일 없음');
  return dir;
}

// Where skills@1.10.0 puts a skill for each agent (verified; see docs/compatibility.md).
export function agentSkillsDir(agent, scope, targetDir) {
  if (scope === 'project') return join(targetDir, { 'claude-code': '.claude', 'hermes-agent': '.hermes' }[agent] ?? '.agents', 'skills');
  const home = homedir();
  if (agent === 'claude-code') return join(process.env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude'), 'skills');
  if (agent === 'hermes-agent') return join(process.env.HERMES_HOME?.trim() || join(home, '.hermes'), 'skills');
  return join(home, '.agents', 'skills');
}

function files(dir, base = dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === '.git' && dir === base) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, base, out);
    else out.push(p.slice(base.length + 1));
  }
  return out;
}

export function sameTree(a, b) {
  const fa = files(a).sort();
  const fb = files(b).sort();
  return fa.length === fb.length && fa.every((f, i) => f === fb[i] && readFileSync(join(a, f)).equals(readFileSync(join(b, f))));
}
