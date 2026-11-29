function normalizeCharset(charset = 'utf-8') {
  const clean = String(charset || 'utf-8').trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (!clean || clean === 'us-ascii' || clean === 'ascii') return 'utf-8';
  if (clean === 'gb2312' || clean === 'cp936') return 'gbk';
  if (clean === 'iso-8859-1' || clean === 'latin1') return 'latin1';
  return clean;
}

function decodeBuffer(buf, charset = 'utf-8') {
  const norm = normalizeCharset(charset);
  try {
    return new TextDecoder(norm).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export function decodeQuotedPrintableToBuffer(str = '', isQEncoding = false) {
  let cleaned = String(str || '').replace(/=\r?\n/g, '');
  if (isQEncoding) {
    cleaned = cleaned.replace(/_/g, ' ');
  }
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const charBuf = Buffer.from(cleaned[i], 'utf8');
      for (const b of charBuf) bytes.push(b);
    }
  }
  return Buffer.from(bytes);
}

export function decodeRfc2047(input = '') {
  // Collapse linear whitespace between consecutive encoded-words per RFC 2047 Section 6.2
  const collapsed = String(input || '').replace(/(\?=)\s+(=\?)/g, '$1$2');
  return collapsed.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, charset, encoding, text) => {
    try {
      const enc = encoding.toUpperCase();
      const buf =
        enc === 'B'
          ? Buffer.from(text, 'base64')
          : decodeQuotedPrintableToBuffer(text, true);
      return decodeBuffer(buf, charset);
    } catch {
      return text;
    }
  });
}

function parseHeaders(rawHeaderText = '') {
  const unfolded = String(rawHeaderText || '').replace(/\r?\n([ \t]+)/g, ' ');
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!Object.prototype.hasOwnProperty.call(headers, key)) {
      headers[key] = val;
    }
  }
  return headers;
}

function parseParams(headerVal = '') {
  const parts = String(headerVal || '').split(';');
  const main = (parts.shift() || '').trim().toLowerCase();
  const params = {};
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    let v = part.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    params[k] = decodeRfc2047(v);
  }
  return { main, params };
}

function decodeBodyContent(rawBody = '', transferEncoding = '', charset = 'utf-8') {
  const enc = String(transferEncoding || '').trim().toLowerCase();
  if (enc === 'base64') {
    const cleanB64 = String(rawBody || '').replace(/\s+/g, '');
    return {
      buffer: Buffer.from(cleanB64, 'base64'),
      text: decodeBuffer(Buffer.from(cleanB64, 'base64'), charset),
    };
  }
  if (enc === 'quoted-printable') {
    const buf = decodeQuotedPrintableToBuffer(rawBody, false);
    return {
      buffer: buf,
      text: decodeBuffer(buf, charset),
    };
  }
  const buf = Buffer.from(String(rawBody || ''), 'latin1');
  return {
    buffer: buf,
    text: decodeBuffer(buf, charset),
  };
}

export function htmlToPlainText(html = '') {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitHeaderAndBody(rawText = '') {
  const match = /\r?\n\r?\n/.exec(rawText);
  if (!match) {
    return { rawHeaders: rawText, rawBody: '' };
  }
  return {
    rawHeaders: rawText.slice(0, match.index),
    rawBody: rawText.slice(match.index + match[0].length),
  };
}

export function sanitizeEmailHtml(html = '') {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/href\s*=\s*(["'])\s*javascript:[\s\S]*?\1/gi, 'href="#"')
    .trim();
}

export function extractHtmlBodyContent(html = '') {
  const clean = sanitizeEmailHtml(html);
  if (!clean) return '';
  const styleMatches = clean.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || [];
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(clean);
  if (!bodyMatch) return clean;
  const styles = styleMatches.join('\n');
  const inner = bodyMatch[1].trim();
  return styles ? `${styles}\n${inner}` : inner;
}

function extensionFromMime(mimeType = '') {
  const map = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'application/pdf': '.pdf',
  };
  return map[String(mimeType || '').toLowerCase()] || '';
}

function walkEntity(rawEntityText, collector) {
  const { rawHeaders, rawBody } = splitHeaderAndBody(rawEntityText);
  const headers = parseHeaders(rawHeaders);
  const ct = parseParams(headers['content-type'] || 'text/plain; charset=utf-8');
  const cd = parseParams(headers['content-disposition'] || '');
  const transferEncoding = headers['content-transfer-encoding'] || '';
  const charset = ct.params.charset || 'utf-8';
  const rawCid = String(headers['content-id'] || '').trim();
  const contentId = rawCid.replace(/^<|>$/g, '').trim();

  if (ct.main.startsWith('multipart/') && ct.params.boundary) {
    const boundary = ct.params.boundary;
    const escaped = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = rawBody.split(new RegExp(`--${escaped}(?:--)?\\r?\\n?`));
    // First element is preamble before first --boundary; last may be epilogue after --boundary--
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      if (!part || !part.trim()) continue;
      if (part.trim().startsWith('--')) continue;
      walkEntity(part.replace(/\r?\n$/, ''), collector);
    }
    return;
  }

  let filename = cd.params.filename || ct.params.name || '';
  const isImage = ct.main.startsWith('image/');
  const isInline = cd.main === 'inline' || Boolean(contentId);
  const isAttachment =
    cd.main === 'attachment' ||
    Boolean(contentId) ||
    (isImage && ct.main !== 'text/plain' && ct.main !== 'text/html') ||
    (Boolean(filename) && ct.main !== 'text/plain' && ct.main !== 'text/html');
  const decoded = decodeBodyContent(rawBody, transferEncoding, charset);

  if (isAttachment && (filename || contentId || isImage)) {
    if (!filename) {
      const ext = extensionFromMime(ct.main);
      const baseCid = contentId ? contentId.split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '_') : `inline_${collector.attachments.length + 1}`;
      filename = `${baseCid}${ext || '.bin'}`;
    }
    collector.attachments.push({
      filename,
      mimeType: ct.main || 'application/octet-stream',
      buffer: decoded.buffer,
      size: decoded.buffer.length,
      contentId,
      isInline: isInline || isImage,
    });
    return;
  }

  if (ct.main === 'text/plain' || !ct.main) {
    collector.textParts.push(decoded.text.trim());
  } else if (ct.main === 'text/html') {
    collector.htmlParts.push(decoded.text.trim());
  }
}

export function parseEmlBuffer(buffer, originalFilename = '') {
  const rawString = Buffer.isBuffer(buffer) ? buffer.toString('latin1') : Buffer.from(String(buffer || ''), 'utf8').toString('latin1');
  const { rawHeaders } = splitHeaderAndBody(rawString);
  const headers = parseHeaders(rawHeaders);

  const collector = {
    textParts: [],
    htmlParts: [],
    attachments: [],
  };

  walkEntity(rawString, collector);

  const subject = decodeRfc2047(headers.subject || '').trim();
  const from = decodeRfc2047(headers.from || '').trim();
  const to = decodeRfc2047(headers.to || '').trim();
  const date = String(headers.date || '').trim();

  const plainBody = collector.textParts.filter(Boolean).join('\n\n').trim();
  const rawHtmlBody = collector.htmlParts.filter(Boolean).join('\n\n').trim();
  const htmlBody = rawHtmlBody ? extractHtmlBodyContent(rawHtmlBody) : '';
  const body = plainBody || (htmlBody ? htmlToPlainText(htmlBody) : '');

  const fallbackName = String(originalFilename || '')
    .replace(/\.eml$/i, '')
    .trim();
  const suggestedName = subject || fallbackName || '导入的 EML 模板';

  return {
    subject,
    body,
    htmlBody,
    hasHtml: Boolean(htmlBody),
    hasHtmlFallback: !plainBody && Boolean(htmlBody),
    suggestedName,
    from,
    to,
    date,
    attachments: collector.attachments,
  };
}
