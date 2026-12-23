import { parseMultiValues } from './crm-reader.js';

export const LLM_PRESETS = {
  gemini: {
    label: 'Google Gemini',
    provider: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-flash',
  },
  openai: {
    label: 'OpenAI (GPT-4o mini)',
    provider: 'openai',
    base_url: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  deepseek: {
    label: 'DeepSeek (深度求索)',
    provider: 'openai',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  qwen: {
    label: '通义千问 (DashScope)',
    provider: 'openai',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
  },
  moonshot: {
    label: 'Moonshot Kimi',
    provider: 'openai',
    base_url: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
  },
};

const KNOWN_PRODUCTS = [
  'IPS GAS',
  'IPS Water',
  'IPS FKM',
  'IPS 316L',
  'IPS 304',
  '316L',
  '304',
  'Carbon Steel',
  'Copper US',
  'Copper M EU',
  'Copper V EU',
  'Copper Nickel',
  'IPS Valve',
  'IPS Valve 316L',
  '316L Valve',
  'Carbon Steel Valve',
  'Brass Valve',
];

function inferRegionFromText(text = '') {
  const t = text.toLowerCase();
  const hasUs =
    /\b(us|usa|united states|tx|ca|ny|fl|il|oh|pa|houston|dallas|chicago|texas|california|asme|astm|upc|nsf)\b/i.test(
      text
    ) || t.includes('copper us');
  const hasEu =
    /\b(eu|europe|germany|deutschland|france|italy|spain|netherlands|poland|uk|britain|en\s*10312|dvgw|wras|din|m-profile|v-profile)\b/i.test(
      text
    ) ||
    /\.(de|fr|it|es|nl|eu|co\.uk|pl|be|at|ch)\b/i.test(t) ||
    t.includes('copper m eu') ||
    t.includes('copper v eu');

  if (hasUs && hasEu) return 'US & EU';
  if (hasUs) return 'US';
  if (hasEu) return 'EU';
  return 'Global';
}

function inferProductsFromText(customer) {
  const existing = parseMultiValues(customer.needed_product).map((p) => p.replace(/^['"]+|['"]+$/g, ''));
  if (existing.length) return existing;

  const hay = `${customer.notes || ''} ${customer.raw_ocr_text || ''} ${customer.tags || ''}`.toLowerCase();
  const found = [];
  for (const prod of KNOWN_PRODUCTS) {
    if (hay.includes(prod.toLowerCase())) {
      found.push(prod);
    }
  }
  if (!found.length) {
    if (/\bvalve(s)?\b|阀门|球阀/.test(hay)) found.push('IPS Valve');
    if (/\bgas\b|燃气/.test(hay)) found.push('IPS GAS');
    if (/\bwater\b|plumbing|给排水/.test(hay)) found.push('IPS Water');
    if (/\bcopper\b|铜管/.test(hay)) {
      const region = inferRegionFromText(hay);
      found.push(region === 'EU' ? 'Copper M EU' : 'Copper US');
    }
    if (/\bcarbon steel\b|碳钢/.test(hay)) found.push('Carbon Steel');
  }
  return [...new Set(found)];
}

export function analyzeCustomerLocally(customer = {}) {
  const combined = `${customer.title || ''}\n${customer.notes || ''}\n${customer.raw_ocr_text || ''}\n${customer.address || ''}\n${customer.website || ''}\n${customer.tags || ''}`;
  const marketRegion = inferRegionFromText(`${combined} ${customer.needed_product || ''}`);
  const inferredProducts = inferProductsFromText(customer);
  const lower = combined.toLowerCase();

  let customerRole = 'Potential Buyer';
  if (/representative|sales rep|agent|代理|代表/.test(lower)) customerRole = 'Sales Representative / Agency';
  else if (/distributor|wholesaler|wholesale|supply|经销|批发/.test(lower)) customerRole = 'Distributor / Wholesaler';
  else if (/contractor|installer|mechanical|plumbing|engineering|工程|安装/.test(lower)) customerRole = 'Contractor / Engineering';
  else if (/director|vp|owner|president|ceo|founder|manager|purchasing|procurement/.test(lower)) {
    customerRole = customer.title || 'Decision Maker / Procurement';
  }

  let intentLevel = 'B';
  if (/urgent|quote|rfq|price|sample|trial|container|immediate|报价|急|样品|下单|需求/.test(lower) || inferredProducts.length > 0) {
    intentLevel = 'A';
  } else if (!String(customer.notes || '').trim() && !inferredProducts.length) {
    intentLevel = 'C';
  }

  let recommendedCategory = '默认通用开发信';
  if (String(customer.contact_type || '').includes('Zpress')) {
    recommendedCategory = 'Zpress冲浪板客户';
  } else if (inferredProducts.some((p) => p.toLowerCase().includes('valve'))) {
    recommendedCategory = '阀门产品开发信';
  } else if (inferredProducts.some((p) => p.toUpperCase().startsWith('IPS '))) {
    recommendedCategory = 'IPS 产品开发信';
  } else if (inferredProducts.includes('Copper US')) {
    recommendedCategory = 'US 产品开发信';
  } else if (
    inferredProducts.some((p) => ['316L', '304', 'Carbon Steel', 'Copper M EU', 'Copper V EU', 'Copper Nickel'].includes(p))
  ) {
    recommendedCategory = 'EU 产品开发信';
  } else if (marketRegion === 'US') {
    recommendedCategory = 'US 产品开发信';
  } else if (marketRegion === 'EU') {
    recommendedCategory = 'EU 产品开发信';
  }

  const notesClean = String(customer.notes || '').trim();
  const painPoints = notesClean
    ? notesClean.slice(0, 200)
    : `从名片/地址识别为 ${marketRegion} 市场 ${customerRole}${inferredProducts.length ? `，潜在需求：${inferredProducts.join(', ')}` : '，暂未填写详细备注'}`;

  const includeIpsAddon = recommendedCategory === 'US 产品开发信' || recommendedCategory === 'EU 产品开发信';

  const companyPart = customer.company ? ` at ${customer.company}` : '';
  const hook = notesClean
    ? `Following up on our notes regarding your focus${companyPart}, we prepared tailored product specifications and pricing aligned with your ${marketRegion} market requirements.`
    : `Given ${customer.company || 'your team'}'s presence in the ${marketRegion} market as a ${customerRole}, we would love to introduce our factory-direct piping and valve supply.`;

  const aiSummary = `[规则引擎] 区域：${marketRegion} | 角色：${customerRole} | 意向：${intentLevel}级${
    inferredProducts.length ? ` | 识别产品：${inferredProducts.join(', ')}` : ''
  }。建议采用「${recommendedCategory}」。`;

  return {
    analysis_engine: 'local_rule',
    analysis_model: 'rule-v1',
    market_region: marketRegion,
    customer_role: customerRole,
    inferred_products: inferredProducts.join(', '),
    pain_points: painPoints,
    intent_level: intentLevel,
    recommended_category: recommendedCategory,
    include_ips_addon: includeIpsAddon,
    ai_summary: aiSummary,
    personalized_hook: hook,
    raw: { source: 'local_rule' },
  };
}

export async function callLlmJson(prompt, aiSettings = {}, { temperature = 0.3 } = {}) {
  const provider = String(aiSettings.ai_provider || 'none').toLowerCase();
  const apiKey = String(aiSettings.ai_api_key || '').trim();
  if (!apiKey || provider === 'none') {
    throw new Error('尚未配置大模型 AI Provider 或 API Key');
  }

  let text = '';
  let modelUsed = '';

  if (provider === 'gemini') {
    modelUsed = aiSettings.ai_model || 'gemini-2.5-flash';
    const base = (aiSettings.ai_base_url || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
    const url = `${base}/v1beta/models/${encodeURIComponent(modelUsed)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature },
      }),
    });
    if (!res.ok) throw new Error(`Gemini API 请求失败 (${res.status}): ${await res.text()}`);
    const data = await res.json();
    text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  } else {
    modelUsed = aiSettings.ai_model || 'gpt-4o-mini';
    const base = (aiSettings.ai_base_url || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: modelUsed,
        temperature,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`大模型 API 请求失败 (${res.status}): ${await res.text()}`);
    const data = await res.json();
    text = data?.choices?.[0]?.message?.content || '';
  }

  const cleaned = text.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  return { parsed: JSON.parse(cleaned), modelUsed };
}

export async function analyzeCustomerWithLLM(
  customer = {},
  aiSettings = {},
  { allowFallback = true, socialCandidates = [] } = {}
) {
  const provider = String(aiSettings.ai_provider || 'none').toLowerCase();
  const apiKey = String(aiSettings.ai_api_key || '').trim();

  if (!apiKey || provider === 'none') {
    if (!allowFallback) {
      throw new Error('尚未配置大模型 AI Provider 或 API Key');
    }
    return analyzeCustomerLocally(customer);
  }

  const candidateText =
    Array.isArray(socialCandidates) && socialCandidates.length
      ? `\nDiscovered Candidate Social Media Links (verify which URLs genuinely belong to this person or company):\n${socialCandidates
          .slice(0, 12)
          .map((c) => `- [${c.platform || c.label || 'social'}] ${c.url} (source: ${c.source || 'web'})`)
          .join('\n')}\n`
      : '';

  const prompt = `You are a senior B2B foreign trade customer analyst for a press-fit piping and industrial valve manufacturer (plus Zpress surfboards).
Analyze the following CRM customer record (especially the notes and OCR business card text) and return STRICT JSON only.

Product system classification rules:
- US 产品开发信: Copper US (US standard copper press fittings)
- EU 产品开发信: 316L, 304, Carbon Steel, Copper M EU, Copper V EU, Copper Nickel
- IPS 产品开发信 (US & EU universal): IPS GAS, IPS Water, IPS FKM, IPS 316L, IPS 304, IPS Valve, IPS Valve 316L
- 阀门产品开发信: IPS Valve, IPS Valve 316L, 316L Valve, Carbon Steel Valve, Brass Valve
- Zpress冲浪板客户: Zpress surfboards & water sports

Customer Record:
- Name: ${customer.name || ''}
- Company: ${customer.company || ''}
- Title: ${customer.title || ''}
- Contact Type: ${customer.contact_type || ''}
- Needed Product (CRM): ${customer.needed_product || ''}
- Email: ${customer.email || ''}
- Phone: ${customer.phone || ''}
- Website: ${customer.website || ''}
- Address: ${customer.address || ''}
- Tags: ${customer.tags || ''}
- Notes: ${customer.notes || ''}
- Raw Business Card OCR Text: ${customer.raw_ocr_text || ''}${candidateText}

Return a single JSON object with these exact keys:
{
  "market_region": "US" | "EU" | "US & EU" | "Global",
  "customer_role": "short role string e.g. Sales Representative / Distributor / Contractor / OEM",
  "inferred_products": ["array of matched product names from the list above, or empty if unknown"],
  "pain_points": "concise Chinese summary (1-2 sentences) of customer needs, market background, or key takeaways from notes",
  "intent_level": "A" | "B" | "C",
  "recommended_category": "US 产品开发信" | "EU 产品开发信" | "IPS 产品开发信" | "阀门产品开发信" | "Zpress冲浪板客户" | "默认通用开发信",
  "include_ips_addon": true | false,
  "ai_summary": "concise Chinese executive summary (1-2 sentences) explaining why this template & outreach angle fit",
  "personalized_hook": "1-2 natural English sentences for the opening/body of an outreach email referencing the customer's company, role, region, or notes without fabricating facts",
  "verified_social_urls": ["subset of discovered candidate URLs above that best match this customer or their company, or empty array"]
}`;

  const { parsed, modelUsed } = await callLlmJson(prompt, aiSettings, { temperature: 0.3 });
  const inferredList = Array.isArray(parsed.inferred_products)
    ? parsed.inferred_products.map((x) => String(x).trim()).filter(Boolean)
    : parseMultiValues(parsed.inferred_products || '');

  const intentRaw = String(parsed.intent_level || 'B').trim().toUpperCase();
  const intentLevel = ['A', 'B', 'C'].includes(intentRaw) ? intentRaw : 'B';
  const verifiedSocialUrls = Array.isArray(parsed.verified_social_urls)
    ? parsed.verified_social_urls.map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//i.test(u))
    : [];

  return {
    analysis_engine: 'llm',
    analysis_model: modelUsed,
    market_region: String(parsed.market_region || 'Global').trim(),
    customer_role: String(parsed.customer_role || 'Buyer').trim(),
    inferred_products: inferredList.join(', '),
    pain_points: String(parsed.pain_points || '').trim(),
    intent_level: intentLevel,
    recommended_category: String(parsed.recommended_category || '默认通用开发信').trim(),
    include_ips_addon: parsed.include_ips_addon !== false,
    ai_summary: String(parsed.ai_summary || '').trim(),
    personalized_hook: String(parsed.personalized_hook || '').trim(),
    verified_social_urls: verifiedSocialUrls,
    raw: parsed,
  };
}

export function classifyInboundReplyLocally({
  fromEmail = '',
  subject = '',
  bodyText = '',
  followup = null,
  defaultOooDeferDays = 5,
} = {}) {
  const from = String(fromEmail || '').toLowerCase();
  const subj = String(subject || '').toLowerCase();
  const body = String(bodyText || '').toLowerCase();
  const combined = `${from}\n${subj}\n${body}`;

  const isBounce =
    /(mailer-daemon|postmaster@|noreply-dmarc|mail delivery subsystem)/i.test(from) ||
    /(undeliverable|delivery status notification|mail delivery failed|returned mail|delivery failure|message not delivered|address not found|user unknown|mailbox unavailable|550 5\.1\.1|550-|permanent error|退信|无法投递|投递失败)/i.test(
      `${subj}\n${body.slice(0, 1200)}`
    );

  if (isBounce) {
    return {
      intent: 'bounce',
      confidence: 0.96,
      reason: '规则识别为系统退信 / Undeliverable',
      summary: String(subject || bodyText || 'Undeliverable').slice(0, 200),
      bounceReason: String(subject || '系统退信 Undeliverable').trim(),
      deferDays: 0,
      engine: 'local_rule',
    };
  }

  const isOoo =
    /(out of office|automatic reply|auto-reply|autoreply|out-of-office|on vacation|on annual leave|away from the office|limited access to email|maternity leave|休假|外出|自动回复)/i.test(
      `${subj}\n${body.slice(0, 1200)}`
    );

  if (isOoo) {
    return {
      intent: 'out_of_office',
      confidence: 0.92,
      reason: '规则识别为休假自动回复 (Out of Office)',
      summary: String(subject || bodyText || 'Out of Office 自动回复').slice(0, 200),
      bounceReason: '',
      deferDays: Math.max(1, Number(defaultOooDeferDays) || 5),
      engine: 'local_rule',
    };
  }

  if (followup) {
    return {
      intent: 'human_reply',
      confidence: 0.85,
      reason: '客户来信/回邮线程匹配，规则判定为真人回复',
      summary: String(bodyText || subject || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      bounceReason: '',
      deferDays: 0,
      engine: 'local_rule',
    };
  }

  return {
    intent: 'unrelated',
    confidence: 0.7,
    reason: '未匹配到待跟进客户，视为无关来信',
    summary: '',
    bounceReason: '',
    deferDays: 0,
    engine: 'local_rule',
  };
}

export async function classifyInboundReplyWithAI(
  { fromEmail = '', subject = '', bodyText = '', followup = null, aiSettings = {}, defaultOooDeferDays = 5 } = {},
  { allowFallback = true } = {}
) {
  const provider = String(aiSettings.ai_provider || 'none').toLowerCase();
  const apiKey = String(aiSettings.ai_api_key || '').trim();

  if (!apiKey || provider === 'none') {
    return classifyInboundReplyLocally({ fromEmail, subject, bodyText, followup, defaultOooDeferDays });
  }

  const prompt = `You are an email triage classifier for a B2B sales outreach system.
Classify the incoming email into EXACTLY ONE of:
- "out_of_office": vacation auto-reply / Out of Office / away message
- "bounce": Undeliverable / Mail Delivery Subsystem / DSN bounce failure
- "human_reply": a real person replying (interested, asking a question, declining, forwarding, etc.)
- "unrelated": spam, newsletter, or not related to the tracked outreach thread

Tracked Customer Context:
- Customer Name: ${followup?.customer_name || ''}
- Company: ${followup?.customer_company || ''}
- Tracked Email: ${followup?.customer_email || ''}
- Original Outreach Subject: ${followup?.original_subject || ''}

Incoming Email:
- From: ${fromEmail}
- Subject: ${subject}
- Body (excerpt): ${String(bodyText || '').slice(0, 1800)}

Return STRICT JSON only:
{
  "intent": "human_reply" | "out_of_office" | "bounce" | "unrelated",
  "confidence": 0.0 to 1.0,
  "reason": "1 concise Chinese sentence explaining why",
  "summary": "1 concise Chinese summary of what the reply says",
  "defer_days": integer days to postpone follow-up if out_of_office (default ${defaultOooDeferDays}),
  "bounce_reason": "short bounce reason if intent is bounce, else empty string"
}`;

  try {
    const { parsed, modelUsed } = await callLlmJson(prompt, aiSettings, { temperature: 0.1 });
    const valid = ['human_reply', 'out_of_office', 'bounce', 'unrelated'];
    const intent = valid.includes(parsed.intent) ? parsed.intent : 'unrelated';
    return {
      intent,
      confidence: Number(parsed.confidence || 0.85),
      reason: String(parsed.reason || `LLM (${modelUsed}) 分类判定`).trim(),
      summary: String(parsed.summary || subject || '').trim(),
      deferDays: Math.max(1, Number(parsed.defer_days) || defaultOooDeferDays),
      bounceReason: String(parsed.bounce_reason || '').trim(),
      engine: `llm:${modelUsed}`,
    };
  } catch (err) {
    if (!allowFallback) throw err;
    return classifyInboundReplyLocally({ fromEmail, subject, bodyText, followup, defaultOooDeferDays });
  }
}

export async function generateFollowupWithAI({
  customer = {},
  followup = {},
  roundNum = 1,
  step = {},
  senderProfile = {},
  aiSettings = {},
  allowFallback = true,
} = {}) {
  const provider = String(aiSettings.ai_provider || 'none').toLowerCase();
  const apiKey = String(aiSettings.ai_api_key || '').trim();
  const senderName = String(senderProfile.sender_name || followup.sender_name || 'Sales Team').trim();
  const senderCompany = String(senderProfile.sender_company || 'ZEP Tech').trim();

  if (!apiKey || provider === 'none') {
    if (!allowFallback) throw new Error('尚未配置大模型 AI Provider 或 API Key');
    return null;
  }

  const prompt = `You are an experienced B2B foreign trade sales representative writing Follow-up #${roundNum} in an existing email thread.
Write a short, polite, natural English follow-up message based strictly on the original email below.
Rules:
- Keep it concise (50 to 95 words).
- Naturally reference the original outreach offer/products without repeating the full email verbatim.
- Sound human and helpful (never pushy, never invent prices, certifications, or fake prior calls).
- End with a soft call-to-action and clean sign-off (${senderName}, ${senderCompany}).
- Do NOT include quoted previous email lines (the system appends thread headers/quote separately if configured).

Customer Info:
- Name: ${customer.name || followup.customer_name || ''}
- Company: ${customer.company || followup.customer_company || ''}
- Needed Products: ${customer.needed_product || customer.inferred_products || ''}
- Market Region: ${customer.market_region || ''}

Follow-up Round: ${roundNum} (${step.name || ''})
Original Email Subject: ${followup.original_subject || ''}
Original Email Body:
${String(followup.original_body || '').slice(0, 2200)}

Return STRICT JSON only:
{
  "body": "natural plain-text follow-up email body"
}`;

  try {
    const { parsed, modelUsed } = await callLlmJson(prompt, aiSettings, { temperature: 0.45 });
    const body = String(parsed.body || '').trim();
    if (!body) return null;
    return { body, modelUsed };
  } catch (err) {
    if (!allowFallback) throw err;
    return null;
  }
}
