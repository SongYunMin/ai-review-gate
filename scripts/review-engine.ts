import { applyRuleConfig, type ReviewConfig } from './review-config';
import type { ModelReviewResult, ReviewResult } from '../schemas/review-result.schema';
import {
  evaluateDeterministicViolations,
  hasBlockingDeterministicViolation,
} from './deterministic-review';
import { normalizeReviewResult } from './normalize-review-result';
import { mergeReviewContracts, type ReviewContractDocument, type ReviewRule } from './parse-review-contract';

export type ReviewInput = {
  diff: string;
  changedFiles: string[];
  contractDocuments: ReviewContractDocument[];
};

type ReviewOptions = ReviewInput & {
  config: ReviewConfig;
  evaluate: (rules: ReviewRule[], diff: string, ciContext?: string) => Promise<ModelReviewResult>;
  ciContext?: string;
  evaluateBlocked?: boolean;
};

export const reviewChanges = async ({
  contractDocuments,
  diff,
  changedFiles,
  config,
  evaluate,
  ciContext,
  evaluateBlocked = false,
}: ReviewOptions): Promise<ReviewResult> => {
  const reviewRules = applyRuleConfig(mergeReviewContracts(contractDocuments), config.rules);
  const deterministicViolations = evaluateDeterministicViolations(diff, changedFiles, reviewRules, config.language);
  // 차단 근거가 있으면 기본적으로 외부 평가를 호출하지 않습니다.
  const blocked = hasBlockingDeterministicViolation(deterministicViolations);
  const evaluated = blocked && !evaluateBlocked
    ? {
        summary: '결정론적 Review Contract 위반이 감지되었습니다.',
        overallRisk: 'LOW',
        shouldBlockMerge: false,
        violations: [],
      }
    : await evaluate(reviewRules, diff, ciContext);

  return normalizeReviewResult(
    { ...evaluated, violations: [...deterministicViolations, ...evaluated.violations] },
    reviewRules,
    changedFiles,
    deterministicViolations,
    config.language,
  );
};
