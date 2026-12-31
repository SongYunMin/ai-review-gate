# AI Review Gate 다른 레포 적용 가이드북

이 문서는 회사의 다른 GitHub 레포에 AI Review Gate를 안전하게 적용하는 절차를 설명합니다.

목표는 다음과 같습니다.

- 회사 공통 Review Contract를 모든 대상 레포에 적용합니다.
- 대상 레포의 `AGENTS.md`, `CLAUDE.md` 규칙이 회사 공통 규칙보다 우선하게 합니다.
- PR head 코드를 secret이 있는 job에서 실행하지 않습니다.
- 처음에는 comment-only로 관찰하고, 검증 후 required check로 전환합니다.

아래는 Gemini와 조직 공통 문서를 사용하는 예시입니다. 프로젝트 루트의 `ai-review-gate.json`에서 제공자, 모델, 언어, 규칙을 설정할 수 있습니다. OpenAI를 선택하면 `openai_api_key`만 전달하세요. [설정 우선순위와 예시](../README.md#프로젝트-설정)를 참고하세요.

## 0. 한눈에 보는 적용 순서

| 순서 | 담당 | 작업 |
|---:|---|---|
| 1 | 중앙 관리자 | `ai-review-gate`를 회사 private/internal 레포로 운영 |
| 2 | 중앙 관리자 | 조직 내 대상 레포에 reusable workflow 접근 허용 |
| 3 | 중앙 관리자 | API secret과 승인 model variable을 대상 레포에 제공 |
| 4 | 대상 레포 담당자 | base 브랜치에 프로젝트 Review Contract 추가 |
| 5 | 대상 레포 담당자 | caller workflow 추가 후 default branch에 merge |
| 6 | 대상 레포 담당자 | 20~30개 PR에서 comment-only 결과 검토 |
| 7 | 관리자·팀 | `enforce=true`와 required check 적용 결정 |

## 1. 적용 전 필수 확인

다음 조건을 충족하기 전에는 실제 회사 코드에 적용하지 않습니다.

- [ ] PR diff와 활성 규칙을 외부 Gemini-compatible provider로 보내도 된다는 보안 승인을 받았습니다.
- [ ] 회사 GitHub가 GitHub Cloud입니다.
- [ ] 중앙 `ai-review-gate` 레포의 관리 주체와 업데이트 승인 절차가 정해졌습니다.
- [ ] provider API key의 quota, 비용 한도, rotation 담당자가 정해졌습니다.
- [ ] 대상 레포의 일반 build/test CI가 AI Review Gate와 별도로 존재합니다.
- [ ] 첫 도입은 `enforce=false`로 시작하기로 합의했습니다.

GitHub Enterprise Server는 `$/` self repository reference를 지원하지 않으므로 중앙 workflow를 별도로 조정해야 합니다.

## 2. 중앙 AI Review Gate 레포 준비

### 2.1 레포 visibility와 접근 범위

중앙 레포는 회사 organization의 private 또는 internal 레포로 운영합니다.

GitHub UI에서 다음 경로로 이동합니다.

```text
중앙 ai-review-gate 레포
  → Settings
  → Actions
  → General
  → Access
  → Accessible from repositories in the organization
```

중앙 private action/workflow 공유 범위가 organization 단위로 열리는 경우가 있으므로, 실제 사용 대상은 organization Action policy와 아래의 selected-repository secret 범위로 다시 제한합니다.

### 2.2 사용할 중앙 버전 확정

대상 레포는 `main`, `latest`, mutable tag를 직접 참조하지 않습니다. 검토가 끝난 full commit SHA를 사용합니다.

중앙 레포에서 SHA를 확인합니다.

```bash
git rev-parse HEAD
```

예시:

```text
0123456789abcdef0123456789abcdef01234567
```

중앙 버전을 올릴 때는 대상 레포의 caller SHA를 별도 PR로 변경합니다.

### 2.3 조직 secret과 variable

GitHub organization의 `Settings → Secrets and variables → Actions`에서 설정합니다.

필수값:

| 종류 | 이름 | 설명 |
|---|---|---|
| Secret | `AI_REVIEW_API_KEY` | 승인된 provider API key |
| Variable | `GEMINI_MODEL` | 회사에서 승인한 model ID |

선택값:

| 종류 | 이름 | 초기값 | 설명 |
|---|---|---:|---|
| Variable | `AI_REVIEW_ENFORCE` | `0` | `1`이면 정책 차단과 운영 오류를 fail-closed 처리 |

Secret은 `Selected repositories`를 사용해 도입 대상 레포에만 노출합니다. `secrets: inherit`는 사용하지 않습니다.

provider endpoint는 caller 입력으로 받지 않습니다. endpoint 변경이 필요하면 중앙 코드 자체를 리뷰하고 새 SHA를 배포합니다.

## 3. 대상 레포에 프로젝트 Review Contract 추가

대상 레포의 default branch에 `AGENTS.md` 또는 `CLAUDE.md`를 둡니다.

아래 예시는 각 대상 레포의 기본 브랜치에 `.github/review.md`를 두고 `shared_contract_path`로 지정합니다. 기존 9개 규칙을 유지하려면 `contracts/company-global.md` 내용을 이 파일로 복사합니다. 별도 회사 정책이 없다면 입력을 생략하면 됩니다.

```text
도구 기본 규칙 (contracts/default.md)
  < base SHA의 회사 공통 contract (.github/review.md)
  < base SHA의 AGENTS.md
  < base SHA의 CLAUDE.md
```

같은 rule ID가 다시 나오면 뒤 문서의 규칙이 앞 규칙 전체를 교체합니다.

### 3.1 최소 템플릿

```md
## Review Contract

### R-PROJECT-001: 프로젝트 규칙 제목

Severity: MEDIUM
Gate: warning
Applies to:
- src/**

Rule:
이 규칙이 요구하는 동작을 구체적으로 작성합니다.

Violation examples:
- PR diff에서 확인할 수 있는 위반 예시를 작성합니다.

Expected evidence:
- 변경 파일과 문제 지점을 판단할 구체적인 증거를 작성합니다.
```

필수 항목:

- rule ID: `R-영문대문자[-영문대문자]-숫자3자리`
- `Severity`: `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`
- `Gate`: `off`, `warning`, `error`
- `Applies to`: 한 개 이상의 경로 pattern
- `Rule`: 판단 기준
- `Expected evidence`: 한 개 이상의 증거 기준

### 3.2 Gate와 Enforcement 차이

`Gate`는 팀이 계약에 기록한 정책 의도이고, `Enforcement`는 실제 자동 차단 가능 여부입니다.

| Gate | Enforcement | 결과 |
|---|---|---|
| `warning` | `advisory` | WARN으로 표시하고 사람이 검토 |
| `error` | `advisory` | error 의도는 보존하지만 자동 merge 차단하지 않음 |
| `error` | `deterministic` | `confidence>=MEDIUM`이면 BLOCKED 후보 |
| `off` | - | 모델 평가와 결과에서 제외 |

현재 deterministic 자동 차단이 가능한 회사 공통 rule ID는 다음 두 개입니다.

- `R-SEC-001`: 명백한 secret 파일 또는 강한 secret literal
- `R-BYPASS-001`: 실행 파일에 추가된 `--no-verify`, `--no-gpg-sign`

새 deterministic hard gate는 중앙 코드에 evaluator와 회귀 테스트를 추가한 뒤 배포해야 합니다.

### 3.3 회사 규칙 끄기 또는 변경하기

프로젝트에서 회사 공통 규칙을 끄려면 같은 ID로 `Gate: off` 규칙을 선언합니다.

```md
### R-MACOS-001: macOS dd rule is not applicable

Severity: LOW
Gate: off
Applies to:
- **

Rule:
이 레포는 Linux 전용이므로 해당 규칙을 적용하지 않습니다.

Expected evidence:
- Linux 전용 실행 환경
```

규칙을 비활성화하는 변경도 일반 코드와 동일하게 팀 리뷰를 받아야 합니다.

## 4. 대상 레포에 caller workflow 추가

대상 레포에 `.github/workflows/ai-review-gate.yml`을 생성합니다.

아래의 `COMPANY`, 중앙 레포 이름, `FULL_COMMIT_SHA`를 실제 값으로 교체합니다.

```yaml
name: AI Review Gate

on:
  pull_request_target:
    types: [opened, synchronize, reopened, ready_for_review]

jobs:
  review:
    name: AI Review Gate
    if: github.event.pull_request.draft == false
    permissions:
      contents: read
      pull-requests: read
      issues: write
    uses: COMPANY/ai-review-gate/.github/workflows/reusable-ai-review-gate.yml@FULL_COMMIT_SHA
    with:
      model: ${{ vars.GEMINI_MODEL }}
      shared_contract_path: .github/review.md
      contract_paths: |-
        AGENTS.md
        CLAUDE.md
      enforce: ${{ vars.AI_REVIEW_ENFORCE == '1' }}
      comment: true
      fail_on_tool_error: false
      max_diff_bytes: 500000
      max_changed_files: 200
    secrets:
      ai_api_key: ${{ secrets.AI_REVIEW_API_KEY }}
```

### 중요한 동작

- caller workflow가 default branch에 merge된 다음 PR부터 실행됩니다.
- caller를 추가하는 바로 그 PR에서는 `pull_request_target` workflow가 아직 base branch에 없으므로 실행되지 않을 수 있습니다.
- 프로젝트 계약 변경도 해당 PR이 merge된 다음 PR부터 적용됩니다.
- Review Gate job은 PR head를 checkout하지 않습니다.
- build/test는 별도의 일반 `pull_request` workflow에서 실행합니다.

### 절대 추가하면 안 되는 단계

다음 동작을 secret이 있는 Review Gate workflow에 추가하면 신뢰 경계가 깨집니다.

```text
actions/checkout
git fetch 또는 git checkout으로 PR head 가져오기
npm install, npm test, npm run처럼 PR 코드를 실행하는 명령
PR archive 또는 artifact를 받아 실행하기
PR head 기반 cache restore
```

필요한 입력은 중앙 action이 GitHub API에서 데이터로만 읽습니다.

## 5. 첫 적용 확인

caller와 contract가 default branch에 들어간 다음, 일반 PR 하나를 새로 생성합니다.

### 5.1 성공 기준

- [ ] `AI Review Gate / review` check가 생성됩니다.
- [ ] `ai-review-gate-<PR번호>-<HEAD SHA>` artifact가 생성됩니다.
- [ ] PR에 `AI Review Gate 리포트` 코멘트가 한 개 생성됩니다.
- [ ] PR에 새 commit을 push하면 기존 코멘트가 갱신됩니다.
- [ ] 리포트의 contract source가 base branch 파일을 가리킵니다.
- [ ] job log와 PR 코멘트에 API key나 실제 secret이 출력되지 않습니다.
- [ ] 일반 build/test check가 AI Review Gate와 별도로 실행됩니다.

### 5.2 초기 설정

첫 도입 시에는 다음 값을 사용합니다.

```yaml
enforce: false
comment: true
fail_on_tool_error: false
```

이 상태에서는 BLOCKED 후보도 리포트와 코멘트로만 확인하고 merge를 막지 않습니다.

실제 BLOCKED 동작 확인이 필요하면 운영 레포가 아닌 검증용 sandbox 레포에서만 disposable PR을 사용합니다. 실제 secret은 절대 넣지 말고, merge하지 않을 임시 `scripts/` 파일에 `git commit --no-verify`를 추가해 deterministic 차단을 확인한 뒤 PR을 닫습니다.

## 6. 결과 읽는 방법

| Decision | 의미 | 초기 대응 |
|---|---|---|
| `PASS` | 검증된 위반 없음 | 일반 리뷰 계속 진행 |
| `WARN` | warning 또는 AI-only advisory finding | 사람이 근거 확인 |
| `BLOCKED` | deterministic error finding 존재 | 수정 전 merge 금지 후보 |
| `NOT_EVALUATED` | 입력, provider, schema, GitHub API 등 운영 오류 | PASS로 취급하지 말고 로그 확인 |

주요 리포트 항목:

- `Rule`: 위반한 계약 ID
- `Severity`: 위험도
- `Gate`: 프로젝트가 선언한 정책 의도
- `Enforcement`: `advisory` 또는 `deterministic`
- `Confidence`: AI 또는 정적 검사의 확신 수준
- `Contract`: 실제 적용된 base 계약 출처
- `AI 응답 검증 경고`: 계약과 맞지 않아 제외된 모델 출력

## 7. Comment-only 운영

20~30개 PR 동안 다음을 기록합니다.

- 실제 리뷰어가 동의한 finding 수
- false positive rule ID와 경로
- 사람이 발견했지만 AI가 놓친 사례
- 평균 실행 시간
- provider 오류와 `NOT_EVALUATED` 횟수
- PR당 대략적인 provider 비용

팀 합의 없이 `Gate: warning`을 `Gate: error`로 올리지 않습니다.

## 8. Required check 전환

다음 조건을 충족하면 enforcement를 검토합니다.

- [ ] comment-only 표본 20~30개를 검토했습니다.
- [ ] deterministic rule의 false positive가 허용 가능한 수준입니다.
- [ ] `NOT_EVALUATED` 대응 담당자가 정해졌습니다.
- [ ] provider 장애 시 merge가 막혀도 되는지 합의했습니다.
- [ ] Ruleset bypass 권한과 감사 절차가 정해졌습니다.

`AI_REVIEW_ENFORCE=1`을 설정하거나 caller의 `enforce`를 `true`로 변경합니다.

enforce 모드에서는 다음 두 상태가 check 실패가 됩니다.

- deterministic policy violation: policy block
- provider, 입력, comment, artifact 등 운영 오류: fail-closed

GitHub Ruleset 또는 branch protection에 실제 실행 후 표시된 `AI Review Gate / review` check를 required로 등록합니다.

주의 사항:

- required workflow 전체에 `paths` filter를 걸지 않습니다. 실행되지 않은 check가 Pending으로 남을 수 있습니다.
- Merge Queue를 사용한다면 현재 PR 전용 workflow를 그대로 required로 지정하지 말고 `merge_group` 지원을 별도로 설계·검증합니다.
- AI Review Gate는 사람 리뷰, CODEOWNERS, 일반 CI, secret scanner를 대체하지 않습니다.

## 9. 보안 운영 규칙

- 중앙 workflow/action과 외부 action은 full commit SHA로 고정합니다.
- API key는 조직 secret으로 관리하고 selected repositories만 허용합니다.
- `secrets: inherit`를 사용하지 않습니다.
- provider endpoint는 target caller가 변경할 수 없게 유지합니다.
- `pull_request_target`에서는 PR head 코드와 artifact를 실행하지 않습니다.
- 실제 secret을 테스트 fixture로 사용하지 않습니다.
- 전문 secret scanner와 dependency/security scan을 별도 CI로 유지합니다.
- contract에 secret, 내부 URL, 운영 로그 원문을 넣지 않습니다.
- 비용과 오남용 방지를 위해 diff/file limit과 10분 timeout을 유지합니다.

기본 입력 제한:

| 항목 | 기본값 |
|---|---:|
| PR diff | 500,000 UTF-8 bytes |
| 변경 파일 | 200개 |
| contract path | 최대 10개 |
| workflow timeout | 10분 |

## 10. 문제 해결

| 증상 | 우선 확인할 것 |
|---|---|
| workflow가 실행되지 않음 | caller가 default branch에 merge됐는지 확인 |
| reusable workflow를 찾지 못함 | 중앙 레포 Actions Access와 organization action policy 확인 |
| `GEMINI_MODEL이 없습니다` | 대상 레포 또는 organization variable 확인 |
| API key 오류 | `AI_REVIEW_API_KEY`가 대상 레포에 허용됐는지 확인 |
| PR 코멘트가 없음 | caller의 `issues: write`, `comment: true`, freshness 상태 확인 |
| `NOT_EVALUATED` | diff/file limit, contract parse, provider quota, artifact/comment 실패 확인 |
| `Gate:error`인데 merge가 안 막힘 | 리포트의 `Enforcement`가 advisory인지 확인 |
| BLOCKED인데 check가 green | `enforce`가 false인지 확인 |
| fork PR만 실패 | organization fork policy와 secret 전달 정책 확인 |
| Dependabot PR만 실패 | Dependabot secret 제한을 확인하고 별도 처리 경로 검토 |
| GHES에서 `$/` 오류 | GHES는 self repository syntax 미지원, 별도 full SHA action 참조 필요 |
| actionlint가 `$/`를 경고 | GitHub Cloud 공식 문법 지원 여부와 actionlint 버전 확인 |

## 11. 롤백

오탐이나 provider 장애가 심하면 다음 순서로 되돌립니다.

1. `AI_REVIEW_ENFORCE=0` 또는 `enforce: false`로 변경합니다.
2. Ruleset의 required check에서 AI Review Gate를 제거합니다.
3. 코멘트도 중단해야 하면 `comment: false`로 변경합니다.
4. 필요하면 caller workflow를 별도 PR로 제거합니다.
5. secret 노출이 의심되면 API key를 즉시 rotate하고 workflow log와 artifact 접근 기록을 확인합니다.

comment-only 전환은 코드 리뷰 정보를 유지하면서 merge 차단만 해제하는 가장 안전한 1차 롤백입니다.

## 12. 적용 완료 체크리스트

### 중앙 관리자

- [ ] 중앙 레포 visibility와 Actions Access 설정 완료
- [ ] 검토된 full commit SHA 배포
- [ ] selected repository secret 설정
- [ ] 승인 model variable 설정
- [ ] provider 비용·quota·rotation 담당 지정

### 대상 레포 담당자

- [ ] base branch에 Review Contract 추가
- [ ] caller workflow의 organization/repo/SHA 교체
- [ ] caller workflow를 default branch에 merge
- [ ] 새 PR에서 comment/artifact/check 확인
- [ ] 일반 build/test CI 분리 확인
- [ ] 20~30개 PR comment-only 검토

### Enforcement 전환

- [ ] deterministic false positive 검토 완료
- [ ] `NOT_EVALUATED` 대응 절차 합의
- [ ] enforce 모드 fail-closed 영향 합의
- [ ] Ruleset required check 등록
- [ ] 롤백 담당자와 절차 공유
