import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

describe('별도 프로젝트에서 리뷰 실행', () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), 'review-project-'));
    writeFileSync(path.join(cwd, 'change.patch'), [
      'diff --git a/.env b/.env',
      '--- /dev/null',
      '+++ b/.env',
      '@@ -0,0 +1 @@',
      '+PLACEHOLDER=value',
    ].join('\n'));
  });

  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  const run = (settings: NodeJS.ProcessEnv = {}, args = ['--diff-file', 'change.patch']) =>
    spawnSync(process.execPath, [
      '--import', require.resolve('tsx'),
      path.resolve('scripts/ai-review.ts'),
      ...args,
    ], {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, AI_REVIEW_ENFORCE: '1', ...settings },
    });

  const report = () => readFileSync(path.join(cwd, 'reports/review-report.md'), 'utf8');

  it('init이 정상 설정을 생성하고 재실행 시 기존 파일을 보존한다', () => {
    const file = path.join(cwd, 'ai-review-gate.json');
    expect(run({}, ['init']).status).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ language: 'ko', provider: 'gemini' });
    writeFileSync(file, '{"language":"en"}');
    expect(run({}, ['init']).status).toBe(2);
    expect(readFileSync(file, 'utf8')).toBe('{"language":"en"}');
  });

  it('설정 파일에 명시한 프로젝트 계약이 없으면 실패한다', () => {
    writeFileSync(path.join(cwd, 'ai-review-gate.json'), '{"contractPaths":["missing.md"]}');
    const result = run();
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('missing.md');
  });

  it('프로젝트 설정과 모델 없이 기본 규칙으로 민감 파일을 차단한다', () => {
    const result = run();
    expect(result.status, result.stderr).toBe(10);
    expect(report()).toContain('contracts/default.md > R-SEC-001');
  });

  it('공통 규칙을 기본 규칙 위에 적용하고 프로젝트가 다시 교체할 수 있다', () => {
    const shared = [
      '## Review Contract',
      '### R-SEC-001: Shared',
      'Severity: HIGH',
      'Gate: error',
      'Applies to:',
      '- **',
      'Rule:',
      '민감 파일 금지',
      'Expected evidence:',
      '- 경로',
    ].join('\n');
    writeFileSync(path.join(cwd, 'shared.md'), shared);
    const settings = { AI_REVIEW_SHARED_CONTRACT_PATH: 'shared.md' };
    expect(run(settings).status).toBe(10);
    expect(report()).toContain('shared.md > R-SEC-001');
    writeFileSync(path.join(cwd, 'AGENTS.md'), shared.replace('Shared', 'Project'));
    expect(run(settings).status).toBe(10);
    expect(report()).toContain('AGENTS.md > R-SEC-001');
  });

  it('명시한 공통 문서가 없거나 잘못된 경우 기본값으로 조용히 넘어가지 않는다', () => {
    const settings = { AI_REVIEW_SHARED_CONTRACT_PATH: 'missing.md' };
    expect(run(settings).stderr).toContain('missing.md');
    writeFileSync(path.join(cwd, 'missing.md'), '일반 문서');
    expect(run(settings).stderr).toContain('## Review Contract');
    expect(run({ AI_REVIEW_SHARED_CONTRACT_PATH: '../outside.md' }).status).toBe(2);
  });

  it('영문 설정을 정적 검사와 보고서에 적용한다', () => {
    writeFileSync(path.join(cwd, 'ai-review-gate.json'), '{"language":"en"}');
    expect(run().status).toBe(10);
    expect(report()).toContain('New sensitive file');
    expect(report()).not.toMatch(/[가-힣]/);
  });

  it('다른 제공자의 키를 대신 사용하지 않는다', () => {
    writeFileSync(path.join(cwd, 'ai-review-gate.json'), JSON.stringify({
      provider: 'openai', model: 'test', rules: { 'R-SEC-001': 'off' },
    }));
    const result = run({ GEMINI_API_KEY: 'mock' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('OPENAI_API_KEY');
  });

  it('기존 전역 계약 교체 설정을 지원한다', () => {
    expect(run({ AI_REVIEW_GLOBAL_CONTRACT_FILE: 'contracts/company-global.md' }).status).toBe(10);
    expect(report()).toContain('contracts/company-global.md > R-SEC-001');
  });
});
