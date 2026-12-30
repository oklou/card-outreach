const state = {
  user: null,
  users: [],
  resetPwdUserId: null,
  confirmDeleteUserId: null,
  meta: null,
  analysisItems: [],
  customers: [],
  templates: [],
  senders: [],
  ccContacts: [],
  attachments: [],
  logs: [],
  selectedIds: new Set(),
  anSelectedIds: new Set(),
  activeComposeCustomer: null,
  activeComposeHook: '',
  activeComposeSenderSig: '',
  activeTemplateId: null,
  activeSenderId: null,
  activeBatchId: null,
  pendingEmlFile: null,
  tplPreviewTimer: null,
  crmEventSource: null,
  lastCrmSignature: '',
  lastSyncCheckAt: 0,
  syncRefreshTimer: null,
  eventsBound: false,
  holidayOverview: null,
  activeCampaignType: 'holiday',
  campaigns: {
    holiday: { activeTplId: null, regionFilter: 'ALL', countryFilter: 'ALL', selectedIds: new Set(), batchId: null },
    event: { activeTplId: null, regionFilter: 'ALL', countryFilter: 'ALL', selectedIds: new Set(), batchId: null },
  },
  holidayPreviewTimer: null,
  activeSocialCustomerId: null,
  activeMapCustomerId: null,
  mapItems: [],
  mapStats: null,
  mapTileProvider: 'arcgis',
  worldMap: null,
  worldMapTileLayer: null,
  worldMapMarkersLayer: null,
  worldMapMarkersById: new Map(),
  singleMap: null,
  singleMapTileLayer: null,
  singleMapMarker: null,
  singleMapPickMode: false,
  tileErrorToastShown: false,
  facets: { countries: [], companies: [], websites: [], creators: [], dates: [] },
};

function isImageMime(mime = '', filename = '') {
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(String(filename || ''));
}

function isLikelyHtmlSnippet(val = '') {
  return /<(?:p|div|br|img|table|span|strong|b|a|ul|li|tr|td|h[1-6])\b[^>]*>/i.test(String(val || ''));
}

function sanitizeClientPreviewHtml(html = '') {
  return String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function signatureToPreviewHtml(rawSig = '') {
  const sig = String(rawSig || '').trim();
  if (!sig) return '<span class="muted small">（未设置签名）</span>';
  if (isLikelyHtmlSnippet(sig)) return sanitizeClientPreviewHtml(sig);
  return escapeHtml(sig).replace(/\r?\n/g, '<br/>');
}

function plainTextToHtmlSnippet(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return '<p style="color:#64748b;">（暂无正文内容）</p>';
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:14px;line-height:1.65;color:#0f172a;">${escapeHtml(clean)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener" style="color:#0f766e;">$1</a>')
    .replace(/\r?\n/g, '<br/>')}</div>`;
}

function wrapEmailPreviewDoc(innerHtml = '') {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#fff;}body{padding:16px 18px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",Arial,sans-serif;font-size:14px;line-height:1.65;color:#0f172a;word-break:break-word;}.co-email-stage{min-width:600px;max-width:680px;margin:0 auto;}img{max-width:100%;height:auto;border-radius:4px;}a{color:#0f766e;}table{max-width:100%;border-collapse:collapse;}p{margin:0 0 10px;}</style></head><body><div class="co-email-stage">${innerHtml || '<p style="color:#94a3b8;">（暂无预览内容）</p>'}</div></body></html>`;
}

function buildClientImgTagHtml(att, maxWidth = 520, extraStyle = 'border-radius:6px;') {
  const natW = Number(att?.natural_width || 0) || null;
  const natH = Number(att?.natural_height || 0) || null;
  const targetW = natW ? Math.min(natW, maxWidth) : maxWidth;
  const targetH = natW && natH ? Math.max(1, Math.round((natH * targetW) / natW)) : null;
  const sizeAttrs = targetH ? `width="${targetW}" height="${targetH}"` : `width="${targetW}"`;
  return `<img src="/api/attachments/${att.id}/content" alt="${escapeHtml(att.original_name || 'image')}" ${sizeAttrs} style="width:${targetW}px;max-width:100%;height:auto;${extraStyle}" />`;
}

function getEmbeddedImgWidthFromHtml(html = '', attId) {
  const idNum = Number(attId);
  if (!html || !idNum) return null;
  const re = new RegExp(`<img\\b[^>]*src=["'][^"']*\\/api\\/attachments\\/${idNum}\\/content[^"']*["'][^>]*>`, 'i');
  const m = re.exec(html);
  if (!m) return null;
  const tag = m[0];
  const cssW = /\bstyle\s*=\s*["'][^"']*?(?:^|;|\s)width\s*:\s*(\d+)px/i.exec(tag);
  if (cssW) return Number(cssW[1]);
  const attrW = /\bwidth\s*=\s*["']?(\d+)/i.exec(tag);
  if (attrW) return Number(attrW[1]);
  const cssMaxW = /\bmax-width\s*:\s*(\d+)px/i.exec(tag);
  if (cssMaxW) return Number(cssMaxW[1]);
  return null;
}

function updateEmbeddedImgWidthInTextarea(textareaId, attId, newWidth) {
  const ta = $(textareaId);
  const w = Math.max(40, Math.min(1200, Math.round(Number(newWidth) || 0)));
  if (!ta || !w) return false;
  const att = state.attachments.find((a) => a.id === Number(attId));
  const natW = Number(att?.natural_width || 0) || null;
  const natH = Number(att?.natural_height || 0) || null;
  const h = natW && natH ? Math.max(1, Math.round((natH * w) / natW)) : null;

  const re = new RegExp(`<img\\b([^>]*src=["'][^"']*\\/api\\/attachments\\/${Number(attId)}\\/content[^"']*["'][^>]*)>`, 'gi');
  let changed = false;
  ta.value = ta.value.replace(re, (_, rawAttrs) => {
    changed = true;
    const styleMatch = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(rawAttrs);
    const rawStyle = styleMatch ? styleMatch[1] ?? styleMatch[2] ?? '' : '';
    const styleParts = rawStyle
      .split(';')
      .map((s) => s.trim())
      .filter((s) => s && !/^(?:width|max-width|height|max-height)\s*:/i.test(s));
    styleParts.unshift(`width:${w}px`, 'max-width:100%', 'height:auto');

    const cleanedAttrs = rawAttrs
      .replace(/\s*\/\s*$/, '')
      .replace(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .trim();

    const sizeAttrs = h ? `width="${w}" height="${h}"` : `width="${w}"`;
    return `<img ${cleanedAttrs} ${sizeAttrs} style="${styleParts.join(';')};" />`;
  });
  return changed;
}

function insertHtmlIntoEditor(textareaId, snippet) {
  const ta = $(textareaId);
  if (!ta) return;
  const isVisible = ta.offsetParent !== null;
  const hasCursor = isVisible && (document.activeElement === ta || (ta.selectionStart ?? 0) > 0);
  const start = hasCursor ? ta.selectionStart ?? ta.value.length : ta.value.length;
  const end = hasCursor ? ta.selectionEnd ?? ta.value.length : ta.value.length;
  ta.value = ta.value.slice(0, start) + snippet + ta.value.slice(end);
  if (isVisible) {
    ta.focus();
    ta.selectionStart = ta.selectionEnd = start + snippet.length;
  }
}

async function uploadImageAttachment(file) {
  const fd = new FormData();
  fd.append('file', file);
  const res = await api('/api/attachments', { method: 'POST', body: fd });
  state.attachments = res.attachments || state.attachments;
  return res.item;
}

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

async function api(url, options = {}) {
  const opts = { ...options };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    showLoginScreen();
  }
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  const panelId = tabName === 'events' ? 'tab-holiday' : `tab-${tabName}`;
  $(panelId)?.classList.add('active');

  document.querySelectorAll('.nav-item, .mobile-nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });

  const titles = {
    analysis: '客户分析库',
    outreach: '开发信发送',
    map: '客户公司地图',
    followups: '定时跟踪回复',
    holiday: '节假日群发',
    events: '展会与拜访邀请',
    templates: '开发信模板库',
    senders: '多发件邮箱',
    logs: '发送记录',
    settings: '大模型与设置',
  };
  $('mobile-title').textContent = titles[tabName] || 'CardOutreach';

  if (tabName === 'analysis') loadAnalysis();
  if (tabName === 'outreach') loadCustomers();
  if (tabName === 'map') {
    loadMapCustomers().then(() => {
      setTimeout(() => state.worldMap?.invalidateSize?.(), 80);
    });
  }
  if (tabName === 'followups') loadFollowups();
  if (tabName === 'holiday') loadHolidayOverview('holiday');
  if (tabName === 'events') loadHolidayOverview('event');
  if (tabName === 'templates') renderTemplatesTab();
  if (tabName === 'senders') renderSendersTab();
  if (tabName === 'logs') loadLogs();
  if (tabName === 'settings') loadSettings();
}

async function loadMeta() {
  const meta = await api('/api/meta');
  state.meta = meta;
  state.senders = meta.senderAccounts || [];
  state.ccContacts = meta.ccContacts || [];

  const crm = meta.crmStatus;
  if (crm.ok) {
    $('crm-dot').className = 'dot ok';
    $('crm-status-text').textContent = `已连接 (${crm.totalCustomers} 客户 / ${crm.emailCustomers} 含邮箱)`;
    $('mobile-crm-pill').className = 'pill ok';
    $('mobile-crm-pill').textContent = `CRM ${crm.totalCustomers}`;
    $('crm-error-banner').classList.add('hidden');
  } else {
    $('crm-dot').className = 'dot err';
    $('crm-status-text').textContent = '连接失败';
    $('mobile-crm-pill').className = 'pill warn';
    $('mobile-crm-pill').textContent = 'CRM 异常';
    $('crm-error-banner').classList.remove('hidden');
    $('crm-error-banner').textContent = `❌ 无法读取 CardCRM 数据库：${crm.error}`;
  }

  if (meta.aiConfigured) {
    $('ai-dot').className = 'dot ok';
    $('ai-status-text').textContent = `${meta.aiProvider} (${meta.aiModel || '默认模型'})`;
    $('ai-banner').classList.add('hidden');
  } else {
    $('ai-dot').className = 'dot warn';
    $('ai-status-text').textContent = '未配置 Key（内置规则分析）';
    $('ai-banner').classList.remove('hidden');
  }

  if (meta.smtpConfigured) {
    $('smtp-dot').className = 'dot ok';
    const activeCnt = state.senders.filter((s) => s.is_active).length;
    $('smtp-status-text').textContent = activeCnt > 0 ? `已启用 ${activeCnt} 个指定邮箱` : meta.senderProfile?.sender_email || '全局 SMTP 就绪';
    $('mobile-smtp-pill').className = 'pill ok';
    $('mobile-smtp-pill').textContent = activeCnt > 0 ? `${activeCnt} 邮箱` : 'SMTP 就绪';
    $('smtp-banner').classList.add('hidden');
  } else {
    $('smtp-dot').className = 'dot warn';
    $('smtp-status-text').textContent = '未配置（可模拟/本机发送）';
    $('mobile-smtp-pill').className = 'pill warn';
    $('mobile-smtp-pill').textContent = '邮箱未配';
    $('smtp-banner').classList.remove('hidden');
  }

  $('stat-today').textContent = meta.stats.sentToday || 0;
  $('stat-total-sent').textContent = meta.stats.totalSent || 0;
  $('nav-tpl-count').textContent = meta.stats.totalTemplates || 0;
  $('nav-sender-count').textContent = state.senders.filter((s) => s.is_active).length;
  $('nav-analysis-count').textContent = meta.analysisStats?.total || 0;
  if ($('nav-map-count')) $('nav-map-count').textContent = crm.totalCustomers || 0;
  if ($('nav-holiday-count')) $('nav-holiday-count').textContent = crm.totalCustomers || 0;
  if ($('nav-events-count')) $('nav-events-count').textContent = crm.totalCustomers || 0;
  const fuStats = meta.followupStats || {};
  $('nav-followup-count').textContent = fuStats.due > 0 ? `${fuStats.due}到期` : fuStats.active || 0;

  populateCategorySelects(meta.categories);
  if (meta.facets) populateFacetSelects(meta.facets);
  populateSenderSelects();
}

function fillSelectFacet(el, defaultLabel, items = []) {
  if (!el) return;
  const prev = el.value;
  el.innerHTML = [
    `<option value="">${defaultLabel}</option>`,
    ...items.map((o) => `<option value="${escapeHtml(o.name)}">${escapeHtml(o.name)} (${o.count})</option>`),
  ].join('');
  if (prev && Array.from(el.options).some((opt) => opt.value === prev)) {
    el.value = prev;
  } else {
    el.value = '';
  }
}

function populateFacetSelects(facets = {}) {
  state.facets = facets || state.facets;
  const { countries = [], companies = [], websites = [], creators = [], dates = [] } = state.facets || {};

  fillSelectFacet($('an-filter-country'), '全部国家', countries);
  fillSelectFacet($('an-filter-website'), '全部网站', websites);
  fillSelectFacet($('an-filter-company'), '全部公司', companies);
  fillSelectFacet($('an-filter-created-by'), '全部添加人', creators);
  fillSelectFacet($('an-filter-created-date'), '全部添加日期', dates);

  fillSelectFacet($('filter-country'), '全部国家', countries);
  fillSelectFacet($('filter-website'), '全部网站', websites);
  fillSelectFacet($('filter-company'), '全部公司', companies);
  fillSelectFacet($('filter-created-by'), '全部添加人', creators);
  fillSelectFacet($('filter-created-date'), '全部添加日期', dates);

  fillSelectFacet($('holiday-filter-website'), '全部网站', websites);
  fillSelectFacet($('holiday-filter-company'), '全部公司', companies);
  fillSelectFacet($('holiday-filter-created-by'), '全部添加人', creators);
  fillSelectFacet($('holiday-filter-created-date'), '全部添加日期', dates);
  fillSelectFacet($('map-filter-country'), '全部国家', countries);

  updateResetFilterButtons();
}

function updateResetFilterButtons() {
  const anActive = ['an-filter-q', 'an-filter-region', 'an-filter-intent', 'an-filter-status', 'an-filter-sender', 'an-filter-country', 'an-filter-website', 'an-filter-company', 'an-filter-created-by', 'an-filter-created-date']
    .some((id) => Boolean($(id)?.value));
  $('an-reset-filters-btn')?.classList.toggle('hidden', !anActive);

  const outActive = ['filter-q', 'filter-contact-type', 'filter-product', 'filter-region', 'filter-intent', 'filter-sender', 'filter-email', 'filter-send-status', 'filter-country', 'filter-website', 'filter-company', 'filter-created-by', 'filter-created-date']
    .some((id) => Boolean($(id)?.value));
  $('outreach-reset-filters-btn')?.classList.toggle('hidden', !outActive);

  const mapActive = ['map-filter-q', 'map-filter-country', 'map-filter-region', 'map-filter-intent', 'map-filter-precision']
    .some((id) => Boolean($(id)?.value));
  $('map-reset-filters-btn')?.classList.toggle('hidden', !mapActive);

  const holActive = ['holiday-filter-q', 'holiday-filter-website', 'holiday-filter-company', 'holiday-filter-created-by', 'holiday-filter-created-date']
    .some((id) => Boolean($(id)?.value));
  $('holiday-reset-filters-btn')?.classList.toggle('hidden', !holActive);
}

function renderInlineSocialBadges(directList = [], customerId) {
  const socialOnly = (directList || []).filter((s) => s.platform !== 'website').slice(0, 3);
  const pills = socialOnly
    .map(
      (s) =>
        `<a class="tag sent" href="${escapeHtml(s.url)}" target="_blank" rel="noopener" style="text-decoration:none;" title="${escapeHtml(s.label)}">${s.icon || '🔗'} ${escapeHtml(s.platform === 'whatsapp' ? 'WhatsApp' : s.platform === 'telegram' ? 'TG' : s.label)}</a>`
    )
    .join('');
  return `${pills} <button type="button" class="btn btn-sm btn-outline open-social-btn" data-id="${customerId}" style="padding:2px 8px;font-size:0.75rem;">🔗 搜社媒/加好友</button>`;
}

function populateCategorySelects(categories = { contact_type: [], product: [], untypedCount: 0 }) {
  const ctSelect = $('filter-contact-type');
  const prevCt = ctSelect.value;
  ctSelect.innerHTML = '<option value="">全部 CRM 客户类型</option>';
  for (const c of categories.contact_type || []) {
    const opt = document.createElement('option');
    opt.value = c.name;
    opt.textContent = `${c.name} (${c.count})`;
    ctSelect.appendChild(opt);
  }
  const emptyOpt = document.createElement('option');
  emptyOpt.value = '__EMPTY__';
  emptyOpt.textContent = `未分类客户 (${categories.untypedCount || 0})`;
  ctSelect.appendChild(emptyOpt);
  ctSelect.value = prevCt;

  const prodSelect = $('filter-product');
  const prevProd = prodSelect.value;
  prodSelect.innerHTML = '<option value="">全部产品分类</option>';
  for (const p of categories.product || []) {
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.textContent = `${p.name} (${p.count})`;
    prodSelect.appendChild(opt);
  }
  prodSelect.value = prevProd;

  const tplCtSelect = $('tpl-contact-type-select');
  if (tplCtSelect) {
    const prev = tplCtSelect.value;
    tplCtSelect.innerHTML = '<option value="">（不限客户类型）</option>';
    for (const c of categories.contact_type || []) {
      const opt = document.createElement('option');
      opt.value = c.name;
      opt.textContent = c.name;
      tplCtSelect.appendChild(opt);
    }
    tplCtSelect.value = prev;
  }
}

function populateSenderSelects() {
  const activeSenders = state.senders.filter((s) => s.is_active);
  const fillSelect = (el, defaultLabel) => {
    if (!el) return;
    const prev = el.value;
    el.innerHTML = `<option value="">${defaultLabel}</option>`;
    for (const s of activeSenders) {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `${s.name} <${s.email}>${s.bound_categories ? ` [${s.bound_categories}]` : ''}`;
      el.appendChild(opt);
    }
    el.value = prev;
  };

  fillSelect($('an-filter-sender'), '全部指定发件邮箱');
  fillSelect($('filter-sender'), '全部指定邮箱');
  fillSelect($('tpl-default-sender'), '（按邮箱绑定分类自动路由 / 使用默认邮箱）');
  fillSelect($('eml-tpl-sender'), '（按邮箱绑定分类自动路由 / 使用默认邮箱）');
  fillSelect($('an-edit-sender'), '（自动路由）');

  const composeSender = $('compose-sender-select');
  if (composeSender) {
    const prev = composeSender.value;
    composeSender.innerHTML = '<option value="auto">🤖 自动路由指定邮箱</option>';
    for (const s of activeSenders) {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `${s.name} <${s.email}>`;
      composeSender.appendChild(opt);
    }
    if (prev) composeSender.value = prev;
  }

  const batchSender = $('batch-sender-select');
  if (batchSender) {
    batchSender.innerHTML = '<option value="auto">🤖 按分析库/模板自动路由指定邮箱（推荐）</option>';
    for (const s of activeSenders) {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `全部改用：${s.name} <${s.email}>`;
      batchSender.appendChild(opt);
    }
  }

  const holidaySender = $('holiday-sender-select');
  if (holidaySender) {
    const prev = holidaySender.value;
    holidaySender.innerHTML = '<option value="auto">🤖 自动按客户分析路由 / 默认邮箱</option>';
    for (const s of activeSenders) {
      const opt = document.createElement('option');
      opt.value = String(s.id);
      opt.textContent = `${s.name} <${s.email}>`;
      holidaySender.appendChild(opt);
    }
    if (prev && Array.from(holidaySender.options).some((o) => o.value === prev)) {
      holidaySender.value = prev;
    }
  }
}

// --- TAB 1: ANALYSIS DB ---
async function loadAnalysis() {
  const params = new URLSearchParams();
  const q = $('an-filter-q').value.trim();
  const region = $('an-filter-region').value;
  const intent = $('an-filter-intent').value;
  const status = $('an-filter-status').value;
  const senderId = $('an-filter-sender').value;
  const country = $('an-filter-country')?.value || '';
  const website = $('an-filter-website')?.value || '';
  const company = $('an-filter-company')?.value || '';
  const createdBy = $('an-filter-created-by')?.value || '';
  const createdDate = $('an-filter-created-date')?.value || '';

  if (q) params.set('q', q);
  if (region) params.set('market_region', region);
  if (intent) params.set('intent_level', intent);
  if (status) params.set('outreach_status', status);
  if (senderId) params.set('assigned_sender_id', senderId);
  if (country) params.set('country', country);
  if (website) params.set('website', website);
  if (company) params.set('company', company);
  if (createdBy) params.set('created_by', createdBy);
  if (createdDate) params.set('created_date', createdDate);

  try {
    const data = await api(`/api/analysis?${params.toString()}`);
    state.analysisItems = data.items || [];
    if (data.facets) populateFacetSelects(data.facets);
    updateResetFilterButtons();
    const st = data.stats || {};
    $('nav-analysis-count').textContent = st.total || 0;
    $('an-stat-total').textContent = st.total || 0;
    $('an-stat-llm').textContent = st.llmAnalyzed || 0;
    $('an-stat-a').textContent = st.intentA || 0;
    $('an-stat-progress').textContent = `${st.readyCount || 0} / ${st.sentCount || 0}`;
    renderAnalysisList();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateAnalysisSelectionUI() {
  const count = state.anSelectedIds.size;
  if ($('an-selected-count')) $('an-selected-count').textContent = String(count);
  if ($('an-analyze-selected-btn')) $('an-analyze-selected-btn').disabled = count === 0;
  const visibleIds = (state.analysisItems || []).map((x) => Number(x.customer_id));
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => state.anSelectedIds.has(id));
  if ($('an-select-all-cb')) $('an-select-all-cb').checked = allChecked;
  if ($('an-summary-text')) {
    $('an-summary-text').textContent = `当前筛选共 ${visibleIds.length} 位客户 · 已勾选 ${count} 位`;
  }
}

function renderAnalysisList() {
  const list = $('analysis-list');
  if (!state.analysisItems.length) {
    list.innerHTML = `
      <div class="card" style="text-align:center;padding:38px;">
        <div style="font-size:1.1rem;font-weight:600;margin-bottom:8px;">分析库暂无数据</div>
        <div class="muted small" style="margin-bottom:14px;">请点击右上角「🧠 同步并用 AI 分析客户」，系统将读取 CardCRM 中的客户资料与备注，生成带有客户分析内容的新数据库。</div>
      </div>`;
    updateAnalysisSelectionUI();
    return;
  }

  list.innerHTML = state.analysisItems
    .map((item) => {
      const checked = state.anSelectedIds.has(Number(item.customer_id)) ? 'checked' : '';
      const senderLabel = item.assigned_sender_email
        ? `${item.assigned_sender_name || '指定邮箱'} <${item.assigned_sender_email}>`
        : '尚未指定发件邮箱';
      const engineBadge =
        item.analysis_engine === 'llm'
          ? `<span class="tag type">🤖 LLM (${escapeHtml(item.analysis_model)})</span>`
          : `<span class="tag">⚙️ 规则分析</span>`;
      const statusBadge =
        item.outreach_status === 'sent'
          ? '<span class="tag sent">✅ 已发送</span>'
          : item.outreach_status === 'simulated'
            ? '<span class="tag sim">🧪 已模拟</span>'
            : item.outreach_status === 'pending'
              ? '<span class="tag fail">缺邮箱</span>'
              : '<span class="tag product">待发送</span>';

      return `
        <div class="analysis-card" data-id="${item.customer_id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div class="cust-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <input type="checkbox" class="an-cust-cb" data-id="${item.customer_id}" ${checked} title="选择此客户进行 AI 分析" />
              <span>${escapeHtml(item.name || '未命名客户')}</span>
              <span class="tag intent-${escapeHtml(item.intent_level)}">${escapeHtml(item.intent_level)} 级意向</span>
              <span class="tag region">${escapeHtml(item.market_region || 'Global')}</span>
              ${engineBadge}
              ${statusBadge}
            </div>
            <div class="btn-row">
              <button class="btn btn-sm btn-outline an-reanalyze-btn" data-id="${item.customer_id}">✨ AI重分析+搜社媒</button>
              <button class="btn btn-sm btn-outline an-edit-btn" data-id="${item.customer_id}">✏️ 编辑安排</button>
              <button class="btn btn-sm btn-outline open-map-btn" data-id="${item.customer_id}">📍 公司地图</button>
              <button class="btn btn-sm btn-outline open-social-btn" data-id="${item.customer_id}">🔗 搜社媒/加好友</button>
              <button class="btn btn-sm btn-primary an-send-btn" data-id="${item.customer_id}">✉️ 预览并发送</button>
            </div>
          </div>

          <div class="analysis-grid">
            <div class="analysis-panel">
              <div class="bold" style="margin-bottom:4px;">📇 CRM 原始资料 & 备注</div>
              <div><strong>公司/职位：</strong>${escapeHtml([item.company, item.title].filter(Boolean).join(' · ') || '无')}</div>
              <div><strong>国家/网站：</strong>${escapeHtml([item.country_name ? `${item.flag || ''} ${item.country_name}`.trim() : '', item.website_domain || item.website].filter(Boolean).join(' · ') || '无')}</div>
              <div><strong>公司地址：</strong>${escapeHtml(item.address || '未填写')}</div>
              <div><strong>邮箱：</strong>${escapeHtml(item.email || '无')}</div>
              <div><strong>CRM 产品：</strong>${escapeHtml(item.needed_product || '未填写')}</div>
              <div><strong>添加人/日期：</strong>${escapeHtml([item.created_by, String(item.created_at || '').slice(0, 10)].filter(Boolean).join(' · ') || '无')}</div>
              <div style="margin-top:4px;"><strong>备注：</strong>${escapeHtml(item.notes || '（CRM 中暂无备注）')}</div>
              <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;align-items:center;">${renderInlineSocialBadges(item.direct_social, item.customer_id)}</div>
            </div>

            <div class="analysis-panel">
              <div class="bold" style="margin-bottom:4px;">🧠 AI 分析结果</div>
              <div><strong>客户角色：</strong>${escapeHtml(item.customer_role || '未知')}</div>
              <div><strong>识别产品：</strong>${escapeHtml(item.inferred_products || '通用/待确认')}</div>
              <div style="margin-top:4px;"><strong>分析摘要：</strong>${escapeHtml(item.ai_summary || item.pain_points || '')}</div>
              <div style="margin-top:6px;" class="muted small"><strong>AI 切入点：</strong>${escapeHtml(item.personalized_hook || '')}</div>
            </div>

            <div class="analysis-panel">
              <div class="bold" style="margin-bottom:4px;">📮 开发信与指定邮箱安排</div>
              <div><strong>安排开发信：</strong><span style="color:var(--primary);font-weight:600;">${escapeHtml(item.assigned_template_name || '未安排')}</span></div>
              <div class="muted small" style="margin-top:2px;">匹配依据：${escapeHtml(item.match_reason || '')}</div>
              <div style="margin-top:6px;"><strong>指定发件箱：</strong><span class="tag sender">${escapeHtml(senderLabel)}</span></div>
              <div class="muted small" style="margin-top:4px;">US/EU 附带 IPS：${item.include_ips_addon ? '是' : '否'}</div>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.an-cust-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = Number(cb.dataset.id);
      if (cb.checked) state.anSelectedIds.add(id);
      else state.anSelectedIds.delete(id);
      updateAnalysisSelectionUI();
    });
  });

  list.querySelectorAll('.an-reanalyze-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const discoverSocial = $('an-discover-social-cb')?.checked !== false;
      btn.disabled = true;
      btn.textContent = discoverSocial ? '分析与搜社媒中...' : '分析中...';
      try {
        const res = await api(`/api/analysis/${id}/reanalyze`, {
          method: 'POST',
          body: { discoverSocial },
        });
        await Promise.all([loadAnalysis(), loadCustomers(), loadMeta()]);
        showToast(
          `已完成该客户的 AI 分析${res.socialSavedCount ? `，并自动查找到 ${res.socialSavedCount} 个社交媒体链接` : ''}`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '✨ AI重分析+搜社媒';
      }
    });
  });

  list.querySelectorAll('.an-edit-btn').forEach((btn) => {
    btn.addEventListener('click', () => openAnalysisEditModal(Number(btn.dataset.id)));
  });

  list.querySelectorAll('.an-send-btn').forEach((btn) => {
    btn.addEventListener('click', () => openComposeModal(Number(btn.dataset.id)));
  });

  list.querySelectorAll('.open-social-btn').forEach((btn) => {
    btn.addEventListener('click', () => openSocialModal(Number(btn.dataset.id)));
  });

  list.querySelectorAll('.open-map-btn').forEach((btn) => {
    btn.addEventListener('click', () => openCustomerMapModal(Number(btn.dataset.id)));
  });

  updateAnalysisSelectionUI();
}

async function runAnalyzeSelectedCustomers() {
  const customerIds = Array.from(state.anSelectedIds);
  if (!customerIds.length) {
    showToast('请先勾选至少一位客户进行 AI 分析', 'error');
    return;
  }
  const btn = $('an-analyze-selected-btn');
  const discoverSocial = $('an-discover-social-cb')?.checked !== false;
  btn.disabled = true;
  btn.textContent = discoverSocial ? `🤖 分析与搜社媒 (${customerIds.length})...` : `🤖 分析中 (${customerIds.length})...`;
  try {
    const res = await api('/api/analysis/analyze-selected', {
      method: 'POST',
      body: { customerIds, discoverSocial },
    });
    await Promise.all([loadMeta(), loadAnalysis(), loadCustomers()]);
    showToast(
      `✅ 已完成 ${res.analyzedCount} 位所选客户的 AI 分析${
        discoverSocial ? `，自动查找并保存 ${res.socialDiscoveredTotal || 0} 个社交媒体主页` : ''
      }${res.failedCount ? `（失败 ${res.failedCount} 位）` : ''}`,
      res.failedCount ? 'error' : 'success'
    );
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    updateAnalysisSelectionUI();
    if ($('an-analyze-selected-btn')) {
      $('an-analyze-selected-btn').innerHTML = `✨ AI 分析所选 (<span id="an-selected-count">${state.anSelectedIds.size}</span>)`;
    }
  }
}

async function runSyncAnalysis(force = false) {
  const btn = force ? $('sync-force-btn') : $('sync-analysis-btn');
  const orig = btn.textContent;
  const discoverSocial = Boolean($('an-discover-social-cb')?.checked);
  btn.disabled = true;
  btn.textContent = '🧠 正在读取 CRM 并分析...';
  try {
    const res = await api('/api/analysis/sync', {
      method: 'POST',
      body: { force, discoverSocial },
    });
    const r = res.run || {};
    showToast(
      `✅ 分析完成：扫描 ${r.total_scanned} 位，新分析 ${r.analyzed_count} 位，跳过未变更 ${r.skipped_count} 位`,
      'success'
    );
    await Promise.all([loadMeta(), loadAnalysis(), loadCustomers()]);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
}

function openAnalysisEditModal(customerId) {
  const item = state.analysisItems.find((x) => x.customer_id === customerId);
  if (!item) return;
  $('an-edit-id').value = String(item.customer_id);
  $('an-edit-title').textContent = `编辑分析与开发信安排 · ${item.name || '客户'}`;
  $('an-edit-region').value = item.market_region || 'Global';
  $('an-edit-intent').value = item.intent_level || 'B';
  $('an-edit-role').value = item.customer_role || '';
  $('an-edit-products').value = item.inferred_products || '';
  $('an-edit-ips').checked = Boolean(item.include_ips_addon);
  $('an-edit-summary').value = item.ai_summary || item.pain_points || '';
  $('an-edit-hook').value = item.personalized_hook || '';

  const tplSel = $('an-edit-template');
  tplSel.innerHTML = '<option value="">（自动匹配）</option>';
  for (const t of state.templates) {
    const opt = document.createElement('option');
    opt.value = String(t.id);
    opt.textContent = t.name;
    tplSel.appendChild(opt);
  }
  tplSel.value = item.assigned_template_id ? String(item.assigned_template_id) : '';
  $('an-edit-sender').value = item.assigned_sender_id ? String(item.assigned_sender_id) : '';

  $('analysis-edit-modal').classList.remove('hidden');
}

// --- TAB 2: OUTREACH ---
async function loadCustomers() {
  const params = new URLSearchParams();
  const q = $('filter-q').value.trim();
  const ct = $('filter-contact-type').value;
  const prod = $('filter-product').value;
  const region = $('filter-region').value;
  const intent = $('filter-intent').value;
  const senderId = $('filter-sender').value;
  const email = $('filter-email').value;
  const sendStatus = $('filter-send-status').value;
  const country = $('filter-country')?.value || '';
  const website = $('filter-website')?.value || '';
  const company = $('filter-company')?.value || '';
  const createdBy = $('filter-created-by')?.value || '';
  const createdDate = $('filter-created-date')?.value || '';

  if (q) params.set('q', q);
  if (ct) params.set('contact_type', ct);
  if (prod) params.set('needed_product', prod);
  if (region) params.set('market_region', region);
  if (intent) params.set('intent_level', intent);
  if (senderId) params.set('sender_id', senderId);
  if (email) params.set('has_email', email);
  if (sendStatus) params.set('send_status', sendStatus);
  if (country) params.set('country', country);
  if (website) params.set('website', website);
  if (company) params.set('company', company);
  if (createdBy) params.set('created_by', createdBy);
  if (createdDate) params.set('created_date', createdDate);

  try {
    const data = await api(`/api/customers?${params.toString()}`);
    state.customers = data.items || [];
    if (data.facets) populateFacetSelects(data.facets);
    updateResetFilterButtons();
    $('nav-cust-count').textContent = state.customers.length;
    $('customer-summary-text').textContent = `当前筛选共 ${state.customers.length} 位客户`;
    renderCustomers();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateSelectionUI() {
  $('selected-count').textContent = state.selectedIds.size;
  $('open-batch-btn').disabled = state.selectedIds.size === 0;
  const visibleIds = state.customers.map((c) => c.id);
  const allChecked = visibleIds.length > 0 && visibleIds.every((id) => state.selectedIds.has(id));
  $('select-all-cb').checked = allChecked;
}

function renderCustomers() {
  const container = $('customer-list');
  if (!state.customers.length) {
    container.innerHTML = `
      <div class="card muted" style="text-align:center;padding:36px;">
        暂无符合条件的客户。请先在「客户分析库」同步分析客户，或调整筛选条件。
      </div>`;
    updateSelectionUI();
    return;
  }

  container.innerHTML = state.customers
    .map((c) => {
      const hasEmail = Boolean(c.email && c.email.includes('@'));
      const checked = state.selectedIds.has(c.id) ? 'checked' : '';
      const analysis = c.analysis;
      const typeTag = c.contact_type
        ? `<span class="tag type">${escapeHtml(c.contact_type)}</span>`
        : '';
      const intentTag = analysis
        ? `<span class="tag intent-${escapeHtml(analysis.intent_level)}">${escapeHtml(analysis.intent_level)}级 · ${escapeHtml(analysis.market_region || 'Global')}</span>`
        : `<span class="tag">未AI分析</span>`;
      const prodTags = (c.needed_products || [])
        .map((p) => `<span class="tag product">${escapeHtml(p)}</span>`)
        .join(' ');
      const lastSentBadge = c.last_sent
        ? `<span class="tag ${c.last_sent.status === 'sent' ? 'sent' : 'sim'}">${
            c.last_sent.status === 'sent' ? '✅ 已发' : '🧪 已模拟'
          } · ${escapeHtml(c.last_sent.created_at.slice(0, 16))}</span>`
        : `<span class="tag">待开发</span>`;

      const senderText = c.designated_sender
        ? `${c.designated_sender.name}${c.designated_sender.email ? ` <${c.designated_sender.email}>` : ''}`
        : '未配置发件邮箱';

      const matchHtml = c.matched
        ? `<div class="match-box">
             <strong>🎯 ${escapeHtml(c.matched.template_name)}</strong>
             <div class="muted">${escapeHtml(c.matched.reason)}</div>
             <div style="margin-top:4px;"><span class="tag sender">📮 ${escapeHtml(senderText)}</span></div>
           </div>`
        : `<div class="match-box muted">暂无匹配的启用模板</div>`;

      return `
        <div class="customer-row ${hasEmail ? '' : 'no-email'}" data-id="${c.id}">
          <input type="checkbox" class="cust-cb" data-id="${c.id}" ${checked} />
          <div>
            <div class="cust-name">
              <span>${escapeHtml(c.name || '未命名客户')}</span>
              ${intentTag}
              ${typeTag}
              ${lastSentBadge}
            </div>
            <div class="cust-sub">
              ${escapeHtml([c.company, c.title, c.country_name ? `${c.flag || ''} ${c.country_name}`.trim() : ''].filter(Boolean).join(' · ') || '暂无公司/职位')}
            </div>
            <div class="cust-sub" style="display:flex;gap:8px;flex-wrap:wrap;">
              ${c.website_domain ? `<span>🌐 ${escapeHtml(c.website_domain)}</span>` : ''}
              ${c.created_by ? `<span>👤 ${escapeHtml(c.created_by)}</span>` : ''}
              ${c.created_at ? `<span>📅 ${escapeHtml(String(c.created_at).slice(0, 10))}</span>` : ''}
            </div>
            ${c.address ? `<div class="cust-sub">📍 ${escapeHtml(c.address)}</div>` : ''}
            ${analysis?.ai_summary ? `<div class="cust-sub" style="color:#0f766e;">${escapeHtml(analysis.ai_summary)}</div>` : ''}
            <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;">${prodTags}</div>
            <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap;align-items:center;">${renderInlineSocialBadges(c.direct_social, c.id)}</div>
          </div>
          <div>
            <div class="small bold">${hasEmail ? escapeHtml(c.email) : '<span style="color:#dc2626">缺少邮箱地址</span>'}</div>
            <div class="cust-sub">${escapeHtml(c.phone || '')}</div>
          </div>
          <div>${matchHtml}</div>
          <div class="btn-row" style="flex-direction:column;align-items:stretch;">
            <button class="btn btn-sm btn-primary preview-send-btn" data-id="${c.id}">
              ✉️ 预览并发送
            </button>
            <button class="btn btn-sm btn-outline open-map-btn" data-id="${c.id}">
              📍 公司地图
            </button>
            <button class="btn btn-sm btn-outline open-social-btn" data-id="${c.id}">
              🔗 搜社媒/加好友
            </button>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.cust-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = Number(cb.dataset.id);
      if (cb.checked) state.selectedIds.add(id);
      else state.selectedIds.delete(id);
      updateSelectionUI();
    });
  });

  container.querySelectorAll('.preview-send-btn').forEach((btn) => {
    btn.addEventListener('click', () => openComposeModal(Number(btn.dataset.id)));
  });

  container.querySelectorAll('.open-social-btn').forEach((btn) => {
    btn.addEventListener('click', () => openSocialModal(Number(btn.dataset.id)));
  });

  container.querySelectorAll('.open-map-btn').forEach((btn) => {
    btn.addEventListener('click', () => openCustomerMapModal(Number(btn.dataset.id)));
  });

  updateSelectionUI();
}

async function loadTemplatesAndAttachments() {
  const [tplRes, attRes] = await Promise.all([api('/api/templates'), api('/api/attachments')]);
  state.templates = tplRes.templates || [];
  state.attachments = attRes.attachments || [];
  $('nav-tpl-count').textContent = state.templates.filter((t) => t.is_active).length;

  const composeSel = $('compose-template-select');
  const batchSel = $('batch-template-select');
  composeSel.innerHTML = '<option value="auto">🤖 自动匹配（按分析库/产品分类）</option>';
  batchSel.innerHTML = '<option value="auto">🤖 按客户分析/产品分类自动匹配（推荐）</option>';
  for (const t of state.templates) {
    const opt1 = document.createElement('option');
    opt1.value = String(t.id);
    const scope = t.match_product_keywords || t.match_contact_type || '';
    opt1.textContent = `${t.name}${scope ? ` [${scope}]` : ''}`;
    composeSel.appendChild(opt1);
    batchSel.appendChild(opt1.cloneNode(true));
  }
}

async function openComposeModal(customerId, templateId = 'auto', includeIps = undefined, senderId = 'auto') {
  try {
    const q = new URLSearchParams({ templateId: String(templateId), senderId: String(senderId) });
    if (includeIps !== undefined) q.set('includeIps', includeIps ? 'true' : 'false');
    const data = await api(`/api/customers/${customerId}/preview?${q.toString()}`);

    state.activeComposeCustomer = data.customer;
    state.activeComposeHook = data.analysis?.personalized_hook || '';
    state.activeComposeSenderSig = data.signature || '';

    $('compose-title').textContent = `给 ${data.customer.name || '客户'} 发送开发信`;
    $('compose-subtitle').textContent = [
      data.customer.company,
      data.analysis?.market_region,
      data.customer.needed_product || data.analysis?.inferred_products,
    ]
      .filter(Boolean)
      .join(' · ');

    const senderDesc = data.sender ? `${data.sender.name} <${data.sender.email}>` : data.sender_reason;
    $('compose-match-banner').innerHTML = `<strong>匹配模板：</strong>${escapeHtml(data.template.name)}（${escapeHtml(data.match_reason)}）<br/><strong>指定发件箱：</strong>${escapeHtml(senderDesc)}（${escapeHtml(data.sender_reason)}）`;

    $('compose-template-select').value = templateId === 'auto' ? String(data.template.id) : String(templateId);
    $('compose-sender-select').value =
      senderId !== 'auto' ? String(senderId) : data.sender?.id ? String(data.sender.id) : 'auto';
    $('compose-to-email').value = data.customer.email || '（该客户暂无邮箱）';
    $('compose-subject').value = data.subject;
    $('compose-body').value = data.body;
    $('compose-html').value = data.hasHtmlTemplate ? data.previewHtml || data.html || '' : '';

    setComposeViewMode(data.hasHtmlTemplate ? 'preview' : 'edit');

    if (state.activeComposeHook) {
      $('compose-ai-hook-box').classList.remove('hidden');
      $('compose-ai-hook-text').textContent = state.activeComposeHook;
    } else {
      $('compose-ai-hook-box').classList.add('hidden');
    }

    if (data.hasIpsAddon) {
      $('compose-ips-wrap').classList.remove('hidden');
      $('compose-include-ips').checked = Boolean(data.includeIps);
    } else {
      $('compose-ips-wrap').classList.add('hidden');
    }

    const selectedAttIds = new Set((data.attachments || []).map((a) => a.id));
    renderAttachmentCheckboxes('compose-attachments', selectedAttIds);
    renderCcSelector('compose-cc-checks', 'compose-cc-extra');

    updateMailtoLink();
    $('compose-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateMailtoLink() {
  const to = $('compose-to-email').value.trim();
  const subject = $('compose-subject').value;
  const body = $('compose-body').value;
  if (to && to.includes('@')) {
    $('compose-mailto-link').href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    $('compose-mailto-link').classList.remove('hidden');
  } else {
    $('compose-mailto-link').classList.add('hidden');
  }
}

function setComposeViewMode(mode = 'edit') {
  document.querySelectorAll('.compose-mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  $('compose-edit-pane')?.classList.toggle('hidden', mode !== 'edit');
  $('compose-preview-pane')?.classList.toggle('hidden', mode !== 'preview');
  $('compose-html-pane')?.classList.toggle('hidden', mode !== 'html');
  if (mode === 'preview') {
    refreshComposePreviewFrame();
  }
}

function refreshComposePreviewFrame() {
  const frame = $('compose-preview-frame');
  if (!frame) return;
  const htmlVal = $('compose-html')?.value.trim() || '';
  const bodyVal = $('compose-body')?.value || '';
  let previewInner = htmlVal ? sanitizeClientPreviewHtml(htmlVal) : plainTextToHtmlSnippet(bodyVal);
  if (!htmlVal && state.activeComposeSenderSig && isLikelyHtmlSnippet(state.activeComposeSenderSig)) {
    const sigPlain = state.activeComposeSenderSig.replace(/<[^>]+>/g, '').trim();
    if (!sigPlain || !bodyVal.includes(sigPlain)) {
      previewInner += `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed #cbd5e1;">${signatureToPreviewHtml(state.activeComposeSenderSig)}</div>`;
    }
  }
  const checkedAttIds = new Set(getCheckedAttachmentIds('compose-attachments'));
  const checkedImages = state.attachments.filter((a) => checkedAttIds.has(a.id) && isImageMime(a.mime_type, a.original_name));
  const unembeddedImages = checkedImages.filter((a) => !previewInner.includes(`/api/attachments/${a.id}/content`));
  if (unembeddedImages.length) {
    const blocks = unembeddedImages
      .map((img) => `<p style="margin:10px 0 0;">${buildClientImgTagHtml(img, 560, 'display:block;border-radius:4px;')}</p>`)
      .join('\n');
    previewInner += `\n<div class="co-inline-images" style="margin-top:12px;">${blocks}</div>`;
  }
  frame.srcdoc = wrapEmailPreviewDoc(previewInner);
}

function renderAttachmentCheckboxes(containerId, selectedIds = new Set()) {
  const el = $(containerId);
  if (!el) return;
  if (!state.attachments.length) {
    el.innerHTML = '<span class="muted small">暂无上传附件（可在「开发信模板库」底部或上方按钮上传图片）</span>';
    return;
  }
  const allowEmbed = containerId === 'tpl-attachment-checks' || containerId === 'holiday-attachment-checks';
  el.innerHTML = state.attachments
    .map((a) => {
      const isImg = isImageMime(a.mime_type, a.original_name);
      return `
      <div class="checkbox-inline" style="background:#f8fafc;border:1px solid var(--border);padding:5px 10px;border-radius:8px;gap:8px;">
        <label class="checkbox-inline" style="margin:0;cursor:pointer;gap:6px;">
          <input type="checkbox" value="${a.id}" ${selectedIds.has(a.id) ? 'checked' : ''} />
          ${isImg ? `<img src="/api/attachments/${a.id}/content" alt="" style="width:26px;height:26px;object-fit:cover;border-radius:4px;border:1px solid #cbd5e1;" />` : '<span>📎</span>'}
          <span>${escapeHtml(a.original_name)}${isImg ? ' <span class="muted small">(内嵌正文图)</span>' : ''}</span>
        </label>
        ${allowEmbed && isImg ? `<button type="button" class="btn btn-sm btn-outline embed-img-btn" data-att-id="${a.id}" style="padding:2px 7px;font-size:0.74rem;">嵌入正文</button>` : ''}
      </div>`;
    })
    .join('');

  if (allowEmbed) {
    el.querySelectorAll('.embed-img-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const attId = Number(btn.dataset.attId);
        if (containerId === 'holiday-attachment-checks') {
          embedAttachmentImageIntoHoliday(attId);
        } else {
          embedAttachmentImageIntoTemplate(attId);
        }
      });
    });
  }
}

function getCheckedAttachmentIds(containerId) {
  const el = $(containerId);
  if (!el) return [];
  return Array.from(el.querySelectorAll('input[type="checkbox"]:checked')).map((cb) => Number(cb.value));
}

function renderCcSelector(checksContainerId, extraInputId, { preserveChecked = null, clearExtra = true } = {}) {
  const el = $(checksContainerId);
  if (!el) return;
  if (clearExtra && extraInputId && $(extraInputId)) $(extraInputId).value = '';
  if (!state.ccContacts.length) {
    el.innerHTML = '<span class="muted small">暂无可选抄送邮箱，可在下方输入并点击「+ 加入抄送列表」</span>';
    return;
  }
  const checkedSet = preserveChecked instanceof Set ? preserveChecked : null;
  el.innerHTML = state.ccContacts
    .map((c) => {
      const isChecked = checkedSet ? checkedSet.has(c.email) : Boolean(c.auto_check);
      return `
      <div class="cc-chip-pill" style="display:inline-flex;align-items:center;gap:6px;background:#fff;border:1px solid var(--border);padding:4px 8px;border-radius:8px;">
        <label class="checkbox-inline" style="margin:0;cursor:pointer;">
          <input type="checkbox" value="${escapeHtml(c.email)}" ${isChecked ? 'checked' : ''} />
          <span>${escapeHtml(c.name ? `${c.name} <${c.email}>` : c.email)}${c.auto_check ? ' ★' : ''}</span>
        </label>
        <button type="button" class="del-cc-chip-btn" data-id="${c.id}" data-email="${escapeHtml(c.email)}" title="删除此抄送邮箱" aria-label="删除抄送邮箱 ${escapeHtml(c.email)}" style="border:none;background:transparent;color:#94a3b8;cursor:pointer;font-size:14px;line-height:1;padding:0 2px;">×</button>
      </div>`;
    })
    .join('');

  el.querySelectorAll('.del-cc-chip-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const delId = Number(btn.dataset.id);
      const delEmail = btn.dataset.email || '';
      const keptChecked = new Set(
        Array.from(el.querySelectorAll('input[type="checkbox"]:checked'))
          .map((cb) => cb.value)
          .filter((v) => v !== delEmail)
      );
      btn.disabled = true;
      try {
        const res = await api(`/api/cc-contacts/${delId}`, { method: 'DELETE' });
        state.ccContacts = res.ccContacts || [];
        renderCcSelector(checksContainerId, extraInputId, { preserveChecked: keptChecked, clearExtra: false });
        renderCcContactsList();
        showToast('已删除抄送邮箱', 'success');
      } catch (err) {
        btn.disabled = false;
        showToast(err.message, 'error');
      }
    });
  });
}

function getSelectedCcString(checksContainerId, extraInputId) {
  const checked = Array.from($(checksContainerId)?.querySelectorAll('input[type="checkbox"]:checked') || []).map(
    (cb) => cb.value
  );
  const extra = String($(extraInputId)?.value || '')
    .split(/[,;，；\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.includes('@'));
  return [...new Set([...checked, ...extra])].join(', ');
}

async function sendSingle(dryRun) {
  const c = state.activeComposeCustomer;
  if (!c) return;
  const templateId = Number($('compose-template-select').value) || null;
  const senderId = $('compose-sender-select').value || 'auto';
  const subject = $('compose-subject').value.trim();
  const body = $('compose-body').value.trim();
  const html = $('compose-html')?.value.trim() || '';
  const attachmentIds = getCheckedAttachmentIds('compose-attachments');
  const cc = getSelectedCcString('compose-cc-checks', 'compose-cc-extra');

  try {
    const res = await api('/api/send/single', {
      method: 'POST',
      body: {
        customerId: c.id,
        templateId,
        senderId,
        cc,
        subject,
        body,
        html,
        attachmentIds,
        dryRun,
      },
    });
    showToast(
      dryRun
        ? '🧪 已完成模拟发送并记录日志'
        : `✅ 已通过 ${res.log.sender_email || '指定邮箱'} 成功发送至 ${c.email}`,
      'success'
    );
    $('compose-modal').classList.add('hidden');
    await Promise.all([loadCustomers(), loadAnalysis(), loadMeta()]);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- BATCH MODAL ---
async function openBatchModal() {
  const ids = Array.from(state.selectedIds);
  if (!ids.length) return;
  state.activeBatchId = null;
  $('batch-progress').classList.add('hidden');
  $('batch-execute-btn').disabled = false;
  $('batch-modal').classList.remove('hidden');
  if (state.meta && !state.meta.smtpConfigured) {
    $('batch-dry-run').checked = true;
  }
  renderCcSelector('batch-cc-checks', 'batch-cc-extra');
  await refreshBatchPreview();
}

async function refreshBatchPreview() {
  const customerIds = Array.from(state.selectedIds);
  const templateId = $('batch-template-select').value || 'auto';
  const senderId = $('batch-sender-select').value || 'auto';
  const skipAlreadySent = $('batch-skip-sent').checked;
  const includeIps = $('batch-include-ips').checked;

  const plan = await api('/api/send/batch/preview', {
    method: 'POST',
    body: { customerIds, templateId, senderId, skipAlreadySent, includeIps },
  });

  $('batch-subtitle').textContent = `已选 ${plan.total} 位客户：预计发送 ${plan.readyCount} 封，跳过 ${plan.skippedCount} 位`;
  $('batch-plan-list').innerHTML = plan.items
    .map((item) => {
      return `
        <div class="batch-plan-item ${item.will_send ? '' : 'skipped'}">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong>${escapeHtml(item.name || '未命名')} (${escapeHtml(item.company || '无公司')}) — ${escapeHtml(item.email || '无邮箱')}</strong>
            <div style="display:flex;gap:4px;flex-wrap:wrap;">
              ${
                item.will_send
                  ? `<span class="tag type">${escapeHtml(item.template_name)}</span>
                     <span class="tag sender">📮 ${escapeHtml(item.sender_name)}${item.sender_email ? ` (${escapeHtml(item.sender_email)})` : ''}</span>`
                  : `<span class="tag fail">跳过：${escapeHtml(item.skip_reason)}</span>`
              }
            </div>
          </div>
          ${
            item.will_send
              ? `<div class="muted small" style="margin-top:4px;">主题：${escapeHtml(item.subject)}（${escapeHtml(item.match_reason)}）</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');
}

async function executeBatchSend() {
  const customerIds = Array.from(state.selectedIds);
  const templateId = $('batch-template-select').value || 'auto';
  const senderId = $('batch-sender-select').value || 'auto';
  const skipAlreadySent = $('batch-skip-sent').checked;
  const dryRun = $('batch-dry-run').checked;
  const includeIps = $('batch-include-ips').checked;
  const cc = getSelectedCcString('batch-cc-checks', 'batch-cc-extra');

  $('batch-execute-btn').disabled = true;
  $('batch-progress').classList.remove('hidden');
  $('batch-control-btns').classList.remove('hidden');
  $('batch-pause-btn').classList.remove('hidden');
  $('batch-resume-btn').classList.add('hidden');
  $('batch-progress-fill').style.width = '5%';
  $('batch-progress-text').textContent = '正在启动批量发送任务...';
  $('batch-results-list').innerHTML = '';

  try {
    const job = await api('/api/send/batch', {
      method: 'POST',
      body: { customerIds, templateId, senderId, cc, skipAlreadySent, dryRun, includeIps },
    });
    state.activeBatchId = job.batchId;

    const poll = async () => {
      if (!state.activeBatchId) return;
      const status = await api(`/api/send/batch/${state.activeBatchId}`);
      const pct = status.total ? Math.round((status.processed / status.total) * 100) : 100;
      $('batch-progress-fill').style.width = `${pct}%`;

      if (status.status === 'completed' || status.status === 'canceled') {
        $('batch-control-btns').classList.add('hidden');
        $('batch-progress-text').textContent =
          `${status.status === 'canceled' ? '⏹️ 已手动终止' : '✅ 批量完成'}！实发 ${status.sent} 封，模拟 ${status.simulated} 封，跳过 ${status.skipped} 位，失败 ${status.failed} 封`;
      } else if (status.status === 'paused') {
        $('batch-pause-btn').classList.add('hidden');
        $('batch-resume-btn').classList.remove('hidden');
        $('batch-progress-text').textContent = `⏸️ 已暂停 (${status.processed}/${status.total})，点击「继续」恢复发送`;
      } else {
        $('batch-pause-btn').classList.remove('hidden');
        $('batch-resume-btn').classList.add('hidden');
        $('batch-progress-text').textContent = `正在处理 ${status.processed}/${status.total}（实发 ${status.sent} / 模拟 ${status.simulated} / 失败 ${status.failed}）...`;
      }

      $('batch-results-list').innerHTML = (status.results || [])
        .map((r) => {
          const badge =
            r.status === 'sent'
              ? '✅ 已发'
              : r.status === 'simulated'
                ? '🧪 模拟'
                : r.status === 'skipped'
                  ? '⏭️ 跳过'
                  : '❌ 失败';
          return `<div>${badge} <strong>${escapeHtml(r.name)}</strong> ${r.template_name ? `· ${escapeHtml(r.template_name)}` : ''} ${r.sender_email ? `<span class="tag sender">${escapeHtml(r.sender_email)}</span>` : ''} ${r.reason || r.error ? `<span class="muted">(${escapeHtml(r.reason || r.error)})</span>` : ''}</div>`;
        })
        .join('');

      if (status.status === 'running' || status.status === 'paused') {
        setTimeout(poll, 450);
      } else {
        showToast('批量任务已结束', status.failed > 0 ? 'error' : 'success');
        await Promise.all([loadCustomers(), loadAnalysis(), loadMeta()]);
      }
    };
    setTimeout(poll, 300);
  } catch (err) {
    $('batch-execute-btn').disabled = false;
    showToast(err.message, 'error');
  }
}

// --- TAB 3: TEMPLATES ---
function normalizeProd(val) {
  return String(val || '').trim().replace(/^['"]+|['"]+$/g, '');
}

function parseCommaList(val) {
  return String(val || '')
    .split(/[,，]/)
    .map((x) => normalizeProd(x))
    .filter(Boolean);
}

function renderTemplateProductChips() {
  const container = $('tpl-product-chips');
  if (!container) return;
  const products = (state.meta?.categories?.product || []).map((p) => normalizeProd(p.name)).filter(Boolean);
  const selected = new Set(parseCommaList($('tpl-product-kw').value).map((x) => x.toLowerCase()));

  if (!products.length) {
    container.innerHTML = '<span class="muted small">暂未从 CardCRM 同步到产品分类</span>';
    return;
  }

  container.innerHTML = products
    .map((p) => {
      const isSel = selected.has(p.toLowerCase());
      return `<button type="button" class="product-chip ${isSel ? 'selected' : ''}" data-prod="${escapeHtml(p)}">${
        isSel ? '✓ ' : ''
      }${escapeHtml(p)}</button>`;
    })
    .join('');

  container.querySelectorAll('.product-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const prod = chip.dataset.prod;
      const list = parseCommaList($('tpl-product-kw').value);
      const idx = list.findIndex((x) => x.toLowerCase() === prod.toLowerCase());
      if (idx >= 0) list.splice(idx, 1);
      else list.push(prod);
      $('tpl-product-kw').value = list.join(', ');
      renderTemplateProductChips();
    });
  });
}

function setTemplateEditorMode(mode = 'text') {
  document.querySelectorAll('.tpl-mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-outline', !active);
  });
  $('tpl-text-pane')?.classList.toggle('hidden', mode !== 'text');
  $('tpl-html-pane')?.classList.toggle('hidden', mode !== 'html');
}

function updateTplHtmlBadge() {
  const html = ($('tpl-html')?.value || '').trim();
  const badge = $('tpl-html-badge');
  if (!badge) return;
  const hasImg = /<img\b/i.test(html);
  badge.textContent = !html ? '无' : hasImg ? '含图HTML' : '有HTML';
}

function syncPlainTextToTemplateHtml(force = false) {
  const ta = $('tpl-html');
  if (!ta) return;
  if (!force && ta.value.trim()) return;
  const text = $('tpl-body')?.value || '';
  const htmlBody = plainTextToHtmlSnippet(text).replace(
    /\{\{\s*sender_signature\s*\}\}/g,
    '<div style="margin-top:12px;">{{sender_signature}}</div>'
  );
  ta.value = htmlBody;
  updateTplHtmlBadge();
}

function embedAttachmentImageIntoTemplate(attId) {
  const att = state.attachments.find((a) => a.id === Number(attId));
  if (!att) return;
  // Ensure attachment checkbox is checked too
  const cb = $(`tpl-attachment-checks`)?.querySelector(`input[type="checkbox"][value="${att.id}"]`);
  if (cb) cb.checked = true;

  if (!$('tpl-html').value.trim()) {
    syncPlainTextToTemplateHtml(true);
  }
  setTemplateEditorMode('html');
  const imgTag = `\n<p>${buildClientImgTagHtml(att, 520, 'border-radius:6px;')}</p>\n`;
  insertHtmlIntoEditor('tpl-html', imgTag);
  updateTplHtmlBadge();
  scheduleTemplatePreview(50);
  $('tpl-preview-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  showToast(`已将图片「${att.original_name}」插入模板正文 HTML，点击「保存模板与绑定」即可生效`, 'success');
}

function scheduleTemplatePreview(delay = 220) {
  if (state.tplPreviewTimer) clearTimeout(state.tplPreviewTimer);
  state.tplPreviewTimer = setTimeout(() => {
    refreshTemplatePreview().catch(() => {});
  }, delay);
}

function renderSignatureStatusBar(sigStatus, res, senderText) {
  if (!sigStatus) return;
  if (res.signature) {
    sigStatus.className = 'signature-status-bar ok small';
    sigStatus.innerHTML = `<strong>✍️ 当前发件箱签名效果（${escapeHtml(senderText)}）：</strong><div class="signature-preview-body" style="margin-top:4px;">${signatureToPreviewHtml(
      res.signature
    )}</div>`;
  } else if (/<img\b|signature|regards/i.test(res.previewHtml || '')) {
    sigStatus.className = 'signature-status-bar small';
    sigStatus.innerHTML = `<strong>✍️ 签名说明：</strong>当前所选发件箱未单独设置「专属签名」字段，模板正文自带结尾落款/HTML 签名；如需统一配置公司 Logo 或联系方式签名，请在「多发件邮箱管理」或「设置」中配置。`;
  } else {
    sigStatus.className = 'signature-status-bar warn small';
    sigStatus.innerHTML = `⚠️ 当前选定发件邮箱（${escapeHtml(senderText)}）尚未填写签名，<code>{{sender_signature}}</code> 当前解析为空；请前往「多发件邮箱管理」或「设置」上传签名图片/联系方式，或直接点击上方「✍️ 插入签名图片」/「🖼️ 插入图片到正文」。`;
  }
}

function renderPreviewAttachmentsStrip(attStrip, res, { htmlTextareaId, onEmbed, onResize }) {
  if (!attStrip) return;
  const atts = res.attachments || [];
  const manualHtml = $(htmlTextareaId)?.value || '';
  const inlineSet = new Set(Array.isArray(res.inlineImageIds) ? res.inlineImageIds : []);

  if (!atts.length) {
    attStrip.classList.add('hidden');
    attStrip.innerHTML = '';
    return;
  }

  attStrip.classList.remove('hidden');
  attStrip.innerHTML = atts
    .map((a) => {
      const isImg = isImageMime(a.mime_type, a.original_name);
      const embedded = inlineSet.has(Number(a.id)) || manualHtml.includes(`/api/attachments/${a.id}/content`);
      const curW = isImg ? getEmbeddedImgWidthFromHtml(manualHtml, a.id) : null;
      const natInfo = isImg && a.natural_width && a.natural_height ? `原图 ${a.natural_width}×${a.natural_height}` : '';
      const sizePresets = [180, 260, 320, 480, 560];
      return `
        <div class="att-thumb-card" style="flex-wrap:wrap;">
          ${isImg ? `<img src="/api/attachments/${a.id}/content" class="att-thumb-img" alt="" />` : '<span>📎</span>'}
          <div>
            <div class="bold">${escapeHtml(a.original_name)}</div>
            <div class="muted" style="font-size:0.75rem;">${
              isImg
                ? `${embedded ? `已内嵌在正文${curW ? ` · 实际宽度 ${curW}px` : ''}` : '图片附件（文末自动内联，与预览 1:1 一致）'}${natInfo ? ` · ${natInfo}` : ''}`
                : '文档附件'
            }</div>
          </div>
          ${
            isImg && embedded && manualHtml.includes(`/api/attachments/${a.id}/content`)
              ? `<div class="btn-row" style="gap:4px;margin-left:auto;">
                  ${sizePresets
                    .map(
                      (pw) =>
                        `<button type="button" class="btn btn-sm ${curW === pw ? 'btn-primary' : 'btn-outline'} tpl-img-resize-btn" data-att-id="${a.id}" data-width="${pw}" style="padding:2px 6px;font-size:0.72rem;">${pw}px</button>`
                    )
                    .join('')}
                  ${
                    a.natural_width
                      ? `<button type="button" class="btn btn-sm ${curW === a.natural_width ? 'btn-primary' : 'btn-outline'} tpl-img-resize-btn" data-att-id="${a.id}" data-width="${a.natural_width}" style="padding:2px 6px;font-size:0.72rem;">原宽(${a.natural_width}px)</button>`
                      : ''
                  }
                </div>`
              : ''
          }
          ${isImg && !embedded ? `<button type="button" class="btn btn-sm btn-outline preview-embed-btn" data-att-id="${a.id}">嵌入正文指定位置</button>` : ''}
        </div>
      `;
    })
    .join('');

  attStrip.querySelectorAll('.preview-embed-btn').forEach((btn) => {
    btn.addEventListener('click', () => onEmbed(Number(btn.dataset.attId)));
  });
  attStrip.querySelectorAll('.tpl-img-resize-btn').forEach((btn) => {
    btn.addEventListener('click', () => onResize(Number(btn.dataset.attId), Number(btn.dataset.width)));
  });
}

async function refreshTemplatePreview() {
  const frame = $('tpl-preview-frame');
  if (!frame) return;
  const customerId = $('tpl-preview-customer-select')?.value || '';
  const attachmentIds = getCheckedAttachmentIds('tpl-attachment-checks');
  const payload = {
    subject_template: $('tpl-subject')?.value || '',
    body_template: $('tpl-body')?.value || '',
    html_template: $('tpl-html')?.value || '',
    default_sender_id: $('tpl-default-sender')?.value || null,
    attachment_ids: attachmentIds.join(', '),
    customerId: customerId ? Number(customerId) : null,
    includeIps: true,
  };
  try {
    const res = await api('/api/templates/preview', { method: 'POST', body: payload });
    const senderText = res.sender ? `${res.sender.name} <${res.sender.email}>` : res.sender_email || '全局默认设置';
    $('tpl-preview-meta').textContent = `发件人：${senderText} · 主题：${res.subject || '(空)'} · 模式：${
      res.hasHtmlTemplate ? 'HTML 富文本（支持图片与签名）' : '纯文本 + 自动排版预览'
    }`;

    renderSignatureStatusBar($('tpl-signature-status'), res, senderText);
    frame.srcdoc = wrapEmailPreviewDoc(res.previewHtml || plainTextToHtmlSnippet(res.body || ''));
    renderPreviewAttachmentsStrip($('tpl-preview-attachments'), res, {
      htmlTextareaId: 'tpl-html',
      onEmbed: (aid) => embedAttachmentImageIntoTemplate(aid),
      onResize: (aid, w) => {
        if (updateEmbeddedImgWidthInTextarea('tpl-html', aid, w)) {
          updateTplHtmlBadge();
          scheduleTemplatePreview(30);
          showToast(`已调整图片发送宽度为 ${w}px（预览与实收邮件一致），记得点击「保存模板与绑定」`, 'success');
        }
      },
    });
  } catch (err) {
    $('tpl-preview-meta').textContent = `预览生成失败：${err.message}`;
  }
}

function renderTemplatesTab() {
  const custSel = $('tpl-preview-customer-select');
  if (custSel) {
    const prevVal = custSel.value;
    custSel.innerHTML = '<option value="">示例客户：Alexander Reece (Copper US / IPS GAS)</option>';
    for (const c of (state.customers || []).slice(0, 40)) {
      const opt = document.createElement('option');
      opt.value = String(c.id);
      opt.textContent = `${c.name || '未命名'} · ${c.company || c.email || ''} (${c.needed_product || c.contact_type || '默认'})`;
      custSel.appendChild(opt);
    }
    if (prevVal && Array.from(custSel.options).some((o) => o.value === prevVal)) {
      custSel.value = prevVal;
    }
  }

  const list = $('template-list');
  list.innerHTML = state.templates
    .map((t) => {
      const activeClass = t.id === state.activeTemplateId ? 'active' : '';
      const inactiveClass = t.is_active ? '' : 'inactive';
      const prods = parseCommaList(t.match_product_keywords);
      const boundSender = t.default_sender_id ? state.senders.find((s) => s.id === t.default_sender_id) : null;
      const attCount = parseCommaList(t.attachment_ids).length;
      const hasHtml = Boolean(String(t.html_template || '').trim());
      const hasImg = /<img\b/i.test(t.html_template || '');
      return `
        <div class="tpl-item ${activeClass} ${inactiveClass}" data-id="${t.id}">
          <div class="tpl-item-title">${escapeHtml(t.name)}</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            ${
              t.template_type === 'holiday'
                ? `<span class="tag sim">🎉 节假日祝福</span>`
                : t.template_type === 'event'
                  ? `<span class="tag type">🎪 展会/拜访</span>`
                  : ''
            }
            ${t.target_countries ? `<span class="tag region">${escapeHtml(t.target_countries)}</span>` : ''}
            ${
              prods.length
                ? prods.slice(0, 4).map((p) => `<span class="tag product">${escapeHtml(p)}</span>`).join('') +
                  (prods.length > 4 ? `<span class="tag product">+${prods.length - 4}</span>` : '')
                : ''
            }
            ${hasImg ? '<span class="tag sent">🖼️ 含图文</span>' : hasHtml ? '<span class="tag">🎨 HTML</span>' : ''}
            ${attCount ? `<span class="tag">📎 ${attCount}</span>` : ''}
            ${boundSender ? `<span class="tag sender">📮 ${escapeHtml(boundSender.email)}</span>` : ''}
            ${t.match_contact_type ? `<span class="tag type">${escapeHtml(t.match_contact_type)}</span>` : ''}
            ${t.is_default ? `<span class="tag sim">默认兜底</span>` : ''}
            ${!t.is_active ? `<span class="tag fail">已停用</span>` : ''}
            <span class="tag">优先级 ${t.priority}</span>
          </div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.tpl-item').forEach((item) => {
    item.addEventListener('click', () => fillTemplateForm(Number(item.dataset.id)));
  });

  if (!state.activeTemplateId && state.templates.length) {
    fillTemplateForm(state.templates[0].id);
  } else if (state.activeTemplateId) {
    fillTemplateForm(state.activeTemplateId);
  }

  renderAttachmentLibrary();
}

function fillTemplateForm(id) {
  const t = state.templates.find((x) => x.id === id);
  if (!t) return;
  state.activeTemplateId = t.id;
  document.querySelectorAll('#template-list .tpl-item').forEach((el) => el.classList.toggle('active', Number(el.dataset.id) === t.id));

  $('tpl-editor-title').textContent = `编辑模板：${t.name}`;
  $('tpl-id').value = String(t.id);
  $('tpl-name').value = t.name;
  if ($('tpl-type')) {
    $('tpl-type').value = ['holiday', 'event'].includes(t.template_type) ? t.template_type : 'outreach';
  }
  if ($('tpl-target-countries')) $('tpl-target-countries').value = t.target_countries || '';
  $('tpl-priority').value = t.priority;

  const ctSelect = $('tpl-contact-type-select');
  const hasOpt = Array.from(ctSelect.options).some((o) => o.value === t.match_contact_type);
  ctSelect.value = hasOpt ? t.match_contact_type : '';
  $('tpl-contact-type-custom').value = hasOpt ? '' : t.match_contact_type || '';
  $('tpl-default-sender').value = t.default_sender_id ? String(t.default_sender_id) : '';

  $('tpl-product-kw').value = t.match_product_keywords || '';
  renderTemplateProductChips();
  $('tpl-tag-kw').value = t.match_tag_keywords || '';
  $('tpl-desc').value = t.description || '';
  $('tpl-active').checked = Boolean(t.is_active);
  $('tpl-default').checked = Boolean(t.is_default);
  $('tpl-subject').value = t.subject_template || '';
  $('tpl-body').value = t.body_template || '';
  $('tpl-html').value = t.html_template || '';
  updateTplHtmlBadge();
  setTemplateEditorMode(t.html_template && /<img\b/i.test(t.html_template) ? 'html' : 'text');

  const attIds = new Set(
    String(t.attachment_ids || '')
      .split(/[,，]/)
      .map((x) => Number(x.trim()))
      .filter(Boolean)
  );
  renderAttachmentCheckboxes('tpl-attachment-checks', attIds);

  $('tpl-dup-btn').classList.remove('hidden');
  $('tpl-del-btn').classList.remove('hidden');
  scheduleTemplatePreview(30);
}

function startNewTemplate() {
  state.activeTemplateId = null;
  document.querySelectorAll('#template-list .tpl-item').forEach((el) => el.classList.remove('active'));
  $('tpl-editor-title').textContent = '新建开发信模板';
  $('tpl-id').value = '';
  $('tpl-name').value = '';
  if ($('tpl-type')) $('tpl-type').value = 'outreach';
  if ($('tpl-target-countries')) $('tpl-target-countries').value = '';
  $('tpl-priority').value = '100';
  $('tpl-contact-type-select').value = '';
  $('tpl-contact-type-custom').value = '';
  $('tpl-default-sender').value = '';
  $('tpl-product-kw').value = '';
  renderTemplateProductChips();
  $('tpl-tag-kw').value = '';
  $('tpl-desc').value = '';
  $('tpl-active').checked = true;
  $('tpl-default').checked = false;
  $('tpl-subject').value = 'Cooperation Inquiry from {{sender_company}} for {{company_or_team}}';
  $('tpl-body').value = `Dear {{greeting_name}},\n\nIt was great connecting with you{{company_clause}}.\n\n{{ai_hook}}\n\n{{product_interest_sentence}}\n\nBest regards,\n{{sender_name}}\n{{sender_company}}\n{{sender_signature}}`;
  $('tpl-html').value = '';
  updateTplHtmlBadge();
  setTemplateEditorMode('text');
  renderAttachmentCheckboxes('tpl-attachment-checks', new Set());
  $('tpl-dup-btn').classList.add('hidden');
  $('tpl-del-btn').classList.add('hidden');
  scheduleTemplatePreview(30);
}

function renderAttachmentLibrary() {
  const el = $('attachment-library');
  if (!state.attachments.length) {
    el.innerHTML = '<div class="muted small">暂未上传任何附件。你可以上传产品手册 PDF、报价表、签名 Logo 或产品图片。</div>';
    return;
  }
  el.innerHTML = state.attachments
    .map((a) => {
      const isImg = isImageMime(a.mime_type, a.original_name);
      return `
      <div class="att-row">
        <div style="display:flex;align-items:center;gap:10px;">
          ${isImg ? `<img src="/api/attachments/${a.id}/content" class="att-thumb-img" alt="" />` : '<span>📎</span>'}
          <div>
            <strong>${escapeHtml(a.original_name)}</strong>
            <div class="muted small">${(a.size / 1024).toFixed(1)} KB${a.is_inline ? ' · 内嵌图片' : ''}</div>
          </div>
        </div>
        <div class="btn-row">
          ${isImg ? `<button type="button" class="btn btn-sm btn-outline lib-embed-btn" data-id="${a.id}">🖼️ 插入当前模板</button>` : ''}
          <button class="btn btn-sm btn-danger del-att-btn" data-id="${a.id}">删除</button>
        </div>
      </div>`;
    })
    .join('');

  el.querySelectorAll('.lib-embed-btn').forEach((btn) => {
    btn.addEventListener('click', () => embedAttachmentImageIntoTemplate(Number(btn.dataset.id)));
  });

  el.querySelectorAll('.del-att-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const delId = Number(btn.dataset.id);
      const checkedBefore = new Set(getCheckedAttachmentIds('tpl-attachment-checks').filter((x) => x !== delId));
      const res = await api(`/api/attachments/${delId}`, { method: 'DELETE' });
      state.attachments = res.attachments || [];
      if (res.templates) state.templates = res.templates;
      // Clean dead <img> reference from current editor HTML without overwriting other unsaved edits
      const deadImgRe = new RegExp(
        `<p\\b[^>]*>\\s*<img\\b[^>]*src=["'][^"']*\\/api\\/attachments\\/${delId}\\/content[^"']*["'][^>]*>\\s*<\\/p>|<img\\b[^>]*src=["'][^"']*\\/api\\/attachments\\/${delId}\\/content[^"']*["'][^>]*>`,
        'gi'
      );
      if ($('tpl-html')) {
        $('tpl-html').value = $('tpl-html').value.replace(deadImgRe, '').trim();
        updateTplHtmlBadge();
      }
      if ($('holiday-html-input')) {
        $('holiday-html-input').value = $('holiday-html-input').value.replace(deadImgRe, '').trim();
        updateHolidayHtmlBadge();
      }
      const holCheckedBefore = new Set(getCheckedAttachmentIds('holiday-attachment-checks').filter((x) => x !== delId));
      renderAttachmentCheckboxes('tpl-attachment-checks', checkedBefore);
      renderAttachmentCheckboxes('holiday-attachment-checks', holCheckedBefore);
      renderAttachmentLibrary();
      scheduleTemplatePreview(30);
      showToast('附件已删除并自动清理失效图片引用');
    });
  });
}

// --- TAB 4: MULTI SENDER MAILBOXES ---
function renderSendersTab() {
  const list = $('sender-list');
  if (!state.senders.length) {
    list.innerHTML = '<div class="muted small" style="padding:14px;">尚未添加指定发件邮箱。请在右侧填写不同业务的发件邮箱配置。</div>';
  } else {
    list.innerHTML = state.senders
      .map((s) => {
        const activeClass = s.id === state.activeSenderId ? 'active' : '';
        return `
          <div class="tpl-item ${activeClass} ${s.is_active ? '' : 'inactive'}" data-id="${s.id}">
            <div class="tpl-item-title">${escapeHtml(s.name)}</div>
            <div class="muted small">${escapeHtml(s.email)} (${escapeHtml(s.smtp_host)})</div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px;">
              ${s.bound_categories ? `<span class="tag sender">路由：${escapeHtml(s.bound_categories)}</span>` : ''}
              ${s.is_default ? '<span class="tag type">默认邮箱</span>' : ''}
              ${!s.is_active ? '<span class="tag fail">已停用</span>' : ''}
            </div>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('.tpl-item').forEach((el) => {
      el.addEventListener('click', () => fillSenderForm(Number(el.dataset.id)));
    });
  }

  // SMTP presets for sender editor
  const bar = $('snd-preset-bar');
  bar.innerHTML = Object.entries(state.meta?.presets || {})
    .map(([k, p]) => `<button type="button" class="btn btn-sm btn-outline snd-preset-btn" data-key="${k}">${escapeHtml(p.label)}</button>`)
    .join('');
  bar.querySelectorAll('.snd-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = state.meta.presets[btn.dataset.key];
      if (!p) return;
      $('snd-host').value = p.host;
      $('snd-port').value = String(p.port);
      $('snd-secure').checked = Boolean(p.secure);
      showToast(`已填入 ${p.label} 参数`);
    });
  });

  if (state.activeSenderId) fillSenderForm(state.activeSenderId);
}

function fillSenderForm(id) {
  const s = state.senders.find((x) => x.id === id);
  if (!s) return;
  state.activeSenderId = s.id;
  document.querySelectorAll('#sender-list .tpl-item').forEach((el) => el.classList.toggle('active', Number(el.dataset.id) === s.id));

  $('sender-editor-title').textContent = `编辑发件邮箱：${s.name}`;
  $('snd-id').value = String(s.id);
  $('snd-name').value = s.name;
  $('snd-email').value = s.email;
  $('snd-host').value = s.smtp_host;
  $('snd-port').value = String(s.smtp_port);
  $('snd-secure').checked = Boolean(s.smtp_secure);
  $('snd-user').value = s.smtp_user;
  $('snd-pass').value = s.smtp_pass || '';
  if ($('snd-imap-host')) $('snd-imap-host').value = s.imap_host || '';
  if ($('snd-imap-port')) $('snd-imap-port').value = String(s.imap_port || 993);
  if ($('snd-imap-user')) $('snd-imap-user').value = s.imap_user || '';
  if ($('snd-imap-pass')) $('snd-imap-pass').value = s.imap_pass || '';
  if ($('snd-imap-secure')) $('snd-imap-secure').checked = s.imap_secure !== false;
  $('snd-sender-name').value = s.sender_name || '';
  $('snd-sender-company').value = s.sender_company || '';
  $('snd-bound-cats').value = s.bound_categories || '';
  $('snd-reply-to').value = s.reply_to || '';
  $('snd-signature').value = s.signature || '';
  if ($('snd-signature-preview')) $('snd-signature-preview').innerHTML = signatureToPreviewHtml(s.signature || '');
  $('snd-active').checked = Boolean(s.is_active);
  $('snd-default').checked = Boolean(s.is_default);

  $('sender-del-btn').classList.remove('hidden');
  $('snd-test-btn').classList.remove('hidden');
  $('snd-test-imap-btn')?.classList.remove('hidden');
  $('snd-test-send-row').classList.remove('hidden');
  $('snd-test-result').textContent = '';
}

function startNewSender() {
  state.activeSenderId = null;
  document.querySelectorAll('#sender-list .tpl-item').forEach((el) => el.classList.remove('active'));
  $('sender-editor-title').textContent = '新增指定发件邮箱';
  $('snd-id').value = '';
  $('snd-name').value = '';
  $('snd-email').value = '';
  $('snd-host').value = '';
  $('snd-port').value = '465';
  $('snd-secure').checked = true;
  $('snd-user').value = '';
  $('snd-pass').value = '';
  if ($('snd-imap-host')) $('snd-imap-host').value = '';
  if ($('snd-imap-port')) $('snd-imap-port').value = '993';
  if ($('snd-imap-user')) $('snd-imap-user').value = '';
  if ($('snd-imap-pass')) $('snd-imap-pass').value = '';
  if ($('snd-imap-secure')) $('snd-imap-secure').checked = true;
  $('snd-sender-name').value = '';
  $('snd-sender-company').value = 'ZEP Tech';
  $('snd-bound-cats').value = '';
  $('snd-reply-to').value = '';
  $('snd-signature').value = '';
  if ($('snd-signature-preview')) $('snd-signature-preview').innerHTML = signatureToPreviewHtml('');
  $('snd-active').checked = true;
  $('snd-default').checked = false;
  $('sender-del-btn').classList.add('hidden');
  $('snd-test-btn').classList.add('hidden');
  $('snd-test-imap-btn')?.classList.add('hidden');
  $('snd-test-send-row').classList.add('hidden');
  $('snd-test-result').textContent = '';
}

// --- TAB 5: LOGS ---
async function loadLogs() {
  const params = new URLSearchParams();
  const q = $('log-filter-q').value.trim();
  const status = $('log-filter-status').value;
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  const data = await api(`/api/logs?${params.toString()}`);
  state.logs = data.logs || [];
  $('nav-log-count').textContent = state.logs.length;

  const list = $('logs-list');
  if (!state.logs.length) {
    list.innerHTML = '<div class="muted" style="text-align:center;padding:24px;">暂无发送记录</div>';
    return;
  }

  list.innerHTML = state.logs
    .map((l) => {
      const badge =
        l.status === 'sent'
          ? '<span class="tag sent">✅ 已发送</span>'
          : l.status === 'simulated'
            ? '<span class="tag sim">🧪 模拟测试</span>'
            : '<span class="tag fail">❌ 失败</span>';
      return `
        <div class="log-row" data-id="${l.id}">
          <div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              ${badge}
              <strong>${escapeHtml(l.customer_name || '未命名')} (${escapeHtml(l.customer_email)})</strong>
              ${l.sender_email ? `<span class="tag sender">发自：${escapeHtml(l.sender_email)}</span>` : ''}
            </div>
            <div class="small" style="margin-top:4px;">主题：${escapeHtml(l.subject)}</div>
            <div class="muted small">模板：${escapeHtml(l.template_name)} · ${escapeHtml(l.match_reason)}${l.cc_emails ? ` · 抄送：${escapeHtml(l.cc_emails)}` : ''}${l.sent_by ? ` · 操作人：${escapeHtml(l.sent_by)}` : ''}</div>
          </div>
          <div class="muted small">${escapeHtml(l.created_at)}</div>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.log-row').forEach((row) => {
    row.addEventListener('click', () => {
      const log = state.logs.find((x) => x.id === Number(row.dataset.id));
      if (!log) return;
      $('log-modal-title').textContent = `发送详情 · ${log.customer_name || log.customer_email}`;
      $('log-modal-body').innerHTML = `
        <div class="form-stack">
          <div><strong>收件人：</strong>${escapeHtml(log.customer_name)} &lt;${escapeHtml(log.customer_email)}&gt; (${escapeHtml(log.customer_company)})</div>
          ${log.cc_emails ? `<div><strong>抄送 (CC)：</strong>${escapeHtml(log.cc_emails)}</div>` : ''}
          <div><strong>指定发件箱：</strong>${escapeHtml(log.sender_account_name || '默认')} &lt;${escapeHtml(log.sender_email || '未记录')}&gt;</div>
          <div><strong>匹配模板：</strong>${escapeHtml(log.template_name)}（${escapeHtml(log.match_reason)}）</div>
          <div><strong>状态：</strong>${escapeHtml(log.status)} ${log.error_message ? `— <span style="color:#dc2626">${escapeHtml(log.error_message)}</span>` : ''}</div>
          <div><strong>主题：</strong>${escapeHtml(log.subject)}</div>
          <pre style="white-space:pre-wrap;background:#f8fafc;padding:12px;border-radius:10px;border:1px solid var(--border);font-family:inherit;margin:0;">${escapeHtml(log.body)}</pre>
        </div>
      `;
      $('log-modal').classList.remove('hidden');
    });
  });
}

// --- FOLLOW-UP TRACKING TAB ---
async function loadFollowups() {
  const params = new URLSearchParams();
  const q = $('fu-filter-q').value.trim();
  const status = $('fu-filter-status').value;
  const due = $('fu-filter-due').checked;
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (due) params.set('dueOnly', 'true');

  try {
    const data = await api(`/api/followups?${params.toString()}`);
    state.followups = data.followups || [];
    state.followupSteps = data.steps || [];
    state.inboundEvents = data.inboundEvents || [];
    const st = data.stats || {};
    $('fu-stat-active').textContent = st.active || 0;
    if ($('fu-stat-deferred')) $('fu-stat-deferred').textContent = st.deferred || 0;
    $('fu-stat-due').textContent = st.due || 0;
    $('fu-stat-replied').textContent = st.replied || 0;
    if ($('fu-stat-bounced')) $('fu-stat-bounced').textContent = st.bounced || 0;
    $('fu-stat-completed').textContent = st.completed || 0;
    $('nav-followup-count').textContent = st.due > 0 ? `${st.due}到期` : st.active || 0;

    $('fu-auto-enroll').checked = data.config?.followup_auto_enroll !== false;
    $('fu-auto-send').checked = Boolean(data.config?.followup_auto_send);
    if ($('fu-imap-enabled')) $('fu-imap-enabled').checked = data.config?.imap_monitor_enabled !== false;
    if ($('fu-work-hours-only')) $('fu-work-hours-only').checked = data.config?.followup_work_hours_only !== false;
    if ($('fu-use-ai')) $('fu-use-ai').checked = data.config?.followup_use_ai !== false;
    if ($('fu-work-start')) $('fu-work-start').value = String(data.config?.followup_work_start_hour ?? 9);
    if ($('fu-work-end')) $('fu-work-end').value = String(data.config?.followup_work_end_hour ?? 18);
    if ($('fu-ooo-days')) $('fu-ooo-days').value = String(data.config?.ooo_defer_days ?? 5);
    if ($('fu-notify-emails')) $('fu-notify-emails').value = data.config?.reply_notify_emails || '';
    if ($('fu-imap-last-summary')) {
      $('fu-imap-last-summary').textContent = data.config?.imap_last_scan_at
        ? `上次 IMAP 扫描 (${data.config.imap_last_scan_at})：${data.config.imap_last_scan_summary || ''}`
        : '后台将每 15 分钟自动扫描活跃发件箱收件列表（也可点击右侧「立即扫描 IMAP 回复」）';
    }

    renderFollowupSteps();
    renderFollowupsList();
    renderInboundEvents();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderFollowupSteps() {
  const box = $('followup-steps-list');
  if (!box) return;
  box.innerHTML = (state.followupSteps || [])
    .map(
      (s, idx) => `
      <div class="user-row fu-step-row" data-idx="${idx}">
        <div class="form-grid-2">
          <label>第 ${idx + 1} 轮名称
            <input type="text" class="fu-step-name" value="${escapeHtml(s.name || `第 ${idx + 1} 次跟进`)}" />
          </label>
          <div style="display:flex;gap:8px;align-items:flex-end;">
            <label style="flex:1;">间隔天数（发送后第几天回复）
              <input type="number" class="fu-step-days" min="1" value="${Number(s.delay_days) || 3}" />
            </label>
            <label class="checkbox-inline" style="padding-bottom:8px;">
              <input type="checkbox" class="fu-step-quote" ${s.include_quote ? 'checked' : ''} />
              <span>引用原邮件</span>
            </label>
            ${
              state.followupSteps.length > 1
                ? `<button type="button" class="btn btn-sm btn-danger fu-del-step-btn" data-idx="${idx}" style="margin-bottom:2px;">删除</button>`
                : ''
            }
          </div>
        </div>
        <label>跟踪回复正文模板
          <textarea class="fu-step-body" rows="4">${escapeHtml(s.body_template || '')}</textarea>
        </label>
      </div>`
    )
    .join('');

  box.querySelectorAll('.fu-del-step-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      state.followupSteps.splice(idx, 1);
      renderFollowupSteps();
    });
  });
}

async function saveFollowupSteps() {
  const rows = Array.from(document.querySelectorAll('.fu-step-row'));
  const steps = rows.map((row, idx) => ({
    step_order: idx + 1,
    name: row.querySelector('.fu-step-name').value.trim(),
    delay_days: Number(row.querySelector('.fu-step-days').value) || 3,
    include_quote: row.querySelector('.fu-step-quote').checked,
    body_template: row.querySelector('.fu-step-body').value.trim(),
    is_active: true,
  }));
  try {
    await api('/api/followups/steps', {
      method: 'PUT',
      body: {
        steps,
        followup_auto_enroll: $('fu-auto-enroll').checked,
        followup_auto_send: $('fu-auto-send').checked,
        imap_monitor_enabled: $('fu-imap-enabled')?.checked,
        followup_work_hours_only: $('fu-work-hours-only')?.checked,
        followup_use_ai: $('fu-use-ai')?.checked,
        followup_work_start_hour: Number($('fu-work-start')?.value || 9),
        followup_work_end_hour: Number($('fu-work-end')?.value || 18),
        ooo_defer_days: Number($('fu-ooo-days')?.value || 5),
        reply_notify_emails: $('fu-notify-emails')?.value.trim() || '',
      },
    });
    await loadFollowups();
    showToast('回复监控与定时跟踪规则已保存', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderInboundEvents() {
  const box = $('inbound-events-list');
  if (!box) return;
  const evts = state.inboundEvents || [];
  if (!evts.length) {
    box.innerHTML = '<div class="muted small" style="padding:12px;">暂无 IMAP 扫描匹配到的客户来信记录。</div>';
    return;
  }
  box.innerHTML = evts
    .map((e) => {
      const badge =
        e.intent === 'human_reply'
          ? '<span class="tag sent">✅ 真人回复</span>'
          : e.intent === 'out_of_office'
            ? '<span class="tag sim">🕒 休假顺延</span>'
            : e.intent === 'bounce'
              ? '<span class="tag fail">🚫 系统退信</span>'
              : '<span class="tag">ℹ️ 无关来信</span>';
      return `
        <div class="log-row" style="cursor:default;">
          <div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              ${badge}
              <strong>${escapeHtml(e.customer_company || e.customer_name || e.from_email)}</strong>
              <span class="muted small">(${escapeHtml(e.from_email)})</span>
            </div>
            <div class="small" style="margin-top:4px;">主题：${escapeHtml(e.subject || '(无主题)')}</div>
            <div class="muted small">AI 判定：${escapeHtml(e.ai_reason || '')} · 处理：${escapeHtml(e.action_taken || '')}</div>
          </div>
          <div class="muted small">${escapeHtml(e.received_at || e.created_at)}</div>
        </div>
      `;
    })
    .join('');
}

function renderFollowupsList() {
  const box = $('followups-list');
  if (!state.followups.length) {
    box.innerHTML =
      '<div class="card muted" style="text-align:center;padding:34px;">暂无客户跟进记录。首次开发信发出后，系统会自动记入跟进表并跟踪回复、退信与后续轮次。</div>';
    return;
  }

  box.innerHTML = state.followups
    .map((f) => {
      const isDue = Boolean(f.is_due);
      const statusBadge =
        f.status === 'replied'
          ? '<span class="tag sent">✅ 已回复</span>'
          : f.status === 'bounced'
            ? '<span class="tag fail">🚫 退信</span>'
            : f.status === 'completed'
              ? '<span class="tag type">🏁 已结束</span>'
              : f.status === 'paused'
                ? '<span class="tag sim">⏸️ 已暂停</span>'
                : f.status === 'deferred'
                  ? `<span class="tag sim">${isDue ? '⏰ 顺延已到期' : '🕒 顺延（休假）'}</span>`
                  : isDue
                    ? '<span class="tag fail">⏰ 待跟进（已到期）</span>'
                    : '<span class="tag product">⏳ 待跟进</span>';

      const canFollow = f.status === 'active' || f.status === 'deferred' || f.status === 'paused';

      return `
        <div class="analysis-card" data-id="${f.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
            <div class="cust-name">
              <span>${escapeHtml(f.customer_name || f.customer_email)}</span>
              ${f.customer_company ? `<span class="muted small">(${escapeHtml(f.customer_company)})</span>` : ''}
              ${statusBadge}
              <span class="tag">跟进轮次：${f.current_round} / ${f.max_rounds}</span>
              ${f.sender_email ? `<span class="tag sender">📮 ${escapeHtml(f.sender_email)}</span>` : ''}
            </div>
            <div class="btn-row">
              ${
                canFollow
                  ? `<button class="btn btn-sm btn-primary fu-preview-btn" data-id="${f.id}">✉️ 预览并跟进</button>
                     <button class="btn btn-sm btn-outline fu-days-btn" data-id="${f.id}">📅 改间隔天数</button>
                     <button class="btn btn-sm btn-outline fu-replied-btn" data-id="${f.id}">✅ 标为已回复</button>
                     <button class="btn btn-sm btn-outline fu-toggle-btn" data-id="${f.id}" data-status="${f.status}">${
                       f.status === 'paused' ? '▶️ 恢复' : '⏸️ 暂停'
                     }</button>`
                  : ''
              }
            </div>
          </div>
          <div class="small">
            <strong>首封主题：</strong>${escapeHtml(f.original_subject)}
            <span class="muted"> · 客户邮箱：${escapeHtml(f.customer_email)}</span>
          </div>
          <div class="small muted">
            首封发送：${escapeHtml(f.original_sent_at || '-')} ·
            最后联系：<strong>${escapeHtml(f.last_contact_at || f.original_sent_at || '-')}</strong> ·
            ${f.next_followup_at ? `下次预定跟进：<strong>${escapeHtml(f.next_followup_at)}</strong>` : '已停止后续跟进'}
            ${f.custom_interval_days ? `（自定义每 ${f.custom_interval_days} 天）` : ''}
          </div>
          ${
            f.root_message_id
              ? `<div class="muted small">首封 Message-ID：<code>${escapeHtml(f.root_message_id)}</code></div>`
              : ''
          }
          ${
            f.reply_snippet || f.bounce_reason
              ? `<div class="small" style="background:#f8fafc;border:1px solid var(--border);padding:7px 10px;border-radius:8px;margin-top:4px;">
                   <strong>${f.status === 'bounced' ? '🚫 退信原因：' : f.status === 'deferred' ? '🕒 休假自动回复摘要：' : '💬 客户回复摘要：'}</strong>
                   ${escapeHtml(f.bounce_reason || f.reply_snippet)}
                 </div>`
              : ''
          }
          ${f.last_error ? `<div class="small" style="color:#dc2626">上次错误：${escapeHtml(f.last_error)}</div>` : ''}
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('.fu-preview-btn').forEach((btn) => {
    btn.addEventListener('click', () => openFollowupPreview(Number(btn.dataset.id)));
  });

  box.querySelectorAll('.fu-days-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const cur = state.followups.find((x) => x.id === id);
      const input = prompt('请输入该客户每轮跟踪间隔天数（例如：3、5、7）：', String(cur?.custom_interval_days || 5));
      if (!input) return;
      const days = Number(input);
      if (!Number.isFinite(days) || days < 1) {
        showToast('请输入大于 0 的整数天数', 'error');
        return;
      }
      await api(`/api/followups/${id}`, {
        method: 'PUT',
        body: { custom_interval_days: Math.round(days) },
      });
      await loadFollowups();
      showToast(`已调整为每 ${Math.round(days)} 天跟踪一次`, 'success');
    });
  });

  box.querySelectorAll('.fu-replied-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/followups/${btn.dataset.id}`, {
        method: 'PUT',
        body: { status: 'replied' },
      });
      await Promise.all([loadFollowups(), loadMeta()]);
      showToast('已标记客户已回复，自动停止后续跟踪', 'success');
    });
  });

  box.querySelectorAll('.fu-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextStatus = btn.dataset.status === 'active' ? 'paused' : 'active';
      await api(`/api/followups/${btn.dataset.id}`, {
        method: 'PUT',
        body: { status: nextStatus },
      });
      await Promise.all([loadFollowups(), loadMeta()]);
      showToast(nextStatus === 'paused' ? '已暂停跟踪' : '已恢复跟踪');
    });
  });
}

async function openFollowupPreview(id, useAi = false) {
  try {
    const q = useAi ? '?useAi=true' : '';
    const data = await api(`/api/followups/${id}/preview${q}`);
    $('fu-prev-id').value = String(id);
    $('fu-prev-title').textContent = `第 ${Number(data.followup.current_round || 0) + 1} 次跟踪回复 · ${data.followup.customer_name || data.followup.customer_email}`;
    $('fu-prev-sub').textContent = `原发件邮箱：${data.followup.sender_email || '默认邮箱'} · 收件人：${data.followup.customer_email}`;
    $('fu-prev-banner').innerHTML = `<strong>线程关联：</strong>将携带首封 <code>In-Reply-To</code> / <code>References</code> 回复原邮件（${escapeHtml(data.inReplyTo || '本地模拟线程')}）${data.aiGenerated ? ' · <span class="tag type">✨ 已用大模型生成跟进话术</span>' : ''}`;
    $('fu-prev-subject').value = data.subject;
    $('fu-prev-body').value = data.body;
    renderCcSelector('fu-cc-checks', 'fu-cc-extra');
    $('followup-preview-modal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function sendFollowupFromModal(dryRun) {
  const id = $('fu-prev-id').value;
  if (!id) return;
  const cc = getSelectedCcString('fu-cc-checks', 'fu-cc-extra');
  try {
    const res = await api(`/api/followups/${id}/send-now`, {
      method: 'POST',
      body: {
        dryRun,
        cc,
        subject: $('fu-prev-subject').value.trim(),
        body: $('fu-prev-body').value.trim(),
      },
    });
    $('followup-preview-modal').classList.add('hidden');
    await Promise.all([loadFollowups(), loadMeta()]);
    showToast(dryRun ? '🧪 已完成跟踪回复模拟发送' : `✅ 已发送第 ${res.log.followup_round} 轮跟踪回复`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function runDueFollowupsAction(dryRun) {
  try {
    const res = await api('/api/followups/run-due', {
      method: 'POST',
      body: { dryRun },
    });
    await Promise.all([loadFollowups(), loadMeta()]);
    showToast(
      `到期跟进处理完毕：共到期 ${res.totalDue} 封，成功 ${res.sent} 封，失败 ${res.failed} 封`,
      res.failed > 0 ? 'error' : 'success'
    );
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- TAB 6: SETTINGS & USERS & CC CONTACTS ---
async function loadSettings() {
  await loadCcContacts();
  if (state.user?.role !== 'admin') return;
  await Promise.all([loadAdminSettings(), loadUsers()]);
}

async function loadCcContacts() {
  const data = await api('/api/cc-contacts');
  state.ccContacts = data.ccContacts || [];
  renderCcContactsList();
}

function renderCcContactsList() {
  const box = $('cc-contacts-list');
  if (!box) return;
  if (!state.ccContacts.length) {
    box.innerHTML = '<div class="muted small">暂无可选抄送邮箱，请在上方添加</div>';
    return;
  }
  box.innerHTML = state.ccContacts
    .map(
      (c) => `
      <div class="user-row" data-id="${c.id}">
        <div class="user-row-top">
          <div>
            <strong>${escapeHtml(c.name || c.email)}</strong>
            <span class="muted small">(${escapeHtml(c.email)})</span>
          </div>
          <div style="display:flex;gap:6px;">
            ${c.auto_check ? '<span class="mini-tag tg">默认自动抄送</span>' : '<span class="mini-tag">手动可选</span>'}
          </div>
        </div>
        <div class="user-row-actions">
          <button type="button" class="btn btn-sm btn-outline cc-toggle-auto-btn" data-id="${c.id}" data-auto="${c.auto_check ? '1' : '0'}">${
            c.auto_check ? '设为手动可选' : '设为默认自动抄送'
          }</button>
          <button type="button" class="btn btn-sm btn-danger cc-del-btn" data-id="${c.id}">删除</button>
        </div>
      </div>`
    )
    .join('');

  box.querySelectorAll('.cc-toggle-auto-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.auto !== '1';
      const res = await api(`/api/cc-contacts/${btn.dataset.id}`, {
        method: 'PUT',
        body: { auto_check: next },
      });
      state.ccContacts = res.ccContacts || [];
      renderCcContactsList();
      showToast(next ? '已设为默认自动抄送' : '已改为手动可选');
    });
  });

  box.querySelectorAll('.cc-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await api(`/api/cc-contacts/${btn.dataset.id}`, { method: 'DELETE' });
      state.ccContacts = res.ccContacts || [];
      renderCcContactsList();
      showToast('已删除抄送邮箱');
    });
  });
}

async function loadAdminSettings() {
  const s = await api('/api/settings');
  $('set-crm-path').value = s.crm_db_path || '';
  $('set-analyzed-path').value = s.analyzed_db_path || '';
  $('set-smtp-host').value = s.smtp_host || '';
  $('set-smtp-port').value = s.smtp_port || '465';
  $('set-smtp-secure').checked = s.smtp_secure === 'true' || s.smtp_secure === true;
  $('set-smtp-user').value = s.smtp_user || '';
  $('set-smtp-pass').value = s.smtp_pass || '';
  $('set-sender-name').value = s.sender_name || '';
  $('set-sender-company').value = s.sender_company || '';
  $('set-sender-email').value = s.sender_email || '';
  $('set-reply-to').value = s.reply_to || '';
  $('set-send-delay').value = s.send_delay_ms || '1500';
  $('set-signature').value = s.signature || '';
  if ($('set-signature-preview')) $('set-signature-preview').innerHTML = signatureToPreviewHtml(s.signature || '');
  $('set-ai-provider').value = s.ai_provider || 'none';
  $('set-ai-key').value = s.ai_api_key || '';
  $('set-ai-base').value = s.ai_base_url || '';
  $('set-ai-model').value = s.ai_model || '';

  const llmBar = $('llm-preset-bar');
  llmBar.innerHTML = Object.entries(s.llmPresets || {})
    .map(([k, p]) => `<button type="button" class="btn btn-sm btn-outline llm-preset-btn" data-key="${k}">${escapeHtml(p.label)}</button>`)
    .join('');
  llmBar.querySelectorAll('.llm-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = s.llmPresets[btn.dataset.key];
      if (!p) return;
      $('set-ai-provider').value = p.provider;
      $('set-ai-base').value = p.base_url;
      $('set-ai-model').value = p.model;
      showToast(`已填入 ${p.label} 参数，请补充 API Key 并保存`);
    });
  });

  const bar = $('smtp-preset-bar');
  bar.innerHTML = Object.entries(s.presets || {})
    .map(([k, p]) => `<button type="button" class="btn btn-sm btn-outline preset-btn" data-key="${k}">${escapeHtml(p.label)}</button>`)
    .join('');
  bar.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = s.presets[btn.dataset.key];
      if (!p) return;
      $('set-smtp-host').value = p.host;
      $('set-smtp-port').value = String(p.port);
      $('set-smtp-secure').checked = Boolean(p.secure);
      showToast(`已填入 ${p.label} 参数`);
    });
  });
}

function bindEvents() {
  document.querySelectorAll('.nav-item, .mobile-nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('goto-ai-settings-btn').addEventListener('click', () => switchTab('settings'));
  $('goto-senders-btn').addEventListener('click', () => switchTab('senders'));
  $('goto-followups-btn')?.addEventListener('click', () => switchTab('followups'));

  // Analysis tab events
  $('sync-analysis-btn').addEventListener('click', () => runSyncAnalysis(false));
  $('sync-force-btn').addEventListener('click', () => runSyncAnalysis(true));
  $('an-analyze-selected-btn')?.addEventListener('click', runAnalyzeSelectedCustomers);
  $('an-select-all-cb')?.addEventListener('change', (e) => {
    if (e.target.checked) state.analysisItems.forEach((x) => state.anSelectedIds.add(Number(x.customer_id)));
    else state.analysisItems.forEach((x) => state.anSelectedIds.delete(Number(x.customer_id)));
    renderAnalysisList();
  });
  $('an-select-pending-btn')?.addEventListener('click', () => {
    state.anSelectedIds.clear();
    for (const item of state.analysisItems || []) {
      if (item.analysis_engine !== 'llm' || !(item.direct_social || []).some((s) => s.platform !== 'website')) {
        state.anSelectedIds.add(Number(item.customer_id));
      }
    }
    renderAnalysisList();
  });
  $('an-clear-select-btn')?.addEventListener('click', () => {
    state.anSelectedIds.clear();
    renderAnalysisList();
  });
  [
    'an-filter-q',
    'an-filter-region',
    'an-filter-intent',
    'an-filter-status',
    'an-filter-sender',
    'an-filter-country',
    'an-filter-website',
    'an-filter-company',
    'an-filter-created-by',
    'an-filter-created-date',
  ].forEach((id) => {
    $(id)?.addEventListener(id === 'an-filter-q' ? 'input' : 'change', loadAnalysis);
  });
  $('an-reset-filters-btn')?.addEventListener('click', () => {
    ['an-filter-q', 'an-filter-region', 'an-filter-intent', 'an-filter-status', 'an-filter-sender', 'an-filter-country', 'an-filter-website', 'an-filter-company', 'an-filter-created-by', 'an-filter-created-date'].forEach((id) => {
      if ($(id)) $(id).value = '';
    });
    loadAnalysis();
  });

  $('close-an-edit-btn').addEventListener('click', () => $('analysis-edit-modal').classList.add('hidden'));
  $('cancel-an-edit-btn').addEventListener('click', () => $('analysis-edit-modal').classList.add('hidden'));
  $('an-edit-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('an-edit-id').value;
    try {
      await api(`/api/analysis/${id}`, {
        method: 'PUT',
        body: {
          market_region: $('an-edit-region').value,
          intent_level: $('an-edit-intent').value,
          customer_role: $('an-edit-role').value.trim(),
          inferred_products: $('an-edit-products').value.trim(),
          assigned_template_id: $('an-edit-template').value || null,
          assigned_sender_id: $('an-edit-sender').value || null,
          include_ips_addon: $('an-edit-ips').checked,
          ai_summary: $('an-edit-summary').value.trim(),
          personalized_hook: $('an-edit-hook').value.trim(),
        },
      });
      $('analysis-edit-modal').classList.add('hidden');
      await Promise.all([loadAnalysis(), loadCustomers()]);
      showToast('客户分析与发送安排已更新', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Outreach tab events
  $('refresh-customers-btn').addEventListener('click', async () => {
    await Promise.all([loadMeta(), loadCustomers()]);
    showToast('已刷新客户数据');
  });

  [
    'filter-q',
    'filter-contact-type',
    'filter-product',
    'filter-region',
    'filter-intent',
    'filter-sender',
    'filter-email',
    'filter-send-status',
    'filter-country',
    'filter-website',
    'filter-company',
    'filter-created-by',
    'filter-created-date',
  ].forEach((id) => {
    $(id)?.addEventListener(id === 'filter-q' ? 'input' : 'change', loadCustomers);
  });
  $('outreach-reset-filters-btn')?.addEventListener('click', () => {
    ['filter-q', 'filter-contact-type', 'filter-product', 'filter-region', 'filter-intent', 'filter-sender', 'filter-email', 'filter-send-status', 'filter-country', 'filter-website', 'filter-company', 'filter-created-by', 'filter-created-date'].forEach((id) => {
      if ($(id)) $(id).value = '';
    });
    loadCustomers();
  });

  $('select-all-cb').addEventListener('change', (e) => {
    if (e.target.checked) state.customers.forEach((c) => state.selectedIds.add(c.id));
    else state.customers.forEach((c) => state.selectedIds.delete(c.id));
    renderCustomers();
  });

  $('select-emailable-btn').addEventListener('click', () => {
    state.selectedIds.clear();
    for (const c of state.customers) {
      if (c.email && c.email.includes('@') && !c.last_sent) {
        state.selectedIds.add(c.id);
      }
    }
    renderCustomers();
  });

  $('open-batch-btn').addEventListener('click', openBatchModal);
  $('close-batch-btn').addEventListener('click', () => $('batch-modal').classList.add('hidden'));
  $('batch-cancel-btn').addEventListener('click', () => $('batch-modal').classList.add('hidden'));
  $('batch-template-select').addEventListener('change', refreshBatchPreview);
  $('batch-sender-select').addEventListener('change', refreshBatchPreview);
  $('batch-skip-sent').addEventListener('change', refreshBatchPreview);
  $('batch-include-ips').addEventListener('change', refreshBatchPreview);
  $('batch-execute-btn').addEventListener('click', executeBatchSend);

  const sendBatchControl = async (action) => {
    if (!state.activeBatchId) return;
    await api(`/api/send/batch/${state.activeBatchId}/control`, {
      method: 'POST',
      body: { action },
    });
  };
  $('batch-pause-btn').addEventListener('click', () => sendBatchControl('pause'));
  $('batch-resume-btn').addEventListener('click', () => sendBatchControl('resume'));
  $('batch-stop-btn').addEventListener('click', () => sendBatchControl('cancel'));

  // Compose modal
  $('close-compose-btn').addEventListener('click', () => $('compose-modal').classList.add('hidden'));
  const reloadCompose = () => {
    if (state.activeComposeCustomer) {
      openComposeModal(
        state.activeComposeCustomer.id,
        $('compose-template-select').value,
        $('compose-include-ips').checked,
        $('compose-sender-select').value
      );
    }
  };
  $('compose-template-select').addEventListener('change', reloadCompose);
  $('compose-include-ips').addEventListener('change', reloadCompose);
  $('compose-sender-select').addEventListener('change', reloadCompose);
  $('compose-insert-hook-btn').addEventListener('click', () => {
    if (!state.activeComposeHook) return;
    const body = $('compose-body').value;
    if (body.includes(state.activeComposeHook)) {
      showToast('正文中已包含该 AI 切入点');
      return;
    }
    const lines = body.split('\n');
    if (lines.length >= 2) {
      lines.splice(2, 0, state.activeComposeHook, '');
      $('compose-body').value = lines.join('\n');
    } else {
      $('compose-body').value = `${state.activeComposeHook}\n\n${body}`;
    }
    updateMailtoLink();
    showToast('已插入 AI 切入点到正文开头', 'success');
  });

  $('compose-subject').addEventListener('input', updateMailtoLink);
  $('compose-body').addEventListener('input', () => {
    updateMailtoLink();
    if (!$('compose-preview-pane').classList.contains('hidden')) refreshComposePreviewFrame();
  });
  $('compose-html')?.addEventListener('input', () => {
    if (!$('compose-preview-pane').classList.contains('hidden')) refreshComposePreviewFrame();
  });
  $('compose-attachments')?.addEventListener('change', () => {
    if (!$('compose-preview-pane').classList.contains('hidden')) refreshComposePreviewFrame();
  });
  document.querySelectorAll('.compose-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => setComposeViewMode(btn.dataset.mode));
  });
  $('compose-insert-image-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      const selected = new Set(getCheckedAttachmentIds('compose-attachments'));
      selected.add(att.id);
      renderAttachmentCheckboxes('compose-attachments', selected);
      if (!$('compose-html').value.trim()) {
        $('compose-html').value = plainTextToHtmlSnippet($('compose-body').value);
      }
      insertHtmlIntoEditor('compose-html', `\n<p>${buildClientImgTagHtml(att, 520, 'border-radius:6px;')}</p>\n`);
      setComposeViewMode('preview');
      showToast(`已插入图片「${att.original_name}」到邮件内容`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });
  $('compose-simulate-btn').addEventListener('click', () => sendSingle(true));
  $('compose-send-btn').addEventListener('click', () => sendSingle(false));
  $('compose-ai-polish-btn').addEventListener('click', async () => {
    if (!state.activeComposeCustomer) return;
    const btn = $('compose-ai-polish-btn');
    btn.disabled = true;
    btn.textContent = '✨ 润色中...';
    try {
      const res = await api(`/api/customers/${state.activeComposeCustomer.id}/polish`, {
        method: 'POST',
        body: {
          subject: $('compose-subject').value,
          body: $('compose-body').value,
          templateId: $('compose-template-select').value,
        },
      });
      $('compose-subject').value = res.subject;
      $('compose-body').value = res.body;
      updateMailtoLink();
      showToast('✨ AI 已完成个性化润色', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ AI 个性化润色';
    }
  });

  // Templates tab events
  $('new-template-btn').addEventListener('click', startNewTemplate);
  $('tpl-product-kw').addEventListener('input', renderTemplateProductChips);
  document.querySelectorAll('.var-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const isHtmlMode = !$('tpl-html-pane').classList.contains('hidden');
      const ta = isHtmlMode ? $('tpl-html') : $('tpl-body');
      const v = chip.dataset.var;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + v + ta.value.slice(end);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = start + v.length;
      scheduleTemplatePreview(120);
    });
  });

  document.querySelectorAll('.tpl-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      if (mode === 'html' && !$('tpl-html').value.trim()) {
        syncPlainTextToTemplateHtml(false);
      }
      setTemplateEditorMode(mode);
    });
  });

  $('tpl-sync-html-btn')?.addEventListener('click', () => {
    syncPlainTextToTemplateHtml(true);
    setTemplateEditorMode('html');
    scheduleTemplatePreview(50);
    showToast('已按纯文本正文生成 HTML 模板，可继续插入图片或调整样式');
  });

  $('tpl-clear-html-btn')?.addEventListener('click', () => {
    if (!$('tpl-html').value.trim()) return;
    $('tpl-html').value = '';
    updateTplHtmlBadge();
    setTemplateEditorMode('text');
    scheduleTemplatePreview(50);
    showToast('已清空 HTML，恢复纯文本模板发送');
  });

  $('tpl-insert-image-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      const checked = new Set(getCheckedAttachmentIds('tpl-attachment-checks'));
      checked.add(att.id);
      renderAttachmentCheckboxes('tpl-attachment-checks', checked);
      renderAttachmentLibrary();
      embedAttachmentImageIntoTemplate(att.id);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('tpl-insert-sig-image-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      const checked = new Set(getCheckedAttachmentIds('tpl-attachment-checks'));
      checked.add(att.id);
      renderAttachmentCheckboxes('tpl-attachment-checks', checked);
      renderAttachmentLibrary();
      if (!$('tpl-html').value.trim()) {
        syncPlainTextToTemplateHtml(true);
      }
      const sigTag = `\n<p style="margin-top:8px;">${buildClientImgTagHtml(att, 300, 'display:block;border-radius:4px;')}</p>\n`;
      $('tpl-html').value = `${$('tpl-html').value.trimEnd()}${sigTag}`;
      updateTplHtmlBadge();
      setTemplateEditorMode('html');
      scheduleTemplatePreview(40);
      showToast(`已将签名图片「${att.original_name}」追加到模板底部，记得保存模板`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  ['tpl-subject', 'tpl-body', 'tpl-html'].forEach((id) => {
    $(id)?.addEventListener('input', () => {
      if (id === 'tpl-html') updateTplHtmlBadge();
      scheduleTemplatePreview(240);
    });
  });
  $('tpl-default-sender')?.addEventListener('change', () => scheduleTemplatePreview(40));
  $('tpl-preview-customer-select')?.addEventListener('change', () => scheduleTemplatePreview(20));
  $('tpl-attachment-checks')?.addEventListener('change', () => scheduleTemplatePreview(40));
  $('tpl-refresh-preview-btn')?.addEventListener('click', () => refreshTemplatePreview());

  $('template-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('tpl-id').value;
    const bodyVal = $('tpl-body').value.trim();
    const htmlVal = $('tpl-html').value.trim();
    if (!bodyVal && !htmlVal) {
      setTemplateEditorMode('text');
      $('tpl-body').focus();
      showToast('请填写邮件正文模板或 HTML 富文本正文', 'error');
      return;
    }
    const customType = $('tpl-contact-type-custom').value.trim();
    const selectType = $('tpl-contact-type-select').value.trim();
    const payload = {
      name: $('tpl-name').value.trim(),
      template_type: $('tpl-type') ? $('tpl-type').value : 'outreach',
      target_countries: $('tpl-target-countries') ? $('tpl-target-countries').value.trim().toUpperCase() : '',
      priority: Number($('tpl-priority').value) || 100,
      match_contact_type: customType || selectType,
      default_sender_id: $('tpl-default-sender').value ? Number($('tpl-default-sender').value) : null,
      match_product_keywords: $('tpl-product-kw').value.trim(),
      match_tag_keywords: $('tpl-tag-kw').value.trim(),
      description: $('tpl-desc').value.trim(),
      is_active: $('tpl-active').checked,
      is_default: $('tpl-default').checked,
      subject_template: $('tpl-subject').value.trim(),
      body_template: bodyVal,
      html_template: htmlVal,
      attachment_ids: getCheckedAttachmentIds('tpl-attachment-checks').join(', '),
    };

    try {
      const res = id
        ? await api(`/api/templates/${id}`, { method: 'PUT', body: payload })
        : await api('/api/templates', { method: 'POST', body: payload });
      state.templates = res.templates;
      state.activeTemplateId = res.item.id;
      renderTemplatesTab();
      await Promise.all([loadMeta(), loadCustomers()]);
      showToast('模板、图文内容与指定邮箱绑定已保存', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('tpl-dup-btn').addEventListener('click', async () => {
    const id = $('tpl-id').value;
    if (!id) return;
    const res = await api(`/api/templates/${id}/duplicate`, { method: 'POST' });
    state.templates = res.templates;
    state.activeTemplateId = res.item.id;
    renderTemplatesTab();
    showToast('已复制新模板', 'success');
  });

  $('tpl-del-btn').addEventListener('click', async () => {
    const id = $('tpl-id').value;
    if (!id || !confirm('确定删除该开发信模板吗？')) return;
    const res = await api(`/api/templates/${id}`, { method: 'DELETE' });
    state.templates = res.templates;
    state.activeTemplateId = state.templates[0]?.id || null;
    if (state.activeTemplateId) renderTemplatesTab();
    else startNewTemplate();
    await loadCustomers();
    showToast('模板已删除');
  });

  $('tpl-test-match-btn').addEventListener('click', async () => {
    await refreshTemplatePreview();
    $('tpl-preview-box')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    showToast('已在下方「实时邮件效果预览」中渲染图文与签名效果', 'success');
  });

  $('attachment-upload-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const checkedBefore = new Set(getCheckedAttachmentIds('tpl-attachment-checks'));
      const res = await api('/api/attachments', { method: 'POST', body: fd });
      state.attachments = res.attachments || [];
      renderAttachmentCheckboxes('tpl-attachment-checks', checkedBefore);
      renderAttachmentLibrary();
      showToast('附件上传成功（图片可勾选或点击「插入当前模板」）', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  // .eml import & fill handlers
  const renderEmlProductChips = () => {
    const container = $('eml-product-chips');
    if (!container) return;
    const products = (state.meta?.categories?.product || []).map((p) => normalizeProd(p.name)).filter(Boolean);
    const selected = new Set(parseCommaList($('eml-tpl-products').value).map((x) => x.toLowerCase()));
    container.innerHTML = products
      .map((p) => {
        const isSel = selected.has(p.toLowerCase());
        return `<button type="button" class="product-chip ${isSel ? 'selected' : ''}" data-prod="${escapeHtml(p)}">${
          isSel ? '✓ ' : ''
        }${escapeHtml(p)}</button>`;
      })
      .join('');
    container.querySelectorAll('.product-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const prod = chip.dataset.prod;
        const list = parseCommaList($('eml-tpl-products').value);
        const idx = list.findIndex((x) => x.toLowerCase() === prod.toLowerCase());
        if (idx >= 0) list.splice(idx, 1);
        else list.push(prod);
        $('eml-tpl-products').value = list.join(', ');
        renderEmlProductChips();
      });
    });
  };
  $('eml-tpl-products').addEventListener('input', renderEmlProductChips);

  $('eml-fill-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const parsed = await api('/api/templates/parse-eml', { method: 'POST', body: fd });
      if (!$('tpl-name').value.trim()) $('tpl-name').value = parsed.suggestedName || '';
      if (parsed.subject) $('tpl-subject').value = parsed.subject;
      if (parsed.body) $('tpl-body').value = parsed.body;
      if (parsed.htmlBody) {
        $('tpl-html').value = parsed.htmlBody;
        updateTplHtmlBadge();
      }
      scheduleTemplatePreview(30);
      showToast(`已从 ${file.name} 填充邮件主题与正文${parsed.hasHtml ? '（含 HTML 排版）' : ''}`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  const setEmlViewMode = (mode = 'preview') => {
    document.querySelectorAll('.eml-view-btn').forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('btn-primary', active);
      btn.classList.toggle('btn-outline', !active);
    });
    $('eml-view-preview')?.classList.toggle('hidden', mode !== 'preview');
    $('eml-view-text')?.classList.toggle('hidden', mode !== 'text');
    $('eml-view-html')?.classList.toggle('hidden', mode !== 'html');
  };
  document.querySelectorAll('.eml-view-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.mode === 'preview') {
        const html = $('eml-tpl-html').value.trim();
        const text = $('eml-tpl-body').value;
        $('eml-preview-frame').srcdoc = wrapEmailPreviewDoc(html ? sanitizeClientPreviewHtml(html) : plainTextToHtmlSnippet(text));
      }
      setEmlViewMode(btn.dataset.mode);
    });
  });

  const syncEmlReplaceMode = () => {
    const isReplace = $('eml-import-mode').value === 'replace';
    $('eml-replace-wrap').classList.toggle('hidden', !isReplace);
    $('eml-tpl-name').required = !isReplace;
  };
  $('eml-import-mode').addEventListener('change', syncEmlReplaceMode);

  $('eml-import-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const parsed = await api('/api/templates/parse-eml', { method: 'POST', body: fd });
      state.pendingEmlFile = file;

      const replaceSel = $('eml-replace-target');
      replaceSel.innerHTML = '';
      for (const t of state.templates) {
        const opt = document.createElement('option');
        opt.value = String(t.id);
        opt.textContent = `${t.name}${t.match_product_keywords ? ` [${t.match_product_keywords}]` : ''}`;
        replaceSel.appendChild(opt);
      }
      if (state.activeTemplateId) replaceSel.value = String(state.activeTemplateId);

      $('eml-import-mode').value = state.templates.length ? 'replace' : 'new';
      syncEmlReplaceMode();

      $('eml-tpl-name').value = $('eml-import-mode').value === 'replace' ? '' : parsed.suggestedName || file.name.replace(/\.eml$/i, '');
      $('eml-tpl-priority').value = '120';
      $('eml-tpl-products').value = '';
      $('eml-tpl-contact-type').value = '';
      $('eml-tpl-sender').value = '';
      $('eml-tpl-subject').value = parsed.subject || '';
      $('eml-tpl-body').value = parsed.body || '';
      $('eml-tpl-html').value = parsed.htmlBody || '';

      const previewSource = parsed.previewHtml || parsed.htmlBody || plainTextToHtmlSnippet(parsed.body || '');
      $('eml-preview-frame').srcdoc = wrapEmailPreviewDoc(sanitizeClientPreviewHtml(previewSource));
      $('eml-html-hint').textContent = parsed.hasHtml
        ? '已完整保留 HTML 排版、内嵌图片与签名'
        : '纯文本 .eml（暂无独立 HTML 排版）';
      setEmlViewMode('preview');

      const metaParts = [`文件：${file.name}`];
      if (parsed.from) metaParts.push(`原发件人：${parsed.from}`);
      if (parsed.hasHtml) metaParts.push('含 HTML/富文本');
      if (parsed.attachments?.length) metaParts.push(`内含 ${parsed.attachments.length} 个资源/附件`);
      $('eml-meta-info').textContent = metaParts.join(' · ');

      if (parsed.attachments && parsed.attachments.length) {
        $('eml-attachments-box').classList.remove('hidden');
        $('eml-import-attachments').checked = true;
        $('eml-attachments-label').textContent = `同时导入内含的 ${parsed.attachments.length} 个图片/附件（保存后将自动绑定到此模板并替换内嵌图片引用）`;
        $('eml-att-thumbs').innerHTML = parsed.attachments
          .map(
            (a) => `
            <div class="att-thumb-card">
              ${a.previewDataUrl ? `<img src="${a.previewDataUrl}" class="att-thumb-img" alt="" />` : '<span>📎</span>'}
              <div>
                <div class="bold">${escapeHtml(a.filename)}</div>
                <div class="muted" style="font-size:0.75rem;">${(a.size / 1024).toFixed(1)} KB${a.isInline ? ' · 正文/签名内嵌图' : ' · 附件'}</div>
              </div>
            </div>`
          )
          .join('');
      } else {
        $('eml-attachments-box').classList.add('hidden');
        $('eml-att-thumbs').innerHTML = '';
      }

      renderEmlProductChips();
      $('eml-import-modal').classList.remove('hidden');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('close-eml-btn').addEventListener('click', () => $('eml-import-modal').classList.add('hidden'));
  $('cancel-eml-btn').addEventListener('click', () => $('eml-import-modal').classList.add('hidden'));

  $('eml-to-editor-btn').addEventListener('click', () => {
    const isReplace = $('eml-import-mode').value === 'replace' && $('eml-replace-target').value;
    if (isReplace) {
      fillTemplateForm(Number($('eml-replace-target').value));
      if ($('eml-tpl-name').value.trim()) $('tpl-name').value = $('eml-tpl-name').value.trim();
    } else {
      startNewTemplate();
      $('tpl-name').value = $('eml-tpl-name').value.trim();
      $('tpl-priority').value = $('eml-tpl-priority').value || '120';
    }
    if ($('eml-tpl-products').value.trim()) {
      $('tpl-product-kw').value = $('eml-tpl-products').value.trim();
      renderTemplateProductChips();
    }
    if ($('eml-tpl-contact-type').value.trim()) {
      $('tpl-contact-type-custom').value = $('eml-tpl-contact-type').value.trim();
    }
    if ($('eml-tpl-sender').value) {
      $('tpl-default-sender').value = $('eml-tpl-sender').value;
    }
    $('tpl-subject').value = $('eml-tpl-subject').value.trim();
    $('tpl-body').value = $('eml-tpl-body').value.trim();
    $('tpl-html').value = $('eml-tpl-html').value.trim();
    updateTplHtmlBadge();
    scheduleTemplatePreview(30);
    $('eml-import-modal').classList.add('hidden');
    showToast('已填入编辑器，点击保存即可生效（注：如 .eml 含 cid 内嵌图片，请点击「立即保存为开发信模板」以导入图片资源）');
  });

  $('eml-import-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.pendingEmlFile) return;
    const isReplace = $('eml-import-mode').value === 'replace';
    const fd = new FormData();
    fd.append('file', state.pendingEmlFile);
    if (isReplace && $('eml-replace-target').value) {
      fd.append('replaceTemplateId', $('eml-replace-target').value);
    }
    fd.append('name', $('eml-tpl-name').value.trim());
    fd.append('priority', $('eml-tpl-priority').value || '120');
    fd.append('match_product_keywords', $('eml-tpl-products').value.trim());
    fd.append('match_contact_type', $('eml-tpl-contact-type').value.trim());
    fd.append('default_sender_id', $('eml-tpl-sender').value || '');
    fd.append('subject_template', $('eml-tpl-subject').value.trim());
    fd.append('body_template', $('eml-tpl-body').value.trim());
    fd.append('html_template', $('eml-tpl-html').value.trim());
    fd.append('importAttachments', $('eml-import-attachments').checked ? 'true' : 'false');

    try {
      const res = await api('/api/templates/import-eml', { method: 'POST', body: fd });
      state.templates = res.templates || [];
      state.attachments = res.attachments || [];
      state.activeTemplateId = res.item.id;
      state.pendingEmlFile = null;
      $('eml-import-modal').classList.add('hidden');
      await loadTemplatesAndAttachments();
      renderTemplatesTab();
      await Promise.all([loadMeta(), loadCustomers()]);
      showToast(
        `${res.replaced ? '🔄 已直接替换模板' : '✅ 已导入新模板'}「${res.item.name}」${
          res.importedAttachments?.length ? `（并导入 ${res.importedAttachments.length} 个附件）` : ''
        }`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Follow-up Tracking tab events
  ['fu-filter-q', 'fu-filter-status', 'fu-filter-due'].forEach((id) => {
    $(id).addEventListener(id === 'fu-filter-q' ? 'input' : 'change', loadFollowups);
  });
  $('add-fu-step-btn').addEventListener('click', () => {
    state.followupSteps = state.followupSteps || [];
    state.followupSteps.push({
      step_order: state.followupSteps.length + 1,
      delay_days: 7,
      name: `第 ${state.followupSteps.length + 1} 次跟踪回复`,
      subject_prefix: 'Re: ',
      body_template: `Hi {{greeting_name}},\n\nFollowing up again on my email below regarding {{needed_product_or_default}} for {{company_or_team}}.\n\nBest regards,\n{{sender_name}}\n{{sender_company}}`,
      include_quote: 1,
      is_active: 1,
    });
    renderFollowupSteps();
  });
  $('save-fu-steps-btn').addEventListener('click', saveFollowupSteps);
  $('scan-replies-btn')?.addEventListener('click', async () => {
    const btn = $('scan-replies-btn');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '📥 扫描收件箱中...';
    try {
      const res = await api('/api/followups/scan-replies', { method: 'POST', body: {} });
      await Promise.all([loadFollowups(), loadMeta()]);
      showToast(res.scanSummary || 'IMAP 回复扫描完成', res.errors?.length ? 'error' : 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
  $('run-due-now-btn').addEventListener('click', () => runDueFollowupsAction(false));
  $('run-due-sim-btn').addEventListener('click', () => runDueFollowupsAction(true));

  $('close-fu-prev-btn').addEventListener('click', () => $('followup-preview-modal').classList.add('hidden'));
  $('fu-prev-cancel-btn').addEventListener('click', () => $('followup-preview-modal').classList.add('hidden'));
  $('fu-prev-ai-btn')?.addEventListener('click', async () => {
    const id = $('fu-prev-id').value;
    if (!id) return;
    await openFollowupPreview(Number(id), true);
    showToast('已尝试结合首封开发信生成跟进话术');
  });
  $('fu-prev-sim-btn').addEventListener('click', () => sendFollowupFromModal(true));
  $('fu-prev-send-btn').addEventListener('click', () => sendFollowupFromModal(false));

  // Senders tab events
  $('new-sender-btn').addEventListener('click', startNewSender);
  $('sender-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = $('snd-id').value;
    const payload = {
      name: $('snd-name').value.trim(),
      email: $('snd-email').value.trim(),
      smtp_host: $('snd-host').value.trim(),
      smtp_port: Number($('snd-port').value) || 465,
      smtp_secure: $('snd-secure').checked,
      smtp_user: $('snd-user').value.trim(),
      smtp_pass: $('snd-pass').value,
      imap_host: $('snd-imap-host')?.value.trim() || '',
      imap_port: Number($('snd-imap-port')?.value) || 993,
      imap_secure: $('snd-imap-secure') ? $('snd-imap-secure').checked : true,
      imap_user: $('snd-imap-user')?.value.trim() || '',
      imap_pass: $('snd-imap-pass')?.value || '',
      sender_name: $('snd-sender-name').value.trim(),
      sender_company: $('snd-sender-company').value.trim(),
      bound_categories: $('snd-bound-cats').value.trim(),
      reply_to: $('snd-reply-to').value.trim(),
      signature: $('snd-signature').value,
      is_active: $('snd-active').checked,
      is_default: $('snd-default').checked,
    };
    try {
      const res = id
        ? await api(`/api/senders/${id}`, { method: 'PUT', body: payload })
        : await api('/api/senders', { method: 'POST', body: payload });
      state.activeSenderId = res.sender.id;
      await Promise.all([loadMeta(), loadCustomers()]);
      renderSendersTab();
      showToast('指定发件邮箱已保存', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('sender-del-btn').addEventListener('click', async () => {
    const id = $('snd-id').value;
    if (!id || !confirm('确定删除这个发件邮箱配置吗？')) return;
    await api(`/api/senders/${id}`, { method: 'DELETE' });
    startNewSender();
    await Promise.all([loadMeta(), loadCustomers()]);
    renderSendersTab();
    showToast('发件邮箱已删除');
  });

  const testSelectedSender = async (withEmail) => {
    const id = $('snd-id').value;
    if (!id) return;
    $('snd-test-result').textContent = '正在验证此邮箱 SMTP 连接...';
    try {
      const res = await api(`/api/senders/${id}/test`, {
        method: 'POST',
        body: { testTo: withEmail ? $('snd-test-to').value.trim() : '' },
      });
      $('snd-test-result').textContent = res.sentTest
        ? `✅ 测试邮件发送成功！Message-ID: ${res.messageId}`
        : '✅ 此发件邮箱 SMTP 连接验证成功！';
    } catch (err) {
      $('snd-test-result').textContent = `❌ 验证失败：${err.message}`;
    }
  };
  $('snd-test-btn').addEventListener('click', () => testSelectedSender(false));
  $('snd-send-test-btn').addEventListener('click', () => testSelectedSender(true));
  $('snd-test-imap-btn')?.addEventListener('click', async () => {
    const id = $('snd-id').value;
    if (!id) return;
    $('snd-test-result').textContent = '正在验证此邮箱 IMAP 收件连接...';
    try {
      const res = await api(`/api/senders/${id}/test-imap`, { method: 'POST' });
      $('snd-test-result').textContent = `✅ IMAP 收件连接成功！(${res.host}:${res.port} / ${res.user})`;
    } catch (err) {
      $('snd-test-result').textContent = `❌ IMAP 验证失败：${err.message}`;
    }
  });

  // Signature live previews & logo uploads
  $('snd-signature')?.addEventListener('input', (e) => {
    if ($('snd-signature-preview')) $('snd-signature-preview').innerHTML = signatureToPreviewHtml(e.target.value);
  });
  $('set-signature')?.addEventListener('input', (e) => {
    if ($('set-signature-preview')) $('set-signature-preview').innerHTML = signatureToPreviewHtml(e.target.value);
  });
  $('snd-sig-img-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      insertHtmlIntoEditor('snd-signature', `\n<div style="margin-top:6px;">${buildClientImgTagHtml(att, 220, 'display:block;')}</div>`);
      if ($('snd-signature-preview')) {
        $('snd-signature-preview').innerHTML = signatureToPreviewHtml($('snd-signature').value);
      }
      renderAttachmentLibrary();
      showToast('已插入签名 Logo/图片，记得点击「保存发件邮箱」', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });
  $('set-sig-img-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      insertHtmlIntoEditor('set-signature', `\n<div style="margin-top:6px;">${buildClientImgTagHtml(att, 220, 'display:block;')}</div>`);
      if ($('set-signature-preview')) {
        $('set-signature-preview').innerHTML = signatureToPreviewHtml($('set-signature').value);
      }
      renderAttachmentLibrary();
      showToast('已插入默认签名 Logo/图片，记得点击「保存全部设置」', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  // Logs
  $('refresh-logs-btn').addEventListener('click', loadLogs);
  $('log-filter-q').addEventListener('input', loadLogs);
  $('log-filter-status').addEventListener('change', loadLogs);
  $('close-log-btn').addEventListener('click', () => $('log-modal').classList.add('hidden'));

  // CC Contacts events
  $('add-cc-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const payload = {
      email: form.elements.email.value.trim(),
      name: form.elements.name.value.trim(),
      auto_check: form.elements.auto_check.checked,
    };
    try {
      const res = await api('/api/cc-contacts', { method: 'POST', body: payload });
      state.ccContacts = res.ccContacts || [];
      form.reset();
      form.elements.auto_check.checked = true;
      renderCcContactsList();
      showToast('已添加到可选抄送列表', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('compose-add-cc-btn')?.addEventListener('click', async () => {
    const raw = $('compose-cc-extra').value.trim();
    const emails = raw
      .split(/[,;，；\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    if (!emails.length) {
      showToast('请先输入有效的抄送邮箱地址', 'error');
      return;
    }
    try {
      const keptChecked = new Set(
        Array.from($('compose-cc-checks')?.querySelectorAll('input[type="checkbox"]:checked') || []).map((cb) => cb.value)
      );
      let latestList = state.ccContacts;
      for (const em of emails) {
        const res = await api('/api/cc-contacts', {
          method: 'POST',
          body: { email: em, name: '', auto_check: true },
        });
        latestList = res.ccContacts || latestList;
        keptChecked.add(res.item?.email || em);
      }
      state.ccContacts = latestList;
      renderCcSelector('compose-cc-checks', 'compose-cc-extra', { preserveChecked: keptChecked, clearExtra: true });
      renderCcContactsList();
      showToast('已保存到可选抄送对象列表', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Settings
  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: {
          crm_db_path: $('set-crm-path').value.trim(),
          smtp_host: $('set-smtp-host').value.trim(),
          smtp_port: $('set-smtp-port').value.trim(),
          smtp_secure: $('set-smtp-secure').checked ? 'true' : 'false',
          smtp_user: $('set-smtp-user').value.trim(),
          smtp_pass: $('set-smtp-pass').value,
          sender_name: $('set-sender-name').value.trim(),
          sender_company: $('set-sender-company').value.trim(),
          sender_email: $('set-sender-email').value.trim(),
          reply_to: $('set-reply-to').value.trim(),
          send_delay_ms: $('set-send-delay').value.trim(),
          signature: $('set-signature').value,
          ai_provider: $('set-ai-provider').value,
          ai_api_key: $('set-ai-key').value,
          ai_base_url: $('set-ai-base').value.trim(),
          ai_model: $('set-ai-model').value.trim(),
        },
      });
      await Promise.all([loadMeta(), loadCustomers()]);
      showToast('大模型与全局设置已保存', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('test-crm-btn').addEventListener('click', async () => {
    const res = await api('/api/settings/test-crm', {
      method: 'POST',
      body: { crm_db_path: $('set-crm-path').value.trim() },
    });
    $('test-crm-result').textContent = res.ok
      ? `✅ 连接成功：共 ${res.totalCustomers} 位客户，其中 ${res.emailCustomers} 位有邮箱`
      : `❌ 连接失败：${res.error}`;
  });

  $('test-llm-btn').addEventListener('click', async () => {
    $('test-llm-result').textContent = '正在调用大模型分析测试样本...';
    try {
      const res = await api('/api/settings/test-llm', {
        method: 'POST',
        body: {
          ai_provider: $('set-ai-provider').value,
          ai_api_key: $('set-ai-key').value,
          ai_base_url: $('set-ai-base').value.trim(),
          ai_model: $('set-ai-model').value.trim(),
        },
      });
      $('test-llm-result').textContent = `✅ 大模型连接成功 (${res.model})！推荐分类：${res.sample.recommended_category}，摘要：${res.sample.ai_summary}`;
    } catch (err) {
      $('test-llm-result').textContent = `❌ 大模型调用失败：${err.message}`;
    }
  });

  async function testSmtp(withEmail) {
    $('test-smtp-result').textContent = '正在连接 SMTP 服务器...';
    try {
      const res = await api('/api/settings/test-smtp', {
        method: 'POST',
        body: {
          smtp_host: $('set-smtp-host').value.trim(),
          smtp_port: $('set-smtp-port').value.trim(),
          smtp_secure: $('set-smtp-secure').checked ? 'true' : 'false',
          smtp_user: $('set-smtp-user').value.trim(),
          smtp_pass: $('set-smtp-pass').value,
          sender_name: $('set-sender-name').value.trim(),
          sender_email: $('set-sender-email').value.trim(),
          testTo: withEmail ? $('test-email-to').value.trim() : '',
        },
      });
      $('test-smtp-result').textContent = res.sentTest
        ? `✅ 测试邮件发送成功！Message-ID: ${res.messageId}`
        : '✅ SMTP 服务器验证连接成功！';
    } catch (err) {
      $('test-smtp-result').textContent = `❌ 验证失败：${err.message}`;
    }
  }
  $('test-smtp-btn').addEventListener('click', () => testSmtp(false));
  $('send-test-email-btn').addEventListener('click', () => testSmtp(true));

  // Auth & Users management events
  $('add-user-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      const res = await api('/api/users', {
        method: 'POST',
        body: payload,
      });
      e.target.reset();
      state.users = res.users || [];
      renderUsers();
      showToast('已添加登录账户', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const handleLogout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    showLoginScreen();
    showToast('已退出登录');
  };
  $('sidebar-logout-btn').addEventListener('click', handleLogout);
  $('mobile-logout-btn').addEventListener('click', handleLogout);
  $('settings-logout-btn').addEventListener('click', handleLogout);

  $('open-pwd-btn').addEventListener('click', () => $('password-modal').classList.remove('hidden'));
  $('settings-change-pwd-btn').addEventListener('click', () => $('password-modal').classList.remove('hidden'));
  $('close-pwd-btn').addEventListener('click', () => $('password-modal').classList.add('hidden'));
  $('cancel-pwd-btn').addEventListener('click', () => $('password-modal').classList.add('hidden'));

  $('password-modal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      await api('/api/auth/password', { method: 'PUT', body: payload });
      $('password-modal').classList.add('hidden');
      e.target.reset();
      showToast('密码修改成功', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = $('login-error');
    errBox.classList.add('hidden');
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      const res = await api('/api/auth/login', { method: 'POST', body: payload });
      e.target.reset();
      await showAppShell(res.user);
      showToast(`欢迎回来，${res.user.name || res.user.email}`, 'success');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  });

  bindHolidayEvents();
}

async function loadUsers() {
  if (state.user?.role !== 'admin') return;
  const data = await api('/api/users');
  state.users = data.users || [];
  renderUsers();
}

function renderUsers() {
  const box = $('users-list');
  if (!box) return;
  if (!state.users.length) {
    box.innerHTML = '<div class="muted small">暂无账户</div>';
    return;
  }

  box.innerHTML = state.users
    .map((u) => {
      const isSelf = state.user && u.id === state.user.id;
      const roleLabel = u.role === 'admin' ? '管理员' : '销售人员';
      const statusBadge = u.active
        ? '<span class="mini-tag tg">启用中</span>'
        : '<span class="mini-tag" style="background:#fee2e2;color:#991b1b;">已停用</span>';
      const resetting = state.resetPwdUserId === u.id;
      const confirmingDel = state.confirmDeleteUserId === u.id;

      return `
      <div class="user-row" data-id="${u.id}">
        <div class="user-row-top">
          <div>
            <strong>${escapeHtml(u.name || u.email)}</strong>
            <span class="muted small">(${escapeHtml(u.email)})</span>
          </div>
          <div style="display:flex;gap:6px;">
            <span class="mini-tag ${u.role === 'admin' ? 'product' : ''}">${roleLabel}</span>
            ${statusBadge}
          </div>
        </div>
        <div class="user-row-meta">
          最近登录：${u.last_login_at ? escapeHtml(u.last_login_at) : '从未登录'}
        </div>
        ${
          resetting
            ? `<div class="user-inline-reset">
                 <input type="password" class="user-pwd-input" data-id="${u.id}" placeholder="输入新密码（至少 6 位）" minlength="6" />
                 <button type="button" class="btn btn-sm btn-primary user-save-pwd-btn" data-id="${u.id}">保存密码</button>
                 <button type="button" class="btn btn-sm btn-outline user-cancel-pwd-btn">取消</button>
               </div>`
            : `<div class="user-row-actions">
                 <button type="button" class="btn btn-sm btn-outline user-reset-pwd-btn" data-id="${u.id}">重置密码</button>
                 ${
                   !isSelf
                     ? `<button type="button" class="btn btn-sm btn-outline user-toggle-active-btn" data-id="${u.id}" data-active="${u.active ? '1' : '0'}">${u.active ? '停用' : '启用'}</button>
                        ${
                          confirmingDel
                            ? `<button type="button" class="btn btn-sm btn-danger user-confirm-del-btn" data-id="${u.id}">确认删除</button>
                               <button type="button" class="btn btn-sm btn-outline user-cancel-del-btn">取消</button>`
                            : `<button type="button" class="btn btn-sm btn-outline user-del-btn" data-id="${u.id}">删除</button>`
                        }`
                     : '<span class="muted small" style="align-self:center;">当前登录账号</span>'
                 }
               </div>`
        }
      </div>`;
    })
    .join('');

  box.querySelectorAll('.user-reset-pwd-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmDeleteUserId = null;
      state.resetPwdUserId = Number(btn.dataset.id);
      renderUsers();
      box.querySelector(`.user-pwd-input[data-id="${btn.dataset.id}"]`)?.focus();
    });
  });

  box.querySelectorAll('.user-cancel-pwd-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.resetPwdUserId = null;
      renderUsers();
    });
  });

  box.querySelectorAll('.user-save-pwd-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const pwd = box.querySelector(`.user-pwd-input[data-id="${id}"]`)?.value || '';
      if (pwd.length < 6) {
        showToast('新密码至少 6 位', 'error');
        return;
      }
      try {
        const res = await api(`/api/users/${id}`, {
          method: 'PUT',
          body: { password: pwd },
        });
        state.resetPwdUserId = null;
        state.users = res.users || [];
        renderUsers();
        showToast('密码已重置', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  box.querySelectorAll('.user-toggle-active-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = Number(btn.dataset.id);
      const nextActive = btn.dataset.active !== '1';
      try {
        const res = await api(`/api/users/${id}`, {
          method: 'PUT',
          body: { active: nextActive },
        });
        state.users = res.users || [];
        renderUsers();
        showToast(nextActive ? '账号已启用' : '账号已停用', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  box.querySelectorAll('.user-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.resetPwdUserId = null;
      state.confirmDeleteUserId = Number(btn.dataset.id);
      renderUsers();
    });
  });

  box.querySelectorAll('.user-cancel-del-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmDeleteUserId = null;
      renderUsers();
    });
  });

  box.querySelectorAll('.user-confirm-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/users/${btn.dataset.id}`, { method: 'DELETE' });
        state.confirmDeleteUserId = null;
        state.users = res.users || [];
        renderUsers();
        showToast('已删除账号');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

function applyRolePermissions() {
  const user = state.user;
  const isAdmin = user?.role === 'admin';
  document.querySelectorAll('.admin-only').forEach((el) => {
    el.classList.toggle('hidden', !isAdmin);
  });
  if (user) {
    const roleText = isAdmin ? '管理员' : '销售人员';
    $('sidebar-user-name').textContent = user.name || user.email;
    $('sidebar-user-role').textContent = roleText;
    $('settings-current-user').textContent = `当前账号：${user.name || ''} (${user.email}) · 角色：${roleText}`;
  }
}

function disconnectRealtimeSync() {
  if (state.crmEventSource) {
    try {
      state.crmEventSource.close();
    } catch {
      // ignore
    }
    state.crmEventSource = null;
  }
  if (state.syncRefreshTimer) {
    clearInterval(state.syncRefreshTimer);
    state.syncRefreshTimer = null;
  }
}

async function checkAndRefreshFromCrm(showNotify = false) {
  if (!state.user) return;
  const now = Date.now();
  if (now - state.lastSyncCheckAt < 1200) return;
  state.lastSyncCheckAt = now;
  try {
    const status = await api('/api/sync/status');
    const nextSig = status.syncedSignature || status.crmSignature || '';
    const changed = Boolean(status.changed) || (state.lastCrmSignature && nextSig && nextSig !== state.lastCrmSignature);
    if (nextSig) state.lastCrmSignature = nextSig;
    if (changed) {
      await Promise.all([loadMeta(), loadAnalysis(), loadCustomers()]);
      if (showNotify) {
        showToast('🔄 检测到 CardCRM 客户更新，已自动同步', 'success');
      }
    }
  } catch {
    // ignore transient poll errors
  }
}

function connectRealtimeSync() {
  disconnectRealtimeSync();
  if (!state.user || typeof EventSource === 'undefined') return;

  const pill = $('crm-live-sync-pill');
  const es = new EventSource('/api/events');
  state.crmEventSource = es;

  es.addEventListener('connected', (evt) => {
    try {
      const data = JSON.parse(evt.data || '{}');
      if (data.signature) state.lastCrmSignature = data.signature;
    } catch {
      // ignore
    }
    if (pill) {
      pill.className = 'pill ok';
      pill.textContent = '🟢 与 CRM 实时同步';
    }
  });

  es.addEventListener('crm_updated', async (evt) => {
    let info = {};
    try {
      info = JSON.parse(evt.data || '{}');
    } catch {
      // ignore
    }
    if (info.signature) state.lastCrmSignature = info.signature;
    await Promise.all([loadMeta(), loadAnalysis(), loadCustomers()]);
    if (info.analyzedCount || info.deletedCount) {
      showToast(
        `🔄 CRM 已更新并自动同步：新增/更新 ${info.analyzedCount || 0} 位${info.deletedCount ? `，清理已删除 ${info.deletedCount} 位` : ''}`,
        'success'
      );
    }
  });

  es.addEventListener('followup_updated', async (evt) => {
    let info = {};
    try {
      info = JSON.parse(evt.data || '{}');
    } catch {
      // ignore
    }
    await Promise.all([loadMeta(), loadFollowups()]);
    if (info.humanReplies) {
      showToast(`📬 检测到 ${info.humanReplies} 位客户真人回复并已自动通知销售`, 'success');
    }
  });

  es.onerror = () => {
    if (pill) {
      pill.className = 'pill warn';
      pill.textContent = '🟡 自动轮询同步中';
    }
  };

  // Fallback check every 8 seconds if tab is visible
  state.syncRefreshTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && state.user) {
      checkAndRefreshFromCrm(true);
    }
  }, 8000);
}

function showLoginScreen() {
  disconnectRealtimeSync();
  state.user = null;
  $('app-shell').classList.add('hidden');
  $('login-screen').classList.remove('hidden');
}

async function showAppShell(user) {
  state.user = user;
  $('login-error').classList.add('hidden');
  $('login-screen').classList.add('hidden');
  $('app-shell').classList.remove('hidden');
  applyRolePermissions();
  await Promise.all([loadMeta(), loadTemplatesAndAttachments()]);
  await Promise.all([loadAnalysis(), loadCustomers()]);
  connectRealtimeSync();
}

// --- TAB 7: HOLIDAY & EXHIBITION/VISIT MASS BROADCAST ---
const CAMPAIGN_CONFIG = {
  holiday: {
    pageTitle: '🎉 节假日群发祝福（按国家/区域自动归类）',
    pageSubtitle: '面向全部 CRM 客户（含已发过开发信的老客户），根据地址、电话区号、域名与备注按国家自动归类，精准发送圣诞节、犹太节日、新年等祝福邮件',
    step1Title: '1. 选择节假日祝福模板（支持自定义编辑、图片与签名）',
    step3Title: '3. 祝福模板编辑、签名图片与群发控制台',
    sendBtnText: '🚀 一键群发节日祝福',
    emptyTplHint: '暂无节假日模板，可在「开发信模板库」新建并将模板用途设为「🎉 节假日祝福群发」',
    skipRecentText: '跳过近 14 天已发送过同一节日祝福的客户（防止重复连发；以往商务开发信客户不会跳过）',
  },
  event: {
    pageTitle: '🎪 展会邀约与来访 ZEP 工厂邀请（按欧洲/美国/中东/大区域归类）',
    pageSubtitle: '按欧洲、美国/北美、中东及亚太其他大区域一键筛选目标客户，群发展会展位邀约或邀请客户参观 ZEP 工厂与现场拜访（包含全部老客户）',
    step1Title: '1. 选择展会 / 拜访邀请模板（支持自定义编辑、图片与签名）',
    step3Title: '3. 邀请函编辑、签名图片与群发控制台',
    sendBtnText: '🚀 一键群发展会/拜访邀请',
    emptyTplHint: '暂无展会/拜访模板，可在「开发信模板库」新建并将模板用途设为「🎪 展会与拜访邀请」',
    skipRecentText: '跳过近 14 天已发送过同一展会/拜访邀请的客户（防止重复连发；以往商务开发信客户不会跳过）',
  },
};

function getCampaignBucket() {
  const kind = state.activeCampaignType === 'event' ? 'event' : 'holiday';
  return state.campaigns[kind];
}

function updateCampaignChrome() {
  const kind = state.activeCampaignType === 'event' ? 'event' : 'holiday';
  const cfg = CAMPAIGN_CONFIG[kind];
  if ($('holiday-page-title')) $('holiday-page-title').textContent = cfg.pageTitle;
  if ($('holiday-page-subtitle')) $('holiday-page-subtitle').textContent = cfg.pageSubtitle;
  if ($('holiday-step1-title')) $('holiday-step1-title').textContent = cfg.step1Title;
  if ($('holiday-step3-title')) $('holiday-step3-title').textContent = cfg.step3Title;
  if ($('holiday-send-btn-text')) $('holiday-send-btn-text').textContent = cfg.sendBtnText;
  const skipSpan = $('holiday-skip-recent')?.parentElement?.querySelector('span');
  if (skipSpan) skipSpan.textContent = cfg.skipRecentText;
}

function doesHolidayTplMatchCountry(targetCountries = '', countryCode = '') {
  const raw = String(targetCountries || '').trim().toUpperCase();
  if (!raw || raw === 'ALL') return true;
  const targets = raw.split(/[,，\s]+/).filter(Boolean);
  if (!targets.length || targets.includes('ALL')) return true;
  return targets.includes(String(countryCode || '').trim().toUpperCase());
}

function getActiveHolidayTemplate() {
  const ov = state.holidayOverview;
  const kind = state.activeCampaignType === 'event' ? 'event' : 'holiday';
  const tpls = (kind === 'event' ? ov?.eventTemplates : ov?.holidayTemplates) || ov?.templates || [];
  const bucket = getCampaignBucket();
  return tpls.find((t) => Number(t.id) === Number(bucket.activeTplId)) || tpls[0] || null;
}

function updateHolidaySelectedCounters() {
  const bucket = getCampaignBucket();
  const count = bucket.selectedIds.size;
  if ($('hol-stat-selected')) $('hol-stat-selected').textContent = String(count);
  if ($('holiday-send-count')) $('holiday-send-count').textContent = String(count);
  const ov = state.holidayOverview;
  if (ov) {
    if ($('hol-stat-total')) $('hol-stat-total').textContent = String(ov.totalCustomers || 0);
    if ($('hol-stat-email')) $('hol-stat-email').textContent = String(ov.emailCustomers || 0);
    if ($('hol-stat-classified')) $('hol-stat-classified').textContent = String(ov.classifiedCustomers || 0);
    if ($('nav-holiday-count')) $('nav-holiday-count').textContent = String(ov.totalCustomers || 0);
    if ($('nav-events-count')) $('nav-events-count').textContent = String(ov.totalCustomers || 0);
  }
}

function renderHolidayTemplateCards() {
  const grid = $('holiday-tpl-grid');
  if (!grid) return;
  const ov = state.holidayOverview;
  const kind = state.activeCampaignType === 'event' ? 'event' : 'holiday';
  const tpls = (kind === 'event' ? ov?.eventTemplates : ov?.holidayTemplates) || ov?.templates || [];
  const bucket = getCampaignBucket();
  const cfg = CAMPAIGN_CONFIG[kind];

  if (!tpls.length) {
    grid.innerHTML = `<div class="muted small">${cfg.emptyTplHint}</div>`;
    return;
  }
  if (!bucket.activeTplId || !tpls.some((t) => Number(t.id) === Number(bucket.activeTplId))) {
    bucket.activeTplId = tpls[0].id;
    syncHolidayEditorFromTemplate(tpls[0]);
  }
  grid.innerHTML = tpls
    .map((t) => {
      const isActive = Number(t.id) === Number(bucket.activeTplId);
      const targets = String(t.target_countries || 'ALL').trim();
      const targetLabel = !targets || targets === 'ALL' ? '🌍 全球所有国家' : `🏳️ 适用: ${targets}`;
      return `
        <div class="holiday-tpl-card ${isActive ? 'active' : ''}" data-id="${t.id}">
          <div style="font-weight:600;font-size:0.9rem;">${escapeHtml(t.name)}</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            <span class="tag region">${escapeHtml(targetLabel)}</span>
            ${/<img\b/i.test(t.html_template || '') ? '<span class="tag sent">🖼️ 含签名图片</span>' : ''}
            ${!t.is_active ? '<span class="tag fail">已停用</span>' : ''}
          </div>
          <div class="muted small" style="line-height:1.35;">${escapeHtml(t.description || t.subject_template || '')}</div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('.holiday-tpl-card').forEach((card) => {
    card.addEventListener('click', () => {
      const tpl = tpls.find((x) => Number(x.id) === Number(card.dataset.id));
      if (!tpl) return;
      bucket.activeTplId = tpl.id;
      syncHolidayEditorFromTemplate(tpl);
      renderHolidayTemplateCards();
      renderHolidayCountryPills();
      scheduleHolidayPreview(30);
    });
  });
}

function setHolidayEditorMode(mode = 'text') {
  document.querySelectorAll('.holiday-mode-btn').forEach((btn) => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-outline', !active);
  });
  $('holiday-text-pane')?.classList.toggle('hidden', mode !== 'text');
  $('holiday-html-pane')?.classList.toggle('hidden', mode !== 'html');
}

function updateHolidayHtmlBadge() {
  const html = ($('holiday-html-input')?.value || '').trim();
  const badge = $('holiday-html-badge');
  if (!badge) return;
  const hasImg = /<img\b/i.test(html);
  badge.textContent = !html ? '无' : hasImg ? '含图HTML' : '有HTML';
}

function syncPlainTextToHolidayHtml(force = false) {
  const ta = $('holiday-html-input');
  if (!ta) return;
  if (!force && ta.value.trim()) return;
  const text = $('holiday-body-input')?.value || '';
  const htmlBody = plainTextToHtmlSnippet(text).replace(
    /\{\{\s*sender_signature\s*\}\}/g,
    '<div style="margin-top:12px;">{{sender_signature}}</div>'
  );
  ta.value = htmlBody;
  updateHolidayHtmlBadge();
}

function embedAttachmentImageIntoHoliday(attId) {
  const att = state.attachments.find((a) => a.id === Number(attId));
  if (!att) return;
  const cb = $('holiday-attachment-checks')?.querySelector(`input[type="checkbox"][value="${att.id}"]`);
  if (cb) cb.checked = true;

  if (!$('holiday-html-input')?.value.trim()) {
    syncPlainTextToHolidayHtml(true);
  }
  setHolidayEditorMode('html');
  const imgTag = `\n<p>${buildClientImgTagHtml(att, 520, 'border-radius:6px;')}</p>\n`;
  insertHtmlIntoEditor('holiday-html-input', imgTag);
  updateHolidayHtmlBadge();
  scheduleHolidayPreview(50);
  $('holiday-preview-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  showToast(`已将图片「${att.original_name}」插入节日正文 HTML，可立即预览或点击「💾 保存到节日模板」`, 'success');
}

function syncHolidayEditorFromTemplate(tpl) {
  if (!tpl) return;
  if ($('holiday-subject-input')) $('holiday-subject-input').value = tpl.subject_template || '';
  if ($('holiday-body-input')) $('holiday-body-input').value = tpl.body_template || '';
  if ($('holiday-html-input')) $('holiday-html-input').value = tpl.html_template || '';
  updateHolidayHtmlBadge();
  setHolidayEditorMode(tpl.html_template && /<img\b/i.test(tpl.html_template) ? 'html' : 'text');

  const attIds = new Set(
    String(tpl.attachment_ids || '')
      .split(/[,，]/)
      .map((x) => Number(x.trim()))
      .filter(Boolean)
  );
  renderAttachmentCheckboxes('holiday-attachment-checks', attIds);

  if ($('holiday-sender-select')) {
    $('holiday-sender-select').value = tpl.default_sender_id ? String(tpl.default_sender_id) : 'auto';
  }
}

function renderHolidayRegionPills() {
  const regBar = $('holiday-region-pills');
  const ov = state.holidayOverview;
  if (!regBar || !ov) return;
  const bucket = getCampaignBucket();
  const total = ov.totalCustomers || 0;
  const pills = [
    `<button type="button" class="country-pill ${bucket.regionFilter === 'ALL' ? 'active' : ''}" data-region="ALL">🌍 全部大区域 (${total})</button>`,
  ];
  for (const r of ov.regionSummary || []) {
    if (!r.count) continue;
    const isActive = bucket.regionFilter === r.code;
    pills.push(
      `<button type="button" class="country-pill ${isActive ? 'active' : ''}" data-region="${escapeHtml(r.code)}">${r.flag} ${escapeHtml(r.name)} (${r.count})</button>`
    );
  }
  regBar.innerHTML = pills.join('');
  regBar.querySelectorAll('.country-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      bucket.regionFilter = btn.dataset.region || 'ALL';
      bucket.countryFilter = 'ALL';
      renderHolidayRegionPills();
      renderHolidayCountryPills();
      renderHolidayCustomerList();
    });
  });
}

function renderHolidayCountryPills() {
  const bar = $('holiday-country-pills');
  const ov = state.holidayOverview;
  if (!bar || !ov) return;

  const bucket = getCampaignBucket();
  const activeTpl = getActiveHolidayTemplate();
  const targetCountries = activeTpl?.target_countries || 'ALL';
  const filteredCountries = (ov.countrySummary || []).filter(
    (s) => bucket.regionFilter === 'ALL' || s.regionGroup === bucket.regionFilter
  );
  const totalForScope = filteredCountries.reduce((acc, s) => acc + s.count, 0);

  const pills = [
    `<button type="button" class="country-pill ${bucket.countryFilter === 'ALL' ? 'active' : ''}" data-code="ALL">全部国家 (${totalForScope})</button>`,
  ];
  for (const s of filteredCountries) {
    const isRec = targetCountries !== 'ALL' && doesHolidayTplMatchCountry(targetCountries, s.code);
    const isActive = bucket.countryFilter === s.code;
    pills.push(
      `<button type="button" class="country-pill ${isRec ? 'recommended' : ''} ${isActive ? 'active' : ''}" data-code="${escapeHtml(s.code)}" title="${isRec ? '当前选中模板推荐此国家' : ''}">${s.flag} ${escapeHtml(s.name)} (${s.count})${isRec ? ' ★' : ''}</button>`
    );
  }
  bar.innerHTML = pills.join('');

  if ($('holiday-country-hint') && activeTpl) {
    const tc = String(activeTpl.target_countries || 'ALL').trim();
    $('holiday-country-hint').textContent =
      !tc || tc === 'ALL'
        ? '当前模板适用全球所有国家'
        : `带 ★ 为「${activeTpl.name.replace(/^[^\s]+\s*/, '')}」推荐国家 (${tc})`;
  }

  bar.querySelectorAll('.country-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      bucket.countryFilter = btn.dataset.code || 'ALL';
      renderHolidayCountryPills();
      renderHolidayCustomerList();
    });
  });
}

function populateHolidayCountryDropdowns() {
  const catalog = state.holidayOverview?.countryCatalog || state.meta?.countryCatalog || [];
  const batchSel = $('holiday-batch-country-select');
  if (batchSel && catalog.length) {
    const prev = batchSel.value;
    batchSel.innerHTML = '<option value="AUTO">🔄 恢复自动识别</option>';
    for (const c of catalog) {
      if (c.code === 'UNKNOWN') continue;
      const opt = document.createElement('option');
      opt.value = c.code;
      opt.textContent = `${c.flag} ${c.name} (${c.code})`;
      batchSel.appendChild(opt);
    }
    if (prev) batchSel.value = prev;
  }

  const prevCustSel = $('holiday-preview-customer-select');
  const customers = state.holidayOverview?.customers || [];
  if (prevCustSel) {
    const prev = prevCustSel.value;
    prevCustSel.innerHTML = '<option value="">示例客户：Alexander Reece (US)</option>';
    for (const c of customers.slice(0, 60)) {
      const opt = document.createElement('option');
      opt.value = String(c.id);
      opt.textContent = `${c.flag} ${c.name || '未命名'} · ${c.company || c.email || ''} (${c.country_name})`;
      prevCustSel.appendChild(opt);
    }
    if (prev && Array.from(prevCustSel.options).some((o) => o.value === prev)) {
      prevCustSel.value = prev;
    }
  }
}

function getFilteredHolidayCustomers() {
  const ov = state.holidayOverview;
  if (!ov) return [];
  const bucket = getCampaignBucket();
  const q = String($('holiday-filter-q')?.value || '').trim().toLowerCase();
  const fWeb = String($('holiday-filter-website')?.value || '').trim().toLowerCase();
  const fComp = String($('holiday-filter-company')?.value || '').trim();
  const fCreator = String($('holiday-filter-created-by')?.value || '').trim();
  const fDate = String($('holiday-filter-created-date')?.value || '').trim();

  return (ov.customers || []).filter((c) => {
    if (bucket.regionFilter !== 'ALL' && c.region_group !== bucket.regionFilter) {
      return false;
    }
    if (bucket.countryFilter !== 'ALL' && c.country_code !== bucket.countryFilter) {
      return false;
    }
    if (fWeb && String(c.website_domain || '').toLowerCase() !== fWeb) {
      return false;
    }
    if (fComp && String(c.company || '').trim() !== fComp) {
      return false;
    }
    if (fCreator && String(c.created_by || '').trim() !== fCreator) {
      return false;
    }
    if (fDate && String(c.created_at || '').slice(0, 10) !== fDate) {
      return false;
    }
    if (q) {
      const hay = `${c.name} ${c.company} ${c.email} ${c.address} ${c.country_name} ${c.country_code} ${c.website_domain || ''} ${c.created_by || ''} ${c.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderHolidayCustomerList() {
  const box = $('holiday-customer-list');
  const ov = state.holidayOverview;
  if (!box || !ov) return;
  const bucket = getCampaignBucket();
  const rows = getFilteredHolidayCustomers();
  const catalog = ov.countryCatalog || [];
  const activeTpl = getActiveHolidayTemplate();

  if (!rows.length) {
    box.innerHTML = '<div class="muted small" style="padding:18px;text-align:center;">当前筛选条件下暂无客户</div>';
    updateHolidaySelectedCounters();
    return;
  }

  const optionsHtml = (selectedCode) => {
    let html = `<option value="AUTO"${selectedCode === 'UNKNOWN' ? ' selected' : ''}>❓ 未识别 / 自动</option>`;
    for (const cat of catalog) {
      if (cat.code === 'UNKNOWN') continue;
      html += `<option value="${escapeHtml(cat.code)}"${selectedCode === cat.code ? ' selected' : ''}>${cat.flag} ${escapeHtml(cat.name)}</option>`;
    }
    return html;
  };

  box.innerHTML = rows
    .map((c) => {
      const checked = bucket.selectedIds.has(Number(c.id));
      const sameTplSent = activeTpl && (c.recent_holiday_sends || []).find((r) => Number(r.template_id) === Number(activeTpl.id));
      const anyHolidaySent = (c.recent_holiday_sends || [])[0];
      return `
        <div class="holiday-customer-row">
          <input type="checkbox" class="hol-row-cb" data-id="${c.id}" ${checked ? 'checked' : ''} ${!c.has_email ? 'disabled title="无有效邮箱"' : ''} />
          <div>
            <div class="bold">${escapeHtml(c.name || '未命名')}${c.company ? ` <span class="muted small">· ${escapeHtml(c.company)}</span>` : ''}</div>
            <div class="muted small">${escapeHtml(c.address || c.phone || c.country_reason || '无地址')}</div>
          </div>
          <div style="word-break:break-all;">
            ${c.has_email ? escapeHtml(c.email) : '<span class="tag fail">无邮箱</span>'}
            <div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
              ${c.last_outreach_at ? `<span class="muted" style="font-size:0.72rem;">已发开发信</span>` : ''}
              <button type="button" class="btn btn-sm btn-outline open-map-btn" data-id="${c.id}" style="padding:1px 6px;font-size:0.72rem;">📍 地图</button>
              <button type="button" class="btn btn-sm btn-outline open-social-btn" data-id="${c.id}" style="padding:1px 6px;font-size:0.72rem;">🔗 搜社媒</button>
            </div>
          </div>
          <div>
            <select class="hol-country-select" data-id="${c.id}" title="${escapeHtml(c.country_reason || '')}">
              ${optionsHtml(c.country_code)}
            </select>
            <div class="muted" style="font-size:0.7rem;margin-top:2px;">${c.country_source === 'manual' ? '手动指定' : c.country_source === 'ai' ? 'AI识别' : escapeHtml(c.country_reason || '')}</div>
          </div>
          <div>
            ${
              sameTplSent
                ? `<span class="tag sim">已发此模板 (${escapeHtml(sameTplSent.created_at.slice(5, 16))})</span>`
                : anyHolidaySent
                  ? `<span class="tag">近期发过同类 (${escapeHtml(anyHolidaySent.created_at.slice(5, 16))})</span>`
                  : `<span class="tag">${c.has_email ? '待发送' : '待补邮箱'}</span>`
            }
          </div>
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('.hol-row-cb').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = Number(cb.dataset.id);
      if (cb.checked) bucket.selectedIds.add(id);
      else bucket.selectedIds.delete(id);
      updateHolidaySelectedCounters();
    });
  });

  box.querySelectorAll('.hol-country-select').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        const res = await api('/api/holiday/customer-country', {
          method: 'PUT',
          body: {
            customerId: Number(sel.dataset.id),
            country_code: sel.value,
            campaignType: state.activeCampaignType,
          },
        });
        state.holidayOverview = res;
        populateHolidayCountryDropdowns();
        renderHolidayRegionPills();
        renderHolidayCountryPills();
        renderHolidayCustomerList();
        showToast('已更新客户国家归类', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  box.querySelectorAll('.open-social-btn').forEach((btn) => {
    btn.addEventListener('click', () => openSocialModal(Number(btn.dataset.id)));
  });

  box.querySelectorAll('.open-map-btn').forEach((btn) => {
    btn.addEventListener('click', () => openCustomerMapModal(Number(btn.dataset.id)));
  });

  updateHolidaySelectedCounters();
}

function selectHolidayRecommendedCustomers() {
  const ov = state.holidayOverview;
  const tpl = getActiveHolidayTemplate();
  if (!ov || !tpl) return;
  const bucket = getCampaignBucket();
  const target = tpl.target_countries || 'ALL';
  let added = 0;
  bucket.selectedIds.clear();
  for (const c of ov.customers || []) {
    if (!c.has_email) continue;
    if (doesHolidayTplMatchCountry(target, c.country_code)) {
      bucket.selectedIds.add(Number(c.id));
      added += 1;
    }
  }
  renderHolidayCustomerList();
  showToast(`已按模板适用国家勾选 ${added} 位有效邮箱客户`, 'success');
}

function scheduleHolidayPreview(delay = 180) {
  if (state.holidayPreviewTimer) clearTimeout(state.holidayPreviewTimer);
  state.holidayPreviewTimer = setTimeout(() => {
    refreshHolidayPreview().catch(() => {});
  }, delay);
}

async function refreshHolidayPreview() {
  const frame = $('holiday-preview-frame');
  const tpl = getActiveHolidayTemplate();
  if (!frame || !tpl) return;
  const customerId = $('holiday-preview-customer-select')?.value || '';
  const senderVal = $('holiday-sender-select')?.value || 'auto';
  const attachmentIds = getCheckedAttachmentIds('holiday-attachment-checks');
  try {
    const res = await api('/api/templates/preview', {
      method: 'POST',
      body: {
        subject_template: $('holiday-subject-input')?.value || tpl.subject_template || '',
        body_template: $('holiday-body-input')?.value || tpl.body_template || '',
        html_template: $('holiday-html-input')?.value ?? tpl.html_template ?? '',
        default_sender_id: senderVal !== 'auto' ? Number(senderVal) : tpl.default_sender_id || null,
        attachment_ids: attachmentIds.join(', '),
        customerId: customerId ? Number(customerId) : null,
        includeIps: false,
      },
    });
    const senderText = res.sender ? `${res.sender.name} <${res.sender.email}>` : res.sender_email || '全局默认设置';
    if ($('holiday-preview-meta')) {
      $('holiday-preview-meta').textContent = `发件人：${senderText} · 主题：${res.subject || '(空)'} · 模式：${
        res.hasHtmlTemplate ? 'HTML 富文本（支持图片与签名）' : '纯文本 + 自动排版预览'
      }`;
    }
    renderSignatureStatusBar($('holiday-signature-status'), res, senderText);
    frame.srcdoc = wrapEmailPreviewDoc(res.previewHtml || plainTextToHtmlSnippet(res.body || ''));
    renderPreviewAttachmentsStrip($('holiday-preview-attachments'), res, {
      htmlTextareaId: 'holiday-html-input',
      onEmbed: (aid) => embedAttachmentImageIntoHoliday(aid),
      onResize: (aid, w) => {
        if (updateEmbeddedImgWidthInTextarea('holiday-html-input', aid, w)) {
          updateHolidayHtmlBadge();
          scheduleHolidayPreview(30);
          showToast(`已调整图片宽度为 ${w}px（预览与实收一致），可点击「💾 保存到节日模板」`, 'success');
        }
      },
    });
  } catch (err) {
    if ($('holiday-preview-meta')) $('holiday-preview-meta').textContent = `预览失败：${err.message}`;
  }
}

async function loadHolidayOverview(campaignType = null) {
  if (campaignType) {
    state.activeCampaignType = campaignType === 'event' ? 'event' : 'holiday';
  }
  const kind = state.activeCampaignType === 'event' ? 'event' : 'holiday';
  updateCampaignChrome();
  try {
    const data = await api(`/api/campaign/overview?type=${kind}`);
    state.holidayOverview = data;
    if (data.facets) populateFacetSelects(data.facets);
    populateHolidayCountryDropdowns();
    renderHolidayTemplateCards();
    const activeTpl = getActiveHolidayTemplate();
    if (activeTpl) syncHolidayEditorFromTemplate(activeTpl);
    renderHolidayRegionPills();
    renderHolidayCountryPills();
    renderHolidayCustomerList();
    renderCcSelector('holiday-cc-checks', 'holiday-cc-extra');
    scheduleHolidayPreview(40);
  } catch (err) {
    showToast(`加载群发列表失败：${err.message}`, 'error');
  }
}

async function sendHolidayBroadcast(dryRun) {
  const kind = state.activeCampaignType === 'event' ? 'event' : 'holiday';
  const bucket = getCampaignBucket();
  const tpl = getActiveHolidayTemplate();
  if (!tpl) {
    showToast('请先选择一个发送模板', 'error');
    return;
  }
  const customerIds = Array.from(bucket.selectedIds);
  if (!customerIds.length) {
    showToast('请先勾选需要群发的客户', 'error');
    return;
  }

  $('holiday-progress')?.classList.remove('hidden');
  $('holiday-results').innerHTML = '';
  $('holiday-progress-fill').style.width = '0%';
  $('holiday-progress-text').textContent = '正在准备群发任务...';

  try {
    const res = await api('/api/campaign/send', {
      method: 'POST',
      body: {
        customerIds,
        templateId: tpl.id,
        campaignType: kind,
        senderId: $('holiday-sender-select')?.value || 'auto',
        cc: getSelectedCcString('holiday-cc-checks', 'holiday-cc-extra'),
        attachmentIds: getCheckedAttachmentIds('holiday-attachment-checks'),
        subjectOverride: $('holiday-subject-input')?.value || '',
        bodyOverride: $('holiday-body-input')?.value || '',
        htmlOverride: $('holiday-html-input')?.value ?? '',
        skipRecentDays: $('holiday-skip-recent')?.checked ? 14 : 0,
        dryRun: Boolean(dryRun),
      },
    });
    bucket.batchId = res.batchId;

    const poll = async () => {
      if (!bucket.batchId) return;
      const job = await api(`/api/send/batch/${bucket.batchId}`);
      const pct = job.total ? Math.round((job.processed / job.total) * 100) : 100;
      $('holiday-progress-fill').style.width = `${pct}%`;
      $('holiday-progress-text').textContent = `状态：${job.status} · 进度 ${job.processed}/${job.total} · 已发 ${job.sent} · 模拟 ${job.simulated} · 跳过 ${job.skipped} · 失败 ${job.failed}`;

      $('holiday-results').innerHTML = (job.results || [])
        .slice(-20)
        .map(
          (r) => `<div style="padding:3px 0;border-bottom:1px solid #f1f5f9;">
            <strong>${escapeHtml(r.name || '未命名')}</strong> (${escapeHtml(r.country || '')}) -> ${escapeHtml(r.status)} ${escapeHtml(r.reason || r.error || '')}
          </div>`
        )
        .join('');

      if (job.status === 'running' || job.status === 'paused') {
        setTimeout(() => poll().catch(() => {}), 500);
      } else {
        const label = kind === 'event' ? '展会/拜访邀请' : '节假日祝福';
        showToast(
          dryRun
            ? `🧪 ${label}模拟群发完成：模拟 ${job.simulated} 封，跳过 ${job.skipped}`
            : `🎉 ${label}群发完成：成功发送 ${job.sent} 封，跳过 ${job.skipped}，失败 ${job.failed}`,
          job.failed ? 'error' : 'success'
        );
        await Promise.all([loadMeta(), loadHolidayOverview(kind), loadLogs()]);
      }
    };
    setTimeout(() => poll().catch(() => {}), 300);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function bindHolidayEvents() {
  $('holiday-refresh-btn')?.addEventListener('click', () => loadHolidayOverview());
  $('holiday-detect-ai-btn')?.addEventListener('click', async () => {
    const btn = $('holiday-detect-ai-btn');
    btn.disabled = true;
    btn.textContent = '🤖 识别归类中...';
    try {
      const res = await api('/api/holiday/detect-ai', {
        method: 'POST',
        body: { onlyUnknown: true, campaignType: state.activeCampaignType },
      });
      state.holidayOverview = res;
      populateHolidayCountryDropdowns();
      renderHolidayRegionPills();
      renderHolidayCountryPills();
      renderHolidayCustomerList();
      showToast(
        res.aiUsed
          ? `✨ AI + 规则已完成国家识别（AI 补充归类 ${res.aiUpdated || 0} 位，总已归类 ${res.classifiedCustomers}/${res.totalCustomers}）`
          : `✅ 规则引擎已完成国家归类（已识别 ${res.classifiedCustomers}/${res.totalCustomers} 位；配置大模型 Key 可用 AI 进一步补全未识别客户）`,
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🤖 AI / 规则重新归类国家';
    }
  });

  ['holiday-filter-q', 'holiday-filter-website', 'holiday-filter-company', 'holiday-filter-created-by', 'holiday-filter-created-date'].forEach((id) => {
    $(id)?.addEventListener(id === 'holiday-filter-q' ? 'input' : 'change', () => {
      updateResetFilterButtons();
      renderHolidayCustomerList();
    });
  });
  $('holiday-reset-filters-btn')?.addEventListener('click', () => {
    ['holiday-filter-q', 'holiday-filter-website', 'holiday-filter-company', 'holiday-filter-created-by', 'holiday-filter-created-date'].forEach((id) => {
      if ($(id)) $(id).value = '';
    });
    updateResetFilterButtons();
    renderHolidayCustomerList();
  });
  $('holiday-select-recommended-btn')?.addEventListener('click', selectHolidayRecommendedCustomers);
  $('holiday-select-visible-btn')?.addEventListener('click', () => {
    const bucket = getCampaignBucket();
    const rows = getFilteredHolidayCustomers();
    let cnt = 0;
    for (const c of rows) {
      if (c.has_email) {
        bucket.selectedIds.add(Number(c.id));
        cnt += 1;
      }
    }
    renderHolidayCustomerList();
    showToast(`已勾选当前列表 ${cnt} 位含邮箱客户`);
  });
  $('holiday-clear-select-btn')?.addEventListener('click', () => {
    getCampaignBucket().selectedIds.clear();
    renderHolidayCustomerList();
  });

  $('holiday-batch-country-btn')?.addEventListener('click', async () => {
    const ids = Array.from(getCampaignBucket().selectedIds);
    const code = $('holiday-batch-country-select')?.value || '';
    if (!ids.length) {
      showToast('请先勾选要修改国家的客户', 'error');
      return;
    }
    try {
      const res = await api('/api/holiday/customers/country-batch', {
        method: 'POST',
        body: { customerIds: ids, country_code: code, campaignType: state.activeCampaignType },
      });
      state.holidayOverview = res;
      populateHolidayCountryDropdowns();
      renderHolidayRegionPills();
      renderHolidayCountryPills();
      renderHolidayCustomerList();
      showToast(`已将 ${res.updated || ids.length} 位客户归类为所选国家`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('holiday-edit-tpl-btn')?.addEventListener('click', () => {
    const tpl = getActiveHolidayTemplate();
    if (!tpl) return;
    state.activeTemplateId = tpl.id;
    switchTab('templates');
    showToast(`已定位到模板「${tpl.name}」，可编辑文字或插入签名图片`, 'success');
  });

  ['holiday-subject-input', 'holiday-body-input', 'holiday-html-input'].forEach((id) => {
    $(id)?.addEventListener('input', () => {
      if (id === 'holiday-html-input') updateHolidayHtmlBadge();
      scheduleHolidayPreview(240);
    });
  });
  $('holiday-sender-select')?.addEventListener('change', () => scheduleHolidayPreview(40));
  $('holiday-preview-customer-select')?.addEventListener('change', () => scheduleHolidayPreview(20));
  $('holiday-attachment-checks')?.addEventListener('change', () => scheduleHolidayPreview(40));
  $('holiday-refresh-preview-btn')?.addEventListener('click', () => refreshHolidayPreview());

  document.querySelectorAll('.holiday-var-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const isHtmlMode = !$('holiday-html-pane')?.classList.contains('hidden');
      const ta = isHtmlMode ? $('holiday-html-input') : $('holiday-body-input');
      if (!ta) return;
      const v = chip.dataset.var;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + v + ta.value.slice(end);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = start + v.length;
      scheduleHolidayPreview(120);
    });
  });

  document.querySelectorAll('.holiday-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      if (mode === 'html' && !$('holiday-html-input')?.value.trim()) {
        syncPlainTextToHolidayHtml(false);
      }
      setHolidayEditorMode(mode);
    });
  });

  $('holiday-sync-html-btn')?.addEventListener('click', () => {
    syncPlainTextToHolidayHtml(true);
    setHolidayEditorMode('html');
    scheduleHolidayPreview(50);
    showToast('已按纯文本正文生成 HTML，可继续插入图片或签名');
  });

  $('holiday-clear-html-btn')?.addEventListener('click', () => {
    if (!$('holiday-html-input')?.value.trim()) return;
    $('holiday-html-input').value = '';
    updateHolidayHtmlBadge();
    setHolidayEditorMode('text');
    scheduleHolidayPreview(50);
    showToast('已清空 HTML，恢复纯文本祝福模板');
  });

  $('holiday-insert-image-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      const checked = new Set(getCheckedAttachmentIds('holiday-attachment-checks'));
      checked.add(att.id);
      renderAttachmentCheckboxes('holiday-attachment-checks', checked);
      renderAttachmentCheckboxes('tpl-attachment-checks', new Set(getCheckedAttachmentIds('tpl-attachment-checks')));
      renderAttachmentLibrary();
      embedAttachmentImageIntoHoliday(att.id);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('holiday-insert-sig-image-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const att = await uploadImageAttachment(file);
      const checked = new Set(getCheckedAttachmentIds('holiday-attachment-checks'));
      checked.add(att.id);
      renderAttachmentCheckboxes('holiday-attachment-checks', checked);
      renderAttachmentCheckboxes('tpl-attachment-checks', new Set(getCheckedAttachmentIds('tpl-attachment-checks')));
      renderAttachmentLibrary();
      if (!$('holiday-html-input')?.value.trim()) {
        syncPlainTextToHolidayHtml(true);
      }
      const sigTag = `\n<p style="margin-top:8px;">${buildClientImgTagHtml(att, 300, 'display:block;border-radius:4px;')}</p>\n`;
      $('holiday-html-input').value = `${$('holiday-html-input').value.trimEnd()}${sigTag}`;
      updateHolidayHtmlBadge();
      setHolidayEditorMode('html');
      scheduleHolidayPreview(40);
      showToast(`已将签名图片「${att.original_name}」追加到节日模板底部，可点击「💾 保存到节日模板」`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      e.target.value = '';
    }
  });

  $('holiday-save-tpl-btn')?.addEventListener('click', async () => {
    const tpl = getActiveHolidayTemplate();
    if (!tpl) {
      showToast('请先选择一个节日模板', 'error');
      return;
    }
    const bodyVal = $('holiday-body-input')?.value.trim() || '';
    const htmlVal = $('holiday-html-input')?.value.trim() || '';
    const subjectVal = $('holiday-subject-input')?.value.trim() || '';
    if (!subjectVal) {
      showToast('邮件主题不能为空', 'error');
      return;
    }
    if (!bodyVal && !htmlVal) {
      showToast('正文与 HTML 不能同时为空', 'error');
      return;
    }
    const senderSel = $('holiday-sender-select')?.value || 'auto';
    try {
      const res = await api(`/api/templates/${tpl.id}`, {
        method: 'PUT',
        body: {
          subject_template: subjectVal,
          body_template: bodyVal,
          html_template: htmlVal,
          attachment_ids: getCheckedAttachmentIds('holiday-attachment-checks').join(', '),
          default_sender_id: senderSel !== 'auto' ? Number(senderSel) : null,
        },
      });
      state.templates = res.templates || state.templates;
      if (state.holidayOverview) {
        state.holidayOverview.holidayTemplates = state.templates.filter((t) => t.template_type === 'holiday');
        state.holidayOverview.eventTemplates = state.templates.filter((t) => t.template_type === 'event');
        renderHolidayTemplateCards();
      }
      renderTemplatesTab();
      showToast('💾 已将图片、签名与正文改动永久保存到当前模板', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('holiday-add-cc-btn')?.addEventListener('click', async () => {
    const raw = $('holiday-cc-extra')?.value.trim() || '';
    const emails = raw
      .split(/[,;，；\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes('@'));
    if (!emails.length) {
      showToast('请先输入有效的抄送邮箱地址', 'error');
      return;
    }
    try {
      const keptChecked = new Set(
        Array.from($('holiday-cc-checks')?.querySelectorAll('input[type="checkbox"]:checked') || []).map((cb) => cb.value)
      );
      let latestList = state.ccContacts;
      for (const em of emails) {
        const res = await api('/api/cc-contacts', {
          method: 'POST',
          body: { email: em, name: '', auto_check: true },
        });
        latestList = res.ccContacts || latestList;
        keptChecked.add(res.item?.email || em);
      }
      state.ccContacts = latestList;
      renderCcSelector('holiday-cc-checks', 'holiday-cc-extra', { preserveChecked: keptChecked, clearExtra: true });
      renderCcContactsList();
      showToast('已保存到可选抄送对象列表', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('holiday-sim-btn')?.addEventListener('click', () => sendHolidayBroadcast(true));
  $('holiday-send-btn')?.addEventListener('click', () => sendHolidayBroadcast(false));

  $('holiday-pause-btn')?.addEventListener('click', async () => {
    const bucket = getCampaignBucket();
    if (!bucket.batchId) return;
    const isPaused = $('holiday-pause-btn').textContent.includes('继续');
    await api(`/api/send/batch/${bucket.batchId}/control`, {
      method: 'POST',
      body: { action: isPaused ? 'resume' : 'pause' },
    });
    $('holiday-pause-btn').textContent = isPaused ? '⏸ 暂停' : '▶ 继续';
  });
  $('holiday-cancel-btn')?.addEventListener('click', async () => {
    const bucket = getCampaignBucket();
    if (!bucket.batchId) return;
    await api(`/api/send/batch/${bucket.batchId}/control`, {
      method: 'POST',
      body: { action: 'cancel' },
    });
  });

  bindSocialModalEvents();
  bindMapEvents();
}

// --- SOCIAL MEDIA DISCOVERY & QUICK-CONNECT MODAL ---
function renderSocialModalState(payload) {
  const c = payload.customer || {};
  $('social-modal-title').textContent = `🔗 ${c.name || '客户'} · 社交媒体搜索与加好友`;
  $('social-modal-sub').textContent = [c.company, c.title, c.country_name ? `${c.flag || ''} ${c.country_name}` : ''].filter(Boolean).join(' · ');
  $('social-customer-banner').innerHTML = `
    <strong>姓名/公司：</strong>${escapeHtml(c.name || '未知')} ${c.company ? `· ${escapeHtml(c.company)}` : ''}<br/>
    <strong>邮箱/电话/网站：</strong>${escapeHtml([c.email, c.phone, c.website].filter(Boolean).join(' | ') || '暂无')}
  `;

  const directList = $('social-direct-list');
  const direct = payload.directContacts || [];
  const savedIdsByUrl = new Map((payload.savedLinks || []).map((s) => [s.url, s.id]));
  if (!direct.length) {
    directList.innerHTML = '<div class="muted small">暂未记录直达社媒链接，可点击下方按钮搜索并在找到后保存。</div>';
  } else {
    directList.innerHTML = direct
      .map((item) => {
        const savedId = item.id || savedIdsByUrl.get(item.url);
        return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:#fff;flex-wrap:wrap;">
          <div style="min-width:0;flex:1;">
            <span class="bold">${item.icon || '🔗'} ${escapeHtml(item.label || item.platform)}</span>
            <span class="tag ${item.verified ? 'sent' : ''}" style="margin-left:6px;">${item.verified ? '已确认/CRM登记' : '按电话推测'}</span>
            <div class="muted small" style="word-break:break-all;">${escapeHtml(item.url)}</div>
          </div>
          <div class="btn-row">
            <a class="btn btn-sm btn-primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">↗️ 打开加好友</a>
            ${savedId ? `<button type="button" class="btn btn-sm btn-danger del-social-btn" data-link-id="${savedId}">删除</button>` : ''}
          </div>
        </div>`;
      })
      .join('');

    directList.querySelectorAll('.del-social-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await api(`/api/customers/${state.activeSocialCustomerId}/social/${btn.dataset.linkId}`, {
            method: 'DELETE',
          });
          renderSocialModalState(res);
          await Promise.all([loadAnalysis(), loadCustomers()]);
          showToast('已移除保存的社媒链接');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  const searchList = $('social-search-list');
  const searches = payload.searchLinks || [];
  searchList.innerHTML = searches.length
    ? searches
        .map(
          (s) =>
            `<a class="btn btn-sm btn-outline" href="${escapeHtml(s.url)}" target="_blank" rel="noopener" title="${escapeHtml(s.query || '')}">${s.icon || '🔎'} ${escapeHtml(s.title)} ↗</a>`
        )
        .join('')
    : '<span class="muted small">该客户缺少姓名、公司、域名与邮箱线索，请先补充基本信息后再搜索</span>';
}

async function openSocialModal(customerId) {
  state.activeSocialCustomerId = Number(customerId);
  $('social-discovered-box')?.classList.add('hidden');
  $('social-candidates-list').innerHTML = '';
  $('social-discover-notes').textContent = '';
  if ($('social-manual-url')) $('social-manual-url').value = '';
  if ($('social-manual-label')) $('social-manual-label').value = '';
  $('social-modal')?.classList.remove('hidden');

  try {
    const res = await api(`/api/customers/${customerId}/social`);
    renderSocialModalState(res);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function bindSocialModalEvents() {
  $('close-social-modal-btn')?.addEventListener('click', () => $('social-modal')?.classList.add('hidden'));
  $('social-modal-done-btn')?.addEventListener('click', () => $('social-modal')?.classList.add('hidden'));

  $('social-discover-btn')?.addEventListener('click', async () => {
    const cid = state.activeSocialCustomerId;
    if (!cid) return;
    const btn = $('social-discover-btn');
    btn.disabled = true;
    btn.textContent = '🪄 检索中...';
    try {
      const res = await api(`/api/customers/${cid}/social/discover`, { method: 'POST', body: {} });
      renderSocialModalState(res);
      $('social-discovered-box')?.classList.remove('hidden');
      $('social-discover-notes').textContent = (res.notes || []).join('；');
      const candList = $('social-candidates-list');
      const cands = res.candidates || [];
      if (!cands.length) {
        candList.innerHTML = '<div class="muted small">未在官网首页或公开结果直接抓取到链接，请直接点击上方平台按钮精确搜索后粘贴保存。</div>';
      } else {
        candList.innerHTML = cands
          .map(
            (cand) => `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border:1px solid #99f6e4;border-radius:8px;background:#fff;flex-wrap:wrap;">
              <div style="min-width:0;flex:1;">
                <span class="bold">${cand.icon || '🔗'} ${escapeHtml(cand.label || cand.platform)}</span>
                <span class="tag" style="margin-left:6px;">${cand.source === 'website_scrape' ? '官网提取' : '网页检索'}</span>
                <div class="muted small" style="word-break:break-all;">${escapeHtml(cand.url)}</div>
              </div>
              <div class="btn-row">
                <a class="btn btn-sm btn-outline" href="${escapeHtml(cand.url)}" target="_blank" rel="noopener">↗️ 打开核对</a>
                <button type="button" class="btn btn-sm btn-primary save-cand-social-btn" data-url="${escapeHtml(cand.url)}" data-platform="${escapeHtml(cand.platform || '')}" data-label="${escapeHtml(cand.label || '')}" data-source="${escapeHtml(cand.source || 'discover')}">✅ 确认并保存</button>
              </div>
            </div>`
          )
          .join('');
        candList.querySelectorAll('.save-cand-social-btn').forEach((sBtn) => {
          sBtn.addEventListener('click', async () => {
            try {
              const saved = await api(`/api/customers/${cid}/social/save`, {
                method: 'POST',
                body: {
                  url: sBtn.dataset.url,
                  platform: sBtn.dataset.platform,
                  label: sBtn.dataset.label,
                  source: sBtn.dataset.source,
                },
              });
              renderSocialModalState(saved);
              await Promise.all([loadAnalysis(), loadCustomers()]);
              showToast('已确认并保存该社交媒体账号', 'success');
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        });
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🪄 自动从官网/全网提取社媒链接';
    }
  });

  $('social-save-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cid = state.activeSocialCustomerId;
    if (!cid) return;
    const url = $('social-manual-url')?.value.trim() || '';
    const label = $('social-manual-label')?.value.trim() || '';
    if (!url) return;
    try {
      const res = await api(`/api/customers/${cid}/social/save`, {
        method: 'POST',
        body: { url, label, source: 'manual' },
      });
      $('social-manual-url').value = '';
      $('social-manual-label').value = '';
      renderSocialModalState(res);
      await Promise.all([loadAnalysis(), loadCustomers()]);
      showToast('已保存已确认的社交媒体主页链接', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// --- COMPANY GEOLOCATION & INTERACTIVE MAP ---
const MAP_TILE_PROVIDERS = {
  arcgis: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    options: { attribution: 'Tiles © Esri' },
  },
  osm: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{y}/{x}.png',
    options: { attribution: '© OpenStreetMap contributors' },
  },
  carto: {
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{y}/{x}{r}.png',
    options: { attribution: '© OpenStreetMap, © CARTO' },
  },
  amap: {
    url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    options: { subdomains: '1234', attribution: '© 高德地图' },
  },
};

function createLeafletTileLayer(providerKey = 'arcgis') {
  const cfg = MAP_TILE_PROVIDERS[providerKey] || MAP_TILE_PROVIDERS.arcgis;
  const layer = window.L.tileLayer(cfg.url, {
    maxZoom: 19,
    ...(cfg.options || {}),
  });
  let errCount = 0;
  layer.on('tileerror', () => {
    errCount += 1;
    if (errCount === 3 && !state.tileErrorToastShown) {
      state.tileErrorToastShown = true;
      showToast('当前地图底图加载较慢，可在上方下拉框切换 ArcGIS / 高德中文 / Carto 底图', 'info');
    }
  });
  return layer;
}

function getPrecisionMeta(precision = '') {
  if (precision === 'exact') return { cls: 'exact', tagCls: 'sent', text: '✅ 精确地址定位', zoom: 15 };
  if (precision === 'manual') return { cls: 'exact', tagCls: 'sent', text: '📌 手动校准坐标', zoom: 16 };
  if (precision === 'city') return { cls: 'city', tagCls: 'type', text: '🏙️ 城市级定位', zoom: 11 };
  if (precision === 'country_center') return { cls: 'country', tagCls: 'sim', text: '🌍 国家参考定位', zoom: 5 };
  return { cls: 'none', tagCls: 'fail', text: '⚠️ 未定位', zoom: 2 };
}

function createPinIcon(precision, active = false) {
  const meta = getPrecisionMeta(precision);
  return window.L.divIcon({
    className: 'custom-map-pin',
    html: `<div class="map-pin-dot ${meta.cls} ${active ? 'active' : ''}"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -10],
  });
}

function applyMapTileProvider(providerKey) {
  state.mapTileProvider = providerKey || 'arcgis';
  if ($('map-tile-select')) $('map-tile-select').value = state.mapTileProvider;
  if ($('map-modal-tile-select')) $('map-modal-tile-select').value = state.mapTileProvider;
  state.tileErrorToastShown = false;

  if (state.worldMap && window.L) {
    if (state.worldMapTileLayer) state.worldMap.removeLayer(state.worldMapTileLayer);
    state.worldMapTileLayer = createLeafletTileLayer(state.mapTileProvider).addTo(state.worldMap);
  }
  if (state.singleMap && window.L) {
    if (state.singleMapTileLayer) state.singleMap.removeLayer(state.singleMapTileLayer);
    state.singleMapTileLayer = createLeafletTileLayer(state.mapTileProvider).addTo(state.singleMap);
  }
}

function ensureWorldMap() {
  if (!window.L) {
    $('company-world-map').innerHTML =
      '<div class="muted" style="padding:36px;text-align:center;">未能加载地图组件（Leaflet），请刷新页面或检查静态资源。</div>';
    return null;
  }
  if (!state.worldMap) {
    state.worldMap = window.L.map('company-world-map', {
      worldCopyJump: true,
      center: [28, 12],
      zoom: 2,
    });
    state.worldMapTileLayer = createLeafletTileLayer(state.mapTileProvider).addTo(state.worldMap);
    state.worldMapMarkersLayer = window.L.layerGroup().addTo(state.worldMap);

    state.worldMap.on('popupopen', (ev) => {
      const el = ev.popup?.getElement?.();
      if (!el) return;
      el.querySelectorAll('.map-pop-action').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = Number(btn.dataset.id);
          const act = btn.dataset.action;
          if (act === 'detail') openCustomerMapModal(cid);
          if (act === 'social') openSocialModal(cid);
          if (act === 'send') openComposeModal(cid);
        });
      });
    });
  }
  return state.worldMap;
}

function buildMarkerPopupHtml(item) {
  const geo = item.geo || {};
  const pMeta = getPrecisionMeta(geo.precision);
  return `
    <div style="min-width:220px;max-width:280px;line-height:1.45;">
      <div style="font-weight:700;font-size:0.95rem;">${escapeHtml(item.company || item.name || '未命名公司')}</div>
      <div style="color:#475569;font-size:0.82rem;margin-top:2px;">
        👤 ${escapeHtml(item.name || '联系人')}${item.title ? ` · ${escapeHtml(item.title)}` : ''}
      </div>
      <div style="margin:5px 0;">
        <span class="tag ${pMeta.tagCls}">${pMeta.text}</span>
        ${item.country_name ? `<span class="tag">${escapeHtml(item.flag || '')} ${escapeHtml(item.country_name)}</span>` : ''}
      </div>
      <div style="font-size:0.8rem;color:#334155;"><strong>CRM地址：</strong>${escapeHtml(item.address || '未填写')}</div>
      ${
        geo.formatted_address && geo.formatted_address !== item.address
          ? `<div style="font-size:0.76rem;color:#64748b;margin-top:2px;"><strong>解析地址：</strong>${escapeHtml(geo.formatted_address)}</div>`
          : ''
      }
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
        <button type="button" class="btn btn-sm btn-outline map-pop-action" data-action="detail" data-id="${item.id}">🔍 精确调整</button>
        <button type="button" class="btn btn-sm btn-outline map-pop-action" data-action="social" data-id="${item.id}">🔗 搜社媒</button>
        <button type="button" class="btn btn-sm btn-primary map-pop-action" data-action="send" data-id="${item.id}">✉️ 发信</button>
      </div>
    </div>
  `;
}

function renderMapCustomerList() {
  const box = $('map-customer-list');
  if (!box) return;
  $('map-list-count').textContent = state.mapItems.length;
  if (!state.mapItems.length) {
    box.innerHTML = '<div class="muted small" style="padding:24px;text-align:center;">没有符合条件的客户。</div>';
    return;
  }

  box.innerHTML = state.mapItems
    .map((item) => {
      const geo = item.geo || {};
      const pMeta = getPrecisionMeta(geo.precision);
      const isActive = Number(state.activeMapCustomerId) === Number(item.id);
      return `
        <div class="map-list-item ${isActive ? 'active' : ''}" data-id="${item.id}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
            <div class="bold" style="font-size:0.9rem;">${escapeHtml(item.company || item.name || '未命名')}</div>
            <span class="tag ${pMeta.tagCls}" style="flex-shrink:0;">${pMeta.text}</span>
          </div>
          <div class="muted small" style="margin-top:2px;">
            ${escapeHtml([item.name, item.country_name ? `${item.flag || ''} ${item.country_name}`.trim() : ''].filter(Boolean).join(' · '))}
          </div>
          <div class="muted" style="font-size:0.78rem;margin-top:3px;word-break:break-word;">
            📍 ${escapeHtml(item.address || geo.formatted_address || '暂无地址信息')}
          </div>
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('.map-list-item').forEach((row) => {
    row.addEventListener('click', () => focusMapCustomer(Number(row.dataset.id)));
  });
}

function renderWorldMapMarkers({ focusCustomerId = null } = {}) {
  const map = ensureWorldMap();
  if (!map || !state.worldMapMarkersLayer) return;
  state.worldMapMarkersLayer.clearLayers();
  state.worldMapMarkersById.clear();

  const boundsPoints = [];
  const coordBuckets = new Map();

  for (const item of state.mapItems) {
    const geo = item.geo || {};
    if (!Number.isFinite(Number(geo.lat)) || !Number.isFinite(Number(geo.lng))) continue;
    let lat = Number(geo.lat);
    let lng = Number(geo.lng);
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const dupIdx = coordBuckets.get(key) || 0;
    coordBuckets.set(key, dupIdx + 1);
    if (dupIdx > 0) {
      const angle = dupIdx * 0.95;
      const spread = geo.precision === 'country_center' ? 0.55 : 0.0012;
      lat += Math.sin(angle) * spread * Math.sqrt(dupIdx);
      lng += Math.cos(angle) * spread * Math.sqrt(dupIdx);
    }

    const active = Number(focusCustomerId || state.activeMapCustomerId) === Number(item.id);
    const marker = window.L.marker([lat, lng], {
      icon: createPinIcon(geo.precision, active),
      title: `${item.company || item.name}`,
    }).bindPopup(buildMarkerPopupHtml(item), { maxWidth: 300 });

    marker.on('click', () => {
      state.activeMapCustomerId = Number(item.id);
      renderMapCustomerList();
    });

    marker.addTo(state.worldMapMarkersLayer);
    state.worldMapMarkersById.set(Number(item.id), { marker, item, lat, lng });
    boundsPoints.push([lat, lng]);
  }

  if (focusCustomerId && state.worldMapMarkersById.has(Number(focusCustomerId))) {
    focusMapCustomer(Number(focusCustomerId));
  } else if (boundsPoints.length === 1) {
    map.setView(boundsPoints[0], 11);
  } else if (boundsPoints.length > 1) {
    map.fitBounds(window.L.latLngBounds(boundsPoints), { padding: [36, 36], maxZoom: 12 });
  }
}

function focusMapCustomer(customerId) {
  const id = Number(customerId);
  state.activeMapCustomerId = id;
  renderMapCustomerList();
  const entry = state.worldMapMarkersById.get(id);
  if (!entry || !state.worldMap) {
    openCustomerMapModal(id);
    return;
  }
  const pMeta = getPrecisionMeta(entry.item.geo?.precision);
  state.worldMap.flyTo([entry.lat, entry.lng], Math.max(state.worldMap.getZoom(), pMeta.zoom), { duration: 0.6 });
  setTimeout(() => entry.marker.openPopup(), 350);
}

async function loadMapCustomers({ focusCustomerId = null } = {}) {
  try {
    const params = new URLSearchParams();
    if ($('map-filter-q')?.value.trim()) params.set('q', $('map-filter-q').value.trim());
    if ($('map-filter-country')?.value) params.set('country', $('map-filter-country').value);
    if ($('map-filter-region')?.value) params.set('market_region', $('map-filter-region').value);
    if ($('map-filter-intent')?.value) params.set('intent_level', $('map-filter-intent').value);
    if ($('map-filter-precision')?.value) params.set('precision', $('map-filter-precision').value);
    updateResetFilterButtons();

    const data = await api(`/api/map/customers?${params.toString()}`);
    state.mapItems = data.items || [];
    state.mapStats = data.stats || {};
    if (data.facets) populateFacetSelects(data.facets);

    $('map-stat-total').textContent = state.mapStats.total || 0;
    $('map-stat-addr').textContent = state.mapStats.withAddress || 0;
    $('map-stat-exact').textContent = state.mapStats.exactCount || 0;
    $('map-stat-city').textContent = state.mapStats.cityCount || 0;
    $('map-stat-country').textContent = state.mapStats.countryCount || 0;
    if ($('nav-map-count')) $('nav-map-count').textContent = state.mapStats.total || 0;

    renderMapCustomerList();
    renderWorldMapMarkers({ focusCustomerId });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function runBatchGeocodeMap() {
  const btn = $('map-batch-geocode-btn');
  btn.disabled = true;
  btn.textContent = '⏳ 正在解析公司地址坐标...';
  try {
    const res = await api('/api/map/geocode-batch', {
      method: 'POST',
      body: { force: false },
    });
    await loadMapCustomers();
    if (res.totalProcessed === 0) {
      showToast('全部客户地址已解析过（如需单客调整可在详情中重搜或拖拽校准）', 'info');
    } else {
      showToast(
        `完成 ${res.totalProcessed} 位客户地址解析：精确 ${res.exactCount}，城市 ${res.cityCount}，国家参考 ${res.countryCount}`,
        'success'
      );
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '🪄 批量解析全部公司地址';
  }
}

function renderSingleCompanyMapModal(payload) {
  const c = payload.customer || {};
  const geo = payload.geo || {};
  const links = payload.externalMapLinks || geo.externalMapLinks || {};
  const pMeta = getPrecisionMeta(geo.precision);

  $('map-modal-title').textContent = `📍 ${c.company || c.name || '客户公司'} · 位置地图`;
  $('map-modal-sub').textContent = [c.name, c.title, c.country_name ? `${c.flag || ''} ${c.country_name}`.trim() : '']
    .filter(Boolean)
    .join(' · ');

  $('map-modal-banner').innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;">
      <div>
        <div><strong>公司名称：</strong>${escapeHtml(c.company || '未填写')} &nbsp; <strong>联系人：</strong>${escapeHtml(c.name || '未知')}</div>
        <div style="margin-top:3px;"><strong>CRM 登记地址：</strong>${escapeHtml(c.address || '未填写')}</div>
        ${
          geo.formatted_address
            ? `<div class="muted small" style="margin-top:2px;"><strong>地图匹配位置：</strong>${escapeHtml(geo.formatted_address)}</div>`
            : ''
        }
      </div>
      <span class="tag ${pMeta.tagCls}">${pMeta.text}</span>
    </div>
  `;

  if ($('map-modal-query')) {
    $('map-modal-query').value = geo.query_used || c.address || c.company || '';
  }

  const extBox = $('map-modal-external-links');
  extBox.innerHTML = [
    links.googleMaps ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(links.googleMaps)}" target="_blank" rel="noopener">Google 地图 ↗</a>` : '',
    links.openStreetMap ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(links.openStreetMap)}" target="_blank" rel="noopener">OSM ↗</a>` : '',
    links.bingMaps ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(links.bingMaps)}" target="_blank" rel="noopener">Bing 地图 ↗</a>` : '',
    links.amap ? `<a class="btn btn-sm btn-outline" href="${escapeHtml(links.amap)}" target="_blank" rel="noopener">高德地图 ↗</a>` : '',
  ]
    .filter(Boolean)
    .join('');

  if (!window.L) {
    $('single-company-map').innerHTML =
      '<div class="muted" style="padding:28px;text-align:center;">地图组件未能加载，您仍可点击右侧外部地图链接查看。</div>';
    return;
  }

  const hasCoords = Number.isFinite(Number(geo.lat)) && Number.isFinite(Number(geo.lng));
  const lat = hasCoords ? Number(geo.lat) : 20;
  const lng = hasCoords ? Number(geo.lng) : 0;
  const zoom = hasCoords ? pMeta.zoom : 2;

  $('map-modal-coords').textContent = hasCoords
    ? `坐标：${lat.toFixed(5)}, ${lng.toFixed(5)}（${geo.source || 'auto'}）`
    : '暂无坐标，请在上方输入地址关键字定位或点击地图手动标点';

  if (!state.singleMap) {
    state.singleMap = window.L.map('single-company-map', { center: [lat, lng], zoom });
    state.singleMapTileLayer = createLeafletTileLayer(state.mapTileProvider).addTo(state.singleMap);
    state.singleMap.on('click', async (ev) => {
      if (!state.singleMapPickMode || !state.activeMapCustomerId) return;
      await saveManualMapCoords(state.activeMapCustomerId, ev.latlng.lat, ev.latlng.lng);
    });
  } else {
    state.singleMap.setView([lat, lng], zoom);
  }

  if (state.singleMapMarker) {
    state.singleMap.removeLayer(state.singleMapMarker);
    state.singleMapMarker = null;
  }

  if (hasCoords) {
    state.singleMapMarker = window.L.marker([lat, lng], {
      icon: createPinIcon(geo.precision, true),
      draggable: state.singleMapPickMode,
    })
      .addTo(state.singleMap)
      .bindPopup(
        `<strong>${escapeHtml(c.company || c.name)}</strong><br/><span>${escapeHtml(c.address || geo.formatted_address || '')}</span>`
      )
      .openPopup();

    state.singleMapMarker.on('dragend', async (ev) => {
      const pos = ev.target.getLatLng();
      await saveManualMapCoords(state.activeMapCustomerId, pos.lat, pos.lng);
    });
  }

  setTimeout(() => state.singleMap?.invalidateSize?.(), 80);
}

async function saveManualMapCoords(customerId, lat, lng) {
  try {
    const res = await api(`/api/customers/${customerId}/location`, {
      method: 'PUT',
      body: { lat, lng },
    });
    state.singleMapPickMode = false;
    $('map-modal-pick-btn').textContent = '📌 点击/拖拽图钉校准';
    $('map-modal-pick-btn').classList.remove('btn-primary');
    renderSingleCompanyMapModal(res);
    showToast('已手动校准并保存该公司位置坐标', 'success');
    if ($('tab-map')?.classList.contains('active')) loadMapCustomers({ focusCustomerId: customerId });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function openCustomerMapModal(customerId) {
  const cid = Number(customerId);
  state.activeMapCustomerId = cid;
  state.singleMapPickMode = false;
  if ($('map-modal-pick-btn')) {
    $('map-modal-pick-btn').textContent = '📌 点击/拖拽图钉校准';
    $('map-modal-pick-btn').classList.remove('btn-primary');
  }
  $('map-modal-banner').innerHTML = '正在根据公司地址解析位置坐标...';
  $('map-modal')?.classList.remove('hidden');

  try {
    const payload = await api(`/api/customers/${cid}/location?resolve=1`);
    renderSingleCompanyMapModal(payload);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function bindMapEvents() {
  $('map-refresh-btn')?.addEventListener('click', () => loadMapCustomers());
  $('map-batch-geocode-btn')?.addEventListener('click', runBatchGeocodeMap);
  $('map-tile-select')?.addEventListener('change', (e) => applyMapTileProvider(e.target.value));
  $('map-modal-tile-select')?.addEventListener('change', (e) => applyMapTileProvider(e.target.value));

  ['map-filter-q', 'map-filter-country', 'map-filter-region', 'map-filter-intent', 'map-filter-precision'].forEach(
    (id) => {
      $(id)?.addEventListener(id === 'map-filter-q' ? 'input' : 'change', () => loadMapCustomers());
    }
  );
  $('map-reset-filters-btn')?.addEventListener('click', () => {
    ['map-filter-q', 'map-filter-country', 'map-filter-region', 'map-filter-intent', 'map-filter-precision'].forEach(
      (id) => {
        if ($(id)) $(id).value = '';
      }
    );
    loadMapCustomers();
  });

  $('close-map-modal-btn')?.addEventListener('click', () => $('map-modal')?.classList.add('hidden'));
  $('map-modal-done-btn')?.addEventListener('click', () => $('map-modal')?.classList.add('hidden'));

  $('map-modal-regeocode-btn')?.addEventListener('click', async () => {
    const cid = state.activeMapCustomerId;
    if (!cid) return;
    const query = $('map-modal-query')?.value.trim() || '';
    const btn = $('map-modal-regeocode-btn');
    btn.disabled = true;
    btn.textContent = '定位中...';
    try {
      const res = await api(`/api/customers/${cid}/location/geocode`, {
        method: 'POST',
        body: { query },
      });
      renderSingleCompanyMapModal(res);
      showToast('已更新公司地图定位', 'success');
      if ($('tab-map')?.classList.contains('active')) loadMapCustomers({ focusCustomerId: cid });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔎 按此地址定位';
    }
  });

  $('map-modal-pick-btn')?.addEventListener('click', () => {
    state.singleMapPickMode = !state.singleMapPickMode;
    const btn = $('map-modal-pick-btn');
    if (state.singleMapPickMode) {
      btn.textContent = '✅ 请在地图点击或拖动图钉';
      btn.classList.add('btn-primary');
      if (state.singleMapMarker?.dragging) state.singleMapMarker.dragging.enable();
      showToast('校准模式已开启：可点击地图任意处或拖动图钉保存精确位置', 'info');
    } else {
      btn.textContent = '📌 点击/拖拽图钉校准';
      btn.classList.remove('btn-primary');
      if (state.singleMapMarker?.dragging) state.singleMapMarker.dragging.disable();
    }
  });

  $('map-modal-goto-world-btn')?.addEventListener('click', () => {
    const cid = state.activeMapCustomerId;
    $('map-modal')?.classList.add('hidden');
    switchTab('map');
    if (cid) {
      setTimeout(() => loadMapCustomers({ focusCustomerId: cid }), 100);
    }
  });

  $('map-modal-social-btn')?.addEventListener('click', () => {
    const cid = state.activeMapCustomerId;
    $('map-modal')?.classList.add('hidden');
    if (cid) openSocialModal(cid);
  });

  $('map-modal-send-btn')?.addEventListener('click', () => {
    const cid = state.activeMapCustomerId;
    $('map-modal')?.classList.add('hidden');
    if (cid) openComposeModal(cid);
  });
}

async function bootstrapApp() {
  if (!state.eventsBound) {
    bindEvents();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.user) {
        checkAndRefreshFromCrm(true);
      }
    });
    window.addEventListener('focus', () => {
      if (state.user) {
        checkAndRefreshFromCrm(true);
      }
    });
    state.eventsBound = true;
  }
  try {
    const res = await api('/api/auth/me');
    await showAppShell(res.user);
  } catch {
    showLoginScreen();
  }
}

bootstrapApp().catch((err) => showToast(err.message, 'error'));
