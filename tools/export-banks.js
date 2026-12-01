#!/usr/bin/env node
/**
 * Packs local subjects (banks/local.js) into portable import JSON files:
 *   node tools/export-banks.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, '題庫匯入檔');
const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml'
};

function loadScript(file, sandbox) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
}

const sandbox = vm.createContext({});
sandbox.window = sandbox;
loadScript(path.join(ROOT, 'banks', 'index.js'), sandbox);
const localFile = path.join(ROOT, 'banks', 'local.js');
if (!fs.existsSync(localFile)) {
  console.error('找不到 banks/local.js，沒有本機題庫可以匯出。');
  process.exit(1);
}
loadScript(localFile, sandbox);

const wanted = process.argv.slice(2);
const subjects = sandbox.DiffHelper.SUBJECTS.filter((s) => wanted.length === 0 || wanted.includes(s.id));
if (subjects.length === 0) {
  console.error(`找不到題庫：${wanted.join(', ')}`);
  process.exit(1);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

subjects.forEach((subject) => {
  loadScript(path.join(ROOT, subject.dataFile), sandbox);
  const questions = JSON.parse(JSON.stringify(sandbox.DiffHelper.questionBank[subject.id] || []));
  const taxonomy = JSON.parse(JSON.stringify(sandbox.DiffHelper.taxonomyBank[subject.id] || {}));
  const images = {};

  const embed = (src) => {
    if (!src || /^(data:|https?:)/.test(src)) return src;
    const file = path.join(ROOT, src);
    if (!fs.existsSync(file)) return src;
    const key = path.basename(src);
    if (!images[key]) {
      const mime = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      images[key] = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
    }
    return key;
  };

  questions.forEach((q) => {
    q.image = embed(q.image);
    if (Array.isArray(q.panelImages)) {
      q.panelImages = q.panelImages.map(embed);
    }
  });

  const meta = { id: subject.id, name: subject.name };
  ['subtitle', 'description', 'lineages', 'lineageLabels'].forEach((k) => {
    if (subject[k] !== undefined) meta[k] = subject[k];
  });

  const bank = {
    format: 'diffhelper-bank',
    version: 1,
    updatedAt: new Date().toISOString(),
    subject: meta,
    taxonomy,
    images,
    questions
  };

  const outFile = path.join(OUT_DIR, `${subject.id}.json`);
  fs.writeFileSync(outFile, JSON.stringify(bank));
  const mb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2);
  console.log(`✓ ${subject.id}：${questions.length} 題、${Object.keys(images).length} 張圖 → 題庫匯入檔/${subject.id}.json（${mb} MB）`);
});
