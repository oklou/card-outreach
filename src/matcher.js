import { parseMultiValues } from './crm-reader.js';

function getGreetingName(name = '') {
  const clean = String(name || '').trim();
  if (!clean) return 'Partner';
  if (/^[A-Za-z][A-Za-z.'\-\s]+$/.test(clean)) {
    return clean.split(/\s+/)[0];
  }
  return clean;
}

function normalizeProductToken(val = '') {
  return String(val || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .toLowerCase();
}

function escapeHtmlValue(val = '') {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isLikelyHtml(val = '') {
  return /<(?:p|div|br|img|table|span|strong|b|a|ul|li|tr|td|h[1-6])\b[^>]*>/i.test(String(val || ''));
}

export function signatureToHtml(signature = '') {
  const raw = String(signature || '').trim();
  if (!raw) return '';
  if (isLikelyHtml(raw)) return raw;
  return escapeHtmlValue(raw).replace(/\r?\n/g, '<br/>');
}

export function signatureToPlainText(signature = '') {
  const raw = String(signature || '').trim();
  if (!raw) return '';
  if (!isLikelyHtml(raw)) return raw;
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function plainTextBodyToHtml(text = '', rawSignature = '') {
  const cleanText = String(text || '').trim();
  const sigPlain = signatureToPlainText(rawSignature);
  const sigHtml = signatureToHtml(rawSignature);

  // If rawSignature contains HTML (like logo/links) and cleanText ends with sigPlain, upgrade trailing signature block to rich HTML
  let bodyPart = cleanText;
  let appendedSigHtml = '';
  if (sigHtml && sigPlain && cleanText.endsWith(sigPlain)) {
    bodyPart = cleanText.slice(0, cleanText.length - sigPlain.length).trimEnd();
    appendedSigHtml = sigHtml;
  }

  const escaped = escapeHtmlValue(bodyPart)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener" style="color:#0f766e;">$1</a>')
    .replace(/\r?\n/g, '<br/>');

  const sigBlock = appendedSigHtml
    ? `<div class="co-signature-block" style="margin-top:12px;padding-top:10px;border-top:1px dashed #cbd5e1;">${appendedSigHtml}</div>`
    : '';

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.65;color:#0f172a;">${escaped}${sigBlock}</div>`;
}

export function buildTemplateVariables(customer = {}, senderProfile = {}) {
  const name = String(customer.name || '').trim();
  const company = String(customer.company || '').trim();
  const explicitProduct = String(customer.needed_product || '').trim().replace(/^['"]+|['"]+$/g, '');
  const inferredProduct = String(customer.inferred_products || '').trim().replace(/^['"]+|['"]+$/g, '');
  const neededProduct = explicitProduct || inferredProduct;
  const greetingName = getGreetingName(name);
  const rawSig = String(senderProfile.signature || '').trim();

  return {
    name,
    first_name: greetingName,
    greeting_name: greetingName,
    company,
    company_or_team: company || 'your team',
    company_clause: company ? ` from ${company}` : '',
    title: String(customer.title || '').trim(),
    contact_type: String(customer.contact_type || '').trim() || '未分类客户',
    needed_product: neededProduct,
    needed_product_or_line: neededProduct || 'Product Supply & Cooperation',
    needed_product_or_default: neededProduct || 'press-fit piping systems and industrial valves',
    product_interest_sentence: neededProduct
      ? `We noticed your interest in ${neededProduct} and would be glad to support your sourcing requirements. `
      : '',
    ai_hook: String(customer.personalized_hook || '').trim(),
    ai_summary: String(customer.ai_summary || '').trim(),
    market_region: String(customer.market_region || '').trim(),
    customer_role: String(customer.customer_role || '').trim(),
    pain_points: String(customer.pain_points || '').trim(),
    email: String(customer.email || '').trim(),
    phone: String(customer.phone || '').trim(),
    address: String(customer.address || '').trim(),
    website: String(customer.website || '').trim(),
    tags: String(customer.tags || '').trim(),
    notes: String(customer.notes || '').trim(),
    sender_name: String(senderProfile.sender_name || '').trim() || 'Sales Team',
    sender_company: String(senderProfile.sender_company || '').trim() || 'ZEP Tech',
    sender_email: String(senderProfile.sender_email || '').trim(),
    sender_signature: signatureToPlainText(rawSig),
    sender_signature_html: signatureToHtml(rawSig),
    current_year: String(new Date().getFullYear()),
    country_name: String(customer.country_name || '').trim(),
  };
}

export function interpolateText(tpl = '', vars = {}) {
  const rendered = String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
  });
  return rendered
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function interpolateHtml(tpl = '', vars = {}) {
  const rendered = String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (key === 'sender_signature') {
      return vars.sender_signature_html || '';
    }
    if (key === 'sender_signature_html') {
      return vars.sender_signature_html || '';
    }
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return '';
    return escapeHtmlValue(vars[key]).replace(/\r?\n/g, '<br/>');
  });
  return rendered.trim();
}

export function applyIpsAddonOption(body = '', includeIps = true) {
  const text = String(body || '');
  if (includeIps) return text;
  return text
    .replace(/\n*Additionally,\s+(?:if your US projects|should your European projects)[^\n]*Iron Pipe Size[^\n]*\n*/g, '\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function renderTemplate(template, customer, senderProfile = {}, { includeIps = true } = {}) {
  const rawSig = String(senderProfile.signature || '').trim();
  const vars = buildTemplateVariables(customer, senderProfile);
  const subject = interpolateText(template?.subject_template || '', vars);
  const rawBody = interpolateText(template?.body_template || '', vars);
  const body = applyIpsAddonOption(rawBody, includeIps);
  const rawHtmlTpl = String(template?.html_template || '').trim();
  const hasHtmlTemplate = Boolean(rawHtmlTpl);
  let html = '';
  if (hasHtmlTemplate) {
    html = interpolateHtml(rawHtmlTpl, vars);
    if (!includeIps) {
      html = html
        .replace(/<p\b[^>]*>[\s\S]*?Additionally,\s+(?:if your US projects|should your European projects)[\s\S]*?Iron Pipe Size[\s\S]*?<\/p>/gi, '')
        .replace(/Additionally,\s+(?:if your US projects|should your European projects)[^<]*Iron Pipe Size[^<]*(?:<br\s*\/?>)?/gi, '');
    }
  } else {
    html = plainTextBodyToHtml(body, rawSig);
  }
  const hasIpsAddon = /Additionally,\s+(?:if your US projects|should your European projects)[^\n]*Iron Pipe Size/.test(
    rawBody
  );
  return {
    subject,
    body,
    html,
    hasHtmlTemplate,
    hasSignatureHtml: isLikelyHtml(rawSig),
    hasIpsAddon,
    variables: vars,
  };
}

function matchProductKeyword(keyword, customerProducts) {
  const needle = normalizeProductToken(keyword);
  if (!needle) return null;

  for (const prod of customerProducts) {
    const hay = normalizeProductToken(prod);
    if (!hay) continue;
    if (hay === needle) {
      return { product: prod, exact: true };
    }
  }
  const needleIsValve = needle.includes('valve');
  for (const prod of customerProducts) {
    const hay = normalizeProductToken(prod);
    if (!hay) continue;
    // Prevent non-valve keywords (e.g. "316L", "Carbon Steel") from matching valve products
    if (hay.includes('valve') !== needleIsValve) continue;
    if (hay.includes(needle) || needle.includes(hay)) {
      return { product: prod, exact: false };
    }
  }
  return null;
}

function keywordMatchesList(keyword, items) {
  const needle = normalizeProductToken(keyword);
  if (!needle) return false;
  return items.some((item) => {
    const hay = normalizeProductToken(item);
    return hay === needle || hay.includes(needle) || needle.includes(hay);
  });
}

/**
 * Primary matching order:
 * 1. Product category (`needed_product` vs `match_product_keywords`) — exact match beats partial match.
 * 2. Optional customer type (`contact_type` vs `match_contact_type`) — if empty, applies to any customer type.
 * 3. Optional tag keywords (`tags` vs `match_tag_keywords`).
 * 4. Default fallback template (`is_default = 1`).
 */
export function matchTemplateForCustomer(customer = {}, templates = []) {
  const active = templates.filter(
    (t) => t && t.is_active !== 0 && t.is_active !== false && String(t.template_type || 'outreach') === 'outreach'
  );
  if (!active.length) return null;

  const contactType = String(customer.contact_type || '').trim().toLowerCase();
  const explicitProducts = parseMultiValues(customer.needed_product);
  const inferredProducts = parseMultiValues(customer.inferred_products);
  const neededProducts = explicitProducts.length ? explicitProducts : inferredProducts;
  const recommendedCategory = String(customer.recommended_category || '').trim().toLowerCase();
  const tags = parseMultiValues(customer.tags);

  const candidates = [];

  for (const t of active) {
    const ruleProducts = parseMultiValues(t.match_product_keywords);
    const ruleType = String(t.match_contact_type || '').trim();
    const ruleTags = parseMultiValues(t.match_tag_keywords);

    let score = 0;
    const reasons = [];

    if (ruleProducts.length) {
      const matched = [];
      let exactCount = 0;
      let partialCount = 0;
      for (const kw of ruleProducts) {
        const hit = matchProductKeyword(kw, neededProducts);
        if (hit) {
          if (!matched.includes(hit.product)) matched.push(hit.product);
          if (hit.exact) exactCount += 1;
          else partialCount += 1;
        }
      }
      if (matched.length) {
        score += exactCount * 1200 + partialCount * 400 + matched.length * 50;
        reasons.push(
          `${explicitProducts.length ? '产品分类命中' : 'AI分析产品命中'}(${matched.join(', ')})`
        );
      } else if (recommendedCategory && String(t.name || '').toLowerCase().includes(recommendedCategory)) {
        score += 500;
        reasons.push(`AI备注分析推荐(${customer.recommended_category})`);
      } else {
        continue;
      }
    }

    if (ruleType) {
      if (!contactType || contactType !== ruleType.toLowerCase()) {
        continue;
      }
      score += 300;
      reasons.push(`客户类型「${ruleType}」`);
    }

    if (ruleTags.length) {
      const matchedTags = ruleTags.filter((kw) => keywordMatchesList(kw, tags));
      if (!matchedTags.length) continue;
      score += 100 + matchedTags.length * 10;
      reasons.push(`标签命中(${matchedTags.join(', ')})`);
    }

    if (!ruleProducts.length && !ruleType && !ruleTags.length) {
      score += t.is_default ? 20 : 10;
      if (t.is_default) reasons.push('默认兜底模板');
    }

    const finalScore = score * 10000 + (Number(t.priority) || 0);
    candidates.push({
      template: t,
      score: finalScore,
      reason: reasons.join(' + ') || '通用模板',
    });
  }

  if (!candidates.length) {
    const fallback =
      active.find((t) => t.is_default) ||
      active.find((t) => !String(t.match_product_keywords || '').trim() && !String(t.match_contact_type || '').trim());
    if (!fallback) return null;
    return {
      template: fallback,
      score: Number(fallback.priority) || 0,
      reason: '默认兜底模板',
    };
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Number(a.template.id) - Number(b.template.id);
  });

  return candidates[0];
}

export async function polishEmailWithAI({ subject, body, customer, template, aiSettings = {} }) {
  const provider = String(aiSettings.ai_provider || 'none').toLowerCase();
  const apiKey = String(aiSettings.ai_api_key || '').trim();
  if (!apiKey || provider === 'none') {
    throw new Error('尚未配置 AI Provider 或 API Key，请先在设置中配置');
  }

  const prompt = `You are a professional B2B export sales copywriter.
Refine and personalize the following outreach email draft based on the customer's profile while preserving the exact core offer, clear structure, and concise professional tone.
Do NOT invent fake certifications, fake prices, or fake past meetings.
Return strict JSON with two string fields: {"subject": "...", "body": "..."}.

Customer profile:
- Name: ${customer.name || ''}
- Company: ${customer.company || ''}
- Title: ${customer.title || ''}
- Needed Products: ${customer.needed_product || 'N/A'}
- Customer Type: ${customer.contact_type || 'General'}
- Notes: ${customer.notes || ''}
- Template Used: ${template?.name || ''}

Draft Subject:
${subject}

Draft Body:
${body}`;

  let text = '';
  if (provider === 'gemini') {
    const model = aiSettings.ai_model || 'gemini-2.5-flash';
    const base = (aiSettings.ai_base_url || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini API 请求失败 (${res.status}): ${await res.text()}`);
    const data = await res.json();
    text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  } else {
    const model = aiSettings.ai_model || 'gpt-4o-mini';
    const base = (aiSettings.ai_base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI API 请求失败 (${res.status}): ${await res.text()}`);
    const data = await res.json();
    text = data?.choices?.[0]?.message?.content || '';
  }

  const cleaned = text.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  const parsed = JSON.parse(cleaned);
  return {
    subject: String(parsed.subject || subject).trim(),
    body: String(parsed.body || body).trim(),
  };
}
