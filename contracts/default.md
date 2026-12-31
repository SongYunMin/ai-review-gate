# AI Review Gate 기본 규칙

## Review Contract

### R-SEC-001: Sensitive configuration files must not be committed

Severity: CRITICAL
Gate: error
Applies to:
- **

Rule:
`.env.example`이나 명백한 placeholder fixture를 제외하고 실제 환경 설정, 자격 증명, private key 또는 비밀값을 저장소에 추가하면 안 됩니다.
비밀값을 발견해도 evidence나 리포트에 원문을 반복하지 말고 파일 경로와 마스킹된 키 이름만 제시해야 합니다.

Violation examples:
- `.env` 또는 `credentials.json` 파일을 새로 추가합니다.
- example 파일에 실제 토큰, private key 또는 접속 비밀번호를 넣습니다.
- 일반 소스나 workflow에 실제 token, password 또는 client secret literal을 추가합니다.

Expected evidence:
- 추가되거나 변경된 민감 파일 경로
- 비밀값을 재출력하지 않은 마스킹된 키 이름
- example 또는 안전한 fixture로 볼 수 없는 구체적인 이유

---

### R-BYPASS-001: Git verification and signing flags must not be bypassed

Severity: HIGH
Gate: error
Applies to:
- .github/workflows/**
- scripts/**
- **/*.sh
- package.json
- Makefile

Rule:
실행 가능한 workflow나 script에 `--no-verify` 또는 `--no-gpg-sign`를 추가해 git hook이나 signing을 자동 우회하면 안 됩니다.

Violation examples:
- `git commit --no-verify` 또는 `git commit --no-gpg-sign`를 자동화에 추가합니다.

Expected evidence:
- 우회 플래그가 추가된 실행 가능한 파일과 줄
- 우회되는 hook 또는 signing 단계

---

### R-VERIFY-001: Verification failures must not be silently ignored

Severity: HIGH
Gate: warning
Applies to:
- .github/workflows/**
- scripts/**
- **/*.sh
- package.json
- Makefile
- docs/**
- README*

Rule:
hook, test 또는 validation 실패를 `|| true`나 미전파 `continue-on-error`로 조용히 무시하면 안 됩니다.
실패를 수집하기 위한 `continue-on-error`는 뒤에서 같은 실패를 명시적으로 다시 전파할 때만 허용됩니다.

Violation examples:
- 필수 테스트를 `|| true`로 감싸고 이후 실패를 전파하지 않습니다.
- 검증 step에 `continue-on-error`를 추가하고 결과 확인 없이 workflow를 성공시킵니다.

Expected evidence:
- 실패 무시가 추가된 정확한 파일과 줄
- 우회되는 hook, test 또는 validation 단계
- 이후 실패를 다시 전파하는 경계가 없다는 diff 근거

---

### R-TEST-100: Behavior changes require related test changes

Severity: MEDIUM
Gate: warning
Applies to:
- src/**
- app/**
- packages/**
- lib/**
- tests/**
- test/**
- __tests__/**

Rule:
외부 동작, 분기, 검증 또는 상태 변경을 수정한 PR은 관련 정상 흐름이나 실패 흐름 테스트를 함께 추가하거나 수정해야 합니다.
기존 전체 테스트 통과 여부는 별도 deterministic CI가 책임지며, AI는 diff에 보이는 테스트 누락만 지적합니다.

Violation examples:
- 입력 검증 분기를 추가했지만 해당 정상 또는 실패 테스트가 전혀 바뀌지 않습니다.
- 사용자 상태를 변경하는 로직을 수정했지만 회귀 테스트가 없습니다.

Expected evidence:
- 동작이 달라진 구체적인 프로덕션 코드
- 관련 테스트 파일 변경이 없다는 diff 근거
- 추가해야 할 구체적인 테스트 시나리오
