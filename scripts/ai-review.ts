#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import {
  ModelReviewResultSchema,
  type ModelReviewResult,
  type ReviewResult,
  severityOrder,
} from '../schemas/review-result.schema';
import { configFile, parseReviewConfig, type ReviewConfig } from './review-config';
import { buildReviewPrompt } from './build-review-prompt';
import { reviewChanges, type ReviewInput } from './review-engine';
import {
  assertDiffWithinLimit,
  assertValidContractPaths,
  loadGitHubPullRequestInput,
  readBaseFile,
} from './github-pull-request-input';
import { resolveReviewExitCode } from './review-exit-code';
import type { ReviewContractDocument, ReviewRule } from './parse-review-contract';
import {
  defaultReviewReportPath,
  defaultReviewResultPath,
  resolveGateDecision,
  writeReviewReport,
} from './render-review-report';

type CliOptions = {
  diffFile?: string;
  ciContextFile?: string;
  ci: boolean;
  githubPr: boolean;
};

const defaultMaxDiffBytes = 500_000;
const defaultMaxChangedFiles = 200;
const geminiOpenAiBaseUrl = 'https://generativelanguage.googleapis.com/v1beta/openai/';
const operationalErrorExitCode = 2;

const parseArgs = (argv: string[]): CliOptions => {
  const options: CliOptions = { ci: false, githubPr: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--ci') {
      options.ci = true;
      continue;
    }

    if (arg === '--github-pr') {
      options.githubPr = true;
      continue;
    }

    if (arg === '--diff-file') {
      const diffFile = argv[index + 1];

      if (!diffFile) {
        throw new Error('--diff-file 옵션에는 파일 경로가 필요합니다.');
      }

      options.diffFile = diffFile;
      index += 1;
      continue;
    }

    if (arg === '--ci-context-file') {
      const ciContextFile = argv[index + 1];

      if (!ciContextFile) {
        throw new Error('--ci-context-file 옵션에는 파일 경로가 필요합니다.');
      }

      options.ciContextFile = ciContextFile;
      index += 1;
      continue;
    }

    throw new Error(`알 수 없는 인자입니다: ${arg}`);
  }

  if (options.githubPr && (options.diffFile || options.ci)) {
    throw new Error('--github-pr은 --diff-file 또는 --ci와 함께 사용할 수 없습니다.');
  }

  return options;
};

const runGit = (args: string[]): string =>
  execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const parsePositiveInteger = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name}은 양의 정수여야 합니다.`);
  }

  return parsed;
};

const parseContractPaths = (value: string | undefined): string[] =>
  (value ?? 'AGENTS.md,CLAUDE.md')
    .split(/[\n,]/)
    .map((contractPath) => contractPath.trim())
    .filter(Boolean);

const readOptionalFile = async (filePath: string): Promise<string | undefined> => {
  try {
    const resolved = await realpath(filePath);
    const relative = path.relative(await realpath(process.cwd()), resolved);
    if (relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
      throw new Error('설정과 계약은 저장소 내부 파일만 사용할 수 있습니다.');
    }
    return await readFile(resolved, 'utf8');
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }
};

const resolveToolPath = (relativeOrAbsolutePath: string): string => {
  if (path.isAbsolute(relativeOrAbsolutePath)) {
    return relativeOrAbsolutePath;
  }

  const toolRoot = process.env.AI_REVIEW_TOOL_ROOT ?? path.resolve(__dirname, '..');
  return path.resolve(toolRoot, relativeOrAbsolutePath);
};

const readGlobalContract = async (): Promise<ReviewContractDocument> => {
  const configuredPath = process.env.AI_REVIEW_GLOBAL_CONTRACT_FILE ?? 'contracts/default.md';

  return {
    source: configuredPath,
    markdown: await readFile(resolveToolPath(configuredPath), 'utf8'),
    required: true,
  };
};

export const parseChangedFilesFromDiff = (diff: string): string[] => {
  const changedFiles = new Set<string>();

  for (const line of diff.split(/\r?\n/)) {
    const match = /^diff --git a\/(.+) b\/(.+)$/.exec(line);

    if (match) {
      changedFiles.add(match[1]);
      changedFiles.add(match[2]);
    }
  }

  return [...changedFiles];
};

const readLocalProjectContracts = async (contractPaths: string[]): Promise<ReviewContractDocument[]> => {
  const documents: ReviewContractDocument[] = [];

  for (const contractPath of contractPaths) {
    const markdown = await readOptionalFile(path.resolve(process.cwd(), contractPath));

    if (markdown !== undefined) {
      documents.push({ source: contractPath, markdown });
    }
  }

  return documents;
};

const readLocalDiff = async (options: CliOptions): Promise<string> => {
  if (options.diffFile) {
    return readFile(options.diffFile, 'utf8');
  }

  if (options.ci) {
    const baseRef = process.env.PR_BASE_SHA ?? process.env.GITHUB_BASE_REF;
    const headRef = process.env.PR_HEAD_SHA ?? process.env.GITHUB_SHA ?? 'HEAD';

    if (!baseRef) {
      throw new Error('CI 모드에는 PR_BASE_SHA 또는 GITHUB_BASE_REF가 필요합니다.');
    }

    return runGit(['diff', `${baseRef}...${headRef}`]);
  }

  const unstagedDiff = runGit(['diff']);
  const stagedDiff = runGit(['diff', '--cached']);
  return [unstagedDiff, stagedDiff].filter(Boolean).join('\n');
};

const readGitHubContext = async () => {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;

  if (!eventPath || !repository || !token) {
    throw new Error('--github-pr에는 GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GITHUB_TOKEN이 필요합니다.');
  }

  const event = JSON.parse(await readFile(eventPath, 'utf8')) as {
    pull_request?: {
      number?: unknown;
      base?: { sha?: unknown };
    };
  };
  const pullNumber = event.pull_request?.number;
  const baseSha = event.pull_request?.base?.sha;

  if (typeof pullNumber !== 'number' || typeof baseSha !== 'string' || !baseSha) {
    throw new Error('GitHub event에 pull_request.number 또는 pull_request.base.sha가 없습니다.');
  }

  return {
    apiUrl: process.env.GITHUB_API_URL ?? 'https://api.github.com',
    token,
    repository,
    pullNumber,
    baseSha,
  };
};

const readReviewInput = async (options: CliOptions): Promise<ReviewInput & { config: ReviewConfig }> => {
  const github = options.githubPr ? await readGitHubContext() : undefined;
  const config = parseReviewConfig(
    github ? await readBaseFile(github, configFile) : await readOptionalFile(configFile),
  );
  const sharedPath = config.sharedContractPath ?? process.env.AI_REVIEW_SHARED_CONTRACT_PATH?.trim();
  const projectPaths = config.contractPaths ?? parseContractPaths(process.env.AI_REVIEW_PROJECT_CONTRACT_PATHS);
  const contractPaths = sharedPath
    ? [sharedPath, ...projectPaths.filter((file) => file !== sharedPath)]
    : projectPaths;
  assertValidContractPaths(contractPaths);
  const maxDiffBytes = parsePositiveInteger(
    process.env.AI_REVIEW_MAX_DIFF_BYTES,
    defaultMaxDiffBytes,
    'AI_REVIEW_MAX_DIFF_BYTES',
  );
  const maxChangedFiles = parsePositiveInteger(
    process.env.AI_REVIEW_MAX_CHANGED_FILES,
    defaultMaxChangedFiles,
    'AI_REVIEW_MAX_CHANGED_FILES',
  );
  const globalContract = await readGlobalContract();

  const input = github
    ? await loadGitHubPullRequestInput({ ...github, contractPaths, maxDiffBytes, maxChangedFiles })
    : await readLocalReviewInput(options, contractPaths, maxDiffBytes, maxChangedFiles);

  // 자동 탐색 문서는 선택 사항이고 JSON에서 명시한 규칙 파일은 필수입니다.
  for (const file of [sharedPath, ...(config.contractPaths ?? [])]) {
    if (!file) continue;
    const document = input.contracts.find((entry) => entry.source === file);
    if (!document) throw new Error(`계약 파일을 찾을 수 없습니다: ${file}`);
    document.required = true;
  }

  return {
    config,
    diff: input.diff,
    changedFiles: input.changedFiles,
    contractDocuments: [globalContract, ...input.contracts],
  };
};

const readLocalReviewInput = async (
  options: CliOptions,
  contractPaths: string[],
  maxDiffBytes: number,
  maxChangedFiles: number,
) => {
  const diff = await readLocalDiff(options);
  assertDiffWithinLimit(diff, maxDiffBytes);
  const changedFiles = parseChangedFilesFromDiff(diff);

  if (changedFiles.length > maxChangedFiles) {
    throw new Error(
      `PR 변경 파일 수 ${changedFiles.length}개가 허용 한도 ${maxChangedFiles}개를 초과했습니다.`,
    );
  }

  return {
    diff,
    changedFiles,
    contracts: await readLocalProjectContracts(contractPaths),
  };
};

const readOptionalCiContext = async (options: CliOptions): Promise<string | undefined> => {
  if (!options.ciContextFile) {
    return undefined;
  }

  return readFile(options.ciContextFile, 'utf8');
};

const readMockReviewResult = async (): Promise<ModelReviewResult> => {
  const rawMock = await readFile(resolveToolPath('demo/mock-review-result.json'), 'utf8');
  return ModelReviewResultSchema.parse(JSON.parse(rawMock));
};

const requestReviewFromModel = async (
  config: ReviewConfig,
  reviewRules: ReviewRule[],
  diff: string,
  ciContext?: string,
): Promise<ModelReviewResult> => {
  const gemini = config.provider === 'gemini';
  const prefix = gemini ? 'GEMINI' : 'OPENAI';
  const apiKey = process.env[`${prefix}_API_KEY`];
  const model = config.model ?? process.env[`${prefix}_MODEL`];
  if (!apiKey) throw new Error(`${prefix}_API_KEY가 없습니다.`);
  if (!model?.trim()) throw new Error(`${configFile}의 model 또는 ${prefix}_MODEL을 지정하세요.`);

  const client = new OpenAI({
    apiKey,
    baseURL: gemini ? process.env.GEMINI_BASE_URL ?? geminiOpenAiBaseUrl : 'https://api.openai.com/v1',
    maxRetries: 0,
  });
  const template = await readFile(resolveToolPath('prompts/code-review-system.md'), 'utf8');
  const systemPrompt = template.replace('{{LANGUAGE}}', config.language === 'en' ? 'English' : 'Korean');
  const completion = await client.chat.completions.parse({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: buildReviewPrompt(reviewRules, diff, ciContext),
      },
    ],
    response_format: zodResponseFormat(ModelReviewResultSchema, 'review_result'),
  });
  const parsedResult = completion.choices[0]?.message.parsed;

  if (!parsedResult) {
    throw new Error('모델이 structured violation result를 반환하지 않았습니다.');
  }

  return ModelReviewResultSchema.parse(parsedResult);
};

const printSummary = (result: ReviewResult): void => {
  const counts = severityOrder.map((severity) => {
    const count = result.violations.filter((violation) => violation.severity === severity).length;
    return `${severity}=${count}`;
  });

  console.log(
    [
      `위험도: ${result.overallRisk}`,
      `Gate decision: ${resolveGateDecision(result)}`,
      `structured violation result: ${result.violations.length}`,
      counts.join(', '),
    ].join(' | '),
  );
};

const main = async (): Promise<number> => {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === '--help') {
    console.log('ai-review-gate [init | review | --diff-file PATH | --ci | --github-pr] [--ci-context-file PATH]');
    return 0;
  }
  if (argv.length === 1 && argv[0] === 'init') {
    const initial = { ...parseReviewConfig(), model: null };
    await writeFile(configFile, `${JSON.stringify(initial, null, 2)}\n`, { flag: 'wx' });
    console.log(`${configFile} 생성 완료. model을 설정하고 제공자 API 키를 환경변수로 지정하세요.`);
    return 0;
  }
  const options = parseArgs(argv[0] === 'review' ? argv.slice(1) : argv);
  const { config, ...reviewInput } = await readReviewInput(options);
  const ciContext = await readOptionalCiContext(options);

  if (!reviewInput.diff.trim()) {
    throw new Error('Review Contract violation을 판정할 diff가 없습니다.');
  }

  const mockMode = process.env.AI_REVIEW_MOCK === '1';
  const result = await reviewChanges({
    ...reviewInput,
    ciContext,
    config,
    evaluate: mockMode ? readMockReviewResult : requestReviewFromModel.bind(null, config),
    evaluateBlocked: mockMode,
  });

  await mkdir(path.dirname(defaultReviewResultPath), { recursive: true });
  await writeFile(defaultReviewResultPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  await writeReviewReport(result, defaultReviewReportPath, {
    language: config.language,
    enforce: process.env.AI_REVIEW_ENFORCE === '1',
    ciContext,
  });
  printSummary(result);
  console.log(`저장 완료: ${defaultReviewResultPath}`);
  console.log(`저장 완료: ${defaultReviewReportPath}`);
  const exitCode = resolveReviewExitCode(result, process.env.AI_REVIEW_ENFORCE === '1');

  if (exitCode === 2) {
    console.error('AI 응답 일부가 계약 검증을 통과하지 못해 NOT_EVALUATED로 처리합니다.');
  } else if (exitCode === 10) {
    console.error('AI_REVIEW_ENFORCE=1이며 Review Gate decision이 BLOCKED입니다.');
  }

  return exitCode;
};

main()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = operationalErrorExitCode;
  });
