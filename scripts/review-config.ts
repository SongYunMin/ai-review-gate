import { z } from 'zod';
import type { ReviewRule } from './parse-review-contract';
import { ReviewGateSchema, SeveritySchema } from '../schemas/review-result.schema';

export const configFile = 'ai-review-gate.json';
const text = z.string().trim().min(1);
const ruleId = z.string().regex(/^R-[A-Z]+(?:-[A-Z]+)*-\d{3}$/);
const customRule = z.object({
  title: text,
  rule: text,
  severity: SeveritySchema,
  gate: ReviewGateSchema,
  appliesTo: z.array(text).min(1),
  expectedEvidence: z.array(text).min(1),
  violationExamples: z.array(text).default([]),
}).strict();

const schema = z.object({
  provider: z.enum(['gemini', 'openai']).default('gemini'),
  model: text.nullish(),
  language: z.enum(['ko', 'en']).default('ko'),
  sharedContractPath: text.optional(),
  contractPaths: z.array(text).optional(),
  rules: z.record(ruleId, z.union([ReviewGateSchema, customRule])).default({}),
}).strict();

export type ReviewConfig = z.infer<typeof schema>;
export type ReviewLanguage = ReviewConfig['language'];

export const parseReviewConfig = (raw?: string): ReviewConfig => {
  let value: unknown = {};
  if (raw !== undefined) {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new Error(`${configFile}의 JSON 형식이 잘못되었습니다.`);
    }
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    // 입력 원문과 잘못 입력한 시크릿은 로그에 남기지 않습니다.
    const field = result.error.issues[0].path[0] ?? 'root';
    throw new Error(`${configFile} 설정 오류 (${field}): 지원 필드와 값 형식을 확인하세요.`);
  }
  return result.data;
};

export const applyRuleConfig = (rules: ReviewRule[], settings: ReviewConfig['rules']): ReviewRule[] => {
  const resolved = new Map(rules.map((rule) => [rule.ruleId, rule]));
  for (const [id, setting] of Object.entries(settings)) {
    const existing = resolved.get(id);
    if (typeof setting === 'string') {
      if (!existing) throw new Error(`${configFile}: 정의되지 않은 규칙입니다: ${id}`);
      resolved.set(id, { ...existing, gate: setting });
    } else {
      if (existing) throw new Error(`${configFile}: 기존 규칙은 gate 값만 설정할 수 있습니다: ${id}`);
      resolved.set(id, { ...setting, ruleId: id, source: configFile });
    }
  }
  const result = [...resolved.values()];
  if (!result.some((rule) => rule.gate !== 'off')) throw new Error('활성화된 리뷰 규칙이 없습니다.');
  return result;
};
