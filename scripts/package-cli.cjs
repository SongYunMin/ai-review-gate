const { chmodSync, copyFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const { name, version, description, dependencies } = require('../package.json');

// 데모 서버와 개발 도구는 배포 대상에서 제외합니다.
const assets = [
  'contracts/default.md',
  'contracts/company-global.md',
  'prompts/code-review-system.md',
  'examples/ai-review-gate.json',
  'demo/mock-review-result.json',
  'README.md',
];
for (const file of assets) {
  mkdirSync(dirname('dist/' + file), { recursive: true });
  copyFileSync(file, 'dist/' + file);
}

const manifest = {
  name, version, description,
  bin: { 'ai-review-gate': 'scripts/ai-review.js' },
  engines: { node: '>=22' },
  files: ['scripts/*.js', 'schemas/*.js', ...assets],
  dependencies: { openai: dependencies.openai, zod: dependencies.zod },
};
chmodSync('dist/scripts/ai-review.js', 0o755);
writeFileSync('dist/package.json', JSON.stringify(manifest, null, 2) + '\n');
