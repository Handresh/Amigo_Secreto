import { mkdir, readFile, writeFile } from 'node:fs/promises';

const html = await readFile(process.argv[2] ?? 'dist/index.html', 'utf8');
const worker = await readFile('worker.mjs', 'utf8');
await mkdir('dist/server', { recursive: true });
await writeFile('dist/server/index.js', `const HTML = ${JSON.stringify(html)};\n${worker}`);
