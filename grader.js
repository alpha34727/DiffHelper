/**
 * DiffHelper — Hematology Typing Grader, Synonym Normalization & Char-level Diff
 */
(function (root) {
  'use strict';

  const SINGULAR_RULES = [
    [/bodies$/i, 'body'],
    [/cells$/i, 'cell'],
    [/rods$/i, 'rod'],
    [/granules$/i, 'granule'],
    [/rings$/i, 'ring'],
    [/blasts$/i, 'blast'],
    [/cytes$/i, 'cyte'],
    [/phils$/i, 'phil'],
    [/forms$/i, 'form'],
    [/platelets$/i, 'platelet'],
    [/anomalies$/i, 'anomaly'],
    [/leukemias$/i, 'leukemia'],
  ];

  /**
   * Normalize hematology terminology for fair spot-exam grading:
   * - strip diacritics (Pelger-Huët -> pelger huet, Döhle -> dohle, Chédiak -> chediak)
   * - lowercase, replace hyphens/punctuation with single spaces
   * - singularize common morphology suffixes
   */
  function normalizeAnswer(str) {
    if (str == null) return '';
    let s = String(str)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[-_/.,:;()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!s) return '';
    const tokens = s.split(' ').map((tok) => {
      for (let i = 0; i < SINGULAR_RULES.length; i++) {
        const [re, rep] = SINGULAR_RULES[i];
        if (re.test(tok)) return tok.replace(re, rep);
      }
      return tok;
    });
    return tokens.join(' ');
  }

  /**
   * Optimal String Alignment (Damerau-Levenshtein) distance for typo tolerance.
   */
  function damerauLevenshtein(a, b) {
    const la = a.length;
    const lb = b.length;
    if (la === 0) return lb;
    if (lb === 0) return la;

    const dp = Array.from({ length: la + 1 }, () => new Array(lb + 1).fill(0));
    for (let i = 0; i <= la; i++) dp[i][0] = i;
    for (let j = 0; j <= lb; j++) dp[0][j] = j;

    for (let i = 1; i <= la; i++) {
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let val = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost
        );
        if (
          i > 1 &&
          j > 1 &&
          a[i - 1] === b[j - 2] &&
          a[i - 2] === b[j - 1]
        ) {
          val = Math.min(val, dp[i - 2][j - 2] + cost);
        }
        dp[i][j] = val;
      }
    }
    return dp[la][lb];
  }

  /**
   * Build LCS character-level diff tokens between userRaw and targetRaw.
   * Returns { userTokens: [{ch, type}], targetTokens: [{ch, type}] }
   * where type is 'eq' | 'del' | 'ins'.
   */
  function buildCharDiff(userRaw, targetRaw) {
    const u = String(userRaw || '').trim();
    const t = String(targetRaw || '').trim();
    const m = u.length;
    const n = t.length;

    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (u[i].toLowerCase() === t[j].toLowerCase()) {
          dp[i][j] = 1 + dp[i + 1][j + 1];
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    const userTokens = [];
    const targetTokens = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (u[i].toLowerCase() === t[j].toLowerCase()) {
        userTokens.push({ ch: u[i], type: 'eq' });
        targetTokens.push({ ch: t[j], type: 'eq' });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        userTokens.push({ ch: u[i], type: 'del' });
        i++;
      } else {
        targetTokens.push({ ch: t[j], type: 'ins' });
        j++;
      }
    }
    while (i < m) {
      userTokens.push({ ch: u[i], type: 'del' });
      i++;
    }
    while (j < n) {
      targetTokens.push({ ch: t[j], type: 'ins' });
      j++;
    }
    return { userTokens, targetTokens };
  }

  function buildTermSet(questions) {
    const set = new Set();
    (questions || []).forEach((q) => {
      if (q.canonicalAnswer) set.add(normalizeAnswer(q.canonicalAnswer));
      (q.acceptedSynonyms || []).forEach((s) => set.add(normalizeAnswer(s)));
    });
    set.delete('');
    return set;
  }

  /**
   * Grade user typing input against canonicalAnswer & acceptedSynonyms.
   */
  function gradeAnswer(userInput, question, options) {
    const opts = options || {};
    const allowTypo = Boolean(opts.allowTypo);
    const knownTerms = opts.allKnownNormalizedTerms instanceof Set ? opts.allKnownNormalizedTerms : new Set();

    const raw = String(userInput == null ? '' : userInput).trim();
    const userNorm = normalizeAnswer(raw);
    const canonical = question.canonicalAnswer || '';
    const synonyms = Array.isArray(question.acceptedSynonyms) ? question.acceptedSynonyms : [];

    const candidates = [canonical, ...synonyms].filter(Boolean);
    const candidateNorms = candidates.map((c) => ({ raw: c, norm: normalizeAnswer(c) }));
    const ownNormSet = new Set(candidateNorms.map((c) => c.norm));

    if (!userNorm) {
      return {
        status: 'wrong',
        userRaw: raw,
        canonicalAnswer: canonical,
        matchedTarget: canonical,
        isSynonymHit: false,
        diff: buildCharDiff(raw, canonical),
      };
    }

    // 1. Exact normalized match
    const exact = candidateNorms.find((c) => c.norm === userNorm);
    if (exact) {
      const isSynonym = normalizeAnswer(canonical) !== exact.norm;
      return {
        status: 'correct',
        userRaw: raw,
        canonicalAnswer: canonical,
        matchedTarget: exact.raw,
        isSynonymHit: isSynonym,
        diff: null,
      };
    }

    // 2. Find closest accepted target for either typo tolerance or helpful diff
    let best = candidateNorms[0] || { raw: canonical, norm: normalizeAnswer(canonical) };
    let bestDist = Infinity;
    candidateNorms.forEach((c) => {
      const d = damerauLevenshtein(userNorm, c.norm);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    });

    // Guard against colliding with a DIFFERENT real blood-cell name
    const collidesWithOtherTerm = knownTerms.has(userNorm) && !ownNormSet.has(userNorm);
    if (allowTypo && bestDist === 1 && best.norm.length >= 7 && !collidesWithOtherTerm) {
      return {
        status: 'typo_accepted',
        userRaw: raw,
        canonicalAnswer: canonical,
        matchedTarget: best.raw,
        isSynonymHit: normalizeAnswer(canonical) !== best.norm,
        diff: buildCharDiff(raw, best.raw),
      };
    }

    return {
      status: 'wrong',
      userRaw: raw,
      canonicalAnswer: canonical,
      matchedTarget: canonical,
      isSynonymHit: false,
      diff: buildCharDiff(raw, canonical),
    };
  }

  /**
   * Progressive hint generator:
   * Level 1: first letter of each word + letter count
   * Level 2: first 3 letters + last letter of each word
   */
  function buildHintMask(canonicalAnswer, level) {
    const words = String(canonicalAnswer || '').trim().split(/\s+/).filter(Boolean);
    const lvl = level || 1;
    return words
      .map((w) => {
        if (w.length <= 2) return w[0] + '_'.repeat(Math.max(0, w.length - 1));
        if (lvl <= 1) {
          return w[0] + ' ' + Array(w.length - 1).fill('_').join(' ') + ` (${w.length})`;
        }
        const prefix = w.slice(0, Math.min(3, w.length - 1));
        const suffix = w[w.length - 1];
        const midCount = Math.max(0, w.length - prefix.length - 1);
        return prefix + (midCount ? ' ' + Array(midCount).fill('_').join(' ') + ' ' : '') + suffix;
      })
      .join('   ');
  }

  const api = {
    normalizeAnswer,
    damerauLevenshtein,
    buildCharDiff,
    buildTermSet,
    gradeAnswer,
    buildHintMask,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  const DH = root.DiffHelper = root.DiffHelper || {};
  DH.grader = api;
})(typeof window !== 'undefined' ? window : globalThis);
