import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyRuleConfig, parseReviewConfig } from '../scripts/review-config';
import { formatRulesForPrompt, parseReviewContract } from '../scripts/parse-review-contract';
import { reviewChanges } from '../scripts/review-engine';

const markdown = readFileSync('contracts/default.md', 'utf8');
const rules = parseReviewContract(markdown);
const example = readFileSync('examples/ai-review-gate.json', 'utf8');

describe('ai-review-gate.json', () => {
  it('파일이 없으면 Gemini와 한국어를 유지한다', () => {
    expect(parseReviewConfig()).toEqual({ provider: 'gemini', language: 'ko', rules: {} });
  });

  it.each([
    '', 'null', '{"language":"unknown"}', '{"provider":"unknown"}', '{"model":" "}',
    '{"apiKey":"never-print"}', '{"baseURL":"never-print"}', '{"rules":{"R-SEC-001":"pass"}}',
    '{"rules":{"unsafe":"off"}}', '{"rules":{"R-NEW-001":{"title":"never-print"}}}',
  ])('잘못된 설정 #%#을 입력 원문 없이 거부한다', (input) => {
    expect(() => parseReviewConfig(input)).toThrow(/ai-review-gate.json/);
    expect(() => parseReviewConfig(input)).not.toThrow(/never-print/);
  });

  it('새 규칙, 비활성화, 경고 변경을 동시에 반영한다', () => {
    const config = parseReviewConfig(example);
    const resolved = applyRuleConfig(rules, {
      ...config.rules, 'R-VERIFY-001': 'off', 'R-BYPASS-001': 'warning',
    });
    expect(formatRulesForPrompt(resolved)).not.toContain('R-VERIFY-001');
    expect(resolved.find((rule) => rule.ruleId === 'R-BYPASS-001')?.gate).toBe('warning');
    expect(resolved.find((rule) => rule.ruleId === 'R-DOC-001')?.source).toBe('ai-review-gate.json');
    expect(() => applyRuleConfig(rules, { 'R-TYPO-001': 'off' })).toThrow(/R-TYPO/);
    expect(() => applyRuleConfig([], {})).toThrow(/활성화/);
    expect(() => applyRuleConfig(resolved, config.rules)).toThrow(/기존 규칙/);
  });

  it('새 error 규칙은 정적 근거가 없으면 advisory로 남긴다', async () => {
    const config = parseReviewConfig(example);
    const result = await reviewChanges({
      config: { ...config, language: 'en', rules: { 'R-TEST-100': 'error' } },
      contractDocuments: [{ source: 'default.md', markdown }],
      diff: 'diff --git a/src/x.py b/src/x.py\n+print(42)',
      changedFiles: ['src/x.py'],
      evaluate: async () => ({
        summary: 'blocked', shouldBlockMerge: true, overallRisk: 'HIGH',
        violations: [{
          ruleId: 'R-TEST-100', ruleTitle: 'Test', category: 'TEST_GAP', severity: 'HIGH',
          gate: 'error', confidence: 'HIGH', violated: true, file: 'src/x.py', lineHint: '1',
          evidence: 'New output', problem: 'Missing test', suggestion: 'Add regression test',
        }],
      }),
    });
    expect(result.shouldBlockMerge).toBe(false);
    expect(result.violations[0].enforcement).toBe('advisory');
    expect(result.summary).toBe('Verified violations: 1.');
  });
});
