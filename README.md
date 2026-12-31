# AI Review Gate

개인과 팀이 Markdown으로 작성한 규칙을 기준으로 Git 변경 사항을 검토합니다. 로컬 CLI와 GitHub Actions에서 같은 엔진을 사용하며, 대상 프로젝트에 Node.js나 데모 API를 추가할 필요가 없습니다.

## 빠른 시작

Node.js 22 이상에서 도구 저장소의 `npm ci`와 `npm run pack:cli`를 실행하면 `dist/`에 설치 파일이 생성됩니다. 아직 npm 공개 배포를 전제하지 않습니다. 대상 프로젝트의 루트에서 실행하세요.

```bash
npm install --save-dev /path/to/ai-review-gate/dist/ai-review-gate-1.0.0.tgz
npx ai-review-gate init
```

`init`은 기존 설정을 덮어쓰지 않습니다. 생성한 `ai-review-gate.json`에서 모델 ID를 실제 계정에서 사용 가능한 구조화 출력 지원 모델로 바꾸고, 해당 제공자의 API 키를 환경변수에 등록하세요.

```json
{
  "provider": "gemini",
  "model": "YOUR_MODEL_ID",
  "language": "ko",
  "rules": {
    "R-TEST-100": "warning",
    "R-VERIFY-001": "off"
  }
}
```

```bash
npx ai-review-gate review
npx ai-review-gate review --diff-file changes.patch
```

첫 명령은 Git에서 추적 중인 staged·unstaged 변경을 검사합니다. 두 번째 명령은 패치 파일을 직접 읽습니다. 결과는 `reports/review-report.md`와 `reports/review-result.json`에 저장합니다.

## 프로젝트 설정

| 필드 | 동작 |
|---|---|
| `provider` | 기본값 `gemini` 또는 `openai` |
| `model` | 지정한 값 우선. 생략하거나 `null`이면 제공자별 환경변수 또는 workflow의 `model` 입력 사용 |
| `language` | 기본값 `ko` 또는 `en`. AI 출력 지시, 정적 지적, 요약과 Markdown 보고서에 적용 |
| `sharedContractPath` | 선택한 공통 규칙 파일 경로 |
| `contractPaths` | 프로젝트 계약 경로 배열. 빈 배열은 프로젝트 문서 자동 탐색을 중단 |
| `rules` | 병합 후 기존 ID의 gate를 `off`, `warning`, `error`로 변경하거나 새 ID에 전체 규칙을 정의 |

[새 규칙 예시](examples/ai-review-gate.json)의 `R-DOC-001`처럼 제목, 심각도, gate, 적용 경로, 판단 기준, 기대 증거를 직접 지정할 수 있습니다. 새 규칙은 정적 검사기가 없으면 자동 차단하지 않습니다. 모든 규칙을 끄거나 잘못된 키를 쓰면 평가가 실패합니다.

설정 파일에 명시한 경로와 모델이 기존 환경변수·workflow 입력보다 우선합니다. 명시한 경로에 계약이 없으면 오류입니다. GitHub에서는 설정과 계약을 모두 PR base SHA에서 읽으므로 변경 사항은 병합 이후부터 적용됩니다. 로컬 실행은 현재 프로젝트 파일을 사용합니다. CLI 운영 메시지, 사용자가 작성한 제목, 데모용 고정 응답은 번역하지 않습니다.

| 제공자 | 로컬 키 | 대체 모델 환경변수 | workflow secret 입력 |
|---|---|---|---|
| Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` | `ai_api_key` |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_MODEL` | `openai_api_key` |

선택한 제공자의 키만 전달하세요. 설정 파일에서 키와 API 주소는 허용하지 않습니다. 모델 호출에 실패하면 다른 제공자로 전환하지 않습니다. 실제 코드 전송 전에 설정과 조직의 전송 정책을 확인하세요.

## PR 검토 순서

```text
기본 Review Contract
  < 개인·조직 공통 규칙 (선택)
  < base SHA의 AGENTS.md
  < base SHA의 CLAUDE.md
  < ai-review-gate.json의 rules
              + PR diff
                  ↓
     정적 검사 → 차단 근거가 없으면 AI 리뷰
                  ↓
     contract 기반 결정론적 재검증
                  ↓
       JSON + PR report + optional gate
```

빌드, 테스트, 배포는 별도 workflow에서 실행하세요.

여러 저장소를 조직에서 함께 관리하려면 [AI Review Gate 다른 레포 적용 가이드북](docs/company-repository-adoption-guide.md)을 먼저 확인하세요.

## 운영 신뢰 경계

공용 workflow는 `pull_request_target`의 base 브랜치 컨텍스트에서 실행합니다. 대신 아래 불변식을 지켜 fork PR의 코드가 secret이나 write token을 만질 수 없게 합니다.

- PR head를 checkout, fetch, build, test 또는 실행하지 않습니다.
- GitHub API로 PR diff와 변경 파일 목록만 데이터로 읽습니다.
- 프로젝트 계약은 PR이 바꾼 head가 아니라 `pull_request.base.sha`에서 읽습니다.
- 중앙 composite action의 코드와 dependency만 실행합니다.
- action과 reusable workflow는 같은 commit을 가리키는 GitHub Cloud `$/` self reference를 사용합니다.
- PR head가 평가 중 바뀌면 오래된 결과 코멘트를 작성하지 않습니다.

`pull_request_target`에 `actions/checkout`, PR archive, `git fetch`, 대상 레포의 package script 실행을 추가하면 이 신뢰 경계가 깨집니다.

## Review Contract 계층

별도 문서가 없어도 [기본 규칙](contracts/default.md)을 적용합니다. 아래 순서에서 뒤에 오는 문서가 우선합니다.

| 순서 | 규칙 | 로컬 CLI | GitHub Actions |
|---|---|---|---|
| 1 | 도구 기본값 | `contracts/default.md` | 동일 |
| 2 | 개인·조직 공통 규칙 (선택) | `AI_REVIEW_SHARED_CONTRACT_PATH` | `shared_contract_path` |
| 3 | 프로젝트 규칙 (선택) | `AI_REVIEW_PROJECT_CONTRACT_PATHS` | `contract_paths` |

공통 규칙은 대상 저장소 안의 파일 하나를 지정합니다. 지정한 파일이나 `## Review Contract`가 없으면 평가가 실패합니다. 여러 저장소에 적용하려면 각 저장소에 공통 파일을 배치하세요. 프로젝트 규칙은 기본적으로 `AGENTS.md`, `CLAUDE.md` 순으로 읽습니다. GitHub에서는 두 계층 모두 PR의 base SHA에서 가져옵니다.

같은 `ruleId`가 다시 나오면 후순위 프로젝트 규칙이 앞 규칙 전체를 교체합니다. 프로젝트가 공통 규칙을 끄려면 같은 ID로 `Gate: off`를 선언할 수 있습니다. 같은 문서 안의 중복 ID는 구성 오류입니다.

프로젝트 문서에 `## Review Contract`가 없으면 사람이 읽는 지침으로만 남고 merge gate 규칙에는 포함되지 않습니다.

프로젝트는 `Gate: error`를 그대로 선언할 수 있습니다. 다만 모델 결과만 있는 error finding은 `Enforcement: advisory`로 표시되고 자동 merge 차단에는 사용되지 않습니다. 동일 rule/file의 deterministic evidence가 있을 때만 `Enforcement: deterministic`이 되어 차단됩니다. 현재 자동 차단 가능 ID는 `R-SEC-001`, `R-BYPASS-001`입니다. 새 hard gate를 추가하려면 정적 검사와 테스트를 먼저 구현한 뒤 `deterministicRuleIds`에 등록해야 합니다.

### 기본 규칙

diff에서 직접 증명할 수 있는 규칙만 자동화합니다.

- `R-SEC-001`: `.env`, credentials, private key 계열 파일 커밋 금지
- `R-BYPASS-001`: 실행 가능한 파일의 `--no-verify`, `--no-gpg-sign` 자동 차단
- `R-VERIFY-001`: `|| true`, 미전파 `continue-on-error` 같은 검증 무시 경고
- `R-TEST-100`: 동작 변경에 대응하는 테스트 누락 경고

### 기존 설정에서 이전하기

기존 [회사 공통 계약](contracts/company-global.md)의 다음 다섯 가지 경고는 기본값에서 빠졌습니다. 기존 9개 규칙을 유지하려면 로컬에서 `AI_REVIEW_GLOBAL_CONTRACT_FILE=contracts/company-global.md`로 기본 계약을 교체하세요. GitHub에서는 기존 계약을 대상 저장소에 복사하고 `shared_contract_path`로 지정하세요.

- `R-MACOS-001`: macOS `dd`는 `bs=1M` 사용
- `R-SCOPE-001`: 기능 변경과 관계없는 포맷팅·dead code 정리 혼합 방지
- `R-SIMP-001`: 단일 사용처나 가설적 미래 요구를 위한 과도한 추상화 방지
- `R-DRY-001`: 3회 미만 중복 또는 의미가 다른 흐름의 성급한 공통화 방지
- `R-SOC-001`: 한 모듈에 서로 다른 책임을 새로 결합하지 않기

사용자 확인 여부, dependency 승인, destructive operation 승인, 메모리 검증, 커밋 단위처럼 diff만으로 알 수 없는 항목은 회사 공통 문서의 `Human-only checks`에 남기며 AI가 위반을 추측하지 않습니다.

### 프로젝트 규칙 형식

```md
## Review Contract

### R-AUTH-001: Ownership validation is required

Severity: CRITICAL
Gate: error
Applies to:
- src/controllers/**
- src/services/**

Rule:
사용자별 데이터 접근 전에 소유권을 확인해야 합니다.

Violation examples:
- lessonId만으로 다른 사용자의 진도를 변경합니다.

Expected evidence:
- 변경된 API 또는 service 파일
- 누락된 소유권 검증 지점
```

## 모델 결과를 그대로 믿지 않는 이유

모델 응답은 최종 정책 결과가 아닙니다. 저장 전에 코드가 다음을 다시 검증합니다.

- 존재하는 resolved rule ID인지 확인
- `ruleTitle`, `severity`, `gate`를 실제 계약 값으로 교체
- PR 변경 파일인지 확인
- 규칙의 `Applies to` 범위인지 확인
- `overallRisk`와 `shouldBlockMerge` 재계산
- 제외된 응답을 `validationWarnings`와 PR 리포트에 기록

`R-SEC-001`의 민감 파일·명백한 literal secret과 `R-BYPASS-001`의 git bypass flag는 모델 호출 전에 TypeScript precheck가 직접 평가합니다. 차단 증거가 확인되면 provider를 호출하지 않고 바로 구조화 결과를 만듭니다.

`.env*`, npm/pypi credential 파일, credential JSON, private-key/keystore 계열 파일은 실제 diff 내용을 모델에 보내기 전에 redaction marker로 교체합니다. 일반 소스의 secret 대입, Bearer token, 주요 token 형태도 값만 가리며 모델 출력은 저장 전에 다시 scrub합니다. 이 기능은 전문 secret scanner를 대체하지 않습니다.

## 로컬 사용

```bash
npm ci
npm run build
npm test
```

다른 프로젝트의 루트에서 아래 명령을 실행하면 staged·unstaged 변경을 읽고 해당 프로젝트의 `reports/`에 결과를 씁니다. 도구 저장소에서 먼저 `npm ci`를 실행하고 아래 경로를 설치 위치로 바꾸세요. 실제 AI 리뷰에는 아래의 모델과 키 설정이 필요합니다.

```bash
GATE=/path/to/ai-review-gate
"$GATE/node_modules/.bin/tsx" "$GATE/scripts/ai-review.ts"
# 선택 사항으로 대상 프로젝트의 공통 규칙을 추가하는 경우
AI_REVIEW_SHARED_CONTRACT_PATH=.github/review.md \
  "$GATE/node_modules/.bin/tsx" "$GATE/scripts/ai-review.ts"
```

도구 저장소에서 제공하는 데모 전용 Mock 리뷰는 고정된 강의 API 응답을 사용합니다. 임의 프로젝트 검증에는 사용할 수 없습니다.

```bash
AI_REVIEW_MOCK=1 npm run ai-review -- --diff-file demo/bad-change.patch
```

실제 provider 호출:

```bash
export GEMINI_API_KEY='YOUR_API_KEY'
export GEMINI_MODEL='YOUR_MODEL_ID'
npm run ai-review
```

로컬 변경이 있는 저장소에서 실행하세요. `demo/bad-change.patch`는 Git 검증 우회 규칙에 걸려 실제 모델 호출 전에 종료됩니다.

`GEMINI_MODEL`은 의도적으로 기본값이 없습니다. 사용할 모델을 명시하세요. 로컬 수동 실행에서는 승인된 proxy를 위해 `GEMINI_BASE_URL`을 설정할 수 있지만, 공용 reusable workflow는 API key destination을 caller가 바꾸지 못하도록 중앙 endpoint를 고정합니다.

생성 파일:

- `reports/review-result.json`
- `reports/review-report.md`

로컬 exit code:

| Exit code | 의미 |
|---:|---|
| `0` | 평가 완료, 또는 enforce가 꺼진 차단 후보 |
| `10` | `AI_REVIEW_ENFORCE=1`이고 정책 위반으로 BLOCKED |
| `2` | 입력, GitHub API, provider, schema 등 운영 오류 |

## GitHub Actions 적용

PR 댓글과 아티팩트가 필요하면 아래 reusable workflow를 사용합니다. 결과 파일만 필요한 경우에는 `pull_request_target`에서 checkout 없이 루트 Action을 호출할 수 있습니다. 아래는 Gemini 예시이며 `OWNER`와 `FULL_COMMIT_SHA`를 실제 배포본으로 교체하세요.

```yaml
steps:
  - uses: OWNER/ai-review-gate@FULL_COMMIT_SHA
    with:
      github_token: ${{ github.token }}
      ai_api_key: ${{ secrets.AI_REVIEW_API_KEY }}
      enforce: 'false'
```

루트 Action은 `contents: read`, `pull-requests: read` 권한이 필요합니다. 운영 오류는 실패하고, 정책 위반은 `enforce`가 켜진 경우에만 실패합니다. 직접 호출할 때는 모델을 설정 파일에 명시하세요.

### 1. 도구 저장소 선택

개인은 공용 workflow가 포함된 접근 가능한 저장소와 커밋을 선택합니다. 조직에서 자체 사본을 관리하는 경우 아래 접근 설정을 확인하세요.

사내 private/internal `ai-review-gate` 레포의 `Settings → Actions → General → Access`에서 조직 내 대상 레포가 action과 reusable workflow를 사용할 수 있게 허용합니다.

중앙 레포에서 사용하는 외부 GitHub Action은 mutable tag가 아니라 full commit SHA로 고정되어 있습니다.

### 2. 저장소 또는 조직 secret과 variable

대상 레포를 선택해 다음 값을 제공합니다.

- Gemini는 `AI_REVIEW_API_KEY`, OpenAI는 `OPENAI_API_KEY` secret을 사용합니다.
- 설정 파일에 모델을 명시하면 workflow의 `model` 입력을 생략할 수 있습니다.
- 선택 Variable `AI_REVIEW_ENFORCE`: 처음에는 `0`, 안정화 후 `1`

`secrets: inherit`는 사용하지 않고 API key 하나만 named secret으로 전달합니다.

### 3. 대상 레포 caller

[caller 예시](examples/caller-workflow.yml)를 `.github/workflows/ai-review-gate.yml`로 복사한 뒤 `OWNER`, 레포명, `FULL_COMMIT_SHA`를 실제 중앙 workflow commit SHA로 교체합니다.

핵심 호출부:

```yaml
jobs:
  review:
    permissions:
      contents: read
      pull-requests: read
      issues: write
    uses: OWNER/ai-review-gate/.github/workflows/reusable-ai-review-gate.yml@FULL_COMMIT_SHA
    with:
      model: ${{ vars.GEMINI_MODEL }}
      enforce: false
      fail_on_tool_error: false
    secrets:
      ai_api_key: ${{ secrets.AI_REVIEW_API_KEY }}
```

### 4. 점진적 gate 적용

1. `enforce=false`, `fail_on_tool_error=false`로 comment-only 관찰
2. 20~30개 PR에서 오탐과 누락 확인
3. 팀이 승인한 `Gate: error` 규칙만 유지
   - AI-only error finding은 advisory이고 deterministic evaluator가 등록된 rule ID만 자동 차단
4. `enforce=true` 적용
5. 조직 Ruleset에서 `AI Review Gate / review` check를 required로 지정

정책 차단과 도구 장애는 분리됩니다.

- `decision=BLOCKED`, `failure_kind=policy`: `enforce=true`일 때만 check 실패
- `decision=NOT_EVALUATED`, `failure_kind=operational`: `enforce=true`이면 항상 fail-closed, comment-only에서는 `fail_on_tool_error=true`일 때 실패

검증에서 제외된 AI 항목과 유효한 blocker가 함께 있으면 유효한 blocker의 `BLOCKED` 결정을 유지하고 검증 경고를 함께 표시합니다. blocker 없이 검증 경고만 있으면 `NOT_EVALUATED`입니다.

## 입력 제한과 데이터 처리

기본 제한:

- PR diff: `500000` UTF-8 bytes
- 변경 파일: `200`개
- 공통·프로젝트 contract path 합계: 최대 `10`개, 저장소 내부 상대경로만 허용
- Review Gate job timeout: `10`분

한도를 넘으면 일부 diff만 보고 PASS하지 않고 `NOT_EVALUATED` 운영 오류로 처리합니다.

AI 리뷰 시 마스킹된 diff, 병합 후 활성화된 규칙과 출처, 선택한 CI context를 선택한 제공자의 API로 전송합니다. 계약 원문 전체는 첨부하지 않습니다. diff 자체에 포함된 문서 변경은 전송 대상입니다. 회사 코드 외부 전송, provider 보관 정책, region, quota 승인이 끝나기 전에는 실제 사내 레포에 적용하면 안 됩니다. build/test 원문은 secret-bearing Review Gate job에서 실행하거나 자동 첨부하지 않습니다.

## 구조

```text
contracts/default.md
  -> 기본 규칙 4개

scripts/review-engine.ts
  -> 규칙 병합, 정적 검사, 평가 호출 및 결과 검증

scripts/github-pull-request-input.ts
  -> GitHub API로 diff, changed files, base 계약 조회

scripts/deterministic-review.ts
  -> secret 및 git bypass error 규칙을 provider 호출 전에 직접 검사

scripts/parse-review-contract.ts
  -> 여러 계약 파싱, ordered override, 중복 ID 검증

scripts/normalize-review-result.ts
  -> 모델 결과를 실제 계약과 변경 파일 기준으로 재검증

scripts/sanitize-review-input.ts
  -> 민감 파일과 secret 형태의 입력/출력 redaction

.github/actions/ai-review-gate/action.yml
  -> 중앙 신뢰 코드만 실행하는 composite action

.github/workflows/reusable-ai-review-gate.yml
  -> artifact, comment, freshness, 최종 gate 정책

.github/workflows/ci.yml
  -> secret 없는 일반 build/test CI
```

GitHub Enterprise Server는 GitHub Cloud의 `$/` self reference를 지원하지 않습니다. GHES에서 사용할 때는 composite action을 별도 full SHA reference로 호출하도록 workflow를 조정해야 합니다.
