import { describe, expect, it } from 'vitest';
import { buildReviewPrompt } from '../scripts/build-review-prompt';
import { mergeReviewContracts, type ReviewRule } from '../scripts/parse-review-contract';

const rule: ReviewRule = {
  ruleId: 'R-SEC-001',
  source: 'contracts/default.md',
  title: 'Sensitive configuration files must not be committed',
  severity: 'CRITICAL',
  gate: 'error',
  appliesTo: ['**'],
  rule: '시크릿을 커밋하면 안 됩니다.',
  violationExamples: [],
  expectedEvidence: ['민감값을 제외한 파일 경로'],
};

describe('buildReviewPrompt', () => {
  it('일반 지침과 교체되거나 꺼진 규칙은 모델 입력에서 제외한다', () => {
    const markdown = [
      'internal-prelude',
      '## Review Contract',
      '### R-CHECK-001: Original',
      'Severity: MEDIUM',
      'Gate: warning',
      'Applies to:',
      '- **',
      'Rule:',
      '확인할 규칙',
      'Expected evidence:',
      '- 경로',
      '## Internal',
      '- internal-appendix',
    ].join('\n');
    const rules = mergeReviewContracts([
      { source: 'shared.md', markdown },
      { source: 'AGENTS.md', markdown: markdown.replace('Original', 'Active') },
    ]);
    const prompt = buildReviewPrompt([...rules, { ...rule, gate: 'off' }], 'diff');
    expect(prompt).toContain('R-CHECK-001: Active');
    expect(prompt).not.toMatch(/internal-prelude|internal-appendix|Original|R-SEC-001/);
  });

  it('contract, diff, CI context의 secret 형태를 모두 scrub한다', () => {
    const prompt = buildReviewPrompt(
      [{ ...rule, rule: 'clientSecret=contract-rule-secret-material' }],
      [
        'diff --git a/src/config.ts b/src/config.ts',
        '--- a/src/config.ts',
        '+++ b/src/config.ts',
        '@@ -0,0 +1 @@',
        '+const apiKey = "diff-secret-material";',
      ].join('\n'),
      'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456',
    );

    expect(prompt).not.toContain('diff-secret-material');
    expect(prompt).not.toContain('abcdefghijklmnopqrstuvwxyz123456');
    expect(prompt).not.toContain('contract-rule-secret-material');
    expect(prompt).toContain('AI_REVIEW_REDACTED');
    expect(prompt).toContain('Parsed Resolved Review Contract');
  });
});
