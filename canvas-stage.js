/* DiffHelper Anti-Memorization Microscope Canvas & Pure Affine Math */
(function (global) {
  'use strict';

  const DiffHelper = (global.DiffHelper = global.DiffHelper || {});

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function degToRad(deg) {
    return (deg * Math.PI) / 180;
  }

  /**
   * Generate isotropic microscope augmentation parameters.
   * Scale is strictly uniform (X == Y) to preserve mature RBC 7-8 um size reference.
   */
  function generateAugmentation(augPolicy, rotationMode) {
    const policy = augPolicy || {};
    const mode = rotationMode || 'free';
    if (mode === 'off') {
      return { angleDeg: 0, flipX: false, flipY: false, scale: 1 };
    }

    let angleDeg = 0;
    if (policy.allowRotate !== false) {
      if (mode === '90') {
        const steps = [0, 90, 180, 270];
        angleDeg = steps[Math.floor(Math.random() * steps.length)];
      } else {
        angleDeg = Math.round(Math.random() * 359);
      }
    }

    let flipX = false;
    let flipY = false;
    if (policy.allowFlip !== false) {
      flipX = Math.random() < 0.5;
      flipY = Math.random() < 0.35;
    }

    let scale = 1;
    if (policy.allowZoom !== false) {
      const minZ = Number.isFinite(Number(policy.minZoom)) ? Number(policy.minZoom) : 1.0;
      const maxZ = Number.isFinite(Number(policy.maxZoom)) ? Number(policy.maxZoom) : 1.32;
      const lo = Math.min(minZ, maxZ);
      const hi = Math.max(minZ, maxZ);
      scale = Number((lo + Math.random() * (hi - lo)).toFixed(3));
    }

    return { angleDeg, flipX, flipY, scale };
  }

  /**
   * Compute fit scale so the image fills the stage comfortably while leaving room for rotation.
   */
  function computeBaseFitScale(imgW, imgH, canvasW, canvasH, paddingFactor) {
    if (!imgW || !imgH || !canvasW || !canvasH) return 1;
    const pad = paddingFactor || 0.96;
    return Math.min(canvasW / imgW, canvasH / imgH) * pad;
  }

  /**
   * Compute screen-space radius in CSS pixels proportional to current zoom & augScale.
   */
  function computeMarkerRadiusPx(normR, imgW, imgH, totalFit, augScale, canvasW, canvasH) {
    const raw = (normR || 0.085) * Math.min(imgW, imgH) * totalFit * (augScale || 1);
    const maxR = Math.max(24, Math.min(canvasW, canvasH) * 0.45);
    return clamp(raw, 16, maxR);
  }

  /**
   * Project a normalized image coordinate [0..1, 0..1] to CSS canvas pixels [px, py].
   */
  function projectPoint(normPt, imgW, imgH, aug, viewState, canvasW, canvasH) {
    const a = aug || { angleDeg: 0, flipX: false, flipY: false, scale: 1 };
    const v = viewState || { userZoom: 1, panX: 0, panY: 0, basePadding: 0.96 };

    const ix = (normPt.x - 0.5) * imgW;
    const iy = (normPt.y - 0.5) * imgH;

    // Step 1: Flip & isotropic augmentation scale around image center
    const fx = a.flipX ? -ix : ix;
    const fy = a.flipY ? -iy : iy;
    const sx = fx * (a.scale || 1);
    const sy = fy * (a.scale || 1);

    // Step 2: Rotate around image center
    const rad = degToRad(a.angleDeg || 0);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = sx * cos - sy * sin;
    const ry = sx * sin + sy * cos;

    // Step 3: Base fit + user interactive zoom & pan centered on canvas
    const baseFit = computeBaseFitScale(imgW, imgH, canvasW, canvasH, v.basePadding);
    const totalFit = baseFit * (v.userZoom || 1);

    const cx = canvasW / 2 + (v.panX || 0) + rx * totalFit;
    const cy = canvasH / 2 + (v.panY || 0) + ry * totalFit;

    return { x: cx, y: cy, totalFit };
  }

  /**
   * Inverse of projectPoint: convert CSS canvas pixel [px, py] back to normalized [0..1, 0..1].
   */
  function unprojectPoint(canvasPt, imgW, imgH, aug, viewState, canvasW, canvasH) {
    const a = aug || { angleDeg: 0, flipX: false, flipY: false, scale: 1 };
    const v = viewState || { userZoom: 1, panX: 0, panY: 0, basePadding: 0.96 };

    const baseFit = computeBaseFitScale(imgW, imgH, canvasW, canvasH, v.basePadding);
    const totalFit = baseFit * (v.userZoom || 1);
    if (!totalFit || !imgW || !imgH) return { x: 0.5, y: 0.5 };

    const rx = (canvasPt.x - canvasW / 2 - (v.panX || 0)) / totalFit;
    const ry = (canvasPt.y - canvasH / 2 - (v.panY || 0)) / totalFit;

    const rad = -degToRad(a.angleDeg || 0);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const sx = rx * cos - ry * sin;
    const sy = rx * sin + ry * cos;

    const augScale = a.scale || 1;
    const fx = sx / augScale;
    const fy = sy / augScale;

    const ix = a.flipX ? -fx : fx;
    const iy = a.flipY ? -fy : fy;

    return {
      x: ix / imgW + 0.5,
      y: iy / imgH + 0.5
    };
  }

  class MicroscopeStage {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.options = options;

      this.img = null;
      this.imgLoaded = false;
      this.bgColor = '#dfe3e8';
      this.target = null;
      this.augPolicy = { allowRotate: true, allowFlip: true, allowZoom: true, minZoom: 1.0, maxZoom: 1.32 };
      this.rotationMode = options.rotationMode || 'free';
      this.aug = { angleDeg: 0, flipX: false, flipY: false, scale: 1 };
      this.viewState = { userZoom: 1, panX: 0, panY: 0, basePadding: 0.96 };

      this.markersHidden = false;
      this.showSiblings = false;
      this.siblingStatusMap = new Map(); // letter -> 'pending' | 'active' | 'correct' | 'wrong'
      this.vignetteEnabled = true;

      this.cssWidth = 640;
      this.cssHeight = 480;
      this.dpr = Math.min(global.devicePixelRatio || 1, 2.5);

      this._pointers = new Map();
      this._pinchStartDist = 0;
      this._pinchStartZoom = 1;
      this._lastPanCenter = null;
      this._lastTapTime = 0;
      this._lastTapPos = null;
      this._rafId = 0;
      this._loadToken = 0;

      this._bindEvents();
      this._syncSize();
    }

    _bindEvents() {
      const c = this.canvas;
      if (!c) return;

      c.addEventListener('pointerdown', (e) => this._onPointerDown(e));
      c.addEventListener('pointermove', (e) => this._onPointerMove(e));
      c.addEventListener('pointerup', (e) => this._onPointerUp(e));
      c.addEventListener('pointercancel', (e) => this._onPointerUp(e));
      c.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

      if (typeof ResizeObserver !== 'undefined' && c.parentElement) {
        this._ro = new ResizeObserver(() => {
          if (this._syncSize()) {
            if (this.target && this.viewState.userZoom > 1.05) {
              this.centerOnTarget({ keepZoom: true, silent: true });
            }
            this.scheduleDraw();
          }
        });
        this._ro.observe(c.parentElement);
      }

      if (global.visualViewport) {
        this._vvHandler = () => {
          this._syncSize();
          if (this.target) {
            this.centerOnTarget({ keepZoom: true, silent: true });
          }
          this.scheduleDraw();
        };
        global.visualViewport.addEventListener('resize', this._vvHandler);
      }
    }

    destroy() {
      if (this._ro) this._ro.disconnect();
      if (this._vvHandler && global.visualViewport) {
        global.visualViewport.removeEventListener('resize', this._vvHandler);
      }
      if (this._rafId) cancelAnimationFrame(this._rafId);
    }

    _syncSize() {
      const c = this.canvas;
      const parent = c && c.parentElement;
      if (!c || !parent) return false;
      const w = Math.max(200, Math.round(parent.clientWidth));
      const h = Math.max(180, Math.round(parent.clientHeight));
      const dpr = Math.min(global.devicePixelRatio || 1, 2.5);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (
        w === this.cssWidth &&
        h === this.cssHeight &&
        dpr === this.dpr &&
        c.width === targetW &&
        c.height === targetH
      ) {
        return false;
      }
      this.dpr = dpr;
      this.cssWidth = w;
      this.cssHeight = h;
      c.width = targetW;
      c.height = targetH;
      return true;
    }

    async loadQuestion(question, opts = {}) {
      const token = ++this._loadToken;
      this.imgLoaded = false;
      this.bgColor = (question && question.bgColor) || '#dfe3e8';
      this.target = (question && question.target) || null;
      this.augPolicy = (question && question.augPolicy) || {
        allowRotate: true,
        allowFlip: true,
        allowZoom: true,
        minZoom: 1.0,
        maxZoom: 1.32
      };

      if (opts.rotationMode) this.rotationMode = opts.rotationMode;

      if (opts.preserveAugmentation && this.aug) {
        // keep current aug
      } else if (opts.aug) {
        this.aug = { ...opts.aug };
      } else {
        this.aug = generateAugmentation(this.augPolicy, this.rotationMode);
      }

      this.viewState = { userZoom: 1, panX: 0, panY: 0, basePadding: 0.96 };
      this.markersHidden = Boolean(opts.markersHidden);
      this.showSiblings = Boolean(opts.showSiblings);
      this.scheduleDraw();

      const src = question && (question.resolvedImage || question.image);
      if (!src) return;

      const img = new Image();
      img.decoding = 'async';
      try {
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error(`圖片載入失敗: ${src}`));
          img.src = src;
        });
      } catch (err) {
        if (token === this._loadToken) {
          this.img = null;
          this.imgLoaded = false;
          this.scheduleDraw();
          if (this.options.onError) this.options.onError(err);
        }
        return;
      }

      if (token !== this._loadToken) return;
      this.img = img;
      this.imgLoaded = true;
      this._syncSize();
      if (this.target && this.viewState.userZoom > 1.01) {
        this.centerOnTarget({ keepZoom: true, silent: true });
      }
      this.scheduleDraw();
      this._emitState();
    }

    setRotationMode(mode) {
      this.rotationMode = mode || 'free';
      this.rerollAugmentation();
    }

    rerollAugmentation() {
      this.aug = generateAugmentation(this.augPolicy, this.rotationMode);
      this.viewState.panX = 0;
      this.viewState.panY = 0;
      this.viewState.userZoom = 1;
      this.scheduleDraw();
      this._emitState();
    }

    setMarkersHidden(hidden) {
      this.markersHidden = Boolean(hidden);
      this.scheduleDraw();
    }

    setShowSiblings(show, statusMap) {
      this.showSiblings = Boolean(show);
      if (statusMap) this.siblingStatusMap = statusMap;
      this.scheduleDraw();
    }

    setVignette(enabled) {
      this.vignetteEnabled = Boolean(enabled);
      this.scheduleDraw();
    }

    resetView() {
      this.viewState.userZoom = 1;
      this.viewState.panX = 0;
      this.viewState.panY = 0;
      this.scheduleDraw();
      this._emitState();
    }

    zoomBy(factor, pivotCss) {
      const prevZoom = this.viewState.userZoom;
      const nextZoom = clamp(prevZoom * factor, 1.0, 4.0);
      if (Math.abs(nextZoom - prevZoom) < 0.001) return;

      const px = pivotCss ? pivotCss.x : this.cssWidth / 2;
      const py = pivotCss ? pivotCss.y : this.cssHeight / 2;
      const ratio = nextZoom / prevZoom;

      this.viewState.panX = px - this.cssWidth / 2 - (px - this.cssWidth / 2 - this.viewState.panX) * ratio;
      this.viewState.panY = py - this.cssHeight / 2 - (py - this.cssHeight / 2 - this.viewState.panY) * ratio;
      this.viewState.userZoom = nextZoom;

      if (nextZoom <= 1.01) {
        this.viewState.userZoom = 1;
        this.viewState.panX = 0;
        this.viewState.panY = 0;
      } else {
        this._clampPan();
      }
      this.scheduleDraw();
      this._emitState();
    }

    centerOnTarget(opts = {}) {
      if (!this.imgLoaded || !this.img || !this.target || !Number.isFinite(this.target.x) || !Number.isFinite(this.target.y)) return;
      if (!opts.keepZoom) {
        this.viewState.userZoom = clamp(this.viewState.userZoom < 1.3 ? 1.65 : this.viewState.userZoom, 1.0, 4.0);
      }
      const noPanView = { ...this.viewState, panX: 0, panY: 0 };
      const pt = projectPoint(
        { x: this.target.x, y: this.target.y },
        this.img.naturalWidth,
        this.img.naturalHeight,
        this.aug,
        noPanView,
        this.cssWidth,
        this.cssHeight
      );
      this.viewState.panX = this.cssWidth / 2 - pt.x;
      this.viewState.panY = this.cssHeight / 2 - pt.y;
      this._clampPan();
      this.scheduleDraw();
      if (!opts.silent) this._emitState();
    }

    _clampPan() {
      const maxPanX = this.cssWidth * 0.45 * this.viewState.userZoom;
      const maxPanY = this.cssHeight * 0.45 * this.viewState.userZoom;
      this.viewState.panX = clamp(this.viewState.panX, -maxPanX, maxPanX);
      this.viewState.panY = clamp(this.viewState.panY, -maxPanY, maxPanY);
    }

    _emitState() {
      if (this.options.onViewChange) {
        this.options.onViewChange({
          angleDeg: this.aug.angleDeg,
          flipX: this.aug.flipX,
          flipY: this.aug.flipY,
          augScale: this.aug.scale,
          userZoom: this.viewState.userZoom
        });
      }
    }

    _getPointerPos(e) {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    _onPointerDown(e) {
      if (!this.imgLoaded) return;
      this.canvas.setPointerCapture(e.pointerId);
      const pos = this._getPointerPos(e);
      this._pointers.set(e.pointerId, pos);

      if (this._pointers.size === 1) {
        const now = performance.now();
        if (this._lastTapPos && now - this._lastTapTime < 300) {
          const dist = Math.hypot(pos.x - this._lastTapPos.x, pos.y - this._lastTapPos.y);
          if (dist < 28) {
            if (this.viewState.userZoom > 1.2) {
              this.resetView();
            } else {
              this.zoomBy(2.0, pos);
            }
            this._lastTapTime = 0;
            this._lastTapPos = null;
            return;
          }
        }
        this._lastTapTime = now;
        this._lastTapPos = pos;
        this._lastPanCenter = pos;
      } else if (this._pointers.size === 2) {
        const pts = Array.from(this._pointers.values());
        this._pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this._pinchStartZoom = this.viewState.userZoom;
        this._lastPanCenter = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };
      }
    }

    _onPointerMove(e) {
      if (!this._pointers.has(e.pointerId)) return;
      const pos = this._getPointerPos(e);
      this._pointers.set(e.pointerId, pos);

      if (this._pointers.size === 1 && this._lastPanCenter) {
        const dx = pos.x - this._lastPanCenter.x;
        const dy = pos.y - this._lastPanCenter.y;
        this.viewState.panX += dx;
        this.viewState.panY += dy;
        this._clampPan();
        this._lastPanCenter = pos;
        this.scheduleDraw();
      } else if (this._pointers.size === 2 && this._pinchStartDist > 8) {
        const pts = Array.from(this._pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };

        const targetZoom = clamp(this._pinchStartZoom * (dist / this._pinchStartDist), 1.0, 4.0);
        const factor = targetZoom / this.viewState.userZoom;
        if (this._lastPanCenter) {
          this.viewState.panX += mid.x - this._lastPanCenter.x;
          this.viewState.panY += mid.y - this._lastPanCenter.y;
        }
        this._lastPanCenter = mid;
        this.zoomBy(factor, mid);
      }
    }

    _onPointerUp(e) {
      this._pointers.delete(e.pointerId);
      if (this._pointers.size === 1) {
        const remaining = Array.from(this._pointers.values())[0];
        this._lastPanCenter = remaining;
      } else if (this._pointers.size === 0) {
        this._lastPanCenter = null;
        this._pinchStartDist = 0;
      }
    }

    _onWheel(e) {
      if (!this.imgLoaded) return;
      e.preventDefault();
      const pos = this._getPointerPos(e);
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      this.zoomBy(factor, pos);
    }

    scheduleDraw() {
      if (this._rafId) return;
      this._rafId = requestAnimationFrame(() => {
        this._rafId = 0;
        this.draw();
      });
    }

    draw() {
      const ctx = this.ctx;
      if (!ctx) return;
      const w = this.cssWidth;
      const h = this.cssHeight;

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // Fill background with sampled outer smear tone
      ctx.fillStyle = this.bgColor || '#dfe3e8';
      ctx.fillRect(0, 0, w, h);

      if (!this.imgLoaded || !this.img) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
        ctx.font = '500 14px "Plus Jakarta Sans", "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('載入顯微影像中…', w / 2, h / 2);
        ctx.restore();
        return;
      }

      const imgW = this.img.naturalWidth;
      const imgH = this.img.naturalHeight;
      const baseFit = computeBaseFitScale(imgW, imgH, w, h, this.viewState.basePadding);
      const totalFit = baseFit * this.viewState.userZoom;

      // Apply exact same transform pipeline as projectPoint
      ctx.save();
      ctx.translate(w / 2 + this.viewState.panX, h / 2 + this.viewState.panY);
      ctx.scale(totalFit, totalFit);
      ctx.rotate(degToRad(this.aug.angleDeg || 0));
      ctx.scale(
        (this.aug.flipX ? -1 : 1) * (this.aug.scale || 1),
        (this.aug.flipY ? -1 : 1) * (this.aug.scale || 1)
      );
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.img, -imgW / 2, -imgH / 2, imgW, imgH);
      ctx.restore();

      // Subtle optical field vignette (keeps bright smear intact in center)
      if (this.vignetteEnabled) {
        const radius = Math.hypot(w, h) * 0.54;
        const grad = ctx.createRadialGradient(w / 2, h / 2, radius * 0.62, w / 2, h / 2, radius);
        grad.addColorStop(0, 'rgba(8, 9, 13, 0)');
        grad.addColorStop(1, 'rgba(8, 9, 13, 0.22)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      // Draw upright non-rotated indicators (only when numeric target point exists)
      const hasPointTarget = this.target && Number.isFinite(this.target.x) && Number.isFinite(this.target.y);
      if (!this.markersHidden && hasPointTarget) {
        if (this.showSiblings && Array.isArray(this.target.siblings) && this.target.siblings.length > 0) {
          const primaryKey = this.target.letter || this.target.originalLabel || '';
          const ordered = this.target.siblings
            .map((sib) => {
              const key = sib.letter || sib.label || '';
              const isPrimary = Boolean(key && primaryKey && key === primaryKey);
              const status = this.siblingStatusMap.get(key) || (isPrimary ? 'active' : 'pending');
              return { sib, key, isPrimary, status };
            })
            .sort((a, b) => Number(a.isPrimary) - Number(b.isPrimary));
          const placedBadges = [];
          for (const item of ordered) {
            const sib = item.sib;
            const sibR = sib.r || sib.radius || 0.08;
            const p = projectPoint({ x: sib.x, y: sib.y }, imgW, imgH, this.aug, this.viewState, w, h);
            const rPx = computeMarkerRadiusPx(sibR, imgW, imgH, p.totalFit, this.aug.scale, w, h);
            this._drawUprightMarker(ctx, p.x, p.y, rPx, item.key || '•', item.isPrimary, item.status, w, h, placedBadges);
          }
        } else {
          const p = projectPoint({ x: this.target.x, y: this.target.y }, imgW, imgH, this.aug, this.viewState, w, h);
          const tr = this.target.r || this.target.radius || 0.085;
          const rPx = computeMarkerRadiusPx(tr, imgW, imgH, p.totalFit, this.aug.scale, w, h);
          const lbl = this.target.letter || this.target.originalLabel || 'Target';
          this._drawUprightMarker(ctx, p.x, p.y, rPx, lbl, true, 'active', w, h, null);
        }
      }

      ctx.restore();
    }

    _drawUprightMarker(ctx, px, py, rPx, label, isPrimary, status, canvasW, canvasH, placedBadges) {
      let strokeColor = '#4f46e5';
      let badgeBg = 'rgba(15, 23, 42, 0.88)';
      let ringWidth = 2.5;
      let dashed = false;

      if (status === 'correct') {
        strokeColor = '#059669';
        badgeBg = 'rgba(5, 150, 105, 0.94)';
      } else if (status === 'wrong') {
        strokeColor = '#e11d48';
        badgeBg = 'rgba(225, 29, 72, 0.94)';
      } else if (!isPrimary) {
        strokeColor = 'rgba(255, 255, 255, 0.85)';
        badgeBg = 'rgba(15, 23, 42, 0.68)';
        ringWidth = 1.75;
        dashed = true;
      }

      ctx.save();

      // White outer halo for high contrast on dark Wright-Giemsa chromatin
      ctx.beginPath();
      ctx.arc(px, py, rPx, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = ringWidth + 2;
      if (dashed) ctx.setLineDash([5, 4]);
      ctx.stroke();

      // Colored inner reticle ring
      ctx.beginPath();
      ctx.arc(px, py, rPx, 0, Math.PI * 2);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = ringWidth;
      ctx.stroke();
      ctx.setLineDash([]);

      // Small cardinal ticks on primary reticle
      if (isPrimary) {
        const tick = 5;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(px - rPx - tick, py);
        ctx.lineTo(px - rPx + 2, py);
        ctx.moveTo(px + rPx - 2, py);
        ctx.lineTo(px + rPx + tick, py);
        ctx.moveTo(px, py - rPx - tick);
        ctx.lineTo(px, py - rPx + 2);
        ctx.moveTo(px, py + rPx - 2);
        ctx.lineTo(px, py + rPx + tick);
        ctx.stroke();
      }

      // Upright pill badge with sibling collision avoidance
      const text = label || 'Target';
      ctx.font = '700 12px "JetBrains Mono", "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(text).width;
      const bw = Math.max(24, tw + 14);
      const bh = 22;

      const gap = 8;
      const maxBx = Math.max(8, canvasW - bw - 8);
      const maxBy = Math.max(8, canvasH - bh - 8);
      const diag = rPx * 0.72;
      const candidates = [
        [px - bw / 2, py - rPx - bh - gap],
        [px - bw / 2, py + rPx + gap],
        [px + rPx + gap, py - bh / 2],
        [px - rPx - bw - gap, py - bh / 2],
        [px + diag, py - diag - bh],
        [px - diag - bw, py - diag - bh],
        [px + diag, py + diag],
        [px - diag - bw, py + diag]
      ].map(([cx, cy]) => ({
        bx: clamp(cx, 8, maxBx),
        by: clamp(cy, 8, maxBy)
      }));

      let chosen = candidates[0];
      if (Array.isArray(placedBadges) && placedBadges.length > 0) {
        const pad = 3;
        let bestOverlap = Infinity;
        for (const cand of candidates) {
          let overlap = 0;
          for (const prev of placedBadges) {
            const ox = Math.max(0, Math.min(cand.bx + bw + pad, prev.x2) - Math.max(cand.bx - pad, prev.x1));
            const oy = Math.max(0, Math.min(cand.by + bh + pad, prev.y2) - Math.max(cand.by - pad, prev.y1));
            overlap += ox * oy;
          }
          if (overlap === 0) {
            chosen = cand;
            bestOverlap = 0;
            break;
          }
          if (overlap < bestOverlap) {
            bestOverlap = overlap;
            chosen = cand;
          }
        }
        placedBadges.push({ x1: chosen.bx, y1: chosen.by, x2: chosen.bx + bw, y2: chosen.by + bh });
      } else if (Array.isArray(placedBadges)) {
        placedBadges.push({ x1: chosen.bx, y1: chosen.by, x2: chosen.bx + bw, y2: chosen.by + bh });
      }

      const bx = chosen.bx;
      const by = chosen.by;
      const badgeCx = bx + bw / 2;
      const badgeCy = by + bh / 2;
      const dx = badgeCx - px;
      const dy = badgeCy - py;
      const dist = Math.hypot(dx, dy) || 1;
      const startX = px + (dx / dist) * rPx;
      const startY = py + (dy / dist) * rPx;
      const endX = clamp(startX, bx, bx + bw);
      const endY = clamp(startY, by, by + bh);

      // Connector stem
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(endX, endY);
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1.75;
      ctx.stroke();

      // Rounded badge rect
      const rad = 6;
      ctx.beginPath();
      ctx.moveTo(bx + rad, by);
      ctx.lineTo(bx + bw - rad, by);
      ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + rad);
      ctx.lineTo(bx + bw, by + bh - rad);
      ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - rad, by + bh);
      ctx.lineTo(bx + rad, by + bh);
      ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - rad);
      ctx.lineTo(bx, by + rad);
      ctx.quadraticCurveTo(bx, by, bx + rad, by);
      ctx.closePath();

      ctx.fillStyle = badgeBg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5);

      ctx.restore();
    }
  }

  DiffHelper.MicroscopeStage = MicroscopeStage;
  DiffHelper.canvasMath = {
    generateAugmentation,
    computeBaseFitScale,
    computeMarkerRadiusPx,
    projectPoint,
    unprojectPoint
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      generateAugmentation,
      computeBaseFitScale,
      computeMarkerRadiusPx,
      projectPoint,
      unprojectPoint,
      MicroscopeStage
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
