# Thin entry point: all logic lives in scripts/*.mjs (Node.js, no npm dependencies).
NODE ?= node
AGENTS ?= claude-code codex opencode hermes-agent

# q = one KEY='value' shell word from the raw (unexpanded) variable text: no make or shell
# expansion of $, backticks or quotes inside user-supplied values.
q = $(1)='$(subst ','\'',$(value $(1)))'
# APPLY (and DRY_RUN for add) count only when typed on the make command line, never from the environment.
cmdline = $(if $(filter command line,$(origin $(1))),$(call q,$(1)),$(1)=)

# TARGET_DIR/SCOPE are passed (command line or environment) only so that an old project install is rejected.
INSTALL_ARGS = $(call q,AGENTS) $(call q,SKILL) $(call q,DRY_RUN) $(call q,TARGET_DIR) $(call q,SCOPE)

# make uninstall <ID>: the words after "uninstall" are its argument, never make targets
# (even an ID named list or test), so the other rules are not defined in that case.
ifeq (uninstall,$(firstword $(MAKECMDGOALS)))
UNINSTALL_ID := $(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS))

uninstall:
	@$(NODE) scripts/catalog.mjs uninstall $(call q,UNINSTALL_ID) $(call q,AGENTS) $(call cmdline,FORCE) $(call q,DRY_RUN)

# explicit phony no-op targets: a match-anything %: rule skips IDs with a known suffix (x.sh, x.c)
.PHONY: uninstall $(UNINSTALL_ID)
$(filter-out uninstall,$(UNINSTALL_ID)):
	@:
else
.PHONY: help list status install install-one uninstall check check-offline add test

define HELP
design-skills — 디자인 스킬 fork 카탈로그 (skills.json) 와 멀티 하네스 설치

전제: Node.js 22+, Git, 네트워크. make add 는 GitHub CLI(gh auth login) 필요.

  make list                          매니페스트 항목 (id, skill, 검토 상태, SHA, fork)
  make status [AGENTS=...]           에이전트별 설치 여부 (오프라인, 존재 여부만)
  make install                       승인(approved) 항목 전부 사용자 범위에 설치 (pending 은 SKIP)
  make install-one SKILL=<id>        한 항목만 설치
  make uninstall <id>                한 항목 제거 (고정 SHA 와 다른 설치본은 FORCE=1 일 때만)
  make check                         매니페스트 검증 + 각 SHA 의 SKILL.md/LICENSE 확인 (네트워크)
  make check-offline                 매니페스트 형식/중복/SHA 형식만 확인
  make add REPO=<github url>         새 스킬 저장소 미리보기 (읽기 전용)
  make add REPO=<url> SKILL=<name> APPLY=1   fork 생성/재사용 + pending 항목 등록
  make test                          오프라인 테스트 (E2E=1 이면 실제 CLI e2e 포함)

변수:
  AGENTS      claude-code codex opencode hermes-agent 중 선택 (기본: 네 개 전부)
              codex 와 opencode 는 ~/.agents/skills 를 공유 (uninstall 은 둘 다에서 제거)
  SKILL       install-one: 매니페스트 id / add: 정확한 skill name
  DRY_RUN=1   대상 경로(이미 있으면 [이미 있음] 표시), fork/SHA/skill, 에이전트, 실행할 명령 표시 (uninstall: 내용 비교 없이 제거 후보 표시)
  FORCE=1     uninstall: 고정 SHA 와 내용이 다른(수정된) 설치본도 삭제
  REPO, APPLY=1, ID  make add 용 (ID: id 충돌 시 다른 id 지정)
              APPLY=1, FORCE=1 (add 의 DRY_RUN 도) 은 make 명령줄에 줄 때만 유효 (환경 변수는 무시)

예: 미리보기 -> 선택 -> 적용 -> 검토 -> 설치
  make add REPO=https://github.com/OWNER/xxx-design.git
  make add REPO=https://github.com/OWNER/xxx-design.git SKILL=xxx-design APPLY=1
  (docs/review.md 절차로 검토 후 skills.json 의 review.status 를 approved 로 변경)
  make install-one SKILL=xxx-design DRY_RUN=1
  make install-one SKILL=xxx-design

설치 위치: ~/.claude/skills (CLAUDE_CONFIG_DIR), ~/.agents/skills, ~/.hermes/skills (HERMES_HOME).
실패 복구: 설치 충돌은 덮어쓰지 않음 -> 내용 확인/백업 후 오류에 표시된 AGENTS 로 제거하고 재실행.
  add 가 fork 생성 뒤 실패하면 fork 는 남김 -> 출력된 명령으로 재실행 (기존 fork 재사용).
endef
export HELP

help:
	@printf '%s\n' "$$HELP"

list:
	@$(NODE) scripts/catalog.mjs list

status:
	@$(NODE) scripts/catalog.mjs status $(call q,AGENTS)

install:
	@$(NODE) scripts/catalog.mjs install $(INSTALL_ARGS)

install-one:
	@$(NODE) scripts/catalog.mjs install-one $(INSTALL_ARGS)

uninstall:
	@$(NODE) scripts/catalog.mjs uninstall

check:
	@$(NODE) scripts/catalog.mjs check

check-offline:
	@$(NODE) scripts/catalog.mjs check --offline

add:
	@$(NODE) scripts/add.mjs $(call q,REPO) $(call q,SKILL) $(call cmdline,APPLY) $(call cmdline,DRY_RUN) $(call q,ID)

test:
	@npm test
endif
