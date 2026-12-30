import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRMReader, extractWebsiteDomain, parseMultiValues } from './crm-reader.js';
import { initOutreachDatabase } from './db.js';
import { initAnalyzedDatabase } from './analysis-db.js';
import {
  buildSocialSearchLinks,
  classifySocialUrl,
  discoverSocialAccountsForCustomer,
  extractDirectSocialContacts,
  normalizeUrl,
} from './social-finder.js';
import {
  analyzeCustomerWithLLM,
  callLlmJson,
  classifyInboundReplyWithAI,
  generateFollowupWithAI,
  LLM_PRESETS,
} from './analyzer.js';
import {
  COUNTRY_CATALOG,
  REGION_CATALOG,
  getCountryMeta,
  inferCustomerCountry,
} from './country-classifier.js';
import {
  buildExternalMapLinks,
  computeAddressHash,
  COUNTRY_CENTERS,
  resolveCustomerGeoLocation,
} from './geocoder.js';
import { matchTemplateForCustomer, polishEmailWithAI, renderTemplate, plainTextBodyToHtml } from './matcher.js';
import { parseEmlBuffer, sanitizeEmailHtml } from './eml-parser.js';
import {
  buildNormalizedImageTag,
  getImageDimensionsFromFile,
  normalizeEmailImagesHtml,
} from './image-utils.js';
import {
  fetchRecentInboxMessages,
  isImapConfigured,
  resolveImapConfig,
  verifyImapConnection,
} from './imap-client.js';
import {
  isSmtpConfigured,
  normalizeEmailList,
  senderAccountToSettings,
  sendOutreachEmail,
  SMTP_PRESETS,
  verifySmtpConnection,
} from './mailer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_CRM_DB = '/Users/oklou/.gemini/antigravity/scratch/card-crm/data/crm.db';

function maskSecret(str) {
  if (!str) return '';
  if (str.length <= 8) return '••••••';
  return `${str.slice(0, 3)}••••${str.slice(-3)}`;
}

function sanitizeSenderAccount(acc) {
  if (!acc) return null;
  const resolvedImap = resolveImapConfig(acc);
  return {
    ...acc,
    smtp_pass: acc.smtp_pass ? maskSecret(acc.smtp_pass) : '',
    smtp_pass_set: Boolean(acc.smtp_pass),
    smtp_secure: Boolean(acc.smtp_secure),
    imap_pass: acc.imap_pass ? maskSecret(acc.imap_pass) : '',
    imap_pass_set: Boolean(acc.imap_pass),
    imap_secure: acc.imap_secure === undefined ? true : Boolean(acc.imap_secure),
    effective_imap_host: resolvedImap.host,
    is_default: Boolean(acc.is_default),
    is_active: Boolean(acc.is_active),
  };
}

function isWithinWorkingHours(settings = {}, now = new Date()) {
  if (settings.followup_work_hours_only === 'false') return true;
  const day = now.getDay(); // 0 = Sun, 6 = Sat
  if (day === 0 || day === 6) return false;
  const start = Number.isFinite(Number(settings.followup_work_start_hour))
    ? Number(settings.followup_work_start_hour)
    : 9;
  const end = Number.isFinite(Number(settings.followup_work_end_hour))
    ? Number(settings.followup_work_end_hour)
    : 18;
  const hour = now.getHours();
  return hour >= start && hour < end;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createApp({
  dataDir = path.join(ROOT_DIR, 'data'),
  attachmentsDir = path.join(ROOT_DIR, 'attachments'),
  publicDir = path.join(ROOT_DIR, 'public'),
  defaultCrmDbPath = process.env.CRM_DB_PATH || DEFAULT_CRM_DB,
  mailerImpl = { verifySmtpConnection, sendOutreachEmail },
  imapImpl = { verifyImapConnection, fetchRecentInboxMessages },
  analyzerImpl = {},
  socialDiscoverImpl = discoverSocialAccountsForCustomer,
  geocodeImpl = resolveCustomerGeoLocation,
} = {}) {
  const effectiveAnalyzer = {
    analyzeCustomerWithLLM,
    classifyInboundReplyWithAI,
    generateFollowupWithAI,
    ...analyzerImpl,
  };
  analyzerImpl = effectiveAnalyzer;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(attachmentsDir, { recursive: true });

  const store = initOutreachDatabase(path.join(dataDir, 'outreach.db'));
  const analyzedDbPath = path.join(dataDir, 'analyzed_customers.db');
  const analysisStore = initAnalyzedDatabase(analyzedDbPath);

  function getCrmDbPath() {
    const dbSettings = store.getSettings();
    return String(dbSettings.crm_db_path || '').trim() || defaultCrmDbPath;
  }

  const crmReader = new CRMReader(getCrmDbPath);

  function getEffectiveSettings() {
    const s = store.getSettings();
    const inheritedAI = crmReader.getInheritedAISettings();
    return {
      crm_db_path: getCrmDbPath(),
      analyzed_db_path: analyzedDbPath,
      smtp_host: s.smtp_host ?? process.env.SMTP_HOST ?? '',
      smtp_port: s.smtp_port ?? process.env.SMTP_PORT ?? '465',
      smtp_secure: s.smtp_secure ?? process.env.SMTP_SECURE ?? 'true',
      smtp_user: s.smtp_user ?? process.env.SMTP_USER ?? '',
      smtp_pass: s.smtp_pass ?? process.env.SMTP_PASS ?? '',
      sender_name: s.sender_name ?? process.env.SENDER_NAME ?? 'ZEP Tech',
      sender_company: s.sender_company ?? process.env.SENDER_COMPANY ?? 'ZEP Tech',
      sender_email: s.sender_email ?? process.env.SENDER_EMAIL ?? '',
      reply_to: s.reply_to ?? process.env.REPLY_TO ?? '',
      signature: s.signature ?? '',
      send_delay_ms: s.send_delay_ms ?? '1500',
      ai_provider: s.ai_provider || process.env.AI_PROVIDER || inheritedAI.ai_provider || 'none',
      ai_api_key: s.ai_api_key || process.env.AI_API_KEY || inheritedAI.ai_api_key || '',
      ai_base_url: s.ai_base_url || process.env.AI_BASE_URL || inheritedAI.ai_base_url || '',
      ai_model: s.ai_model || process.env.AI_MODEL || inheritedAI.ai_model || '',
      followup_auto_enroll: s.followup_auto_enroll ?? 'true',
      followup_auto_send: s.followup_auto_send ?? 'false',
      followup_use_ai: s.followup_use_ai ?? 'true',
      followup_work_hours_only: s.followup_work_hours_only ?? 'true',
      followup_work_start_hour: s.followup_work_start_hour ?? '9',
      followup_work_end_hour: s.followup_work_end_hour ?? '18',
      imap_monitor_enabled: s.imap_monitor_enabled ?? 'true',
      imap_poll_interval_minutes: s.imap_poll_interval_minutes ?? '15',
      ooo_defer_days: s.ooo_defer_days ?? '5',
      reply_notify_emails: s.reply_notify_emails ?? '',
      imap_last_scan_at: s.imap_last_scan_at ?? '',
      imap_last_scan_summary: s.imap_last_scan_summary ?? '',
    };
  }

  function hasAnySmtpAvailable(settings) {
    return store.listSenderAccounts({ activeOnly: true }).length > 0 || isSmtpConfigured(settings);
  }

  function buildUnifiedCustomerFacets(rawCustomers = null) {
    try {
      const rows = Array.isArray(rawCustomers) ? rawCustomers : crmReader.listCustomers({ limit: 5000 });
      const overridesMap = store.getCountryOverridesMap();
      const analyzedRows = analysisStore.listCustomers({ limit: 5000 });
      const analysisMap = new Map(analyzedRows.map((a) => [Number(a.customer_id), a]));

      const countryMap = new Map();
      const companyMap = new Map();
      const websiteMap = new Map();
      const creatorMap = new Map();
      const dateMap = new Map();

      for (const r of rows) {
        const analysis = analysisMap.get(Number(r.id)) || null;
        const override = overridesMap.get(Number(r.id)) || null;
        const cInfo = inferCustomerCountry(r, analysis, override);
        const cName = cInfo.country_code !== 'UNKNOWN' ? cInfo.country_name : '';
        if (cName) countryMap.set(cName, (countryMap.get(cName) || 0) + 1);

        const comp = String(r.company || '').trim();
        if (comp) companyMap.set(comp, (companyMap.get(comp) || 0) + 1);

        const dom = extractWebsiteDomain(r.website || '');
        if (dom) websiteMap.set(dom, (websiteMap.get(dom) || 0) + 1);

        const creator = String(r.created_by || '').trim();
        if (creator) creatorMap.set(creator, (creatorMap.get(creator) || 0) + 1);

        const dt = String(r.created_at || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) dateMap.set(dt, (dateMap.get(dt) || 0) + 1);
      }

      const sortEntries = (map, byDateDesc = false) =>
        Array.from(map.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => (byDateDesc ? b.name.localeCompare(a.name) : b.count - a.count || a.name.localeCompare(b.name)));

      return {
        countries: sortEntries(countryMap),
        companies: sortEntries(companyMap),
        websites: sortEntries(websiteMap),
        creators: sortEntries(creatorMap),
        dates: sortEntries(dateMap, true),
      };
    } catch {
      return { countries: [], companies: [], websites: [], creators: [], dates: [] };
    }
  }

  function resolveEffectiveMailerConfig({ explicitSenderId = null, analyzedCustomer = null, template = null, settings }) {
    const resolved = store.resolveSenderAccount({ explicitSenderId, analyzedCustomer, template });
    if (resolved?.account) {
      return {
        senderAccount: resolved.account,
        senderReason: resolved.reason,
        smtpSettings: senderAccountToSettings(resolved.account, settings),
      };
    }
    if (isSmtpConfigured(settings)) {
      return {
        senderAccount: null,
        senderReason: '全局默认 SMTP',
        smtpSettings: settings,
      };
    }
    return {
      senderAccount: null,
      senderReason: '未配置发件邮箱',
      smtpSettings: settings,
    };
  }

  function mergeCustomerWithAnalysis(crmCustomer) {
    if (!crmCustomer) return null;
    const analysis = analysisStore.getCustomer(crmCustomer.id);
    if (!analysis) return crmCustomer;
    return {
      ...crmCustomer,
      market_region: analysis.market_region,
      customer_role: analysis.customer_role,
      inferred_products: analysis.inferred_products,
      pain_points: analysis.pain_points,
      intent_level: analysis.intent_level,
      recommended_category: analysis.recommended_category,
      include_ips_addon: Boolean(analysis.include_ips_addon),
      ai_summary: analysis.ai_summary,
      personalized_hook: analysis.personalized_hook,
      assigned_template_id: analysis.assigned_template_id,
      assigned_sender_id: analysis.assigned_sender_id,
    };
  }

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, attachmentsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '');
      cb(null, `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`);
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: 25 * 1024 * 1024 },
  });

  const emlUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 },
  });

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(
    express.static(publicDir, {
      etag: false,
      lastModified: false,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      },
    })
  );
  const leafletDistDir = path.join(ROOT_DIR, 'node_modules/leaflet/dist');
  if (fs.existsSync(leafletDistDir)) {
    app.use('/vendor/leaflet', express.static(leafletDistDir));
  }

  function buildCustomerGeoView(customer, countryInfo, cachedGeo = null) {
    const addrHash = computeAddressHash(customer, countryInfo);
    const hasValidCache =
      cachedGeo &&
      Number.isFinite(Number(cachedGeo.lat)) &&
      Number.isFinite(Number(cachedGeo.lng)) &&
      (cachedGeo.precision === 'manual' || cachedGeo.address_hash === addrHash);

    if (hasValidCache) {
      const geo = {
        lat: Number(cachedGeo.lat),
        lng: Number(cachedGeo.lng),
        precision: cachedGeo.precision || 'exact',
        source: cachedGeo.source || 'nominatim',
        formatted_address: cachedGeo.formatted_address || customer.address || '',
        query_used: cachedGeo.query_used || '',
        updated_at: cachedGeo.updated_at || '',
        cached: true,
        stale: false,
      };
      return {
        ...geo,
        externalMapLinks: buildExternalMapLinks(customer, geo, countryInfo),
      };
    }

    const code = String(countryInfo?.country_code || '').trim().toUpperCase();
    const fallback = code && COUNTRY_CENTERS[code] ? COUNTRY_CENTERS[code] : null;
    const geo = {
      lat: fallback ? fallback.lat : null,
      lng: fallback ? fallback.lng : null,
      precision: fallback ? 'country_center' : 'unresolved',
      source: fallback ? 'country_fallback' : 'none',
      formatted_address: fallback ? countryInfo?.country_name || fallback.label : '',
      query_used: '',
      updated_at: '',
      cached: false,
      stale: Boolean(cachedGeo),
    };
    return {
      ...geo,
      externalMapLinks: buildExternalMapLinks(customer, null, countryInfo),
    };
  }

  async function resolveAndSaveCustomerGeo(customer, { customQuery = '', force = false } = {}) {
    const analysis = analysisStore.getCustomer(customer.id) || null;
    const override = store.getCountryOverridesMap().get(Number(customer.id)) || null;
    const countryInfo = inferCustomerCountry(customer, analysis, override);
    const addrHash = computeAddressHash(customer, countryInfo);
    const cached = store.getCustomerGeo(customer.id);

    if (
      !force &&
      !customQuery &&
      cached &&
      Number.isFinite(Number(cached.lat)) &&
      Number.isFinite(Number(cached.lng)) &&
      (cached.precision === 'manual' || cached.address_hash === addrHash)
    ) {
      return {
        countryInfo,
        geo: buildCustomerGeoView(customer, countryInfo, cached),
        resolvedNow: false,
      };
    }

    const resolved = await geocodeImpl(customer, {
      countryInfo,
      customQuery,
      allowNetwork: true,
    });

    if (!resolved || !Number.isFinite(Number(resolved.lat)) || !Number.isFinite(Number(resolved.lng))) {
      return {
        countryInfo,
        geo: buildCustomerGeoView(customer, countryInfo, null),
        resolvedNow: false,
      };
    }

    const saved = store.saveCustomerGeo(customer.id, {
      address_input: customQuery || customer.address || '',
      address_hash: addrHash,
      query_used: resolved.query_used || '',
      formatted_address: resolved.formatted_address || '',
      lat: Number(resolved.lat),
      lng: Number(resolved.lng),
      precision: resolved.precision || 'exact',
      source: resolved.source || 'nominatim',
    });

    return {
      countryInfo,
      geo: buildCustomerGeoView(customer, countryInfo, saved),
      resolvedNow: true,
    };
  }

  function parseCookies(cookieHeader = '') {
    const out = {};
    for (const part of String(cookieHeader).split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
    return out;
  }

  function getSessionToken(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    if (cookies.cardoutreach_session) return cookies.cardoutreach_session;
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
    return '';
  }

  function requireAuth(req, res, next) {
    const token = getSessionToken(req);
    const user = store.getSessionUser(token);
    if (!user) {
      return res.status(401).json({ error: '请先登录' });
    }
    req.user = user;
    req.sessionToken = token;
    next();
  }

  function requireAdmin(req, res, next) {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: '仅管理员可执行此操作' });
    }
    next();
  }

  // Auth endpoints (模仿 CardCRM)
  app.post('/api/auth/login', (req, res) => {
    try {
      const { email, password } = req.body || {};
      const user = store.authenticateUser(email, password);
      if (!user) {
        return res.status(401).json({ error: '账号或密码错误' });
      }
      const token = store.createSession(user.id, 30);
      res.setHeader(
        'Set-Cookie',
        `cardoutreach_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`
      );
      res.json({ user });
    } catch (err) {
      res.status(403).json({ error: err.message });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = getSessionToken(req);
    if (token) store.deleteSession(token);
    res.setHeader('Set-Cookie', 'cardoutreach_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    const token = getSessionToken(req);
    const user = store.getSessionUser(token);
    if (!user) return res.status(401).json({ error: '未登录' });
    res.json({ user });
  });

  app.put('/api/auth/password', requireAuth, (req, res) => {
    try {
      const { oldPassword, newPassword } = req.body || {};
      store.changeOwnPassword(req.user.id, oldPassword, newPassword);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Admin: User / Account management
  app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
    res.json({ users: store.listUsers() });
  });

  app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
    try {
      const user = store.createUser(req.body || {});
      res.status(201).json({ user, users: store.listUsers() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
    try {
      const user = store.updateUser(req.params.id, req.body || {}, req.user.id);
      if (!user) return res.status(404).json({ error: '账号不存在' });
      res.json({ user, users: store.listUsers() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/users/:id', requireAuth, requireAdmin, (req, res) => {
    try {
      const ok = store.deleteUser(req.params.id, req.user.id);
      if (!ok) return res.status(404).json({ error: '账号不存在' });
      res.json({ ok: true, users: store.listUsers() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  const batchJobs = new Map();

  function isImageAttachment(att) {
    if (!att) return false;
    const mime = String(att.mime_type || '').toLowerCase();
    const name = String(att.original_name || att.filename || '').toLowerCase();
    return mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name);
  }

  function enrichAttachment(att) {
    if (!att) return att;
    if (!isImageAttachment(att) || !att.file_path) return att;
    const dims = getImageDimensionsFromFile(att.file_path);
    if (!dims) return att;
    return {
      ...att,
      natural_width: dims.width,
      natural_height: dims.height,
    };
  }

  function listEnrichedAttachments() {
    return store.listAttachments().map(enrichAttachment);
  }

  function buildAttachmentLookup(scopedAttachments = []) {
    const byId = new Map();
    const byCid = new Map();
    for (const rawAtt of [...store.listAttachments(), ...scopedAttachments]) {
      const att = enrichAttachment(rawAtt);
      if (att?.id && att.file_path && fs.existsSync(att.file_path)) {
        byId.set(Number(att.id), att);
        const cleanCid = String(att.content_id || '').replace(/^<|>$/g, '').trim().toLowerCase();
        if (cleanCid) byCid.set(cleanCid, att);
      }
    }
    const resolveFromSrc = (src = '') => {
      const s = String(src || '').trim();
      const attMatch = /(?:https?:\/\/[^/"']+)?\/api\/attachments\/(\d+)\/content(?:\?[^"']*)?$/i.exec(s);
      if (attMatch) return byId.get(Number(attMatch[1])) || null;
      const cidMatch = /^cid:(.+)$/i.exec(s);
      if (cidMatch) return byCid.get(cidMatch[1].trim().toLowerCase()) || null;
      return null;
    };
    return { byId, byCid, resolveFromSrc };
  }

  function resolveAttachments(tpl, explicitIds) {
    const rawIds = Array.isArray(explicitIds) ? explicitIds : parseMultiValues(tpl?.attachment_ids || '');
    const ids = rawIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
    if (!ids.length) return [];
    const rows = store
      .getAttachmentsByIds(ids)
      .filter((a) => fs.existsSync(a.file_path))
      .map(enrichAttachment);
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }

  function resolvePreviewHtmlForBrowser(rawHtml = '', scopedAttachments = []) {
    const html = sanitizeEmailHtml(rawHtml);
    if (!html) return '';
    const { byCid, resolveFromSrc } = buildAttachmentLookup(scopedAttachments);
    let browserHtml = html.replace(/src\s*=\s*(["'])cid:([^"']+)\1/gi, (full, q, cidVal) => {
      const hit = byCid.get(String(cidVal || '').trim().toLowerCase());
      if (!hit) return full;
      return `src=${q}/api/attachments/${hit.id}/content${q}`;
    });
    browserHtml = normalizeEmailImagesHtml(browserHtml, {
      resolveAttachment: resolveFromSrc,
      defaultBodyMaxWidth: 560,
    });
    return browserHtml;
  }

  function rewriteHtmlCidsWithSavedAttachments(html = '', savedAttachments = []) {
    if (!html || !savedAttachments.length) return String(html || '');
    const cidMap = new Map();
    for (const att of savedAttachments) {
      const cleanCid = String(att.content_id || '').replace(/^<|>$/g, '').trim().toLowerCase();
      if (cleanCid) cidMap.set(cleanCid, att);
    }
    if (!cidMap.size) return String(html || '');
    return String(html).replace(/src\s*=\s*(["'])cid:([^"']+)\1/gi, (full, q, cidVal) => {
      const hit = cidMap.get(String(cidVal || '').trim().toLowerCase());
      if (!hit) return full;
      return `src=${q}/api/attachments/${hit.id}/content${q}`;
    });
  }

  function prepareOutgoingEmailPayload({
    rendered = null,
    explicitHtml = '',
    finalBody = '',
    templateAttachments = [],
    senderSignature = '',
  }) {
    const candidateHtml = String(explicitHtml || (rendered?.hasHtmlTemplate || rendered?.hasSignatureHtml ? rendered.html : '') || '').trim();
    const referencesAppAttachment = /\/api\/attachments\/\d+\/content|src\s*=\s*["']cid:/i.test(candidateHtml);
    const attachedImages = templateAttachments
      .filter((att) => isImageAttachment(att) && att.file_path && fs.existsSync(att.file_path))
      .map(enrichAttachment);
    const useHtml = Boolean(
      attachedImages.length > 0 ||
        (candidateHtml && (explicitHtml || rendered?.hasHtmlTemplate || rendered?.hasSignatureHtml || referencesAppAttachment))
    );

    if (!useHtml) {
      return { html: '', inlineAttachments: [] };
    }

    let workingHtml = candidateHtml;
    if (!workingHtml && finalBody) {
      workingHtml = plainTextBodyToHtml(finalBody, senderSignature);
    }

    const inlineMap = new Map();
    const { byId, byCid, resolveFromSrc } = buildAttachmentLookup(attachedImages);

    let outgoingHtml = sanitizeEmailHtml(workingHtml);
    outgoingHtml = normalizeEmailImagesHtml(outgoingHtml, {
      resolveAttachment: resolveFromSrc,
      defaultBodyMaxWidth: 560,
    });
    outgoingHtml = outgoingHtml.replace(
      /src\s*=\s*(["'])(?:https?:\/\/[^/"']+)?\/api\/attachments\/(\d+)\/content(?:\?[^"']*)?\1/gi,
      (full, q, idStr) => {
        const att = byId.get(Number(idStr));
        if (!att) return full;
        const cid = att.content_id ? String(att.content_id).replace(/^<|>$/g, '').trim() : `att-${att.id}@cardoutreach`;
        inlineMap.set(att.id, { ...att, cid });
        return `src=${q}cid:${cid}${q}`;
      }
    );

    outgoingHtml = outgoingHtml.replace(/src\s*=\s*(["'])cid:([^"']+)\1/gi, (full, q, cidVal) => {
      const hit = byCid.get(String(cidVal || '').trim().toLowerCase());
      if (hit) {
        const cid = hit.content_id ? String(hit.content_id).replace(/^<|>$/g, '').trim() : String(cidVal).trim();
        inlineMap.set(hit.id, { ...hit, cid });
        return `src=${q}cid:${cid}${q}`;
      }
      return full;
    });

    // Any image attached to the template/email that isn't manually placed in HTML is auto-embedded inline at the end (e.g. signature banner / product showcase) instead of sent as a plain paperclip attachment
    const unembeddedImages = attachedImages.filter((att) => !inlineMap.has(att.id));
    if (unembeddedImages.length) {
      const imgBlocks = unembeddedImages
        .map((att) => {
          const cid = att.content_id ? String(att.content_id).replace(/^<|>$/g, '').trim() : `att-${att.id}@cardoutreach`;
          inlineMap.set(att.id, { ...att, cid });
          const tag = buildNormalizedImageTag({
            src: `cid:${cid}`,
            alt: att.original_name || 'image',
            naturalWidth: att.natural_width,
            naturalHeight: att.natural_height,
            maxWidth: 560,
            extraStyle: 'display:block;border-radius:4px;',
          });
          return `<p style="margin:10px 0 0;">${tag}</p>`;
        })
        .join('\n');
      outgoingHtml = `${outgoingHtml}\n<div class="co-inline-images" style="margin-top:12px;">${imgBlocks}</div>`;
    }

    return {
      html: outgoingHtml,
      inlineAttachments: Array.from(inlineMap.values()),
    };
  }

  const sseClients = new Set();
  let lastSyncedCrmSig = '';
  let inFlightSync = null;
  let crmWatcher = null;
  let crmPollTimer = null;
  let crmDebounceTimer = null;
  let watchedCrmDir = '';

  function broadcastSse(eventName, payload = {}) {
    if (!sseClients.size) return;
    const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(msg);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  async function analyzeCustomerAndSave(
    crm,
    { settings, templates, strictLlm = false, discoverSocial = false, existing = null, keepManualTpl = false } = {}
  ) {
    let socialDiscovery = { candidates: [], notes: [] };
    if (discoverSocial) {
      try {
        socialDiscovery = (await socialDiscoverImpl(crm)) || { candidates: [], notes: [] };
      } catch {
        socialDiscovery = { candidates: [], notes: [] };
      }
    }

    const analysis = await analyzerImpl.analyzeCustomerWithLLM(crm, settings, {
      allowFallback: !strictLlm,
      socialCandidates: socialDiscovery.candidates || [],
    });

    let socialSavedCount = 0;
    if (discoverSocial && Array.isArray(socialDiscovery.candidates) && socialDiscovery.candidates.length) {
      const verifiedSet = new Set(
        (analysis.verified_social_urls || []).map((u) => u.replace(/\/+$/, '').toLowerCase())
      );
      const sortedCandidates = [...socialDiscovery.candidates].sort((a, b) => {
        const aVer = verifiedSet.has(String(a.url || '').replace(/\/+$/, '').toLowerCase()) ? 1 : 0;
        const bVer = verifiedSet.has(String(b.url || '').replace(/\/+$/, '').toLowerCase()) ? 1 : 0;
        if (aVer !== bVer) return bVer - aVer;
        const aSite = a.source === 'website_scrape' ? 1 : 0;
        const bSite = b.source === 'website_scrape' ? 1 : 0;
        return bSite - aSite;
      });

      const toSave = sortedCandidates.slice(0, 5);
      for (const cand of toSave) {
        try {
          const isAiVerified = verifiedSet.has(String(cand.url || '').replace(/\/+$/, '').toLowerCase());
          store.saveCustomerSocialLink(crm.id, {
            platform: cand.platform || 'social',
            url: cand.url,
            label: cand.label || 'AI 分析发现',
            source: isAiVerified ? 'ai_verified' : cand.source || 'ai_analysis',
          });
          socialSavedCount += 1;
        } catch {
          // ignore duplicate/invalid social link
        }
      }
    }

    const merged = {
      ...crm,
      market_region: analysis.market_region,
      customer_role: analysis.customer_role,
      inferred_products: analysis.inferred_products,
      pain_points: analysis.pain_points,
      intent_level: analysis.intent_level,
      recommended_category: analysis.recommended_category,
    };

    const matched = matchTemplateForCustomer(merged, templates);
    const tpl = matched?.template || null;
    const resolvedSender = store.resolveSenderAccount({
      template: tpl,
      analyzedCustomer: {
        recommended_category: analysis.recommended_category,
        market_region: analysis.market_region,
        contact_type: crm.contact_type,
        assigned_sender_id: existing?.assigned_sender_id || null,
      },
    });

    const item = analysisStore.upsertAnalyzedCustomer({
      customer_id: crm.id,
      name: crm.name,
      company: crm.company,
      title: crm.title,
      needed_product: crm.needed_product,
      contact_type: crm.contact_type,
      phone: crm.phone,
      email: crm.email,
      website: crm.website,
      address: crm.address,
      tags: crm.tags,
      notes: crm.notes,
      raw_ocr_text: crm.raw_ocr_text,
      crm_updated_at: crm.updated_at,
      analysis_engine: analysis.analysis_engine,
      analysis_model: analysis.analysis_model,
      market_region: analysis.market_region,
      customer_role: analysis.customer_role,
      inferred_products: analysis.inferred_products,
      pain_points: analysis.pain_points,
      intent_level: analysis.intent_level,
      recommended_category: analysis.recommended_category,
      include_ips_addon: analysis.include_ips_addon,
      ai_summary: analysis.ai_summary,
      personalized_hook: analysis.personalized_hook,
      analysis_raw_json: analysis.raw || {},
      assigned_template_id: keepManualTpl ? existing.assigned_template_id : tpl?.id || null,
      assigned_template_name: keepManualTpl ? existing.assigned_template_name : tpl?.name || '',
      match_reason: keepManualTpl ? existing.match_reason : matched?.reason || '',
      assigned_sender_id: resolvedSender?.account?.id || null,
      assigned_sender_email: resolvedSender?.account?.email || settings.sender_email || settings.smtp_user || '',
      assigned_sender_name: resolvedSender?.account?.name || (settings.smtp_host ? '全局默认邮箱' : ''),
      outreach_status: crm.email && crm.email.includes('@') ? 'ready' : 'pending',
    });

    return {
      item,
      analysis,
      socialSavedCount,
      socialCandidates: socialDiscovery.candidates || [],
      socialNotes: socialDiscovery.notes || [],
    };
  }

  async function syncCrmWithAnalysis({
    force = false,
    strictLlm = false,
    discoverSocial = false,
    recordRun = 'if_changed',
    reason = '',
  } = {}) {
    if (inFlightSync) {
      await inFlightSync;
      if (!force) {
        return {
          run: null,
          stats: analysisStore.getStats(),
          items: analysisStore.listCustomers(),
          analyzedCount: 0,
          deletedCount: 0,
        };
      }
    }

    const runner = (async () => {
      const settings = getEffectiveSettings();
      const crmCustomers = crmReader.listCustomers({ limit: 5000 });
      const templates = store.listTemplates({ activeOnly: true });

      let analyzedCount = 0;
      let skippedCount = 0;
      let failedCount = 0;
      let lastEngine = 'local_rule';
      let lastModel = 'rule-v1';

      for (const crm of crmCustomers) {
        const existing = analysisStore.getCustomer(crm.id);
        const unchanged =
          existing &&
          !force &&
          existing.crm_updated_at === (crm.updated_at || '') &&
          existing.name === (crm.name || '') &&
          existing.company === (crm.company || '') &&
          existing.title === (crm.title || '') &&
          existing.email === (crm.email || '') &&
          existing.phone === (crm.phone || '') &&
          existing.website === (crm.website || '') &&
          existing.address === (crm.address || '') &&
          existing.tags === (crm.tags || '') &&
          existing.notes === (crm.notes || '') &&
          existing.needed_product === (crm.needed_product || '') &&
          existing.contact_type === (crm.contact_type || '');

        if (unchanged) {
          skippedCount += 1;
          continue;
        }

        try {
          const keepManualTpl = Boolean(!force && existing?.assigned_template_id && String(existing.match_reason || '').includes('手动'));
          const { analysis } = await analyzeCustomerAndSave(crm, {
            settings,
            templates,
            strictLlm,
            discoverSocial,
            existing,
            keepManualTpl,
          });
          lastEngine = analysis.analysis_engine;
          lastModel = analysis.analysis_model;
          analyzedCount += 1;
        } catch (err) {
          failedCount += 1;
          if (strictLlm) throw err;
        }
      }

      const deletedCount = analysisStore.deleteMissingCustomers(crmCustomers.map((c) => c.id));
      lastSyncedCrmSig = crmReader.getChangeSignature();

      let run = null;
      const shouldRecord = recordRun === 'always' || (recordRun === 'if_changed' && (analyzedCount > 0 || deletedCount > 0 || force));
      if (shouldRecord) {
        run = analysisStore.recordRun({
          engine: lastEngine,
          model: lastModel,
          total_scanned: crmCustomers.length,
          analyzed_count: analyzedCount,
          skipped_count: skippedCount,
          failed_count: failedCount,
          notes: reason || (force ? '全量重新分析' : `增量同步分析 (删除过期 ${deletedCount} 条)`),
        });
      }

      if (analyzedCount > 0 || deletedCount > 0 || force) {
        broadcastSse('crm_updated', {
          signature: lastSyncedCrmSig,
          analyzedCount,
          deletedCount,
          total: crmCustomers.length,
          reason: reason || (force ? '全量分析' : '自动同步 CRM'),
        });
      }

      return {
        run,
        analyzedCount,
        deletedCount,
        skippedCount,
        failedCount,
        stats: analysisStore.getStats(),
        items: analysisStore.listCustomers(),
      };
    })();

    inFlightSync = runner;
    try {
      return await runner;
    } finally {
      if (inFlightSync === runner) inFlightSync = null;
    }
  }

  async function ensureCrmSynced() {
    try {
      const currentSig = crmReader.getChangeSignature();
      if (!currentSig) return { changed: false };
      if (currentSig === lastSyncedCrmSig) {
        return { changed: false, signature: currentSig };
      }
      const res = await syncCrmWithAnalysis({
        force: false,
        strictLlm: false,
        recordRun: 'if_changed',
        reason: '自动检测 CardCRM 变更并同步',
      });
      return {
        changed: (res.analyzedCount || 0) > 0 || (res.deletedCount || 0) > 0,
        signature: lastSyncedCrmSig || currentSig,
        analyzedCount: res.analyzedCount || 0,
        deletedCount: res.deletedCount || 0,
      };
    } catch {
      return { changed: false };
    }
  }

  function setupCrmDirWatch() {
    try {
      const dbPath = getCrmDbPath();
      if (!dbPath) return;
      const dir = path.dirname(path.resolve(dbPath));
      if (dir === watchedCrmDir && crmWatcher) return;
      if (crmWatcher) {
        try {
          crmWatcher.close();
        } catch {
          // ignore
        }
        crmWatcher = null;
      }
      if (!fs.existsSync(dir)) return;
      const dbBase = path.basename(dbPath);
      watchedCrmDir = dir;
      crmWatcher = fs.watch(dir, (_eventType, filename) => {
        if (filename && !String(filename).startsWith(dbBase)) return;
        if (crmDebounceTimer) clearTimeout(crmDebounceTimer);
        crmDebounceTimer = setTimeout(() => {
          ensureCrmSynced();
        }, 220);
      });
      crmWatcher.on('error', () => {
        // fallback polling handles recovery
      });
    } catch {
      // ignore watch unsupported error
    }
  }

  function startSyncWatcher() {
    setupCrmDirWatch();
    ensureCrmSynced();
    if (!crmPollTimer) {
      crmPollTimer = setInterval(() => {
        setupCrmDirWatch();
        ensureCrmSynced();
      }, 2500);
      crmPollTimer.unref();
    }
  }

  function stopSyncWatcher() {
    if (crmDebounceTimer) {
      clearTimeout(crmDebounceTimer);
      crmDebounceTimer = null;
    }
    if (crmPollTimer) {
      clearInterval(crmPollTimer);
      crmPollTimer = null;
    }
    if (crmWatcher) {
      try {
        crmWatcher.close();
      } catch {
        // ignore
      }
      crmWatcher = null;
    }
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
  }

  const origStoreClose = store.close.bind(store);
  store.close = () => {
    stopSyncWatcher();
    return origStoreClose();
  };

  // Real-time SSE notifications when CardCRM updates
  app.get('/api/events', requireAuth, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ signature: lastSyncedCrmSig })}\n\n`);
    sseClients.add(res);
    const keepalive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepalive);
        sseClients.delete(res);
      }
    }, 25000);
    keepalive.unref();
    req.on('close', () => {
      clearInterval(keepalive);
      sseClients.delete(res);
    });
  });

  app.get('/api/sync/status', requireAuth, async (_req, res) => {
    const syncInfo = await ensureCrmSynced();
    res.json({
      crmSignature: crmReader.getChangeSignature(),
      syncedSignature: lastSyncedCrmSig,
      changed: syncInfo.changed,
      analysisStats: analysisStore.getStats(),
      crmStatus: crmReader.testConnection(),
    });
  });

  // Meta & status
  app.get('/api/meta', requireAuth, async (req, res) => {
    await ensureCrmSynced();
    const settings = getEffectiveSettings();
    const crmStatus = crmReader.testConnection();
    let categories = { contact_type: [], product: [], untypedCount: 0 };
    let facets = { countries: [], companies: [], websites: [], creators: [], dates: [] };
    if (crmStatus.ok) {
      try {
        categories = crmReader.listCategories();
        facets = buildUnifiedCustomerFacets();
      } catch {
        // ignore
      }
    }

    const port = req.socket.localPort || Number(process.env.PORT) || 3100;
    const interfaces = os.networkInterfaces();
    const lanUrls = [];
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          lanUrls.push(`http://${iface.address}:${port}`);
        }
      }
    }

    const senderAccounts = store.listSenderAccounts().map(sanitizeSenderAccount);

    res.json({
      user: req.user,
      crmStatus,
      analysisStats: analysisStore.getStats(),
      followupStats: store.getFollowupStats(),
      categories,
      facets,
      countryCatalog: COUNTRY_CATALOG,
      stats: store.getStats(),
      smtpConfigured: hasAnySmtpAvailable(settings),
      senderAccounts,
      ccContacts: store.listCcContacts({ activeOnly: true }),
      senderProfile: {
        sender_name: settings.sender_name,
        sender_company: settings.sender_company,
        sender_email: settings.sender_email || settings.smtp_user,
        signature: settings.signature || '',
      },
      aiConfigured: settings.ai_provider !== 'none' && Boolean(settings.ai_api_key),
      aiProvider: settings.ai_provider,
      aiModel: settings.ai_model,
      presets: SMTP_PRESETS,
      llmPresets: LLM_PRESETS,
      lanUrls,
    });
  });

  // --- Analyzed Customers Database APIs ---
  app.get('/api/analysis', requireAuth, async (req, res) => {
    await ensureCrmSynced();
    const {
      q = '',
      market_region = '',
      intent_level = '',
      outreach_status = '',
      assigned_sender_id = '',
      has_email = '',
      country = '',
      website = '',
      company = '',
      created_by = '',
      created_date = '',
      limit = 500,
      offset = 0,
    } = req.query;

    const rawCrmCustomers = crmReader.listCustomers({ limit: 5000 });
    const crmById = new Map(rawCrmCustomers.map((c) => [Number(c.id), c]));
    const overridesMap = store.getCountryOverridesMap();
    const socialMap = store.listAllSocialLinksMap();
    const geoMap = store.listCustomerGeosMap();

    let items = analysisStore
      .listCustomers({
        q,
        market_region,
        intent_level,
        outreach_status,
        assigned_sender_id,
        has_email,
        limit,
        offset,
      })
      .map((row) => {
        const crm = crmById.get(Number(row.customer_id)) || {};
        const mergedForCountry = { ...crm, ...row, country: crm.country || '' };
        const override = overridesMap.get(Number(row.customer_id)) || null;
        const countryInfo = inferCustomerCountry(mergedForCountry, row, override);
        const savedLinks = socialMap.get(Number(row.customer_id)) || [];
        const fullCustomer = {
          ...row,
          id: row.customer_id,
          whatsapp: crm.whatsapp || '',
          telegram_username: crm.telegram_username || '',
          social_media: crm.social_media || '',
          website: crm.website || row.website || '',
        };
        const geo = buildCustomerGeoView(fullCustomer, countryInfo, geoMap.get(Number(row.customer_id)) || null);
        return {
          ...row,
          country_code: countryInfo.country_code,
          country_name: countryInfo.country_code !== 'UNKNOWN' ? countryInfo.country_name : '',
          flag: countryInfo.flag,
          website: fullCustomer.website,
          website_domain: extractWebsiteDomain(fullCustomer.website || ''),
          created_by: crm.created_by || '',
          created_at: crm.created_at || row.analyzed_at || '',
          whatsapp: crm.whatsapp || '',
          telegram_username: crm.telegram_username || '',
          social_media: crm.social_media || '',
          direct_social: extractDirectSocialContacts(fullCustomer, savedLinks),
          social_search_links: buildSocialSearchLinks(fullCustomer),
          geo,
        };
      });

    if (country) {
      items = items.filter((item) => item.country_name === country || item.country_code === country);
    }
    if (company) {
      items = items.filter((item) => String(item.company || '').trim() === company);
    }
    if (website) {
      const dom = extractWebsiteDomain(website) || String(website).trim().toLowerCase();
      items = items.filter((item) => item.website_domain === dom);
    }
    if (created_by) {
      items = items.filter((item) => String(item.created_by || '').trim() === created_by);
    }
    if (created_date) {
      items = items.filter((item) => String(item.created_at || '').slice(0, 10) === created_date);
    }

    res.json({
      items,
      stats: analysisStore.getStats(),
      facets: buildUnifiedCustomerFacets(rawCrmCustomers),
      runs: analysisStore.listRuns(10),
    });
  });

  app.post('/api/analysis/sync', requireAuth, async (req, res) => {
    try {
      const { force = false, strictLlm = false, discoverSocial = false } = req.body || {};
      const result = await syncCrmWithAnalysis({
        force: Boolean(force),
        strictLlm: Boolean(strictLlm),
        discoverSocial: Boolean(discoverSocial),
        recordRun: 'always',
        reason: force ? '全量重新分析' : '手动触发增量同步分析',
      });

      res.json({
        ok: true,
        run: result.run,
        stats: result.stats,
        items: result.items,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/analysis/analyze-selected', requireAuth, async (req, res) => {
    try {
      const { customerIds = [], strictLlm = false, discoverSocial = true } = req.body || {};
      const cleanIds = Array.isArray(customerIds)
        ? [...new Set(customerIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0))]
        : [];
      if (!cleanIds.length) {
        return res.status(400).json({ error: '请先勾选至少一位客户进行 AI 分析' });
      }
      const settings = getEffectiveSettings();
      const templates = store.listTemplates({ activeOnly: true });
      const customers = crmReader.getCustomersByIds(cleanIds);
      if (!customers.length) {
        return res.status(404).json({ error: '未在 CardCRM 中找到所选客户' });
      }

      let analyzedCount = 0;
      let failedCount = 0;
      let socialDiscoveredTotal = 0;
      let lastEngine = 'local_rule';
      let lastModel = 'rule-v1';
      const results = [];

      for (const crm of customers) {
        try {
          const existing = analysisStore.getCustomer(crm.id);
          const out = await analyzeCustomerAndSave(crm, {
            settings,
            templates,
            strictLlm: Boolean(strictLlm),
            discoverSocial: discoverSocial !== false,
            existing,
            keepManualTpl: false,
          });
          lastEngine = out.analysis.analysis_engine;
          lastModel = out.analysis.analysis_model;
          analyzedCount += 1;
          socialDiscoveredTotal += out.socialSavedCount || 0;
          results.push({
            customer_id: crm.id,
            name: crm.name,
            ok: true,
            socialSavedCount: out.socialSavedCount || 0,
            engine: out.analysis.analysis_engine,
          });
        } catch (err) {
          failedCount += 1;
          results.push({
            customer_id: crm.id,
            name: crm.name,
            ok: false,
            error: err.message,
          });
        }
      }

      analysisStore.recordRun({
        engine: lastEngine,
        model: lastModel,
        total_scanned: customers.length,
        analyzed_count: analyzedCount,
        skipped_count: 0,
        failed_count: failedCount,
        notes: `手动选择 ${customers.length} 位客户分析${discoverSocial !== false ? `（含社媒查找，保存 ${socialDiscoveredTotal} 条）` : ''}`,
      });

      res.json({
        ok: true,
        analyzedCount,
        failedCount,
        socialDiscoveredTotal,
        results,
        stats: analysisStore.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/analysis/:customerId/reanalyze', requireAuth, async (req, res) => {
    try {
      const crm = crmReader.getCustomer(req.params.customerId);
      if (!crm) return res.status(404).json({ error: 'CardCRM 中未找到该客户' });
      const settings = getEffectiveSettings();
      const templates = store.listTemplates({ activeOnly: true });
      const strictLlm = Boolean(req.body?.strictLlm);
      const discoverSocial = req.body?.discoverSocial !== false;
      const existing = analysisStore.getCustomer(crm.id);

      const out = await analyzeCustomerAndSave(crm, {
        settings,
        templates,
        strictLlm,
        discoverSocial,
        existing,
        keepManualTpl: false,
      });

      res.json({
        ok: true,
        item: out.item,
        socialSavedCount: out.socialSavedCount,
        socialCandidates: out.socialCandidates,
        socialNotes: out.socialNotes,
        stats: analysisStore.getStats(),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/analysis/:customerId', requireAuth, (req, res) => {
    try {
      const body = { ...(req.body || {}) };
      if (Object.prototype.hasOwnProperty.call(body, 'assigned_template_id')) {
        if (body.assigned_template_id) {
          const tpl = store.getTemplate(body.assigned_template_id);
          if (tpl) {
            body.assigned_template_name = tpl.name;
            body.match_reason = '分析库手动指定模板';
          }
        } else {
          body.assigned_template_name = '';
        }
      }
      if (Object.prototype.hasOwnProperty.call(body, 'assigned_sender_id')) {
        if (body.assigned_sender_id) {
          const acc = store.getSenderAccount(body.assigned_sender_id);
          if (acc) {
            body.assigned_sender_email = acc.email;
            body.assigned_sender_name = acc.name;
          }
        } else {
          body.assigned_sender_email = '';
          body.assigned_sender_name = '';
        }
      }
      const updated = analysisStore.updateArrangement(req.params.customerId, body);
      if (!updated) return res.status(404).json({ error: '客户分析记录不存在，请先同步分析' });
      res.json({ ok: true, item: updated, stats: analysisStore.getStats() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/analysis/export/db', requireAuth, (_req, res) => {
    if (!fs.existsSync(analyzedDbPath)) {
      return res.status(404).json({ error: '分析数据库尚未生成' });
    }
    res.download(analyzedDbPath, `analyzed_customers_${new Date().toISOString().slice(0, 10)}.db`);
  });

  app.get('/api/analysis/export/json', requireAuth, (_req, res) => {
    const items = analysisStore.listCustomers({ limit: 10000 });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="analyzed_customers_${new Date().toISOString().slice(0, 10)}.json"`
    );
    res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: items.length, items }, null, 2));
  });

  // --- Multi Sender Mailboxes (多指定发件邮箱管理) ---
  app.get('/api/senders', requireAuth, (_req, res) => {
    res.json({ senders: store.listSenderAccounts().map(sanitizeSenderAccount) });
  });

  app.post('/api/senders', requireAuth, requireAdmin, (req, res) => {
    try {
      const created = store.createSenderAccount(req.body || {});
      res.status(201).json({
        sender: sanitizeSenderAccount(created),
        senders: store.listSenderAccounts().map(sanitizeSenderAccount),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/senders/:id', requireAuth, requireAdmin, (req, res) => {
    try {
      const updated = store.updateSenderAccount(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ error: '发件邮箱账号不存在' });
      res.json({
        sender: sanitizeSenderAccount(updated),
        senders: store.listSenderAccounts().map(sanitizeSenderAccount),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/senders/:id', requireAuth, requireAdmin, (req, res) => {
    const ok = store.deleteSenderAccount(req.params.id);
    if (!ok) return res.status(404).json({ error: '发件邮箱账号不存在' });
    res.json({ ok: true, senders: store.listSenderAccounts().map(sanitizeSenderAccount) });
  });

  app.post('/api/senders/:id/test', requireAuth, requireAdmin, async (req, res) => {
    try {
      const acc = store.getSenderAccount(req.params.id);
      if (!acc) return res.status(404).json({ error: '发件邮箱账号不存在' });
      const smtpSettings = senderAccountToSettings(acc, getEffectiveSettings());
      await mailerImpl.verifySmtpConnection(smtpSettings);

      const testTo = String(req.body?.testTo || '').trim();
      if (testTo) {
        const r = await mailerImpl.sendOutreachEmail({
          settings: smtpSettings,
          to: testTo,
          subject: `CardOutreach 指定邮箱测试 (${acc.name})`,
          text: `您好，这是一封来自指定发件邮箱「${acc.name} <${acc.email}>」的测试邮件。\n绑定分类：${acc.bound_categories || '无'}\n发送时间：${new Date().toLocaleString('zh-CN')}`,
          dryRun: false,
        });
        return res.json({ ok: true, sentTest: true, messageId: r.messageId });
      }
      res.json({ ok: true, sentTest: false });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/senders/:id/test-imap', requireAuth, requireAdmin, async (req, res) => {
    try {
      const acc = store.getSenderAccount(req.params.id);
      if (!acc) return res.status(404).json({ error: '发件邮箱账号不存在' });
      const info = await imapImpl.verifyImapConnection(acc);
      res.json({ ok: true, ...info });
    } catch (err) {
      res.status(400).json({ error: `IMAP 连接失败：${err.message}` });
    }
  });

  // --- Read customers + merge with analyzed DB + auto-match template & designated mailbox ---
  app.get('/api/customers', requireAuth, async (req, res) => {
    try {
      await ensureCrmSynced();
      const {
        q = '',
        contact_type = '',
        needed_product = '',
        tag = '',
        has_email = '',
        send_status = '',
        market_region = '',
        intent_level = '',
        sender_id = '',
        country = '',
        company = '',
        website = '',
        created_by = '',
        created_date = '',
        limit = 500,
        offset = 0,
      } = req.query;

      const allRawCustomers = crmReader.listCustomers({ limit: 5000 });
      const customers = crmReader.listCustomers({
        q,
        contact_type,
        needed_product,
        tag,
        has_email,
        company,
        website,
        created_by,
        created_date,
        limit,
        offset,
      });

      const templates = store.listTemplates({ activeOnly: true });
      const lastSentMap = store.getLastSentMap();
      const overridesMap = store.getCountryOverridesMap();
      const socialMap = store.listAllSocialLinksMap();
      const geoMap = store.listCustomerGeosMap();
      const settings = getEffectiveSettings();

      let items = customers.map((c) => {
        const analysis = analysisStore.getCustomer(c.id) || null;
        const merged = analysis ? mergeCustomerWithAnalysis(c) : c;
        const override = overridesMap.get(Number(c.id)) || null;
        const countryInfo = inferCustomerCountry(merged, analysis, override);
        const savedLinks = socialMap.get(Number(c.id)) || [];
        const geo = buildCustomerGeoView(c, countryInfo, geoMap.get(Number(c.id)) || null);

        let matchedTemplate = null;
        let matchReason = '';
        if (analysis?.assigned_template_id) {
          matchedTemplate = store.getTemplate(analysis.assigned_template_id);
          matchReason = analysis.match_reason || '来自客户分析库安排';
        }
        if (!matchedTemplate) {
          const m = matchTemplateForCustomer(merged, templates);
          matchedTemplate = m?.template || null;
          matchReason = m?.reason || '';
        }

        const resolvedMailer = resolveEffectiveMailerConfig({
          analyzedCustomer: analysis,
          template: matchedTemplate,
          settings,
        });

        const lastSent = lastSentMap.get(c.id) || null;
        return {
          ...c,
          country_code: countryInfo.country_code,
          country_name: countryInfo.country_code !== 'UNKNOWN' ? countryInfo.country_name : '',
          flag: countryInfo.flag,
          direct_social: extractDirectSocialContacts(c, savedLinks),
          social_search_links: buildSocialSearchLinks(c),
          geo,
          analysis,
          matched: matchedTemplate
            ? {
                template_id: matchedTemplate.id,
                template_name: matchedTemplate.name,
                reason: matchReason,
              }
            : null,
          designated_sender: resolvedMailer.senderAccount
            ? {
                id: resolvedMailer.senderAccount.id,
                name: resolvedMailer.senderAccount.name,
                email: resolvedMailer.senderAccount.email,
                reason: resolvedMailer.senderReason,
              }
            : resolvedMailer.smtpSettings?.smtp_host
              ? {
                  id: null,
                  name: '全局默认 SMTP',
                  email: resolvedMailer.smtpSettings.sender_email || resolvedMailer.smtpSettings.smtp_user,
                  reason: resolvedMailer.senderReason,
                }
              : null,
          last_sent: lastSent
            ? {
                id: lastSent.id,
                status: lastSent.status,
                template_name: lastSent.template_name,
                sender_email: lastSent.sender_email || '',
                created_at: lastSent.created_at,
              }
            : null,
        };
      });

      if (country) {
        items = items.filter((item) => item.country_name === country || item.country_code === country || String(item.country || '').trim() === country);
      }
      if (send_status === 'unsent') {
        items = items.filter((item) => !item.last_sent);
      } else if (send_status === 'sent') {
        items = items.filter((item) => Boolean(item.last_sent));
      }
      if (market_region) {
        items = items.filter((item) => item.analysis?.market_region === market_region);
      }
      if (intent_level) {
        items = items.filter((item) => item.analysis?.intent_level === intent_level);
      }
      if (sender_id) {
        items = items.filter((item) => String(item.designated_sender?.id || '') === String(sender_id));
      }

      res.json({
        items,
        categories: crmReader.listCategories(),
        facets: buildUnifiedCustomerFacets(allRawCustomers),
        crmStatus: crmReader.testConnection(),
        analysisStats: analysisStore.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Preview matched / selected email for a customer
  app.get('/api/customers/:id/preview', requireAuth, (req, res) => {
    try {
      const rawCustomer = crmReader.getCustomer(req.params.id);
      if (!rawCustomer) return res.status(404).json({ error: '客户不存在' });

      const analysis = analysisStore.getCustomer(rawCustomer.id) || null;
      const customer = mergeCustomerWithAnalysis(rawCustomer);
      const templates = store.listTemplates({ activeOnly: false });
      const activeTemplates = templates.filter((t) => t.is_active);
      let template = null;
      let matchReason = '';

      if (req.query.templateId && req.query.templateId !== 'auto') {
        template = store.getTemplate(req.query.templateId);
        if (!template) return res.status(404).json({ error: '所选开发信模板不存在' });
        matchReason = '手动指定模板';
      } else if (analysis?.assigned_template_id) {
        template = store.getTemplate(analysis.assigned_template_id);
        matchReason = analysis.match_reason || '来自客户分析库安排';
      }
      if (!template) {
        const match = matchTemplateForCustomer(customer, activeTemplates);
        if (!match) return res.status(400).json({ error: '暂无可用的启用开发信模板' });
        template = match.template;
        matchReason = match.reason;
      }

      const settings = getEffectiveSettings();
      const explicitSenderId =
        req.query.senderId && req.query.senderId !== 'auto' ? Number(req.query.senderId) : null;
      const resolvedMailer = resolveEffectiveMailerConfig({
        explicitSenderId,
        analyzedCustomer: analysis,
        template,
        settings,
      });

      const defaultIncludeIps = analysis ? Boolean(analysis.include_ips_addon) : true;
      const includeIps =
        req.query.includeIps !== undefined
          ? req.query.includeIps !== 'false' && req.query.includeIps !== '0'
          : defaultIncludeIps;

      const rendered = renderTemplate(template, customer, resolvedMailer.smtpSettings, { includeIps });
      const attachments = resolveAttachments(template);
      const previewHtml = resolvePreviewHtmlForBrowser(rendered.html, attachments);

      res.json({
        customer,
        analysis,
        template,
        match_reason: matchReason,
        sender: resolvedMailer.senderAccount ? sanitizeSenderAccount(resolvedMailer.senderAccount) : null,
        sender_reason: resolvedMailer.senderReason,
        signature: resolvedMailer.smtpSettings.signature || '',
        subject: rendered.subject,
        body: rendered.body,
        html: rendered.html,
        previewHtml,
        hasHtmlTemplate: rendered.hasHtmlTemplate,
        hasIpsAddon: rendered.hasIpsAddon,
        includeIps,
        attachments,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Optional AI polish for an email draft
  app.post('/api/customers/:id/polish', requireAuth, async (req, res) => {
    try {
      const rawCustomer = crmReader.getCustomer(req.params.id);
      if (!rawCustomer) return res.status(404).json({ error: '客户不存在' });
      const customer = mergeCustomerWithAnalysis(rawCustomer);
      const { subject, body, templateId } = req.body || {};
      const template = templateId ? store.getTemplate(templateId) : null;
      const settings = getEffectiveSettings();
      const polished = await polishEmailWithAI({
        subject,
        body,
        customer,
        template,
        aiSettings: settings,
      });
      res.json(polished);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Send single outreach email
  app.post('/api/send/single', requireAuth, async (req, res) => {
    try {
      const {
        customerId,
        templateId = null,
        senderId = null,
        cc,
        subject,
        body,
        html,
        attachmentIds = null,
        dryRun = false,
        matchReason = '',
      } = req.body || {};

      const rawCustomer = crmReader.getCustomer(customerId);
      if (!rawCustomer) return res.status(404).json({ error: '客户不存在' });

      const analysis = analysisStore.getCustomer(rawCustomer.id) || null;
      const customer = mergeCustomerWithAnalysis(rawCustomer);
      const settings = getEffectiveSettings();
      const templates = store.listTemplates({ activeOnly: true });

      let template = templateId ? store.getTemplate(templateId) : null;
      let resolvedReason = matchReason;
      if (!template && analysis?.assigned_template_id) {
        template = store.getTemplate(analysis.assigned_template_id);
        if (!resolvedReason) resolvedReason = analysis.match_reason || '客户分析库指定';
      }
      if (!template) {
        const match = matchTemplateForCustomer(customer, templates);
        template = match?.template || null;
        if (!resolvedReason) resolvedReason = match?.reason || '';
      } else if (!resolvedReason) {
        resolvedReason = '手动指定模板';
      }

      const resolvedMailer = resolveEffectiveMailerConfig({
        explicitSenderId: senderId && senderId !== 'auto' ? Number(senderId) : null,
        analyzedCustomer: analysis,
        template,
        settings,
      });

      const rendered = template
        ? renderTemplate(template, customer, resolvedMailer.smtpSettings)
        : { subject: '', body: '', html: '', hasHtmlTemplate: false, hasSignatureHtml: false };
      const finalSubject = String(subject ?? rendered.subject).trim();
      const finalBody = String(body ?? rendered.body).trim();
      const attachments = resolveAttachments(template, attachmentIds);
      const outgoing = prepareOutgoingEmailPayload({
        rendered,
        explicitHtml: html !== undefined ? String(html) : '',
        finalBody,
        templateAttachments: attachments,
        senderSignature: resolvedMailer.smtpSettings.signature || '',
      });

      const ccList = normalizeEmailList(cc !== undefined ? cc : store.getDefaultAutoCcEmails()).filter(
        (e) => e.toLowerCase() !== String(customer.email || '').trim().toLowerCase()
      );

      let result;
      let logStatus = 'sent';
      let errorMsg = '';
      let messageId = '';

      try {
        result = await mailerImpl.sendOutreachEmail({
          settings: resolvedMailer.smtpSettings,
          to: customer.email,
          cc: ccList,
          subject: finalSubject,
          text: finalBody,
          html: outgoing.html,
          attachments,
          inlineAttachments: outgoing.inlineAttachments,
          dryRun: Boolean(dryRun),
        });
        logStatus = result.status;
        messageId = result.messageId || '';
      } catch (sendErr) {
        logStatus = 'failed';
        errorMsg = sendErr.message;
      }

      const usedSenderEmail =
        resolvedMailer.senderAccount?.email ||
        resolvedMailer.smtpSettings.sender_email ||
        resolvedMailer.smtpSettings.smtp_user ||
        '';
      const usedSenderName = resolvedMailer.senderAccount?.name || '全局默认 SMTP';

      const log = store.logSend({
        batch_id: '',
        customer_id: customer.id,
        customer_name: customer.name,
        customer_company: customer.company,
        customer_email: customer.email,
        contact_type: customer.contact_type,
        needed_product: customer.needed_product || customer.inferred_products || '',
        template_id: template?.id || null,
        template_name: template?.name || '',
        match_reason: resolvedReason,
        subject: finalSubject,
        body: finalBody,
        attachments: attachments.map((a) => ({ id: a.id, name: a.original_name })),
        status: logStatus,
        error_message: errorMsg,
        message_id: messageId,
        sender_account_id: resolvedMailer.senderAccount?.id || null,
        sender_account_name: usedSenderName,
        sender_email: usedSenderEmail,
        sent_by: req.user.name || req.user.email,
        cc_emails: ccList.join(', '),
      });

      if (analysis) {
        analysisStore.updateArrangement(customer.id, {
          outreach_status: logStatus,
          last_sent_at: log.created_at,
        });
      }

      if (
        (logStatus === 'sent' || (logStatus === 'simulated' && req.body?.enrollFollowup === true)) &&
        settings.followup_auto_enroll !== 'false' &&
        req.body?.enrollFollowup !== false
      ) {
        store.enrollFollowupFromLog(log, {
          intervalDays: req.body?.followupIntervalDays ? Number(req.body.followupIntervalDays) : null,
        });
      }

      if (logStatus === 'failed') {
        return res.status(400).json({ error: errorMsg, log });
      }
      res.json({ ok: true, log });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Preview or execute batch matched outreach
  app.post('/api/send/batch/preview', requireAuth, (req, res) => {
    try {
      const {
        customerIds = [],
        templateId = 'auto',
        senderId = 'auto',
        skipAlreadySent = true,
        includeIps = true,
      } = req.body || {};
      const customers = crmReader.getCustomersByIds(customerIds);
      const templates = store.listTemplates({ activeOnly: true });
      const fixedTemplate = templateId && templateId !== 'auto' ? store.getTemplate(templateId) : null;
      const explicitSenderId = senderId && senderId !== 'auto' ? Number(senderId) : null;
      const settings = getEffectiveSettings();
      const lastSentMap = store.getLastSentMap();

      const plan = customers.map((rawCustomer) => {
        const analysis = analysisStore.getCustomer(rawCustomer.id) || null;
        const customer = mergeCustomerWithAnalysis(rawCustomer);
        const hasEmail = Boolean(String(customer.email || '').trim() && customer.email.includes('@'));
        const lastSent = lastSentMap.get(customer.id) || null;

        let template = fixedTemplate;
        let reason = fixedTemplate ? '手动批量指定模板' : '';
        if (!template && analysis?.assigned_template_id) {
          template = store.getTemplate(analysis.assigned_template_id);
          reason = analysis.match_reason || '分析库安排';
        }
        if (!template) {
          const m = matchTemplateForCustomer(customer, templates);
          template = m?.template || null;
          reason = m?.reason || '';
        }

        const resolvedMailer = resolveEffectiveMailerConfig({
          explicitSenderId,
          analyzedCustomer: analysis,
          template,
          settings,
        });

        const effectiveIncludeIps =
          includeIps === 'auto'
            ? analysis
              ? Boolean(analysis.include_ips_addon)
              : true
            : Boolean(includeIps);

        const rendered = template
          ? renderTemplate(template, customer, resolvedMailer.smtpSettings, { includeIps: effectiveIncludeIps })
          : { subject: '', body: '' };

        let skipReason = '';
        if (!hasEmail) skipReason = '缺少有效邮箱';
        else if (!template) skipReason = '无匹配模板';
        else if (skipAlreadySent && lastSent) skipReason = `已发送过 (${lastSent.created_at})`;

        return {
          customer_id: customer.id,
          name: customer.name,
          company: customer.company,
          email: customer.email,
          market_region: analysis?.market_region || '',
          intent_level: analysis?.intent_level || '',
          contact_type: customer.contact_type,
          needed_product: customer.needed_product || customer.inferred_products || '',
          template_id: template?.id || null,
          template_name: template?.name || '',
          match_reason: reason,
          sender_id: resolvedMailer.senderAccount?.id || null,
          sender_name: resolvedMailer.senderAccount?.name || (resolvedMailer.smtpSettings.smtp_host ? '全局默认 SMTP' : '未配置'),
          sender_email:
            resolvedMailer.senderAccount?.email ||
            resolvedMailer.smtpSettings.sender_email ||
            resolvedMailer.smtpSettings.smtp_user ||
            '',
          sender_reason: resolvedMailer.senderReason,
          subject: rendered.subject,
          body_preview: rendered.body.slice(0, 180),
          will_send: !skipReason,
          skip_reason: skipReason,
        };
      });

      res.json({
        total: plan.length,
        readyCount: plan.filter((p) => p.will_send).length,
        skippedCount: plan.filter((p) => !p.will_send).length,
        items: plan,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/send/batch', requireAuth, async (req, res) => {
    try {
      const {
        customerIds = [],
        templateId = 'auto',
        senderId = 'auto',
        cc,
        attachmentIds = null,
        dryRun = false,
        skipAlreadySent = true,
        includeIps = true,
        delayMs = null,
        sync = false,
      } = req.body || {};

      const customers = crmReader.getCustomersByIds(customerIds);
      if (!customers.length) {
        return res.status(400).json({ error: '请至少选择一位客户' });
      }

      const settings = getEffectiveSettings();
      if (!dryRun && !hasAnySmtpAvailable(settings)) {
        return res.status(400).json({
          error: '尚未配置任何可用发件邮箱。请先在「多发件邮箱管理」或「设置」中配置 SMTP，或勾选「模拟发送测试」。',
        });
      }

      const batchId = `batch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const templates = store.listTemplates({ activeOnly: true });
      const fixedTemplate = templateId && templateId !== 'auto' ? store.getTemplate(templateId) : null;
      const explicitSenderId = senderId && senderId !== 'auto' ? Number(senderId) : null;
      const lastSentMap = store.getLastSentMap();
      const effectiveDelay =
        delayMs !== null && delayMs !== undefined
          ? Math.max(0, Number(delayMs))
          : dryRun
            ? 80
            : Math.max(0, Number(settings.send_delay_ms || 1500));

      const job = {
        batchId,
        status: 'running',
        paused: false,
        canceled: false,
        dryRun: Boolean(dryRun),
        total: customers.length,
        processed: 0,
        sent: 0,
        simulated: 0,
        failed: 0,
        skipped: 0,
        results: [],
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      batchJobs.set(batchId, job);

      const runBatch = async () => {
        for (let i = 0; i < customers.length; i++) {
          while (job.paused && !job.canceled) {
            job.status = 'paused';
            await sleep(250);
          }
          if (job.canceled) {
            job.status = 'canceled';
            break;
          }
          job.status = 'running';

          const rawCustomer = customers[i];
          const analysis = analysisStore.getCustomer(rawCustomer.id) || null;
          const customer = mergeCustomerWithAnalysis(rawCustomer);
          const email = String(customer.email || '').trim();
          const lastSent = lastSentMap.get(customer.id);

          if (!email || !email.includes('@')) {
            job.processed += 1;
            job.skipped += 1;
            job.results.push({ customer_id: customer.id, name: customer.name, status: 'skipped', reason: '缺少有效邮箱' });
            continue;
          }

          if (skipAlreadySent && lastSent) {
            job.processed += 1;
            job.skipped += 1;
            job.results.push({
              customer_id: customer.id,
              name: customer.name,
              status: 'skipped',
              reason: `已发送过 (${lastSent.created_at})`,
            });
            continue;
          }

          let template = fixedTemplate;
          let reason = fixedTemplate ? '手动批量指定模板' : '';
          if (!template && analysis?.assigned_template_id) {
            template = store.getTemplate(analysis.assigned_template_id);
            reason = analysis.match_reason || '分析库安排';
          }
          if (!template) {
            const m = matchTemplateForCustomer(customer, templates);
            template = m?.template || null;
            reason = m?.reason || '';
          }

          if (!template) {
            job.processed += 1;
            job.failed += 1;
            job.results.push({ customer_id: customer.id, name: customer.name, status: 'failed', reason: '无匹配开发信模板' });
            continue;
          }

          const resolvedMailer = resolveEffectiveMailerConfig({
            explicitSenderId,
            analyzedCustomer: analysis,
            template,
            settings,
          });

          const effectiveIncludeIps =
            includeIps === 'auto'
              ? analysis
                ? Boolean(analysis.include_ips_addon)
                : true
              : Boolean(includeIps);

          const rendered = renderTemplate(template, customer, resolvedMailer.smtpSettings, {
            includeIps: effectiveIncludeIps,
          });
          const attachments = resolveAttachments(template, attachmentIds);
          const outgoing = prepareOutgoingEmailPayload({
            rendered,
            finalBody: rendered.body,
            templateAttachments: attachments,
            senderSignature: resolvedMailer.smtpSettings.signature || '',
          });
          let logStatus = 'sent';
          let errorMsg = '';
          let messageId = '';

          const ccList = normalizeEmailList(cc !== undefined ? cc : store.getDefaultAutoCcEmails()).filter(
            (e) => e.toLowerCase() !== email.toLowerCase()
          );

          try {
            const sendRes = await mailerImpl.sendOutreachEmail({
              settings: resolvedMailer.smtpSettings,
              to: email,
              cc: ccList,
              subject: rendered.subject,
              text: rendered.body,
              html: outgoing.html,
              attachments,
              inlineAttachments: outgoing.inlineAttachments,
              dryRun: Boolean(dryRun),
            });
            logStatus = sendRes.status;
            messageId = sendRes.messageId || '';
            if (logStatus === 'simulated') job.simulated += 1;
            else job.sent += 1;
          } catch (err) {
            logStatus = 'failed';
            errorMsg = err.message;
            job.failed += 1;
          }

          const usedSenderEmail =
            resolvedMailer.senderAccount?.email ||
            resolvedMailer.smtpSettings.sender_email ||
            resolvedMailer.smtpSettings.smtp_user ||
            '';
          const usedSenderName = resolvedMailer.senderAccount?.name || '全局默认 SMTP';

          const log = store.logSend({
            batch_id: batchId,
            customer_id: customer.id,
            customer_name: customer.name,
            customer_company: customer.company,
            customer_email: email,
            contact_type: customer.contact_type,
            needed_product: customer.needed_product || customer.inferred_products || '',
            template_id: template.id,
            template_name: template.name,
            match_reason: reason,
            subject: rendered.subject,
            body: rendered.body,
            attachments: attachments.map((a) => ({ id: a.id, name: a.original_name })),
            status: logStatus,
            error_message: errorMsg,
            message_id: messageId,
            sender_account_id: resolvedMailer.senderAccount?.id || null,
            sender_account_name: usedSenderName,
            sender_email: usedSenderEmail,
            sent_by: req.user.name || req.user.email,
            cc_emails: ccList.join(', '),
          });

          if (analysis) {
            analysisStore.updateArrangement(customer.id, {
              outreach_status: logStatus,
              last_sent_at: log.created_at,
            });
          }

          if (
            (logStatus === 'sent' || (logStatus === 'simulated' && req.body?.enrollFollowup === true)) &&
            settings.followup_auto_enroll !== 'false' &&
            req.body?.enrollFollowup !== false
          ) {
            store.enrollFollowupFromLog(log, {
              intervalDays: req.body?.followupIntervalDays ? Number(req.body.followupIntervalDays) : null,
            });
          }

          job.processed += 1;
          job.results.push({
            customer_id: customer.id,
            name: customer.name,
            email,
            template_name: template.name,
            sender_email: usedSenderEmail,
            status: logStatus,
            error: errorMsg,
            log_id: log.id,
          });

          if (i < customers.length - 1 && effectiveDelay > 0) {
            await sleep(effectiveDelay);
          }
        }

        if (!job.canceled) {
          job.status = 'completed';
        }
        job.finishedAt = new Date().toISOString();
      };

      if (sync) {
        await runBatch();
        return res.json(job);
      }

      runBatch().catch((err) => {
        job.status = 'error';
        job.error = err.message;
        job.finishedAt = new Date().toISOString();
      });

      res.status(202).json(job);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/send/batch/:batchId', requireAuth, (req, res) => {
    const job = batchJobs.get(req.params.batchId);
    if (!job) return res.status(404).json({ error: '发送任务不存在' });
    res.json(job);
  });

  app.post('/api/send/batch/:batchId/control', requireAuth, (req, res) => {
    const job = batchJobs.get(req.params.batchId);
    if (!job) return res.status(404).json({ error: '发送任务不存在' });
    const action = req.body?.action;
    if (action === 'pause') {
      job.paused = true;
      job.status = 'paused';
    } else if (action === 'resume') {
      job.paused = false;
      job.status = 'running';
    } else if (action === 'cancel') {
      job.canceled = true;
      job.paused = false;
      job.status = 'canceled';
    } else {
      return res.status(400).json({ error: '无效控制指令' });
    }
    res.json(job);
  });

  // Templates CRUD
  app.get('/api/templates', requireAuth, (_req, res) => {
    res.json({ templates: store.listTemplates({ activeOnly: false }) });
  });

  app.post('/api/templates', requireAuth, requireAdmin, (req, res) => {
    try {
      const item = store.createTemplate(req.body || {});
      res.status(201).json({ item, templates: store.listTemplates() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/templates/:id', requireAuth, requireAdmin, (req, res) => {
    try {
      const item = store.updateTemplate(req.params.id, req.body || {});
      if (!item) return res.status(404).json({ error: '模板不存在' });
      res.json({ item, templates: store.listTemplates() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/templates/:id/duplicate', requireAuth, requireAdmin, (req, res) => {
    try {
      const orig = store.getTemplate(req.params.id);
      if (!orig) return res.status(404).json({ error: '模板不存在' });
      const item = store.createTemplate({
        name: `${orig.name} (副本)`,
        match_contact_type: orig.match_contact_type,
        match_product_keywords: orig.match_product_keywords,
        match_tag_keywords: orig.match_tag_keywords,
        language: orig.language,
        priority: orig.priority,
        is_default: 0,
        is_active: orig.is_active,
        description: orig.description,
        subject_template: orig.subject_template,
        body_template: orig.body_template,
        html_template: orig.html_template || '',
        attachment_ids: orig.attachment_ids,
        default_sender_id: orig.default_sender_id,
      });
      res.status(201).json({ item, templates: store.listTemplates() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/templates/:id', requireAuth, requireAdmin, (req, res) => {
    const ok = store.deleteTemplate(req.params.id);
    if (!ok) return res.status(404).json({ error: '模板不存在' });
    res.json({ ok: true, templates: store.listTemplates() });
  });

  // Parse .eml file without saving yet (for preview/fill-in)
  app.post('/api/templates/parse-eml', requireAuth, requireAdmin, emlUpload.single('file'), (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: '请选择要导入的 .eml 文件' });
      const originalName = Buffer.from(req.file.originalname || 'template.eml', 'latin1').toString('utf8');
      const parsed = parseEmlBuffer(req.file.buffer, originalName);
      if (!parsed.subject && !parsed.body && !parsed.htmlBody) {
        return res.status(400).json({ error: '未能从该 .eml 文件中解析出有效主题或正文' });
      }
      const cidToDataUri = new Map();
      const attachmentsMeta = parsed.attachments.map((a) => {
        const isImg = String(a.mimeType || '').toLowerCase().startsWith('image/');
        const previewDataUrl =
          isImg && a.buffer && a.buffer.length <= 2 * 1024 * 1024
            ? `data:${a.mimeType};base64,${a.buffer.toString('base64')}`
            : '';
        if (a.contentId && previewDataUrl) {
          cidToDataUri.set(String(a.contentId).replace(/^<|>$/g, '').trim().toLowerCase(), previewDataUrl);
        }
        return {
          filename: a.filename,
          mimeType: a.mimeType,
          size: a.size,
          contentId: a.contentId || '',
          isInline: Boolean(a.isInline),
          previewDataUrl,
        };
      });
      const previewHtml = parsed.htmlBody
        ? parsed.htmlBody.replace(/src\s*=\s*(["'])cid:([^"']+)\1/gi, (full, q, cidVal) => {
            const hit = cidToDataUri.get(String(cidVal || '').trim().toLowerCase());
            return hit ? `src=${q}${hit}${q}` : full;
          })
        : '';
      res.json({
        ok: true,
        subject: parsed.subject,
        body: parsed.body,
        htmlBody: parsed.htmlBody,
        previewHtml,
        hasHtml: parsed.hasHtml,
        suggestedName: parsed.suggestedName,
        from: parsed.from,
        to: parsed.to,
        date: parsed.date,
        hasHtmlFallback: parsed.hasHtmlFallback,
        attachments: attachmentsMeta,
      });
    } catch (err) {
      res.status(400).json({ error: `解析 .eml 失败: ${err.message}` });
    }
  });

  // Import .eml file directly as a new template (optionally saving embedded attachments & HTML)
  app.post('/api/templates/import-eml', requireAuth, requireAdmin, emlUpload.single('file'), (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: '请选择要导入的 .eml 文件' });
      const originalName = Buffer.from(req.file.originalname || 'template.eml', 'latin1').toString('utf8');
      const parsed = parseEmlBuffer(req.file.buffer, originalName);

      const finalSubject = String(req.body?.subject_template || parsed.subject || '').trim();
      const rawHtmlTemplate = String(req.body?.html_template ?? parsed.htmlBody ?? '').trim();
      const finalBody = String(req.body?.body_template || parsed.body || '').trim();
      const finalName = String(req.body?.name || parsed.suggestedName || originalName.replace(/\.eml$/i, '')).trim();

      if (!finalSubject) return res.status(400).json({ error: '邮件主题不能为空（.eml 未包含 Subject，请手动填写）' });
      if (!finalBody && !rawHtmlTemplate) return res.status(400).json({ error: '邮件正文不能为空（.eml 未解析出正文）' });

      const importAttachments = req.body?.importAttachments !== 'false' && req.body?.importAttachments !== false;
      const importedAttachmentIds = [];
      const importedAttachments = [];

      if (importAttachments && parsed.attachments.length) {
        for (const att of parsed.attachments) {
          const ext = path.extname(att.filename || '') || '';
          const storedName = `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`;
          const filePath = path.join(attachmentsDir, storedName);
          fs.writeFileSync(filePath, att.buffer);
          const savedAtt = store.createAttachment({
            original_name: att.filename,
            stored_name: storedName,
            mime_type: att.mimeType,
            size: att.size,
            file_path: filePath,
            content_id: att.contentId || '',
            is_inline: att.isInline ? 1 : 0,
          });
          importedAttachmentIds.push(savedAtt.id);
          importedAttachments.push(savedAtt);
        }
      }

      const finalHtml = rewriteHtmlCidsWithSavedAttachments(rawHtmlTemplate, importedAttachments);

      const replaceTemplateId = req.body?.replaceTemplateId ? Number(req.body.replaceTemplateId) : null;
      let item;

      if (replaceTemplateId) {
        const existingTpl = store.getTemplate(replaceTemplateId);
        if (!existingTpl) return res.status(404).json({ error: '要替换的目标模板不存在' });
        const existingAtts = parseMultiValues(existingTpl.attachment_ids || '');
        const mergedAttIds = [...new Set([...existingAtts, ...importedAttachmentIds.map(String)])].join(', ');

        const updatePayload = {
          subject_template: finalSubject,
          body_template: finalBody || parsed.body,
          html_template: finalHtml,
          description:
            String(req.body?.description || '').trim() ||
            `由 .eml 文件覆盖更新 (${originalName}${parsed.from ? ` · 原发件人: ${parsed.from}` : ''})`,
        };
        if (req.body?.name && String(req.body.name).trim()) {
          updatePayload.name = String(req.body.name).trim();
        }
        if (importedAttachmentIds.length) {
          updatePayload.attachment_ids = mergedAttIds;
        }
        if (req.body?.match_product_keywords && String(req.body.match_product_keywords).trim()) {
          updatePayload.match_product_keywords = String(req.body.match_product_keywords).trim();
        }
        if (req.body?.match_contact_type && String(req.body.match_contact_type).trim()) {
          updatePayload.match_contact_type = String(req.body.match_contact_type).trim();
        }
        if (req.body?.default_sender_id) {
          updatePayload.default_sender_id = Number(req.body.default_sender_id);
        }
        item = store.updateTemplate(replaceTemplateId, updatePayload);
      } else {
        item = store.createTemplate({
          name: finalName,
          match_contact_type: req.body?.match_contact_type || '',
          match_product_keywords: req.body?.match_product_keywords || '',
          match_tag_keywords: req.body?.match_tag_keywords || '',
          priority: req.body?.priority ? Number(req.body.priority) : 100,
          is_default: req.body?.is_default === 'true' || req.body?.is_default === true,
          is_active: true,
          description:
            String(req.body?.description || '').trim() ||
            `由 .eml 文件导入 (${originalName}${parsed.from ? ` · 原发件人: ${parsed.from}` : ''})`,
          subject_template: finalSubject,
          body_template: finalBody || parsed.body,
          html_template: finalHtml,
          attachment_ids: importedAttachmentIds.join(', '),
          default_sender_id: req.body?.default_sender_id ? Number(req.body.default_sender_id) : null,
        });
      }

      res.status(replaceTemplateId ? 200 : 201).json({
        ok: true,
        replaced: Boolean(replaceTemplateId),
        item,
        templates: store.listTemplates(),
        attachments: listEnrichedAttachments(),
        importedAttachments,
      });
    } catch (err) {
      res.status(400).json({ error: `导入 .eml 失败: ${err.message}` });
    }
  });

  // Live visual preview of a template draft (with resolved signature, inline images & attachments)
  app.post('/api/templates/preview', requireAuth, (req, res) => {
    try {
      const {
        subject_template = '',
        body_template = '',
        html_template = '',
        default_sender_id = null,
        attachment_ids = '',
        customerId = null,
        includeIps = true,
      } = req.body || {};

      let customer = {
        name: 'Alexander Reece',
        company: 'Reece-Hopper Sales LLC',
        title: 'Procurement Director',
        needed_product: 'Copper US, IPS GAS',
        email: 'alexander@reece-hopper.com',
        market_region: 'US',
        personalized_hook: 'Saw your Houston commercial piping expansion and would love to share our direct factory press-fit specs.',
      };
      if (customerId) {
        const raw = crmReader.getCustomer(customerId);
        if (raw) {
          customer = mergeCustomerWithAnalysis(raw);
        }
      }

      const settings = getEffectiveSettings();
      const explicitSenderId = default_sender_id ? Number(default_sender_id) : null;
      const resolvedMailer = resolveEffectiveMailerConfig({
        explicitSenderId,
        analyzedCustomer: customer,
        template: { default_sender_id: explicitSenderId },
        settings,
      });

      const draftTemplate = {
        subject_template,
        body_template,
        html_template,
        attachment_ids: Array.isArray(attachment_ids) ? attachment_ids.join(', ') : String(attachment_ids || ''),
      };

      const rendered = renderTemplate(draftTemplate, customer, resolvedMailer.smtpSettings, {
        includeIps: Boolean(includeIps),
      });
      const attachments = resolveAttachments(draftTemplate);
      let previewHtml = resolvePreviewHtmlForBrowser(rendered.html, attachments);
      // Include checked unembedded images identically to prepareOutgoingEmailPayload so preview size matches sent email 1:1
      const attachedImgs = attachments.filter((a) => isImageAttachment(a));
      const inlineAttIds = new Set();
      if (previewHtml) {
        const imgSrcRegex = /\/api\/attachments\/(\d+)\/content/gi;
        let m;
        while ((m = imgSrcRegex.exec(previewHtml)) !== null) {
          inlineAttIds.add(Number(m[1]));
        }
      }
      const unembeddedPreviewImgs = attachedImgs.filter((a) => !inlineAttIds.has(Number(a.id)));
      if (unembeddedPreviewImgs.length) {
        const basePreview = previewHtml || resolvePreviewHtmlForBrowser(plainTextBodyToHtml(rendered.body, resolvedMailer.smtpSettings.signature || ''), attachments);
        const blocks = unembeddedPreviewImgs
          .map((att) => {
            const tag = buildNormalizedImageTag({
              src: `/api/attachments/${att.id}/content`,
              alt: att.original_name || 'image',
              naturalWidth: att.natural_width,
              naturalHeight: att.natural_height,
              maxWidth: 560,
              extraStyle: 'display:block;border-radius:4px;',
            });
            return `<p style="margin:10px 0 0;">${tag}</p>`;
          })
          .join('\n');
        previewHtml = `${basePreview}\n<div class="co-inline-images" style="margin-top:12px;">${blocks}</div>`;
      }

      res.json({
        customer,
        sender: resolvedMailer.senderAccount ? sanitizeSenderAccount(resolvedMailer.senderAccount) : null,
        sender_reason: resolvedMailer.senderReason,
        sender_email:
          resolvedMailer.senderAccount?.email ||
          resolvedMailer.smtpSettings.sender_email ||
          resolvedMailer.smtpSettings.smtp_user ||
          '',
        sender_name: resolvedMailer.smtpSettings.sender_name || '',
        signature: resolvedMailer.smtpSettings.signature || '',
        subject: rendered.subject,
        body: rendered.body,
        html: rendered.html,
        previewHtml,
        hasHtmlTemplate: rendered.hasHtmlTemplate,
        attachments,
        inlineImageIds: Array.from(inlineAttIds),
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Match simulator
  app.post('/api/match-test', requireAuth, (req, res) => {
    try {
      const customer = req.body || {};
      const templates = store.listTemplates({ activeOnly: true });
      const match = matchTemplateForCustomer(customer, templates);
      if (!match) return res.status(400).json({ error: '没有启用的模板可匹配' });
      const settings = getEffectiveSettings();
      const resolvedMailer = resolveEffectiveMailerConfig({
        analyzedCustomer: customer,
        template: match.template,
        settings,
      });
      const rendered = renderTemplate(match.template, customer, resolvedMailer.smtpSettings);
      res.json({
        template: match.template,
        reason: match.reason,
        sender: resolvedMailer.senderAccount ? sanitizeSenderAccount(resolvedMailer.senderAccount) : null,
        sender_reason: resolvedMailer.senderReason,
        subject: rendered.subject,
        body: rendered.body,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Attachments
  app.get('/api/attachments', requireAuth, (_req, res) => {
    res.json({ attachments: listEnrichedAttachments() });
  });

  app.get('/api/attachments/:id/content', requireAuth, (req, res) => {
    const att = store.getAttachment(req.params.id);
    if (!att || !att.file_path || !fs.existsSync(att.file_path)) {
      return res.status(404).json({ error: '附件不存在或已被清理' });
    }
    res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(att.original_name || 'file')}`);
    res.sendFile(path.resolve(att.file_path));
  });

  app.post('/api/attachments', requireAuth, requireAdmin, upload.single('file'), (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: '请选择要上传的附件文件' });
      const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const item = enrichAttachment(
        store.createAttachment({
          original_name: originalName,
          stored_name: req.file.filename,
          mime_type: req.file.mimetype,
          size: req.file.size,
          file_path: req.file.path,
        })
      );
      res.status(201).json({ item, attachments: listEnrichedAttachments() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/attachments/:id', requireAuth, requireAdmin, (req, res) => {
    const deleted = store.deleteAttachment(req.params.id);
    if (!deleted) return res.status(404).json({ error: '附件不存在' });
    if (deleted.file_path && fs.existsSync(deleted.file_path)) {
      try {
        fs.unlinkSync(deleted.file_path);
      } catch {
        // ignore
      }
    }
    res.json({ ok: true, attachments: listEnrichedAttachments(), templates: store.listTemplates() });
  });

  // Send Logs
  app.get('/api/logs', requireAuth, (req, res) => {
    const { status = '', customer_id = '', q = '', limit = 200, offset = 0 } = req.query;
    res.json({
      logs: store.listSendLogs({
        status,
        customer_id: customer_id ? Number(customer_id) : null,
        q,
        limit,
        offset,
      }),
      stats: store.getStats(),
    });
  });

  // Settings & LLM Test (Admin only)
  app.get('/api/settings', requireAuth, requireAdmin, (_req, res) => {
    const s = getEffectiveSettings();
    res.json({
      crm_db_path: s.crm_db_path,
      analyzed_db_path: s.analyzed_db_path,
      smtp_host: s.smtp_host,
      smtp_port: s.smtp_port,
      smtp_secure: s.smtp_secure,
      smtp_user: s.smtp_user,
      smtp_pass: s.smtp_pass ? maskSecret(s.smtp_pass) : '',
      smtp_pass_set: Boolean(s.smtp_pass),
      sender_name: s.sender_name,
      sender_company: s.sender_company,
      sender_email: s.sender_email,
      reply_to: s.reply_to,
      signature: s.signature,
      send_delay_ms: s.send_delay_ms,
      ai_provider: s.ai_provider,
      ai_api_key: s.ai_api_key ? maskSecret(s.ai_api_key) : '',
      ai_api_key_set: Boolean(s.ai_api_key),
      ai_base_url: s.ai_base_url,
      ai_model: s.ai_model,
      presets: SMTP_PRESETS,
      llmPresets: LLM_PRESETS,
    });
  });

  app.put('/api/settings', requireAuth, requireAdmin, async (req, res) => {
    try {
      const body = req.body || {};
      const allowed = [
        'crm_db_path',
        'smtp_host',
        'smtp_port',
        'smtp_secure',
        'smtp_user',
        'smtp_pass',
        'sender_name',
        'sender_company',
        'sender_email',
        'reply_to',
        'signature',
        'send_delay_ms',
        'ai_provider',
        'ai_api_key',
        'ai_base_url',
        'ai_model',
      ];
      const toSave = {};
      for (const key of allowed) {
        if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
        const val = String(body[key] ?? '').trim();
        if ((key === 'smtp_pass' || key === 'ai_api_key') && val.includes('••••')) {
          continue;
        }
        toSave[key] = val;
      }
      store.saveSettings(toSave);
      if (Object.prototype.hasOwnProperty.call(toSave, 'crm_db_path')) {
        lastSyncedCrmSig = '';
        if (crmPollTimer) setupCrmDirWatch();
        await ensureCrmSynced();
      }
      const effective = getEffectiveSettings();
      res.json({
        ok: true,
        crmStatus: crmReader.testConnection(),
        smtpConfigured: hasAnySmtpAvailable(effective),
        aiConfigured: effective.ai_provider !== 'none' && Boolean(effective.ai_api_key),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/settings/test-crm', requireAuth, requireAdmin, (req, res) => {
    const testPath = String(req.body?.crm_db_path || '').trim() || getCrmDbPath();
    const tester = new CRMReader(testPath);
    res.json(tester.testConnection());
  });

  app.post('/api/settings/test-llm', requireAuth, requireAdmin, async (req, res) => {
    try {
      const current = getEffectiveSettings();
      const body = req.body || {};
      const merged = {
        ...current,
        ...body,
        ai_api_key:
          body.ai_api_key && !String(body.ai_api_key).includes('••••')
            ? body.ai_api_key
            : current.ai_api_key,
      };
      const result = await analyzerImpl.analyzeCustomerWithLLM(
        {
          name: 'Test Buyer',
          company: 'Test Piping LLC',
          address: 'Houston, TX, USA',
          needed_product: 'Copper US',
          notes: 'Needs US copper press fittings quote for Q3.',
        },
        merged,
        { allowFallback: false }
      );
      res.json({ ok: true, model: result.analysis_model, sample: result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/settings/test-smtp', requireAuth, requireAdmin, async (req, res) => {
    try {
      const current = getEffectiveSettings();
      const body = req.body || {};
      const merged = {
        ...current,
        ...body,
        smtp_pass:
          body.smtp_pass && !String(body.smtp_pass).includes('••••')
            ? body.smtp_pass
            : current.smtp_pass,
      };
      await mailerImpl.verifySmtpConnection(merged);

      const testTo = String(body.testTo || '').trim();
      if (testTo) {
        const result = await mailerImpl.sendOutreachEmail({
          settings: merged,
          to: testTo,
          subject: 'CardOutreach SMTP 测试邮件',
          text: `您好，这是一封来自 CardOutreach 开发信系统的测试邮件。\n发件服务器：${merged.smtp_host}\n发送时间：${new Date().toLocaleString('zh-CN')}`,
          dryRun: false,
        });
        return res.json({ ok: true, sentTest: true, messageId: result.messageId });
      }

      res.json({ ok: true, sentTest: false });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/senders/:id/test-imap', requireAuth, requireAdmin, async (req, res) => {
    try {
      const acc = store.getSenderAccount(req.params.id);
      if (!acc) return res.status(404).json({ error: '发件邮箱账号不存在' });
      const info = await imapImpl.verifyImapConnection(acc);
      res.json({ ok: true, ...info });
    } catch (err) {
      res.status(400).json({ error: `IMAP 连接失败：${err.message}` });
    }
  });

  // --- Reply Monitoring Stream (IMAP 15分钟定时扫描 + AI 意图识别) ---
  async function runReplyMonitorScan({ dryRunNotify = false } = {}) {
    const settings = getEffectiveSettings();
    const accounts = store.listSenderAccounts({ activeOnly: true }).map((a) => ({
      raw: a,
      imap: resolveImapConfig(a),
      smtp: senderAccountToSettings(a, settings),
    }));

    if (isSmtpConfigured(settings)) {
      const globalEmail = String(settings.sender_email || settings.smtp_user || '').trim().toLowerCase();
      if (!accounts.some((x) => String(x.raw.email || '').trim().toLowerCase() === globalEmail)) {
        accounts.push({
          raw: settings,
          imap: resolveImapConfig(settings),
          smtp: settings,
        });
      }
    }

    const activeImapAccounts = accounts.filter((a) => isImapConfigured(a.imap));
    const summary = {
      scannedAccounts: activeImapAccounts.length,
      fetchedMessages: 0,
      processedReplies: 0,
      humanReplies: 0,
      oooDeferred: 0,
      bounced: 0,
      errors: [],
      events: [],
    };

    for (const acc of activeImapAccounts) {
      let messages = [];
      try {
        messages = await imapImpl.fetchRecentInboxMessages(acc.raw, { lookbackDays: 14, maxMessages: 80 });
      } catch (err) {
        summary.errors.push(`${acc.imap.accountEmail || acc.imap.host}: ${err.message}`);
        continue;
      }

      const ownEmail = String(acc.imap.accountEmail || acc.imap.user || '').trim().toLowerCase();
      summary.fetchedMessages += messages.length;

      for (const msg of messages) {
        const fromLower = String(msg.fromEmail || '').trim().toLowerCase();
        if (fromLower && ownEmail && fromLower === ownEmail) continue;

        if (
          store.hasInboundEventProcessed({
            accountEmail: acc.imap.accountEmail || acc.imap.user,
            messageId: msg.messageId,
            imapUid: msg.uid,
          })
        ) {
          continue;
        }

        const matched = store.findFollowupForInbound({
          inReplyTo: msg.inReplyTo,
          references: msg.references,
          fromEmail: msg.fromEmail,
          bodyText: msg.bodyText,
          subject: msg.subject,
        });
        if (!matched) continue;

        const cls = await analyzerImpl.classifyInboundReplyWithAI(
          {
            fromEmail: msg.fromEmail,
            subject: msg.subject,
            bodyText: msg.bodyText,
            followup: matched.followup,
            aiSettings: settings,
            defaultOooDeferDays: Number(settings.ooo_defer_days) || 5,
          },
          { allowFallback: true }
        );

        let actionTaken = '记录来信（无需更改跟进状态）';
        let notifiedEmails = [];

        if (cls.intent === 'out_of_office') {
          const updated = store.applyInboundOutcome(matched.followup.id, {
            intent: 'out_of_office',
            subject: msg.subject,
            snippet: cls.summary || msg.bodyText.slice(0, 240),
            messageId: msg.messageId,
            receivedAt: msg.receivedAt,
            deferDays: cls.deferDays || Number(settings.ooo_defer_days) || 5,
          });
          summary.oooDeferred += 1;
          summary.processedReplies += 1;
          actionTaken = `识别为休假自动回复，已顺延至 ${updated?.defer_until || ''}`;
        } else if (cls.intent === 'bounce') {
          store.applyInboundOutcome(matched.followup.id, {
            intent: 'bounce',
            subject: msg.subject,
            snippet: cls.summary || msg.bodyText.slice(0, 240),
            messageId: msg.messageId,
            receivedAt: msg.receivedAt,
            bounceReason: cls.bounceReason || msg.subject,
          });
          summary.bounced += 1;
          summary.processedReplies += 1;
          actionTaken = '识别为系统退信，已标记为「退信」并停止自动跟进';
        } else if (cls.intent === 'human_reply') {
          store.applyInboundOutcome(matched.followup.id, {
            intent: 'human_reply',
            subject: msg.subject,
            snippet: cls.summary || msg.bodyText.slice(0, 300),
            messageId: msg.messageId,
            receivedAt: msg.receivedAt,
          });
          summary.humanReplies += 1;
          summary.processedReplies += 1;
          actionTaken = '识别为客户真人回复，已更新状态为「已回复」';

          // Notify designated sales personnel via email
          let notifyTargets = normalizeEmailList(settings.reply_notify_emails);
          if (!notifyTargets.length) {
            notifyTargets = normalizeEmailList([
              matched.followup.sender_email,
              acc.smtp.sender_email || acc.smtp.smtp_user,
              ...store.getDefaultAutoCcEmails(),
            ]);
          }
          if (notifyTargets.length) {
            const notifySubject = `[CardOutreach 客户已回复] ${matched.followup.customer_company || matched.followup.customer_name || matched.followup.customer_email}`;
            const notifyBody = [
              `客户回复提醒（系统已自动停止后续跟进邮件）：`,
              ``,
              `• 客户姓名：${matched.followup.customer_name || '未命名'}`,
              `• 客户公司：${matched.followup.customer_company || '未填写'}`,
              `• 客户邮箱：${matched.followup.customer_email}`,
              `• 原开发信主题：${matched.followup.original_subject}`,
              `• 来信主题：${msg.subject || '(无主题)'}`,
              `• 回复时间：${msg.receivedAt || new Date().toLocaleString('zh-CN')}`,
              `• AI 摘要：${cls.summary || cls.reason || ''}`,
              ``,
              `来信内容节选：`,
              `${String(msg.bodyText || '').slice(0, 1000)}`,
            ].join('\n');

            for (const target of notifyTargets) {
              try {
                await mailerImpl.sendOutreachEmail({
                  settings: acc.smtp,
                  to: target,
                  subject: notifySubject,
                  text: notifyBody,
                  dryRun: Boolean(dryRunNotify),
                });
                notifiedEmails.push(target);
              } catch (notifyErr) {
                summary.errors.push(`通知销售 ${target} 失败: ${notifyErr.message}`);
              }
            }
            if (notifiedEmails.length) {
              actionTaken += `并已通知销售 (${notifiedEmails.join(', ')})`;
            }
          }
        }

        const evt = store.recordInboundEvent({
          followup_id: matched.followup.id,
          customer_id: matched.followup.customer_id,
          account_email: acc.imap.accountEmail || acc.imap.user,
          imap_uid: msg.uid,
          message_id: msg.messageId,
          in_reply_to: msg.inReplyTo,
          from_email: msg.fromEmail,
          subject: msg.subject,
          body_snippet: String(msg.bodyText || '').slice(0, 500),
          received_at: msg.receivedAt,
          intent: cls.intent,
          confidence: cls.confidence,
          ai_reason: cls.reason,
          action_taken: actionTaken,
          notified_emails: notifiedEmails.join(', '),
        });
        summary.events.push(evt);
      }
    }

    const scanTime = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const scanText = `扫描 ${summary.scannedAccounts} 个邮箱，读取 ${summary.fetchedMessages} 封，处理 ${summary.processedReplies} 条匹配反馈（真人回复 ${summary.humanReplies} / 休假顺延 ${summary.oooDeferred} / 退信 ${summary.bounced}）`;
    store.saveSettings({ imap_last_scan_at: scanTime, imap_last_scan_summary: scanText });

    if (summary.processedReplies > 0) {
      broadcastSse('followup_updated', {
        type: 'imap_scan',
        ...summary,
        stats: store.getFollowupStats(),
      });
    }

    return {
      ...summary,
      scanTime,
      scanSummary: scanText,
    };
  }

  // --- Follow-up Tracking & Scheduled Threaded Replies (定时跟踪回复) ---
  async function buildFollowupMessage(followup, settings, { useAi = false } = {}) {
    const activeSteps = store.listFollowupSteps({ activeOnly: true });
    const step = activeSteps[Number(followup.current_round || 0)] || activeSteps[activeSteps.length - 1];
    if (!step) throw new Error('暂无可用的跟进回复模板轮次');

    let customer = null;
    try {
      customer = mergeCustomerWithAnalysis(crmReader.getCustomer(followup.customer_id));
    } catch {
      // ignore if CRM unavailable
    }
    if (!customer) {
      customer = {
        id: followup.customer_id,
        name: followup.customer_name,
        company: followup.customer_company,
        email: followup.customer_email,
      };
    }

    const resolvedMailer = resolveEffectiveMailerConfig({
      explicitSenderId: followup.sender_account_id || null,
      analyzedCustomer: customer,
      settings,
    });

    const roundNum = Number(followup.current_round || 0) + 1;
    let bodyCore = '';
    let aiModelUsed = '';

    if (useAi && followup.original_body) {
      const aiRes = await analyzerImpl.generateFollowupWithAI({
        customer,
        followup,
        roundNum,
        step,
        senderProfile: resolvedMailer.smtpSettings,
        aiSettings: settings,
        allowFallback: true,
      });
      if (aiRes?.body) {
        bodyCore = aiRes.body;
        aiModelUsed = aiRes.modelUsed || '';
      }
    }

    const rendered = renderTemplate(
      { subject_template: followup.original_subject, body_template: step.body_template },
      customer,
      resolvedMailer.smtpSettings
    );
    if (!bodyCore) {
      bodyCore = rendered.body;
    }

    const origSubj = String(followup.original_subject || '').trim() || 'Following up';
    const replySubject = /^re:/i.test(origSubj) ? origSubj : `${step.subject_prefix || 'Re: '}${origSubj}`;

    let replyBody = bodyCore;
    if (step.include_quote && followup.original_body) {
      const quoted = String(followup.original_body)
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      replyBody = `${replyBody}\n\n--------------------------------------------------\nOn ${followup.original_sent_at || ''}, ${followup.sender_name || 'Sales'} <${followup.sender_email || ''}> wrote:\nSubject: ${origSubj}\n\n${quoted}`;
    }

    return {
      step,
      customer,
      resolvedMailer,
      subject: replySubject,
      body: replyBody,
      aiGenerated: Boolean(aiModelUsed),
      aiModelUsed,
    };
  }

  async function executeFollowupSend(
    followup,
    { dryRun = false, overrideSubject, overrideBody, cc, useAi = false, sentBy = '自动定时跟进' } = {}
  ) {
    const settings = getEffectiveSettings();
    const shouldUseAi = useAi || (overrideBody === undefined && settings.followup_use_ai !== 'false');
    const built = await buildFollowupMessage(followup, settings, { useAi: shouldUseAi });
    const subject = String(overrideSubject ?? built.subject).trim();
    const body = String(overrideBody ?? built.body).trim();
    // Explicitly carry root original Message-ID into In-Reply-To / References Custom Headers
    const inReplyTo = followup.root_message_id || followup.last_message_id || '';
    const refParts = [
      ...new Set(
        [followup.root_message_id, ...String(followup.references_header || '').split(/\s+/), followup.last_message_id]
          .map((x) => String(x || '').trim())
          .filter(Boolean)
      ),
    ];
    const references = refParts.join(' ');
    const ccList = normalizeEmailList(cc !== undefined ? cc : store.getDefaultAutoCcEmails()).filter(
      (e) => e.toLowerCase() !== String(followup.customer_email || '').trim().toLowerCase()
    );

    let result;
    let logStatus = 'sent';
    let errorMsg = '';
    let messageId = '';

    try {
      result = await mailerImpl.sendOutreachEmail({
        settings: built.resolvedMailer.smtpSettings,
        to: followup.customer_email,
        cc: ccList,
        subject,
        text: body,
        inReplyTo,
        references,
        dryRun: Boolean(dryRun),
      });
      logStatus = result.status;
      messageId = result.messageId || '';
    } catch (err) {
      logStatus = 'failed';
      errorMsg = err.message;
    }

    const usedSenderEmail =
      built.resolvedMailer.senderAccount?.email ||
      followup.sender_email ||
      built.resolvedMailer.smtpSettings.sender_email ||
      built.resolvedMailer.smtpSettings.smtp_user ||
      '';
    const usedSenderName = built.resolvedMailer.senderAccount?.name || followup.sender_name || '全局默认 SMTP';
    const roundNum = Number(followup.current_round || 0) + 1;

    const log = store.logSend({
      batch_id: '',
      customer_id: followup.customer_id,
      customer_name: followup.customer_name,
      customer_company: followup.customer_company,
      customer_email: followup.customer_email,
      contact_type: built.customer.contact_type || '',
      needed_product: built.customer.needed_product || built.customer.inferred_products || '',
      template_id: followup.template_id || null,
      template_name: `第 ${roundNum} 次跟踪回复${built.aiGenerated ? ' (AI生成)' : ''} (${built.step.name || ''})`,
      match_reason: `原邮件跟踪回复 (Round ${roundNum})`,
      subject,
      body,
      attachments: [],
      status: logStatus,
      error_message: errorMsg,
      message_id: messageId,
      sender_account_id: built.resolvedMailer.senderAccount?.id || followup.sender_account_id || null,
      sender_account_name: usedSenderName,
      sender_email: usedSenderEmail,
      sent_by: sentBy,
      followup_round: roundNum,
      in_reply_to: inReplyTo,
      cc_emails: ccList.join(', '),
    });

    if (logStatus === 'failed') {
      store.recordFollowupError(followup.id, errorMsg);
      throw new Error(errorMsg);
    }

    const updatedFollowup = store.advanceFollowupAfterSend(followup.id, log);
    return { log, followup: updatedFollowup };
  }

  async function runDueFollowups({ dryRun = false, useAi = true, sentBy = '自动定时跟进' } = {}) {
    const due = store.listDueFollowups();
    const results = [];
    let sent = 0;
    let failed = 0;
    for (const f of due) {
      try {
        const res = await executeFollowupSend(f, { dryRun, useAi, sentBy });
        sent += 1;
        results.push({ id: f.id, customer_name: f.customer_name, status: res.log.status, round: res.log.followup_round });
      } catch (err) {
        failed += 1;
        results.push({ id: f.id, customer_name: f.customer_name, status: 'failed', error: err.message });
      }
    }
    if (sent > 0) {
      broadcastSse('followup_updated', { type: 'auto_followup', sent, stats: store.getFollowupStats() });
    }
    return { totalDue: due.length, sent, failed, results };
  }

  app.get('/api/followups', requireAuth, (req, res) => {
    const { status = '', q = '', dueOnly = '' } = req.query;
    const settings = getEffectiveSettings();
    res.json({
      followups: store.listFollowups({
        status,
        q,
        dueOnly: dueOnly === 'true' || dueOnly === '1',
      }),
      steps: store.listFollowupSteps(),
      stats: store.getFollowupStats(),
      inboundEvents: store.listInboundEvents(50),
      config: {
        followup_auto_enroll: settings.followup_auto_enroll !== 'false',
        followup_auto_send: settings.followup_auto_send === 'true',
        followup_use_ai: settings.followup_use_ai !== 'false',
        followup_work_hours_only: settings.followup_work_hours_only !== 'false',
        followup_work_start_hour: Number(settings.followup_work_start_hour) || 9,
        followup_work_end_hour: Number(settings.followup_work_end_hour) || 18,
        imap_monitor_enabled: settings.imap_monitor_enabled !== 'false',
        ooo_defer_days: Number(settings.ooo_defer_days) || 5,
        reply_notify_emails: settings.reply_notify_emails || '',
        imap_last_scan_at: settings.imap_last_scan_at || '',
        imap_last_scan_summary: settings.imap_last_scan_summary || '',
      },
    });
  });

  app.put('/api/followups/steps', requireAuth, requireAdmin, (req, res) => {
    try {
      const {
        steps,
        followup_auto_enroll,
        followup_auto_send,
        followup_use_ai,
        followup_work_hours_only,
        followup_work_start_hour,
        followup_work_end_hour,
        imap_monitor_enabled,
        ooo_defer_days,
        reply_notify_emails,
      } = req.body || {};
      if (steps) {
        store.saveFollowupSteps(steps);
      }
      const settingsToSave = {};
      if (followup_auto_enroll !== undefined) settingsToSave.followup_auto_enroll = followup_auto_enroll ? 'true' : 'false';
      if (followup_auto_send !== undefined) settingsToSave.followup_auto_send = followup_auto_send ? 'true' : 'false';
      if (followup_use_ai !== undefined) settingsToSave.followup_use_ai = followup_use_ai ? 'true' : 'false';
      if (followup_work_hours_only !== undefined) {
        settingsToSave.followup_work_hours_only = followup_work_hours_only ? 'true' : 'false';
      }
      if (followup_work_start_hour !== undefined) {
        settingsToSave.followup_work_start_hour = String(Math.max(0, Math.min(23, Number(followup_work_start_hour) || 9)));
      }
      if (followup_work_end_hour !== undefined) {
        settingsToSave.followup_work_end_hour = String(Math.max(1, Math.min(24, Number(followup_work_end_hour) || 18)));
      }
      if (imap_monitor_enabled !== undefined) {
        settingsToSave.imap_monitor_enabled = imap_monitor_enabled ? 'true' : 'false';
      }
      if (ooo_defer_days !== undefined) {
        settingsToSave.ooo_defer_days = String(Math.max(1, Number(ooo_defer_days) || 5));
      }
      if (reply_notify_emails !== undefined) {
        settingsToSave.reply_notify_emails = String(reply_notify_emails || '').trim();
      }
      if (Object.keys(settingsToSave).length) {
        store.saveSettings(settingsToSave);
      }
      const effective = getEffectiveSettings();
      res.json({
        ok: true,
        steps: store.listFollowupSteps(),
        config: {
          followup_auto_enroll: effective.followup_auto_enroll !== 'false',
          followup_auto_send: effective.followup_auto_send === 'true',
          followup_use_ai: effective.followup_use_ai !== 'false',
          followup_work_hours_only: effective.followup_work_hours_only !== 'false',
          followup_work_start_hour: Number(effective.followup_work_start_hour) || 9,
          followup_work_end_hour: Number(effective.followup_work_end_hour) || 18,
          imap_monitor_enabled: effective.imap_monitor_enabled !== 'false',
          ooo_defer_days: Number(effective.ooo_defer_days) || 5,
          reply_notify_emails: effective.reply_notify_emails || '',
        },
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/followups/scan-replies', requireAuth, async (req, res) => {
    try {
      const result = await runReplyMonitorScan({ dryRunNotify: Boolean(req.body?.dryRunNotify) });
      res.json({
        ok: true,
        ...result,
        stats: store.getFollowupStats(),
        followups: store.listFollowups(),
        inboundEvents: store.listInboundEvents(50),
      });
    } catch (err) {
      res.status(500).json({ error: `IMAP 扫描异常: ${err.message}` });
    }
  });

  app.post('/api/followups/enroll', requireAuth, (req, res) => {
    try {
      const { customerId, intervalDays = null } = req.body || {};
      const logs = store.listSendLogs({ customer_id: Number(customerId), limit: 20 });
      const latest = logs.find((l) => l.status === 'sent' || l.status === 'simulated');
      if (!latest) return res.status(400).json({ error: '该客户暂无已发送的邮件记录，请先发送首次开发信' });
      const item = store.enrollFollowupFromLog(latest, {
        intervalDays: intervalDays ? Number(intervalDays) : null,
      });
      res.json({ ok: true, item, stats: store.getFollowupStats() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/followups/:id', requireAuth, (req, res) => {
    try {
      const item = store.updateFollowup(req.params.id, req.body || {});
      if (!item) return res.status(404).json({ error: '跟进记录不存在' });
      res.json({ ok: true, item, stats: store.getFollowupStats() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/followups/:id/preview', requireAuth, async (req, res) => {
    try {
      const f = store.getFollowup(req.params.id);
      if (!f) return res.status(404).json({ error: '跟进记录不存在' });
      const useAi = req.query.useAi === 'true' || req.query.useAi === '1';
      const built = await buildFollowupMessage(f, getEffectiveSettings(), { useAi });
      res.json({
        followup: f,
        step: built.step,
        subject: built.subject,
        body: built.body,
        aiGenerated: built.aiGenerated,
        aiModelUsed: built.aiModelUsed,
        sender: built.resolvedMailer.senderAccount ? sanitizeSenderAccount(built.resolvedMailer.senderAccount) : null,
        inReplyTo: f.root_message_id || f.last_message_id || '',
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/followups/:id/send-now', requireAuth, async (req, res) => {
    try {
      const f = store.getFollowup(req.params.id);
      if (!f) return res.status(404).json({ error: '跟进记录不存在' });
      const { dryRun = false, subject, body, cc } = req.body || {};
      const out = await executeFollowupSend(f, {
        dryRun: Boolean(dryRun),
        overrideSubject: subject,
        overrideBody: body,
        cc,
        sentBy: req.user.name || req.user.email,
      });
      res.json({ ok: true, ...out, stats: store.getFollowupStats() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // --- CC Contacts CRUD (可选抄送对象列表) ---
  app.get('/api/cc-contacts', requireAuth, (_req, res) => {
    res.json({ ccContacts: store.listCcContacts() });
  });

  app.post('/api/cc-contacts', requireAuth, (req, res) => {
    try {
      const item = store.addCcContact(req.body || {});
      res.status(201).json({ item, ccContacts: store.listCcContacts() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/cc-contacts/:id', requireAuth, (req, res) => {
    try {
      const item = store.updateCcContact(req.params.id, req.body || {});
      if (!item) return res.status(404).json({ error: '抄送对象不存在' });
      res.json({ item, ccContacts: store.listCcContacts() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/cc-contacts/:id', requireAuth, (req, res) => {
    const ok = store.deleteCcContact(req.params.id);
    if (!ok) return res.status(404).json({ error: '抄送对象不存在' });
    res.json({ ok: true, ccContacts: store.listCcContacts() });
  });

  app.post('/api/followups/run-due', requireAuth, async (req, res) => {
    try {
      const { dryRun = false } = req.body || {};
      const summary = await runDueFollowups({
        dryRun: Boolean(dryRun),
        sentBy: req.user.name || req.user.email,
      });
      res.json({ ok: true, ...summary, stats: store.getFollowupStats() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --- Holiday & Exhibition/Visit Mass Broadcast (All Customers Grouped by Country / Region) ---
  function buildHolidayOverviewPayload(campaignType = 'holiday') {
    const kind = campaignType === 'event' ? 'event' : 'holiday';
    const rawCustomers = crmReader.listCustomers({ limit: 5000 });
    const analyzedRows = analysisStore.listCustomers({ limit: 5000 });
    const analysisMap = new Map(analyzedRows.map((a) => [Number(a.customer_id), a]));
    const overridesMap = store.getCountryOverridesMap();
    const recentHolidayMap = store.getRecentHolidaySendsMap(30, kind);
    const lastSentMap = store.getLastSentMap();
    const socialMap = store.listAllSocialLinksMap();

    const summaryMap = new Map();
    const regionCounts = new Map(REGION_CATALOG.map((r) => [r.code, { ...r, count: 0, emailCount: 0 }]));

    const customers = rawCustomers.map((raw) => {
      const analysis = analysisMap.get(Number(raw.id)) || null;
      const merged = mergeCustomerWithAnalysis(raw);
      const override = overridesMap.get(Number(raw.id)) || null;
      const countryInfo = inferCustomerCountry(merged, analysis, override);
      const email = String(merged.email || '').trim();
      const hasEmail = Boolean(email && email.includes('@'));
      const recentSends = recentHolidayMap.get(Number(raw.id)) || [];
      const lastOutreach = lastSentMap.get(Number(raw.id)) || null;
      const savedLinks = socialMap.get(Number(raw.id)) || [];

      if (!summaryMap.has(countryInfo.country_code)) {
        summaryMap.set(countryInfo.country_code, {
          code: countryInfo.country_code,
          name: countryInfo.country_name,
          en: countryInfo.country_en,
          flag: countryInfo.flag,
          holidayGroup: countryInfo.holiday_group,
          regionGroup: countryInfo.region_group || 'OTHER',
          count: 0,
          emailCount: 0,
        });
      }
      const bucket = summaryMap.get(countryInfo.country_code);
      bucket.count += 1;
      if (hasEmail) bucket.emailCount += 1;

      const regBucket = regionCounts.get(countryInfo.region_group || 'OTHER');
      if (regBucket) {
        regBucket.count += 1;
        if (hasEmail) regBucket.emailCount += 1;
      }

      return {
        id: merged.id,
        name: merged.name || '',
        company: merged.company || '',
        title: merged.title || '',
        email,
        phone: merged.phone || '',
        address: merged.address || '',
        website: merged.website || '',
        website_domain: extractWebsiteDomain(merged.website || ''),
        created_by: merged.created_by || '',
        created_at: merged.created_at || '',
        whatsapp: merged.whatsapp || '',
        telegram_username: merged.telegram_username || '',
        social_media: merged.social_media || '',
        contact_type: merged.contact_type || '',
        needed_product: merged.needed_product || '',
        tags: merged.tags || '',
        notes: merged.notes || '',
        market_region: analysis?.market_region || '',
        country_code: countryInfo.country_code,
        country_name: countryInfo.country_name,
        country_en: countryInfo.country_en,
        flag: countryInfo.flag,
        holiday_group: countryInfo.holiday_group,
        region_group: countryInfo.region_group || 'OTHER',
        country_source: countryInfo.source,
        country_reason: countryInfo.reason,
        has_email: hasEmail,
        direct_social: extractDirectSocialContacts(merged, savedLinks),
        social_search_links: buildSocialSearchLinks(merged),
        recent_holiday_sends: recentSends.slice(0, 5),
        last_outreach_at: lastOutreach?.created_at || '',
      };
    });

    const countrySummary = Array.from(summaryMap.values()).sort((a, b) => {
      if (a.code === 'UNKNOWN' && b.code !== 'UNKNOWN') return 1;
      if (b.code === 'UNKNOWN' && a.code !== 'UNKNOWN') return -1;
      return b.count - a.count;
    });

    const allTemplates = store.listTemplates({ activeOnly: false });
    const holidayTemplates = allTemplates.filter((t) => String(t.template_type || 'outreach') === 'holiday');
    const eventTemplates = allTemplates.filter((t) => String(t.template_type || 'outreach') === 'event');

    return {
      campaignType: kind,
      totalCustomers: customers.length,
      emailCustomers: customers.filter((c) => c.has_email).length,
      classifiedCustomers: customers.filter((c) => c.country_code !== 'UNKNOWN').length,
      regionSummary: Array.from(regionCounts.values()),
      regionCatalog: REGION_CATALOG,
      countrySummary,
      countryCatalog: COUNTRY_CATALOG,
      facets: buildUnifiedCustomerFacets(rawCustomers),
      templates: kind === 'event' ? eventTemplates : holidayTemplates,
      holidayTemplates,
      eventTemplates,
      customers,
    };
  }

  app.get('/api/holiday/overview', requireAuth, async (req, res) => {
    try {
      await ensureCrmSynced();
      const kind = req.query?.type === 'event' ? 'event' : 'holiday';
      res.json(buildHolidayOverviewPayload(kind));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/campaign/overview', requireAuth, async (req, res) => {
    try {
      await ensureCrmSynced();
      const kind = req.query?.type === 'event' ? 'event' : 'holiday';
      res.json(buildHolidayOverviewPayload(kind));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.put('/api/holiday/customer-country', requireAuth, (req, res) => {
    try {
      const { customerId, country_code = '', campaignType = 'holiday' } = req.body || {};
      const cid = Number(customerId);
      if (!cid) return res.status(400).json({ error: '无效的客户 ID' });
      const cleanCode = String(country_code || '').trim().toUpperCase();
      if (!cleanCode || cleanCode === 'AUTO') {
        store.clearCustomerCountryOverride(cid);
      } else {
        const meta = getCountryMeta(cleanCode);
        store.setCustomerCountryOverride(cid, {
          country_code: meta.code,
          country_name: meta.name,
          source: 'manual',
        });
      }
      res.json({ ok: true, ...buildHolidayOverviewPayload(campaignType) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/holiday/customers/country-batch', requireAuth, (req, res) => {
    try {
      const { customerIds = [], country_code = '', campaignType = 'holiday' } = req.body || {};
      const cleanIds = Array.isArray(customerIds)
        ? customerIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)
        : [];
      if (!cleanIds.length) return res.status(400).json({ error: '请先勾选客户' });
      const cleanCode = String(country_code || '').trim().toUpperCase();
      const meta = cleanCode && cleanCode !== 'AUTO' ? getCountryMeta(cleanCode) : null;
      for (const cid of cleanIds) {
        if (!meta) store.clearCustomerCountryOverride(cid);
        else {
          store.setCustomerCountryOverride(cid, {
            country_code: meta.code,
            country_name: meta.name,
            source: 'manual',
          });
        }
      }
      res.json({ ok: true, updated: cleanIds.length, ...buildHolidayOverviewPayload(campaignType) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/holiday/detect-ai', requireAuth, async (req, res) => {
    try {
      await ensureCrmSynced();
      const { onlyUnknown = true, campaignType = 'holiday' } = req.body || {};
      const settings = getEffectiveSettings();
      const overview = buildHolidayOverviewPayload(campaignType);
      const targets = overview.customers.filter((c) => (onlyUnknown ? c.country_code === 'UNKNOWN' : true));
      let aiUpdated = 0;
      const aiConfigured = settings.ai_provider !== 'none' && Boolean(settings.ai_api_key);

      if (aiConfigured && targets.length) {
        const validCodes = COUNTRY_CATALOG.map((c) => `${c.code} (${c.name})`).join(', ');
        const chunkSize = 30;
        for (let i = 0; i < targets.length; i += chunkSize) {
          const chunk = targets.slice(i, i + chunkSize);
          const prompt = `Identify the country (ISO 2-letter code from this allowed list: ${validCodes}) for each business contact below using company name, address, phone prefix, email domain, website, or notes.
Return STRICT JSON: {"results":[{"id":123,"country_code":"US"}]}. Use "UNKNOWN" if truly impossible to tell.
Contacts:
${JSON.stringify(
  chunk.map((c) => ({
    id: c.id,
    name: c.name,
    company: c.company,
    address: c.address,
    phone: c.phone,
    email: c.email,
    website: c.website,
    notes: String(c.notes || '').slice(0, 200),
  }))
)}`;
          const { parsed } = await callLlmJson(prompt, settings, { temperature: 0.1 });
          const list = Array.isArray(parsed?.results) ? parsed.results : [];
          for (const row of list) {
            const cid = Number(row?.id);
            const code = String(row?.country_code || '').trim().toUpperCase();
            if (cid && code && code !== 'UNKNOWN') {
              const meta = getCountryMeta(code);
              store.setCustomerCountryOverride(cid, {
                country_code: meta.code,
                country_name: meta.name,
                source: 'ai',
              });
              aiUpdated += 1;
            }
          }
        }
      }

      res.json({
        ok: true,
        aiUsed: aiConfigured,
        aiUpdated,
        ...buildHolidayOverviewPayload(campaignType),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  async function handleCampaignBroadcastSend(req, res, forcedType = null) {
    try {
      const {
        customerIds = [],
        templateId,
        campaignType: bodyCampaignType,
        senderId = 'auto',
        cc,
        attachmentIds = null,
        subjectOverride = '',
        bodyOverride = '',
        htmlOverride,
        skipRecentDays = 0,
        dryRun = false,
        delayMs = null,
        sync = false,
      } = req.body || {};

      const tpl = store.getTemplate(templateId);
      if (!tpl) {
        return res.status(400).json({ error: '请选择有效的模板' });
      }
      const kind =
        forcedType ||
        (bodyCampaignType === 'event' || tpl.template_type === 'event' ? 'event' : 'holiday');
      const kindLabel = kind === 'event' ? '展会与拜访邀请' : '节假日群发';

      const cleanIds = Array.isArray(customerIds)
        ? [...new Set(customerIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0))]
        : [];
      const customers = crmReader.getCustomersByIds(cleanIds);
      if (!customers.length) {
        return res.status(400).json({ error: `请至少选择一位需要发送${kindLabel}邮件的客户` });
      }

      const settings = getEffectiveSettings();
      if (!dryRun && !hasAnySmtpAvailable(settings)) {
        return res.status(400).json({
          error: '尚未配置任何可用发件邮箱。请先配置 SMTP 或勾选「模拟群发测试」。',
        });
      }

      const effectiveTpl = {
        ...tpl,
        subject_template: String(subjectOverride || '').trim() || tpl.subject_template,
        body_template: String(bodyOverride || '').trim() || tpl.body_template,
        html_template: htmlOverride !== undefined && htmlOverride !== null ? String(htmlOverride) : tpl.html_template || '',
      };

      const overridesMap = store.getCountryOverridesMap();
      const recentDaysNum = Math.max(0, Number(skipRecentDays) || 0);
      const recentHolidayMap = recentDaysNum > 0 ? store.getRecentHolidaySendsMap(recentDaysNum, kind) : new Map();

      const batchId = `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const explicitSenderId = senderId && senderId !== 'auto' ? Number(senderId) : null;
      const effectiveDelay =
        delayMs !== null && delayMs !== undefined
          ? Math.max(0, Number(delayMs))
          : dryRun
            ? 40
            : Math.max(0, Number(settings.send_delay_ms || 1500));

      const job = {
        batchId,
        kind,
        templateName: effectiveTpl.name,
        status: 'running',
        paused: false,
        canceled: false,
        dryRun: Boolean(dryRun),
        total: customers.length,
        processed: 0,
        sent: 0,
        simulated: 0,
        failed: 0,
        skipped: 0,
        results: [],
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      batchJobs.set(batchId, job);

      const runCampaignBatch = async () => {
        for (let i = 0; i < customers.length; i++) {
          while (job.paused && !job.canceled) {
            job.status = 'paused';
            await sleep(250);
          }
          if (job.canceled) {
            job.status = 'canceled';
            break;
          }
          job.status = 'running';

          const rawCustomer = customers[i];
          const analysis = analysisStore.getCustomer(rawCustomer.id) || null;
          const customer = mergeCustomerWithAnalysis(rawCustomer);
          const override = overridesMap.get(Number(rawCustomer.id)) || null;
          const countryInfo = inferCustomerCountry(customer, analysis, override);
          customer.country_code = countryInfo.country_code;
          customer.country_name = countryInfo.country_name;

          const email = String(customer.email || '').trim();
          if (!email || !email.includes('@')) {
            job.processed += 1;
            job.skipped += 1;
            job.results.push({
              customer_id: customer.id,
              name: customer.name,
              country: countryInfo.country_name,
              status: 'skipped',
              reason: '缺少有效邮箱',
            });
            continue;
          }

          if (recentDaysNum > 0) {
            const recentForCust = recentHolidayMap.get(Number(customer.id)) || [];
            const alreadySameTpl = recentForCust.find((r) => Number(r.template_id) === Number(tpl.id));
            if (alreadySameTpl) {
              job.processed += 1;
              job.skipped += 1;
              job.results.push({
                customer_id: customer.id,
                name: customer.name,
                country: countryInfo.country_name,
                status: 'skipped',
                reason: `近${recentDaysNum}天已发送过同模板 (${alreadySameTpl.created_at})`,
              });
              continue;
            }
          }

          const resolvedMailer = resolveEffectiveMailerConfig({
            explicitSenderId,
            analyzedCustomer: analysis,
            template: effectiveTpl,
            settings,
          });

          const rendered = renderTemplate(effectiveTpl, customer, resolvedMailer.smtpSettings, { includeIps: false });
          const attachments = resolveAttachments(effectiveTpl, attachmentIds);
          const outgoing = prepareOutgoingEmailPayload({
            rendered,
            finalBody: rendered.body,
            templateAttachments: attachments,
            senderSignature: resolvedMailer.smtpSettings.signature || '',
          });

          const ccList = normalizeEmailList(cc !== undefined ? cc : store.getDefaultAutoCcEmails()).filter(
            (e) => e.toLowerCase() !== email.toLowerCase()
          );

          let logStatus = 'sent';
          let errorMsg = '';
          let messageId = '';

          try {
            const sendRes = await mailerImpl.sendOutreachEmail({
              settings: resolvedMailer.smtpSettings,
              to: email,
              cc: ccList,
              subject: rendered.subject,
              text: rendered.body,
              html: outgoing.html,
              attachments,
              inlineAttachments: outgoing.inlineAttachments,
              dryRun: Boolean(dryRun),
            });
            logStatus = sendRes.status;
            messageId = sendRes.messageId || '';
            if (logStatus === 'simulated') job.simulated += 1;
            else job.sent += 1;
          } catch (err) {
            logStatus = 'failed';
            errorMsg = err.message;
            job.failed += 1;
          }

          const usedSenderEmail =
            resolvedMailer.senderAccount?.email ||
            resolvedMailer.smtpSettings.sender_email ||
            resolvedMailer.smtpSettings.smtp_user ||
            '';
          const usedSenderName = resolvedMailer.senderAccount?.name || '全局默认 SMTP';

          const log = store.logSend({
            batch_id: batchId,
            customer_id: customer.id,
            customer_name: customer.name,
            customer_company: customer.company,
            customer_email: email,
            contact_type: customer.contact_type,
            needed_product: customer.needed_product || customer.inferred_products || '',
            template_id: tpl.id,
            template_name: effectiveTpl.name,
            match_reason: `${kindLabel} · ${countryInfo.flag} ${countryInfo.country_name}`,
            subject: rendered.subject,
            body: rendered.body,
            attachments: attachments.map((a) => ({ id: a.id, name: a.original_name })),
            status: logStatus,
            error_message: errorMsg,
            message_id: messageId,
            sender_account_id: resolvedMailer.senderAccount?.id || null,
            sender_account_name: usedSenderName,
            sender_email: usedSenderEmail,
            sent_by: req.user.name || req.user.email,
            cc_emails: ccList.join(', '),
          });

          job.processed += 1;
          job.results.push({
            customer_id: customer.id,
            name: customer.name,
            country: `${countryInfo.flag} ${countryInfo.country_name}`,
            email,
            template_name: effectiveTpl.name,
            sender_email: usedSenderEmail,
            status: logStatus,
            error: errorMsg,
            log_id: log.id,
          });

          if (i < customers.length - 1 && effectiveDelay > 0) {
            await sleep(effectiveDelay);
          }
        }

        if (!job.canceled) {
          job.status = 'completed';
        }
        job.finishedAt = new Date().toISOString();
      };

      if (sync) {
        await runCampaignBatch();
        return res.json(job);
      }

      runCampaignBatch().catch((err) => {
        job.status = 'error';
        job.error = err.message;
        job.finishedAt = new Date().toISOString();
      });

      res.status(202).json(job);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  app.post('/api/holiday/send', requireAuth, (req, res) => handleCampaignBroadcastSend(req, res, 'holiday'));
  app.post('/api/campaign/send', requireAuth, (req, res) => handleCampaignBroadcastSend(req, res, null));

  // --- Social Media Discovery & Quick-Connect APIs ---
  function buildCustomerSocialPayload(customer) {
    const savedLinks = store.listCustomerSocialLinks(customer.id);
    const analysis = analysisStore.getCustomer(customer.id) || null;
    const override = store.getCountryOverridesMap().get(Number(customer.id)) || null;
    const countryInfo = inferCustomerCountry(customer, analysis, override);
    return {
      customer: {
        ...customer,
        country_code: countryInfo.country_code,
        country_name: countryInfo.country_name,
        flag: countryInfo.flag,
      },
      savedLinks,
      directContacts: extractDirectSocialContacts(customer, savedLinks),
      searchLinks: buildSocialSearchLinks(customer),
    };
  }

  app.get('/api/customers/:id/social', requireAuth, (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      res.json(buildCustomerSocialPayload(customer));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/customers/:id/social/discover', requireAuth, async (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      const found = await discoverSocialAccountsForCustomer(customer);
      const base = buildCustomerSocialPayload(customer);
      res.json({
        ...base,
        candidates: found.candidates,
        notes: found.notes,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/customers/:id/social/save', requireAuth, (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      const rawUrl = String(req.body?.url || '').trim();
      if (!rawUrl) return res.status(400).json({ error: '请输入社交媒体链接地址' });
      const cleanUrl = normalizeUrl(rawUrl);
      const detected = classifySocialUrl(cleanUrl);
      const platform = String(req.body?.platform || detected?.platform || 'social').trim();
      const label = String(req.body?.label || detected?.label || '已确认社媒账号').trim();
      const source = String(req.body?.source || 'manual').trim();
      store.saveCustomerSocialLink(customer.id, { platform, url: cleanUrl, label, source });
      res.json({ ok: true, ...buildCustomerSocialPayload(customer) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/customers/:id/social/:linkId', requireAuth, (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      const ok = store.deleteCustomerSocialLink(req.params.linkId, customer.id);
      if (!ok) return res.status(404).json({ error: '记录不存在' });
      res.json({ ok: true, ...buildCustomerSocialPayload(customer) });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // --- Company Map & Address Geolocation APIs ---
  app.get('/api/map/customers', requireAuth, async (req, res) => {
    try {
      await ensureCrmSynced();
      const { q = '', country = '', market_region = '', intent_level = '', precision = '' } = req.query;
      const rawCustomers = crmReader.listCustomers({ limit: 5000 });
      const analyzedRows = analysisStore.listCustomers({ limit: 5000 });
      const analysisMap = new Map(analyzedRows.map((a) => [Number(a.customer_id), a]));
      const overridesMap = store.getCountryOverridesMap();
      const socialMap = store.listAllSocialLinksMap();
      const geoMap = store.listCustomerGeosMap();

      const allItems = rawCustomers.map((c) => {
        const analysis = analysisMap.get(Number(c.id)) || null;
        const merged = analysis ? { ...c, ...analysis } : c;
        const override = overridesMap.get(Number(c.id)) || null;
        const countryInfo = inferCustomerCountry(merged, analysis, override);
        const geo = buildCustomerGeoView(c, countryInfo, geoMap.get(Number(c.id)) || null);
        const savedLinks = socialMap.get(Number(c.id)) || [];
        return {
          id: c.id,
          name: c.name || '',
          company: c.company || '',
          title: c.title || '',
          email: c.email || '',
          phone: c.phone || '',
          website: c.website || '',
          website_domain: extractWebsiteDomain(c.website || ''),
          address: c.address || '',
          needed_product: c.needed_product || '',
          contact_type: c.contact_type || '',
          created_by: c.created_by || '',
          created_at: c.created_at || '',
          country_code: countryInfo.country_code,
          country_name: countryInfo.country_code !== 'UNKNOWN' ? countryInfo.country_name : '',
          flag: countryInfo.flag,
          market_region: analysis?.market_region || '',
          intent_level: analysis?.intent_level || '',
          ai_summary: analysis?.ai_summary || '',
          direct_social: extractDirectSocialContacts(c, savedLinks),
          geo,
        };
      });

      const stats = {
        total: allItems.length,
        withAddress: allItems.filter((x) => Boolean(String(x.address || '').trim())).length,
        exactCount: allItems.filter((x) => x.geo.precision === 'exact' || x.geo.precision === 'manual').length,
        cityCount: allItems.filter((x) => x.geo.precision === 'city').length,
        countryCount: allItems.filter((x) => x.geo.precision === 'country_center').length,
        unresolvedCount: allItems.filter((x) => x.geo.precision === 'unresolved').length,
      };

      let items = allItems;
      if (q && String(q).trim()) {
        const needle = String(q).trim().toLowerCase();
        items = items.filter((item) =>
          `${item.name} ${item.company} ${item.address} ${item.country_name} ${item.email} ${item.needed_product} ${item.geo.formatted_address}`
            .toLowerCase()
            .includes(needle)
        );
      }
      if (country) {
        items = items.filter((item) => item.country_name === country || item.country_code === country);
      }
      if (market_region) {
        items = items.filter((item) => item.market_region === market_region);
      }
      if (intent_level) {
        items = items.filter((item) => item.intent_level === intent_level);
      }
      if (precision) {
        if (precision === 'precise') {
          items = items.filter((item) => item.geo.precision === 'exact' || item.geo.precision === 'manual');
        } else {
          items = items.filter((item) => item.geo.precision === precision);
        }
      }

      res.json({
        items,
        stats,
        facets: buildUnifiedCustomerFacets(rawCustomers),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/customers/:id/location', requireAuth, async (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      const shouldResolve = req.query.resolve === '1' || req.query.resolve === 'true';
      let result;
      if (shouldResolve) {
        result = await resolveAndSaveCustomerGeo(customer);
      } else {
        const analysis = analysisStore.getCustomer(customer.id) || null;
        const override = store.getCountryOverridesMap().get(Number(customer.id)) || null;
        const countryInfo = inferCustomerCountry(customer, analysis, override);
        const cached = store.getCustomerGeo(customer.id);
        result = {
          countryInfo,
          geo: buildCustomerGeoView(customer, countryInfo, cached),
          resolvedNow: false,
        };
      }

      res.json({
        customer: {
          ...customer,
          country_code: result.countryInfo.country_code,
          country_name: result.countryInfo.country_code !== 'UNKNOWN' ? result.countryInfo.country_name : '',
          flag: result.countryInfo.flag,
        },
        geo: result.geo,
        externalMapLinks: result.geo.externalMapLinks,
        resolvedNow: result.resolvedNow,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/customers/:id/location/geocode', requireAuth, async (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      const query = String(req.body?.query || '').trim();
      const result = await resolveAndSaveCustomerGeo(customer, {
        customQuery: query,
        force: true,
      });
      res.json({
        ok: true,
        customer: {
          ...customer,
          country_code: result.countryInfo.country_code,
          country_name: result.countryInfo.country_code !== 'UNKNOWN' ? result.countryInfo.country_name : '',
          flag: result.countryInfo.flag,
        },
        geo: result.geo,
        externalMapLinks: result.geo.externalMapLinks,
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.put('/api/customers/:id/location', requireAuth, (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      const { lat, lng, formatted_address = '' } = req.body || {};
      const analysis = analysisStore.getCustomer(customer.id) || null;
      const override = store.getCountryOverridesMap().get(Number(customer.id)) || null;
      const countryInfo = inferCustomerCountry(customer, analysis, override);
      const saved = store.saveCustomerGeo(customer.id, {
        address_input: customer.address || '',
        address_hash: computeAddressHash(customer, countryInfo),
        query_used: customer.address || 'manual',
        formatted_address: String(formatted_address || customer.address || '手动校准坐标').trim(),
        lat: Number(lat),
        lng: Number(lng),
        precision: 'manual',
        source: 'manual',
      });
      const geo = buildCustomerGeoView(customer, countryInfo, saved);
      res.json({
        ok: true,
        customer: {
          ...customer,
          country_code: countryInfo.country_code,
          country_name: countryInfo.country_code !== 'UNKNOWN' ? countryInfo.country_name : '',
          flag: countryInfo.flag,
        },
        geo,
        externalMapLinks: geo.externalMapLinks,
      });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/customers/:id/location', requireAuth, (req, res) => {
    try {
      const customer = crmReader.getCustomer(req.params.id);
      if (!customer) return res.status(404).json({ error: '客户不存在' });
      store.deleteCustomerGeo(customer.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/map/geocode-batch', requireAuth, async (req, res) => {
    try {
      const { customerIds = [], force = false } = req.body || {};
      let targets = [];
      if (Array.isArray(customerIds) && customerIds.length) {
        targets = crmReader.getCustomersByIds(customerIds);
      } else {
        targets = crmReader.listCustomers({ limit: 5000 });
      }

      const geoMap = store.listCustomerGeosMap();
      const overridesMap = store.getCountryOverridesMap();
      const analyzedRows = analysisStore.listCustomers({ limit: 5000 });
      const analysisMap = new Map(analyzedRows.map((a) => [Number(a.customer_id), a]));

      let resolvedCount = 0;
      let exactCount = 0;
      let cityCount = 0;
      let countryCount = 0;
      let failedCount = 0;
      const results = [];

      const needDelay = geocodeImpl === resolveCustomerGeoLocation;

      for (const c of targets) {
        const existing = geoMap.get(Number(c.id)) || null;
        const analysis = analysisMap.get(Number(c.id)) || null;
        const override = overridesMap.get(Number(c.id)) || null;
        const countryInfo = inferCustomerCountry(c, analysis, override);
        const addrHash = computeAddressHash(c, countryInfo);

        if (
          !force &&
          existing &&
          (existing.precision === 'manual' || existing.address_hash === addrHash)
        ) {
          continue;
        }

        try {
          const out = await resolveAndSaveCustomerGeo(c, { force: Boolean(force) });
          if (out.geo.precision === 'exact' || out.geo.precision === 'manual') exactCount += 1;
          else if (out.geo.precision === 'city') cityCount += 1;
          else if (out.geo.precision === 'country_center') countryCount += 1;
          if (out.geo.precision !== 'unresolved') resolvedCount += 1;
          results.push({ id: c.id, company: c.company, precision: out.geo.precision, lat: out.geo.lat, lng: out.geo.lng });
        } catch {
          failedCount += 1;
        }

        if (needDelay) {
          await sleep(220);
        }
      }

      res.json({
        ok: true,
        totalProcessed: results.length,
        resolvedCount,
        exactCount,
        cityCount,
        countryCount,
        failedCount,
        results,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // SPA fallback
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'Not found' });
    }
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return {
    app,
    store,
    analysisStore,
    crmReader,
    getEffectiveSettings,
    runDueFollowups,
    runReplyMonitorScan,
    isWithinWorkingHours: () => isWithinWorkingHours(getEffectiveSettings()),
    ensureCrmSynced,
    startSyncWatcher,
    stopSyncWatcher,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { app, crmReader, analysisStore, getEffectiveSettings, runDueFollowups, runReplyMonitorScan, startSyncWatcher } =
    createApp();
  const PORT = Number(process.env.PORT) || 3100;
  const HOST = process.env.HOST || '0.0.0.0';

  startSyncWatcher();

  // Background follow-up scheduler (checks every 60s; executes during configured working hours)
  setInterval(() => {
    const settings = getEffectiveSettings();
    if (settings.followup_auto_send === 'true' && isWithinWorkingHours(settings)) {
      runDueFollowups({ dryRun: false, useAi: settings.followup_use_ai !== 'false', sentBy: '自动定时跟进' }).catch(
        (err) => {
          console.warn('⚠️ 定时跟踪回复执行异常:', err.message);
        }
      );
    }
  }, 60 * 1000).unref();

  // Reply status monitor scheduler (triggers every 15 minutes via IMAP + AI triage)
  setInterval(() => {
    const settings = getEffectiveSettings();
    if (settings.imap_monitor_enabled !== 'false') {
      runReplyMonitorScan({ dryRunNotify: false }).catch((err) => {
        console.warn('⚠️ IMAP 回复监控异常:', err.message);
      });
    }
  }, 15 * 60 * 1000).unref();

  app.listen(PORT, HOST, () => {
    const crm = crmReader.testConnection();
    const aStats = analysisStore.getStats();
    const settings = getEffectiveSettings();
    console.log(`\n✉️  CardOutreach 智能分析与开发信平台已启动:`);
    console.log(`   本机访问: http://localhost:${PORT}`);
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          console.log(`   局域网访问: http://${iface.address}:${PORT}`);
        }
      }
    }
    if (crm.ok) {
      console.log(`🗄️  已连接 CardCRM 数据库: ${crm.path} (共 ${crm.totalCustomers} 位客户，${crm.emailCustomers} 位含邮箱)`);
    } else {
      console.warn(`⚠️  未能连接 CardCRM 数据库 (${crm.path}): ${crm.error}`);
    }
    console.log(`🧠 客户分析数据库: ${aStats.dbPath} (已入库 ${aStats.total} 位客户分析记录)`);
    console.log(
      settings.ai_provider !== 'none' && settings.ai_api_key
        ? `🤖 大模型分析已配置: ${settings.ai_provider} (${settings.ai_model || 'default'})`
        : `ℹ️  暂未配置大模型 API Key，当前可使用内置规则引擎分析或到网页「设置」配置 Gemini/OpenAI/DeepSeek/千问。`
    );
  });
}
