> 개발은 dEitY719/skills (`plugins/design-skills/`)에서 합니다. 이 저장소는 배포용 읽기 전용 미러입니다.

# design-skills

디자인 에이전트 스킬 포크 카탈로그와 멀티 하네스 일괄 설치 도구.

스킬 파일을 복사해 두지 않는 **카탈로그**다. 각 GitHub fork 가 실행 원본이고,
[`skills.json`](skills.json) 매니페스트가 출처와 검토 승인한 fork commit SHA 의 SSOT 다.
설치는 SHA 로 checkout 한 임시 복제본을 고정 버전 CLI(`npx -y skills@1.10.0`)에 넘긴다.
git submodule 은 쓰지 않는다.

## 전제 조건

- Node.js 22+ (`npx` 포함), Git, 네트워크 (GitHub 와 npm registry)
- `make add` 는 GitHub CLI 로그인 필요: `gh auth login`
- 매니페스트의 fork 는 공개 URL 이다. private fork 는 git/gh 인증이 별도로 필요하다.

## 설치

```bash
git clone https://github.com/dEitY719/design-skills && cd design-skills
make list                                                    # 항목과 검토 상태
make status                                                  # 에이전트별 설치 여부 (존재 여부만)
make install DRY_RUN=1                                       # 계획만 표시 (이미 있는 대상은 [이미 있음])
make install                                                 # 승인된 스킬 전부, 네 하네스
make install-one SKILL=taste AGENTS='claude-code codex'      # 한 항목만
make uninstall taste                                         # 한 항목 제거
```

- 설치는 항상 사용자 범위다 (CLI `-g`, 홈 디렉터리에서 실행). 프로젝트 범위 설치는 지원하지 않는다.
  `AGENTS` 기본값은 네 개 전부.
- `review.status=approved` 항목만 설치한다. `pending` 은 SKIP 으로 표시되고, `install-one` 으로 지정하면 실패한다.
- 각 항목마다 fork 를 SHA 로 shallow fetch 하고 `git rev-parse HEAD` 가 매니페스트 SHA 와 같은지 확인한다.
  fetch 실패나 SHA 불일치는 그 항목을 실패시킨다. 최신 branch 로 대체하지 않는다.
- 이미 같은 이름의 스킬이 있으면 내용을 비교한다. 같으면 "이미 설치됨"으로 건너뛰고(재실행 안전),
  다르면 덮어쓰지 않고 실패한다. CLI 자체는 충돌을 감지하지 않고 덮어쓰므로 이 사전 검사가 보호막이다.
- 일부 항목이 실패하면 항목별 OK/FAIL 요약을 출력하고 0 이 아닌 코드로 종료한다.

설치 위치 (skills@1.10.0, 검증 기록: [docs/compatibility.md](docs/compatibility.md)):

| agent | 위치 |
|---|---|
| claude-code | `${CLAUDE_CONFIG_DIR:-~/.claude}/skills/<name>` |
| codex, opencode | `~/.agents/skills/<name>` (공유) |
| hermes-agent | `${HERMES_HOME:-~/.hermes}/skills/<name>` |

모노레포([dEitY719/skills](https://github.com/dEitY719/skills))에서는 별도 clone 없이 루트에서
`make -C plugins/design-skills <target>` 로 실행한다.

## 제거 · 업데이트 · 재현 · 롤백

- **제거**: `make uninstall <ID>` (`<ID>` 는 `make list` 의 ID 열, 한 번에 하나. pending 항목도 가능).
  예: `make uninstall taste` → `design-taste-frontend` 폴더를 선택한 에이전트(기본 네 개)에서 제거한다.
  - 설치본이 고정 SHA 내용과 다르면(직접 수정함) 삭제하지 않고 실패한다. 그래도 지우려면 `FORCE=1`.
  - `DRY_RUN=1` 은 제거 후보만 표시하며 내용 비교는 생략한다. 설치되어 있지 않으면 "설치되지 않음" 으로 끝난다(exit 0).
  - codex 와 opencode 는 `~/.agents/skills` 를 공유하므로 한쪽만 지정해도 둘 다에서 사라진다(출력에 표시).
  - 제거는 `skills@1.10.0 remove -g` 로 해서 CLI 의 `~/.agents/.skill-lock.json` 과 어긋나지 않는다.
    선택하지 않은 에이전트의 설치본이 남는 경우에는 CLI 를 부르지 않고 선택한 폴더만 지워 lock 항목을 유지한다.
    symlink 등으로 같은 설치 경로를 공유하면 해당 에이전트를 모두 지정해야 한다.
  - `FORCE=1` 없는 제거는 비교를 위해 fork 에서 고정 SHA 를 받는다. 오프라인이거나 fork/SHA 가 사라졌으면 실패하고
    파일은 그대로 둔다 — 직접 수정하지 않은 것이 확실할 때만 `FORCE=1`.
  - 매니페스트에서 빠진 항목은 `make uninstall` 대상이 아니다: `npx -y skills@1.10.0 remove <skill-name> -g -y`.
  - 이전 버전의 프로젝트 범위 설치본은 그 프로젝트에서 `npx -y skills@1.10.0 remove <skill-name> -y` 로 정리한다.
  - `FORCE=1` 은 make 명령줄에 줄 때만 유효하다 (환경 변수는 무시).
- **업데이트**: [docs/review.md](docs/review.md) 절차로 새 SHA 를 검토해 `skills.json` 에 반영한다.
  사용자는 새 `skills.json` 을 받기 **전에** `make uninstall <ID>` → 받은 뒤 `make install`.
  이미 받았다면 기존 설치본이 새 SHA 와 달라 `make uninstall <ID> FORCE=1` 이 필요하다 (직접 수정한 내용도 삭제).
  제거하지 않으면 내용이 달라 충돌로 실패한다(의도된 동작).
- **재현**: 다른 checkout/머신에서 같은 `skills.json` 커밋으로 `make install` 을 실행한다. 설치 내용은 SHA 로 결정된다.
  CLI 의 `~/.agents/.skill-lock.json` 은 임시 checkout 경로를 출처로 기록하므로
  `npx skills update` 로는 복원되지 않는다. 복원 경로는 `make install` 이다.
- **롤백**: `make uninstall <ID>` → `skills.json` 을 이전 SHA 커밋으로 되돌린다 (`git revert <commit>` 또는
  `git checkout <old-commit> -- skills.json`) → `make install`.

## 새 스킬 저장소 추가 (`make add`)

미리보기 → 선택 → 적용 → 검토 → 설치:

```bash
make add REPO=https://github.com/OWNER/xxx-design.git                         # 1. 읽기 전용 미리보기
make add REPO=https://github.com/OWNER/xxx-design.git SKILL=xxx-design APPLY=1 # 2-3. 선택 + 적용
# 4. docs/review.md 로 검토 후 skills.json 의 review.status 를 approved 로 바꿔 커밋
make install-one SKILL=xxx-design                                              # 5. 설치
```

- 미리보기: upstream 메타데이터, 기본 브랜치 HEAD SHA, 라이선스, 발견된 `SKILL.md` 이름/경로,
  예상(또는 기존) fork URL, 기존 등록 여부. 같은 이름의 저장소가 이 upstream 의 fork 가 아니면 `APPLY=1` 이 중단된다고 표시한다.
  clone 은 hook 을 끄고 받기만 하며 저장소 코드나 설치 스크립트를 실행하지 않는다.
- `APPLY=1` 만 외부 변경을 만든다: upstream 을 parent 로 하는 기존 fork 를 재사용하고, 없으면 `gh repo fork --clone=false` 로 만든다(GitHub 에 남는 부작용).
  같은 이름의 다른 저장소, 다른 upstream 의 fork, 인증/네트워크 오류는 설명하고 중단한다.
  `APPLY=1` 은 make 명령줄에 직접 줄 때만 유효하다(셸 환경 변수 `APPLY` 는 무시). `DRY_RUN=1` 과 함께 주면 거부한다.
  fork 의 기본 브랜치가 고정 SHA 를 포함하지 않으면(오래된 fork) 등록하지 않고 `gh repo sync <fork>` 후 재실행을 안내한다.
  `gh` 호출은 상속된 `GH_HOST` 와 무관하게 항상 github.com 으로 고정된다.
- 스킬이 여러 개면 비대화형 실행에서 `SKILL=<정확한 이름>` 이 필수다(터미널이면 선택 프롬프트).
- 새 항목은 `review.status=pending`, 호환성 `unverified` 로 기록된다. 승인 전에는 설치되지 않는다.
- 같은 upstream+skill 재등록은 기존 항목만 보여준다. id 또는 skill name 충돌은 중단한다(id 만 겹치면 `ID=<새 id>`).
- 라이선스(GitHub 메타데이터 + LICENSE 파일)나 `SKILL.md` 를 확인할 수 없으면 등록하지 않는다.
- 매니페스트는 전체 검증 후 임시 파일 + rename 으로 원자적으로 기록한다.

실패 복구: fork 생성 뒤 등록이 실패해도 fork 는 지우지 않는다. 원인(예: fork 브랜치에 SHA 없음 → `gh repo sync <fork>`)을
해결하고 출력된 명령으로 재실행하면 기존 fork 를 재사용한다. 기존 매니페스트는 실패 시 바뀌지 않는다.

## 출처와 라이선스

| id | skill | upstream | fork | SHA | 라이선스 |
|---|---|---|---|---|---|
| taste | design-taste-frontend | [Leonxlnx/taste-skill](https://github.com/Leonxlnx/taste-skill) | [dEitY719/taste-skill](https://github.com/dEitY719/taste-skill) | `952435f` | MIT (© 2026 Leonxlnx) |
| baseline-ui | baseline-ui | [ibelick/skills](https://github.com/ibelick/skills) | [dEitY719/ibelick-skills](https://github.com/dEitY719/ibelick-skills) | `d6b14c3` | MIT (© 2026 Julien Thibeaut) |
| interface-design | interface-design | [Dammyjay93/interface-design](https://github.com/Dammyjay93/interface-design) | [dEitY719/interface-design](https://github.com/dEitY719/interface-design) | `2f9be32` | MIT (© 2026 Damola Akinleye) |
| better-interface | better-interface | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-accessibility | better-accessibility | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-colors | better-colors | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-layout | better-layout | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-motion | better-motion | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-typography | better-typography | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-ui | better-ui | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| better-writing | better-writing | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |
| interface-review | interface-review | [jakubkrehel/skills](https://github.com/jakubkrehel/skills) | [dEitY719/jakubkrehel-skills](https://github.com/dEitY719/jakubkrehel-skills) | `2c72762` | MIT (© 2026 Jakub Krehel) |

스킬 내용의 저작권은 각 원저작자에게 있다. 이 저장소는 스킬 파일을 포함하지 않는다.
baseline-ui 는 ibelick/ui-skills 에서 ibelick/skills 로 이동했다 (ui-skills commit 96aadb4).

**jakubkrehel/skills 의 9개는 서로 위임하는 한 묶음이다.** 묶음 설치 명령은 없으니 `make install` 로 전부 설치하거나 `make install-one` 을 9번 실행한다.
일부만 설치하면:

- `better-interface` 는 나머지 `better-*` 7개를 불러 종합 리뷰한다. 없는 스킬의 영역은 `Not reviewed` 로 빠진다.
- `interface-review`(diff·PR 리뷰)는 `better-interface` 가 없으면 범위만 보고하고 중단한다.
- 개별 `better-*` 는 단독으로 동작하지만 인접 영역을 다른 스킬에 맡긴다.

SHA 를 갱신할 때도 9개를 함께 올린다. upstream 의 나머지 8개 스킬은 등록하지 않았다.

## 하네스별 사용법과 제한

설치 CLI 는 네 하네스(claude-code, codex, opencode, hermes-agent)의 설치 경로를 지원하지만,
각 스킬이 그 하네스에서 실제로 잘 동작하는지는 보장하지 않는다. 하네스 실행 호환성은 전부 **미검증**이다.

- 공통: 설치 후 하네스를 재시작하면 스킬이 로드된다. 이름(`design-taste-frontend` 등)으로 호출하거나 설명에 맞는 작업을 요청한다.
- Claude 전용 의존성 (해당 SHA 스캔 결과, 실제 확인 전 미검증):
  - taste: `SKILL.md` frontmatter 의 `hooks.Stop` 이 `node scripts/gate.mjs --hook claude` 를 실행한다(Claude Code 전용).
    다른 하네스에서는 자동 게이트가 돌지 않으니 `node <skill>/scripts/gate.mjs` 를 직접 실행해야 한다. Node 22+, Chrome/Edge/Chromium 필요.
  - interface-design: `/interface-design:design-review`, `/interface-design:design-deslop` 명령은 저장소의 플러그인 명령이라 설치되지 않는다. 스킬은 동등 작업을 인라인으로 하라고 안내한다.
  - baseline-ui: 명령·훅·스크립트 의존성 없음.
  - jakubkrehel 묶음 9개: 훅·스크립트 없음. `interface-review` 는 git 이, PR 리뷰에는 `gh` 도 필요하다.
- `interface-review` 는 직접 호출 전용이지만 하네스마다 적용이 다르다 (실행은 미검증):
  - claude-code 는 `SKILL.md` 의 `disable-model-invocation`, codex 는 `agents/openai.yaml` 의 `allow_implicit_invocation: false` 를 따른다.
  - opencode 2.4.2 는 `disable-model-invocation` 을 읽는다. 이를 읽지 않는 버전에서는 자동 호출될 수 있다.
  - hermes-agent(a6a705983d7)는 두 설정을 모두 처리하지 않아 자동 호출될 수 있다. 읽기 전용 리뷰 스킬이다.
- jakubkrehel 묶음은 `baseline-ui`, `interface-design` 과 영역이 겹쳐 자동 호출이 경합할 수 있다. 원하는 스킬을 이름으로 호출하면 된다.
- 항목별 상세는 `skills.json` 의 `compat`, 설치 검증 기록은 [docs/compatibility.md](docs/compatibility.md).
- 비교 기록 양식: [docs/comparison-template.md](docs/comparison-template.md).

## 개발

```bash
make test                 # = npm test, 오프라인 (가짜 gh / skills CLI, 로컬 bare git repo)
E2E=1 npm test            # 실제 skills@1.10.0 + 실제 fork, 격리 HOME (설치 + 제거)
make check                # 네트워크: 각 SHA 의 SKILL.md/LICENSE 확인
```

테스트용 주입: `DESIGN_SKILLS_MANIFEST`, `DESIGN_SKILLS_GIT`, `DESIGN_SKILLS_GH`, `DESIGN_SKILLS_CLI`.
CI 는 오프라인 테스트와 매니페스트 형식 검사만 한다. fork 갱신이나 스킬 설치는 하지 않는다.
