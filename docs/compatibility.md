# 설치 · 호환성 검증 기록

## CLI: skills@1.10.0 (고정)

`npx -y skills@1.10.0` 로 확인한 동작 (2026-12-04):

> 이후 이 도구는 사용자 범위(`-g`) 설치만 지원한다. 아래의 project / `SCOPE=global` 기록은 당시 명령 그대로다.

- `add <로컬 경로> --skill <name> -a claude-code codex opencode hermes-agent -y --copy` 로 로컬 checkout 에서 설치된다.
  `--copy` 를 항상 써서 설치본이 임시 checkout 을 가리키지 않게 한다. 설치본은 원본 디렉터리와 바이트 단위로 같다.
- `add <경로> --list` 는 설치 없이 스킬 목록만 보여준다.
- 원격 소스의 `#<ref>` (commit SHA 포함) 를 지원한다 (`cloneRepo` 가 branch 로 실패하면 SHA fetch 로 재시도).
  그래도 이 도구는 SHA 로 직접 checkout 하고 `git rev-parse HEAD` 를 확인한 로컬 경로를 넘긴다.
  설치 전에 HEAD 를 확인하고 결과를 원본과 비교하기 위해서다.
- 같은 스킬을 다시 `add` 하면 내용이 달라도 exit 0 으로 덮어쓴다 (충돌 감지 없음).
  → 설치기가 대상 디렉터리를 미리 비교한다 (같으면 건너뜀, 다르면 실패).
- 프로젝트 설치는 `TARGET_DIR/skills-lock.json` 에 `sourceType: "local"`, `source: <임시 checkout 상대 경로>` 를 쓴다.
  임시 디렉터리가 사라지면 `npx skills install` 로 복원할 수 없다. 재현 경로는 매니페스트 SHA 기반 `make install`.
  global 설치는 `~/.agents/.skill-lock.json` 에 기록한다.
- `remove <name> -g -a <agents...> -y` (E2E, 격리 HOME, 2026-12-04): 지정 에이전트의 global 폴더와 `~/.agents/.skill-lock.json` 항목을 지운다.
  다른 감지된 에이전트가 같은 이름의 설치본을 가지면 공유 디렉터리와 lock 항목을 남긴다(`isStillUsed`).
  → `make uninstall` 은 선택하지 않은 에이전트의 설치본이 남을 때 CLI 를 부르지 않고 선택한 폴더만 지운다.
- 텔레메트리 끄기: 설치기는 CLI 에 `DO_NOT_TRACK=1 DISABLE_TELEMETRY=1` 을 넘긴다.
- global 경로는 환경 변수를 따른다: claude-code 는 `CLAUDE_CONFIG_DIR`(없으면 `~/.claude`), hermes-agent 는 `HERMES_HOME`(없으면 `~/.hermes`).
  codex·opencode 는 `CODEX_HOME` 과 무관하게 `~/.agents/skills`. `CLAUDE_CONFIG_DIR` 을 쓰는 환경에서 global 설치는 그 디렉터리로 간다.

| agent | project | global |
|---|---|---|
| claude-code | `.claude/skills/<name>` | `${CLAUDE_CONFIG_DIR:-~/.claude}/skills/<name>` |
| codex | `.agents/skills/<name>` | `~/.agents/skills/<name>` |
| opencode | `.agents/skills/<name>` | `~/.agents/skills/<name>` |
| hermes-agent | `.hermes/skills/<name>` | `${HERMES_HOME:-~/.hermes}/skills/<name>` |

## 실제 설치 e2e (2026-12-04)

환경: Node v24.22.3, git 2.43.0, Linux (WSL2), skills@1.10.0. 명령: `E2E=1 npm test` (`test/e2e.test.mjs`).
임시 프로젝트 + 격리 HOME (`CLAUDE_CONFIG_DIR`/`HERMES_HOME`/`CODEX_HOME` 해제).

| id | skill | fork SHA | 원본 경로 | 파일 수 | 결과 |
|---|---|---|---|---|---|
| taste | design-taste-frontend | `952435f63acece7d2fcb4b4d3c1786c1c43603e0` | `skills/taste-skill` | 1631 (약 40MB: references, scripts, assets, library) | 통과 |
| baseline-ui | baseline-ui | `d6b14c379c5b5450d2a2584e27ee722a799d30fb` | `skills/baseline-ui` | 1 | 통과 |
| interface-design | interface-design | `2f9be3206855bcb2d1d0af262c8bae25cba6658d` | `.claude/skills/interface-design` | 2 (`agents/openai.yaml` 포함) | 통과 |

확인 내용:
- project: 세 스킬 × 네 agent → `.claude/skills`, `.agents/skills`, `.hermes/skills` 아래 설치. 각 디렉터리가 해당 SHA 의 원본 디렉터리와 파일·내용까지 동일.
  `skills-lock.json` 은 세 항목 모두 `sourceType: "local"`.
- 재실행: CLI 호출 없이 12건 모두 "이미 설치됨 (같은 SHA 내용)", exit 0.
- global (`install-one SCOPE=global SKILL=baseline-ui`): 격리 HOME 의 `.claude/skills`, `.agents/skills`, `.hermes/skills` 에 설치, `~/.agents/.skill-lock.json` 생성, 프로젝트 디렉터리는 변경 없음.

## jakubkrehel 묶음 설치 (2026-12-22)

fork `dEitY719/jakubkrehel-skills`, SHA `2c72762dbc0c87b787ee4ec3e8c9de2579e57c5a` (9개 공통). 환경: Node v24.23.0, git 2.43.0, Linux (WSL2), skills@1.10.0.
명령: 임시 디렉터리를 `HOME` 으로 두고 `CLAUDE_CONFIG_DIR`/`HERMES_HOME`/`CODEX_HOME`/`XDG_CONFIG_HOME` 을 해제한 뒤 `make install-one SKILL=<id>` 9회.

| id (= skill) | 원본 경로 | 파일 수 | 결과 |
|---|---|---|---|
| better-interface | `skills/better-interface` | 3 | 통과 |
| better-accessibility | `skills/better-accessibility` | 9 | 통과 |
| better-colors | `skills/better-colors` | 9 | 통과 |
| better-layout | `skills/better-layout` | 5 | 통과 |
| better-motion | `skills/better-motion` | 10 | 통과 |
| better-typography | `skills/better-typography` | 9 | 통과 |
| better-ui | `skills/better-ui` | 5 | 통과 |
| better-writing | `skills/better-writing` | 4 | 통과 |
| interface-review | `skills/interface-review` | 4 | 통과 |

- 9회 모두 exit 0. `.claude/skills`, `.agents/skills`, `.hermes/skills` 의 설치본 27개가 해당 SHA 의 원본 디렉터리와 같다 (`diff -r`).
- 등록 항목 12개 전체는 `E2E=1 npm test` 로 설치·재실행을 확인했다 (57개 테스트 통과).

`interface-review` 의 직접 호출 전용 설정은 설치 결과가 아니라 하네스 코드로 확인했다 (실행은 미검증):

| agent | 확인한 버전 | 결과 |
|---|---|---|
| opencode | 2.4.2 (설치된 번들) | `disable-model-invocation: true` 를 `autoinvoke=false` 로 읽고, 모델에 주는 스킬 목록에서 뺀다 |
| hermes-agent | a6a705983d7 (소스) | `disable-model-invocation`, `allow_implicit_invocation` 을 처리하는 코드가 없다. 자동 호출될 수 있다 |

## 하네스 실제 실행: 미검증

네 하네스 모두 스킬 로드·실행은 확인하지 않았다. 설치 경로 확인과 실제 실행은 별개다.
사유: 각 하네스를 격리 환경에서 실행해 스킬 로드와 결과물을 비교하려면 하네스별 인증·모델 설정과
수동 판단이 필요하다 ([comparison-template.md](comparison-template.md) 로 기록). 확인하면 `skills.json` 의 `compat.<agent>.status` 를 `ok`/`fail` 로 바꾼다.
알려진 Claude 전용 의존성은 `skills.json` 의 `compat.*.note` 와 README 에 있다.
