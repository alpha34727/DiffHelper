/* DiffHelper IndexedDB Bank Store, Validator & HTML Sanitizer */
(function (global) {
  'use strict';

  const DiffHelper = (global.DiffHelper = global.DiffHelper || {});

  const DB_NAME = 'diffhelper-banks-v1';
  const DB_VERSION = 1;
  const STORE_NAME = 'banks';
  const BANK_FORMAT = 'diffhelper-bank';

  const ALLOWED_TAGS = new Set([
    'b', 'strong', 'i', 'em', 'u', 'code', 'br', 'p', 'ul', 'ol', 'li',
    'span', 'sub', 'sup', 'mark', 'small'
  ]);

  const ALLOWED_QTYPES = new Set([
    'cell', 'cell_id', 'inclusion', 'morphology', 'morphology_abnormality', 'disease', 'comparison'
  ]);

  const ALLOWED_SOURCE_TYPES = new Set(['lab_photo', 'slides', 'atlas_curated']);

  let _dbPromise = null;
  let _activeObjectUrls = [];

  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error('此瀏覽器不支援 IndexedDB'));
        return;
      }
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('開啟 IndexedDB 失敗'));
    });
    return _dbPromise;
  }

  function sanitizeHtml(input) {
    if (input === null || input === undefined) return '';
    const str = String(input);
    if (!str.includes('<')) return str;
    if (typeof DOMParser === 'undefined') {
      return str.replace(/<[^>]*>/g, '');
    }
    const doc = new DOMParser().parseFromString(`<div>${str}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    if (!root) return '';

    function walk(node) {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        if (child.nodeType === 1) {
          const tag = child.tagName.toLowerCase();
          if (!ALLOWED_TAGS.has(tag)) {
            if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object') {
              child.remove();
            } else {
              const frag = doc.createDocumentFragment();
              walk(child);
              while (child.firstChild) frag.appendChild(child.firstChild);
              child.replaceWith(frag);
            }
          } else {
            for (const attr of Array.from(child.attributes)) {
              const name = attr.name.toLowerCase();
              if (name !== 'class' && name !== 'title') {
                child.removeAttribute(attr.name);
              }
            }
            walk(child);
          }
        } else if (child.nodeType !== 3) {
          child.remove();
        }
      }
    }
    walk(root);
    return root.innerHTML;
  }

  function safeString(val, fallback = '') {
    if (val === null || val === undefined) return fallback;
    return String(val).trim();
  }

  function sanitizeColor(color, fallback = '#dfe3e8') {
    const c = safeString(color, fallback);
    if (/^#[0-9a-fA-F]{3,8}$/.test(c)) return c;
    if (/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/.test(c)) return c;
    return fallback;
  }

  function normalizeTarget(t) {
    if (!t || typeof t !== 'object') return null;
    if (t.x === undefined || t.y === undefined) {
      return {
        mode: safeString(t.mode || 'field')
      };
    }
    const x = Number(t.x);
    const y = Number(t.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return { mode: safeString(t.mode || 'field') };
    }
    const clampedX = Math.max(0.01, Math.min(0.99, x));
    const clampedY = Math.max(0.01, Math.min(0.99, y));
    const rawR = t.r !== undefined ? t.r : t.radius;
    const r = Number.isFinite(Number(rawR)) ? Math.max(0.03, Math.min(0.45, Number(rawR))) : 0.085;
    const siblings = Array.isArray(t.siblings)
      ? t.siblings
          .filter((s) => s && Number.isFinite(Number(s.x)) && Number.isFinite(Number(s.y)))
          .map((s) => {
            const sr = s.r !== undefined ? s.r : s.radius;
            const letter = safeString(s.letter || s.label);
            return {
              letter,
              label: letter,
              x: Math.max(0.01, Math.min(0.99, Number(s.x))),
              y: Math.max(0.01, Math.min(0.99, Number(s.y))),
              r: Number.isFinite(Number(sr)) ? Math.max(0.03, Math.min(0.45, Number(sr))) : 0.08,
              answer: safeString(s.answer),
              chineseName: safeString(s.chineseName),
              isTarget: Boolean(s.isTarget)
            };
          })
      : [];
    const letter = safeString(t.letter || t.originalLabel || t.label);
    return {
      mode: safeString(t.mode || 'point'),
      x: clampedX,
      y: clampedY,
      r,
      radius: r,
      letter,
      originalLabel: letter,
      groupId: safeString(t.groupId),
      siblings
    };
  }

  function normalizeAugPolicy(p) {
    const src = p && typeof p === 'object' ? p : {};
    return {
      allowRotate: src.allowRotate !== false,
      allowFlip: src.allowFlip !== false,
      allowZoom: src.allowZoom !== false,
      minZoom: Number.isFinite(Number(src.minZoom)) ? Math.max(0.6, Math.min(1.5, Number(src.minZoom))) : 1.0,
      maxZoom: Number.isFinite(Number(src.maxZoom)) ? Math.max(1.0, Math.min(2.0, Number(src.maxZoom))) : 1.32
    };
  }

  function normalizeMorphology(m) {
    if (!m || typeof m !== 'object') return null;
    const out = {
      size: safeString(m.size),
      ncRatio: safeString(m.ncRatio),
      nucleus: safeString(m.nucleus),
      chromatin: safeString(m.chromatin),
      cytoplasm: safeString(m.cytoplasm),
      granulesInclusions: safeString(m.granulesInclusions),
      keyFeature: safeString(m.keyFeature)
    };
    const hasAny = Object.values(out).some(Boolean);
    return hasAny ? out : null;
  }

  function normalizeQuestion(q, idx) {
    if (!q || typeof q !== 'object') return null;
    const id = safeString(q.id || `q_${idx + 1}`);
    const canonicalAnswer = safeString(q.canonicalAnswer || q.answer);
    if (!canonicalAnswer) return null;

    const qType = ALLOWED_QTYPES.has(q.qType) ? q.qType : 'cell_id';
    const sourceType = ALLOWED_SOURCE_TYPES.has(q.sourceType) ? q.sourceType : 'lab_photo';
    const acceptedSynonyms = Array.isArray(q.acceptedSynonyms)
      ? Array.from(new Set(q.acceptedSynonyms.map((s) => safeString(s)).filter(Boolean)))
      : [];

    const panelImages = Array.isArray(q.panelImages)
      ? q.panelImages
          .map((p) => {
            if (typeof p === 'string') {
              const img = safeString(p);
              return img ? { image: img, bgColor: sanitizeColor(q.bgColor), caption: '' } : null;
            }
            if (p && (p.image || p.src)) {
              return {
                image: safeString(p.image || p.src),
                bgColor: sanitizeColor(p.bgColor || q.bgColor),
                caption: safeString(p.caption)
              };
            }
            return null;
          })
          .filter(Boolean)
      : [];

    const confusedWith = Array.isArray(q.confusedWith)
      ? q.confusedWith.map((c) => safeString(c)).filter(Boolean)
      : [];

    const legacyTags = Array.isArray(q.tags) ? q.tags.map((t) => safeString(t)).filter(Boolean) : [];

    return {
      id,
      qType,
      lineage: safeString(q.lineage, 'RBC'),
      diseaseContext: safeString(q.diseaseContext, ''),
      specimen: safeString(q.specimen, 'PB'),
      sourceType,
      sourceBatch: safeString(q.sourceBatch, ''),
      prompt: sanitizeHtml(q.prompt || '請辨識此血球或顯微構造之英文名稱：'),
      canonicalAnswer,
      acceptedSynonyms,
      chineseName: safeString(q.chineseName),
      image: safeString(q.image),
      bgColor: sanitizeColor(q.bgColor),
      target: normalizeTarget(q.target),
      augPolicy: normalizeAugPolicy(q.augPolicy),
      morphology: normalizeMorphology(q.morphology),
      confusedWith,
      explanation: sanitizeHtml(q.explanation),
      ref: safeString(q.ref),
      panelImages,
      tags: legacyTags,
      multiCell: Boolean(q.multiCell)
    };
  }

  function normalizeTaxonomy(taxObj) {
    if (!taxObj || typeof taxObj !== 'object') return {};
    const out = {};
    for (const [key, val] of Object.entries(taxObj)) {
      if (!val || typeof val !== 'object') continue;
      out[key] = {
        canonicalAnswer: safeString(val.canonicalAnswer || key),
        acceptedSynonyms: Array.isArray(val.acceptedSynonyms)
          ? val.acceptedSynonyms.map((s) => safeString(s)).filter(Boolean)
          : [],
        chineseName: safeString(val.chineseName),
        lineage: safeString(val.lineage, 'RBC'),
        qType: ALLOWED_QTYPES.has(val.qType) ? val.qType : 'cell_id',
        diseaseContext: safeString(val.diseaseContext),
        specimen: safeString(val.specimen, 'PB'),
        confusedWith: Array.isArray(val.confusedWith)
          ? val.confusedWith.map((c) => safeString(c)).filter(Boolean)
          : [],
        morphology: normalizeMorphology(val.morphology),
        explanation: sanitizeHtml(val.explanation),
        ref: safeString(val.ref)
      };
    }
    return out;
  }

  function normalizeBank(rawObj, opts = {}) {
    if (!rawObj || typeof rawObj !== 'object') {
      throw new Error('題庫檔案格式錯誤：必須為 JSON 物件');
    }

    const subj = rawObj.subject && typeof rawObj.subject === 'object' ? rawObj.subject : {};
    const id = safeString(opts.id || subj.id || rawObj.id || `bank_${Date.now()}`);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
      throw new Error('題庫 ID 只能包含英數字、底線與連字號');
    }

    const rawQuestions = Array.isArray(rawObj.questions) ? rawObj.questions : [];
    const questions = [];
    const seenIds = new Set();
    for (let i = 0; i < rawQuestions.length; i++) {
      const nq = normalizeQuestion(rawQuestions[i], i);
      if (!nq) continue;
      let uniqueId = nq.id;
      let suffix = 2;
      while (seenIds.has(uniqueId)) {
        uniqueId = `${nq.id}_${suffix++}`;
      }
      nq.id = uniqueId;
      seenIds.add(uniqueId);
      questions.push(nq);
    }

    if (questions.length === 0) {
      throw new Error('題庫中沒有任何有效題目（需至少包含 1 題且具備 canonicalAnswer）');
    }

    const rawImages = rawObj.images && typeof rawObj.images === 'object'
      ? rawObj.images
      : (rawObj.assets && typeof rawObj.assets === 'object' ? rawObj.assets : {});
    const assets = {};
    for (const [k, v] of Object.entries(rawImages)) {
      if (typeof v === 'string' && (v.startsWith('data:image/') || v.startsWith('blob:') || v.startsWith('images/'))) {
        assets[k] = v;
      }
    }

    const now = new Date().toISOString();
    return {
      id,
      format: BANK_FORMAT,
      version: 1,
      name: safeString(subj.name || rawObj.name || id),
      shortName: safeString(subj.shortName || rawObj.shortName || subj.name || id),
      description: safeString(subj.description || rawObj.description || ''),
      subject: {
        id,
        name: safeString(subj.name || rawObj.name || id),
        shortName: safeString(subj.shortName || rawObj.shortName || subj.name || id),
        subtitle: safeString(subj.subtitle || ''),
        description: safeString(subj.description || rawObj.description || ''),
        basePath: safeString(subj.basePath || ''),
        dataFile: safeString(subj.dataFile || ''),
        lineages: Array.isArray(subj.lineages) ? subj.lineages.map((l) => safeString(l)).filter(Boolean) : [],
        lineageLabels: subj.lineageLabels && typeof subj.lineageLabels === 'object' ? { ...subj.lineageLabels } : {},
        slideScopes: Array.isArray(subj.slideScopes)
          ? subj.slideScopes
              .filter((sc) => sc && typeof sc === 'object' && (sc.id || sc.label))
              .map((sc) => ({
                id: safeString(sc.id || sc.label),
                label: safeString(sc.label || sc.id),
                shortLabel: safeString(sc.shortLabel || sc.label || sc.id),
                subtitle: safeString(sc.subtitle || ''),
                entities: Array.isArray(sc.entities) ? sc.entities.map((e) => safeString(e)).filter(Boolean) : []
              }))
          : []
      },
      taxonomy: normalizeTaxonomy(rawObj.taxonomy),
      questions,
      assets,
      questionCount: questions.length,
      source: safeString(opts.source || rawObj.source || 'import'),
      createdAt: safeString(rawObj.createdAt, now),
      updatedAt: now
    };
  }

  async function saveBank(rawObj, opts = {}) {
    const record = normalizeBank(rawObj, opts);
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('儲存題庫失敗'));
    });
    return record;
  }

  async function getBank(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('讀取題庫失敗'));
    });
  }

  async function listBanks() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []).map((r) => ({
          id: r.id,
          name: r.name,
          shortName: r.shortName,
          description: r.description,
          questionCount: r.questionCount || (r.questions ? r.questions.length : 0),
          source: r.source || 'import',
          createdAt: r.createdAt,
          updatedAt: r.updatedAt
        }));
        rows.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        resolve(rows);
      };
      req.onerror = () => reject(req.error || new Error('列出題庫失敗'));
    });
  }

  async function deleteBank(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('刪除題庫失敗'));
    });
  }

  function dataUrlToBlob(dataUrl) {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const isBase64 = /;base64/i.test(header);
    if (!isBase64) {
      return new Blob([decodeURIComponent(body)], { type: mime });
    }
    const binStr = global.atob(body);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  function revokeMaterializedUrls() {
    for (const url of _activeObjectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }
    _activeObjectUrls = [];
  }

  function resolveAssetSrc(rawPath, record, objectUrlCache) {
    if (!rawPath) return '';
    const assets = record.assets || {};
    const val = assets[rawPath] || rawPath;
    if (typeof val === 'string' && val.startsWith('data:')) {
      if (objectUrlCache.has(rawPath)) return objectUrlCache.get(rawPath);
      const blob = dataUrlToBlob(val);
      if (blob) {
        const objUrl = URL.createObjectURL(blob);
        _activeObjectUrls.push(objUrl);
        objectUrlCache.set(rawPath, objUrl);
        return objUrl;
      }
      return val;
    }
    if (
      typeof val === 'string' &&
      !val.startsWith('http://') &&
      !val.startsWith('https://') &&
      !val.startsWith('blob:') &&
      !val.startsWith('banks/') &&
      record.subject &&
      record.subject.basePath
    ) {
      const base = record.subject.basePath.replace(/\/+$/, '');
      return `${base}/${val.replace(/^\/+/, '')}`;
    }
    return val;
  }

  function materializeQuestions(record) {
    revokeMaterializedUrls();
    const objectUrlCache = new Map();
    const list = (record && Array.isArray(record.questions) ? record.questions : []);
    return list.map((q) => {
      const cloned = { ...q };
      cloned.resolvedImage = resolveAssetSrc(q.image, record, objectUrlCache);
      if (Array.isArray(q.panelImages) && q.panelImages.length > 0) {
        cloned.resolvedPanelImages = q.panelImages.map((p) => ({
          ...p,
          resolvedImage: resolveAssetSrc(p.image, record, objectUrlCache)
        }));
      } else {
        cloned.resolvedPanelImages = [];
      }
      return cloned;
    });
  }

  function rewriteImportUrl(rawUrl) {
    const url = safeString(rawUrl);
    if (!url) throw new Error('請輸入有效的題庫網址');
    // GitHub blob URL -> raw.githubusercontent.com
    const ghBlob = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i);
    if (ghBlob) {
      return `https://raw.githubusercontent.com/${ghBlob[1]}/${ghBlob[2]}/${ghBlob[3]}/${ghBlob[4]}`;
    }
    // Gist page URL -> gist API or raw
    const gistMatch = url.match(/^https?:\/\/gist\.github\.com\/(?:[^/]+\/)?([a-f0-9]+)$/i);
    if (gistMatch) {
      return { isGistApi: true, apiUrl: `https://api.github.com/gists/${gistMatch[1]}` };
    }
    return { isGistApi: false, fetchUrl: url };
  }

  async function fetchGistFileContent(file) {
    if (!file) throw new Error('Gist 檔案不存在');
    if (file.truncated && file.raw_url) {
      const rawRes = await fetch(file.raw_url);
      if (!rawRes.ok) throw new Error(`Gist Raw HTTP ${rawRes.status}`);
      return rawRes.text();
    }
    if (typeof file.content === 'string') return file.content;
    if (file.raw_url) {
      const rawRes = await fetch(file.raw_url);
      if (!rawRes.ok) throw new Error(`Gist Raw HTTP ${rawRes.status}`);
      return rawRes.text();
    }
    throw new Error('Gist 檔案無內容');
  }

  async function importFromUrl(rawUrl) {
    const rewritten = rewriteImportUrl(rawUrl);
    if (typeof rewritten === 'string') {
      const res = await fetch(rewritten);
      if (!res.ok) throw new Error(`HTTP ${res.status} 無法載入題庫`);
      const json = await res.json();
      return saveBank(json, { source: 'url' });
    }
    if (rewritten.isGistApi) {
      const res = await fetch(rewritten.apiUrl);
      if (!res.ok) throw new Error(`Gist API HTTP ${res.status}`);
      const gistData = await res.json();
      const files = Object.values(gistData.files || {});
      const jsonFile = files.find((f) => f && f.filename && f.filename.endsWith('.json')) || files[0];
      if (!jsonFile) throw new Error('Gist 中找不到 JSON 檔案');
      let content = jsonFile.content;
      if (jsonFile.truncated && jsonFile.raw_url) {
        const rawRes = await fetch(jsonFile.raw_url);
        if (!rawRes.ok) throw new Error(`Gist Raw HTTP ${rawRes.status}`);
        content = await rawRes.text();
      }
      const parsed = JSON.parse(content);
      return saveBank(parsed, { source: 'gist-url' });
    }
    const res = await fetch(rewritten.fetchUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status} 無法載入題庫`);
    const json = await res.json();
    return saveBank(json, { source: 'url' });
  }

  async function importFromFile(file) {
    if (!file) throw new Error('未選取檔案');
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      throw new Error('JSON 語法無效，請確認為 DiffHelper 匯出之題庫檔');
    }
    return saveBank(parsed, { source: 'file' });
  }

  function exportBankJson(record) {
    return {
      format: BANK_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      subject: record.subject || {
        id: record.id,
        name: record.name,
        shortName: record.shortName,
        description: record.description
      },
      taxonomy: record.taxonomy || {},
      questions: (record.questions || []).map((q) => {
        const clean = { ...q };
        delete clean.resolvedImage;
        delete clean.resolvedPanelImages;
        return clean;
      }),
      images: record.assets || {},
      assets: record.assets || {}
    };
  }

  DiffHelper.bankStore = {
    openDB,
    sanitizeHtml,
    normalizeBank,
    saveBank,
    getBank,
    listBanks,
    deleteBank,
    materializeQuestions,
    revokeMaterializedUrls,
    importFromUrl,
    importFromFile,
    exportBankJson,
    fetchGistFileContent
  };
})(typeof window !== 'undefined' ? window : globalThis);
