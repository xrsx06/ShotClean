import { PRESETS } from './presets.js';

let _nextId = 1;
export function genId() {
  return `ann_${_nextId++}`;
}

function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function median(arr) {
  if (!arr.length) return 255;
  const sorted = arr.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * 估算全局背景色（支持白天纯白、Material You 浅紫/浅灰以及夜间深色模式）
 */
export function estimateGlobalBg(imgData) {
  const { data, width: W, height: H } = imgData;
  const rs = [], gs = [], bs = [];
  const x0 = Math.floor(W * 0.94);
  const x1 = Math.floor(W * 0.99);
  const y0 = Math.floor(H * 0.25);
  const y1 = Math.floor(H * 0.85);
  const stepY = Math.max(1, Math.floor((y1 - y0) / 160));
  const stepX = Math.max(1, Math.floor((x1 - x0) / 8));

  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * W + x) * 4;
      rs.push(data[idx]);
      gs.push(data[idx + 1]);
      bs.push(data[idx + 2]);
    }
  }
  return [median(rs), median(gs), median(bs)];
}

/**
 * 局部背景色自动吸取：取选区外缘 2~4px 环带像素的中位数颜色
 * 自动适配白底、夜间模式黑/深灰底、楼中楼浅灰卡片底色
 */
export function sampleLocalBg(imgData, x, y, w, h) {
  const { data, width: W, height: H } = imgData;
  const rs = [], gs = [], bs = [];
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(W - 1, Math.ceil(x + w));
  const y1 = Math.min(H - 1, Math.ceil(y + h));

  const pushPx = (px, py) => {
    if (px < 0 || px >= W || py < 0 || py >= H) return;
    const idx = (py * W + px) * 4;
    rs.push(data[idx]);
    gs.push(data[idx + 1]);
    bs.push(data[idx + 2]);
  };

  for (const offset of [2, 4]) {
    for (let px = x0; px <= x1; px += Math.max(1, Math.floor((x1 - x0) / 24))) {
      pushPx(px, y0 - offset);
      pushPx(px, y1 + offset);
    }
    for (let py = y0; py <= y1; py += Math.max(1, Math.floor((y1 - y0) / 12))) {
      pushPx(x0 - offset, py);
      pushPx(x1 + offset, py);
    }
  }

  if (!rs.length) return estimateGlobalBg(imgData);
  return [median(rs), median(gs), median(bs)];
}

function rowNonBgRatio(imgData, bg, y, x0, x1, thresh = 20) {
  const { data, width: W, height: H } = imgData;
  if (y < 0 || y >= H) return 0;
  const sx = Math.max(0, Math.floor(x0));
  const ex = Math.min(W - 1, Math.floor(x1));
  if (ex <= sx) return 0;
  let hits = 0;
  const total = ex - sx + 1;
  for (let x = sx; x <= ex; x++) {
    const idx = (y * W + x) * 4;
    if (colorDist(data[idx], data[idx + 1], data[idx + 2], bg[0], bg[1], bg[2]) > thresh) {
      hits++;
    }
  }
  return hits / total;
}

function snapToCleanRow(imgData, bg, targetY, searchRadius, x0, x1) {
  const { height: H } = imgData;
  let bestY = Math.max(0, Math.min(H - 1, Math.round(targetY)));
  let bestScore = Infinity;

  const minY = Math.max(0, Math.round(targetY - searchRadius));
  const maxY = Math.min(H - 1, Math.round(targetY + searchRadius));

  for (let y = minY; y <= maxY; y++) {
    const ratio = rowNonBgRatio(imgData, bg, y, x0, x1, 18);
    const distPenalty = Math.abs(y - targetY) * 0.0015;
    const score = ratio + distPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestY = y;
    }
  }
  return bestY;
}

function detectAvatars(imgData, bg, preset, bottomLimitY = imgData.height) {
  const { data, width: W, height: H } = imgData;
  const scanH = Math.min(H, Math.max(0, Math.floor(bottomLimitY)));
  const colX0 = Math.floor(W * preset.avatarCol[0]);
  const colX1 = Math.floor(W * preset.avatarCol[1]);
  const minH = Math.floor(W * preset.avatarHeight[0]);
  const maxH = Math.floor(W * preset.avatarHeight[1]);

  const active = new Uint8Array(scanH);
  for (let y = 0; y < scanH; y++) {
    if (rowNonBgRatio(imgData, bg, y, colX0, colX1, 16) > 0.14) {
      active[y] = 1;
    }
  }

  for (let y = 1; y < scanH - 2; y++) {
    if (!active[y] && active[y - 1] && (active[y + 1] || active[y + 2])) {
      active[y] = 1;
    }
  }

  const avatars = [];
  let inSeg = false;
  let startY = 0;

  for (let y = 0; y <= scanH; y++) {
    const val = y < scanH ? active[y] : 0;
    if (val && !inSeg) {
      startY = y;
      inSeg = true;
    } else if (!val && inSeg) {
      const segH = y - startY;
      inSeg = false;

      // 靠近底栏被截断一半的残缺头像允许更小高度
      const nearBottom = y >= scanH - Math.floor(W * 0.03);
      const effMinH = nearBottom ? Math.floor(minH * 0.45) : minH;
      if (segH < effMinH || segH > maxH) continue;
      if (startY < W * 0.08) continue;

      let minX = colX1, maxX = colX0;
      for (let py = startY; py < y; py += 2) {
        for (let px = colX0; px <= colX1; px++) {
          const idx = (py * W + px) * 4;
          if (colorDist(data[idx], data[idx + 1], data[idx + 2], bg[0], bg[1], bg[2]) > 16) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
          }
        }
      }
      const blobW = maxX - minX + 1;
      if (blobW < minH * 0.55) continue;

      const rightStart = Math.min(W - 2, maxX + Math.floor(W * 0.02));
      const rightEnd = Math.floor(W * 0.72);
      let solidRows = 0;
      let textRows = 0;
      for (let py = startY; py < y; py += 2) {
        const r = rowNonBgRatio(imgData, bg, py, rightStart, rightEnd, 18);
        if (r > 0.78) solidRows++;
        if (r > 0.015 && r < 0.65) textRows++;
      }
      const sampled = Math.max(1, Math.ceil(segH / 2));
      if (solidRows / sampled > 0.45) continue;
      if (textRows / sampled < 0.15) continue;

      const gutterX0 = Math.min(W - 2, maxX + 1);
      const gutterX1 = Math.min(W - 1, maxX + Math.max(2, Math.floor(W * 0.012)));
      let gutterBusy = 0;
      for (let py = startY; py < y; py += 2) {
        if (rowNonBgRatio(imgData, bg, py, gutterX0, gutterX1, 22) > 0.5) gutterBusy++;
      }
      if (gutterBusy / sampled > 0.65) continue;

      avatars.push({
        x0: minX,
        x1: maxX,
        y0: startY,
        y1: y - 1,
        w: blobW,
        h: segH
      });
    }
  }

  return avatars;
}

function isOverlappingReply(imgData, bg, av) {
  const { width: W } = imgData;
  const textX0 = Math.min(W - 1, av.x1 + Math.floor(W * 0.025));
  const textX1 = Math.floor(W * 0.85);
  const midY = Math.floor(av.y0 + av.h * 0.48);
  const botY = Math.min(imgData.height - 1, av.y1 + Math.floor(W * 0.02));
  let darkRows = 0;
  for (let y = midY; y <= botY; y++) {
    if (rowNonBgRatio(imgData, bg, y, textX0, textX1, 85) > 0.03) {
      darkRows++;
    }
  }
  return darkRows >= Math.max(4, Math.floor(W * 0.012));
}

function resolvePreset(imgData, bg, requestedPresetId) {
  if (requestedPresetId !== 'auto' && PRESETS[requestedPresetId]) {
    return PRESETS[requestedPresetId];
  }
  const { width: W, height: H } = imgData;
  const avatars = detectAvatars(imgData, bg, PRESETS.generic);

  const xLike = avatars.filter(a => a.h / W >= 0.078 && a.h / W <= 0.105);
  const overlapCount = xLike.filter(a => a.y0 > H * 0.22 && isOverlappingReply(imgData, bg, a)).length;
  if (overlapCount >= 1) {
    return PRESETS['x-web'];
  }
  return PRESETS['bili-pili'];
}

/**
 * 检测配图 / 插画 / 视频画面区域（受保护区域，避免误识别画作里的蓝色色块或画中文字）
 * 原理：普通纯文本行高度很薄且行间有干净背景空隙；配图/插画块在垂直方向连续 >= 0.10W 保持较高像素密度
 */
export function detectMediaZones(imgData, bg) {
  const { width: W, height: H } = imgData;
  const minMediaH = Math.floor(W * 0.10);
  const zones = [];
  let inSeg = false;
  let startY = 0;
  let gap = 0;

  for (let y = 0; y <= H; y++) {
    // 阈值用 42（而非 18），只拦截高对比度配图/插画/视频画面，绝不把浅灰楼中楼卡片误判成图片区
    const busy = y < H && rowNonBgRatio(imgData, bg, y, W * 0.05, W * 0.95, 42) > 0.30;
    if (busy) {
      if (!inSeg) {
        startY = y;
        inSeg = true;
      }
      gap = 0;
    } else if (inSeg) {
      gap++;
      // 允许九宫格/多图拼图之间的窄白缝（<= 0.025W）连成一整块媒体区
      if (gap > Math.floor(W * 0.025) || y === H) {
        const endY = y - gap;
        if (endY - startY >= minMediaH) {
          zones.push({ y1: Math.max(0, startY - 4), y2: Math.min(H - 1, endY + 4) });
        }
        inSeg = false;
        gap = 0;
      }
    }
  }
  return zones;
}

/**
 * 校验选区上下外缘是否为纯净单色背景（排除插画内部带纹理/色彩的文字或色块）
 */
function hasUniformBackgroundAround(imgData, x0, y0, x1, y1) {
  const { data, width: W, height: H } = imgData;
  const samples = [];
  const step = Math.max(1, Math.floor((x1 - x0) / 16));
  for (const py of [y0 - 3, y1 + 3]) {
    if (py < 0 || py >= H) continue;
    for (let px = x0; px <= x1; px += step) {
      const idx = (py * W + px) * 4;
      samples.push([data[idx], data[idx + 1], data[idx + 2]]);
    }
  }
  if (samples.length < 4) return false;
  const mr = median(samples.map(s => s[0]));
  const mg = median(samples.map(s => s[1]));
  const mb = median(samples.map(s => s[2]));
  let outliers = 0;
  for (const s of samples) {
    if (colorDist(s[0], s[1], s[2], mr, mg, mb) > 28) outliers++;
  }
  return outliers / samples.length < 0.2;
}

/**
 * 校验蓝色文字右侧紧邻处是否存在冒号/正文/表情（排除「评论 4」「查看更多」等右侧大片空白的孤立蓝色标签）
 * 搜索宽度放宽至 0.32W，以越过紧邻昵称的 [UP] / [作者] 等徽章
 */
function hasReplyTextToRight(imgData, x1, y0, y1) {
  const { data, width: W, height: H } = imgData;
  const rx0 = Math.min(W - 1, x1 + 2);
  const rx1 = Math.min(W - 1, x1 + Math.floor(W * 0.32));
  if (rx1 <= rx0) return false;
  const [bgR, bgG, bgB] = sampleLocalBg(imgData, rx0, y0, rx1 - rx0, y1 - y0 + 1);

  let replyInk = 0;
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
    for (let x = rx0; x <= rx1; x++) {
      const idx = (y * W + x) * 4;
      const r = data[idx], g = data[idx + 1], b = data[idx + 2];
      const dist = colorDist(r, g, b, bgR, bgG, bgB);
      const isBlueBadge = b > 105 && (b - r) > 26 && (b - g) >= -10;
      // 冒号、黑色正文、或非蓝色的表情符号（如 😺）均算有效回复内容
      if (dist > 42 && !isBlueBadge) {
        replyInk++;
      }
    }
  }
  return replyInk >= Math.max(5, Math.floor(W * 0.011));
}

function detectNestedBlueNicknames(imgData, bg, preset, cutBands, mediaZones, bottomLimitY) {
  const { data, width: W, height: H } = imgData;
  const x0 = Math.floor(W * preset.nestedXRange[0]);
  const x1 = Math.floor(W * preset.nestedXRange[1]);
  const maxScanY = Math.min(H - 6, bottomLimitY - 2);

  const isInCut = (y) => cutBands.some(b => y >= b.y1 - 4 && y <= b.y2 + 4);
  const isInMedia = (y) => mediaZones.some(z => y >= z.y1 && y <= z.y2);

  const isBlueText = (r, g, b) => {
    // 兼顾 B站天蓝、微博蓝以及 PiliPlus 的淡蓝紫色昵称（如 RGB [190,193,222]）
    return b > 95 && (b - r) > 16 && (b - g) >= -8 && (r + g + b) < 690;
  };

  const blueLines = [];
  for (let y = Math.floor(W * 0.18); y < maxScanY; y++) {
    if (isInCut(y) || isInMedia(y)) continue;
    let firstBlue = -1;
    let lastBlue = -1;
    let blueCount = 0;
    let gap = 0;

    for (let x = x0; x <= x1; x++) {
      const idx = (y * W + x) * 4;
      if (isBlueText(data[idx], data[idx + 1], data[idx + 2])) {
        if (firstBlue === -1) firstBlue = x;
        lastBlue = x;
        blueCount++;
        gap = 0;
      } else if (firstBlue !== -1) {
        gap++;
        // 允许跨过昵称与 [UP] 徽章之间的短空隙
        if (gap > Math.floor(W * 0.042)) break;
      }
    }

    if (
      firstBlue !== -1 &&
      firstBlue <= Math.floor(W * 0.25) &&
      blueCount >= Math.max(3, Math.floor(W * 0.008)) &&
      (lastBlue - firstBlue) >= Math.floor(W * 0.032)
    ) {
      blueLines.push({ y, x0: firstBlue, x1: lastBlue });
    }
  }

  const boxes = [];
  let cur = null;
  for (const line of blueLines) {
    if (!cur) {
      cur = { y0: line.y, y1: line.y, x0: line.x0, x1: line.x1 };
    } else if (line.y - cur.y1 <= Math.max(3, Math.floor(W * 0.008))) {
      cur.y1 = line.y;
      cur.x0 = Math.min(cur.x0, line.x0);
      cur.x1 = Math.max(cur.x1, line.x1);
    } else {
      boxes.push(cur);
      cur = { y0: line.y, y1: line.y, x0: line.x0, x1: line.x1 };
    }
  }
  if (cur) boxes.push(cur);

  const minLineH = Math.max(7, Math.floor(W * 0.015));
  const maxLineH = Math.floor(W * 0.055);
  const pad = Math.max(2, Math.floor(W * 0.005));

  return boxes
    .filter(b => {
      const h = b.y1 - b.y0 + 1;
      if (h < minLineH || h > maxLineH) return false;
      // 必须处于纯净背景上，且紧邻右侧有“：正文”，排除画作内色块/文字与「评论 4」等孤立标签
      if (!hasUniformBackgroundAround(imgData, b.x0, b.y0, b.x1, b.y1)) return false;
      if (!hasReplyTextToRight(imgData, b.x1, b.y0, b.y1)) return false;
      // B站 / PiliPlus 的楼中楼必然位于浅灰/深灰卡片内，借此排除正文白底里的 TOP、00:00 等时间锚点
      if (preset.nestedRequiresCard) {
        const localBg = sampleLocalBg(imgData, b.x0, b.y0, b.x1 - b.x0 + 1, h);
        if (colorDist(localBg[0], localBg[1], localBg[2], bg[0], bg[1], bg[2]) < 5) {
          return false;
        }
      }
      return true;
    })
    .map(b => ({
      id: genId(),
      type: 'fill',
      layer: 'nested',
      label: '楼中楼昵称',
      active: true,
      x: Math.max(0, b.x0 - pad),
      y: Math.max(0, b.y0 - pad),
      w: Math.min(W, b.x1 - b.x0 + pad * 2),
      h: b.y1 - b.y0 + pad * 2
    }));
}

function detectTopChrome(imgData, bg, preset) {
  const { width: W, height: H } = imgData;
  const annotations = [];

  const statusH = Math.min(Math.floor(H * 0.12), Math.floor(W * preset.statusBarH));
  let topCutEnd = statusH;

  if (preset.detectUrlBar) {
    const urlCheckY0 = statusH;
    const urlCheckY1 = Math.min(H - 1, Math.floor(W * 0.23));
    let urlRows = 0;
    for (let y = urlCheckY0; y < urlCheckY1; y++) {
      const r = rowNonBgRatio(imgData, bg, y, W * 0.12, W * 0.84, 24);
      if (r > 0.08) urlRows++;
    }
    if (urlRows > Math.floor(W * 0.04)) {
      topCutEnd = snapToCleanRow(imgData, bg, W * 0.22, W * 0.025, W * 0.05, W * 0.95);
    }
  }

  annotations.push({
    id: genId(),
    type: 'cut',
    layer: 'topChrome',
    label: topCutEnd > statusH + 10 ? '状态栏+网址栏' : '顶部状态栏',
    active: true,
    y1: 0,
    y2: topCutEnd
  });

  return annotations;
}

function detectBottomChrome(imgData, bg, preset) {
  const { width: W, height: H } = imgData;
  const estTop = Math.max(0, H - Math.floor(W * preset.bottomBarH));
  let busy = 0;
  for (let y = estTop; y < H; y += 2) {
    if (rowNonBgRatio(imgData, bg, y, W * 0.04, W * 0.96, 16) > 0.05) busy++;
  }
  if (busy < 4) return [];

  const snappedY1 = snapToCleanRow(imgData, bg, estTop, W * 0.025, W * 0.05, W * 0.95);
  return [{
    id: genId(),
    type: 'cut',
    layer: 'bottomChrome',
    label: '底部输入/导航栏',
    active: true,
    y1: snappedY1,
    y2: H
  }];
}

export function analyzeScreenshot(imgData, requestedPresetId = 'auto') {
  const { width: W, height: H } = imgData;
  const bg = estimateGlobalBg(imgData);
  const preset = resolvePreset(imgData, bg, requestedPresetId);
  const annotations = [];

  const topAnns = detectTopChrome(imgData, bg, preset);
  annotations.push(...topAnns);

  const bottomAnns = detectBottomChrome(imgData, bg, preset);
  annotations.push(...bottomAnns);
  const bottomLimitY = bottomAnns.length ? bottomAnns[0].y1 : H;

  const mediaZones = detectMediaZones(imgData, bg);
  const avatars = detectAvatars(imgData, bg, preset, bottomLimitY).filter(
    av => !mediaZones.some(z => av.y0 >= z.y1 && av.y1 <= z.y2)
  );
  const cutBands = [...topAnns, ...bottomAnns];

  for (const av of avatars) {
    // 紧贴底部栏、下方没有完整正文空间的残缺评论头：直接连到底栏一并切掉
    const spaceBelow = bottomLimitY - av.y1;
    if (spaceBelow < W * 0.068) {
      const y1 = snapToCleanRow(imgData, bg, av.y0 - W * preset.headerPadTop, W * 0.015, W * 0.02, W * 0.95);
      const stubCut = {
        id: genId(),
        type: 'cut',
        layer: 'header',
        label: '底部残缺评论',
        active: true,
        y1,
        y2: bottomLimitY
      };
      annotations.push(stubCut);
      cutBands.push(stubCut);
      continue;
    }

    const overlap = preset.replyOverlapMode && av.y0 > H * 0.22 && isOverlappingReply(imgData, bg, av);

    if (overlap) {
      const rawSplit = av.y0 + W * (preset.replyHeaderLineRatio || 0.047);
      const splitY = snapToCleanRow(
        imgData,
        bg,
        rawSplit,
        W * 0.012,
        av.x1 + W * 0.02,
        W * 0.88
      );
      const y1 = snapToCleanRow(imgData, bg, av.y0 - W * preset.headerPadTop, W * 0.012, W * 0.02, W * 0.95);
      const cutAnn = {
        id: genId(),
        type: 'cut',
        layer: 'header',
        label: '昵称/@行',
        active: true,
        y1,
        y2: Math.max(y1 + 8, splitY)
      };
      annotations.push(cutAnn);
      cutBands.push(cutAnn);

      const pad = Math.max(2, Math.floor(W * 0.008));
      const remTop = Math.max(av.y0, splitY - 1);
      const remH = av.y1 - remTop + pad * 2;
      if (remH > 4) {
        annotations.push({
          id: genId(),
          type: 'fill',
          layer: 'header',
          label: '半截头像',
          active: true,
          x: Math.max(0, av.x0 - pad),
          y: remTop,
          w: av.w + pad * 2,
          h: remH
        });
      }
    } else {
      const y1 = snapToCleanRow(imgData, bg, av.y0 - W * preset.headerPadTop, W * 0.015, W * 0.02, W * 0.95);
      const y2 = snapToCleanRow(imgData, bg, av.y1 + W * preset.headerPadBottom, W * 0.018, W * 0.02, W * 0.95);
      const cutAnn = {
        id: genId(),
        type: 'cut',
        layer: 'header',
        label: '作者头/IP',
        active: true,
        y1,
        y2: Math.max(y1 + 10, y2)
      };
      annotations.push(cutAnn);
      cutBands.push(cutAnn);
    }
  }

  if (preset.detectNestedBlue) {
    const nestedAnns = detectNestedBlueNicknames(imgData, bg, preset, cutBands, mediaZones, bottomLimitY);
    annotations.push(...nestedAnns);
  }

  return {
    detectedPresetId: preset.id,
    detectedPresetName: preset.name,
    globalBg: bg,
    mediaZones,
    annotations
  };
}

export function renderCleanCanvas(sourceCanvas, annotations, gapPx = 6) {
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;

  const work = document.createElement('canvas');
  work.width = W;
  work.height = H;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  wctx.drawImage(sourceCanvas, 0, 0);
  const imgData = wctx.getImageData(0, 0, W, H);
  const globalBg = estimateGlobalBg(imgData);

  const fills = annotations.filter(a => a.type === 'fill' && a.active);
  for (const box of fills) {
    const [r, g, b] = sampleLocalBg(imgData, box.x, box.y, box.w, box.h);
    wctx.fillStyle = `rgb(${r},${g},${b})`;
    wctx.fillRect(Math.floor(box.x), Math.floor(box.y), Math.ceil(box.w), Math.ceil(box.h));
  }

  const rawCuts = annotations
    .filter(a => a.type === 'cut' && a.active && a.y2 > a.y1)
    .map(a => {
      let y1 = Math.max(0, Math.floor(a.y1));
      let y2 = Math.min(H, Math.ceil(a.y2));
      // 贴近顶部/底部边缘 2px 内自动吸满边界，彻底避免残留 1px 细边
      if (y1 <= 2) y1 = 0;
      if (y2 >= H - 2) y2 = H;
      return { y1, y2 };
    })
    .sort((a, b) => a.y1 - b.y1);

  const mergedCuts = [];
  for (const c of rawCuts) {
    if (!mergedCuts.length || c.y1 > mergedCuts[mergedCuts.length - 1].y2) {
      mergedCuts.push({ ...c });
    } else {
      mergedCuts[mergedCuts.length - 1].y2 = Math.max(mergedCuts[mergedCuts.length - 1].y2, c.y2);
    }
  }

  const keepSegs = [];
  let cursor = 0;
  for (const c of mergedCuts) {
    if (c.y1 > cursor) {
      keepSegs.push({ y1: cursor, y2: c.y1 });
    }
    cursor = Math.max(cursor, c.y2);
  }
  if (cursor < H) {
    keepSegs.push({ y1: cursor, y2: H });
  }

  if (!keepSegs.length) {
    const empty = document.createElement('canvas');
    empty.width = W;
    empty.height = 100;
    return empty;
  }

  const totalKeepH = keepSegs.reduce((sum, s) => sum + (s.y2 - s.y1), 0);
  const totalGapH = Math.max(0, keepSegs.length - 1) * gapPx;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = totalKeepH + totalGapH;
  const octx = out.getContext('2d');

  octx.fillStyle = `rgb(${globalBg[0]},${globalBg[1]},${globalBg[2]})`;
  octx.fillRect(0, 0, out.width, out.height);

  let destY = 0;
  keepSegs.forEach((seg, idx) => {
    const segH = seg.y2 - seg.y1;
    octx.drawImage(work, 0, seg.y1, W, segH, 0, destY, W, segH);
    destY += segH;
    if (idx < keepSegs.length - 1 && gapPx > 0) {
      const [r, g, b] = sampleLocalBg(imgData, W * 0.2, seg.y2 - 2, W * 0.6, 4);
      octx.fillStyle = `rgb(${r},${g},${b})`;
      octx.fillRect(0, destY, W, gapPx);
      destY += gapPx;
    }
  });

  return out;
}
