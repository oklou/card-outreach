import { extractWebsiteDomain } from './crm-reader.js';

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'qq.com',
  '163.com',
  '126.com',
  'foxmail.com',
  'sina.com',
  'sohu.com',
  'proton.me',
  'protonmail.com',
  'yandex.com',
  'mail.ru',
]);

const PLATFORM_PATTERNS = [
  { platform: 'linkedin', label: 'LinkedIn', icon: '💼', re: /^https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/(?!shareArticle|sharing|uas|login|legal)[^\s"'<>)]+/i },
  { platform: 'facebook', label: 'Facebook', icon: '📘', re: /^https?:\/\/(?:[a-z0-9-]+\.)?(?:facebook\.com|fb\.com)\/(?!sharer|share\.php|tr\?|plugins|policies|help)[^\s"'<>)]+/i },
  { platform: 'instagram', label: 'Instagram', icon: '📸', re: /^https?:\/\/(?:[a-z0-9-]+\.)?instagram\.com\/(?!p\/|reel\/|explore\/|accounts\/)[^\s"'<>)]+/i },
  { platform: 'x', label: 'X / Twitter', icon: '𝕏', re: /^https?:\/\/(?:[a-z0-9-]+\.)?(?:twitter\.com|x\.com)\/(?!intent\/|share\?|home|search)[^\s"'<>)]+/i },
  { platform: 'youtube', label: 'YouTube', icon: '▶️', re: /^https?:\/\/(?:[a-z0-9-]+\.)?youtube\.com\/(?:@|c\/|channel\/|user\/)[^\s"'<>)]+/i },
  { platform: 'tiktok', label: 'TikTok', icon: '🎵', re: /^https?:\/\/(?:[a-z0-9-]+\.)?tiktok\.com\/@[^\s"'<>)]+/i },
  { platform: 'whatsapp', label: 'WhatsApp', icon: '📱', re: /^https?:\/\/(?:wa\.me\/|api\.whatsapp\.com\/send)[^\s"'<>)]*/i },
  { platform: 'telegram', label: 'Telegram', icon: '✈️', re: /^https?:\/\/(?:t\.me|telegram\.me)\/[^\s"'<>)]+/i },
];

export function normalizeUrl(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

export function inferDomainForCustomer(customer = {}) {
  const webDom = extractWebsiteDomain(customer.website || '');
  if (webDom) return webDom;
  const email = String(customer.email || '').trim().toLowerCase();
  const atIdx = email.indexOf('@');
  if (atIdx > 0) {
    const dom = email.slice(atIdx + 1).trim();
    if (dom && dom.includes('.') && !FREE_EMAIL_DOMAINS.has(dom)) {
      return dom;
    }
  }
  return '';
}

export function classifySocialUrl(url = '') {
  const clean = String(url || '').trim().replace(/[),.;]+$/, '');
  if (!clean) return null;
  for (const p of PLATFORM_PATTERNS) {
    if (p.re.test(clean)) {
      return {
        platform: p.platform,
        label: p.label,
        icon: p.icon,
        url: clean,
      };
    }
  }
  return null;
}

export function extractDirectSocialContacts(customer = {}, savedLinks = []) {
  const results = [];
  const seenUrls = new Set();

  const pushUnique = (item) => {
    const key = String(item.url || `${item.platform}:${item.value}`).toLowerCase();
    if (!key || seenUrls.has(key)) return;
    seenUrls.add(key);
    results.push(item);
  };

  for (const saved of savedLinks || []) {
    const info = classifySocialUrl(saved.url);
    pushUnique({
      id: saved.id,
      platform: saved.platform || info?.platform || 'website',
      icon: info?.icon || '🔗',
      label: saved.label || info?.label || '已确认社媒账号',
      url: saved.url,
      source: saved.source || 'saved',
      verified: true,
    });
  }

  const rawSocial = String(customer.social_media || '').trim();
  if (rawSocial) {
    for (const token of rawSocial.split(/[\s,，;；]+/).filter(Boolean)) {
      if (/^https?:\/\//i.test(token) || /\.(linkedin|facebook|instagram|x|twitter|t\.me|wa\.me)/i.test(token)) {
        const url = normalizeUrl(token);
        const info = classifySocialUrl(url);
        pushUnique({
          platform: info?.platform || 'social',
          icon: info?.icon || '🔗',
          label: info?.label || 'CRM 已登记社媒',
          url,
          source: 'crm',
          verified: true,
        });
      }
    }
  }

  const waRaw = String(customer.whatsapp || '').trim();
  const waDigits = waRaw.replace(/[^\d]/g, '');
  if (waDigits.length >= 7) {
    pushUnique({
      platform: 'whatsapp',
      icon: '📱',
      label: `WhatsApp (${waRaw})`,
      url: `https://wa.me/${waDigits}`,
      source: 'crm_whatsapp',
      verified: true,
    });
  } else {
    const phoneRaw = String(customer.phone || '').split(/[\/,;]/)[0].trim();
    const phoneDigits = phoneRaw.replace(/[^\d]/g, '');
    if (phoneDigits.length >= 8) {
      pushUnique({
        platform: 'whatsapp',
        icon: '📱',
        label: `WhatsApp 尝试联系 (${phoneRaw})`,
        url: `https://wa.me/${phoneDigits}`,
        source: 'crm_phone_guess',
        verified: false,
      });
    }
  }

  const tgUser = String(customer.telegram_username || '').trim().replace(/^@+/, '');
  if (tgUser) {
    pushUnique({
      platform: 'telegram',
      icon: '✈️',
      label: `Telegram (@${tgUser})`,
      url: `https://t.me/${tgUser}`,
      source: 'crm_telegram',
      verified: true,
    });
  }

  const siteUrl = customer.website ? normalizeUrl(customer.website) : inferDomainForCustomer(customer) ? `https://${inferDomainForCustomer(customer)}` : '';
  if (siteUrl) {
    pushUnique({
      platform: 'website',
      icon: '🌐',
      label: `公司官网 (${inferDomainForCustomer(customer) || siteUrl})`,
      url: siteUrl,
      source: customer.website ? 'crm_website' : 'email_domain',
      verified: Boolean(customer.website),
    });
  }

  return results;
}

export function buildSocialSearchLinks(customer = {}) {
  const name = String(customer.name || '').trim();
  const company = String(customer.company || '').trim();
  const email = String(customer.email || '').trim();
  const domain = inferDomainForCustomer(customer);
  const title = String(customer.title || '').trim();

  const personCompany = [name, company || domain].filter(Boolean).join(' ').trim() || email;
  const companyTarget = company || domain || name || email;

  const links = [];
  if (personCompany) {
    links.push({
      platform: 'linkedin',
      icon: '💼',
      title: 'LinkedIn 领英找本人',
      query: personCompany,
      url: `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(personCompany)}`,
    });
  }
  if (companyTarget) {
    links.push({
      platform: 'linkedin_company',
      icon: '🏢',
      title: 'LinkedIn 搜公司主页',
      query: companyTarget,
      url: `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(companyTarget)}`,
    });
  }
  if (personCompany) {
    links.push({
      platform: 'facebook',
      icon: '📘',
      title: 'Facebook 搜联系人/公司',
      query: personCompany,
      url: `https://www.facebook.com/search/top/?q=${encodeURIComponent(personCompany)}`,
    });
    links.push({
      platform: 'instagram',
      icon: '📸',
      title: 'Instagram 搜官方号',
      query: `site:instagram.com "${companyTarget}"`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com ${company || domain || name}`)}`,
    });
    links.push({
      platform: 'x',
      icon: '𝕏',
      title: 'X / Twitter 搜账号',
      query: personCompany,
      url: `https://x.com/search?q=${encodeURIComponent(personCompany)}&f=user`,
    });
  }

  const googleParts = [];
  if (name) googleParts.push(`"${name}"`);
  if (company) googleParts.push(`"${company}"`);
  else if (domain) googleParts.push(domain);
  if (!googleParts.length && email) googleParts.push(`"${email}"`);
  if (title) googleParts.push(title);

  if (googleParts.length) {
    const qAll = `${googleParts.join(' ')} (site:linkedin.com OR site:facebook.com OR site:instagram.com)`;
    links.push({
      platform: 'google_social',
      icon: '🔎',
      title: 'Google 全网定位社媒主页',
      query: qAll,
      url: `https://www.google.com/search?q=${encodeURIComponent(qAll)}`,
    });
  }

  return links;
}

export function extractSocialUrlsFromHtml(html = '') {
  const found = [];
  const seen = new Set();
  const hrefRe = /(?:href|content)\s*=\s*["'](https?:\/\/[^"'\s<>]+)["']/gi;
  let m;
  while ((m = hrefRe.exec(String(html || ''))) !== null) {
    const classified = classifySocialUrl(m[1]);
    if (!classified) continue;
    const norm = classified.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    found.push({
      ...classified,
      source: 'website_scrape',
    });
  }
  return found;
}

export async function discoverSocialAccountsForCustomer(customer = {}, { fetchFn = globalThis.fetch, timeoutMs = 4500 } = {}) {
  const discovered = [];
  const seen = new Set();
  const notes = [];

  const addCandidate = (cand) => {
    if (!cand?.url) return;
    const key = cand.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    discovered.push(cand);
  };

  const domain = inferDomainForCustomer(customer);
  const siteUrls = [];
  if (customer.website) {
    siteUrls.push(normalizeUrl(customer.website));
  } else if (domain) {
    siteUrls.push(`https://${domain}`);
  }

  for (const targetUrl of siteUrls.slice(0, 1)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetchFn(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CardOutreachBot/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        const html = await res.text();
        const links = extractSocialUrlsFromHtml(html);
        for (const l of links) addCandidate(l);
        if (links.length) {
          notes.push(`已从客户官网 (${targetUrl}) 提取到 ${links.length} 个社交媒体链接`);
        } else {
          notes.push(`已扫描官网 (${targetUrl})，首页未直接嵌入常见社媒链接`);
        }
      } else {
        notes.push(`访问官网 (${targetUrl}) 返回 HTTP ${res.status}`);
      }
    } catch (err) {
      notes.push(`官网 (${targetUrl}) 暂无法访问：${err.name === 'AbortError' ? '超时' : err.message}`);
    }
  }

  // Optional non-CAPTCHA public HTML search via DuckDuckGo lite/html if company/name is known
  const searchName = [customer.name, customer.company || domain].filter(Boolean).join(' ').trim();
  if (searchName) {
    try {
      const q = `${searchName} site:linkedin.com OR site:facebook.com OR site:instagram.com`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetchFn(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          Accept: 'text/html',
        },
      });
      clearTimeout(timer);
      if (res.ok) {
        const html = await res.text();
        if (!/captcha|anomaly|robot/i.test(html)) {
          const udgRe = /uddg=([^&"']+)/gi;
          let um;
          let added = 0;
          while ((um = udgRe.exec(html)) !== null && added < 8) {
            try {
              const decoded = decodeURIComponent(um[1]);
              const classified = classifySocialUrl(decoded);
              if (classified) {
                addCandidate({ ...classified, source: 'web_search' });
                added += 1;
              }
            } catch {
              // ignore malformed url
            }
          }
          for (const l of extractSocialUrlsFromHtml(html).slice(0, 8)) {
            addCandidate({ ...l, source: 'web_search' });
          }
        }
      }
    } catch {
      // gracefully skip if public search is unreachable/offline
    }
  }

  return {
    candidates: discovered,
    searchLinks: buildSocialSearchLinks(customer),
    directContacts: extractDirectSocialContacts(customer, []),
    notes,
  };
}
