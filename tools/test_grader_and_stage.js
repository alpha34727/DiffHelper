/* Automated unit tests for DiffHelper grader.js and canvas-stage.js math */
'use strict';

const assert = require('assert');
const grader = require('../grader.js');
const stageMath = require('../canvas-stage.js');

function runGraderTests() {
  const sampleQuestions = [
    {
      id: 'q1',
      canonicalAnswer: 'Myelocyte',
      acceptedSynonyms: ['Neutrophilic myelocyte']
    },
    {
      id: 'q2',
      canonicalAnswer: 'Monocyte',
      acceptedSynonyms: ['Monocytes', 'Mono']
    },
    {
      id: 'q3',
      canonicalAnswer: 'Target cell',
      acceptedSynonyms: ['Codocyte', 'Mexican hat cell']
    },
    {
      id: 'q4',
      canonicalAnswer: 'Döhle body',
      acceptedSynonyms: ['Dohle bodies', 'Döhle inclusion']
    },
    {
      id: 'q5',
      canonicalAnswer: 'Orthochromatic normoblast',
      acceptedSynonyms: ['Metarubricyte', 'Late normoblast', 'nRBC']
    }
  ];

  const termSet = grader.buildTermSet(sampleQuestions);

  // 1. Exact & case/diacritic/punctuation/plural normalization
  assert.strictEqual(grader.normalizeAnswer('  Döhle-bodies  '), 'dohle body');
  const gDohle = grader.gradeAnswer('dohle bodies', sampleQuestions[3], {
    allowTypo: false,
    allKnownNormalizedTerms: termSet
  });
  assert.strictEqual(gDohle.status, 'correct');

  // 2. Lecture synonym hit
  const gCodocyte = grader.gradeAnswer('Codocyte', sampleQuestions[2], {
    allowTypo: false,
    allKnownNormalizedTerms: termSet
  });
  assert.strictEqual(gCodocyte.status, 'correct');
  assert.strictEqual(gCodocyte.isSynonymHit, true);

  // 3. 1-letter typo accepted when not colliding with another valid cell term
  const gTypoOk = grader.gradeAnswer('Codocyet', sampleQuestions[2], {
    allowTypo: true,
    allKnownNormalizedTerms: termSet
  });
  assert.strictEqual(gTypoOk.status, 'typo_accepted');

  // 4. Collision guard: 'Monocyte' MUST NOT pass when target is 'Myelocyte' even with allowTypo=true
  const gCollision = grader.gradeAnswer('Monocyte', sampleQuestions[0], {
    allowTypo: true,
    allKnownNormalizedTerms: termSet
  });
  assert.strictEqual(gCollision.status, 'wrong');

  // 5. Hint mask progressive reveal
  const h1 = grader.buildHintMask('Target cell', 1);
  const h2 = grader.buildHintMask('Target cell', 2);
  assert.ok(h1.startsWith('T') && h1.includes('_'));
  assert.ok(h2.startsWith('Ta') || h2.includes('ce'));

  // 6. LCS char diff produces delete/insert tokens cleanly and always diffs wrong answers against canonicalAnswer
  const diff = grader.buildCharDiff('myelocyta', 'Myelocyte');
  assert.ok(diff.userTokens.some((t) => t.type === 'del' && t.ch === 'a'));
  assert.ok(diff.targetTokens.some((t) => t.type === 'ins' && t.ch === 'e'));

  const gWrongWithShortAlias = grader.gradeAnswer('test', sampleQuestions[1], {
    allowTypo: true,
    allKnownNormalizedTerms: termSet
  });
  assert.strictEqual(gWrongWithShortAlias.status, 'wrong');
  assert.strictEqual(gWrongWithShortAlias.matchedTarget, 'Monocyte');
  assert.strictEqual(
    gWrongWithShortAlias.diff.targetTokens.map((t) => t.ch).join(''),
    'Monocyte'
  );

  console.log('[PASS] grader.js unit tests (6/6 assertions groups)');
}

function runCanvasMathTests() {
  const imgW = 1600;
  const imgH = 1200;
  const canvasW = 820;
  const canvasH = 540;

  // 1. Augmentation bounds & isotropic invariant
  for (let i = 0; i < 40; i++) {
    const aug = stageMath.generateAugmentation(
      { allowRotate: true, allowFlip: true, allowZoom: true, minZoom: 1.0, maxZoom: 1.32 },
      'free'
    );
    assert.ok(aug.angleDeg >= 0 && aug.angleDeg < 360);
    assert.ok(aug.scale >= 1.0 && aug.scale <= 1.32);
  }

  const augOff = stageMath.generateAugmentation({}, 'off');
  assert.deepStrictEqual(augOff, { angleDeg: 0, flipX: false, flipY: false, scale: 1 });

  // 2. Round-trip projectPoint <-> unprojectPoint under arbitrary rotation, flip, scale, zoom, pan
  const testAugs = [
    { angleDeg: 0, flipX: false, flipY: false, scale: 1.0 },
    { angleDeg: 137, flipX: true, flipY: false, scale: 1.24 },
    { angleDeg: 289, flipX: false, flipY: true, scale: 1.15 },
    { angleDeg: 90, flipX: true, flipY: true, scale: 1.31 }
  ];
  const viewState = { userZoom: 1.85, panX: -42.5, panY: 28.25, basePadding: 0.96 };
  const samplePts = [
    { x: 0.12, y: 0.88 },
    { x: 0.5, y: 0.5 },
    { x: 0.74, y: 0.31 }
  ];

  for (const aug of testAugs) {
    for (const pt of samplePts) {
      const px = stageMath.projectPoint(pt, imgW, imgH, aug, viewState, canvasW, canvasH);
      const back = stageMath.unprojectPoint(px, imgW, imgH, aug, viewState, canvasW, canvasH);
      assert.ok(Math.abs(back.x - pt.x) < 1e-6, `x mismatch: ${back.x} vs ${pt.x}`);
      assert.ok(Math.abs(back.y - pt.y) < 1e-6, `y mismatch: ${back.y} vs ${pt.y}`);
    }

    // Verify isotropic scaling: distance ratio between orthogonal unit vectors is 1.0
    const p0 = stageMath.projectPoint({ x: 0.5, y: 0.5 }, imgW, imgH, aug, viewState, canvasW, canvasH);
    const pxStep = stageMath.projectPoint({ x: 0.5 + 100 / imgW, y: 0.5 }, imgW, imgH, aug, viewState, canvasW, canvasH);
    const pyStep = stageMath.projectPoint({ x: 0.5, y: 0.5 + 100 / imgH }, imgW, imgH, aug, viewState, canvasW, canvasH);
    const dx = Math.hypot(pxStep.x - p0.x, pxStep.y - p0.y);
    const dy = Math.hypot(pyStep.x - p0.x, pyStep.y - p0.y);
    assert.ok(Math.abs(dx - dy) < 1e-5, `Non-isotropic scale detected: dx=${dx}, dy=${dy}`);
  }

  // 3. Zoom-proportional marker radius scaling (no premature 68-74px clamp)
  const baseFit = stageMath.computeBaseFitScale(imgW, imgH, canvasW, canvasH, 0.96);
  const r1 = stageMath.computeMarkerRadiusPx(0.08, imgW, imgH, baseFit * 1.0, 1.0, canvasW, canvasH);
  const r25 = stageMath.computeMarkerRadiusPx(0.08, imgW, imgH, baseFit * 2.5, 1.0, canvasW, canvasH);
  assert.ok(r25 > 74, `Expected marker radius at 2.5x zoom to exceed 74px, got ${r25}`);
  assert.ok(Math.abs(r25 / r1 - 2.5) < 1e-5, `Expected 2.5x radius scaling, got ${r25 / r1}`);

  console.log('[PASS] canvas-stage.js affine round-trip, isotropy & zoom-radius tests');
}

runGraderTests();
runCanvasMathTests();
