# Thin entry point: all logic lives in scripts/*.mjs (Node.js, no npm dependencies).
NODE ?= node
AGENTS ?= claude-code codex opencode hermes-agent
SCOPE ?= project

# q = one KEY='value' shell word from the raw (unexpanded) variable text: no make or shell
# expansion of $, backticks or quotes inside user-supplied values.
q = $(1)='$(subst ','\'',$(value $(1)))'
# APPLY (and DRY_RUN for add) count only when typed on the make command line, never from the environment.
cmdline = $(if $(filter command line,$(origin $(1))),$(call q,$(1)),$(1)=)

INSTALL_ARGS = $(call q,TARGET_DIR) $(call q,AGENTS) $(call q,SCOPE) $(call q,SKILL) $(call q,DRY_RUN)

.PHONY: help list install install-one check check-offline add test

define HELP
design-skills — 디자인 스킬 fork 카탈로그 (skills.json) 와 멀티 하네스 설치

전제: Node.js 22+, Git, 네트워크. make add 는 GitHub CLI(gh auth login) 필요.

  make list                          매니페스트 항목 (id, skill, 검토 상태, SHA, fork)
  make install TARGET_DIR=/abs/proj  승인(approved) 항목 전부 설치 (pending 은 SKIP)
  make install-one TARGET_DIR=/abs/proj SKILL=<id>
  make check                         매니페스트 검증 + 각 SHA 의 SKILL.md/LICENSE 확인 (네트워크)
  make check-offline                 매니페스트 형식/중복/SHA 형식만 확인
  make add REPO=<github url>         새 스킬 저장소 미리보기 (읽기 전용)
  make add REPO=<url> SKILL=<name> APPLY=1   fork 생성/재사용 + pending 항목 등록
  make test                          오프라인 테스트 (E2E=1 이면 실제 CLI e2e 포함)

변수:
  TARGET_DIR  설치 대상 프로젝트 절대 경로 (SCOPE=project 에서 필수, CLI 를 여기서 실행)
  AGENTS      claude-code codex opencode hermes-agent 중 선택 (기본: 네 개 전부)
  SCOPE       project (기본) | global (사용자 홈, 명시할 때만)
  SKILL       install-one: 매니페스트 id / add: 정확한 skill name
  DRY_RUN=1   대상 경로, fork/SHA/skill, 에이전트, 실행할 명령만 표시 (변경 없음)
  REPO, APPLY=1, ID  make add 용 (ID: id 충돌 시 다른 id 지정)
              APPLY=1 (add 의 DRY_RUN 도) 은 make 명령줄에 줄 때만 유효 (환경 변수는 무시)

예: 미리보기 -> 선택 -> 적용 -> 검토 -> 설치
  make add REPO=https://github.com/OWNER/xxx-design.git
  make add REPO=https://github.com/OWNER/xxx-design.git SKILL=xxx-design APPLY=1
  (docs/review.md 절차로 검토 후 skills.json 의 review.status 를 approved 로 변경)
  make install-one TARGET_DIR=$$PWD/../my-app SKILL=xxx-design DRY_RUN=1
  make install-one TARGET_DIR=$$PWD/../my-app SKILL=xxx-design

실패 복구: 설치 충돌은 덮어쓰지 않음 -> npx skills remove <name> 후 재실행.
  add 가 fork 생성 뒤 실패하면 fork 는 남김 -> 출력된 명령으로 재실행 (기존 fork 재사용).
endef
export HELP

help:
	@printf '%s\n' "$$HELP"

list:
	@$(NODE) scripts/catalog.mjs list

install:
	@$(NODE) scripts/catalog.mjs install $(INSTALL_ARGS)

install-one:
	@$(NODE) scripts/catalog.mjs install-one $(INSTALL_ARGS)

check:
	@$(NODE) scripts/catalog.mjs check

check-offline:
	@$(NODE) scripts/catalog.mjs check --offline

add:
	@$(NODE) scripts/add.mjs $(call q,REPO) $(call q,SKILL) $(call cmdline,APPLY) $(call cmdline,DRY_RUN) $(call q,ID)

test:
	@npm test
