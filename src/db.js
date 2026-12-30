import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { htmlToPlainText } from './eml-parser.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, origHash] = stored.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const origBuf = Buffer.from(origHash, 'hex');
  if (derived.length !== origBuf.length) return false;
  return crypto.timingSafeEqual(derived, origBuf);
}

const LEGACY_V1_SEED_NAMES = [
  'ZEP客户 · 工业卡压管件与阀门开发信',
  'ZEP客户 · 阀门产品专项开发信',
  'Zpress冲浪板客户 · 冲浪板与水上装备开发信',
  '其他外贸客户 · 通用商务合作开发信',
  '默认通用开发信（未分类客户兜底）',
];

const LEGACY_V2_SEED_NAMES = [
  'IPS GAS · 燃气卡压管件专项开发信',
  'IPS Water · 给排水卡压管件开发信',
  'IPS FKM · 耐高温耐腐密封管件开发信',
  '不锈钢卡压管件开发信 (IPS 316L / 304 / 316L / 304)',
  '碳钢卡压管件开发信 (Carbon Steel)',
  '铜及铜镍卡压管件开发信 (Copper US / M EU / V EU / Nickel)',
  '工业阀门专项开发信 (IPS / 316L / Carbon Steel / Brass Valve)',
  'Zpress冲浪板客户 · 冲浪板与水上装备开发信',
  '默认通用开发信（未匹配产品兜底）',
];

const LEGACY_V3_SEED_NAMES = [
  'US 产品开发信 · Copper US 美标卡压管件',
  'EU 产品开发信 · 316L / 304 / 碳钢 / 欧标铜卡压管件',
  'IPS 产品开发信 · US & EU 通用 IPS 卡压管道系统',
  '阀门产品开发信 · IPS / 316L / 碳钢 / 黄铜阀门大类',
  'Zpress冲浪板客户 · 冲浪板与水上装备开发信',
  '默认通用开发信（未匹配产品兜底）',
];

export const US_IPS_ADDON_PARAGRAPH =
  'Additionally, if your US projects also require Iron Pipe Size piping, we supply our US/EU universal IPS series—including IPS GAS, IPS Water, IPS FKM, IPS 316L/304, as well as IPS Valve and IPS Valve 316L—making one-stop container consolidation effortless.';

export const EU_IPS_ADDON_PARAGRAPH =
  'Additionally, should your European projects also call for Iron Pipe Size piping, we supply our US/EU universal IPS series—including IPS GAS, IPS Water, IPS FKM, IPS 316L/304, as well as IPS Valve and IPS Valve 316L—alongside our EU range.';

const DEFAULT_TEMPLATES = [
  {
    name: 'US 产品开发信 · Copper US 美标卡压管件',
    match_contact_type: '',
    match_product_keywords: 'Copper US',
    match_tag_keywords: '',
    language: 'en',
    priority: 120,
    is_default: 0,
    is_active: 1,
    description: '第一大类（US 产品）：适用于美标铜卡压管件（Copper US）采购客户，含可选 IPS 产品线拓展介绍。',
    subject_template: 'US-Standard Copper Press Fittings ({{needed_product_or_line}}) — Factory Supply for {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

It was a great pleasure connecting with you{{company_clause}}.

We noticed your interest in {{needed_product_or_line}}. At {{sender_company}}, we manufacture US-standard copper press fittings (Copper US) engineered for North American commercial plumbing, potable water, and HVAC installations.

Why US distributors & contractors work with us:
• Precision C12200 copper construction compliant with US-profile press tooling and ASME/ASTM dimensional standards
• Clean internal finish, EPDM sealing reliability, and full CTS inch sizing ready for fast jobsite installation
• Factory-direct export pricing, OEM/private-label packaging, and fast sample dispatch

${US_IPS_ADDON_PARAGRAPH}

Would you like me to send our US Copper Press Fittings catalog and current FOB/CIF quotation for {{company_or_team}}?

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: 'EU 产品开发信 · 316L / 304 / 碳钢 / 欧标铜卡压管件',
    match_contact_type: '',
    match_product_keywords: '316L, 304, Carbon Steel, Copper M EU, Copper V EU, Copper Nickel',
    match_tag_keywords: '',
    language: 'en',
    priority: 120,
    is_default: 0,
    is_active: 1,
    description: '第二大类（EU 产品）：适用于欧标不锈钢（316L、304）、碳钢及欧标铜/铜镍管件，含可选 IPS 产品线拓展介绍。',
    subject_template: 'European-Standard Press Fittings ({{needed_product_or_line}}) — Direct Manufacturer Quote for {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

Hope everything is going well at {{company_or_team}}!

Regarding your sourcing interest in {{needed_product_or_line}}, {{sender_company}} is a specialized manufacturer supplying European-standard press-fit piping systems across Stainless Steel (316L / 304), Carbon Steel, and European Copper (M-profile, V-profile, and Copper Nickel).

Key strengths of our EU press-fit range:
• Full M-profile and V-profile compatibility tailored for European HVAC, potable water, heating, and marine applications
• Certified 316L / 304 stainless steel, galvanized Carbon Steel, Cu-DHP copper, and marine-grade CuNi 90/10 materials
• Strict batch inspection, competitive factory pricing, and flexible trial order quantities

${EU_IPS_ADDON_PARAGRAPH}

May I share our EU press fittings technical catalog and price list for {{company_or_team}}'s review?

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: 'IPS 产品开发信 · US & EU 通用 IPS 卡压管道系统',
    match_contact_type: '',
    match_product_keywords: 'IPS GAS, IPS Water, IPS FKM, IPS 316L, IPS 304, IPS Valve, IPS Valve 316L',
    match_tag_keywords: '',
    language: 'en',
    priority: 125,
    is_default: 0,
    is_active: 1,
    description: '第三大类（IPS 通用产品）：适用于 US & EU 通用的 IPS 全系列（IPS GAS、IPS Water、IPS FKM、IPS 316L、IPS 304，以及重复包含 IPS Valve、IPS Valve 316L）。',
    subject_template: 'IPS Press-Fit Piping & Valve Systems ({{needed_product_or_line}}) for US & EU Projects — {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

Thank you for connecting with us{{company_clause}}.

With reference to your demand for {{needed_product_or_line}}, {{sender_company}} manufactures a complete IPS (Iron Pipe Size) press-fit piping and valve line designed for both US and EU industrial, gas, water, and high-temperature applications—covering IPS GAS, IPS Water, IPS FKM, IPS 316L, IPS 304, IPS Valve, and IPS Valve 316L.

What sets our IPS series apart:
• Heavy-wall press reliability across gas (HNBR), potable water (EPDM), and high-temperature chemical (FKM) sealing systems
• Matched IPS Valves and IPS 316L Valves engineered for seamless press-end integration across universal US & EU pipe sizing
• 100% pressure-tested quality control, OEM branding support, and responsive export delivery

If {{company_or_team}} is evaluating IPS suppliers, I would be glad to send our IPS piping & valve specification catalog and tailored quotation.

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '阀门产品开发信 · IPS / 316L / 碳钢 / 黄铜阀门大类',
    match_contact_type: '',
    match_product_keywords: 'IPS Valve, IPS Valve 316L, 316L Valve, Carbon Steel Valve, Brass Valve',
    match_tag_keywords: '',
    language: 'en',
    priority: 130,
    is_default: 0,
    is_active: 1,
    description: '第四大类（阀门产品）：适用于所有阀门系列（IPS Valve、IPS Valve 316L、316L Valve、Carbon Steel Valve、Brass Valve）。',
    subject_template: 'Industrial Valves Supply ({{needed_product_or_line}}) — Direct Factory Quote for {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

Great connecting with you{{company_clause}}!

Following up on your interest in {{needed_product_or_line}}, we manufacture a comprehensive line of press-end and threaded industrial valves—covering IPS Valves, IPS 316L Valves, 316L Stainless Steel Valves, Carbon Steel Valves, and Brass Valves.

For {{company_or_team}}, our valve production offers:
• 100% hydrostatic and pneumatic seal testing prior to shipment
• Seamless compatibility with both IPS and European/US press-fit piping systems
• Competitive factory pricing, custom laser marking, and reliable delivery schedules

Could I send over our valve dimension catalog and FOB/CIF price sheet for your upcoming projects?

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: 'Zpress冲浪板客户 · 冲浪板与水上装备开发信',
    match_contact_type: 'Zpress冲浪板客户',
    match_product_keywords: '',
    match_tag_keywords: '',
    language: 'en',
    priority: 90,
    is_default: 0,
    is_active: 1,
    description: '当客户未指定管件/阀门产品且客户类型为「Zpress冲浪板客户」时自动匹配。',
    subject_template: 'Zpress Surfboards & Water Sports Line — Wholesale & Custom Cooperation for {{company_or_team}}',
    body_template: `Hi {{greeting_name}},

Great to connect with you{{company_clause}}!

We are reaching out from the Zpress surfboard team. We design and supply high-performance surfboards and water-sports gear built for durability, clean rocker profiles, and strong retail margin.

What we offer partners like {{company_or_team}}:
• Proven surfboard constructions for beginners, rental fleets, and performance riders
• Custom graphics, private-label OEM options, and low trial order quantities
• Reliable protective export packaging and timely seasonal restocking

I would love to send you our latest Zpress lookbook and wholesale price sheet. Which board sizes or constructions are most popular with your customers right now?

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '默认通用开发信（未匹配产品兜底）',
    match_contact_type: '',
    match_product_keywords: '',
    match_tag_keywords: '',
    language: 'en',
    priority: 10,
    is_default: 1,
    is_active: 1,
    description: '当客户尚未在 CardCRM 中指定产品分类且无其他规则命中时，自动使用此兜底开发信。',
    subject_template: 'Nice Connecting with You, {{greeting_name}} — {{sender_company}} Introduction',
    body_template: `Dear {{greeting_name}},

It was a pleasure getting your contact details{{company_clause}}.

I am {{sender_name}} from {{sender_company}}. {{product_interest_sentence}}We specialize in US & EU press-fit piping systems (Copper US, European 316L/304/Carbon Steel/Copper M & V), universal IPS systems (IPS GAS, Water, FKM, 316L, 304, IPS Valve, IPS Valve 316L), and industrial valves with strict factory quality control.

If {{company_or_team}} has any upcoming inquiries or would like our latest product catalog and quotation reference, simply reply to this email and I will follow up right away.

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
];

const HOLIDAY_TEMPLATES = [
  {
    name: '🎄 圣诞节与新年祝福（欧美及基督教文化国家）',
    template_type: 'holiday',
    holiday_key: 'christmas',
    target_countries: 'US,CA,GB,DE,FR,IT,ES,NL,PL,BE,CH,AT,SE,DK,NO,PT,EU,AU,NZ,BR,MX,ZA,SG',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于美国、加拿大、英国、德国、法国、意大利、西班牙、荷兰、澳大利亚等圣诞节庆祝国家/地区客户。',
    subject_template: "Merry Christmas & Warm Season's Greetings from {{sender_company}}",
    body_template: `Dear {{greeting_name}},

As the holiday season arrives, all of us at {{sender_company}} want to extend our warmest Christmas wishes to you and everyone at {{company_or_team}}.

Thank you sincerely for your trust, support, and partnership over the past year. May this joyful season bring peace, health, and wonderful moments with your family and loved ones, and may the coming year be filled with continued success and prosperity.

Wishing you a Merry Christmas and a Happy New Year!

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🕎 犹太节日 · 光明节祝福 Hanukkah（以色列/犹太客户）',
    template_type: 'holiday',
    holiday_key: 'jewish_hanukkah',
    target_countries: 'IL',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于以色列及犹太文化背景客户的光明节（Hanukkah / Festival of Lights）节日祝福。',
    subject_template: 'Chag Sameach! Warm Hanukkah Wishes from {{sender_company}}',
    body_template: `Dear {{greeting_name}},

Warmest wishes to you and everyone at {{company_or_team}} as you celebrate the Festival of Lights!

May this Hanukkah bring bright moments, peace, good health, and joyful gatherings with family and friends. We truly appreciate our connection with {{company_or_team}} and look forward to continuing our cooperation in the year ahead.

Chag Urim Sameach!

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🍎 犹太节日 · 犹太新年祝福 Rosh Hashanah（以色列/犹太客户）',
    template_type: 'holiday',
    holiday_key: 'jewish_rosh_hashanah',
    target_countries: 'IL',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于以色列及犹太文化背景客户的犹太新年（Rosh Hashanah，公历9-10月）祝福。',
    subject_template: "Shanah Tovah U'Metukah! Warm Rosh Hashanah Wishes from {{sender_company}}",
    body_template: `Dear {{greeting_name}},

As the Jewish New Year begins, everyone at {{sender_company}} wishes you and your team at {{company_or_team}} a sweet, healthy, and prosperous Rosh Hashanah.

Thank you for your valued partnership. May the new year bring abundance, peace, and great success to you and your loved ones.

Shanah Tovah U'Metukah!

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🍷 犹太节日 · 逾越节祝福 Passover / Pesach（以色列/犹太客户）',
    template_type: 'holiday',
    holiday_key: 'jewish_passover',
    target_countries: 'IL',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于以色列及犹太文化背景客户的逾越节（Passover / Pesach，春季）祝福。',
    subject_template: 'Chag Pesach Sameach! Warm Passover Wishes from {{sender_company}}',
    body_template: `Dear {{greeting_name}},

Wishing you and everyone at {{company_or_team}} a joyful and meaningful Passover!

May this spring season of renewal bring peace, warmth, and wonderful memories with family and friends. Thank you for being a valued partner of {{sender_company}}.

Chag Pesach Sameach!

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🎆 全球元旦 / 公历新年祝福（全部国家通用）',
    template_type: 'holiday',
    holiday_key: 'new_year',
    target_countries: 'ALL',
    language: 'en',
    priority: 45,
    is_default: 0,
    is_active: 1,
    description: '适用于全球所有国家和宗教文化客户的元旦 / 新年通用问候祝福。',
    subject_template: 'Happy New Year {{current_year}} — Warm Wishes from {{sender_company}}',
    body_template: `Dear {{greeting_name}},

Wishing you and everyone at {{company_or_team}} a very Happy New Year!

We truly value the opportunity to work together and appreciate your trust throughout the past year. May the new year bring good health, fresh opportunities, and continued growth to your business.

Looking forward to staying in touch and supporting your projects in {{current_year}}!

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🦃 北美感恩节祝福 Thanksgiving（美国/加拿大）',
    template_type: 'holiday',
    holiday_key: 'thanksgiving',
    target_countries: 'US,CA',
    language: 'en',
    priority: 45,
    is_default: 0,
    is_active: 1,
    description: '适用于美国（11月第4个周四）和加拿大（10月）客户的感恩节感谢问候。',
    subject_template: 'Happy Thanksgiving from All of Us at {{sender_company}}',
    body_template: `Dear {{greeting_name}},

During this Thanksgiving season, we want to share our genuine gratitude for your trust and partnership with {{sender_company}}.

Working with partners like {{company_or_team}} is truly something we are thankful for. Wishing you and your family a relaxing holiday filled with warmth, good food, and joyful moments.

Happy Thanksgiving!

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🧧 农历春节祝福 Chinese New Year（中国/港澳台/新加坡）',
    template_type: 'holiday',
    holiday_key: 'spring_festival',
    target_countries: 'CN,HK,TW,SG',
    language: 'en',
    priority: 45,
    is_default: 0,
    is_active: 1,
    description: '适用于中国大陆、中国香港、中国台湾、新加坡及华人客户的新春祝福。',
    subject_template: 'Warm Chinese New Year Wishes from {{sender_company}}',
    body_template: `Dear {{greeting_name}},

Warmest greetings for the Lunar New Year! On behalf of everyone at {{sender_company}}, we wish you and your team at {{company_or_team}} great health, happiness, and prosperity in the Year ahead.

Thank you for your continued support and cooperation. Wishing you a joyful Spring Festival with your family and a thriving new year of business!

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🌙 开斋节 / 宰牲节祝福 Eid Mubarak（中东及穆斯林国家）',
    template_type: 'holiday',
    holiday_key: 'eid',
    target_countries: 'AE,SA,TR',
    language: 'en',
    priority: 45,
    is_default: 0,
    is_active: 1,
    description: '适用于阿联酋、沙特阿拉伯、土耳其等中东/穆斯林文化国家客户的节日问候。',
    subject_template: 'Eid Mubarak! Warm Wishes from {{sender_company}}',
    body_template: `Dear {{greeting_name}},

Eid Mubarak to you and everyone at {{company_or_team}}!

May this blessed occasion bring peace, joy, health, and abundance to you and your loved ones. We deeply value our partnership and wish your business continued success.

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
];

function seedHolidayTemplates(db) {
  const insert = db.prepare(`
    INSERT INTO templates (
      name, match_contact_type, match_product_keywords, match_tag_keywords,
      template_type, holiday_key, target_countries,
      language, priority, is_default, is_active, description, subject_template, body_template
    ) VALUES (?, '', '', '', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const t of HOLIDAY_TEMPLATES) {
      insert.run(
        t.name,
        t.template_type,
        t.holiday_key,
        t.target_countries,
        t.language,
        t.priority,
        t.is_active,
        t.description,
        t.subject_template,
        t.body_template
      );
    }
  });
  tx();
}

const EVENT_TEMPLATES = [
  {
    name: '🏛️ 欧洲展会邀请（ISH / MCE / 欧洲行业展会）',
    template_type: 'event',
    holiday_key: 'expo_eu',
    target_countries: 'DE,GB,FR,IT,ES,NL,PL,BE,CH,AT,SE,DK,NO,PT,EU',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于德国、英国、法国、意大利、西班牙、荷兰等欧洲地区客户的展会邀约与展位预约。',
    subject_template: 'Invitation: Meet {{sender_company}} at [Exhibition Name, City & Dates] — {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

We are excited to share that {{sender_company}} will be exhibiting at [Exhibition Name] in [City, Country] from [Dates], at Booth [Booth No.].

Since {{company_or_team}} serves the European market, we would be delighted to welcome you to our booth to explore our latest European-standard press-fit piping systems (316L / 304 Stainless Steel, Carbon Steel, Copper M & V profiles), IPS series, and industrial valves with physical samples ready for hands-on inspection.

Highlights at our booth:
• Full European M-profile & V-profile compatibility and pressure-tested valve lines
• Latest 2026 technical catalog, new fittings sizes, and factory-direct container consolidation options
• One-on-one project discussion with our engineering & export team

Could we reserve a convenient time slot for a brief meeting with you at Booth [Booth No.]? Simply reply with your preferred date and time, and we will arrange everything in advance.

Looking forward to meeting you in Europe!

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🗽 美国展会邀请（AHR / WWETT / 北美行业展会）',
    template_type: 'event',
    holiday_key: 'expo_us',
    target_countries: 'US,CA',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于美国与加拿大北美地区客户的展会邀请（AHR Expo、WWETT 等）。',
    subject_template: 'Visit {{sender_company}} at [US Exhibition Name] ([City, Dates] · Booth [Booth No.]) — {{company_or_team}}',
    body_template: `Hi {{greeting_name}},

Hope everything is going great at {{company_or_team}}!

Our team from {{sender_company}} will be exhibiting at [Exhibition Name] in [City, State] from [Dates] at Booth [Booth No.], and we would love to invite you to stop by and connect in person.

We will be showcasing our US-standard Copper Press Fittings (Copper US), universal IPS Press Piping Systems (IPS GAS, Water, FKM, 316L/304), and press-end industrial valves engineered for North American commercial plumbing and HVAC contractors.

At our booth, you can:
• Inspect physical crimp samples and sealing profiles up close
• Pick up our latest North American specification catalog & price reference
• Discuss OEM/private-label programs and stocked warehouse supply options

Let me know which day works best for you so we can set aside dedicated time and sample kits for {{company_or_team}}.

See you at the show!

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🕌 中东展会邀请（Big 5 Global / WETEX / 中东行业展会）',
    template_type: 'event',
    holiday_key: 'expo_me',
    target_countries: 'AE,SA,IL,TR',
    language: 'en',
    priority: 50,
    is_default: 0,
    is_active: 1,
    description: '适用于阿联酋、沙特阿拉伯、以色列、土耳其等中东地区客户的展会拜访邀请。',
    subject_template: 'Invitation to Meet {{sender_company}} at [Middle East Exhibition Name] — Booth [Booth No.]',
    body_template: `Dear {{greeting_name}},

Greetings from {{sender_company}}!

We are pleased to invite you and your team at {{company_or_team}} to visit us at [Exhibition Name] in [Dubai / Riyadh / City] from [Dates], Hall [Hall], Booth [Booth No.].

As demand for reliable commercial plumbing, HVAC, gas, and industrial piping continues to grow across the Middle East, we are bringing a comprehensive display of our Copper, 316L/304 Stainless Steel, Carbon Steel press fittings, and high-pressure industrial valves.

We would welcome the opportunity to:
• Review upcoming project specs and technical certifications with {{company_or_team}}
• Share physical product samples and competitive CIF Middle East port pricing
• Schedule a private meeting at our booth or nearby hotel

Please let us know if you plan to attend the exhibition so we can reserve a meeting slot for you.

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🌏 其他大区域展会邀请（广交会 / 亚太 / 拉美与全球展会）',
    template_type: 'event',
    holiday_key: 'expo_global',
    target_countries: 'CN,HK,TW,SG,JP,KR,IN,AU,NZ,BR,MX,ZA,OTHER',
    language: 'en',
    priority: 45,
    is_default: 0,
    is_active: 1,
    description: '适用于亚太、澳洲、拉美、非洲及其他国际展会邀约（广交会 Canton Fair 等）。',
    subject_template: 'Meet {{sender_company}} at [Exhibition Name, City & Dates] — Invitation for {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

We hope you are doing well at {{company_or_team}}!

{{sender_company}} will be participating in [Exhibition Name] in [City, Country] from [Dates] at Booth [Booth No.], and we sincerely invite you to visit our stand.

During the exhibition, we will present our complete range of press-fit piping systems, industrial valves, and new product lines designed for international project standards—with full technical catalogs and trial samples available on site.

If you or your colleagues will be attending [Exhibition Name], please reply with your schedule so we can arrange a dedicated meeting time and prepare tailored materials for {{company_or_team}}.

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🏭 来访 ZEP 工厂邀请 · 产线考察与样品洽谈',
    template_type: 'event',
    holiday_key: 'visit_zep_factory',
    target_countries: 'ALL',
    language: 'en',
    priority: 55,
    is_default: 0,
    is_active: 1,
    description: '正式邀请全球各地客户莅临 ZEP 工厂参观产线、质检实验室并现场选品洽谈（全部国家适用）。',
    subject_template: 'Warm Invitation to Visit the ZEP Tech Factory & Showroom — {{company_or_team}}',
    body_template: `Dear {{greeting_name}},

On behalf of everyone at {{sender_company}}, we would like to extend a warm invitation for you and your team at {{company_or_team}} to visit our ZEP manufacturing facility in China at your convenience.

If you have upcoming travel plans to China—or are attending Canton Fair or other trade shows in the region—we would be honored to host you for a comprehensive factory tour, including:
• Live tour of our automated CNC machining, press-fitting forming, and valve assembly workshops
• Hands-on inspection of our pressure-testing laboratory and raw material QA process
• Direct technical & commercial discussions with our engineers and export team on custom OEM specifications and pricing

We will be glad to assist with official visa invitation letters (if needed), airport/high-speed rail pickup, hotel arrangements, and full itinerary support.

Please let us know your tentative travel dates so we can plan a smooth and productive visit for you.

Warm regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
  {
    name: '🤝 客户拜访与当面洽谈邀请 · 携样上门交流',
    template_type: 'event',
    holiday_key: 'visit_customer',
    target_countries: 'ALL',
    language: 'en',
    priority: 45,
    is_default: 0,
    is_active: 1,
    description: '当 ZEP 团队赴客户所在国家/区域出差参展时，主动预约上门拜访 {{company_or_team}} 并携样面谈。',
    subject_template: 'Visiting [City/Region] Soon — Would Love to Meet {{company_or_team}} in Person',
    body_template: `Dear {{greeting_name}},

Our team from {{sender_company}} will be traveling to [City / Country] from [Dates] to meet partners and visit local projects.

Since {{company_or_team}} is an important contact for us in {{country_name}}, I would love to take this opportunity to stop by your office or meet briefly for coffee at your convenience. I can bring along physical press-fit piping and valve samples as well as our latest technical catalog for your evaluation.

Even a 20–30 minute face-to-face introduction would be great to understand your current projects and see how we can support your future supply needs.

Which day or time window during [Dates] might work best for you?

Best regards,
{{sender_name}}
{{sender_company}}
{{sender_signature}}`,
  },
];

function seedEventTemplates(db) {
  const insert = db.prepare(`
    INSERT INTO templates (
      name, match_contact_type, match_product_keywords, match_tag_keywords,
      template_type, holiday_key, target_countries,
      language, priority, is_default, is_active, description, subject_template, body_template
    ) VALUES (?, '', '', '', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const t of EVENT_TEMPLATES) {
      insert.run(
        t.name,
        t.template_type,
        t.holiday_key,
        t.target_countries,
        t.language,
        t.priority,
        t.is_active,
        t.description,
        t.subject_template,
        t.body_template
      );
    }
  });
  tx();
}

function seedDefaultTemplates(db) {
  const insert = db.prepare(`
    INSERT INTO templates (
      name, match_contact_type, match_product_keywords, match_tag_keywords,
      language, priority, is_default, is_active, description, subject_template, body_template
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const t of DEFAULT_TEMPLATES) {
      insert.run(
        t.name,
        t.match_contact_type,
        t.match_product_keywords,
        t.match_tag_keywords,
        t.language,
        t.priority,
        t.is_default,
        t.is_active,
        t.description,
        t.subject_template,
        t.body_template
      );
    }
  });
  tx();
}

function sameNameList(actual, expected) {
  return actual.length === expected.length && actual.every((name, idx) => name === expected[idx]);
}

export function initOutreachDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      match_contact_type TEXT DEFAULT '',
      match_product_keywords TEXT DEFAULT '',
      match_tag_keywords TEXT DEFAULT '',
      language TEXT DEFAULT 'en',
      priority INTEGER DEFAULT 100,
      is_default INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      description TEXT DEFAULT '',
      subject_template TEXT NOT NULL,
      body_template TEXT NOT NULL,
      html_template TEXT DEFAULT '',
      attachment_ids TEXT DEFAULT '',
      template_type TEXT DEFAULT 'outreach',
      holiday_key TEXT DEFAULT '',
      target_countries TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customer_country_overrides (
      customer_id INTEGER PRIMARY KEY,
      country_code TEXT NOT NULL,
      country_name TEXT DEFAULT '',
      source TEXT DEFAULT 'manual',
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customer_social_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      platform TEXT DEFAULT 'social',
      url TEXT NOT NULL,
      label TEXT DEFAULT '',
      source TEXT DEFAULT 'manual',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(customer_id, url)
    );
    CREATE INDEX IF NOT EXISTS idx_social_links_customer ON customer_social_links(customer_id);

    CREATE TABLE IF NOT EXISTS customer_geo_locations (
      customer_id INTEGER PRIMARY KEY,
      address_input TEXT DEFAULT '',
      address_hash TEXT DEFAULT '',
      query_used TEXT DEFAULT '',
      formatted_address TEXT DEFAULT '',
      lat REAL,
      lng REAL,
      precision TEXT DEFAULT 'unknown',
      source TEXT DEFAULT 'auto',
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT DEFAULT 'application/octet-stream',
      size INTEGER DEFAULT 0,
      file_path TEXT NOT NULL,
      content_id TEXT DEFAULT '',
      is_inline INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS send_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT DEFAULT '',
      customer_id INTEGER NOT NULL,
      customer_name TEXT DEFAULT '',
      customer_company TEXT DEFAULT '',
      customer_email TEXT DEFAULT '',
      contact_type TEXT DEFAULT '',
      needed_product TEXT DEFAULT '',
      template_id INTEGER,
      template_name TEXT DEFAULT '',
      match_reason TEXT DEFAULT '',
      subject TEXT DEFAULT '',
      body TEXT DEFAULT '',
      attachments_json TEXT DEFAULT '[]',
      status TEXT NOT NULL CHECK(status IN ('sent', 'simulated', 'failed')),
      error_message TEXT DEFAULT '',
      message_id TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sender_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      sender_name TEXT DEFAULT '',
      sender_company TEXT DEFAULT 'ZEP Tech',
      reply_to TEXT DEFAULT '',
      signature TEXT DEFAULT '',
      smtp_host TEXT NOT NULL,
      smtp_port INTEGER DEFAULT 465,
      smtp_secure INTEGER DEFAULT 1,
      smtp_user TEXT NOT NULL,
      smtp_pass TEXT NOT NULL,
      imap_host TEXT DEFAULT '',
      imap_port INTEGER DEFAULT 993,
      imap_secure INTEGER DEFAULT 1,
      imap_user TEXT DEFAULT '',
      imap_pass TEXT DEFAULT '',
      bound_categories TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'sales' CHECK(role IN ('admin', 'sales')),
      password_hash TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS cc_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT DEFAULT '',
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      note TEXT DEFAULT '',
      auto_check INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS followup_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      step_order INTEGER NOT NULL,
      delay_days INTEGER NOT NULL DEFAULT 3,
      name TEXT DEFAULT '',
      subject_prefix TEXT DEFAULT 'Re: ',
      body_template TEXT NOT NULL,
      include_quote INTEGER DEFAULT 1,
      is_active INTEGER DEFAULT 1,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL,
      customer_name TEXT DEFAULT '',
      customer_company TEXT DEFAULT '',
      customer_email TEXT NOT NULL,
      root_log_id INTEGER,
      last_log_id INTEGER,
      root_message_id TEXT DEFAULT '',
      last_message_id TEXT DEFAULT '',
      references_header TEXT DEFAULT '',
      original_subject TEXT DEFAULT '',
      original_body TEXT DEFAULT '',
      original_sent_at TEXT DEFAULT '',
      last_contact_at TEXT DEFAULT '',
      sender_account_id INTEGER,
      sender_email TEXT DEFAULT '',
      sender_name TEXT DEFAULT '',
      template_id INTEGER,
      current_round INTEGER DEFAULT 0,
      max_rounds INTEGER DEFAULT 3,
      custom_interval_days INTEGER,
      next_followup_at TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'deferred', 'paused', 'replied', 'bounced', 'completed', 'canceled')),
      reply_intent TEXT DEFAULT '',
      reply_subject TEXT DEFAULT '',
      reply_snippet TEXT DEFAULT '',
      reply_message_id TEXT DEFAULT '',
      replied_at TEXT DEFAULT '',
      defer_until TEXT DEFAULT '',
      bounce_reason TEXT DEFAULT '',
      last_error TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS inbound_reply_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      followup_id INTEGER,
      customer_id INTEGER,
      account_email TEXT DEFAULT '',
      imap_uid INTEGER DEFAULT 0,
      message_id TEXT DEFAULT '',
      in_reply_to TEXT DEFAULT '',
      from_email TEXT DEFAULT '',
      subject TEXT DEFAULT '',
      body_snippet TEXT DEFAULT '',
      received_at TEXT DEFAULT '',
      intent TEXT DEFAULT 'unrelated',
      confidence REAL DEFAULT 0,
      ai_reason TEXT DEFAULT '',
      action_taken TEXT DEFAULT '',
      notified_emails TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_logs_customer ON send_logs(customer_id);
    CREATE INDEX IF NOT EXISTS idx_logs_status ON send_logs(status);
    CREATE INDEX IF NOT EXISTS idx_logs_batch ON send_logs(batch_id);
    CREATE INDEX IF NOT EXISTS idx_templates_type ON templates(match_contact_type);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_followups_status ON followups(status, next_followup_at);
    CREATE INDEX IF NOT EXISTS idx_followups_customer ON followups(customer_id);
    CREATE INDEX IF NOT EXISTS idx_inbound_msgid ON inbound_reply_events(account_email, message_id);
  `);

  // Safe schema migrations for existing outreach.db
  const senderCols = db.prepare('PRAGMA table_info(sender_accounts)').all().map((c) => c.name);
  if (!senderCols.includes('imap_host')) db.exec("ALTER TABLE sender_accounts ADD COLUMN imap_host TEXT DEFAULT ''");
  if (!senderCols.includes('imap_port')) db.exec('ALTER TABLE sender_accounts ADD COLUMN imap_port INTEGER DEFAULT 993');
  if (!senderCols.includes('imap_secure')) db.exec('ALTER TABLE sender_accounts ADD COLUMN imap_secure INTEGER DEFAULT 1');
  if (!senderCols.includes('imap_user')) db.exec("ALTER TABLE sender_accounts ADD COLUMN imap_user TEXT DEFAULT ''");
  if (!senderCols.includes('imap_pass')) db.exec("ALTER TABLE sender_accounts ADD COLUMN imap_pass TEXT DEFAULT ''");

  // Rebuild followups table cleanly if older CHECK constraint lacks 'deferred' / 'bounced'
  const fuTbl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='followups'").get();
  if (fuTbl?.sql && (!fuTbl.sql.includes("'bounced'") || !fuTbl.sql.includes("'deferred'"))) {
    const oldCols = db.prepare('PRAGMA table_info(followups)').all().map((c) => c.name);
    const hasCol = (name, fallback = "''") => (oldCols.includes(name) ? name : `${fallback} AS ${name}`);
    db.exec(`
      CREATE TABLE followups_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL,
        customer_name TEXT DEFAULT '',
        customer_company TEXT DEFAULT '',
        customer_email TEXT NOT NULL,
        root_log_id INTEGER,
        last_log_id INTEGER,
        root_message_id TEXT DEFAULT '',
        last_message_id TEXT DEFAULT '',
        references_header TEXT DEFAULT '',
        original_subject TEXT DEFAULT '',
        original_body TEXT DEFAULT '',
        original_sent_at TEXT DEFAULT '',
        last_contact_at TEXT DEFAULT '',
        sender_account_id INTEGER,
        sender_email TEXT DEFAULT '',
        sender_name TEXT DEFAULT '',
        template_id INTEGER,
        current_round INTEGER DEFAULT 0,
        max_rounds INTEGER DEFAULT 3,
        custom_interval_days INTEGER,
        next_followup_at TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'deferred', 'paused', 'replied', 'bounced', 'completed', 'canceled')),
        reply_intent TEXT DEFAULT '',
        reply_subject TEXT DEFAULT '',
        reply_snippet TEXT DEFAULT '',
        reply_message_id TEXT DEFAULT '',
        replied_at TEXT DEFAULT '',
        defer_until TEXT DEFAULT '',
        bounce_reason TEXT DEFAULT '',
        last_error TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
      INSERT INTO followups_migrated (
        id, customer_id, customer_name, customer_company, customer_email,
        root_log_id, last_log_id, root_message_id, last_message_id, references_header,
        original_subject, original_body, original_sent_at, last_contact_at,
        sender_account_id, sender_email, sender_name, template_id,
        current_round, max_rounds, custom_interval_days, next_followup_at, status,
        last_error, created_at, updated_at
      )
      SELECT
        id, customer_id, customer_name, customer_company, customer_email,
        root_log_id, last_log_id, root_message_id, last_message_id, references_header,
        original_subject, original_body, original_sent_at,
        ${hasCol('last_contact_at', 'COALESCE(NULLIF(original_sent_at, \'\'), updated_at)')},
        sender_account_id, sender_email, sender_name, template_id,
        current_round, max_rounds, custom_interval_days, next_followup_at, status,
        last_error, created_at, updated_at
      FROM followups;
      DROP TABLE followups;
      ALTER TABLE followups_migrated RENAME TO followups;
      CREATE INDEX IF NOT EXISTS idx_followups_status ON followups(status, next_followup_at);
      CREATE INDEX IF NOT EXISTS idx_followups_customer ON followups(customer_id);
    `);
  }
  const fuCols = db.prepare('PRAGMA table_info(followups)').all().map((c) => c.name);
  if (!fuCols.includes('last_contact_at')) db.exec("ALTER TABLE followups ADD COLUMN last_contact_at TEXT DEFAULT ''");
  if (!fuCols.includes('reply_intent')) db.exec("ALTER TABLE followups ADD COLUMN reply_intent TEXT DEFAULT ''");
  if (!fuCols.includes('reply_subject')) db.exec("ALTER TABLE followups ADD COLUMN reply_subject TEXT DEFAULT ''");
  if (!fuCols.includes('reply_snippet')) db.exec("ALTER TABLE followups ADD COLUMN reply_snippet TEXT DEFAULT ''");
  if (!fuCols.includes('reply_message_id')) db.exec("ALTER TABLE followups ADD COLUMN reply_message_id TEXT DEFAULT ''");
  if (!fuCols.includes('replied_at')) db.exec("ALTER TABLE followups ADD COLUMN replied_at TEXT DEFAULT ''");
  if (!fuCols.includes('defer_until')) db.exec("ALTER TABLE followups ADD COLUMN defer_until TEXT DEFAULT ''");
  if (!fuCols.includes('bounce_reason')) db.exec("ALTER TABLE followups ADD COLUMN bounce_reason TEXT DEFAULT ''");
  db.exec(
    "UPDATE followups SET last_contact_at = COALESCE(NULLIF(original_sent_at, ''), updated_at, created_at) WHERE TRIM(COALESCE(last_contact_at, '')) = ''"
  );
  const tplCols = db.prepare('PRAGMA table_info(templates)').all().map((c) => c.name);
  if (!tplCols.includes('default_sender_id')) {
    db.exec('ALTER TABLE templates ADD COLUMN default_sender_id INTEGER');
  }
  if (!tplCols.includes('html_template')) {
    db.exec("ALTER TABLE templates ADD COLUMN html_template TEXT DEFAULT ''");
  }
  if (!tplCols.includes('template_type')) {
    db.exec("ALTER TABLE templates ADD COLUMN template_type TEXT DEFAULT 'outreach'");
  }
  if (!tplCols.includes('holiday_key')) {
    db.exec("ALTER TABLE templates ADD COLUMN holiday_key TEXT DEFAULT ''");
  }
  if (!tplCols.includes('target_countries')) {
    db.exec("ALTER TABLE templates ADD COLUMN target_countries TEXT DEFAULT ''");
  }
  const attCols = db.prepare('PRAGMA table_info(attachments)').all().map((c) => c.name);
  if (!attCols.includes('content_id')) {
    db.exec("ALTER TABLE attachments ADD COLUMN content_id TEXT DEFAULT ''");
  }
  if (!attCols.includes('is_inline')) {
    db.exec('ALTER TABLE attachments ADD COLUMN is_inline INTEGER DEFAULT 0');
  }
  const logCols = db.prepare('PRAGMA table_info(send_logs)').all().map((c) => c.name);
  if (!logCols.includes('sender_account_id')) {
    db.exec('ALTER TABLE send_logs ADD COLUMN sender_account_id INTEGER');
  }
  if (!logCols.includes('sender_account_name')) {
    db.exec("ALTER TABLE send_logs ADD COLUMN sender_account_name TEXT DEFAULT ''");
  }
  if (!logCols.includes('sender_email')) {
    db.exec("ALTER TABLE send_logs ADD COLUMN sender_email TEXT DEFAULT ''");
  }
  if (!logCols.includes('sent_by')) {
    db.exec("ALTER TABLE send_logs ADD COLUMN sent_by TEXT DEFAULT ''");
  }
  if (!logCols.includes('followup_round')) {
    db.exec('ALTER TABLE send_logs ADD COLUMN followup_round INTEGER DEFAULT 0');
  }
  if (!logCols.includes('in_reply_to')) {
    db.exec("ALTER TABLE send_logs ADD COLUMN in_reply_to TEXT DEFAULT ''");
  }
  if (!logCols.includes('cc_emails')) {
    db.exec("ALTER TABLE send_logs ADD COLUMN cc_emails TEXT DEFAULT ''");
  }

  const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (userCount === 0) {
    db.prepare(
      'INSERT INTO users (email, name, role, password_hash, active) VALUES (?, ?, ?, ?, 1)'
    ).run('kanranhu@zep-tech.net', '管理员', 'admin', hashPassword('62790100'));
  }

  const stepCount = db.prepare('SELECT COUNT(*) AS cnt FROM followup_steps').get().cnt;
  if (stepCount === 0) {
    const insStep = db.prepare(`
      INSERT INTO followup_steps (step_order, delay_days, name, subject_prefix, body_template, include_quote, is_active)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    insStep.run(
      1,
      3,
      '第 1 次跟踪回复（首次发送后 3 天）',
      'Re: ',
      `Hi {{greeting_name}},

Just following up on my previous email below to make sure it didn't get buried in your inbox.

If {{company_or_team}} is currently reviewing options for {{needed_product_or_default}}, I would be happy to send over our dimension chart, samples, or latest price sheet.

Best regards,
{{sender_name}}
{{sender_company}}`
    , 1);
    insStep.run(
      2,
      7,
      '第 2 次跟踪回复（第 1 次后 7 天）',
      'Re: ',
      `Dear {{greeting_name}},

Wanted to check back briefly regarding {{needed_product_or_default}} for {{company_or_team}}.

We can support flexible trial order quantities, fast lead times, and OEM/ODM customization. Would it be helpful if I put together a quick reference quotation for your target sizes?

Best regards,
{{sender_name}}
{{sender_company}}`
    , 1);
    insStep.run(
      3,
      14,
      '第 3 次礼貌收尾跟进（第 2 次后 14 天）',
      'Re: ',
      `Hi {{greeting_name}},

I understand things can get busy—just leaving one last note on this thread in case {{company_or_team}} revisits {{needed_product_or_default}} sourcing later this quarter.

Feel free to reply to this email anytime and I will be glad to assist.

Best regards,
{{sender_name}}
{{sender_company}}`
    , 1);
  }

  const tplCount = db.prepare('SELECT COUNT(*) AS cnt FROM templates').get().cnt;
  if (tplCount === 0) {
    seedDefaultTemplates(db);
  } else {
    const logCount = db.prepare('SELECT COUNT(*) AS cnt FROM send_logs').get().cnt;
    const rows = db.prepare('SELECT name, match_product_keywords FROM templates ORDER BY id ASC').all();
    const existingNames = rows.map((r) => r.name);
    const isOldV1OrV2 =
      sameNameList(existingNames, LEGACY_V1_SEED_NAMES) || sameNameList(existingNames, LEGACY_V2_SEED_NAMES);
    const isOldV3WithoutIpsValves =
      sameNameList(existingNames, LEGACY_V3_SEED_NAMES) &&
      !String(rows[2]?.match_product_keywords || '').includes('IPS Valve');

    if (logCount === 0 && (isOldV1OrV2 || isOldV3WithoutIpsValves)) {
      db.prepare("DELETE FROM templates WHERE COALESCE(template_type, 'outreach') NOT IN ('holiday', 'event')").run();
      seedDefaultTemplates(db);
    }
  }

  const holidayCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM templates WHERE template_type = 'holiday'")
    .get().cnt;
  if (holidayCount === 0) {
    seedHolidayTemplates(db);
  }

  const eventCount = db
    .prepare("SELECT COUNT(*) AS cnt FROM templates WHERE template_type = 'event'")
    .get().cnt;
  if (eventCount === 0) {
    seedEventTemplates(db);
  }

  return new OutreachStore(db);
}

const TEMPLATE_FIELDS = [
  'name',
  'match_contact_type',
  'match_product_keywords',
  'match_tag_keywords',
  'template_type',
  'holiday_key',
  'target_countries',
  'language',
  'priority',
  'is_default',
  'is_active',
  'description',
  'subject_template',
  'body_template',
  'html_template',
  'attachment_ids',
  'default_sender_id',
];

export class OutreachStore {
  constructor(db) {
    this.db = db;
  }

  close() {
    this.db.close();
  }

  listTemplates({ activeOnly = false } = {}) {
    const sql = activeOnly
      ? 'SELECT * FROM templates WHERE is_active = 1 ORDER BY priority DESC, id ASC'
      : 'SELECT * FROM templates ORDER BY is_active DESC, priority DESC, id ASC';
    return this.db.prepare(sql).all();
  }

  getTemplate(id) {
    return this.db.prepare('SELECT * FROM templates WHERE id = ?').get(Number(id));
  }

  createTemplate(data = {}) {
    const name = String(data.name || '').trim();
    const subject = String(data.subject_template || '').trim();
    const htmlBody = String(data.html_template || '').trim();
    const body = String(data.body_template || '').trim() || (htmlBody ? htmlToPlainText(htmlBody) : '');
    if (!name) throw new Error('模板名称不能为空');
    if (!subject) throw new Error('邮件主题模板不能为空');
    if (!body && !htmlBody) throw new Error('邮件正文模板不能为空');

    const isDefault = data.is_default ? 1 : 0;
    const tx = this.db.transaction(() => {
      if (isDefault) {
        this.db.prepare('UPDATE templates SET is_default = 0').run();
      }
      const info = this.db
        .prepare(`
          INSERT INTO templates (
            name, match_contact_type, match_product_keywords, match_tag_keywords,
            template_type, holiday_key, target_countries,
            language, priority, is_default, is_active, description,
            subject_template, body_template, html_template, attachment_ids, default_sender_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          name,
          String(data.match_contact_type || '').trim(),
          String(data.match_product_keywords || '').trim(),
          String(data.match_tag_keywords || '').trim(),
          ['outreach', 'holiday', 'event'].includes(String(data.template_type || 'outreach').trim())
            ? String(data.template_type).trim()
            : 'outreach',
          String(data.holiday_key || '').trim(),
          String(data.target_countries || '').trim(),
          String(data.language || 'en').trim() || 'en',
          Number.isFinite(Number(data.priority)) ? Number(data.priority) : 100,
          isDefault,
          data.is_active === false || data.is_active === 0 ? 0 : 1,
          String(data.description || '').trim(),
          subject,
          body,
          htmlBody,
          String(data.attachment_ids || '').trim(),
          data.default_sender_id ? Number(data.default_sender_id) : null
        );
      return this.getTemplate(info.lastInsertRowid);
    });
    return tx();
  }

  updateTemplate(id, data = {}) {
    const existing = this.getTemplate(id);
    if (!existing) return null;

    const updates = [];
    const values = [];
    for (const field of TEMPLATE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(data, field)) continue;
      let val = data[field];
      if (field === 'priority') val = Number.isFinite(Number(val)) ? Number(val) : existing.priority;
      else if (field === 'is_default' || field === 'is_active') val = val ? 1 : 0;
      else if (field === 'default_sender_id') val = val ? Number(val) : null;
      else val = String(val ?? '').trim();
      updates.push(`${field} = ?`);
      values.push(val);
    }

    if (!updates.length) return existing;

    const tx = this.db.transaction(() => {
      if (data.is_default) {
        this.db.prepare('UPDATE templates SET is_default = 0 WHERE id != ?').run(existing.id);
      }
      updates.push("updated_at = datetime('now', 'localtime')");
      values.push(existing.id);
      this.db.prepare(`UPDATE templates SET ${updates.join(', ')} WHERE id = ?`).run(...values);
      return this.getTemplate(existing.id);
    });
    return tx();
  }

  deleteTemplate(id) {
    const existing = this.getTemplate(id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM templates WHERE id = ?').run(existing.id);
    return true;
  }

  // Attachments
  listAttachments() {
    return this.db.prepare('SELECT * FROM attachments ORDER BY id DESC').all();
  }

  getAttachment(id) {
    return this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(id));
  }

  getAttachmentsByIds(ids = []) {
    const clean = ids.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
    if (!clean.length) return [];
    const placeholders = clean.map(() => '?').join(', ');
    return this.db.prepare(`SELECT * FROM attachments WHERE id IN (${placeholders})`).all(...clean);
  }

  createAttachment({ original_name, stored_name, mime_type, size, file_path, content_id = '', is_inline = 0 }) {
    const info = this.db
      .prepare(
        'INSERT INTO attachments (original_name, stored_name, mime_type, size, file_path, content_id, is_inline) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        original_name,
        stored_name,
        mime_type || 'application/octet-stream',
        Number(size || 0),
        file_path,
        String(content_id || '').trim(),
        is_inline ? 1 : 0
      );
    return this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(info.lastInsertRowid);
  }

  deleteAttachment(id) {
    const numId = Number(id);
    const row = this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(numId);
    if (!row) return null;

    const stripDeadImg = (html = '') =>
      String(html || '')
        .replace(
          new RegExp(`<p\\b[^>]*>\\s*<img\\b[^>]*src=["'][^"']*\\/api\\/attachments\\/${numId}\\/content[^"']*["'][^>]*>\\s*<\\/p>`, 'gi'),
          ''
        )
        .replace(
          new RegExp(`<div\\b[^>]*>\\s*<img\\b[^>]*src=["'][^"']*\\/api\\/attachments\\/${numId}\\/content[^"']*["'][^>]*>\\s*<\\/div>`, 'gi'),
          ''
        )
        .replace(
          new RegExp(`<img\\b[^>]*src=["'][^"']*\\/api\\/attachments\\/${numId}\\/content[^"']*["'][^>]*>`, 'gi'),
          ''
        )
        .trim();

    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM attachments WHERE id = ?').run(row.id);

      // Clean deleted attachment id and dead <img> references from all templates
      const tpls = this.db.prepare('SELECT id, attachment_ids, html_template FROM templates').all();
      const updTpl = this.db.prepare('UPDATE templates SET attachment_ids = ?, html_template = ? WHERE id = ?');
      for (const t of tpls) {
        const ids = String(t.attachment_ids || '')
          .split(/[,，]/)
          .map((x) => x.trim())
          .filter((x) => x && Number(x) !== numId);
        const nextIds = ids.join(', ');
        const nextHtml = stripDeadImg(t.html_template || '');
        if (nextIds !== String(t.attachment_ids || '').trim() || nextHtml !== String(t.html_template || '').trim()) {
          updTpl.run(nextIds, nextHtml, t.id);
        }
      }

      // Clean dead signature <img> references from sender_accounts & global settings
      const senders = this.db.prepare('SELECT id, signature FROM sender_accounts').all();
      const updSnd = this.db.prepare('UPDATE sender_accounts SET signature = ? WHERE id = ?');
      for (const s of senders) {
        const nextSig = stripDeadImg(s.signature || '');
        if (nextSig !== String(s.signature || '').trim()) {
          updSnd.run(nextSig, s.id);
        }
      }
      const sigSetting = this.db.prepare("SELECT value FROM settings WHERE key = 'signature'").get();
      if (sigSetting?.value) {
        const nextGlobalSig = stripDeadImg(sigSetting.value);
        if (nextGlobalSig !== sigSetting.value) {
          this.db.prepare("UPDATE settings SET value = ? WHERE key = 'signature'").run(nextGlobalSig);
        }
      }
    });
    tx();
    return row;
  }

  // Send logs
  logSend(entry) {
    const info = this.db
      .prepare(`
        INSERT INTO send_logs (
          batch_id, customer_id, customer_name, customer_company, customer_email,
          contact_type, needed_product, template_id, template_name, match_reason,
          subject, body, attachments_json, status, error_message, message_id,
          sender_account_id, sender_account_name, sender_email, sent_by,
          followup_round, in_reply_to, cc_emails
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        String(entry.batch_id || ''),
        Number(entry.customer_id),
        String(entry.customer_name || ''),
        String(entry.customer_company || ''),
        String(entry.customer_email || ''),
        String(entry.contact_type || ''),
        String(entry.needed_product || ''),
        entry.template_id ? Number(entry.template_id) : null,
        String(entry.template_name || ''),
        String(entry.match_reason || ''),
        String(entry.subject || ''),
        String(entry.body || ''),
        JSON.stringify(entry.attachments || []),
        entry.status,
        String(entry.error_message || ''),
        String(entry.message_id || ''),
        entry.sender_account_id ? Number(entry.sender_account_id) : null,
        String(entry.sender_account_name || ''),
        String(entry.sender_email || ''),
        String(entry.sent_by || ''),
        Number(entry.followup_round || 0),
        String(entry.in_reply_to || ''),
        String(entry.cc_emails || '')
      );
    return this.db.prepare('SELECT * FROM send_logs WHERE id = ?').get(info.lastInsertRowid);
  }

  // Sender Accounts (多发件指定邮箱管理)
  listSenderAccounts({ activeOnly = false } = {}) {
    const sql = activeOnly
      ? 'SELECT * FROM sender_accounts WHERE is_active = 1 ORDER BY is_default DESC, id ASC'
      : 'SELECT * FROM sender_accounts ORDER BY is_active DESC, is_default DESC, id ASC';
    return this.db.prepare(sql).all();
  }

  getSenderAccount(id) {
    if (!id) return null;
    return this.db.prepare('SELECT * FROM sender_accounts WHERE id = ?').get(Number(id));
  }

  createSenderAccount(data = {}) {
    const name = String(data.name || '').trim();
    const email = String(data.email || data.smtp_user || '').trim();
    const smtpHost = String(data.smtp_host || '').trim();
    const smtpUser = String(data.smtp_user || email).trim();
    const smtpPass = String(data.smtp_pass || '').trim();
    if (!name) throw new Error('发件邮箱名称不能为空');
    if (!email || !email.includes('@')) throw new Error('请输入有效的发件邮箱地址');
    if (!smtpHost || !smtpUser || !smtpPass) {
      throw new Error('请填写完整的 SMTP 服务器、登录账号和授权码/密码');
    }

    const existingCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM sender_accounts').get().cnt;
    const isDefault = data.is_default || existingCount === 0 ? 1 : 0;

    const tx = this.db.transaction(() => {
      if (isDefault) {
        this.db.prepare('UPDATE sender_accounts SET is_default = 0').run();
      }
      const info = this.db
        .prepare(`
          INSERT INTO sender_accounts (
            name, email, sender_name, sender_company, reply_to, signature,
            smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass,
            imap_host, imap_port, imap_secure, imap_user, imap_pass,
            bound_categories, is_default, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          name,
          email,
          String(data.sender_name || name).trim(),
          String(data.sender_company || 'ZEP Tech').trim(),
          String(data.reply_to || '').trim(),
          String(data.signature || ''),
          smtpHost,
          Number(data.smtp_port) || 465,
          data.smtp_secure === false || data.smtp_secure === 'false' || data.smtp_secure === 0 ? 0 : 1,
          smtpUser,
          smtpPass,
          String(data.imap_host || '').trim(),
          Number(data.imap_port) || 993,
          data.imap_secure === false || data.imap_secure === 'false' || data.imap_secure === 0 ? 0 : 1,
          String(data.imap_user || '').trim(),
          String(data.imap_pass || '').trim(),
          String(data.bound_categories || '').trim(),
          isDefault,
          data.is_active === false || data.is_active === 0 ? 0 : 1
        );
      return this.getSenderAccount(info.lastInsertRowid);
    });
    return tx();
  }

  updateSenderAccount(id, data = {}) {
    const existing = this.getSenderAccount(id);
    if (!existing) return null;

    const fields = [
      'name',
      'email',
      'sender_name',
      'sender_company',
      'reply_to',
      'signature',
      'smtp_host',
      'smtp_port',
      'smtp_secure',
      'smtp_user',
      'smtp_pass',
      'imap_host',
      'imap_port',
      'imap_secure',
      'imap_user',
      'imap_pass',
      'bound_categories',
      'is_default',
      'is_active',
    ];

    const updates = [];
    const values = [];
    for (const f of fields) {
      if (!Object.prototype.hasOwnProperty.call(data, f)) continue;
      let val = data[f];
      if ((f === 'smtp_pass' || f === 'imap_pass') && (!val || String(val).includes('••••'))) continue;
      if (f === 'smtp_port' || f === 'imap_port') val = Number(val) || existing[f];
      else if (f === 'smtp_secure' || f === 'imap_secure' || f === 'is_default' || f === 'is_active') {
        val = val === true || val === 'true' || val === 1 || val === '1' ? 1 : 0;
      } else if (f !== 'signature') {
        val = String(val ?? '').trim();
      } else {
        val = String(val ?? '');
      }
      updates.push(`${f} = ?`);
      values.push(val);
    }

    if (!updates.length) return existing;

    const tx = this.db.transaction(() => {
      if (data.is_default) {
        this.db.prepare('UPDATE sender_accounts SET is_default = 0 WHERE id != ?').run(existing.id);
      }
      updates.push("updated_at = datetime('now', 'localtime')");
      values.push(existing.id);
      this.db.prepare(`UPDATE sender_accounts SET ${updates.join(', ')} WHERE id = ?`).run(...values);
      return this.getSenderAccount(existing.id);
    });
    return tx();
  }

  deleteSenderAccount(id) {
    const existing = this.getSenderAccount(id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM sender_accounts WHERE id = ?').run(existing.id);
    return true;
  }

  resolveSenderAccount({ explicitSenderId = null, analyzedCustomer = null, template = null } = {}) {
    const activeAccounts = this.listSenderAccounts({ activeOnly: true });
    if (!activeAccounts.length) return null;

    if (explicitSenderId) {
      const hit = activeAccounts.find((a) => a.id === Number(explicitSenderId));
      if (hit) return { account: hit, reason: '手动指定发件邮箱' };
    }

    if (analyzedCustomer?.assigned_sender_id) {
      const hit = activeAccounts.find((a) => a.id === Number(analyzedCustomer.assigned_sender_id));
      if (hit) return { account: hit, reason: '客户分析库指定邮箱' };
    }

    if (template?.default_sender_id) {
      const hit = activeAccounts.find((a) => a.id === Number(template.default_sender_id));
      if (hit) return { account: hit, reason: '模板绑定发件邮箱' };
    }

    // Score sender accounts by bound_categories against recommended_category, template name, contact_type, and market_region
    const recCat = String(analyzedCustomer?.recommended_category || '').trim().toLowerCase();
    const tplName = String(template?.name || '').trim().toLowerCase();
    const contactType = String(analyzedCustomer?.contact_type || '').trim().toLowerCase();
    const region = String(analyzedCustomer?.market_region || '').trim().toLowerCase();

    let best = null;
    for (const acc of activeAccounts) {
      const cats = String(acc.bound_categories || '')
        .split(/[,，]/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!cats.length) continue;

      let score = 0;
      for (const cat of cats) {
        if (recCat && (recCat === cat || recCat.startsWith(cat))) score += 1000;
        else if (recCat && recCat.includes(cat)) score += 600;

        if (tplName && (tplName === cat || tplName.startsWith(cat))) score += 500;
        else if (tplName && tplName.includes(cat)) score += 120;

        if (contactType && contactType.includes(cat)) score += 400;
        if (region && region === cat) score += 80;
        else if (region && region.includes(cat)) score += 20;
      }

      if (score > 0 && (!best || score > best.score)) {
        best = { account: acc, score, reason: `按分类自动路由 (${acc.bound_categories})` };
      }
    }
    if (best) {
      return { account: best.account, reason: best.reason };
    }

    const def = activeAccounts.find((a) => a.is_default) || activeAccounts[0];
    return { account: def, reason: '默认发件邮箱' };
  }

  listSendLogs({ status = '', customer_id = null, q = '', limit = 200, offset = 0 } = {}) {
    const where = [];
    const params = [];
    if (status && String(status).trim()) {
      where.push('status = ?');
      params.push(String(status).trim());
    }
    if (customer_id) {
      where.push('customer_id = ?');
      params.push(Number(customer_id));
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push('(customer_name LIKE ? OR customer_company LIKE ? OR customer_email LIKE ? OR template_name LIKE ? OR subject LIKE ?)');
      for (let i = 0; i < 5; i++) params.push(like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sql = `SELECT * FROM send_logs ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));
    return this.db.prepare(sql).all(...params);
  }

  getLastSentMap() {
    const rows = this.db
      .prepare(`
        SELECT l.*
        FROM send_logs l
        INNER JOIN (
          SELECT customer_id, MAX(id) AS max_id
          FROM send_logs
          WHERE status IN ('sent', 'simulated')
          GROUP BY customer_id
        ) latest ON l.id = latest.max_id
      `)
      .all();
    const map = new Map();
    for (const r of rows) map.set(r.customer_id, r);
    return map;
  }

  getStats() {
    const totalTemplates = this.db.prepare('SELECT COUNT(*) AS cnt FROM templates WHERE is_active = 1').get().cnt;
    const totalSent = this.db.prepare("SELECT COUNT(*) AS cnt FROM send_logs WHERE status = 'sent'").get().cnt;
    const totalSimulated = this.db.prepare("SELECT COUNT(*) AS cnt FROM send_logs WHERE status = 'simulated'").get().cnt;
    const totalFailed = this.db.prepare("SELECT COUNT(*) AS cnt FROM send_logs WHERE status = 'failed'").get().cnt;
    const sentToday = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM send_logs WHERE status = 'sent' AND date(created_at) = date('now', 'localtime')")
      .get().cnt;
    return {
      totalTemplates,
      totalSent,
      totalSimulated,
      totalFailed,
      sentToday,
    };
  }

  getSettings() {
    const rows = this.db.prepare('SELECT key, value FROM settings').all();
    const out = {};
    for (const row of rows) out[row.key] = row.value;
    return out;
  }

  saveSettings(obj = {}) {
    const upsert = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    const tx = this.db.transaction((entries) => {
      for (const [k, v] of entries) {
        upsert.run(k, String(v ?? ''));
      }
    });
    tx(Object.entries(obj));
    return this.getSettings();
  }

  // --- Users & Sessions (模仿 CardCRM 账户管理) ---
  sanitizeUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      active: Boolean(row.active),
      last_login_at: row.last_login_at || '',
      created_at: row.created_at || '',
      updated_at: row.updated_at || '',
    };
  }

  authenticateUser(email, password) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !password) return null;
    const row = this.db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1')
      .get(cleanEmail);
    if (!row) return null;
    if (!verifyPassword(password, row.password_hash)) return null;
    if (!row.active) {
      throw new Error('该账户已被停用，请联系管理员');
    }
    this.db
      .prepare("UPDATE users SET last_login_at = datetime('now', 'localtime') WHERE id = ?")
      .run(row.id);
    return this.sanitizeUser(this.db.prepare('SELECT * FROM users WHERE id = ?').get(row.id));
  }

  createSession(userId, ttlDays = 30) {
    const token = crypto.randomBytes(32).toString('hex');
    this.db
      .prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', 'localtime', ?))")
      .run(token, Number(userId), `+${Number(ttlDays)} days`);
    return token;
  }

  getSessionUser(token) {
    if (!token) return null;
    const row = this.db
      .prepare(`
        SELECT u.* FROM sessions s
        JOIN users u ON s.user_id = u.id
        WHERE s.token = ? AND s.expires_at > datetime('now', 'localtime') AND u.active = 1
        LIMIT 1
      `)
      .get(String(token));
    return this.sanitizeUser(row);
  }

  deleteSession(token) {
    if (!token) return;
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(String(token));
  }

  listUsers() {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY role ASC, id ASC')
      .all();
    return rows.map((r) => this.sanitizeUser(r));
  }

  getUser(id) {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    return this.sanitizeUser(row);
  }

  createUser({ email, name = '', password, role = 'sales' }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) throw new Error('登录账号/邮箱不能为空');
    if (!password || String(password).length < 6) {
      throw new Error('密码长度至少为 6 位');
    }
    const cleanRole = role === 'admin' ? 'admin' : 'sales';
    const existing = this.db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
      .get(cleanEmail);
    if (existing) throw new Error('该登录账号已存在');

    const info = this.db
      .prepare('INSERT INTO users (email, name, role, password_hash, active) VALUES (?, ?, ?, ?, 1)')
      .run(cleanEmail, String(name || '').trim() || cleanEmail.split('@')[0], cleanRole, hashPassword(password));
    return this.getUser(info.lastInsertRowid);
  }

  updateUser(id, { email, name, role, active, password } = {}, actorUserId = null) {
    const existing = this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!existing) return null;

    const updates = [];
    const values = [];

    if (email !== undefined) {
      const cleanEmail = String(email).trim().toLowerCase();
      if (!cleanEmail) throw new Error('登录账号不能为空');
      const dup = this.db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?')
        .get(cleanEmail, existing.id);
      if (dup) throw new Error('该登录账号已被占用');
      updates.push('email = ?');
      values.push(cleanEmail);
    }
    if (name !== undefined) {
      updates.push('name = ?');
      values.push(String(name).trim());
    }
    if (role !== undefined) {
      const cleanRole = role === 'admin' ? 'admin' : 'sales';
      if (existing.role === 'admin' && cleanRole !== 'admin') {
        const otherAdmins = this.db
          .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND active = 1 AND id != ?")
          .get(existing.id).cnt;
        if (otherAdmins === 0) throw new Error('至少需要保留一位启用状态的管理员');
      }
      updates.push('role = ?');
      values.push(cleanRole);
    }
    if (active !== undefined) {
      const activeNum = active ? 1 : 0;
      if (actorUserId && Number(actorUserId) === existing.id && activeNum === 0) {
        throw new Error('不能停用当前登录的管理员账号');
      }
      if (existing.role === 'admin' && activeNum === 0) {
        const otherAdmins = this.db
          .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND active = 1 AND id != ?")
          .get(existing.id).cnt;
        if (otherAdmins === 0) throw new Error('至少需要保留一位启用状态的管理员');
      }
      updates.push('active = ?');
      values.push(activeNum);
      if (activeNum === 0) {
        this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
      }
    }
    if (password !== undefined && String(password).length > 0) {
      if (String(password).length < 6) {
        throw new Error('新密码长度至少为 6 位');
      }
      updates.push('password_hash = ?');
      values.push(hashPassword(password));
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    }

    if (updates.length) {
      updates.push("updated_at = datetime('now', 'localtime')");
      values.push(existing.id);
      this.db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    }

    return this.getUser(existing.id);
  }

  deleteUser(id, actorUserId = null) {
    const existing = this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
    if (!existing) return false;
    if (actorUserId && Number(actorUserId) === existing.id) {
      throw new Error('不能删除当前正在登录的账号');
    }
    if (existing.role === 'admin') {
      const otherAdmins = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND active = 1 AND id != ?")
        .get(existing.id).cnt;
      if (otherAdmins === 0) throw new Error('至少需要保留一位管理员账号');
    }
    this.db.prepare('DELETE FROM users WHERE id = ?').run(existing.id);
    return true;
  }

  changeOwnPassword(userId, oldPassword, newPassword) {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(userId));
    if (!row) throw new Error('用户不存在');
    if (!verifyPassword(oldPassword, row.password_hash)) {
      throw new Error('原密码不正确');
    }
    if (!newPassword || String(newPassword).length < 6) {
      throw new Error('新密码长度至少为 6 位');
    }
    this.db
      .prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
      .run(hashPassword(newPassword), row.id);
    return true;
  }

  // --- Follow-up Tracking Cadence & Threads (定时跟踪回复) ---
  listFollowupSteps({ activeOnly = false } = {}) {
    const sql = activeOnly
      ? 'SELECT * FROM followup_steps WHERE is_active = 1 ORDER BY step_order ASC, id ASC'
      : 'SELECT * FROM followup_steps ORDER BY step_order ASC, id ASC';
    return this.db.prepare(sql).all();
  }

  saveFollowupSteps(steps = []) {
    if (!Array.isArray(steps) || !steps.length) {
      throw new Error('至少需要保留 1 轮跟踪设置');
    }
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM followup_steps').run();
      const ins = this.db.prepare(`
        INSERT INTO followup_steps (step_order, delay_days, name, subject_prefix, body_template, include_quote, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      steps.forEach((s, idx) => {
        const delayDays = Math.max(1, Number(s.delay_days) || 3);
        const body = String(s.body_template || '').trim();
        if (!body) throw new Error(`第 ${idx + 1} 轮跟进正文不能为空`);
        ins.run(
          idx + 1,
          delayDays,
          String(s.name || `第 ${idx + 1} 次跟踪回复（间隔 ${delayDays} 天）`).trim(),
          String(s.subject_prefix || 'Re: '),
          body,
          s.include_quote === false || s.include_quote === 0 ? 0 : 1,
          s.is_active === false || s.is_active === 0 ? 0 : 1
        );
      });
    });
    tx();
    return this.listFollowupSteps();
  }

  computeNextTime(baseDatetime, delayDays) {
    const row = this.db
      .prepare("SELECT datetime(?, '+' || ? || ' days') AS dt")
      .get(baseDatetime || new Date().toISOString().slice(0, 19).replace('T', ' '), Number(delayDays));
    return row?.dt || '';
  }

  enrollFollowupFromLog(log, { intervalDays = null } = {}) {
    if (!log || !log.customer_email || !log.customer_email.includes('@')) return null;
    const activeSteps = this.listFollowupSteps({ activeOnly: true });
    if (!activeSteps.length) return null;

    const existing = this.db
      .prepare("SELECT * FROM followups WHERE customer_id = ? AND status IN ('active', 'deferred', 'paused') ORDER BY id DESC LIMIT 1")
      .get(Number(log.customer_id));

    const firstStep = activeSteps[0];
    const delayDays = intervalDays ? Math.max(1, Number(intervalDays)) : Math.max(1, Number(firstStep.delay_days) || 3);
    const baseTime = log.created_at || new Date().toISOString().slice(0, 19).replace('T', ' ');
    const nextAt = this.computeNextTime(baseTime, delayDays);

    if (existing) {
      this.db
        .prepare(`
          UPDATE followups SET
            root_log_id = ?, last_log_id = ?, root_message_id = ?, last_message_id = ?, references_header = ?,
            original_subject = ?, original_body = ?, original_sent_at = ?, last_contact_at = ?,
            sender_account_id = ?, sender_email = ?, sender_name = ?, template_id = ?,
            current_round = 0, max_rounds = ?, custom_interval_days = ?, next_followup_at = ?,
            status = 'active', reply_intent = '', reply_subject = '', reply_snippet = '', reply_message_id = '',
            replied_at = '', defer_until = '', bounce_reason = '',
            last_error = '', updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(
          log.id,
          log.id,
          log.message_id || '',
          log.message_id || '',
          log.message_id || '',
          log.subject || '',
          log.body || '',
          baseTime,
          baseTime,
          log.sender_account_id || null,
          log.sender_email || '',
          log.sender_account_name || '',
          log.template_id || null,
          activeSteps.length,
          intervalDays ? Number(intervalDays) : null,
          nextAt,
          existing.id
        );
      return this.getFollowup(existing.id);
    }

    const info = this.db
      .prepare(`
        INSERT INTO followups (
          customer_id, customer_name, customer_company, customer_email,
          root_log_id, last_log_id, root_message_id, last_message_id, references_header,
          original_subject, original_body, original_sent_at, last_contact_at,
          sender_account_id, sender_email, sender_name, template_id,
          current_round, max_rounds, custom_interval_days, next_followup_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'active')
      `)
      .run(
        Number(log.customer_id),
        String(log.customer_name || ''),
        String(log.customer_company || ''),
        String(log.customer_email || ''),
        log.id,
        log.id,
        String(log.message_id || ''),
        String(log.message_id || ''),
        String(log.message_id || ''),
        String(log.subject || ''),
        String(log.body || ''),
        baseTime,
        baseTime,
        log.sender_account_id || null,
        String(log.sender_email || ''),
        String(log.sender_account_name || ''),
        log.template_id || null,
        activeSteps.length,
        intervalDays ? Number(intervalDays) : null,
        nextAt
      );
    return this.getFollowup(info.lastInsertRowid);
  }

  getFollowup(id) {
    return this.db
      .prepare(
        `SELECT f.*, (f.status IN ('active', 'deferred') AND f.next_followup_at != '' AND f.next_followup_at <= datetime('now', 'localtime')) AS is_due
         FROM followups f WHERE f.id = ?`
      )
      .get(Number(id));
  }

  listFollowups({ status = '', q = '', dueOnly = false } = {}) {
    const where = [];
    const params = [];
    if (status && String(status).trim()) {
      where.push('status = ?');
      params.push(String(status).trim());
    }
    if (dueOnly) {
      where.push("status IN ('active', 'deferred') AND next_followup_at != '' AND next_followup_at <= datetime('now', 'localtime')");
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push('(customer_name LIKE ? OR customer_company LIKE ? OR customer_email LIKE ? OR original_subject LIKE ?)');
      for (let i = 0; i < 4; i++) params.push(like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    return this.db
      .prepare(
        `SELECT f.*, (f.status IN ('active', 'deferred') AND f.next_followup_at != '' AND f.next_followup_at <= datetime('now', 'localtime')) AS is_due
         FROM followups f ${whereSql}
         ORDER BY is_due DESC, CASE status WHEN 'active' THEN 1 WHEN 'deferred' THEN 2 WHEN 'paused' THEN 3 WHEN 'replied' THEN 4 WHEN 'bounced' THEN 5 ELSE 6 END, next_followup_at ASC, id DESC`
      )
      .all(...params);
  }

  listDueFollowups() {
    return this.listFollowups({ dueOnly: true });
  }

  updateFollowup(id, data = {}) {
    const existing = this.getFollowup(id);
    if (!existing) return null;

    const updates = [];
    const values = [];

    if (Object.prototype.hasOwnProperty.call(data, 'status')) {
      updates.push('status = ?');
      values.push(String(data.status));
    }
    if (Object.prototype.hasOwnProperty.call(data, 'custom_interval_days')) {
      const days = data.custom_interval_days ? Math.max(1, Number(data.custom_interval_days)) : null;
      updates.push('custom_interval_days = ?');
      values.push(days);
      if (days && !Object.prototype.hasOwnProperty.call(data, 'next_followup_at')) {
        const baseTime =
          existing.last_contact_at ||
          this.db.prepare('SELECT created_at FROM send_logs WHERE id = ?').get(existing.last_log_id)?.created_at ||
          existing.original_sent_at;
        updates.push('next_followup_at = ?');
        values.push(this.computeNextTime(baseTime, days));
      }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'next_followup_at')) {
      updates.push('next_followup_at = ?');
      values.push(String(data.next_followup_at || ''));
    }
    if (Object.prototype.hasOwnProperty.call(data, 'max_rounds')) {
      updates.push('max_rounds = ?');
      values.push(Math.max(1, Number(data.max_rounds) || existing.max_rounds));
    }

    if (!updates.length) return existing;
    updates.push("updated_at = datetime('now', 'localtime')");
    values.push(existing.id);
    this.db.prepare(`UPDATE followups SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    return this.getFollowup(existing.id);
  }

  advanceFollowupAfterSend(followupId, sentLog) {
    const f = this.getFollowup(followupId);
    if (!f) return null;
    const activeSteps = this.listFollowupSteps({ activeOnly: true });
    const nextRound = Number(f.current_round || 0) + 1;
    const contactAt = sentLog.created_at || new Date().toISOString().slice(0, 19).replace('T', ' ');

    const refParts = String(f.references_header || '')
      .split(/\s+/)
      .filter(Boolean);
    if (f.root_message_id && !refParts.includes(f.root_message_id)) {
      refParts.unshift(f.root_message_id);
    }
    if (sentLog.message_id && !refParts.includes(sentLog.message_id)) {
      refParts.push(sentLog.message_id);
    }

    const nextStep = activeSteps[nextRound] || null;
    const reachedMax = nextRound >= Number(f.max_rounds || activeSteps.length) || !nextStep;

    if (reachedMax) {
      this.db
        .prepare(`
          UPDATE followups SET
            current_round = ?, last_log_id = ?, last_message_id = ?, references_header = ?,
            last_contact_at = ?, status = 'completed', next_followup_at = '', defer_until = '', last_error = '',
            updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(
          nextRound,
          sentLog.id,
          sentLog.message_id || f.last_message_id,
          refParts.join(' '),
          contactAt,
          f.id
        );
    } else {
      const delayDays = f.custom_interval_days
        ? Math.max(1, Number(f.custom_interval_days))
        : Math.max(1, Number(nextStep.delay_days) || 3);
      const nextAt = this.computeNextTime(contactAt, delayDays);
      this.db
        .prepare(`
          UPDATE followups SET
            current_round = ?, last_log_id = ?, last_message_id = ?, references_header = ?,
            last_contact_at = ?, status = 'active', defer_until = '', next_followup_at = ?, last_error = '',
            updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(
          nextRound,
          sentLog.id,
          sentLog.message_id || f.last_message_id,
          refParts.join(' '),
          contactAt,
          nextAt,
          f.id
        );
    }
    return this.getFollowup(f.id);
  }

  findFollowupForInbound({ inReplyTo = '', references = '', fromEmail = '', bodyText = '', subject = '' } = {}) {
    const cleanMsgIds = [];
    const collectIds = (raw) => {
      const matches = String(raw || '').match(/<[^<>\s]+>|[^\s<>]+@[^\s<>]+/g) || [];
      for (const m of matches) {
        const bare = m.replace(/^<|>$/g, '').trim().toLowerCase();
        if (bare) cleanMsgIds.push(bare, `<${bare}>`);
      }
    };
    collectIds(inReplyTo);
    collectIds(references);
    // Also extract referenced Message-IDs embedded in bounce DSN bodies
    const bodyRefMatches = String(bodyText || '').match(/(?:In-Reply-To|Message-ID|Original-Message-ID):\s*<?([^\s<>]+)>?/gi) || [];
    for (const m of bodyRefMatches) {
      collectIds(m.replace(/^[^:]+:\s*/, ''));
    }

    const candidates = this.db
      .prepare(
        `SELECT * FROM followups ORDER BY CASE status WHEN 'active' THEN 1 WHEN 'deferred' THEN 2 WHEN 'paused' THEN 3 WHEN 'completed' THEN 4 ELSE 5 END, id DESC`
      )
      .all();

    if (cleanMsgIds.length) {
      const idSet = new Set(cleanMsgIds);
      for (const f of candidates) {
        const rootBare = String(f.root_message_id || '').replace(/^<|>$/g, '').trim().toLowerCase();
        const lastBare = String(f.last_message_id || '').replace(/^<|>$/g, '').trim().toLowerCase();
        if ((rootBare && idSet.has(rootBare)) || (lastBare && idSet.has(lastBare))) {
          return { followup: f, matchedBy: 'In-Reply-To / Message-ID' };
        }
      }
      // Fallback check send_logs message_id
      const sentLogs = this.db.prepare("SELECT customer_id, message_id FROM send_logs WHERE message_id != '' ORDER BY id DESC LIMIT 1000").all();
      for (const log of sentLogs) {
        const logBare = String(log.message_id || '').replace(/^<|>$/g, '').trim().toLowerCase();
        if (logBare && idSet.has(logBare)) {
          const hit = candidates.find((f) => f.customer_id === log.customer_id);
          if (hit) return { followup: hit, matchedBy: 'send_logs Message-ID' };
        }
      }
    }

    const cleanFrom = String(fromEmail || '').trim().toLowerCase();
    if (cleanFrom) {
      const byEmail = candidates.find((f) => String(f.customer_email || '').trim().toLowerCase() === cleanFrom);
      if (byEmail) {
        return { followup: byEmail, matchedBy: '客户发件邮箱匹配' };
      }
    }

    // For system bounce / DSN where From is mailer-daemon/postmaster, look up tracked customer email inside bounce body or subject
    const hay = `${subject || ''}\n${bodyText || ''}`.toLowerCase();
    if (hay) {
      for (const f of candidates) {
        const custEmail = String(f.customer_email || '').trim().toLowerCase();
        if (custEmail && custEmail.includes('@') && hay.includes(custEmail)) {
          return { followup: f, matchedBy: '退信内容收件人匹配' };
        }
      }
    }

    return null;
  }

  applyInboundOutcome(
    followupId,
    { intent, subject = '', snippet = '', messageId = '', receivedAt = '', deferDays = 5, bounceReason = '' } = {}
  ) {
    const f = this.getFollowup(followupId);
    if (!f) return null;
    const contactAt = receivedAt || new Date().toISOString().slice(0, 19).replace('T', ' ');

    if (intent === 'human_reply') {
      this.db
        .prepare(`
          UPDATE followups SET
            status = 'replied', next_followup_at = '', defer_until = '',
            reply_intent = 'human_reply', reply_subject = ?, reply_snippet = ?,
            reply_message_id = ?, replied_at = ?, last_contact_at = ?, last_error = '',
            updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(String(subject || ''), String(snippet || ''), String(messageId || ''), contactAt, contactAt, f.id);
    } else if (intent === 'out_of_office') {
      const days = Math.max(1, Number(deferDays) || 5);
      const deferUntil = this.computeNextTime(contactAt, days);
      this.db
        .prepare(`
          UPDATE followups SET
            status = 'deferred', defer_until = ?, next_followup_at = ?,
            reply_intent = 'out_of_office', reply_subject = ?, reply_snippet = ?,
            reply_message_id = ?, last_contact_at = ?, last_error = '',
            updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(deferUntil, deferUntil, String(subject || ''), String(snippet || ''), String(messageId || ''), contactAt, f.id);
    } else if (intent === 'bounce') {
      this.db
        .prepare(`
          UPDATE followups SET
            status = 'bounced', next_followup_at = '', defer_until = '',
            reply_intent = 'bounce', reply_subject = ?, reply_snippet = ?,
            reply_message_id = ?, bounce_reason = ?, last_contact_at = ?,
            updated_at = datetime('now', 'localtime')
          WHERE id = ?
        `)
        .run(
          String(subject || ''),
          String(snippet || ''),
          String(messageId || ''),
          String(bounceReason || snippet || '邮件退信 (Undeliverable)'),
          contactAt,
          f.id
        );
    }
    return this.getFollowup(f.id);
  }

  hasInboundEventProcessed({ accountEmail = '', messageId = '', imapUid = 0 } = {}) {
    const cleanAcc = String(accountEmail || '').trim().toLowerCase();
    const cleanMsg = String(messageId || '').trim();
    if (cleanMsg) {
      const hit = this.db
        .prepare('SELECT id FROM inbound_reply_events WHERE LOWER(account_email) = ? AND message_id = ? LIMIT 1')
        .get(cleanAcc, cleanMsg);
      if (hit) return true;
    }
    if (imapUid > 0) {
      const hit = this.db
        .prepare('SELECT id FROM inbound_reply_events WHERE LOWER(account_email) = ? AND imap_uid = ? LIMIT 1')
        .get(cleanAcc, Number(imapUid));
      if (hit) return true;
    }
    return false;
  }

  recordInboundEvent(evt = {}) {
    const info = this.db
      .prepare(`
        INSERT INTO inbound_reply_events (
          followup_id, customer_id, account_email, imap_uid, message_id, in_reply_to,
          from_email, subject, body_snippet, received_at, intent, confidence, ai_reason,
          action_taken, notified_emails
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        evt.followup_id ? Number(evt.followup_id) : null,
        evt.customer_id ? Number(evt.customer_id) : null,
        String(evt.account_email || ''),
        Number(evt.imap_uid || 0),
        String(evt.message_id || ''),
        String(evt.in_reply_to || ''),
        String(evt.from_email || ''),
        String(evt.subject || ''),
        String(evt.body_snippet || '').slice(0, 600),
        String(evt.received_at || ''),
        String(evt.intent || 'unrelated'),
        Number(evt.confidence || 0),
        String(evt.ai_reason || ''),
        String(evt.action_taken || ''),
        String(evt.notified_emails || '')
      );
    return this.db.prepare('SELECT * FROM inbound_reply_events WHERE id = ?').get(info.lastInsertRowid);
  }

  listInboundEvents(limit = 60) {
    return this.db
      .prepare(
        `SELECT e.*, f.customer_name, f.customer_company, f.customer_email
         FROM inbound_reply_events e
         LEFT JOIN followups f ON f.id = e.followup_id
         ORDER BY e.id DESC LIMIT ?`
      )
      .all(Number(limit));
  }

  recordFollowupError(followupId, errorMessage) {
    this.db
      .prepare("UPDATE followups SET last_error = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
      .run(String(errorMessage || ''), Number(followupId));
  }

  getFollowupStats() {
    const active = this.db.prepare("SELECT COUNT(*) AS cnt FROM followups WHERE status = 'active'").get().cnt;
    const deferred = this.db.prepare("SELECT COUNT(*) AS cnt FROM followups WHERE status = 'deferred'").get().cnt;
    const due = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM followups WHERE status IN ('active', 'deferred') AND next_followup_at != '' AND next_followup_at <= datetime('now', 'localtime')"
      )
      .get().cnt;
    const replied = this.db.prepare("SELECT COUNT(*) AS cnt FROM followups WHERE status = 'replied'").get().cnt;
    const bounced = this.db.prepare("SELECT COUNT(*) AS cnt FROM followups WHERE status = 'bounced'").get().cnt;
    const completed = this.db.prepare("SELECT COUNT(*) AS cnt FROM followups WHERE status = 'completed'").get().cnt;
    const paused = this.db.prepare("SELECT COUNT(*) AS cnt FROM followups WHERE status = 'paused'").get().cnt;
    return { active, deferred, due, replied, bounced, completed, paused };
  }

  // --- CC Contacts (可选抄送对象列表 & 自动默认抄送) ---
  listCcContacts({ activeOnly = false } = {}) {
    const sql = activeOnly
      ? 'SELECT * FROM cc_contacts WHERE is_active = 1 ORDER BY auto_check DESC, id ASC'
      : 'SELECT * FROM cc_contacts ORDER BY is_active DESC, auto_check DESC, id ASC';
    return this.db.prepare(sql).all().map((r) => ({
      ...r,
      auto_check: Boolean(r.auto_check),
      is_active: Boolean(r.is_active),
    }));
  }

  getDefaultAutoCcEmails() {
    return this.db
      .prepare('SELECT email FROM cc_contacts WHERE is_active = 1 AND auto_check = 1 ORDER BY id ASC')
      .all()
      .map((r) => r.email)
      .filter(Boolean);
  }

  addCcContact({ name = '', email, note = '', auto_check = true } = {}) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('请输入有效的抄送邮箱地址');
    }
    const existing = this.db.prepare('SELECT * FROM cc_contacts WHERE LOWER(email) = ?').get(cleanEmail);
    if (existing) {
      throw new Error('该抄送邮箱已在可选列表中');
    }
    const info = this.db
      .prepare('INSERT INTO cc_contacts (name, email, note, auto_check, is_active) VALUES (?, ?, ?, ?, 1)')
      .run(String(name || '').trim(), cleanEmail, String(note || '').trim(), auto_check ? 1 : 0);
    return this.db.prepare('SELECT * FROM cc_contacts WHERE id = ?').get(info.lastInsertRowid);
  }

  updateCcContact(id, data = {}) {
    const existing = this.db.prepare('SELECT * FROM cc_contacts WHERE id = ?').get(Number(id));
    if (!existing) return null;
    const updates = [];
    const values = [];
    if (data.name !== undefined) {
      updates.push('name = ?');
      values.push(String(data.name || '').trim());
    }
    if (data.email !== undefined) {
      const cleanEmail = String(data.email || '').trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('请输入有效的抄送邮箱地址');
      updates.push('email = ?');
      values.push(cleanEmail);
    }
    if (data.note !== undefined) {
      updates.push('note = ?');
      values.push(String(data.note || '').trim());
    }
    if (data.auto_check !== undefined) {
      updates.push('auto_check = ?');
      values.push(data.auto_check ? 1 : 0);
    }
    if (data.is_active !== undefined) {
      updates.push('is_active = ?');
      values.push(data.is_active ? 1 : 0);
    }
    if (updates.length) {
      values.push(existing.id);
      this.db.prepare(`UPDATE cc_contacts SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    }
    const row = this.db.prepare('SELECT * FROM cc_contacts WHERE id = ?').get(existing.id);
    return { ...row, auto_check: Boolean(row.auto_check), is_active: Boolean(row.is_active) };
  }

  deleteCcContact(id) {
    const info = this.db.prepare('DELETE FROM cc_contacts WHERE id = ?').run(Number(id));
    return info.changes > 0;
  }

  // --- Customer Country Overrides & Holiday Broadcast Helpers ---
  getCountryOverridesMap() {
    const rows = this.db.prepare('SELECT * FROM customer_country_overrides').all();
    const map = new Map();
    for (const r of rows) {
      map.set(Number(r.customer_id), r);
    }
    return map;
  }

  setCustomerCountryOverride(customerId, { country_code, country_name = '', source = 'manual' } = {}) {
    const id = Number(customerId);
    const code = String(country_code || '').trim().toUpperCase();
    if (!id || !code || code === 'AUTO') {
      return this.clearCustomerCountryOverride(id);
    }
    this.db
      .prepare(`
        INSERT INTO customer_country_overrides (customer_id, country_code, country_name, source, updated_at)
        VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
        ON CONFLICT(customer_id) DO UPDATE SET
          country_code = excluded.country_code,
          country_name = excluded.country_name,
          source = excluded.source,
          updated_at = datetime('now', 'localtime')
      `)
      .run(id, code, String(country_name || '').trim(), String(source || 'manual').trim());
    return this.db.prepare('SELECT * FROM customer_country_overrides WHERE customer_id = ?').get(id);
  }

  clearCustomerCountryOverride(customerId) {
    const info = this.db
      .prepare('DELETE FROM customer_country_overrides WHERE customer_id = ?')
      .run(Number(customerId));
    return info.changes > 0;
  }

  getRecentHolidaySendsMap(days = 14, campaignType = 'holiday') {
    const lookback = Math.max(1, Number(days) || 14);
    const kind = campaignType === 'event' ? 'event' : 'holiday';
    const prefix = kind === 'event' ? 'event_%' : 'holiday_%';
    const rows = this.db
      .prepare(`
        SELECT l.customer_id, l.template_id, l.template_name, l.status, l.batch_id, l.created_at
        FROM send_logs l
        LEFT JOIN templates t ON t.id = l.template_id
        WHERE l.status IN ('sent', 'simulated')
          AND l.created_at >= datetime('now', 'localtime', ?)
          AND (l.batch_id LIKE ? OR COALESCE(t.template_type, '') = ?)
        ORDER BY l.id DESC
      `)
      .all(`-${lookback} days`, prefix, kind);
    const map = new Map();
    for (const r of rows) {
      const cid = Number(r.customer_id);
      if (!map.has(cid)) map.set(cid, []);
      map.get(cid).push(r);
    }
    return map;
  }

  // --- Confirmed Social Media Links per Customer ---
  listCustomerSocialLinks(customerId) {
    return this.db
      .prepare('SELECT * FROM customer_social_links WHERE customer_id = ? ORDER BY id DESC')
      .all(Number(customerId));
  }

  listAllSocialLinksMap() {
    const rows = this.db.prepare('SELECT * FROM customer_social_links ORDER BY id DESC').all();
    const map = new Map();
    for (const r of rows) {
      const cid = Number(r.customer_id);
      if (!map.has(cid)) map.set(cid, []);
      map.get(cid).push(r);
    }
    return map;
  }

  saveCustomerSocialLink(customerId, { platform = 'social', url, label = '', source = 'manual' } = {}) {
    const cid = Number(customerId);
    const cleanUrl = String(url || '').trim();
    if (!cid || !cleanUrl) throw new Error('无效的客户 ID 或链接地址');
    this.db
      .prepare(`
        INSERT INTO customer_social_links (customer_id, platform, url, label, source)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(customer_id, url) DO UPDATE SET
          platform = excluded.platform,
          label = COALESCE(NULLIF(excluded.label, ''), customer_social_links.label),
          source = excluded.source
      `)
      .run(cid, String(platform || 'social').trim(), cleanUrl, String(label || '').trim(), String(source || 'manual').trim());
    return this.listCustomerSocialLinks(cid);
  }

  deleteCustomerSocialLink(linkId, customerId = null) {
    const id = Number(linkId);
    if (!id) return false;
    const info = customerId
      ? this.db.prepare('DELETE FROM customer_social_links WHERE id = ? AND customer_id = ?').run(id, Number(customerId))
      : this.db.prepare('DELETE FROM customer_social_links WHERE id = ?').run(id);
    return info.changes > 0;
  }

  // --- Customer Geolocation Cache (公司地址地图定位) ---
  getCustomerGeo(customerId) {
    return (
      this.db.prepare('SELECT * FROM customer_geo_locations WHERE customer_id = ?').get(Number(customerId)) || null
    );
  }

  listCustomerGeosMap() {
    const rows = this.db.prepare('SELECT * FROM customer_geo_locations').all();
    const map = new Map();
    for (const r of rows) {
      map.set(Number(r.customer_id), r);
    }
    return map;
  }

  saveCustomerGeo(
    customerId,
    {
      address_input = '',
      address_hash = '',
      query_used = '',
      formatted_address = '',
      lat,
      lng,
      precision = 'exact',
      source = 'nominatim',
    } = {}
  ) {
    const cid = Number(customerId);
    const numLat = Number(lat);
    const numLng = Number(lng);
    if (!cid || !Number.isFinite(numLat) || !Number.isFinite(numLng)) {
      throw new Error('无效的客户 ID 或经纬度坐标');
    }
    if (numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
      throw new Error('经纬度超出有效范围（纬度 -90~90，经度 -180~180）');
    }
    this.db
      .prepare(`
        INSERT INTO customer_geo_locations (
          customer_id, address_input, address_hash, query_used, formatted_address,
          lat, lng, precision, source, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
        ON CONFLICT(customer_id) DO UPDATE SET
          address_input = excluded.address_input,
          address_hash = excluded.address_hash,
          query_used = excluded.query_used,
          formatted_address = excluded.formatted_address,
          lat = excluded.lat,
          lng = excluded.lng,
          precision = excluded.precision,
          source = excluded.source,
          updated_at = datetime('now', 'localtime')
      `)
      .run(
        cid,
        String(address_input || '').trim(),
        String(address_hash || '').trim(),
        String(query_used || '').trim(),
        String(formatted_address || '').trim(),
        numLat,
        numLng,
        String(precision || 'exact').trim(),
        String(source || 'nominatim').trim()
      );
    return this.getCustomerGeo(cid);
  }

  deleteCustomerGeo(customerId) {
    const info = this.db.prepare('DELETE FROM customer_geo_locations WHERE customer_id = ?').run(Number(customerId));
    return info.changes > 0;
  }
}
