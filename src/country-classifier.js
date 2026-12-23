export const REGION_CATALOG = [
  { code: 'EU', name: '欧洲区', en: 'Europe', flag: '🇪🇺' },
  { code: 'US', name: '美国与北美', en: 'US & North America', flag: '🇺🇸' },
  { code: 'ME', name: '中东区', en: 'Middle East', flag: '🕌' },
  { code: 'OTHER', name: '亚太及其他大区域', en: 'APAC & Other Regions', flag: '🌏' },
  { code: 'UNKNOWN', name: '待确认国家', en: 'Unknown', flag: '❓' },
];

export function getRegionGroupForCountry(code = 'UNKNOWN') {
  const c = String(code || '').trim().toUpperCase();
  if (!c || c === 'UNKNOWN') return 'UNKNOWN';
  if (['US', 'CA'].includes(c)) return 'US';
  if (['GB', 'DE', 'FR', 'IT', 'ES', 'NL', 'PL', 'BE', 'CH', 'AT', 'SE', 'DK', 'NO', 'PT', 'EU'].includes(c)) {
    return 'EU';
  }
  if (['AE', 'SA', 'IL', 'TR'].includes(c)) return 'ME';
  return 'OTHER';
}

export const COUNTRY_CATALOG = [
  { code: 'US', name: '美国', en: 'United States', flag: '🇺🇸', holidayGroup: 'western' },
  { code: 'CA', name: '加拿大', en: 'Canada', flag: '🇨🇦', holidayGroup: 'western' },
  { code: 'IL', name: '以色列', en: 'Israel', flag: '🇮🇱', holidayGroup: 'jewish' },
  { code: 'GB', name: '英国', en: 'United Kingdom', flag: '🇬🇧', holidayGroup: 'western' },
  { code: 'DE', name: '德国', en: 'Germany', flag: '🇩🇪', holidayGroup: 'western' },
  { code: 'FR', name: '法国', en: 'France', flag: '🇫🇷', holidayGroup: 'western' },
  { code: 'IT', name: '意大利', en: 'Italy', flag: '🇮🇹', holidayGroup: 'western' },
  { code: 'ES', name: '西班牙', en: 'Spain', flag: '🇪🇸', holidayGroup: 'western' },
  { code: 'NL', name: '荷兰', en: 'Netherlands', flag: '🇳🇱', holidayGroup: 'western' },
  { code: 'PL', name: '波兰', en: 'Poland', flag: '🇵🇱', holidayGroup: 'western' },
  { code: 'BE', name: '比利时', en: 'Belgium', flag: '🇧🇪', holidayGroup: 'western' },
  { code: 'CH', name: '瑞士', en: 'Switzerland', flag: '🇨🇭', holidayGroup: 'western' },
  { code: 'AT', name: '奥地利', en: 'Austria', flag: '🇦🇹', holidayGroup: 'western' },
  { code: 'SE', name: '瑞典', en: 'Sweden', flag: '🇸🇪', holidayGroup: 'western' },
  { code: 'DK', name: '丹麦', en: 'Denmark', flag: '🇩🇰', holidayGroup: 'western' },
  { code: 'NO', name: '挪威', en: 'Norway', flag: '🇳🇴', holidayGroup: 'western' },
  { code: 'PT', name: '葡萄牙', en: 'Portugal', flag: '🇵🇹', holidayGroup: 'western' },
  { code: 'EU', name: '欧洲(其他)', en: 'Europe', flag: '🇪🇺', holidayGroup: 'western' },
  { code: 'AU', name: '澳大利亚', en: 'Australia', flag: '🇦🇺', holidayGroup: 'western' },
  { code: 'NZ', name: '新西兰', en: 'New Zealand', flag: '🇳🇿', holidayGroup: 'western' },
  { code: 'BR', name: '巴西', en: 'Brazil', flag: '🇧🇷', holidayGroup: 'western' },
  { code: 'MX', name: '墨西哥', en: 'Mexico', flag: '🇲🇽', holidayGroup: 'western' },
  { code: 'AE', name: '阿联酋', en: 'UAE', flag: '🇦🇪', holidayGroup: 'middle_east' },
  { code: 'SA', name: '沙特阿拉伯', en: 'Saudi Arabia', flag: '🇸🇦', holidayGroup: 'middle_east' },
  { code: 'TR', name: '土耳其', en: 'Turkey', flag: '🇹🇷', holidayGroup: 'middle_east' },
  { code: 'CN', name: '中国大陆', en: 'China', flag: '🇨🇳', holidayGroup: 'east_asia' },
  { code: 'HK', name: '中国香港', en: 'Hong Kong', flag: '🇭🇰', holidayGroup: 'east_asia' },
  { code: 'TW', name: '中国台湾', en: 'Taiwan', flag: '🇹🇼', holidayGroup: 'east_asia' },
  { code: 'SG', name: '新加坡', en: 'Singapore', flag: '🇸🇬', holidayGroup: 'east_asia' },
  { code: 'JP', name: '日本', en: 'Japan', flag: '🇯🇵', holidayGroup: 'east_asia' },
  { code: 'KR', name: '韩国', en: 'Korea', flag: '🇰🇷', holidayGroup: 'east_asia' },
  { code: 'IN', name: '印度', en: 'India', flag: '🇮🇳', holidayGroup: 'south_asia' },
  { code: 'ZA', name: '南非', en: 'South Africa', flag: '🇿🇦', holidayGroup: 'western' },
  { code: 'OTHER', name: '其他国家/地区', en: 'Other', flag: '🌐', holidayGroup: 'global' },
  { code: 'UNKNOWN', name: '未识别国家', en: 'Unknown', flag: '❓', holidayGroup: 'global' },
];

const COUNTRY_BY_CODE = new Map(COUNTRY_CATALOG.map((c) => [c.code, c]));

export function getCountryMeta(code = 'UNKNOWN', fallbackName = '') {
  const clean = String(code || '').trim().toUpperCase();
  if (clean && COUNTRY_BY_CODE.has(clean)) {
    const base = COUNTRY_BY_CODE.get(clean);
    return { ...base, regionGroup: getRegionGroupForCountry(base.code) };
  }
  if (fallbackName) {
    const matched = findCountryByNameOrCode(fallbackName);
    if (matched) return { ...matched, regionGroup: getRegionGroupForCountry(matched.code) };
    const rCode = clean || 'OTHER';
    return {
      code: rCode,
      name: String(fallbackName).trim(),
      en: String(fallbackName).trim(),
      flag: '🌍',
      holidayGroup: 'global',
      regionGroup: getRegionGroupForCountry(rCode),
    };
  }
  const unk = COUNTRY_BY_CODE.get('UNKNOWN');
  return { ...unk, regionGroup: 'UNKNOWN' };
}

const COUNTRY_ALIASES = new Map([
  ['中国', 'CN'],
  ['香港', 'HK'],
  ['台湾', 'TW'],
  ['沙特', 'SA'],
  ['usa', 'US'],
  ['u.s.a.', 'US'],
  ['u.s.', 'US'],
  ['uk', 'GB'],
  ['england', 'GB'],
  ['britain', 'GB'],
  ['holland', 'NL'],
  ['south korea', 'KR'],
]);

export function findCountryByNameOrCode(val = '') {
  const raw = String(val || '').trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (COUNTRY_BY_CODE.has(upper)) return COUNTRY_BY_CODE.get(upper);
  const lower = raw.toLowerCase();
  const aliasCode = COUNTRY_ALIASES.get(lower);
  if (aliasCode && COUNTRY_BY_CODE.has(aliasCode)) {
    return COUNTRY_BY_CODE.get(aliasCode);
  }
  for (const c of COUNTRY_CATALOG) {
    if (c.name.toLowerCase() === lower || c.en.toLowerCase() === lower) {
      return c;
    }
  }
  return null;
}

const COUNTRY_RULES = [
  {
    code: 'IL',
    textRe: /\b(israel|tel\s*aviv|jerusalem|haifa|ashdod|petah\s*tikva|rishon|herzliya|netanya|beer\s*sheva|ashkelon|eilat|rosh\s*hashanah|hanukkah|chanukah|passover|pesach|shana\s*tova)\b|以色列|犹太|特拉维夫/i,
    phoneRe: /^\+?972[\s\-()\d]/,
    domainRe: /\.il(?:\b|$|\/)/i,
  },
  {
    code: 'CA',
    textRe: /\b(canada|toronto|vancouver|montreal|calgary|ottawa|edmonton|winnipeg|quebec|ontario|alberta|british\s+columbia)\b|加拿大/i,
    phoneRe: null,
    domainRe: /\.ca(?:\b|$|\/)/i,
  },
  {
    code: 'GB',
    textRe: /\b(united\s+kingdom|britain|great\s+britain|england|scotland|wales|london|manchester|birmingham|liverpool|leeds|glasgow|bristol|uk)\b|英国/i,
    phoneRe: /^\+?44[\s\-()\d]/,
    domainRe: /\.(?:co\.uk|org\.uk|uk)(?:\b|$|\/)/i,
  },
  {
    code: 'DE',
    textRe: /\b(germany|deutschland|munich|münchen|berlin|frankfurt|hamburg|stuttgart|cologne|köln|düsseldorf|dusseldorf|hannover|bremen|leipzig|gmbh)\b|德国/i,
    phoneRe: /^\+?49[\s\-()\d]/,
    domainRe: /\.de(?:\b|$|\/)/i,
  },
  {
    code: 'FR',
    textRe: /\b(france|paris|lyon|marseille|toulouse|nice|nantes|strasbourg|bordeaux|sarl)\b|法国/i,
    phoneRe: /^\+?33[\s\-()\d]/,
    domainRe: /\.fr(?:\b|$|\/)/i,
  },
  {
    code: 'IT',
    textRe: /\b(italy|italia|milan|milano|rome|roma|turin|torino|bologna|venice|naples|napoli|florence|verona|s\.r\.l\.|srl)\b|意大利/i,
    phoneRe: /^\+?39[\s\-()\d]/,
    domainRe: /\.it(?:\b|$|\/)/i,
  },
  {
    code: 'ES',
    textRe: /\b(spain|españa|espana|madrid|barcelona|valencia|seville|bilbao|malaga)\b|西班牙/i,
    phoneRe: /^\+?34[\s\-()\d]/,
    domainRe: /\.es(?:\b|$|\/)/i,
  },
  {
    code: 'NL',
    textRe: /\b(netherlands|holland|amsterdam|rotterdam|the\s+hague|utrecht|eindhoven|b\.v\.)\b|荷兰/i,
    phoneRe: /^\+?31[\s\-()\d]/,
    domainRe: /\.nl(?:\b|$|\/)/i,
  },
  {
    code: 'PL',
    textRe: /\b(poland|polska|warsaw|warszawa|krakow|wroclaw|gdansk|poznan)\b|波兰/i,
    phoneRe: /^\+?48[\s\-()\d]/,
    domainRe: /\.pl(?:\b|$|\/)/i,
  },
  {
    code: 'BE',
    textRe: /\b(belgium|belgique|belgië|brussels|bruxelles|antwerp|antwerpen|ghent)\b|比利时/i,
    phoneRe: /^\+?32[\s\-()\d]/,
    domainRe: /\.be(?:\b|$|\/)/i,
  },
  {
    code: 'CH',
    textRe: /\b(switzerland|schweiz|suisse|zurich|zürich|geneva|basel|bern|lausanne)\b|瑞士/i,
    phoneRe: /^\+?41[\s\-()\d]/,
    domainRe: /\.ch(?:\b|$|\/)/i,
  },
  {
    code: 'AT',
    textRe: /\b(austria|österreich|vienna|wien|graz|linz|salzburg)\b|奥地利/i,
    phoneRe: /^\+?43[\s\-()\d]/,
    domainRe: /\.at(?:\b|$|\/)/i,
  },
  {
    code: 'SE',
    textRe: /\b(sweden|sverige|stockholm|gothenburg|malmö|malmo)\b|瑞典/i,
    phoneRe: /^\+?46[\s\-()\d]/,
    domainRe: /\.se(?:\b|$|\/)/i,
  },
  {
    code: 'DK',
    textRe: /\b(denmark|danmark|copenhagen|københavn|aarhus)\b|丹麦/i,
    phoneRe: /^\+?45[\s\-()\d]/,
    domainRe: /\.dk(?:\b|$|\/)/i,
  },
  {
    code: 'NO',
    textRe: /\b(norway|norge|oslo|bergen|stavanger)\b|挪威/i,
    phoneRe: /^\+?47[\s\-()\d]/,
    domainRe: /\.no(?:\b|$|\/)/i,
  },
  {
    code: 'PT',
    textRe: /\b(portugal|lisbon|lisboa|porto)\b|葡萄牙/i,
    phoneRe: /^\+?351[\s\-()\d]/,
    domainRe: /\.pt(?:\b|$|\/)/i,
  },
  {
    code: 'AE',
    textRe: /\b(uae|united\s+arab\s+emirates|dubai|abu\s+dhabi|sharjah|ajman)\b|阿联酋|迪拜/i,
    phoneRe: /^\+?971[\s\-()\d]/,
    domainRe: /\.ae(?:\b|$|\/)/i,
  },
  {
    code: 'SA',
    textRe: /\b(saudi|saudi\s+arabia|riyadh|jeddah|dammam)\b|沙特/i,
    phoneRe: /^\+?966[\s\-()\d]/,
    domainRe: /\.sa(?:\b|$|\/)/i,
  },
  {
    code: 'TR',
    textRe: /\b(turkey|türkiye|turkiye|istanbul|ankara|izmir)\b|土耳其/i,
    phoneRe: /^\+?90[\s\-()\d]/,
    domainRe: /\.tr(?:\b|$|\/)/i,
  },
  {
    code: 'AU',
    textRe: /\b(australia|sydney|melbourne|brisbane|perth|adelaide|pty\s+ltd)\b|澳大利亚|澳洲/i,
    phoneRe: /^\+?61[\s\-()\d]/,
    domainRe: /\.(?:com\.au|net\.au|au)(?:\b|$|\/)/i,
  },
  {
    code: 'NZ',
    textRe: /\b(new\s+zealand|auckland|wellington|christchurch)\b|新西兰/i,
    phoneRe: /^\+?64[\s\-()\d]/,
    domainRe: /\.(?:co\.nz|nz)(?:\b|$|\/)/i,
  },
  {
    code: 'JP',
    textRe: /\b(japan|tokyo|osaka|yokohama|nagoya|fukuoka)\b|日本/i,
    phoneRe: /^\+?81[\s\-()\d]/,
    domainRe: /\.(?:co\.jp|jp)(?:\b|$|\/)/i,
  },
  {
    code: 'KR',
    textRe: /\b(korea|south\s+korea|seoul|busan|incheon)\b|韩国/i,
    phoneRe: /^\+?82[\s\-()\d]/,
    domainRe: /\.(?:co\.kr|kr)(?:\b|$|\/)/i,
  },
  {
    code: 'SG',
    textRe: /\b(singapore)\b|新加坡/i,
    phoneRe: /^\+?65[\s\-()\d]/,
    domainRe: /\.(?:com\.sg|sg)(?:\b|$|\/)/i,
  },
  {
    code: 'HK',
    textRe: /\b(hong\s+kong|kowloon)\b|香港/i,
    phoneRe: /^\+?852[\s\-()\d]/,
    domainRe: /\.(?:com\.hk|hk)(?:\b|$|\/)/i,
  },
  {
    code: 'TW',
    textRe: /\b(taiwan|taipei|kaohsiung|taichung)\b|台湾/i,
    phoneRe: /^\+?886[\s\-()\d]/,
    domainRe: /\.(?:com\.tw|tw)(?:\b|$|\/)/i,
  },
  {
    code: 'CN',
    textRe: /\b(china|beijing|shanghai|shenzhen|guangzhou|ningbo|hangzhou|wenzhou|taizhou|suzhou|qingdao|tianjin|foshan|dongguan|prc)\b|中国/i,
    phoneRe: /^\+?86[\s\-()\d]/,
    domainRe: /\.(?:com\.cn|cn)(?:\b|$|\/)/i,
  },
  {
    code: 'IN',
    textRe: /\b(india|mumbai|delhi|new\s+delhi|bangalore|bengaluru|chennai|ahmedabad|pune|hyderabad)\b|印度/i,
    phoneRe: /^\+?91[\s\-()\d]/,
    domainRe: /\.(?:co\.in|in)(?:\b|$|\/)/i,
  },
  {
    code: 'BR',
    textRe: /\b(brazil|brasil|são\s+paulo|sao\s+paulo|rio\s+de\s+janeiro|curitiba)\b|巴西/i,
    phoneRe: /^\+?55[\s\-()\d]/,
    domainRe: /\.(?:com\.br|br)(?:\b|$|\/)/i,
  },
  {
    code: 'MX',
    textRe: /\b(mexico|méxico|monterrey|guadalajara|mexico\s+city|cdmx)\b|墨西哥/i,
    phoneRe: /^\+?52[\s\-()\d]/,
    domainRe: /\.(?:com\.mx|mx)(?:\b|$|\/)/i,
  },
  {
    code: 'ZA',
    textRe: /\b(south\s+africa|johannesburg|cape\s+town|durban|pretoria)\b|南非/i,
    phoneRe: /^\+?27[\s\-()\d]/,
    domainRe: /\.(?:co\.za|za)(?:\b|$|\/)/i,
  },
  {
    code: 'US',
    textRe: /\b(u\.?s\.?a?\.?|united\s+states|houston|dallas|austin|chicago|los\s+angeles|new\s+york|miami|seattle|atlanta|phoenix|denver|boston|detroit|texas|california|florida|ohio|illinois|pennsylvania|new\s+jersey|michigan|georgia|north\s+carolina|arizona|washington|tx|ny|fl|il|oh|pa|nj|ga|nc|az|wa|llc|inc\.?)\b|美国/i,
    phoneRe: /^\+?1[\s\-().]?(?:\(\d{3}\)|\d{3})[\s\-().]?\d{3}[\s\-().]?\d{4}\b/,
    domainRe: /\.(?:us|gov)(?:\b|$|\/)/i,
  },
];

function buildCountryResult(meta, source, reason) {
  return {
    country_code: meta.code,
    country_name: meta.name,
    country_en: meta.en,
    flag: meta.flag,
    holiday_group: meta.holidayGroup,
    region_group: meta.regionGroup || getRegionGroupForCountry(meta.code),
    source,
    reason,
  };
}

export function inferCustomerCountry(customer = {}, analysis = null, override = null) {
  if (override && override.country_code) {
    const meta = getCountryMeta(override.country_code, override.country_name);
    return buildCountryResult(meta, 'manual', '手动指定国家');
  }

  const crmCountry = String(customer.country || '').trim();
  if (crmCountry) {
    const matched = findCountryByNameOrCode(crmCountry);
    if (matched) {
      return buildCountryResult(getCountryMeta(matched.code), 'crm', `CRM 已识别国家 (${crmCountry})`);
    }
    return buildCountryResult(getCountryMeta('', crmCountry), 'crm', `CRM 国家字段 (${crmCountry})`);
  }

  const address = String(customer.address || '').trim();
  const phone = String(customer.phone || '').trim();
  const website = String(customer.website || '').trim();
  const email = String(customer.email || '').trim();
  const extraText = [customer.company, customer.notes, customer.raw_ocr_text, customer.tags]
    .filter(Boolean)
    .join(' ');
  const combinedText = `${address}\n${extraText}`;
  const urlText = `${website} ${email}`;

  // 1. Explicit country/city match in address first (strongest geographic signal)
  if (address) {
    for (const rule of COUNTRY_RULES) {
      if (rule.textRe.test(address)) {
        return buildCountryResult(getCountryMeta(rule.code), 'address', `由地址识别 (${address.slice(0, 40)})`);
      }
    }
  }

  // 2. Email / Website ccTLD domain
  if (urlText.trim()) {
    for (const rule of COUNTRY_RULES) {
      if (rule.domainRe && rule.domainRe.test(urlText)) {
        return buildCountryResult(getCountryMeta(rule.code), 'domain', '由邮箱/域名后缀识别');
      }
    }
  }

  // 3. International calling code in phone
  if (phone) {
    const cleanPhone = phone.replace(/[^\d+()\-\s]/g, '').trim();
    for (const rule of COUNTRY_RULES) {
      if (rule.phoneRe && rule.phoneRe.test(cleanPhone)) {
        return buildCountryResult(getCountryMeta(rule.code), 'phone', `由电话区号识别 (${phone})`);
      }
    }
  }

  // 4. Notes / OCR text / company name / tags
  if (combinedText.trim()) {
    for (const rule of COUNTRY_RULES) {
      if (rule.textRe.test(combinedText)) {
        return buildCountryResult(getCountryMeta(rule.code), 'notes', '由名片/备注信息识别');
      }
    }
  }

  // 5. Fallback to analyzed market_region if present
  const region = String(analysis?.market_region || customer.market_region || '').trim();
  if (region === 'US') {
    return buildCountryResult(getCountryMeta('US'), 'market_region', '由 AI 分析市场区域 (US) 推断');
  }
  if (region === 'EU') {
    return buildCountryResult(getCountryMeta('EU'), 'market_region', '由 AI 分析市场区域 (EU) 推断');
  }

  return buildCountryResult(getCountryMeta('UNKNOWN'), 'unknown', '缺少地址/区号/域名线索，可手动归类');
}

export function doesTemplateMatchCountry(targetCountries = '', countryCode = '') {
  const raw = String(targetCountries || '').trim().toUpperCase();
  if (!raw || raw === 'ALL') return true;
  const targets = raw.split(/[,，\s]+/).filter(Boolean);
  if (!targets.length || targets.includes('ALL')) return true;
  return targets.includes(String(countryCode || '').trim().toUpperCase());
}
