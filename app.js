/* DiffHelper Main Application Controller */
(function (global) {
  'use strict';

  const DH = (global.DiffHelper = global.DiffHelper || {});
  const bankStore = DH.bankStore;
  const grader = DH.grader;
  const MicroscopeStage = DH.MicroscopeStage;

  const THEME_KEY = 'diffhelper_theme_v1';
  const TWEAKS_KEY = 'diffhelper_tweaks_v1';
  const ACTIVE_BANK_KEY = 'diffhelper_active_bank_v1';
  const SYNC_CONFIG_KEY = 'diffhelper_sync_v1';
  const DELETED_BANKS_KEY = 'diffhelper_deleted_banks_v1';
  const PROGRESS_PREFIX = 'diffhelper_progress_';
  const SYNC_FILE_NAME = 'diff_helper_sync.json';
  const BANK_FILE_PREFIX = 'diff_bank_';

  const QTYPE_LABELS = {
    cell: '血球辨識',
    cell_id: '血球辨識',
    inclusion: '包涵體／異常顆粒',
    disease: '臨床病例判讀',
    morphology: '型態異常',
    morphology_abnormality: '型態異常',
    comparison: '比較題'
  };

  const SOURCE_LABELS = {
    lab_photo: '實驗室實拍',
    slides: '課程投影片',
    atlas_curated: '精選圖譜'
  };

  const LINEAGE_COLORS = {
    Myeloid: 'var(--lin-myeloid)',
    Monocytic: 'var(--lin-monocytic)',
    'Lymphoid & Plasma': 'var(--lin-lymphoid)',
    Erythroid: 'var(--lin-erythroid)',
    'RBC Abnormalities': 'var(--lin-erythroid)',
    'Megakaryocytic & PLT': 'var(--lin-plt)',
    'Other BM Cells': 'var(--lin-other)'
  };

  const DEFAULT_HEMATOLOGY_SLIDE_SCOPES = [
    {
      id: 'exp5',
      label: 'EXP [5] RBC Morphology',
      shortLabel: 'EXP [5] RBC',
      subtitle: '紅血球異常型態、包涵體與寄生蟲',
      entities: [
        'Hypochromia', 'Spherocyte', 'Ovalocyte', 'Leptocyte', 'Codocyte',
        'Stomatocyte', 'Knizocyte', 'Dacryocyte', 'Keratocyte', 'Schistocyte',
        'Drepanocyte', 'Echinocyte', 'Acanthocyte', 'Howell-Jolly body',
        'Basophilic stippling', 'Pappenheimer bodies', 'Cabot ring', 'Heinz bodies',
        'Orthochromatic normoblast', 'Polychromatophilic normoblast',
        'Rouleaux formation', 'Agglutination', 'Malaria'
      ]
    },
    {
      id: 'exp7',
      label: 'EXP [7] WBC Morphology (I)',
      shortLabel: 'EXP [7] WBC (I)',
      subtitle: '正常周邊血白血球與血小板',
      entities: [
        'Band form', 'Segmented neutrophil', 'Eosinophil', 'Basophil',
        'Small lymphocyte', 'Large lymphocyte', 'Monocyte', 'Platelet',
        'Platelets on top of RBC'
      ]
    },
    {
      id: 'exp12',
      label: 'EXP [12] WBC Morphology (II)',
      shortLabel: 'EXP [12] WBC (II)',
      subtitle: '白血球分化前期、毒性變化與異常包涵體',
      entities: [
        'Myeloblast', 'Promyelocyte', 'Myelocyte', 'Metamyelocyte', 'Band form',
        'Segmented neutrophil', 'Eosinophil', 'Basophil', 'Small lymphocyte',
        'Large lymphocyte', 'Monocyte', 'Plasma cell', 'Pelger-Huët anomaly',
        'Hypersegmented neutrophil', 'Barr body', 'Pyknotic cell', 'Toxic granules',
        'Alder-Reilly anomaly', 'Chédiak-Higashi anomaly', 'Döhle body',
        'May-Hegglin anomaly', 'Auer rod', 'LE cell', 'Hairy cell',
        'Giant platelet', 'Megakaryocyte', 'Platelet', 'AML', 'ALL'
      ]
    },
    {
      id: 'exp13',
      label: 'EXP [13] 血球型態',
      shortLabel: 'EXP [13] 血球型態',
      subtitle: '白血病、骨髓抹片與各譜系進階鑑別',
      entities: [
        'Myeloblast', 'Promyelocyte', 'Myelocyte', 'Eosinophilic myelocyte',
        'Metamyelocyte', 'Band form', 'Segmented neutrophil', 'Eosinophil', 'Basophil',
        'Monoblast', 'Promonocyte', 'Monocyte', 'Lymphoblast', 'Prolymphocyte',
        'Small lymphocyte', 'Large lymphocyte', 'Reactive lymphocyte', 'Abnormal lymphocyte',
        'Smudge cell', 'Hairy cell', 'Plasma cell', 'Flame cell', 'Mott cell',
        'Pronormoblast', 'Basophilic normoblast', 'Polychromatophilic normoblast',
        'Orthochromatic normoblast', 'Megakaryoblast', 'Megakaryocyte',
        'Platelet', 'Giant platelet', 'Osteoblast', 'Osteoclast',
        'Auer rod', 'Döhle body', 'Pelger-Huët anomaly', 'Dacryocyte', 'Schistocyte',
        'Rouleaux formation', 'CML', 'AML', 'APL', 'CMML', 'AML-M4', 'CLL', 'ALL',
        'ATLL', 'Multiple Myeloma', 'Primary Myelofibrosis', 'Essential Thrombocythemia', 'MDS'
      ]
    }
  ];

  const state = {
    mode: 'practice', // 'practice' | 'atlas' | 'exam'
    banksCatalog: [], // [{ id, name, shortName, isLocal, dataFile, questionCount }]
    activeBankId: null,
    activeSubject: null,
    questions: [],
    taxonomy: {},
    knownTermSet: new Set(),
    slideScopes: [],
    slideScopeLookup: new Map(),
    visibleCellNames: [],
    cellFilterQuery: '',

    filters: {
      status: 'all', // 'all' | 'unanswered' | 'wrong' | 'correct'
      qType: 'all',
      slideScopes: new Set(),
      lineage: 'all',
      cells: new Set(),
      sourceType: 'all',
      specimen: 'all',
      diseaseContext: 'all',
      search: ''
    },

    filteredQuestions: [],
    orderedQueue: [],
    currentIndex: 0,
    submittedMap: new Map(), // questionId -> gradeResult for current drill view
    hintLevel: 0,
    markersHidden: false,
    showSiblingsOverride: null,
    activePanelIndex: -1, // -1 means primary q.resolvedImage, >=0 means resolvedPanelImages[idx]

    progress: {}, // { [questionId]: { attempts, correct, lastWrong, lastAnswer, updatedAt } }

    tweaks: {
      rotationMode: 'free',
      vignette: true,
      showSiblings: false,
      shuffle: true,
      allowTypo: false,
      autocomplete: false
    },

    atlasBlindfold: false,
    revealedAtlasIds: new Set(),
    activeDetailQuestion: null,

    exam: {
      active: false,
      items: [],
      index: 0,
      results: new Map(),
      remainingSec: 0,
      totalSec: 0,
      timerId: null,
      allowTypo: false
    },

    syncConfig: {
      token: '',
      gistId: '',
      lastSync: ''
    }
  };

  let mainStage = null;
  let detailStage = null;
  let lastCompositionEndTime = 0;
  let searchDebounceTimer = null;

  const $ = (id) => document.getElementById(id);

  const DOM = {
    mobileSidebarBtn: $('mobileSidebarBtn'),
    mobileFilterBadge: $('mobileFilterBadge'),
    sidebarBackdrop: $('sidebarBackdrop'),
    filterSidebar: $('filterSidebar'),
    closeSidebarBtn: $('closeSidebarBtn'),
    bankPickerBtn: $('bankPickerBtn'),
    activeBankName: $('activeBankName'),
    globalSearchInput: $('globalSearchInput'),
    modeTabs: Array.from(document.querySelectorAll('.mode-tab')),
    themeToggleBtn: $('themeToggleBtn'),
    cloudSyncBtn: $('cloudSyncBtn'),
    resetProgressBtn: $('resetProgressBtn'),
    mobileResetBtn: $('mobileResetBtn'),

    statFiltered: $('statFiltered'),
    statAccuracy: $('statAccuracy'),
    statWrong: $('statWrong'),
    statProgressBar: $('statProgressBar'),
    clearFiltersBtn: $('clearFiltersBtn'),
    statusFilterChips: $('statusFilterChips'),
    qTypeFilterChips: $('qTypeFilterChips'),
    clearSlideScopeBtn: $('clearSlideScopeBtn'),
    slideScopeFilterChips: $('slideScopeFilterChips'),
    lineageFilterChips: $('lineageFilterChips'),
    selectedCellsBadge: $('selectedCellsBadge'),
    selectVisibleCellsBtn: $('selectVisibleCellsBtn'),
    clearCellsBtn: $('clearCellsBtn'),
    cellFilterSearchInput: $('cellFilterSearchInput'),
    cellFilterList: $('cellFilterList'),
    sourceFilterChips: $('sourceFilterChips'),
    specimenFilterChips: $('specimenFilterChips'),
    diseaseFilterChips: $('diseaseFilterChips'),
    activeFilterBar: $('activeFilterBar'),

    emptyBankState: $('emptyBankState'),
    emptyImportBtn: $('emptyImportBtn'),
    emptySyncBtn: $('emptySyncBtn'),

    examBanner: $('examBanner'),
    examProgressText: $('examProgressText'),
    examTimerText: $('examTimerText'),
    finishExamBtn: $('finishExamBtn'),

    practiceView: $('practiceView'),
    noFilterMatch: $('noFilterMatch'),
    resetFilterFromEmptyBtn: $('resetFilterFromEmptyBtn'),
    practiceActiveArea: $('practiceActiveArea'),
    questionMetaBadges: $('questionMetaBadges'),
    augHudText: $('augHudText'),
    prevQBtn: $('prevQBtn'),
    questionCounter: $('questionCounter'),
    nextQBtn: $('nextQBtn'),
    questionPrompt: $('questionPrompt'),
    diseasePanelRow: $('diseasePanelRow'),
    stageShell: $('stageShell'),
    microscopeCanvas: $('microscopeCanvas'),
    rerollAugBtn: $('rerollAugBtn'),
    toggleMarkersBtn: $('toggleMarkersBtn'),
    toggleSiblingsBtn: $('toggleSiblingsBtn'),
    focusTargetBtn: $('focusTargetBtn'),
    zoomInBtn: $('zoomInBtn'),
    zoomOutBtn: $('zoomOutBtn'),
    zoomResetBtn: $('zoomResetBtn'),

    answerForm: $('answerForm'),
    answerInput: $('answerInput'),
    termDatalist: $('termDatalist'),
    hintBtn: $('hintBtn'),
    hintLevelTag: $('hintLevelTag'),
    submitAnswerBtn: $('submitAnswerBtn'),
    skipBtn: $('skipBtn'),
    hintMaskDisplay: $('hintMaskDisplay'),
    inlineTypoCheck: $('inlineTypoCheck'),
    inlineAutocompleteCheck: $('inlineAutocompleteCheck'),

    feedbackCard: $('feedbackCard'),
    feedbackBadge: $('feedbackBadge'),
    feedbackCanonical: $('feedbackCanonical'),
    feedbackChinese: $('feedbackChinese'),
    openCompareBtn: $('openCompareBtn'),
    nextAfterSubmitBtn: $('nextAfterSubmitBtn'),
    diffDisplay: $('diffDisplay'),
    synonymsRow: $('synonymsRow'),
    explanationText: $('explanationText'),
    morphologyGrid: $('morphologyGrid'),
    confusedWithRow: $('confusedWithRow'),
    siblingSummaryTable: $('siblingSummaryTable'),
    sourceRefFoot: $('sourceRefFoot'),

    atlasView: $('atlasView'),
    atlasCountBadge: $('atlasCountBadge'),
    atlasBlindfoldCheck: $('atlasBlindfoldCheck'),
    atlasGrid: $('atlasGrid'),

    tweaksToggleBtn: $('tweaksToggleBtn'),
    tweaksPopover: $('tweaksPopover'),
    tweakRotationSelect: $('tweakRotationSelect'),
    tweakVignetteCheck: $('tweakVignetteCheck'),
    tweakShowSiblingsCheck: $('tweakShowSiblingsCheck'),
    tweakShuffleCheck: $('tweakShuffleCheck'),

    examSetupDialog: $('examSetupDialog'),
    examCountSelect: $('examCountSelect'),
    examScopeSelect: $('examScopeSelect'),
    examTimeSelect: $('examTimeSelect'),
    examAllowTypoCheck: $('examAllowTypoCheck'),
    startExamConfirmBtn: $('startExamConfirmBtn'),

    examReportDialog: $('examReportDialog'),
    examReportBody: $('examReportBody'),
    reviewWrongFromReportBtn: $('reviewWrongFromReportBtn'),

    atlasDetailDialog: $('atlasDetailDialog'),
    detailTitle: $('detailTitle'),
    detailSubtitle: $('detailSubtitle'),
    detailCanvas: $('detailCanvas'),
    detailMorphologyBox: $('detailMorphologyBox'),
    detailExplanation: $('detailExplanation'),
    compareSelect: $('compareSelect'),
    comparePreviewBox: $('comparePreviewBox'),
    compareMorphologyBox: $('compareMorphologyBox'),
    drillThisItemBtn: $('drillThisItemBtn'),

    bankManagerDialog: $('bankManagerDialog'),
    bankListContainer: $('bankListContainer'),
    bankFileInput: $('bankFileInput'),
    importFileBtn: $('importFileBtn'),
    bankUrlInput: $('bankUrlInput'),
    importUrlBtn: $('importUrlBtn'),
    bankImportStatus: $('bankImportStatus'),
    exportCurrentBankBtn: $('exportCurrentBankBtn'),

    cloudSyncDialog: $('cloudSyncDialog'),
    syncGithubToken: $('syncGithubToken'),
    syncGistId: $('syncGistId'),
    autoCreateGistBtn: $('autoCreateGistBtn'),
    syncStatusBanner: $('syncStatusBanner'),
    syncPullBtn: $('syncPullBtn'),
    syncPushBtn: $('syncPushBtn'),
    syncMergeBtn: $('syncMergeBtn')
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function shuffleArray(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }

  /* ==================== Theme & Tweaks ==================== */

  function applyTheme(themePref) {
    const pref = themePref || localStorage.getItem(THEME_KEY) || 'system';
    const resolved = pref === 'system'
      ? (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : pref;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', pref === 'light' || pref === 'dark' ? pref : 'light dark');
    }
    document.documentElement.setAttribute('data-theme', pref);
    document.documentElement.setAttribute('data-resolved-theme', resolved);
  }

  function toggleTheme() {
    const currentResolved = document.documentElement.getAttribute('data-resolved-theme') || 'light';
    const next = currentResolved === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }

  function loadStoredTweaks() {
    try {
      const raw = localStorage.getItem(TWEAKS_KEY);
      if (raw) {
        state.tweaks = { ...state.tweaks, ...JSON.parse(raw) };
      }
    } catch (_) {}
    syncTweaksUI();
  }

  function saveStoredTweaks() {
    try {
      localStorage.setItem(TWEAKS_KEY, JSON.stringify(state.tweaks));
    } catch (_) {}
  }

  function syncTweaksUI() {
    DOM.tweakRotationSelect.value = state.tweaks.rotationMode || 'free';
    DOM.tweakVignetteCheck.checked = state.tweaks.vignette !== false;
    DOM.tweakShowSiblingsCheck.checked = Boolean(state.tweaks.showSiblings);
    DOM.tweakShuffleCheck.checked = state.tweaks.shuffle !== false;
    DOM.inlineTypoCheck.checked = Boolean(state.tweaks.allowTypo);
    DOM.inlineAutocompleteCheck.checked = Boolean(state.tweaks.autocomplete);
    refreshDatalist();
    if (mainStage) {
      mainStage.setVignette(state.tweaks.vignette !== false);
      if (mainStage.rotationMode !== state.tweaks.rotationMode) {
        mainStage.setRotationMode(state.tweaks.rotationMode);
      }
    }
  }

  /* ==================== Dialog Management ==================== */

  function setupDialogs() {
    document.querySelectorAll('dialog.app-dialog').forEach((dlg) => {
      let pointerDownOnBackdrop = false;
      dlg.addEventListener('pointerdown', (e) => {
        pointerDownOnBackdrop = e.target === dlg;
      });
      dlg.addEventListener('pointerup', (e) => {
        if (pointerDownOnBackdrop && e.target === dlg) {
          closeDialog(dlg);
        }
        pointerDownOnBackdrop = false;
      });
      dlg.addEventListener('close', () => {
        dlg.returnValue = '';
      });
    });

    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.getAttribute('data-close-dialog');
        const dlg = $(targetId);
        if (dlg) closeDialog(dlg);
      });
    });
  }

  function openDialog(dlg) {
    if (!dlg) return;
    if (!dlg.open) dlg.showModal();
  }

  function closeDialog(dlg) {
    if (!dlg) return;
    if (dlg.open) dlg.close();
  }

  /* ==================== Bank Loading & Storage ==================== */

  function loadProgress(bankId) {
    if (!bankId) return {};
    try {
      const raw = localStorage.getItem(`${PROGRESS_PREFIX}${bankId}_v1`);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveProgress() {
    if (!state.activeBankId) return;
    try {
      localStorage.setItem(`${PROGRESS_PREFIX}${state.activeBankId}_v1`, JSON.stringify(state.progress));
    } catch (_) {}
  }

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-bank-src="${src}"]`);
      if (existing) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = false;
      s.setAttribute('data-bank-src', src);
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`無法載入本機題庫檔：${src}`));
      document.head.appendChild(s);
    });
  }

  async function refreshBanksCatalog() {
    const catalog = [];
    const seen = new Set();

    // 1. IndexedDB imported banks
    if (bankStore && bankStore.listBanks) {
      try {
        const idbRows = await bankStore.listBanks();
        for (const r of idbRows) {
          seen.add(r.id);
          catalog.push({
            id: r.id,
            name: r.name,
            shortName: r.shortName || r.name,
            questionCount: r.questionCount,
            isLocal: false,
            source: r.source || 'import'
          });
        }
      } catch (_) {}
    }

    // 2. Built-in local subjects from banks/local.js
    const localSubjects = Array.isArray(DH.SUBJECTS) ? DH.SUBJECTS : [];
    for (const s of localSubjects) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      catalog.push({
        id: s.id,
        name: s.name,
        shortName: s.shortName || s.name,
        questionCount: s.questionCount || null,
        isLocal: true,
        dataFile: s.dataFile,
        subject: s
      });
    }

    state.banksCatalog = catalog;
    renderBankManagerList();
  }

  async function activateBank(bankId) {
    const entry = state.banksCatalog.find((b) => b.id === bankId) || state.banksCatalog[0];
    if (!entry) {
      state.activeBankId = null;
      state.questions = [];
      state.taxonomy = {};
      DOM.activeBankName.textContent = '無題庫';
      DOM.emptyBankState.classList.remove('hidden');
      DOM.practiceView.classList.add('hidden');
      DOM.atlasView.classList.add('hidden');
      updateStatsUI();
      return;
    }

    DOM.emptyBankState.classList.add('hidden');
    state.activeBankId = entry.id;
    localStorage.setItem(ACTIVE_BANK_KEY, entry.id);

    if (entry.isLocal) {
      if (!DH.questionBank[entry.id] && entry.dataFile) {
        await loadScriptOnce(entry.dataFile);
      }
      const rawQuestions = DH.questionBank[entry.id] || [];
      const tax = DH.taxonomyBank[entry.id] || {};
      const record = bankStore.normalizeBank(
        {
          subject: entry.subject || { id: entry.id, name: entry.name },
          questions: rawQuestions,
          taxonomy: tax
        },
        { id: entry.id, source: 'local' }
      );
      state.activeSubject = record.subject;
      state.questions = bankStore.materializeQuestions(record);
      state.taxonomy = record.taxonomy || tax;
      entry.questionCount = state.questions.length;
    } else {
      const record = await bankStore.getBank(entry.id);
      if (!record) {
        await refreshBanksCatalog();
        return activateBank(null);
      }
      state.activeSubject = record.subject;
      state.questions = bankStore.materializeQuestions(record);
      state.taxonomy = record.taxonomy || {};
    }

    DOM.activeBankName.textContent = state.activeSubject.shortName || state.activeSubject.name || entry.id;
    state.knownTermSet = grader.buildTermSet(state.questions);
    const resolvedScopes = resolveSlideScopes(state.activeSubject, state.questions);
    state.slideScopes = resolvedScopes.scopes;
    state.slideScopeLookup = resolvedScopes.lookup;
    state.progress = loadProgress(entry.id);
    state.submittedMap.clear();
    state.revealedAtlasIds.clear();
    state.cellFilterQuery = '';
    if (DOM.cellFilterSearchInput) DOM.cellFilterSearchInput.value = '';
    state.filters = {
      status: 'all',
      qType: 'all',
      slideScopes: new Set(),
      lineage: 'all',
      cells: new Set(),
      sourceType: 'all',
      specimen: 'all',
      diseaseContext: 'all',
      search: ''
    };
    DOM.globalSearchInput.value = '';

    refreshDatalist();
    renderAllFilters();
    applyFilters({ resetIndex: true });
    renderBankManagerList();
  }

  function refreshDatalist() {
    DOM.termDatalist.innerHTML = '';
    if (!state.tweaks.autocomplete) {
      DOM.answerInput.removeAttribute('list');
      return;
    }
    const terms = new Set();
    for (const q of state.questions) {
      if (q.canonicalAnswer) terms.add(q.canonicalAnswer);
    }
    for (const t of Array.from(terms).sort()) {
      const opt = document.createElement('option');
      opt.value = t;
      DOM.termDatalist.appendChild(opt);
    }
    DOM.answerInput.setAttribute('list', 'termDatalist');
  }

  /* ==================== Filtering & Stats ==================== */

  function resolveSlideScopes(subject, questions) {
    let rawScopes = Array.isArray(subject && subject.slideScopes) && subject.slideScopes.length > 0
      ? subject.slideScopes
      : null;

    if (!rawScopes) {
      const looksLikeHematology =
        (subject && subject.id === 'hematology-diff') ||
        (questions || []).some((q) => q.ref && q.ref.includes('EXP [')) ||
        (questions || []).some((q) => ['Myeloblast', 'Neutrophil', 'Segmented neutrophil', 'Spherocyte'].includes(q.canonicalAnswer));
      if (looksLikeHematology) {
        rawScopes = DEFAULT_HEMATOLOGY_SLIDE_SCOPES;
      } else {
        // Auto-derive scopes from slide ref prefixes if any exist in custom banks
        const byDeck = new Map();
        (questions || []).forEach((q) => {
          if (q.sourceType === 'slides' && q.ref) {
            const deck = q.ref.replace(/\s+p\.\d+.*$/i, '').trim();
            if (!deck) return;
            if (!byDeck.has(deck)) byDeck.set(deck, new Set());
            if (q.canonicalAnswer) byDeck.get(deck).add(q.canonicalAnswer);
          }
        });
        rawScopes = Array.from(byDeck.entries()).map(([deck, ents], i) => ({
          id: `slide_${i + 1}`,
          label: deck.replace(/\.pdf$/i, ''),
          shortLabel: deck.replace(/\.pdf$/i, ''),
          subtitle: '',
          entities: Array.from(ents)
        }));
      }
    }

    const lookup = new Map();
    const scopes = rawScopes.map((sc) => {
      const normalizedEntities = new Set(
        (sc.entities || []).map((e) => grader.normalizeAnswer(e)).filter(Boolean)
      );
      const item = {
        id: sc.id,
        label: sc.label,
        shortLabel: sc.shortLabel || sc.label,
        subtitle: sc.subtitle || '',
        entities: sc.entities || [],
        normalizedEntities,
        refPrefix: sc.label.toLowerCase()
      };
      lookup.set(item.id, item);
      return item;
    });

    return { scopes, lookup };
  }

  function questionMatchesSlideScope(q, scope) {
    if (!scope) return false;
    const normAns = grader.normalizeAnswer(q.canonicalAnswer);
    if (normAns && scope.normalizedEntities.has(normAns)) return true;
    if (q.ref && q.ref.toLowerCase().startsWith(scope.refPrefix)) return true;
    return false;
  }

  function getQuestionStatus(qid) {
    const p = state.progress[qid];
    if (!p || !p.attempts) return 'unanswered';
    return p.lastWrong ? 'wrong' : 'correct';
  }

  function matchesBaseFilters(q, excludeKey) {
    const f = state.filters;
    if (excludeKey !== 'status' && f.status !== 'all') {
      if (getQuestionStatus(q.id) !== f.status) return false;
    }
    if (excludeKey !== 'qType' && f.qType !== 'all') {
      const normType = q.qType === 'cell_id' ? 'cell' : q.qType;
      if (normType !== f.qType && q.qType !== f.qType) return false;
    }
    if (excludeKey !== 'slideScopes' && f.slideScopes && f.slideScopes.size > 0) {
      let hit = false;
      for (const sid of f.slideScopes) {
        const sc = state.slideScopeLookup.get(sid);
        if (questionMatchesSlideScope(q, sc)) {
          hit = true;
          break;
        }
      }
      if (!hit) return false;
    }
    if (excludeKey !== 'lineage' && f.lineage !== 'all') {
      if (q.lineage !== f.lineage) return false;
    }
    if (excludeKey !== 'cells' && f.cells && f.cells.size > 0) {
      if (!f.cells.has(q.canonicalAnswer)) return false;
    }
    if (excludeKey !== 'sourceType' && f.sourceType !== 'all') {
      if (q.sourceType !== f.sourceType) return false;
    }
    if (excludeKey !== 'specimen' && f.specimen !== 'all') {
      if (q.specimen !== f.specimen) return false;
    }
    if (excludeKey !== 'diseaseContext' && f.diseaseContext !== 'all') {
      if (q.diseaseContext !== f.diseaseContext) return false;
    }
    if (f.search) {
      const kw = f.search.toLowerCase();
      const hay = [
        q.canonicalAnswer,
        q.chineseName,
        q.lineage,
        q.diseaseContext,
        q.prompt,
        q.explanation,
        ...(q.acceptedSynonyms || []),
        q.morphology ? Object.values(q.morphology).join(' ') : ''
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  }

  function renderChipGroup(container, items, activeValue, onSelect, { isList = false, dotMap = null } = {}) {
    container.innerHTML = '';
    for (const item of items) {
      const btn = el('button', `filter-chip${activeValue === item.value ? ' active' : ''}`);
      btn.type = 'button';

      const left = el('span', 'chip-label-inner');
      if (dotMap && dotMap[item.value]) {
        const dot = el('span', 'lineage-dot');
        dot.style.backgroundColor = dotMap[item.value];
        left.appendChild(dot);
      }
      left.appendChild(el('span', '', item.label));
      btn.appendChild(left);

      if (item.count !== undefined) {
        btn.appendChild(el('span', 'chip-count', String(item.count)));
      }
      btn.addEventListener('click', () => onSelect(item.value));
      container.appendChild(btn);
    }
  }

  function createCheckSvg() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '11');
    svg.setAttribute('height', '11');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '3.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('points', '20 6 9 17 4 12');
    svg.appendChild(poly);
    return svg;
  }

  function renderSlideScopeFilters() {
    const container = DOM.slideScopeFilterChips;
    if (!container) return;
    container.innerHTML = '';

    const scopes = state.slideScopes || [];
    const group = container.closest('.filter-group');
    if (group) group.classList.toggle('hidden', scopes.length === 0);
    if (scopes.length === 0) return;

    DOM.clearSlideScopeBtn.classList.toggle('hidden', state.filters.slideScopes.size === 0);

    const basePool = state.questions.filter((q) => matchesBaseFilters(q, 'slideScopes'));
    for (const sc of scopes) {
      let count = 0;
      for (const q of basePool) {
        if (questionMatchesSlideScope(q, sc)) count++;
      }
      const isActive = state.filters.slideScopes.has(sc.id);
      const btn = el('button', `slide-scope-chip${isActive ? ' active' : ''}`);
      btn.type = 'button';

      const left = el('span', 'cell-check-left');
      const box = el('span', 'cell-check-box');
      if (isActive) box.appendChild(createCheckSvg());
      left.appendChild(box);

      const main = el('span', 'slide-scope-main');
      main.appendChild(el('span', 'slide-scope-title', sc.label));
      if (sc.subtitle) {
        main.appendChild(el('span', 'slide-scope-sub', sc.subtitle));
      }
      left.appendChild(main);
      btn.appendChild(left);
      btn.appendChild(el('span', 'chip-count', String(count)));

      btn.addEventListener('click', () => {
        if (state.filters.slideScopes.has(sc.id)) {
          state.filters.slideScopes.delete(sc.id);
        } else {
          state.filters.slideScopes.add(sc.id);
        }
        applyFilters({ resetIndex: true });
      });
      container.appendChild(btn);
    }
  }

  function renderCellFilters() {
    const container = DOM.cellFilterList;
    if (!container) return;
    container.innerHTML = '';

    const cellMap = new Map();
    const basePool = state.questions.filter((q) => matchesBaseFilters(q, 'cells'));

    for (const q of basePool) {
      const name = q.canonicalAnswer;
      if (!name) continue;
      if (!cellMap.has(name)) {
        cellMap.set(name, {
          name,
          chineseName: q.chineseName || '',
          lineage: q.lineage || '',
          synonyms: q.acceptedSynonyms || [],
          count: 0
        });
      }
      cellMap.get(name).count++;
    }

    // Keep currently checked cells visible even if count drops to 0 under another active filter
    for (const selectedName of state.filters.cells) {
      if (!cellMap.has(selectedName)) {
        const refQ = state.questions.find((item) => item.canonicalAnswer === selectedName);
        cellMap.set(selectedName, {
          name: selectedName,
          chineseName: refQ ? refQ.chineseName || '' : '',
          lineage: refQ ? refQ.lineage || '' : '',
          synonyms: refQ ? refQ.acceptedSynonyms || [] : [],
          count: 0
        });
      }
    }

    const linOrder = (state.activeSubject && state.activeSubject.lineages) || [];
    const linRank = new Map(linOrder.map((l, idx) => [l, idx]));
    const kw = (state.cellFilterQuery || '').trim().toLowerCase();

    const rows = Array.from(cellMap.values()).filter((row) => {
      if (!kw) return true;
      const hay = [row.name, row.chineseName, ...(row.synonyms || [])].join(' ').toLowerCase();
      return hay.includes(kw);
    });

    rows.sort((a, b) => {
      const aSel = state.filters.cells.has(a.name) ? 0 : 1;
      const bSel = state.filters.cells.has(b.name) ? 0 : 1;
      if (aSel !== bSel) return aSel - bSel;
      const ra = linRank.has(a.lineage) ? linRank.get(a.lineage) : 999;
      const rb = linRank.has(b.lineage) ? linRank.get(b.lineage) : 999;
      if (ra !== rb) return ra - rb;
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });

    state.visibleCellNames = rows.map((r) => r.name);

    const selCount = state.filters.cells.size;
    DOM.selectedCellsBadge.classList.toggle('hidden', selCount === 0);
    DOM.selectedCellsBadge.textContent = selCount > 0 ? `已選 ${selCount}` : '';
    DOM.clearCellsBtn.classList.toggle('hidden', selCount === 0);
    DOM.selectVisibleCellsBtn.disabled = rows.length === 0;

    if (rows.length === 0) {
      container.appendChild(el('p', 'muted-note', '沒有符合關鍵字的血球項目'));
      return;
    }

    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const isActive = state.filters.cells.has(row.name);
      const btn = el('button', `cell-check-item${isActive ? ' active' : ''}`);
      btn.type = 'button';

      const left = el('span', 'cell-check-left');
      const box = el('span', 'cell-check-box');
      if (isActive) box.appendChild(createCheckSvg());
      left.appendChild(box);

      const dotColor = LINEAGE_COLORS[row.lineage];
      if (dotColor) {
        const dot = el('span', 'lineage-dot');
        dot.style.backgroundColor = dotColor;
        left.appendChild(dot);
      }

      const names = el('span', 'cell-check-names');
      names.appendChild(el('span', 'cell-check-en', row.name));
      if (row.chineseName) {
        names.appendChild(el('span', 'cell-check-zh', row.chineseName));
      }
      left.appendChild(names);

      btn.appendChild(left);
      btn.appendChild(el('span', 'chip-count', String(row.count)));

      btn.addEventListener('click', () => {
        if (state.filters.cells.has(row.name)) {
          state.filters.cells.delete(row.name);
        } else {
          state.filters.cells.add(row.name);
        }
        applyFilters({ resetIndex: true });
      });
      frag.appendChild(btn);
    }
    container.appendChild(frag);
  }

  function renderActiveFilterBar() {
    const f = state.filters;
    const pills = [];

    if (f.status !== 'all') {
      const stLabels = { unanswered: '未作答', wrong: '待複習', correct: '已答對' };
      pills.push({
        label: `狀態：${stLabels[f.status] || f.status}`,
        onRemove: () => {
          f.status = 'all';
        }
      });
    }
    if (f.qType !== 'all') {
      pills.push({
        label: `題型：${QTYPE_LABELS[f.qType] || f.qType}`,
        onRemove: () => {
          f.qType = 'all';
        }
      });
    }
    for (const sid of f.slideScopes) {
      const sc = state.slideScopeLookup.get(sid);
      pills.push({
        label: `投影片：${sc ? sc.shortLabel : sid}`,
        onRemove: () => {
          f.slideScopes.delete(sid);
        }
      });
    }
    if (f.lineage !== 'all') {
      const linLabels = (state.activeSubject && state.activeSubject.lineageLabels) || {};
      pills.push({
        label: `譜系：${linLabels[f.lineage] || f.lineage}`,
        onRemove: () => {
          f.lineage = 'all';
        }
      });
    }
    for (const cellName of f.cells) {
      pills.push({
        label: `細胞：${cellName}`,
        onRemove: () => {
          f.cells.delete(cellName);
        }
      });
    }
    if (f.sourceType !== 'all') {
      pills.push({
        label: `來源：${SOURCE_LABELS[f.sourceType] || f.sourceType}`,
        onRemove: () => {
          f.sourceType = 'all';
        }
      });
    }
    if (f.specimen !== 'all') {
      pills.push({
        label: `檢體：${f.specimen}`,
        onRemove: () => {
          f.specimen = 'all';
        }
      });
    }
    if (f.diseaseContext !== 'all') {
      pills.push({
        label: `單元：${f.diseaseContext}`,
        onRemove: () => {
          f.diseaseContext = 'all';
        }
      });
    }
    if (f.search) {
      pills.push({
        label: `搜尋：${f.search}`,
        onRemove: () => {
          f.search = '';
          DOM.globalSearchInput.value = '';
        }
      });
    }

    if (DOM.mobileFilterBadge) {
      DOM.mobileFilterBadge.textContent = String(pills.length);
      DOM.mobileFilterBadge.classList.toggle('hidden', pills.length === 0);
    }

    const bar = DOM.activeFilterBar;
    if (!bar) return;
    bar.innerHTML = '';
    if (pills.length === 0) {
      bar.classList.add('hidden');
      return;
    }

    bar.classList.remove('hidden');
    bar.appendChild(el('span', 'active-filter-label', '目前篩選：'));

    pills.forEach((p) => {
      const btn = el('button', 'active-filter-pill');
      btn.type = 'button';
      btn.appendChild(el('span', '', p.label));
      btn.appendChild(el('span', '', '×'));
      btn.addEventListener('click', () => {
        p.onRemove();
        applyFilters({ resetIndex: true });
      });
      bar.appendChild(btn);
    });

    const resetBtn = el('button', 'text-link', '清除全部');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', resetAllFilters);
    bar.appendChild(resetBtn);
  }

  function renderAllFilters() {
    const qs = state.questions;

    // Status chips
    const stCounts = { all: 0, unanswered: 0, wrong: 0, correct: 0 };
    qs.forEach((q) => {
      if (!matchesBaseFilters(q, 'status')) return;
      stCounts.all++;
      stCounts[getQuestionStatus(q.id)]++;
    });
    renderChipGroup(
      DOM.statusFilterChips,
      [
        { value: 'all', label: '全部', count: stCounts.all },
        { value: 'unanswered', label: '未作答', count: stCounts.unanswered },
        { value: 'wrong', label: '待複習', count: stCounts.wrong },
        { value: 'correct', label: '已答對', count: stCounts.correct }
      ],
      state.filters.status,
      (v) => {
        state.filters.status = v;
        applyFilters({ resetIndex: true });
      }
    );

    // qType chips
    const qtMap = new Map();
    qs.forEach((q) => {
      if (!matchesBaseFilters(q, 'qType')) return;
      const key = q.qType === 'cell_id' ? 'cell' : q.qType;
      qtMap.set(key, (qtMap.get(key) || 0) + 1);
    });
    const qtItems = [{ value: 'all', label: '全部題型', count: Array.from(qtMap.values()).reduce((a, b) => a + b, 0) }];
    for (const [k, cnt] of qtMap.entries()) {
      qtItems.push({ value: k, label: QTYPE_LABELS[k] || k, count: cnt });
    }
    renderChipGroup(DOM.qTypeFilterChips, qtItems, state.filters.qType, (v) => {
      state.filters.qType = v;
      applyFilters({ resetIndex: true });
    });

    renderSlideScopeFilters();

    // Lineage chips
    const linCounts = new Map();
    qs.forEach((q) => {
      if (!matchesBaseFilters(q, 'lineage')) return;
      linCounts.set(q.lineage, (linCounts.get(q.lineage) || 0) + 1);
    });
    const linOrder = (state.activeSubject && state.activeSubject.lineages) || [];
    const linLabels = (state.activeSubject && state.activeSubject.lineageLabels) || {};
    const orderedKeys = Array.from(new Set([...linOrder, ...linCounts.keys()])).filter((k) => linCounts.has(k));
    const linItems = [{ value: 'all', label: '全部細胞譜系', count: Array.from(linCounts.values()).reduce((a, b) => a + b, 0) }];
    for (const k of orderedKeys) {
      linItems.push({ value: k, label: linLabels[k] || k, count: linCounts.get(k) });
    }
    renderChipGroup(
      DOM.lineageFilterChips,
      linItems,
      state.filters.lineage,
      (v) => {
        state.filters.lineage = v;
        applyFilters({ resetIndex: true });
      },
      { isList: true, dotMap: LINEAGE_COLORS }
    );

    renderCellFilters();

    // SourceType chips
    const srcCounts = new Map();
    qs.forEach((q) => {
      if (!matchesBaseFilters(q, 'sourceType')) return;
      srcCounts.set(q.sourceType, (srcCounts.get(q.sourceType) || 0) + 1);
    });
    const srcItems = [{ value: 'all', label: '全部來源', count: Array.from(srcCounts.values()).reduce((a, b) => a + b, 0) }];
    for (const [k, cnt] of srcCounts.entries()) {
      srcItems.push({ value: k, label: SOURCE_LABELS[k] || k, count: cnt });
    }
    renderChipGroup(DOM.sourceFilterChips, srcItems, state.filters.sourceType, (v) => {
      state.filters.sourceType = v;
      applyFilters({ resetIndex: true });
    });

    // Specimen chips
    const specCounts = new Map();
    qs.forEach((q) => {
      if (!matchesBaseFilters(q, 'specimen')) return;
      const sp = q.specimen || 'PB';
      specCounts.set(sp, (specCounts.get(sp) || 0) + 1);
    });
    const specItems = [{ value: 'all', label: '全部檢體', count: Array.from(specCounts.values()).reduce((a, b) => a + b, 0) }];
    for (const [k, cnt] of Array.from(specCounts.entries()).sort()) {
      specItems.push({ value: k, label: k, count: cnt });
    }
    renderChipGroup(DOM.specimenFilterChips, specItems, state.filters.specimen, (v) => {
      state.filters.specimen = v;
      applyFilters({ resetIndex: true });
    });

    // Disease context chips
    const disCounts = new Map();
    qs.forEach((q) => {
      if (!matchesBaseFilters(q, 'diseaseContext')) return;
      const dc = q.diseaseContext || '其他';
      disCounts.set(dc, (disCounts.get(dc) || 0) + 1);
    });
    const disItems = [{ value: 'all', label: '全部疾病／單元', count: Array.from(disCounts.values()).reduce((a, b) => a + b, 0) }];
    for (const [k, cnt] of Array.from(disCounts.entries()).sort((a, b) => b[1] - a[1])) {
      disItems.push({ value: k, label: k, count: cnt });
    }
    renderChipGroup(DOM.diseaseFilterChips, disItems, state.filters.diseaseContext, (v) => {
      state.filters.diseaseContext = v;
      applyFilters({ resetIndex: true });
    });

    renderActiveFilterBar();
  }

  function updateStatsUI() {
    const total = state.questions.length;
    let answered = 0;
    let correctNow = 0;
    let wrongNow = 0;
    for (const q of state.questions) {
      const st = getQuestionStatus(q.id);
      if (st !== 'unanswered') answered++;
      if (st === 'correct') correctNow++;
      if (st === 'wrong') wrongNow++;
    }
    DOM.statFiltered.textContent = String(state.filteredQuestions.length);
    DOM.statWrong.textContent = String(wrongNow);
    DOM.statAccuracy.textContent = answered > 0 ? `${Math.round((correctNow / answered) * 100)}%` : '—';
    const pct = total > 0 ? Math.round((correctNow / total) * 100) : 0;
    DOM.statProgressBar.style.width = `${pct}%`;
  }

  function applyFilters({ resetIndex = false } = {}) {
    state.filteredQuestions = state.questions.filter((q) => matchesBaseFilters(q, null));
    renderAllFilters();
    updateStatsUI();

    if (state.mode === 'atlas') {
      renderAtlasGrid();
      return;
    }

    if (state.exam.active) return;

    state.orderedQueue = state.tweaks.shuffle
      ? shuffleArray(state.filteredQuestions)
      : state.filteredQuestions.slice();

    if (resetIndex || state.currentIndex >= state.orderedQueue.length) {
      state.currentIndex = 0;
    }
    renderCurrentQuestion();
  }

  function resetAllFilters() {
    state.cellFilterQuery = '';
    if (DOM.cellFilterSearchInput) DOM.cellFilterSearchInput.value = '';
    state.filters = {
      status: 'all',
      qType: 'all',
      slideScopes: new Set(),
      lineage: 'all',
      cells: new Set(),
      sourceType: 'all',
      specimen: 'all',
      diseaseContext: 'all',
      search: ''
    };
    DOM.globalSearchInput.value = '';
    applyFilters({ resetIndex: true });
  }

  /* ==================== Practice & Microscope Stage ==================== */

  function getActiveQueue() {
    return state.exam.active ? state.exam.items : state.orderedQueue;
  }

  function getActiveIndex() {
    return state.exam.active ? state.exam.index : state.currentIndex;
  }

  function setActiveIndex(idx) {
    if (state.exam.active) {
      state.exam.index = idx;
    } else {
      state.currentIndex = idx;
    }
  }

  function getCurrentQuestion() {
    const qList = getActiveQueue();
    const idx = getActiveIndex();
    return qList[idx] || null;
  }

  function renderQuestionMetaBadges(q, isSubmitted) {
    DOM.questionMetaBadges.innerHTML = '';
    DOM.questionMetaBadges.appendChild(el('span', 'badge badge-indigo', QTYPE_LABELS[q.qType] || q.qType));
    if (state.exam.active) {
      DOM.questionMetaBadges.appendChild(el('span', 'badge badge-neutral', q.specimen || 'PB'));
    } else {
      DOM.questionMetaBadges.appendChild(el('span', 'badge badge-neutral', q.lineage));
      const hideDiseaseBadge = q.qType === 'disease' && !isSubmitted;
      if (q.diseaseContext && !hideDiseaseBadge) {
        DOM.questionMetaBadges.appendChild(el('span', 'badge badge-neutral', q.diseaseContext));
      }
      DOM.questionMetaBadges.appendChild(el('span', 'badge badge-neutral', q.specimen || 'PB'));
      DOM.questionMetaBadges.appendChild(el('span', 'badge badge-neutral', SOURCE_LABELS[q.sourceType] || q.sourceType));
    }
    if (q.target && (q.target.letter || q.target.originalLabel)) {
      const lbl = q.target.letter || q.target.originalLabel;
      DOM.questionMetaBadges.appendChild(el('span', 'badge badge-amber mono', `標記 (${lbl})`));
    }
  }

  function syncAnswerBarMode() {
    const inExam = state.exam.active;
    DOM.hintBtn.classList.toggle('hidden', inExam);
    const typoLbl = DOM.inlineTypoCheck.closest('label');
    const autoLbl = DOM.inlineAutocompleteCheck.closest('label');
    if (typoLbl) typoLbl.classList.toggle('hidden', inExam);
    if (autoLbl) autoLbl.classList.toggle('hidden', inExam);
    if (inExam) {
      DOM.answerInput.removeAttribute('list');
    } else {
      refreshDatalist();
    }
  }

  function renderCurrentQuestion() {
    const qList = getActiveQueue();
    const q = getCurrentQuestion();

    if (!q) {
      DOM.noFilterMatch.classList.remove('hidden');
      DOM.practiceActiveArea.classList.add('hidden');
      return;
    }

    DOM.noFilterMatch.classList.add('hidden');
    DOM.practiceActiveArea.classList.remove('hidden');

    const idx = getActiveIndex();
    DOM.questionCounter.textContent = `${idx + 1} / ${qList.length}`;
    DOM.prevQBtn.disabled = idx <= 0;
    DOM.nextQBtn.disabled = idx >= qList.length - 1;

    const prevGrade = state.exam.active ? state.exam.results.get(q.id) : state.submittedMap.get(q.id);
    renderQuestionMetaBadges(q, Boolean(prevGrade));
    syncAnswerBarMode();

    DOM.questionPrompt.innerHTML = bankStore.sanitizeHtml(q.prompt || '請辨識圖中血球之英文名稱：');

    // Target controls & Sibling toggle visibility
    const hasPointTarget = Boolean(q.target && Number.isFinite(q.target.x) && Number.isFinite(q.target.y));
    DOM.toggleMarkersBtn.classList.toggle('hidden', !hasPointTarget);
    DOM.focusTargetBtn.classList.toggle('hidden', !hasPointTarget);

    const hasSiblings = Boolean(q.target && Array.isArray(q.target.siblings) && q.target.siblings.length > 1);
    DOM.toggleSiblingsBtn.classList.toggle('hidden', !hasSiblings);
    const showSiblings = hasSiblings && (state.showSiblingsOverride !== null ? state.showSiblingsOverride : state.tweaks.showSiblings);
    DOM.toggleSiblingsBtn.classList.toggle('active', showSiblings);

    // Disease panel thumbnails
    state.activePanelIndex = -1;
    renderDiseasePanelRow(q);

    // Load canvas stage
    const siblingStatusMap = new Map();
    if (hasSiblings) {
      const activeLetter = q.target.letter || q.target.originalLabel;
      for (const s of q.target.siblings) {
        const sKey = s.letter || s.label;
        siblingStatusMap.set(sKey, sKey === activeLetter ? 'active' : 'pending');
      }
    }
    mainStage.setShowSiblings(showSiblings, siblingStatusMap);
    mainStage.loadQuestion(q, {
      rotationMode: state.tweaks.rotationMode,
      markersHidden: state.markersHidden,
      showSiblings
    });

    // Reset typing form / restore if already submitted
    state.hintLevel = 0;
    DOM.hintLevelTag.textContent = '';
    DOM.hintMaskDisplay.classList.add('hidden');
    DOM.hintMaskDisplay.textContent = '';

    if (prevGrade) {
      DOM.answerInput.value = prevGrade.userRaw || '';
      renderFeedback(q, prevGrade);
    } else {
      DOM.answerInput.value = '';
      DOM.feedbackCard.classList.add('hidden');
    }
  }

  function renderDiseasePanelRow(q) {
    const panels = Array.isArray(q.resolvedPanelImages) ? q.resolvedPanelImages : [];
    if (panels.length === 0) {
      DOM.diseasePanelRow.classList.add('hidden');
      DOM.diseasePanelRow.innerHTML = '';
      return;
    }

    DOM.diseasePanelRow.classList.remove('hidden');
    DOM.diseasePanelRow.innerHTML = '';

    const entries = [
      { idx: -1, resolvedImage: q.resolvedImage, bgColor: q.bgColor, label: '視野 1' },
      ...panels.map((p, i) => ({
        idx: i,
        resolvedImage: p.resolvedImage || p.image,
        bgColor: p.bgColor || q.bgColor,
        label: p.caption || `視野 ${i + 2}`
      }))
    ];

    entries.forEach((item) => {
      const btn = el('button', `disease-thumb-btn${state.activePanelIndex === item.idx ? ' active' : ''}`);
      btn.type = 'button';
      const img = document.createElement('img');
      img.src = item.resolvedImage;
      img.alt = item.label;
      btn.appendChild(img);
      btn.appendChild(el('span', '', item.label));
      btn.addEventListener('click', () => {
        state.activePanelIndex = item.idx;
        renderDiseasePanelRow(q);
        mainStage.loadQuestion(
          {
            ...q,
            resolvedImage: item.resolvedImage,
            bgColor: item.bgColor
          },
          {
            rotationMode: state.tweaks.rotationMode,
            markersHidden: state.markersHidden
          }
        );
      });
      DOM.diseasePanelRow.appendChild(btn);
    });
  }

  /* ==================== Typing Grader & Feedback ==================== */

  function handleAnswerSubmit(e) {
    if (e) e.preventDefault();
    const q = getCurrentQuestion();
    if (!q) return;

    const raw = DOM.answerInput.value.trim();
    if (!raw) {
      DOM.answerInput.focus();
      return;
    }

    const allowTypo = state.exam.active ? state.exam.allowTypo : state.tweaks.allowTypo;
    const grade = grader.gradeAnswer(raw, q, {
      allowTypo,
      allKnownNormalizedTerms: state.knownTermSet
    });

    if (state.exam.active) {
      state.exam.results.set(q.id, grade);
      updateExamBanner();
    } else {
      state.submittedMap.set(q.id, grade);
    }

    // Update persistent progress
    const prev = state.progress[q.id] || { attempts: 0, correct: 0, lastWrong: false };
    const isPass = grade.status === 'correct' || grade.status === 'typo_accepted';
    state.progress[q.id] = {
      attempts: prev.attempts + 1,
      correct: prev.correct + (isPass ? 1 : 0),
      lastWrong: !isPass,
      lastAnswer: grade.userRaw,
      updatedAt: new Date().toISOString()
    };
    saveProgress();
    updateStatsUI();
    renderAllFilters();
    renderQuestionMetaBadges(q, true);

    renderFeedback(q, grade);
  }

  function renderMorphologyGrid(container, morph, qType) {
    container.innerHTML = '';
    container.classList.remove('morph-count-5');
    if (!morph) {
      container.classList.add('hidden');
      return;
    }
    const isDisease = qType === 'disease';
    const fields = isDisease
      ? [
          ['size', '整體血象 Smear Overview'],
          ['ncRatio', '比例／芽球 Blasts / Ratio'],
          ['nucleus', '代表核特徵 Key Nuclei'],
          ['chromatin', '染色質／指標 Chromatin / Markers'],
          ['cytoplasm', '胞質與線索 Cytoplasm & Clues'],
          ['granulesInclusions', '顆粒與包涵體 Granules'],
          ['keyFeature', '鑑別關鍵 Key Feature']
        ]
      : [
          ['size', '細胞大小 Size'],
          ['ncRatio', '核質比 N:C Ratio'],
          ['nucleus', '細胞核形狀 Nucleus'],
          ['chromatin', '染色質／核仁 Chromatin'],
          ['cytoplasm', '細胞質特徵 Cytoplasm'],
          ['granulesInclusions', '顆粒與包涵體 Granules'],
          ['keyFeature', '鑑別關鍵 Key Feature']
        ];
    let count = 0;
    for (const [k, label] of fields) {
      const val = morph[k];
      if (!val) continue;
      count++;
      const card = el('div', 'morph-item');
      card.appendChild(el('div', 'morph-label', label));
      card.appendChild(el('div', 'morph-val', val));
      container.appendChild(card);
    }
    if (count === 5) container.classList.add('morph-count-5');
    container.classList.toggle('hidden', count === 0);
  }

  function renderFeedback(q, grade) {
    DOM.feedbackCard.classList.remove('hidden', 'is-correct', 'is-typo', 'is-wrong');
    DOM.feedbackBadge.className = 'badge';

    if (grade.status === 'correct') {
      DOM.feedbackCard.classList.add('is-correct');
      DOM.feedbackBadge.classList.add('badge-emerald');
      DOM.feedbackBadge.textContent = grade.isSynonymHit ? '完全正確（同義詞通過）' : '完全正確';
    } else if (grade.status === 'typo_accepted') {
      DOM.feedbackCard.classList.add('is-typo');
      DOM.feedbackBadge.classList.add('badge-amber');
      DOM.feedbackBadge.textContent = '容許 1 字拼寫誤差通過';
    } else {
      DOM.feedbackCard.classList.add('is-wrong');
      DOM.feedbackBadge.classList.add('badge-rose');
      DOM.feedbackBadge.textContent = '答案不符';
    }

    DOM.feedbackCanonical.textContent = q.canonicalAnswer;
    DOM.feedbackChinese.textContent = q.chineseName ? `(${q.chineseName})` : '';

    // Diff display
    if (grade.status !== 'correct' && grade.diff) {
      DOM.diffDisplay.classList.remove('hidden');
      DOM.diffDisplay.innerHTML = '';

      const userRow = el('div', 'diff-row');
      userRow.appendChild(el('span', 'diff-label', '您的輸入：'));
      const userSpan = el('span');
      for (const tok of grade.diff.userTokens) {
        userSpan.appendChild(el('span', tok.type === 'del' ? 'diff-char-del' : '', tok.ch));
      }
      userRow.appendChild(userSpan);

      const targetRow = el('div', 'diff-row');
      targetRow.appendChild(el('span', 'diff-label', '標準拼寫：'));
      const targetSpan = el('span');
      for (const tok of grade.diff.targetTokens) {
        targetSpan.appendChild(el('span', tok.type === 'ins' ? 'diff-char-ins' : '', tok.ch));
      }
      targetRow.appendChild(targetSpan);

      DOM.diffDisplay.appendChild(userRow);
      DOM.diffDisplay.appendChild(targetRow);
    } else {
      DOM.diffDisplay.classList.add('hidden');
    }

    // Accepted synonyms
    const syns = (q.acceptedSynonyms || []).filter((s) => s.toLowerCase() !== q.canonicalAnswer.toLowerCase());
    if (syns.length > 0) {
      DOM.synonymsRow.classList.remove('hidden');
      DOM.synonymsRow.innerHTML = '';
      DOM.synonymsRow.appendChild(el('span', '', '可接受同義名稱：'));
      syns.slice(0, 6).forEach((s) => {
        DOM.synonymsRow.appendChild(el('span', 'badge badge-neutral mono', s));
      });
    } else {
      DOM.synonymsRow.classList.add('hidden');
    }

    // Explanation
    if (q.explanation) {
      DOM.explanationText.classList.remove('hidden');
      DOM.explanationText.innerHTML = bankStore.sanitizeHtml(q.explanation);
    } else {
      DOM.explanationText.classList.add('hidden');
    }

    // 5-point Morphology
    renderMorphologyGrid(DOM.morphologyGrid, q.morphology, q.qType);

    // Confused With differential chips
    const cw = q.confusedWith || [];
    if (cw.length > 0) {
      DOM.confusedWithRow.classList.remove('hidden');
      DOM.confusedWithRow.innerHTML = '';
      DOM.confusedWithRow.appendChild(el('span', '', '容易混淆鑑別：'));
      cw.forEach((term) => {
        const pill = el('button', 'confused-pill', term);
        pill.type = 'button';
        pill.addEventListener('click', () => openAtlasDetail(q, term));
        DOM.confusedWithRow.appendChild(pill);
      });
    } else {
      DOM.confusedWithRow.classList.add('hidden');
    }

    // Siblings summary for multi-cell TIFs
    if (q.target && Array.isArray(q.target.siblings) && q.target.siblings.length > 1) {
      DOM.siblingSummaryTable.classList.remove('hidden');
      DOM.siblingSummaryTable.innerHTML = '';
      DOM.siblingSummaryTable.appendChild(el('span', 'confused-row', '同片其他細胞：'));
      const activeLetter = q.target.letter || q.target.originalLabel;
      const groupId = q.target.groupId;

      q.target.siblings.forEach((sib) => {
        const sLetter = sib.letter || sib.label;
        const isCurrent = sLetter === activeLetter;
        const pill = el('button', `sibling-pill${isCurrent ? ' active' : ''}`);
        pill.type = 'button';
        pill.textContent = `(${sLetter}) ${sib.answer}${sib.chineseName ? ' · ' + sib.chineseName : ''}`;
        pill.addEventListener('click', () => {
          const targetIdx = getActiveQueue().findIndex(
            (item) =>
              item.target &&
              item.target.groupId === groupId &&
              (item.target.letter || item.target.originalLabel) === sLetter
          );
          if (targetIdx >= 0) {
            setActiveIndex(targetIdx);
            renderCurrentQuestion();
          }
        });
        DOM.siblingSummaryTable.appendChild(pill);
      });
    } else {
      DOM.siblingSummaryTable.classList.add('hidden');
    }

    if (q.ref) {
      const cleanRef = q.ref.replace(/^data\//, '').replace(/^slides\//, '講義：');
      DOM.sourceRefFoot.textContent = `來源：${cleanRef}`;
    } else {
      DOM.sourceRefFoot.textContent = '';
    }

    // Next button text in exam mode
    const qList = getActiveQueue();
    const isLastExam = state.exam.active && getActiveIndex() >= qList.length - 1;
    DOM.nextAfterSubmitBtn.textContent = isLastExam ? '查看跑台成績 →' : '下一題 →';
  }

  function advanceQuestion(delta) {
    const qList = getActiveQueue();
    if (qList.length === 0) return;
    const nextIdx = getActiveIndex() + delta;
    if (nextIdx < 0) return;
    if (nextIdx >= qList.length) {
      if (state.exam.active) {
        finishSpotExam();
      }
      return;
    }
    setActiveIndex(nextIdx);
    renderCurrentQuestion();
    if (global.innerWidth >= 768) {
      DOM.answerInput.focus();
    }
  }

  /* ==================== Spot Exam Mode ==================== */

  function openExamSetup() {
    DOM.examAllowTypoCheck.checked = state.tweaks.allowTypo;
    openDialog(DOM.examSetupDialog);
  }

  function startSpotExam() {
    const count = parseInt(DOM.examCountSelect.value, 10) || 15;
    const scope = DOM.examScopeSelect.value;
    const limitSec = parseInt(DOM.examTimeSelect.value, 10) || 0;
    const allowTypo = DOM.examAllowTypoCheck.checked;

    let pool = [];
    if (scope === 'all') {
      pool = state.questions.slice();
    } else if (scope === 'wrong') {
      pool = state.questions.filter((q) => getQuestionStatus(q.id) === 'wrong');
      if (pool.length === 0) pool = state.filteredQuestions.slice();
    } else {
      pool = state.filteredQuestions.slice();
    }

    if (pool.length === 0) {
      alert('所選範圍沒有可用題目，請先放寬篩選條件或選擇「全題庫隨機抽題」。');
      return;
    }

    const picked = shuffleArray(pool).slice(0, Math.min(count, pool.length));
    stopExamTimer();

    state.exam = {
      active: true,
      items: picked,
      index: 0,
      results: new Map(),
      remainingSec: limitSec,
      totalSec: limitSec,
      timerId: null,
      allowTypo
    };

    closeDialog(DOM.examSetupDialog);
    switchModeUI('exam');
    DOM.examBanner.classList.remove('hidden');
    updateExamBanner();

    if (limitSec > 0) {
      state.exam.timerId = setInterval(() => {
        state.exam.remainingSec = Math.max(0, state.exam.remainingSec - 1);
        updateExamBanner();
        if (state.exam.remainingSec <= 0) {
          finishSpotExam({ autoTimeout: true });
        }
      }, 1000);
    }

    renderCurrentQuestion();
  }

  function stopExamTimer() {
    if (state.exam.timerId) {
      clearInterval(state.exam.timerId);
      state.exam.timerId = null;
    }
  }

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateExamBanner() {
    const total = state.exam.items.length;
    const answered = state.exam.results.size;
    DOM.examProgressText.textContent = `已作答 ${answered} / ${total}`;
    DOM.examTimerText.textContent = state.exam.totalSec > 0 ? formatDuration(state.exam.remainingSec) : '不限時';
  }

  function finishSpotExam(opts) {
    const autoTimeout = Boolean(opts && opts.autoTimeout);
    const items = state.exam.items;
    const results = state.exam.results;
    const unanswered = items.length - results.size;

    if (!autoTimeout && unanswered > 0) {
      if (!confirm(`尚有 ${unanswered} 題未作答，確定要提前交卷結算嗎？`)) {
        return;
      }
    }

    stopExamTimer();

    let passCount = 0;
    const byLineage = new Map();
    const wrongItems = [];

    for (const q of items) {
      const r = results.get(q.id);
      const passed = Boolean(r && (r.status === 'correct' || r.status === 'typo_accepted'));
      if (passed) passCount++;
      else wrongItems.push({ q, r });

      const lin = q.lineage || '其他';
      if (!byLineage.has(lin)) byLineage.set(lin, { total: 0, pass: 0 });
      const rec = byLineage.get(lin);
      rec.total++;
      if (passed) rec.pass++;
    }

    const total = items.length || 1;
    const pct = Math.round((passCount / total) * 100);
    const usedSec = state.exam.totalSec > 0 ? state.exam.totalSec - state.exam.remainingSec : 0;

    DOM.examReportBody.innerHTML = '';
    const kpis = el('div', 'report-summary-grid');
    [
      ['最終成績', `${pct}%`],
      ['答對題數', `${passCount} / ${total}`],
      ['作答時間', state.exam.totalSec > 0 ? formatDuration(usedSec) : '不限時']
    ].forEach(([lbl, val]) => {
      const box = el('div', 'report-kpi');
      box.appendChild(el('div', 'stat-label', lbl));
      box.appendChild(el('div', 'report-kpi-val mono', val));
      kpis.appendChild(box);
    });
    DOM.examReportBody.appendChild(kpis);

    DOM.examReportBody.appendChild(el('h4', 'section-subhead', '各血球譜系表現'));
    const linList = el('div', 'report-list');
    for (const [lin, stat] of byLineage.entries()) {
      const row = el('div', 'report-row');
      row.appendChild(el('span', '', lin));
      row.appendChild(el('span', 'mono', `${stat.pass} / ${stat.total} (${Math.round((stat.pass / stat.total) * 100)}%)`));
      linList.appendChild(row);
    }
    DOM.examReportBody.appendChild(linList);

    if (wrongItems.length > 0) {
      const h = el('h4', 'section-subhead', `錯誤／未作答清單 (${wrongItems.length} 題，點擊可看圖解)`);
      h.style.marginTop = '14px';
      DOM.examReportBody.appendChild(h);
      const wList = el('div', 'report-list');
      wrongItems.forEach(({ q, r }) => {
        const row = el('button', 'report-row clickable');
        row.type = 'button';
        const left = el('span', '', `${q.canonicalAnswer}${q.chineseName ? ' · ' + q.chineseName : ''}`);
        const right = el('span', 'mono', r && r.userRaw ? `作答：${r.userRaw}` : '未作答');
        right.style.color = 'var(--rose)';
        row.appendChild(left);
        row.appendChild(right);
        row.addEventListener('click', () => {
          closeDialog(DOM.examReportDialog);
          openAtlasDetail(q);
        });
        wList.appendChild(row);
      });
      DOM.examReportBody.appendChild(wList);
    }

    DOM.reviewWrongFromReportBtn.classList.toggle('hidden', wrongItems.length === 0);

    state.exam.active = false;
    DOM.examBanner.classList.add('hidden');
    syncAnswerBarMode();
    switchModeUI('practice');
    applyFilters({ resetIndex: true });

    openDialog(DOM.examReportDialog);
  }

  /* ==================== Atlas Gallery & Differential Compare ==================== */

  function renderAtlasGrid() {
    const items = state.filteredQuestions;
    DOM.atlasCountBadge.textContent = `${items.length} 張`;
    DOM.atlasGrid.classList.toggle('blindfold', state.atlasBlindfold);
    DOM.atlasGrid.innerHTML = '';

    if (items.length === 0) {
      DOM.atlasGrid.appendChild(el('p', 'muted-note', '目前篩選條件沒有符合的血球圖譜。'));
      return;
    }

    const frag = document.createDocumentFragment();
    items.forEach((q) => {
      const isRevealed = state.revealedAtlasIds.has(q.id);
      const card = el('button', `atlas-card${isRevealed ? ' revealed' : ''}`);
      card.type = 'button';

      const thumbWrap = el('div', 'atlas-thumb-wrap');
      if (q.bgColor) thumbWrap.style.backgroundColor = q.bgColor;
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = q.resolvedImage || q.image;
      img.alt = state.atlasBlindfold && !isRevealed ? '血液顯微影像' : q.canonicalAnswer;
      thumbWrap.appendChild(img);

      if (q.target && Number.isFinite(q.target.x) && Number.isFinite(q.target.y)) {
        const dot = el('span', 'atlas-target-dot');
        dot.style.left = `${(q.target.x * 100).toFixed(2)}%`;
        dot.style.top = `${(q.target.y * 100).toFixed(2)}%`;
        thumbWrap.appendChild(dot);
      }

      const body = el('div', 'atlas-card-body');
      body.appendChild(el('div', 'atlas-card-title', q.canonicalAnswer));
      if (q.chineseName) {
        body.appendChild(el('div', 'atlas-card-zh', q.chineseName));
      }
      const meta = el('div', 'atlas-card-meta');
      meta.appendChild(el('span', '', q.lineage));
      meta.appendChild(el('span', '', q.diseaseContext || q.specimen || ''));
      body.appendChild(meta);

      card.appendChild(thumbWrap);
      card.appendChild(body);

      card.addEventListener('click', () => {
        if (state.atlasBlindfold && !state.revealedAtlasIds.has(q.id)) {
          state.revealedAtlasIds.add(q.id);
          card.classList.add('revealed');
          return;
        }
        openAtlasDetail(q);
      });

      frag.appendChild(card);
    });
    DOM.atlasGrid.appendChild(frag);
  }

  function findCompareEntry(termName) {
    if (!termName) return null;
    const normTarget = grader.normalizeAnswer(termName);

    // Search taxonomy first, then sample question for photo
    let taxMatch = null;
    for (const val of Object.values(state.taxonomy || {})) {
      if (grader.normalizeAnswer(val.canonicalAnswer) === normTarget) {
        taxMatch = val;
        break;
      }
    }
    const sampleQ = state.questions.find(
      (item) => grader.normalizeAnswer(item.canonicalAnswer) === normTarget
    );

    if (!taxMatch && !sampleQ) return null;
    return {
      canonicalAnswer: (sampleQ && sampleQ.canonicalAnswer) || (taxMatch && taxMatch.canonicalAnswer) || termName,
      chineseName: (sampleQ && sampleQ.chineseName) || (taxMatch && taxMatch.chineseName) || '',
      morphology: (sampleQ && sampleQ.morphology) || (taxMatch && taxMatch.morphology) || null,
      image: sampleQ ? sampleQ.resolvedImage || sampleQ.image : '',
      bgColor: sampleQ ? sampleQ.bgColor : '#dfe3e8'
    };
  }

  function renderCompareColumn(termName) {
    const entry = findCompareEntry(termName);
    DOM.comparePreviewBox.innerHTML = '';
    if (!entry) {
      DOM.comparePreviewBox.appendChild(el('p', 'muted-note', '此鑑別項目目前無對應影像資料'));
      renderMorphologyGrid(DOM.compareMorphologyBox, null);
      return;
    }
    if (entry.image) {
      DOM.comparePreviewBox.style.backgroundColor = entry.bgColor || '';
      const img = document.createElement('img');
      img.src = entry.image;
      img.alt = entry.canonicalAnswer;
      DOM.comparePreviewBox.appendChild(img);
    } else {
      DOM.comparePreviewBox.appendChild(el('p', 'muted-note', `${entry.canonicalAnswer}（僅文字型態特徵對照）`));
    }
    renderMorphologyGrid(DOM.compareMorphologyBox, entry.morphology);
  }

  function openAtlasDetail(q, preferredCompareTerm) {
    state.activeDetailQuestion = q;
    DOM.detailTitle.textContent = `${q.canonicalAnswer}${q.chineseName ? ' · ' + q.chineseName : ''}`;
    DOM.detailSubtitle.textContent = `${q.lineage} · ${q.diseaseContext || ''} (${q.specimen || 'PB'})`;
    renderMorphologyGrid(DOM.detailMorphologyBox, q.morphology, q.qType);
    DOM.detailExplanation.innerHTML = bankStore.sanitizeHtml(q.explanation || '');

    // Populate compareSelect with confusedWith first, then all taxonomy/question terms
    const optionsSet = new Set();
    (q.confusedWith || []).forEach((t) => optionsSet.add(t));
    for (const item of state.questions) {
      if (item.canonicalAnswer !== q.canonicalAnswer) {
        optionsSet.add(item.canonicalAnswer);
      }
    }
    DOM.compareSelect.innerHTML = '';
    const list = Array.from(optionsSet);
    list.forEach((term) => {
      const opt = document.createElement('option');
      opt.value = term;
      opt.textContent = term;
      DOM.compareSelect.appendChild(opt);
    });

    const initialCompare = preferredCompareTerm || (q.confusedWith && q.confusedWith[0]) || list[0] || '';
    if (initialCompare) {
      DOM.compareSelect.value = initialCompare;
      renderCompareColumn(initialCompare);
    } else {
      renderCompareColumn('');
    }

    openDialog(DOM.atlasDetailDialog);

    // Load interactive MicroscopeStage inside detail dialog after modal lays out
    requestAnimationFrame(() => {
      if (!detailStage) {
        detailStage = new MicroscopeStage(DOM.detailCanvas, { rotationMode: 'off' });
      }
      detailStage.loadQuestion(q, {
        rotationMode: 'off',
        aug: { angleDeg: 0, flipX: false, flipY: false, scale: 1 },
        markersHidden: false,
        showSiblings: false
      });
    });
  }

  /* ==================== Bank Manager & Import/Export ==================== */

  function setBankStatus(type, msg) {
    DOM.bankImportStatus.className = `status-banner ${type}`;
    DOM.bankImportStatus.textContent = msg;
    DOM.bankImportStatus.classList.remove('hidden');
  }

  function renderBankManagerList() {
    DOM.bankListContainer.innerHTML = '';
    if (state.banksCatalog.length === 0) {
      DOM.bankListContainer.appendChild(el('p', 'muted-note', '目前沒有已載入的題庫。'));
      return;
    }

    state.banksCatalog.forEach((b) => {
      const isActive = b.id === state.activeBankId;
      const row = el('div', `bank-row${isActive ? ' active' : ''}`);
      const info = el('div');
      info.appendChild(el('div', '', `${b.name}${isActive ? '（使用中）' : ''}`));
      const metaText = `${b.isLocal ? '本機內建' : 'IndexedDB 匯入'} · ${b.questionCount || '?'} 題`;
      info.appendChild(el('div', 'bank-row-meta', metaText));

      const actions = el('div', 'nav-pair');
      if (!isActive) {
        const useBtn = el('button', 'btn btn-xs btn-primary', '切換');
        useBtn.type = 'button';
        useBtn.addEventListener('click', async () => {
          await activateBank(b.id);
          closeDialog(DOM.bankManagerDialog);
        });
        actions.appendChild(useBtn);
      }
      if (!b.isLocal) {
        const delBtn = el('button', 'btn btn-xs btn-outline', '刪除');
        delBtn.type = 'button';
        delBtn.addEventListener('click', async () => {
          if (!confirm(`確定刪除匯入的題庫「${b.name}」嗎？`)) return;
          await bankStore.deleteBank(b.id);
          recordDeletedBank(b.id);
          await refreshBanksCatalog();
          if (state.activeBankId === b.id) {
            await activateBank(null);
          }
        });
        actions.appendChild(delBtn);
      }

      row.appendChild(info);
      row.appendChild(actions);
      DOM.bankListContainer.appendChild(row);
    });
  }

  async function handleImportFile() {
    const file = DOM.bankFileInput.files && DOM.bankFileInput.files[0];
    if (!file) {
      setBankStatus('error', '請先選擇一個 .json 題庫檔案！');
      return;
    }
    setBankStatus('loading', '正在解析並匯入題庫到瀏覽器資料庫…');
    try {
      const record = await bankStore.importFromFile(file);
      clearDeletedBank(record.id);
      await refreshBanksCatalog();
      await activateBank(record.id);
      setBankStatus('success', `成功匯入「${record.name}」，共 ${record.questionCount} 題！`);
    } catch (err) {
      setBankStatus('error', `匯入失敗：${err.message}`);
    }
  }

  async function handleImportUrl() {
    const url = DOM.bankUrlInput.value.trim();
    if (!url) {
      setBankStatus('error', '請貼上題庫 JSON 網址！');
      return;
    }
    setBankStatus('loading', '正在從網址下載並驗證題庫…');
    try {
      const record = await bankStore.importFromUrl(url);
      clearDeletedBank(record.id);
      await refreshBanksCatalog();
      await activateBank(record.id);
      setBankStatus('success', `成功載入「${record.name}」，共 ${record.questionCount} 題！`);
    } catch (err) {
      setBankStatus('error', `載入失敗：${err.message}`);
    }
  }

  async function handleExportCurrentBank() {
    if (!state.activeBankId) return;
    const entry = state.banksCatalog.find((b) => b.id === state.activeBankId);
    if (!entry) return;

    let payload;
    if (!entry.isLocal) {
      const record = await bankStore.getBank(entry.id);
      payload = bankStore.exportBankJson(record);
    } else {
      // Local built-in bank: include questions & taxonomy; embed images when fetchable over HTTP
      const imagesMap = {};
      if (global.location && global.location.protocol !== 'file:') {
        setBankStatus('loading', '正在打包本機影像為單檔 JSON…');
        for (const q of state.questions) {
          const srcs = [q.image, ...((q.panelImages || []).map((p) => p.image || p))].filter(Boolean);
          for (const src of srcs) {
            if (imagesMap[src]) continue;
            try {
              const resp = await fetch(src);
              if (resp.ok) {
                const blob = await resp.blob();
                imagesMap[src] = await new Promise((res) => {
                  const fr = new FileReader();
                  fr.onload = () => res(fr.result);
                  fr.readAsDataURL(blob);
                });
              }
            } catch (_) {}
          }
        }
      }
      payload = bankStore.exportBankJson({
        id: state.activeBankId,
        subject: state.activeSubject,
        taxonomy: state.taxonomy,
        questions: state.questions,
        assets: imagesMap
      });
    }

    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.activeBankId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBankStatus('success', `已匯出 ${state.activeBankId}.json`);
  }

  /* ==================== Cloud Sync (GitHub Private Gist) ==================== */

  function loadStoredSyncConfig() {
    try {
      const raw = localStorage.getItem(SYNC_CONFIG_KEY);
      if (raw) {
        state.syncConfig = { ...state.syncConfig, ...JSON.parse(raw) };
      }
    } catch (_) {}
    DOM.syncGithubToken.value = state.syncConfig.token || '';
    DOM.syncGistId.value = state.syncConfig.gistId || '';
  }

  function saveStoredSyncConfig() {
    try {
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(state.syncConfig));
    } catch (_) {}
  }

  function readDeletedBanks() {
    try {
      const raw = localStorage.getItem(DELETED_BANKS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function writeDeletedBanks(map) {
    try {
      localStorage.setItem(DELETED_BANKS_KEY, JSON.stringify(map || {}));
    } catch (_) {}
  }

  function recordDeletedBank(id) {
    const map = readDeletedBanks();
    map[id] = new Date().toISOString();
    writeDeletedBanks(map);
  }

  function clearDeletedBank(id) {
    const map = readDeletedBanks();
    if (map[id]) {
      delete map[id];
      writeDeletedBanks(map);
    }
  }

  function setSyncStatus(type, msg) {
    DOM.syncStatusBanner.className = `status-banner ${type}`;
    DOM.syncStatusBanner.textContent = msg;
    DOM.syncStatusBanner.classList.remove('hidden');
  }

  function gistHeaders(token, withBody) {
    const h = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (withBody) h['Content-Type'] = 'application/json';
    return h;
  }

  function collectAllProgress() {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PROGRESS_PREFIX) && k.endsWith('_v1')) {
        const bankId = k.slice(PROGRESS_PREFIX.length, -3);
        try {
          out[bankId] = JSON.parse(localStorage.getItem(k) || '{}');
        } catch (_) {}
      }
    }
    if (state.activeBankId) {
      out[state.activeBankId] = state.progress;
    }
    return out;
  }

  function storeAllProgress(allMap, overwrite) {
    for (const [bankId, prog] of Object.entries(allMap || {})) {
      const existing = overwrite ? {} : loadProgress(bankId);
      const merged = overwrite ? prog : mergeBankProgress(existing, prog);
      localStorage.setItem(`${PROGRESS_PREFIX}${bankId}_v1`, JSON.stringify(merged));
      if (bankId === state.activeBankId) {
        state.progress = merged;
      }
    }
  }

  function mergeBankProgress(localProg, remoteProg) {
    const out = { ...localProg };
    for (const [qid, rp] of Object.entries(remoteProg || {})) {
      const lp = out[qid];
      if (!lp) {
        out[qid] = rp;
        continue;
      }
      const lt = Date.parse(lp.updatedAt || 0) || 0;
      const rt = Date.parse(rp.updatedAt || 0) || 0;
      out[qid] = {
        attempts: Math.max(lp.attempts || 0, rp.attempts || 0),
        correct: Math.max(lp.correct || 0, rp.correct || 0),
        lastWrong: rt > lt ? Boolean(rp.lastWrong) : Boolean(lp.lastWrong),
        lastAnswer: rt > lt ? rp.lastAnswer : lp.lastAnswer,
        updatedAt: new Date(Math.max(lt, rt) || Date.now()).toISOString()
      };
    }
    return out;
  }

  function buildSyncPayload() {
    return {
      format: 'diffhelper-sync',
      version: 1,
      updatedAt: new Date().toISOString(),
      tweaks: state.tweaks,
      deletedBanks: readDeletedBanks(),
      subjects: collectAllProgress()
    };
  }

  async function listLocalIdbBanksMap() {
    const rows = await bankStore.listBanks();
    const map = {};
    for (const r of rows) {
      const full = await bankStore.getBank(r.id);
      if (full) map[r.id] = full;
    }
    return map;
  }

  async function readRemoteBanksFromGist(gist) {
    const map = {};
    const files = gist.files || {};
    for (const [fname, file] of Object.entries(files)) {
      if (!fname.startsWith(BANK_FILE_PREFIX) || !fname.endsWith('.json')) continue;
      try {
        const text = await bankStore.fetchGistFileContent(file);
        const parsed = JSON.parse(text);
        const norm = bankStore.normalizeBank(parsed, { source: 'gist-sync' });
        map[norm.id] = norm;
      } catch (_) {}
    }
    return map;
  }

  async function autoCreateGist() {
    const token = DOM.syncGithubToken.value.trim();
    if (!token) {
      setSyncStatus('error', '請先輸入具備 gist 權限的 GitHub PAT！');
      return;
    }
    setSyncStatus('loading', '正在建立專屬 Private Gist…');
    try {
      const files = {
        [SYNC_FILE_NAME]: { content: JSON.stringify(buildSyncPayload(), null, 2) }
      };
      const localMap = await listLocalIdbBanksMap();
      Object.values(localMap).forEach((rec) => {
        files[`${BANK_FILE_PREFIX}${rec.id}.json`] = {
          content: JSON.stringify(bankStore.exportBankJson(rec))
        };
      });

      const res = await fetch('https://api.github.com/gists', {
        method: 'POST',
        headers: gistHeaders(token, true),
        body: JSON.stringify({
          description: 'DiffHelper - 血液形態學作答進度與自訂題庫存檔',
          public: false,
          files
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `HTTP ${res.status}`);
      }
      const data = await res.json();
      state.syncConfig = { token, gistId: data.id, lastSync: new Date().toISOString() };
      saveStoredSyncConfig();
      DOM.syncGistId.value = data.id;
      setSyncStatus('success', `成功建立 Private Gist！ID: ${data.id.slice(0, 8)}…`);
    } catch (err) {
      setSyncStatus('error', `建立失敗：${err.message}`);
    }
  }

  async function executeSync(mode) {
    const token = DOM.syncGithubToken.value.trim();
    const gistId = DOM.syncGistId.value.trim();
    if (!token || !gistId) {
      setSyncStatus('error', '請先輸入 GitHub Token 與 Gist ID！');
      return;
    }
    if (mode === 'push' && !confirm('確定以本機資料覆蓋雲端 Gist 嗎？')) return;
    if (mode === 'pull' && !confirm('確定以雲端 Gist 資料覆蓋本機進度嗎？')) return;

    setSyncStatus('loading', '正在連線 GitHub Gist 同步中…');
    try {
      const gistRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        headers: gistHeaders(token)
      });
      if (!gistRes.ok) throw new Error(`HTTP ${gistRes.status}`);
      const gist = await gistRes.json();

      const syncFile = (gist.files || {})[SYNC_FILE_NAME];
      const remoteData = syncFile ? JSON.parse(await bankStore.fetchGistFileContent(syncFile)) : {};

      if (mode === 'pull') {
        storeAllProgress(remoteData.subjects || {}, true);
        if (remoteData.tweaks) {
          state.tweaks = { ...state.tweaks, ...remoteData.tweaks };
          saveStoredTweaks();
          syncTweaksUI();
        }
        const remoteBanks = await readRemoteBanksFromGist(gist);
        for (const rec of Object.values(remoteBanks)) {
          await bankStore.saveBank(rec, { id: rec.id, source: 'gist-sync' });
        }
      } else if (mode === 'push') {
        writeDeletedBanks({});
        const localBanks = await listLocalIdbBanksMap();
        const remoteBanks = await readRemoteBanksFromGist(gist);
        const files = {
          [SYNC_FILE_NAME]: { content: JSON.stringify(buildSyncPayload(), null, 2) }
        };
        Object.keys(remoteBanks).forEach((id) => {
          if (!localBanks[id]) files[`${BANK_FILE_PREFIX}${id}.json`] = null;
        });
        Object.values(localBanks).forEach((rec) => {
          files[`${BANK_FILE_PREFIX}${rec.id}.json`] = {
            content: JSON.stringify(bankStore.exportBankJson(rec))
          };
        });
        const pRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
          method: 'PATCH',
          headers: gistHeaders(token, true),
          body: JSON.stringify({ files })
        });
        if (!pRes.ok) throw new Error(`PATCH HTTP ${pRes.status}`);
      } else {
        // Smart merge
        storeAllProgress(remoteData.subjects || {}, false);
        if (remoteData.tweaks) {
          state.tweaks = { ...state.tweaks, ...remoteData.tweaks };
          saveStoredTweaks();
          syncTweaksUI();
        }
        const localBanks = await listLocalIdbBanksMap();
        const remoteBanks = await readRemoteBanksFromGist(gist);
        const tombs = { ...(remoteData.deletedBanks || {}), ...readDeletedBanks() };
        const files = {};
        const allIds = new Set([...Object.keys(localBanks), ...Object.keys(remoteBanks)]);
        for (const id of allIds) {
          const L = localBanks[id];
          const R = remoteBanks[id];
          const lt = L ? Date.parse(L.updatedAt || 0) : -1;
          const rt = R ? Date.parse(R.updatedAt || 0) : -1;
          const dt = tombs[id] ? Date.parse(tombs[id]) : -1;
          if (dt >= Math.max(lt, rt)) {
            if (L) await bankStore.deleteBank(id);
            if (R) files[`${BANK_FILE_PREFIX}${id}.json`] = null;
          } else if (lt > rt) {
            files[`${BANK_FILE_PREFIX}${id}.json`] = {
              content: JSON.stringify(bankStore.exportBankJson(L))
            };
          } else if (rt > lt) {
            await bankStore.saveBank(R, { id: R.id, source: 'gist-sync' });
          }
        }
        files[SYNC_FILE_NAME] = { content: JSON.stringify(buildSyncPayload(), null, 2) };
        const pRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
          method: 'PATCH',
          headers: gistHeaders(token, true),
          body: JSON.stringify({ files })
        });
        if (!pRes.ok) throw new Error(`PATCH HTTP ${pRes.status}`);
      }

      state.syncConfig = { token, gistId, lastSync: new Date().toISOString() };
      saveStoredSyncConfig();

      await refreshBanksCatalog();
      applyFilters();
      setSyncStatus('success', `同步完成 (${new Date().toLocaleTimeString('zh-TW')})`);
    } catch (err) {
      setSyncStatus('error', `同步失敗：${err.message}`);
    }
  }

  /* ==================== Mode & Mobile Keyboard Adaptation ==================== */

  function switchModeUI(mode) {
    state.mode = mode;
    DOM.modeTabs.forEach((tab) => {
      tab.classList.toggle('active', tab.getAttribute('data-mode') === mode);
    });
    const isAtlas = mode === 'atlas';
    DOM.practiceView.classList.toggle('hidden', isAtlas);
    DOM.atlasView.classList.toggle('hidden', !isAtlas);
    if (isAtlas) {
      renderAtlasGrid();
    } else if (mainStage) {
      requestAnimationFrame(() => {
        mainStage._syncSize();
        mainStage.scheduleDraw();
      });
    }
  }

  function setupMobileAdapters() {
    const openSidebar = () => {
      DOM.filterSidebar.classList.add('open');
      DOM.sidebarBackdrop.classList.remove('hidden');
    };
    const closeSidebar = () => {
      DOM.filterSidebar.classList.remove('open');
      DOM.sidebarBackdrop.classList.add('hidden');
    };
    DOM.mobileSidebarBtn.addEventListener('click', openSidebar);
    DOM.closeSidebarBtn.addEventListener('click', closeSidebar);
    DOM.sidebarBackdrop.addEventListener('click', closeSidebar);

    if (global.visualViewport) {
      const updateKbState = () => {
        const vv = global.visualViewport;
        const isKb = vv && global.innerHeight > 0 && vv.height < global.innerHeight * 0.78;
        document.body.classList.toggle('keyboard-open', Boolean(isKb));
      };
      global.visualViewport.addEventListener('resize', updateKbState);
    }
  }

  /* ==================== Event Bindings & Boot ==================== */

  function bindEvents() {
    DOM.themeToggleBtn.addEventListener('click', toggleTheme);
    DOM.bankPickerBtn.addEventListener('click', () => openDialog(DOM.bankManagerDialog));
    DOM.cloudSyncBtn.addEventListener('click', () => openDialog(DOM.cloudSyncDialog));
    DOM.emptyImportBtn.addEventListener('click', () => openDialog(DOM.bankManagerDialog));
    DOM.emptySyncBtn.addEventListener('click', () => openDialog(DOM.cloudSyncDialog));

    DOM.modeTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const nextMode = tab.getAttribute('data-mode');
        if (nextMode === 'exam') {
          if (state.exam.active) {
            switchModeUI('exam');
          } else {
            openExamSetup();
          }
          return;
        }
        switchModeUI(nextMode);
      });
    });

    DOM.globalSearchInput.addEventListener('input', () => {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        state.filters.search = DOM.globalSearchInput.value.trim();
        applyFilters({ resetIndex: true });
      }, 150);
    });

    DOM.clearFiltersBtn.addEventListener('click', resetAllFilters);
    DOM.resetFilterFromEmptyBtn.addEventListener('click', resetAllFilters);

    if (DOM.clearSlideScopeBtn) {
      DOM.clearSlideScopeBtn.addEventListener('click', () => {
        state.filters.slideScopes.clear();
        applyFilters({ resetIndex: true });
      });
    }
    if (DOM.clearCellsBtn) {
      DOM.clearCellsBtn.addEventListener('click', () => {
        state.filters.cells.clear();
        applyFilters({ resetIndex: true });
      });
    }
    if (DOM.selectVisibleCellsBtn) {
      DOM.selectVisibleCellsBtn.addEventListener('click', () => {
        (state.visibleCellNames || []).forEach((name) => state.filters.cells.add(name));
        applyFilters({ resetIndex: true });
      });
    }
    if (DOM.cellFilterSearchInput) {
      DOM.cellFilterSearchInput.addEventListener('input', () => {
        state.cellFilterQuery = DOM.cellFilterSearchInput.value.trim();
        renderCellFilters();
      });
    }

    const doResetProgress = () => {
      if (!state.activeBankId) return;
      if (!confirm('確定要清除目前題庫的所有作答與錯題紀錄嗎？')) return;
      state.progress = {};
      state.submittedMap.clear();
      saveProgress();
      applyFilters({ resetIndex: true });
    };
    DOM.resetProgressBtn.addEventListener('click', doResetProgress);
    DOM.mobileResetBtn.addEventListener('click', doResetProgress);

    // Practice Navigation & Stage Controls
    DOM.prevQBtn.addEventListener('click', () => advanceQuestion(-1));
    DOM.nextQBtn.addEventListener('click', () => advanceQuestion(1));
    DOM.nextAfterSubmitBtn.addEventListener('click', () => advanceQuestion(1));
    DOM.skipBtn.addEventListener('click', () => advanceQuestion(1));

    DOM.rerollAugBtn.addEventListener('click', () => mainStage && mainStage.rerollAugmentation());
    DOM.toggleMarkersBtn.addEventListener('click', () => {
      state.markersHidden = !state.markersHidden;
      DOM.toggleMarkersBtn.classList.toggle('active', state.markersHidden);
      if (mainStage) mainStage.setMarkersHidden(state.markersHidden);
    });
    DOM.toggleSiblingsBtn.addEventListener('click', () => {
      const next = !(state.showSiblingsOverride !== null ? state.showSiblingsOverride : state.tweaks.showSiblings);
      state.showSiblingsOverride = next;
      DOM.toggleSiblingsBtn.classList.toggle('active', next);
      if (mainStage) mainStage.setShowSiblings(next);
    });
    DOM.focusTargetBtn.addEventListener('click', () => mainStage && mainStage.centerOnTarget({ keepZoom: false }));
    DOM.zoomInBtn.addEventListener('click', () => mainStage && mainStage.zoomBy(1.3));
    if (DOM.zoomOutBtn) {
      DOM.zoomOutBtn.addEventListener('click', () => mainStage && mainStage.zoomBy(1 / 1.3));
    }
    DOM.zoomResetBtn.addEventListener('click', () => mainStage && mainStage.resetView());

    // IME-safe Enter Submit
    DOM.answerInput.addEventListener('compositionend', (e) => {
      lastCompositionEndTime = e.timeStamp || performance.now();
    });

    DOM.answerInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (e.isComposing || e.keyCode === 229 || (e.timeStamp - lastCompositionEndTime) < 50) {
          return;
        }
        e.preventDefault();
        const q = getCurrentQuestion();
        const alreadySubmitted = q && (state.exam.active ? state.exam.results.has(q.id) : state.submittedMap.has(q.id));
        if (alreadySubmitted && !DOM.answerInput.value.trim()) {
          advanceQuestion(1);
        } else if (alreadySubmitted && DOM.feedbackCard && !DOM.feedbackCard.classList.contains('hidden')) {
          const prevGrade = state.exam.active ? state.exam.results.get(q.id) : state.submittedMap.get(q.id);
          if (prevGrade && prevGrade.userRaw === DOM.answerInput.value.trim()) {
            advanceQuestion(1);
            return;
          }
          handleAnswerSubmit();
        } else {
          handleAnswerSubmit();
        }
      }
    });

    DOM.answerForm.addEventListener('submit', handleAnswerSubmit);

    DOM.hintBtn.addEventListener('click', () => {
      const q = getCurrentQuestion();
      if (!q) return;
      state.hintLevel = Math.min(3, state.hintLevel + 1);
      const mask = grader.buildHintMask(q.canonicalAnswer, state.hintLevel);
      DOM.hintLevelTag.textContent = `L${state.hintLevel}`;
      DOM.hintMaskDisplay.textContent = mask;
      DOM.hintMaskDisplay.classList.remove('hidden');
    });

    DOM.inlineTypoCheck.addEventListener('change', () => {
      state.tweaks.allowTypo = DOM.inlineTypoCheck.checked;
      saveStoredTweaks();
    });
    DOM.inlineAutocompleteCheck.addEventListener('change', () => {
      state.tweaks.autocomplete = DOM.inlineAutocompleteCheck.checked;
      saveStoredTweaks();
      refreshDatalist();
    });

    DOM.openCompareBtn.addEventListener('click', () => {
      const q = getCurrentQuestion();
      if (q) openAtlasDetail(q);
    });

    // Atlas & Compare
    DOM.atlasBlindfoldCheck.addEventListener('change', () => {
      state.atlasBlindfold = DOM.atlasBlindfoldCheck.checked;
      state.revealedAtlasIds.clear();
      renderAtlasGrid();
    });
    DOM.compareSelect.addEventListener('change', () => {
      renderCompareColumn(DOM.compareSelect.value);
    });
    DOM.drillThisItemBtn.addEventListener('click', () => {
      const q = state.activeDetailQuestion;
      closeDialog(DOM.atlasDetailDialog);
      if (!q) return;
      switchModeUI('practice');
      const idx = state.orderedQueue.findIndex((item) => item.id === q.id);
      if (idx >= 0) {
        state.currentIndex = idx;
      } else {
        state.orderedQueue.unshift(q);
        state.currentIndex = 0;
      }
      renderCurrentQuestion();
    });

    // Exam
    DOM.startExamConfirmBtn.addEventListener('click', startSpotExam);
    DOM.finishExamBtn.addEventListener('click', () => finishSpotExam({ autoTimeout: false }));
    DOM.reviewWrongFromReportBtn.addEventListener('click', () => {
      closeDialog(DOM.examReportDialog);
      state.filters.status = 'wrong';
      applyFilters({ resetIndex: true });
    });

    // Bank Manager & Sync
    DOM.importFileBtn.addEventListener('click', handleImportFile);
    DOM.importUrlBtn.addEventListener('click', handleImportUrl);
    DOM.exportCurrentBankBtn.addEventListener('click', handleExportCurrentBank);
    DOM.autoCreateGistBtn.addEventListener('click', autoCreateGist);
    DOM.syncMergeBtn.addEventListener('click', () => executeSync('merge'));
    DOM.syncPushBtn.addEventListener('click', () => executeSync('push'));
    DOM.syncPullBtn.addEventListener('click', () => executeSync('pull'));

    // Tweaks Popover
    DOM.tweaksToggleBtn.addEventListener('click', () => {
      const isHidden = DOM.tweaksPopover.classList.toggle('hidden');
      DOM.tweaksToggleBtn.setAttribute('aria-expanded', String(!isHidden));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#tweaksToggleBtn') && !e.target.closest('#tweaksPopover') && !DOM.tweaksPopover.classList.contains('hidden')) {
        DOM.tweaksPopover.classList.add('hidden');
        DOM.tweaksToggleBtn.setAttribute('aria-expanded', 'false');
      }
    });
    DOM.tweakRotationSelect.addEventListener('change', () => {
      state.tweaks.rotationMode = DOM.tweakRotationSelect.value;
      saveStoredTweaks();
      syncTweaksUI();
    });
    DOM.tweakVignetteCheck.addEventListener('change', () => {
      state.tweaks.vignette = DOM.tweakVignetteCheck.checked;
      saveStoredTweaks();
      syncTweaksUI();
    });
    DOM.tweakShowSiblingsCheck.addEventListener('change', () => {
      state.tweaks.showSiblings = DOM.tweakShowSiblingsCheck.checked;
      state.showSiblingsOverride = null;
      saveStoredTweaks();
      renderCurrentQuestion();
    });
    DOM.tweakShuffleCheck.addEventListener('change', () => {
      state.tweaks.shuffle = DOM.tweakShuffleCheck.checked;
      saveStoredTweaks();
      applyFilters({ resetIndex: true });
    });

    // Global Keyboard Shortcuts (ignored when typing inside inputs/selects)
    document.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (document.querySelector('dialog[open]')) return;
      if (state.mode === 'atlas') return;

      const key = e.key.toLowerCase();
      if (key === 'r') {
        e.preventDefault();
        DOM.rerollAugBtn.click();
      } else if (key === 'h') {
        e.preventDefault();
        DOM.toggleMarkersBtn.click();
      } else if (key === '0') {
        e.preventDefault();
        DOM.zoomResetBtn.click();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        advanceQuestion(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        advanceQuestion(1);
      }
    });
  }

  async function init() {
    applyTheme();
    loadStoredTweaks();
    loadStoredSyncConfig();
    setupDialogs();
    setupMobileAdapters();

    mainStage = new MicroscopeStage(DOM.microscopeCanvas, {
      rotationMode: state.tweaks.rotationMode,
      onViewChange: (info) => {
        DOM.augHudText.textContent = `${info.angleDeg}° · ${(info.augScale * info.userZoom).toFixed(2)}x`;
      }
    });
    mainStage.setVignette(state.tweaks.vignette !== false);

    bindEvents();
    await refreshBanksCatalog();

    const savedBankId = localStorage.getItem(ACTIVE_BANK_KEY);
    const initialId =
      (savedBankId && state.banksCatalog.some((b) => b.id === savedBankId) && savedBankId) ||
      (state.banksCatalog[0] && state.banksCatalog[0].id) ||
      null;

    await activateBank(initialId);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
