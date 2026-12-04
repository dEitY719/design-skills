// Test fixtures: local bare git repos, isolated HOME, fake gh / skills CLI.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AGENTS, ROOT } from '../scripts/lib.mjs';

// Fixtures use file:// repos; the real manifest only accepts https://.
process.env.DESIGN_SKILLS_ALLOW_FILE_URL = '1';

export { ROOT };
const FAKES = join(ROOT, 'test', 'fakes');

const created = [];
process.on('exit', () => created.forEach((d) => rmSync(d, { recursive: true, force: true })));
export const tmp = (p = 'ds-test-') => {
  const d = mkdtempSync(join(tmpdir(), p));
  created.push(d);
  return d;
};

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, env: gitEnv, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

// files: { 'skills/x/SKILL.md': '...', LICENSE: 'MIT' } -> { url: file://bare, sha }
export function makeRepo(files) {
  const dir = tmp('ds-repo-');
  const work = join(dir, 'work');
  mkdirSync(work);
  git(work, 'init', '-q', '-b', 'main');
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(work, p)), { recursive: true });
    writeFileSync(join(work, p), c);
  }
  git(work, 'add', '-A');
  git(work, 'commit', '-qm', 'init');
  const sha = git(work, 'rev-parse', 'HEAD');
  git(dir, 'clone', '-q', '--bare', work, 'repo.git');
  return { url: `file://${join(dir, 'repo.git')}`, sha };
}

export const skillMd = (name) => `---\nname: ${name}\ndescription: test skill ${name}\n---\n\n# ${name}\n`;

export function entry(over = {}) {
  return {
    id: 'one', skill: 'one-skill', upstream: 'https://github.com/up/one', fork: 'file:///nonexistent',
    branch: 'main', sha: 'a'.repeat(40), path: 'skills/one', license: 'MIT',
    review: { status: 'approved', reviewed_at: '2026-12-04', notes: '' },
    compat: Object.fromEntries(AGENTS.map((a) => [a, { status: 'unverified', note: '' }])),
    comparison: { status: 'pending' },
    ...over,
  };
}

// A fork fixture holding one skill; returns a ready manifest entry.
export function skillRepo(id, skill, over = {}) {
  const r = makeRepo({ [`skills/${skill}/SKILL.md`]: skillMd(skill), [`skills/${skill}/ref/a.md`]: 'resource', LICENSE: 'MIT' });
  return entry({ id, skill, fork: r.url, sha: r.sha, path: `skills/${skill}`, ...over });
}

// Isolated sandbox: HOME, manifest file, CLI log, gh state.
export function sandbox(skills = [], ghState = null) {
  const dir = tmp();
  const s = {
    dir,
    home: join(dir, 'home'),
    project: join(dir, 'project'),
    manifest: join(dir, 'skills.json'),
    cliLog: join(dir, 'cli.log'),
    ghState: join(dir, 'gh.json'),
  };
  mkdirSync(s.home);
  mkdirSync(s.project);
  writeFileSync(s.manifest, JSON.stringify({ skills }, null, 2) + '\n');
  if (ghState) writeFileSync(s.ghState, JSON.stringify(ghState));
  const env = { ...gitEnv };
  for (const k of ['CLAUDE_CONFIG_DIR', 'HERMES_HOME', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'GH_TOKEN', 'GITHUB_TOKEN']) delete env[k];
  s.env = {
    ...env,
    HOME: s.home,
    DESIGN_SKILLS_MANIFEST: s.manifest,
    DESIGN_SKILLS_CLI: `node ${join(FAKES, 'skills.mjs')}`,
    DESIGN_SKILLS_GH: `node ${join(FAKES, 'gh.mjs')}`,
    FAKE_SKILLS_LOG: s.cliLog,
    FAKE_GH_STATE: s.ghState,
    DESIGN_SKILLS_ALLOW_FILE_URL: '1',
  };
  s.run = (script, ...args) => {
    const r = spawnSync('node', [join(ROOT, 'scripts', script), ...args], { env: s.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  s.cliCalls = () => { try { return readFileSync(s.cliLog, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
  s.readManifest = () => readFileSync(s.manifest, 'utf8');
  s.gh = () => JSON.parse(readFileSync(s.ghState, 'utf8'));
  return s;
}
