import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const execute = promisify(execFile);

it('GitHub base의 설정과 규칙을 읽고 지정한 모델과 언어로 한 번만 요청한다', async () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'review-github-'));
  const config = {
    ...JSON.parse(readFileSync('examples/ai-review-gate.json', 'utf8')),
    language: 'en',
    model: 'base-model',
    contractPaths: ['policy.md'],
  };
  config.rules['R-VERIFY-001'] = 'off';
  const urls: string[] = [];
  const bodies: string[] = [];
  const server = createServer(async (request, response) => {
    const url = request.url!;
    urls.push(url);
    response.setHeader('Content-Type', 'application/json');
    if (url.endsWith('/pulls/1')) return response.end('diff --git a/src/app.py b/src/app.py\n+print(1)');
    if (url.includes('/files?')) return response.end('[{"filename":"src/app.py"}]');
    if (url.includes('/contents/')) {
      const doc = url.includes('policy.md')
        ? 'internal-notes\n' + readFileSync('contracts/default.md', 'utf8')
        : JSON.stringify(config);
      return response.end(JSON.stringify({
        type: 'file', encoding: 'base64', content: Buffer.from(doc).toString('base64'),
      }));
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    bodies.push(body);
    const content = JSON.stringify({
      summary: 'ok', overallRisk: 'LOW', shouldBlockMerge: false, violations: [],
    });
    return response.end(JSON.stringify({
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
    }));
  });

  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('테스트 서버 시작 실패');
    const url = `http://127.0.0.1:${address.port}`;
    writeFileSync(path.join(cwd, 'ai-review-gate.json'), 'invalid-local-config');
    writeFileSync(path.join(cwd, 'event.json'), JSON.stringify({
      pull_request: { number: 1, base: { sha: 'trusted' } },
    }));
    await execute(process.execPath, [
      '--import', require.resolve('tsx'), path.resolve('scripts/ai-review.ts'), '--github-pr',
    ], {
      cwd,
      env: {
        PATH: process.env.PATH,
        GITHUB_EVENT_PATH: 'event.json',
        GITHUB_REPOSITORY: 'test/project',
        GITHUB_TOKEN: 'mock',
        GITHUB_API_URL: url,
        GEMINI_BASE_URL: url,
        GEMINI_API_KEY: 'mock',
        GEMINI_MODEL: 'fallback',
      },
    });
    expect(urls.filter((url) => url.includes('/contents/'))).toEqual([
      '/repos/test/project/contents/ai-review-gate.json?ref=trusted',
      '/repos/test/project/contents/policy.md?ref=trusted',
    ]);
    expect(bodies).toHaveLength(1);
    const payload = JSON.parse(bodies[0]);
    expect(payload.model).toBe('base-model');
    expect(payload.messages[0].content).toContain('written in English');
    expect(payload.messages[1].content).toContain('R-DOC-001');
    expect(bodies[0]).not.toMatch(/R-VERIFY-001|internal-notes|invalid-local-config/);
    expect(readFileSync(path.join(cwd, 'reports/review-report.md'), 'utf8')).toContain('No verified violations.');
  } finally {
    server.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});
