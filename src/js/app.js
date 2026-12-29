import { PRESET_LIST } from './presets.js';
import { analyzeScreenshot, renderCleanCanvas, genId } from './engine.js';
import { enhanceWithLocalOcr } from './ocr.js';
import { buildZipBlob } from './zip.js';

const state = {
  items: [],          // 批量队列：每张图独立保存 { fileName, sourceCanvas, sourceImgData, annotations, detectedPresetName, detected }
  currentIdx: -1,
  sourceCanvas: null,
  sourceImgData: null,
  fileName: 'screenshot',
  engineMode: 'ocr',
  exportFormat: 'png', // 'png' | 'jpeg'
  presetId: 'auto',
  detectedPresetName: '',
  annotations: [],
  selectedId: null,
  mode: 'select',
  isPreview: false,
  zoom: 1,
  detectSeq: 0,
  layers: {
    topChrome: true,
    header: true,
    nested: true,
    bottomChrome: true
  },
  drag: null
};

const els = {
  fileInput: document.getElementById('fileInput'),
  engineGroup: document.getElementById('engineGroup'),
  ocrStatus: document.getElementById('ocrStatus'),
  presetGroup: document.getElementById('presetGroup'),
  layerGroup: document.getElementById('layerGroup'),
  formatGroup: document.getElementById('formatGroup'),
  btnResetApp: document.getElementById('btnResetApp'),
  btnPreviewToggle: document.getElementById('btnPreviewToggle'),
  btnExport: document.getElementById('btnExport'),
  btnExportZip: document.getElementById('btnExportZip'),
  btnRedetect: document.getElementById('btnRedetect'),
  btnClearAll: document.getElementById('btnClearAll'),
  leftDock: document.getElementById('leftDock'),
  batchNav: document.getElementById('batchNav'),
  btnPrevImg: document.getElementById('btnPrevImg'),
  btnNextImg: document.getElementById('btnNextImg'),
  batchLabel: document.getElementById('batchLabel'),
  btnRemoveCurrent: document.getElementById('btnRemoveCurrent'),
  batchDelInput: document.getElementById('batchDelInput'),
  btnBatchDel: document.getElementById('btnBatchDel'),
  workspace: document.getElementById('workspace'),
  emptyState: document.getElementById('emptyState'),
  stageWrap: document.getElementById('stageWrap'),
  stageInfo: document.getElementById('stageInfo'),
  canvasHolder: document.getElementById('canvasHolder'),
  overlayLayer: document.getElementById('overlayLayer'),
  btnZoomOut: document.getElementById('btnZoomOut'),
  btnZoomIn: document.getElementById('btnZoomIn'),
  zoomLabel: document.getElementById('zoomLabel'),
  editorCanvas: document.getElementById('editorCanvas'),
  previewCanvas: document.getElementById('previewCanvas'),
  bottomBar: document.getElementById('bottomBar'),
  selActions: document.getElementById('selActions'),
  btnToggleActive: document.getElementById('btnToggleActive'),
  btnDeleteSel: document.getElementById('btnDeleteSel'),
  toast: document.getElementById('toast')
};

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 2200);
}

function initPresetsUI() {
  els.presetGroup.innerHTML = '';
  for (const p of PRESET_LIST) {
    const btn = document.createElement('button');
    btn.className = `chip ${p.id === state.presetId ? 'active' : ''}`;
    btn.textContent = p.name;
    btn.dataset.preset = p.id;
    btn.addEventListener('click', () => {
      state.presetId = p.id;
      [...els.presetGroup.children].forEach(c => c.classList.toggle('active', c.dataset.preset === p.id));
      if (state.sourceImgData) runDetection();
    });
    els.presetGroup.appendChild(btn);
  }
}

function syncLayerSwitches() {
  for (const ann of state.annotations) {
    if (ann.layer && Object.prototype.hasOwnProperty.call(state.layers, ann.layer)) {
      ann.active = state.layers[ann.layer];
    }
  }
  redraw();
}

function setOcrStatus(text, busy = false) {
  if (!els.ocrStatus) return;
  els.ocrStatus.textContent = text;
  els.ocrStatus.classList.toggle('busy', busy);
}

async function runDetection() {
  if (!state.sourceImgData || !state.sourceCanvas) return;
  const seq = ++state.detectSeq;

  // 第一阶段：瞬间完成几何基础标注（0.05s 出图不卡顿）
  const baseRes = analyzeScreenshot(state.sourceImgData, state.presetId);
  state.detectedPresetName = baseRes.detectedPresetName;
  state.annotations = baseRes.annotations;
  state.selectedId = null;
  syncLayerSwitches();
  if (state.isPreview) updatePreview();

  if (state.engineMode !== 'ocr') {
    setOcrStatus('当前为极速像素模式（零模型）', false);
    showToast(`已按「${baseRes.detectedPresetName}」标注 ${baseRes.annotations.length} 处`);
    return;
  }

  // 第二阶段：本地浏览器 OCR 精修（精准找冒号楼中楼与独立时间/IP行）
  try {
    setOcrStatus('OCR 启动中…', true);
    const enhanced = await enhanceWithLocalOcr(
      state.sourceCanvas,
      baseRes,
      baseRes.mediaZones || [],
      (msg) => {
        if (seq === state.detectSeq) setOcrStatus(msg, msg !== 'OCR 就绪');
      }
    );
    if (seq !== state.detectSeq) return;
    state.annotations = enhanced.annotations;
    state.selectedId = null;
    syncLayerSwitches();
    if (state.isPreview) updatePreview();
    showToast(`OCR 精修完成，共标注 ${enhanced.annotations.length} 处`);
  } catch (err) {
    if (seq !== state.detectSeq) return;
    setOcrStatus(`OCR 暂不可用，已回退像素模式`, false);
    showToast(err?.message || 'OCR 加载失败，已使用像素识别结果');
  }
}

function resetAppToInitial() {
  state.detectSeq++;
  state.items = [];
  state.currentIdx = -1;
  state.sourceCanvas = null;
  state.sourceImgData = null;
  state.fileName = 'screenshot';
  state.detectedPresetName = '';
  state.annotations = [];
  state.selectedId = null;
  state.isPreview = false;
  state.drag = null;

  els.emptyState.classList.remove('hidden');
  els.leftDock.classList.add('hidden');
  els.stageWrap.classList.add('hidden');
  els.bottomBar.classList.add('hidden');
  els.btnResetApp.classList.add('hidden');
  els.btnExportZip.classList.add('hidden');
  els.batchNav.classList.add('hidden');
  els.btnPreviewToggle.disabled = true;
  els.btnExport.disabled = true;
  els.btnRedetect.disabled = true;
  els.btnClearAll.disabled = true;
  els.btnPreviewToggle.textContent = '预览成品';
  els.overlayLayer.innerHTML = '';
  els.batchDelInput.value = '';
  showToast('已清空并恢复初始界面');
}

function parseIndexExpression(expr, maxN) {
  const indices = new Set();
  const tokens = expr.replace(/[，、\s]+/g, ',').split(',').filter(Boolean);
  for (const tok of tokens) {
    const range = tok.match(/^(\d+)\s*[-~到至]\s*(\d+)$/);
    if (range) {
      let a = Number(range[1]);
      let b = Number(range[2]);
      if (a > b) [a, b] = [b, a];
      for (let i = Math.max(1, a); i <= Math.min(maxN, b); i++) {
        indices.add(i - 1);
      }
    } else if (/^\d+$/.test(tok)) {
      const idx = Number(tok);
      if (idx >= 1 && idx <= maxN) indices.add(idx - 1);
    }
  }
  return indices;
}

async function removeIndicesFromBatch(indexSet) {
  if (!indexSet.size || !state.items.length) return;
  syncCurrentItemBack();
  const removedCount = indexSet.size;
  const remaining = state.items.filter((_, idx) => !indexSet.has(idx));
  if (!remaining.length) {
    resetAppToInitial();
    return;
  }
  state.items = remaining;
  const nextIdx = Math.min(state.currentIdx, remaining.length - 1);
  state.currentIdx = -1;
  await selectBatchItem(Math.max(0, nextIdx));
  showToast(`已移除 ${removedCount} 张，剩余 ${remaining.length} 张`);
}

function syncCurrentItemBack() {
  if (state.currentIdx >= 0 && state.items[state.currentIdx]) {
    const item = state.items[state.currentIdx];
    item.annotations = state.annotations;
    item.detectedPresetName = state.detectedPresetName;
  }
}

function updateBatchUI() {
  const n = state.items.length;
  const isBatch = n > 1;
  els.batchNav.classList.toggle('hidden', !isBatch);
  els.btnExportZip.classList.toggle('hidden', !isBatch);
  els.btnExportZip.disabled = !isBatch;
  if (isBatch) {
    els.batchLabel.textContent = `${state.currentIdx + 1} / ${n}`;
    els.btnPrevImg.disabled = state.currentIdx <= 0;
    els.btnNextImg.disabled = state.currentIdx >= n - 1;
  }
}

function decodeImageFile(file) {
  return new Promise((resolve, reject) => {
    const fileName = file.name.replace(/\.[^.]+$/, '') || 'screenshot';
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const sc = document.createElement('canvas');
      sc.width = img.naturalWidth;
      sc.height = img.naturalHeight;
      const sctx = sc.getContext('2d', { willReadFrequently: true });
      sctx.drawImage(img, 0, 0);
      resolve({
        fileName,
        sourceCanvas: sc,
        sourceImgData: sctx.getImageData(0, 0, sc.width, sc.height),
        annotations: null,
        detectedPresetName: '',
        detected: false
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片读取失败'));
    };
    img.src = url;
  });
}

async function selectBatchItem(idx) {
  if (idx < 0 || idx >= state.items.length) return;
  syncCurrentItemBack();
  state.currentIdx = idx;
  const item = state.items[idx];
  state.fileName = item.fileName;
  state.sourceCanvas = item.sourceCanvas;
  state.sourceImgData = item.sourceImgData;
  state.isPreview = false;
  state.selectedId = null;

  els.editorCanvas.width = item.sourceCanvas.width;
  els.editorCanvas.height = item.sourceCanvas.height;
  els.emptyState.classList.add('hidden');
  els.leftDock.classList.remove('hidden');
  els.stageWrap.classList.remove('hidden');
  els.bottomBar.classList.remove('hidden');
  els.btnResetApp.classList.remove('hidden');
  els.btnPreviewToggle.disabled = false;
  els.btnExport.disabled = false;
  els.btnRedetect.disabled = false;
  els.btnClearAll.disabled = false;
  els.btnPreviewToggle.textContent = '预览成品';
  els.editorCanvas.classList.remove('hidden');
  els.overlayLayer.classList.remove('hidden');
  els.previewCanvas.classList.add('hidden');

  updateBatchUI();

  if (item.detected && Array.isArray(item.annotations)) {
    state.annotations = item.annotations;
    state.detectedPresetName = item.detectedPresetName;
    redraw();
  } else {
    await runDetection();
    item.detected = true;
    syncCurrentItemBack();
  }
}

async function loadImageFiles(fileList) {
  const files = [...fileList].filter(f => f.type.startsWith('image/'));
  if (!files.length) return;
  const decoded = [];
  for (const f of files) {
    try {
      decoded.push(await decodeImageFile(f));
    } catch {
      // 跳过损坏文件
    }
  }
  if (!decoded.length) return;
  state.items = decoded;
  state.currentIdx = -1;
  await selectBatchItem(0);
  if (decoded.length > 1) {
    showToast(`已载入 ${decoded.length} 张截图，可逐张微调或直接打包 ZIP`);
  }
}

function updateStageInfo() {
  if (!state.sourceCanvas) return;
  const cutCount = state.annotations.filter(a => a.type === 'cut' && a.active).length;
  const fillCount = state.annotations.filter(a => a.type === 'fill' && a.active).length;
  els.stageInfo.innerHTML = `
    <span>${state.detectedPresetName}</span>
    <span>${state.sourceCanvas.width} × ${state.sourceCanvas.height}</span>
    <span class="stat-pill">红带 ${cutCount} · 蓝框 ${fillCount}</span>
  `;
}

function updateSelectionBar() {
  const sel = state.annotations.find(a => a.id === state.selectedId);
  if (!sel || state.isPreview) {
    els.selActions.classList.add('hidden');
    return;
  }
  els.selActions.classList.remove('hidden');
  els.btnToggleActive.textContent = sel.active ? '停用' : '启用';
}

function redraw() {
  if (!state.sourceCanvas) return;
  const canvas = els.editorCanvas;
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const scale = Math.max(1, W / 420);

  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(state.sourceCanvas, 0, 0);

  for (const ann of state.annotations) {
    const isSel = ann.id === state.selectedId;
    if (ann.type === 'cut') {
      const h = ann.y2 - ann.y1;
      ctx.save();
      if (ann.active) {
        ctx.fillStyle = isSel ? 'rgba(239, 68, 68, 0.42)' : 'rgba(239, 68, 68, 0.28)';
        ctx.fillRect(0, ann.y1, W, h);
        ctx.strokeStyle = isSel ? '#fecaca' : '#ef4444';
        ctx.lineWidth = (isSel ? 3 : 2) * scale;
        ctx.beginPath();
        ctx.moveTo(0, ann.y1);
        ctx.lineTo(W, ann.y1);
        ctx.moveTo(0, ann.y2);
        ctx.lineTo(W, ann.y2);
        ctx.stroke();
      } else {
        ctx.setLineDash([8 * scale, 6 * scale]);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
        ctx.lineWidth = 2 * scale;
        ctx.strokeRect(1, ann.y1, W - 2, h);
      }

      // 选中时绘制上下拖拽手柄
      if (isSel) {
        drawHandlePill(ctx, W / 2, ann.y1, scale, '#ef4444');
        drawHandlePill(ctx, W / 2, ann.y2, scale, '#ef4444');
      }
      ctx.restore();
    } else if (ann.type === 'fill') {
      ctx.save();
      if (ann.active) {
        ctx.fillStyle = isSel ? 'rgba(0, 0, 255, 0.32)' : 'rgba(0, 0, 255, 0.20)';
        ctx.fillRect(ann.x, ann.y, ann.w, ann.h);
        ctx.strokeStyle = '#0000ff';
        ctx.lineWidth = (isSel ? 3 : 2) * scale;
        ctx.strokeRect(ann.x, ann.y, ann.w, ann.h);
      } else {
        ctx.setLineDash([6 * scale, 5 * scale]);
        ctx.strokeStyle = 'rgba(0, 0, 255, 0.55)';
        ctx.lineWidth = 2 * scale;
        ctx.strokeRect(ann.x, ann.y, ann.w, ann.h);
      }

      if (isSel) {
        for (const h of getFillHandles(ann)) {
          drawTransformHandle(ctx, h.x, h.y, scale);
        }
      }
      ctx.restore();
    }
  }

  if (state.drag && (state.drag.kind === 'new-cut' || state.drag.kind === 'new-fill')) {
    ctx.save();
    if (state.drag.kind === 'new-cut') {
      const y1 = Math.min(state.drag.startY, state.drag.curY);
      const y2 = Math.max(state.drag.startY, state.drag.curY);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.38)';
      ctx.fillRect(0, y1, W, y2 - y1);
    } else {
      const x = Math.min(state.drag.startX, state.drag.curX);
      const y = Math.min(state.drag.startY, state.drag.curY);
      const w = Math.abs(state.drag.curX - state.drag.startX);
      const h = Math.abs(state.drag.curY - state.drag.startY);
      ctx.fillStyle = 'rgba(59, 130, 246, 0.38)';
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }

  renderOverlayTags(H);
  updateStageInfo();
  updateSelectionBar();
}

function renderOverlayTags(H) {
  if (!els.overlayLayer) return;
  els.overlayLayer.innerHTML = '';
  if (state.isPreview || !H) return;

  for (const ann of state.annotations) {
    if (ann.type !== 'cut') continue;
    const tag = document.createElement('div');
    tag.className = `ann-tag${ann.active ? '' : ' skipped'}`;
    tag.style.top = `${(ann.y1 / H) * 100}%`;
    tag.textContent = `${ann.active ? '切' : '已跳过'} · ${ann.label || '红带'}`;
    els.overlayLayer.appendChild(tag);
  }
}

function drawHandlePill(ctx, cx, cy, scale, color) {
  const pw = 36 * scale;
  const ph = 10 * scale;
  ctx.fillStyle = color;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2 * scale;
  ctx.beginPath();
  ctx.roundRect(cx - pw / 2, cy - ph / 2, pw, ph, ph / 2);
  ctx.fill();
  ctx.stroke();
}

function getFillHandles(ann) {
  const mx = ann.x + ann.w / 2;
  const my = ann.y + ann.h / 2;
  return [
    { part: 'nw', x: ann.x, y: ann.y },
    { part: 'n', x: mx, y: ann.y },
    { part: 'ne', x: ann.x + ann.w, y: ann.y },
    { part: 'e', x: ann.x + ann.w, y: my },
    { part: 'se', x: ann.x + ann.w, y: ann.y + ann.h },
    { part: 's', x: mx, y: ann.y + ann.h },
    { part: 'sw', x: ann.x, y: ann.y + ann.h },
    { part: 'w', x: ann.x, y: my }
  ];
}

function drawTransformHandle(ctx, cx, cy, scale) {
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#0000ff';
  ctx.lineWidth = 2.2 * scale;
  ctx.beginPath();
  ctx.arc(cx, cy, 6.2 * scale, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function updatePreview() {
  if (!state.sourceCanvas) return;
  const out = renderCleanCanvas(state.sourceCanvas, state.annotations, 0);
  els.previewCanvas.width = out.width;
  els.previewCanvas.height = out.height;
  els.previewCanvas.getContext('2d').drawImage(out, 0, 0);
  els.stageInfo.innerHTML = `
    <span>成品预览 · ${out.width}×${out.height}</span>
    <span>已切除 ${state.sourceCanvas.height - out.height}px</span>
  `;
}

function getCanvasPoint(e) {
  const rect = els.editorCanvas.getBoundingClientRect();
  const scaleX = els.editorCanvas.width / rect.width;
  const scaleY = els.editorCanvas.height / rect.height;
  return {
    x: (e.clientX - rect.left) * scaleX,
    y: (e.clientY - rect.top) * scaleY,
    scale: scaleX
  };
}

function hitTest(pt) {
  const tol = 16 * pt.scale;
  const sel = state.annotations.find(a => a.id === state.selectedId);

  if (sel) {
    if (sel.type === 'cut') {
      if (Math.abs(pt.y - sel.y1) <= tol) return { ann: sel, part: 'top' };
      if (Math.abs(pt.y - sel.y2) <= tol) return { ann: sel, part: 'bottom' };
    } else if (sel.type === 'fill') {
      for (const h of getFillHandles(sel)) {
        if (Math.hypot(pt.x - h.x, pt.y - h.y) <= tol) {
          return { ann: sel, part: h.part };
        }
      }
      if (pt.x >= sel.x && pt.x <= sel.x + sel.w && pt.y >= sel.y && pt.y <= sel.y + sel.h) {
        return { ann: sel, part: 'move' };
      }
    }
  }

  for (let i = state.annotations.length - 1; i >= 0; i--) {
    const a = state.annotations[i];
    if (a.type === 'fill' && pt.x >= a.x && pt.x <= a.x + a.w && pt.y >= a.y && pt.y <= a.y + a.h) {
      return { ann: a, part: 'body' };
    }
  }
  for (let i = state.annotations.length - 1; i >= 0; i--) {
    const a = state.annotations[i];
    if (a.type === 'cut' && pt.y >= a.y1 && pt.y <= a.y2) {
      return { ann: a, part: 'body' };
    }
  }
  return null;
}

els.editorCanvas.addEventListener('pointerdown', (e) => {
  if (!state.sourceCanvas || state.isPreview) return;
  const pt = getCanvasPoint(e);

  if (state.mode === 'add-cut') {
    els.editorCanvas.setPointerCapture(e.pointerId);
    state.drag = { kind: 'new-cut', startY: pt.y, curY: pt.y };
    redraw();
    return;
  }
  if (state.mode === 'add-fill') {
    els.editorCanvas.setPointerCapture(e.pointerId);
    state.drag = { kind: 'new-fill', startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y };
    redraw();
    return;
  }

  const hit = hitTest(pt);
  if (hit && hit.part !== 'body') {
    e.preventDefault();
    els.editorCanvas.setPointerCapture(e.pointerId);
    state.drag = {
      kind: hit.part === 'move' ? 'move' : 'resize',
      ann: hit.ann,
      part: hit.part,
      startX: pt.x,
      startY: pt.y,
      origX: hit.ann.x,
      origY: hit.ann.y,
      origW: hit.ann.w,
      origH: hit.ann.h
    };
    return;
  }

  if (hit) {
    state.selectedId = hit.ann.id;
    redraw();
  } else if (state.selectedId) {
    state.selectedId = null;
    redraw();
  }
});

els.editorCanvas.addEventListener('pointermove', (e) => {
  if (!state.drag) return;
  const pt = getCanvasPoint(e);
  const W = els.editorCanvas.width;
  const H = els.editorCanvas.height;

  if (state.drag.kind === 'new-cut') {
    state.drag.curY = Math.max(0, Math.min(H, pt.y));
    redraw();
  } else if (state.drag.kind === 'new-fill') {
    state.drag.curX = Math.max(0, Math.min(W, pt.x));
    state.drag.curY = Math.max(0, Math.min(H, pt.y));
    redraw();
  } else if (state.drag.kind === 'move') {
    const { ann, startX, startY, origX, origY, origW, origH } = state.drag;
    if (ann.type === 'fill') {
      const dx = pt.x - startX;
      const dy = pt.y - startY;
      ann.x = Math.max(0, Math.min(W - origW, origX + dx));
      ann.y = Math.max(0, Math.min(H - origH, origY + dy));
      redraw();
    }
  } else if (state.drag.kind === 'resize') {
    const { ann, part, origX, origY, origW, origH } = state.drag;
    const minSz = 10;
    if (ann.type === 'cut') {
      if (part === 'top') ann.y1 = Math.max(0, Math.min(ann.y2 - minSz, pt.y));
      if (part === 'bottom') ann.y2 = Math.min(H, Math.max(ann.y1 + minSz, pt.y));
    } else if (ann.type === 'fill') {
      let x1 = origX;
      let y1 = origY;
      let x2 = origX + origW;
      let y2 = origY + origH;
      const px = Math.max(0, Math.min(W, pt.x));
      const py = Math.max(0, Math.min(H, pt.y));

      if (part.includes('w')) x1 = Math.min(x2 - minSz, px);
      if (part.includes('e')) x2 = Math.max(x1 + minSz, px);
      if (part.includes('n')) y1 = Math.min(y2 - minSz, py);
      if (part.includes('s')) y2 = Math.max(y1 + minSz, py);

      ann.x = x1;
      ann.y = y1;
      ann.w = x2 - x1;
      ann.h = y2 - y1;
    }
    redraw();
  }
});

els.editorCanvas.addEventListener('pointerup', () => {
  if (!state.drag) return;
  const d = state.drag;
  state.drag = null;

  if (d.kind === 'new-cut') {
    const y1 = Math.min(d.startY, d.curY);
    const y2 = Math.max(d.startY, d.curY);
    if (y2 - y1 >= 10) {
      const ann = { id: genId(), type: 'cut', layer: 'manual', label: '手动裁切', active: true, y1, y2 };
      state.annotations.push(ann);
      state.selectedId = ann.id;
      setMode('select');
    }
  } else if (d.kind === 'new-fill') {
    const x = Math.min(d.startX, d.curX);
    const y = Math.min(d.startY, d.curY);
    const w = Math.abs(d.curX - d.startX);
    const h = Math.abs(d.curY - d.startY);
    if (w >= 10 && h >= 10) {
      const ann = { id: genId(), type: 'fill', layer: 'manual', label: '手动吸色', active: true, x, y, w, h };
      state.annotations.push(ann);
      state.selectedId = ann.id;
      setMode('select');
    }
  }
  redraw();
});

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
  els.editorCanvas.classList.toggle('drawing-mode', mode !== 'select');
}

document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    if (state.isPreview) togglePreview();
    setMode(btn.dataset.mode);
  });
});

els.engineGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  state.engineMode = btn.dataset.engine;
  [...els.engineGroup.children].forEach(c => c.classList.toggle('active', c === btn));
  if (state.sourceImgData) runDetection();
});

els.layerGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  const layer = btn.dataset.layer;
  state.layers[layer] = !state.layers[layer];
  btn.classList.toggle('active', state.layers[layer]);
  syncLayerSwitches();
  if (state.isPreview) updatePreview();
});

function togglePreview() {
  if (!state.sourceCanvas) return;
  state.isPreview = !state.isPreview;
  els.btnPreviewToggle.textContent = state.isPreview ? '返回微调' : '预览成品';
  els.editorCanvas.classList.toggle('hidden', state.isPreview);
  els.overlayLayer.classList.toggle('hidden', state.isPreview);
  els.previewCanvas.classList.toggle('hidden', !state.isPreview);
  if (state.isPreview) {
    updatePreview();
  } else {
    redraw();
  }
  updateSelectionBar();
}

els.btnPreviewToggle.addEventListener('click', togglePreview);
els.btnRedetect.addEventListener('click', runDetection);
els.btnClearAll.addEventListener('click', () => {
  state.annotations = [];
  state.selectedId = null;
  redraw();
  if (state.isPreview) updatePreview();
});

els.btnToggleActive.addEventListener('click', () => {
  const sel = state.annotations.find(a => a.id === state.selectedId);
  if (!sel) return;
  sel.active = !sel.active;
  redraw();
});

els.btnDeleteSel.addEventListener('click', () => {
  state.annotations = state.annotations.filter(a => a.id !== state.selectedId);
  state.selectedId = null;
  redraw();
});

els.formatGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  state.exportFormat = btn.dataset.format;
  [...els.formatGroup.children].forEach(c => c.classList.toggle('active', c === btn));
  els.btnExport.textContent = state.exportFormat === 'jpeg' ? '下载 JPG' : '下载 PNG';
});

els.btnPrevImg.addEventListener('click', () => selectBatchItem(state.currentIdx - 1));
els.btnNextImg.addEventListener('click', () => selectBatchItem(state.currentIdx + 1));
els.btnResetApp.addEventListener('click', resetAppToInitial);
els.btnRemoveCurrent.addEventListener('click', () => {
  if (state.currentIdx >= 0) removeIndicesFromBatch(new Set([state.currentIdx]));
});
els.btnBatchDel.addEventListener('click', () => {
  const raw = els.batchDelInput.value.trim();
  if (!raw) {
    showToast('请输入要删除的序号，如 2-6 或 2,4,5');
    return;
  }
  const set = parseIndexExpression(raw, state.items.length);
  if (!set.size) {
    showToast(`未匹配到有效序号（范围 1-${state.items.length}）`);
    return;
  }
  els.batchDelInput.value = '';
  removeIndicesFromBatch(set);
});

function canvasToBlob(canvas, format) {
  const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  const quality = format === 'jpeg' ? 0.92 : undefined;
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

els.btnExport.addEventListener('click', async () => {
  if (!state.sourceCanvas) return;
  const out = renderCleanCanvas(state.sourceCanvas, state.annotations, 0);
  const blob = await canvasToBlob(out, state.exportFormat);
  if (!blob) return;
  const ext = state.exportFormat === 'jpeg' ? 'jpg' : 'png';
  triggerDownload(blob, `${state.fileName}_clean.${ext}`);
  showToast(`已下载 ${ext.toUpperCase()} 到下载文件夹`);
});

els.btnExportZip.addEventListener('click', async () => {
  if (state.items.length < 2) return;
  syncCurrentItemBack();
  els.btnExportZip.disabled = true;
  const ext = state.exportFormat === 'jpeg' ? 'jpg' : 'png';
  const zipEntries = [];

  try {
    for (let i = 0; i < state.items.length; i++) {
      const item = state.items[i];
      showToast(`正在打包第 ${i + 1}/${state.items.length} 张…`);
      if (!item.detected || !Array.isArray(item.annotations)) {
        const baseRes = analyzeScreenshot(item.sourceImgData, state.presetId);
        let finalRes = baseRes;
        if (state.engineMode === 'ocr') {
          try {
            finalRes = await enhanceWithLocalOcr(item.sourceCanvas, baseRes, baseRes.mediaZones || []);
          } catch {
            // 回退像素结果
          }
        }
        item.annotations = finalRes.annotations;
        item.detectedPresetName = finalRes.detectedPresetName;
        item.detected = true;
      }
      // 应用当前脱敏项开关
      for (const ann of item.annotations) {
        if (ann.layer && Object.prototype.hasOwnProperty.call(state.layers, ann.layer)) {
          ann.active = state.layers[ann.layer];
        }
      }
      const out = renderCleanCanvas(item.sourceCanvas, item.annotations, 0);
      const blob = await canvasToBlob(out, state.exportFormat);
      const buf = new Uint8Array(await blob.arrayBuffer());
      zipEntries.push({
        name: `${String(i + 1).padStart(2, '0')}_${item.fileName}_clean.${ext}`,
        data: buf
      });
    }

    const zipBlob = buildZipBlob(zipEntries);
    triggerDownload(zipBlob, `ShotClean_${zipEntries.length}张.zip`);
    showToast(`已打包下载 ${zipEntries.length} 张图片（ZIP）`);
  } finally {
    els.btnExportZip.disabled = false;
  }
});

els.fileInput.addEventListener('change', (e) => {
  if (e.target.files?.length) loadImageFiles(e.target.files);
  e.target.value = '';
});

function applyZoom() {
  els.stageWrap.style.maxWidth = `${Math.round(520 * state.zoom)}px`;
  els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
}

els.btnZoomIn.addEventListener('click', () => {
  state.zoom = Math.min(2.25, +(state.zoom + 0.25).toFixed(2));
  applyZoom();
});

els.btnZoomOut.addEventListener('click', () => {
  state.zoom = Math.max(0.75, +(state.zoom - 0.25).toFixed(2));
  applyZoom();
});

// 点击图片外部空白处或按 Esc 自动取消选中状态
els.workspace.addEventListener('pointerdown', (e) => {
  if (!state.selectedId) return;
  if (!els.canvasHolder.contains(e.target)) {
    state.selectedId = null;
    redraw();
  }
});

window.addEventListener('keydown', (e) => {
  if (!state.selectedId) return;
  if (e.target && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

  if (e.key === 'Escape') {
    state.selectedId = null;
    redraw();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    state.annotations = state.annotations.filter(a => a.id !== state.selectedId);
    state.selectedId = null;
    redraw();
    if (state.isPreview) updatePreview();
  }
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

initPresetsUI();
