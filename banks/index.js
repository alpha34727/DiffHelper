/**
 * DiffHelper — 題庫註冊 (Subject Registry)
 */
(function () {
  'use strict';

  const DH = window.DiffHelper = window.DiffHelper || {};
  DH.SUBJECTS = DH.SUBJECTS || [];
  DH.questionBank = DH.questionBank || {};
  DH.taxonomyBank = DH.taxonomyBank || {};

  DH.registerSubjects = function (subjects) {
    (Array.isArray(subjects) ? subjects : []).forEach((s) => {
      if (s && s.id && !DH.SUBJECTS.some((x) => x.id === s.id)) {
        DH.SUBJECTS.push(s);
      }
    });
  };

  DH.registerQuestions = function (subjectId, payload) {
    if (Array.isArray(payload)) {
      DH.questionBank[subjectId] = payload;
      return;
    }
    if (payload && typeof payload === 'object') {
      DH.questionBank[subjectId] = Array.isArray(payload.questions) ? payload.questions : [];
      if (payload.taxonomy && typeof payload.taxonomy === 'object') {
        DH.taxonomyBank[subjectId] = payload.taxonomy;
      }
    }
  };
})();
