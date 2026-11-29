import fs from 'node:fs';

const dimensionCache = new Map();

function readPngDimensions(buf) {
  if (buf.length < 24) return null;
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width@16, height@20
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) return null;
  return { width, height };
}

function readGifDimensions(buf) {
  if (buf.length < 10) return null;
  const sig = buf.slice(0, 6).toString('ascii');
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (!width || !height) return null;
  return { width, height };
}

function readBmpDimensions(buf) {
  if (buf.length < 26) return null;
  if (buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  const width = Math.abs(buf.readInt32LE(18));
  const height = Math.abs(buf.readInt32LE(22));
  if (!width || !height) return null;
  return { width, height };
}

function readJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    while (offset < buf.length && buf[offset] !== 0xff) offset += 1;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset];
    offset += 1;
    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7 && offset + 7 <= buf.length) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width > 0 && height > 0) return { width, height };
    }
    offset += segLen;
  }
  return null;
}

function readWebpDimensions(buf) {
  if (buf.length < 30) return null;
  if (buf.slice(0, 4).toString('ascii') !== 'RIFF' || buf.slice(8, 12).toString('ascii') !== 'WEBP') {
    return null;
  }
  const chunk = buf.slice(12, 16).toString('ascii');
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return width && height ? { width, height } : null;
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return width && height ? { width, height } : null;
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width && height ? { width, height } : null;
  }
  return null;
}

function readSvgDimensions(buf) {
  const head = buf.slice(0, Math.min(buf.length, 4096)).toString('utf8');
  if (!/<svg\b/i.test(head)) return null;
  const tagMatch = /<svg\b([^>]*)>/i.exec(head);
  if (!tagMatch) return null;
  const attrs = tagMatch[1];
  const wMatch = /\bwidth\s*=\s*["']\s*(\d+(?:\.\d+)?)(?:px)?\s*["']/i.exec(attrs);
  const hMatch = /\bheight\s*=\s*["']\s*(\d+(?:\.\d+)?)(?:px)?\s*["']/i.exec(attrs);
  if (wMatch && hMatch) {
    const width = Math.round(Number(wMatch[1]));
    const height = Math.round(Number(hMatch[1]));
    if (width > 0 && height > 0) return { width, height };
  }
  const vbMatch = /\bviewBox\s*=\s*["'][^"']*?(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*["']/i.exec(attrs);
  if (vbMatch) {
    const width = Math.round(Number(vbMatch[3]));
    const height = Math.round(Number(vbMatch[4]));
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}

export function getImageDimensionsFromBuffer(buf) {
  if (!buf || !Buffer.isBuffer(buf) || buf.length < 10) return null;
  return (
    readPngDimensions(buf) ||
    readJpegDimensions(buf) ||
    readGifDimensions(buf) ||
    readWebpDimensions(buf) ||
    readBmpDimensions(buf) ||
    readSvgDimensions(buf) ||
    null
  );
}

export function getImageDimensionsFromFile(filePath) {
  if (!filePath) return null;
  try {
    const stat = fs.statSync(filePath);
    const cacheKey = `${filePath}:${stat.mtimeMs}:${stat.size}`;
    if (dimensionCache.has(cacheKey)) {
      return dimensionCache.get(cacheKey);
    }
    const readBytes = Math.min(stat.size, 262144);
    const fd = fs.openSync(filePath, 'r');
    let dims = null;
    try {
      const buf = Buffer.allocUnsafe(readBytes);
      const bytesRead = fs.readSync(fd, buf, 0, readBytes, 0);
      dims = getImageDimensionsFromBuffer(buf.subarray(0, bytesRead));
    } finally {
      fs.closeSync(fd);
    }
    if (dimensionCache.size > 500) dimensionCache.clear();
    dimensionCache.set(cacheKey, dims);
    return dims;
  } catch {
    return null;
  }
}

function parseStyleMap(styleText = '') {
  const map = new Map();
  for (const part of String(styleText || '').split(';')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key && val) map.set(key, val);
  }
  return map;
}

function serializeStyleMap(map) {
  const entries = [];
  for (const [k, v] of map.entries()) {
    if (k && v) entries.push(`${k}:${v}`);
  }
  return entries.join(';');
}

function parsePxNumber(val = '') {
  const m = /^(\d+(?:\.\d+)?)\s*(?:px)?$/i.exec(String(val || '').trim());
  if (!m) return null;
  const n = Math.round(Number(m[1]));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Compute concrete pixel width/height and rewrite <img> tags so preview and email clients
 * (including Outlook desktop which ignores CSS max-width) render exact matching dimensions.
 */
export function normalizeEmailImagesHtml(html = '', { resolveAttachment, defaultBodyMaxWidth = 560 } = {}) {
  if (!html) return '';
  return String(html).replace(/<img\b([^>]*)>/gi, (fullTag, rawAttrs) => {
    const attrs = String(rawAttrs || '');
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const src = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '').trim() : '';
    const att = typeof resolveAttachment === 'function' ? resolveAttachment(src) : null;
    const natW = Number(att?.natural_width || 0) || null;
    const natH = Number(att?.natural_height || 0) || null;

    const styleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const styleMap = parseStyleMap(styleMatch ? (styleMatch[1] ?? styleMatch[2] ?? '') : '');

    // Respect explicit percentage widths (e.g. width:100%) on responsive tables/banners
    const rawCssW = String(styleMap.get('width') || '').trim();
    if (rawCssW.endsWith('%')) return fullTag;

    // Ignore percentage/auto widths when detecting fixed pixel constraints
    const attrWMatch = /\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)'|(\d+))/i.exec(attrs);
    const attrW = attrWMatch ? parsePxNumber(attrWMatch[1] ?? attrWMatch[2] ?? attrWMatch[3]) : null;
    const cssW = parsePxNumber(styleMap.get('width'));
    const cssMaxW = parsePxNumber(styleMap.get('max-width'));

    let targetW = null;
    if (cssW) {
      targetW = cssMaxW ? Math.min(cssW, cssMaxW) : cssW;
    } else if (attrW) {
      targetW = cssMaxW ? Math.min(attrW, cssMaxW) : attrW;
    } else if (cssMaxW) {
      targetW = natW ? Math.min(natW, cssMaxW) : cssMaxW;
    } else if (natW) {
      targetW = natW > defaultBodyMaxWidth ? defaultBodyMaxWidth : natW;
    }

    if (!targetW) return fullTag;

    const targetH = natW && natH ? Math.max(1, Math.round((natH * targetW) / natW)) : null;

    styleMap.set('width', `${targetW}px`);
    styleMap.set('max-width', '100%');
    styleMap.set('height', 'auto');
    if (styleMap.get('max-height')) {
      styleMap.delete('max-height');
    }

    let cleanAttrs = attrs
      .replace(/\s*\/\s*$/, '')
      .replace(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .trim();

    const sizeAttrs = targetH ? `width="${targetW}" height="${targetH}"` : `width="${targetW}"`;
    const styleAttr = `style="${serializeStyleMap(styleMap)};"`;
    const parts = [cleanAttrs, sizeAttrs, styleAttr].filter(Boolean);
    return `<img ${parts.join(' ')} />`;
  });
}

export function buildNormalizedImageTag({
  src,
  alt = 'image',
  naturalWidth = null,
  naturalHeight = null,
  maxWidth = 560,
  extraStyle = 'border-radius:4px;',
}) {
  const natW = Number(naturalWidth || 0) || null;
  const natH = Number(naturalHeight || 0) || null;
  const targetW = natW ? Math.min(natW, maxWidth) : maxWidth;
  const targetH = natW && natH ? Math.max(1, Math.round((natH * targetW) / natW)) : null;
  const safeAlt = String(alt || 'image').replace(/"/g, '&quot;');
  const sizeAttrs = targetH ? `width="${targetW}" height="${targetH}"` : `width="${targetW}"`;
  return `<img src="${src}" alt="${safeAlt}" ${sizeAttrs} style="width:${targetW}px;max-width:100%;height:auto;${extraStyle}" />`;
}
