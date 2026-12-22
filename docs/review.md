# 검토 · SHA 갱신 · 롤백 절차

`skills.json` 의 `sha` 는 "검토한 fork commit" 이다. 등록(`make add`)만으로는 승인되지 않으며,
`review.status=approved` 인 항목만 `make install` / `install-one` 대상이 된다. CI 는 이 절차를 자동으로 하지 않는다.

## 1. fork 와 upstream 비교

```bash
git clone https://github.com/dEitY719/<fork> && cd <fork>
git remote add upstream https://github.com/<owner>/<repo>
git fetch upstream
git log --oneline <현재 sha>..upstream/<branch>          # 새 커밋
git diff <현재 sha> upstream/<branch> -- <path>          # 스킬 디렉터리 변경
```

fork 를 upstream 에 맞추려면 `gh repo sync dEitY719/<fork>` (또는 GitHub 의 Sync fork).
fork 에 자체 변경을 넣지 않는다 (원본 수정 배포는 범위 밖).

## 2. 검토 체크리스트 (새 SHA 기준)

- [ ] `LICENSE` 존재, 종류 변경 여부 (`skills.json` 의 `license` 와 일치)
- [ ] `<path>/SKILL.md` 의 `name` 이 `skill` 과 같음 (`make check` 가 확인)
- [ ] Claude 전용 의존성: frontmatter `hooks`, 슬래시 명령(`/x:y`), `.claude/` 참조, 번들 스크립트 → `compat.*.note` 갱신
- [ ] 새 실행 파일/스크립트, 네트워크 호출, 설치 스크립트 유무
- [ ] 리소스 크기 급증 여부

## 3. SHA 갱신과 승인

1. fork 에 새 SHA 가 있는지 확인: `git ls-remote https://github.com/dEitY719/<fork> <branch>`
2. `skills.json` 항목 수정: `sha`, (필요 시) `path`, `license`, `compat`.
   서로 위임하는 묶음(jakubkrehel 9개)은 함께 검토하고 같은 `sha` 로 올린다
3. `review` 를 `{"status": "approved", "reviewed_at": "YYYY-MM-DD", "notes": "<검토 요약>"}` 로 변경
   (pending 항목 승인도 같은 방식)
4. `make check` 통과 확인 → PR 로 리뷰 후 머지
5. 사용자: 머지분을 받기 **전에** `make uninstall <ID>` → 받은 뒤 `make install` (내용이 다른 스킬은 덮어쓰지 않으므로 제거가 필요).
   이미 받았다면 `make uninstall <ID> FORCE=1` (직접 수정한 내용도 삭제)

## 4. 롤백

```bash
make uninstall <ID>                          # 되돌리기 전에: 현재 설치본이 지금 매니페스트 SHA 와 같아야 FORCE=1 없이 지워진다
git log --oneline -- skills.json             # 이전 SHA 커밋 찾기
git revert <SHA 를 바꾼 커밋>                 # 또는: git checkout <이전 커밋> -- skills.json
make check
make install
```

이전 SHA 는 fork 에 남아 있어야 한다. fork 에서 force-push 나 브랜치 삭제를 하지 않는다.
