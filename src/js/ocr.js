import { genId } from './engine.js';

const TESSERACT_CDNS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js',
  'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js'
];

let scriptPromise = null;
let workerPromise = null;

function loadTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (scriptPromise) return scriptPromise;

  scriptPromise = (async () => {
    for (const src of TESSERACT_CDNS) {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = src;
          s.async = true;
          s.onload = resolve;
          s.onerror = reject;
          document.head.appendChild(s);
        });
        if (window.Tesseract) return window.Tesseract;
      } catch {
        // 尝试下一个备用 CDN
      }
    }
    scriptPromise = null;
    throw new Error('无法加载本地 OCR 运行时，请检查网络连接（首次加载后可离线复用）');
  })();

  return scriptPromise;
}

async function getOcrWorker(onProgress) {
  if (workerPromise) return workerPromise;

  workerPromise = (async () => {
    onProgress?.('正在加载轻量 OCR 引擎…');
    const Tesseract = await loadTesseractScript();
    // 仅加载 chi_sim（约 1.6MB，已包含基础英文与数字），比 chi_sim+eng 体积缩小一半以上
    const worker = await Tesseract.createWorker('chi_sim', 1, {
      logger: (m) => {
        if (!onProgress || !m?.status) return;
        const pct = typeof m.progress === 'number' ? Math.round(m.progress * 100) : null;
        if (m.status.includes('loading language')) {
          onProgress(pct !== null ? `首次下载中文模型 ${pct}%` : '下载中文模型…');
        } else if (m.status.includes('recognizing')) {
          onProgress(pct !== null ? `OCR 识别中 ${pct}%` : 'OCR 识别中…');
        }
      }
    });
    return worker;
  })().catch((err) => {
    workerPromise = null;
    throw err;
  });

  return workerPromise;
}

/**
 * 构建 OCR 专用画布：遮罩掉配图区（避免浪费算力及误读画作文字），并对窄屏截图放大提升小字识别率
 */
function buildOcrCanvas(sourceCanvas, mediaZones, bg) {
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;
  const scale = W < 900 ? 2 : 1;

  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = H * scale;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sourceCanvas, 0, 0, c.width, c.height);

  // 用背景色盖住大块插画/配图区，彻底防止 OCR 误读画中文字
  ctx.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
  for (const z of mediaZones) {
    ctx.fillRect(0, z.y1 * scale, c.width, (z.y2 - z.y1) * scale);
  }

  return { canvas: c, scale };
}

/**
 * 在 OCR 识别行里定位冒号（: / ：）的精确 X 坐标
 */
function findColonX(line, scale, W) {
  const words = line.words || [];
  for (const w of words) {
    const txt = (w.text || '').trim();
    if (!txt) continue;

    // 优先检查字符级 symbols
    if (Array.isArray(w.symbols) && w.symbols.length) {
      for (const sym of w.symbols) {
        if (sym.text === ':' || sym.text === '：') {
          const sx = sym.bbox.x0 / scale;
          if (sx > line.bbox.x0 / scale + W * 0.025 && sx < W * 0.68) {
            return sx;
          }
        }
      }
    }

    // 回退到词内比例估算
    const idx = txt.search(/[:：]/);
    if (idx !== -1) {
      const wx0 = w.bbox.x0 / scale;
      const wx1 = w.bbox.x1 / scale;
      const est = wx0 + ((wx1 - wx0) * idx) / Math.max(1, txt.length);
      if (est > line.bbox.x0 / scale + W * 0.025 && est < W * 0.68) {
        return est;
      }
    }
  }
  return -1;
}

const NAV_EXCLUSION_RE = /^(转发|评论|赞|最热|最新|最早|全部评论|热门评论|按热度|按时间|查看更多|查看原微博|共\d+条回复)/;
const TIME_META_RE = /(IP属地|发布于|小时前|分钟前|天前|刚刚|\d{1,2}:\d{2}\s*[·•]\s*20\d{2}|浏览$)/;
const REPLY_TIME_IP_RE = /^(昨天|今天|刚刚|\d{1,2}[-/]\d{1,2}|\d+分钟前|\d+小时前|\d+天前).{0,10}(回复|中国|北京|上海|广东|浙江|江苏|四川|贵州|福建|湖北|山东|广西|江西|陕西|日本|美国|台湾|香港)/;

/**
 * 使用浏览器本地 OCR 增强标注：
 * 1. 精准定位任意颜色的楼中楼昵称（靠冒号结构，通吃 B站/PiliPlus/微博/森空岛/小红书/Reddit）
 * 2. 定位独立的时间/IP属地/浏览量行（如森空岛的「昨天 中国 回复」、微博的「发布于 四川」、X 的「19:28 · 2026年...」）
 */
export async function enhanceWithLocalOcr(sourceCanvas, baseResult, mediaZones, onProgress) {
  const W = sourceCanvas.width;
  const H = sourceCanvas.height;
  const worker = await getOcrWorker(onProgress);
  const { canvas: ocrCanvas, scale } = buildOcrCanvas(sourceCanvas, mediaZones, baseResult.globalBg);

  const { data } = await worker.recognize(ocrCanvas);
  const lines = data?.lines || [];

  const existingCuts = baseResult.annotations.filter(a => a.type === 'cut');
  const bottomCut = existingCuts.find(a => a.layer === 'bottomChrome');
  const bottomLimitY = bottomCut ? bottomCut.y1 : H;

  const isInCut = (y0, y1) => {
    const cy = (y0 + y1) / 2;
    return existingCuts.some(c => cy >= c.y1 - 3 && cy <= c.y2 + 3);
  };
  const isInMedia = (y0, y1) => {
    const cy = (y0 + y1) / 2;
    return mediaZones.some(z => cy >= z.y1 && cy <= z.y2);
  };

  // 保留像素引擎已命中的有效楼中楼蓝框，再由 OCR 补充灰色昵称等漏网项（去重合并，不再互相抹除）
  const merged = [...baseResult.annotations];
  const pad = Math.max(2, Math.floor(W * 0.006));

  const hasOverlappingFill = (y0, y1) =>
    merged.some(
      a => a.type === 'fill' && Math.max(a.y, y0) < Math.min(a.y + a.h, y1)
    );

  for (const line of lines) {
    const rawText = (line.text || '').trim();
    const compact = rawText.replace(/\s+/g, '');
    if (compact.length < 2) continue;

    const x0 = line.bbox.x0 / scale;
    const y0 = line.bbox.y0 / scale;
    const x1 = line.bbox.x1 / scale;
    const y1 = line.bbox.y1 / scale;
    const lh = y1 - y0;

    if (y1 >= bottomLimitY + 2 || y0 < W * 0.08) continue;
    if (isInCut(y0, y1) || isInMedia(y0, y1)) continue;
    if (lh < 6 || lh > W * 0.08) continue;
    if (NAV_EXCLUSION_RE.test(compact)) continue;

    // 1. 识别「楼中楼昵称 : 回复内容」结构（不依赖颜色，灰/蓝/粉/带徽章通吃）
    if (x0 >= W * 0.10 && x0 <= W * 0.30 && /[:：]/.test(compact)) {
      const colonIdx = compact.search(/[:：]/);
      const beforeColon = compact.slice(0, colonIdx);
      const afterColon = compact.slice(colonIdx + 1);

      const isTimestamp = /^\d{1,2}$/.test(beforeColon);
      const isUrl = /^https?$/i.test(beforeColon);
      const isIpLabel = /IP属地|发布于/.test(beforeColon);

      if (
        !isTimestamp &&
        !isUrl &&
        !isIpLabel &&
        beforeColon.length >= 1 &&
        beforeColon.length <= 24 &&
        (afterColon.length >= 1 || x1 > W * 0.32)
      ) {
        const colonX = findColonX(line, scale, W);
        if (colonX > x0 + 8 && !hasOverlappingFill(y0 - pad, y1 + pad)) {
          merged.push({
            id: genId(),
            type: 'fill',
            layer: 'nested',
            label: '楼中楼昵称',
            active: true,
            x: Math.max(0, x0 - pad),
            y: Math.max(0, y0 - pad),
            w: Math.max(12, colonX - x0 + pad),
            h: lh + pad * 2
          });
          continue;
        }
      }
    }

    // 2. 识别评论下方的独立时间/IP行（如森空岛「昨天 中国 回复」「12-27 江苏 回复」）→ 蓝框局部遮挡，保留右侧点赞数
    if (REPLY_TIME_IP_RE.test(compact) && x0 >= W * 0.10 && x0 <= W * 0.30) {
      // 只盖住时间+IP+回复文字宽度，不挡最右侧点赞图标
      const coverRight = Math.min(x1 + pad, W * 0.62);
      merged.push({
        id: genId(),
        type: 'fill',
        layer: 'header',
        label: '时间/IP',
        active: true,
        x: Math.max(0, x0 - pad),
        y: Math.max(0, y0 - pad),
        w: Math.max(20, coverRight - x0 + pad),
        h: lh + pad * 2
      });
      continue;
    }

    // 3. 识别独立整行元信息（如微博「发布于 四川」、X「19:28 · 2026年12月28日 · 961 浏览」）→ 红带整行切除
    if (TIME_META_RE.test(compact) && !/[:：]/.test(compact.replace(/\d{1,2}:\d{2}/g, ''))) {
      merged.push({
        id: genId(),
        type: 'cut',
        layer: 'header',
        label: '时间/IP行',
        active: true,
        y1: Math.max(0, y0 - pad * 2),
        y2: Math.min(bottomLimitY, y1 + pad * 2)
      });
    }
  }

  onProgress?.('OCR 就绪');
  return {
    ...baseResult,
    annotations: merged
  };
}
