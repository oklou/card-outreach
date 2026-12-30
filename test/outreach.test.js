import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createApp } from '../src/server.js';
import { CRMReader } from '../src/crm-reader.js';
import { matchTemplateForCustomer, renderTemplate } from '../src/matcher.js';
import { initOutreachDatabase } from '../src/db.js';
import { parseEmlBuffer } from '../src/eml-parser.js';
import { inferCustomerCountry } from '../src/country-classifier.js';
import {
  buildSocialSearchLinks,
  discoverSocialAccountsForCustomer,
  extractSocialUrlsFromHtml,
} from '../src/social-finder.js';
import {
  buildAddressCandidates,
  buildExternalMapLinks,
  resolveCustomerGeoLocation,
} from '../src/geocoder.js';

function createMockCrmDb(dbPath) {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT DEFAULT '',
      company TEXT DEFAULT '',
      title TEXT DEFAULT '',
      needed_product TEXT DEFAULT '',
      contact_type TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      wechat TEXT DEFAULT '',
      telegram_username TEXT DEFAULT '',
      telegram_chat_id TEXT DEFAULT '',
      website TEXT DEFAULT '',
      address TEXT DEFAULT '',
      tags TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      raw_ocr_text TEXT DEFAULT '',
      image_path TEXT DEFAULT '',
      source TEXT DEFAULT 'web',
      created_by TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );
    CREATE TABLE category_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      UNIQUE(category, name)
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT DEFAULT '');
  `);

  db.prepare('INSERT INTO category_options (category, name) VALUES (?, ?)').run('contact_type', 'ZEP客户');
  db.prepare('INSERT INTO category_options (category, name) VALUES (?, ?)').run('contact_type', 'Zpress冲浪板客户');
  db.prepare('INSERT INTO category_options (category, name) VALUES (?, ?)').run('contact_type', '其他外贸客户');
  for (const prod of [
    'IPS GAS',
    'IPS Water',
    'IPS FKM',
    'IPS 316L',
    'IPS 304',
    '316L',
    "'304'",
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
  ]) {
    db.prepare('INSERT INTO category_options (category, name) VALUES (?, ?)').run('product', prod);
  }

  const insert = db.prepare(`
    INSERT INTO customers (name, company, title, needed_product, contact_type, email, address, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insert.run(
    'US Buyer',
    'American Piping Co.',
    'Buyer',
    'Copper US',
    '',
    'us@americanpiping.com',
    'Houston, TX, USA',
    'Looking for US copper press fittings quote urgently for Q3 projects.'
  );
  insert.run(
    'EU Buyer',
    'EuroPress GmbH',
    'Purchasing',
    '',
    '',
    'eu@europress.de',
    'Berlin, Germany',
    'Interested in 316L and Carbon Steel M-profile press fittings for European HVAC.'
  );
  insert.run(
    'IPS Buyer',
    'Global IPS Corp',
    'Director',
    'IPS GAS',
    '',
    'ips@globalips.com',
    'Chicago, IL',
    'Need IPS GAS press fittings and IPS Valve 316L samples.'
  );
  insert.run(
    'Valve Buyer',
    'FlowControl Inc',
    'Manager',
    '316L Valve',
    '',
    'valve@flowcontrol.com',
    'Rotterdam, Netherlands',
    'Sourcing stainless steel valves.'
  );
  insert.run(
    'Liam Surf',
    'WaveRider Shop',
    'Owner',
    '',
    'Zpress冲浪板客户',
    'liam@waverider.au',
    'Gold Coast, Australia',
    'Surf shop needing beginner boards.'
  );
  insert.run('No Email Guy', 'Ghost Co', '', 'IPS Water', '', '', '', 'No email provided');

  db.close();
}

test('Template matching maps all 17 products into US, EU, IPS (US/EU), and Valve categories', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-outreach-unit-'));
  const store = initOutreachDatabase(path.join(tmpDir, 'outreach.db'));
  const templates = store.listTemplates({ activeOnly: true });

  assert.equal(
    matchTemplateForCustomer({ name: 'A', needed_product: 'Copper US' }, templates).template.name,
    'US 产品开发信 · Copper US 美标卡压管件'
  );

  for (const euProd of ['316L', "'304'", '304', 'Carbon Steel', 'Copper M EU', 'Copper V EU', 'Copper Nickel']) {
    const match = matchTemplateForCustomer({ name: 'B', needed_product: euProd }, templates);
    assert.equal(
      match.template.name,
      'EU 产品开发信 · 316L / 304 / 碳钢 / 欧标铜卡压管件',
      `Expected EU template for ${euProd}, got ${match.template.name}`
    );
  }

  for (const ipsProd of ['IPS GAS', 'IPS Water', 'IPS FKM', 'IPS 316L', 'IPS 304']) {
    const match = matchTemplateForCustomer({ name: 'C', needed_product: ipsProd }, templates);
    assert.equal(
      match.template.name,
      'IPS 产品开发信 · US & EU 通用 IPS 卡压管道系统',
      `Expected IPS template for ${ipsProd}, got ${match.template.name}`
    );
  }

  for (const valveProd of ['IPS Valve', 'IPS Valve 316L', '316L Valve', 'Carbon Steel Valve', 'Brass Valve']) {
    const match = matchTemplateForCustomer({ name: 'D', needed_product: valveProd }, templates);
    assert.equal(
      match.template.name,
      '阀门产品开发信 · IPS / 316L / 碳钢 / 黄铜阀门大类',
      `Expected Valve template for ${valveProd}, got ${match.template.name}`
    );
  }

  const usTpl = templates.find((t) => t.name === 'US 产品开发信 · Copper US 美标卡压管件');
  const usWithIps = renderTemplate(usTpl, { name: 'US Buyer', needed_product: 'Copper US' }, {}, { includeIps: true });
  const usWithoutIps = renderTemplate(usTpl, { name: 'US Buyer', needed_product: 'Copper US' }, {}, { includeIps: false });
  assert.equal(usWithIps.hasIpsAddon, true);
  assert.match(usWithIps.body, /IPS Valve 316L/);
  assert.doesNotMatch(usWithoutIps.body, /Iron Pipe Size piping/);

  store.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('LLM note analysis builds analyzed_customers.db and routes emails through designated sender mailboxes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-outreach-full-'));
  const crmDbPath = path.join(tmpDir, 'crm.db');
  createMockCrmDb(crmDbPath);

  const sentCalls = [];
  const { app, store, analysisStore } = createApp({
    dataDir: path.join(tmpDir, 'data'),
    attachmentsDir: path.join(tmpDir, 'attachments'),
    defaultCrmDbPath: crmDbPath,
    mailerImpl: {
      verifySmtpConnection: async () => ({ ok: true }),
      sendOutreachEmail: async ({ settings, to, cc, subject, text, html, attachments, inlineAttachments, inReplyTo, references, dryRun }) => {
        if (dryRun) return { status: 'simulated', messageId: 'sim-1' };
        sentCalls.push({
          from: settings.sender_email,
          to,
          cc: cc || [],
          subject,
          text,
          html: html || '',
          attachments: attachments || [],
          inlineAttachments: inlineAttachments || [],
          inReplyTo,
          references,
        });
        return { status: 'sent', messageId: `<msg-${sentCalls.length}@zep-tech.net>` };
      },
    },
    analyzerImpl: {
      analyzeCustomerWithLLM: async (c) => {
        if (c.name === 'EU Buyer') {
          return {
            analysis_engine: 'llm',
            analysis_model: 'mock-llm',
            market_region: 'EU',
            customer_role: 'Purchasing Manager',
            inferred_products: '316L, Carbon Steel',
            pain_points: '需要欧标 M-profile 316L 及碳钢暖通管件',
            intent_level: 'A',
            recommended_category: 'EU 产品开发信',
            include_ips_addon: true,
            ai_summary: '德国机械工程采购，备注提到需要欧标 316L 与碳钢卡压管件。',
            personalized_hook: 'Noticed your HVAC focus in Berlin using M-profile 316L and Carbon Steel.',
            raw: { ok: true },
          };
        }
        if (c.name === 'US Buyer') {
          return {
            analysis_engine: 'llm',
            analysis_model: 'mock-llm',
            market_region: 'US',
            customer_role: 'Buyer',
            inferred_products: 'Copper US',
            pain_points: '急需美标 Q3 报价',
            intent_level: 'A',
            recommended_category: 'US 产品开发信',
            include_ips_addon: false,
            ai_summary: '美国休斯顿客户，需要 Copper US Q3 报价。',
            personalized_hook: 'Hope your Q3 project planning in Houston is going well.',
            raw: { ok: true },
          };
        }
        if (c.name === 'IPS Buyer') {
          return {
            analysis_engine: 'llm',
            analysis_model: 'mock-llm',
            market_region: 'US & EU',
            customer_role: 'Director',
            inferred_products: 'IPS GAS, IPS Valve 316L',
            pain_points: '需要 IPS GAS 和 IPS Valve 316L 样品',
            intent_level: 'A',
            recommended_category: 'IPS 产品开发信',
            include_ips_addon: false,
            ai_summary: 'IPS 全系列意向客户。',
            personalized_hook: 'We can ship IPS GAS and IPS Valve 316L samples right away.',
            raw: { ok: true },
          };
        }
        if (c.name === 'Valve Buyer') {
          return {
            analysis_engine: 'llm',
            analysis_model: 'mock-llm',
            market_region: 'EU',
            customer_role: 'Manager',
            inferred_products: '316L Valve',
            pain_points: '采购不锈钢阀门',
            intent_level: 'B',
            recommended_category: '阀门产品开发信',
            include_ips_addon: false,
            ai_summary: '阀门专项客户。',
            personalized_hook: 'Happy to quote our 316L valves.',
            raw: { ok: true },
          };
        }
        return {
          analysis_engine: 'llm',
          analysis_model: 'mock-llm',
          market_region: 'Global',
          customer_role: 'Owner',
          inferred_products: '',
          pain_points: c.notes || '',
          intent_level: 'B',
          recommended_category: 'Zpress冲浪板客户',
          include_ips_addon: false,
          ai_summary: '冲浪板门店客户。',
          personalized_hook: 'Great connecting on surfboards.',
          raw: { ok: true },
        };
      },
    },
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 0. Unauthenticated requests must be rejected with 401
    const unauthRes = await fetch(`${baseUrl}/api/customers`);
    assert.equal(unauthRes.status, 401);

    // Login as default admin (kanranhu@zep-tech.net / 62790100)
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'kanranhu@zep-tech.net', password: '62790100' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    assert.equal(loginData.user.role, 'admin');
    const adminCookie = loginRes.headers.get('set-cookie').split(';')[0];
    const adminHeaders = { 'Content-Type': 'application/json', Cookie: adminCookie };

    // Admin creates a sales account and tests RBAC
    const createSalesRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        email: 'sales1@zep-tech.net',
        name: '销售测试',
        password: 'salespassword',
        role: 'sales',
      }),
    });
    assert.equal(createSalesRes.status, 201);

    const salesLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sales1@zep-tech.net', password: 'salespassword' }),
    });
    assert.equal(salesLoginRes.status, 200);
    const salesCookie = salesLoginRes.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(`${baseUrl}/api/users`, { headers: { Cookie: salesCookie } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/api/settings`, { headers: { Cookie: salesCookie } })).status, 403);

    // 1. Create multiple designated sender mailboxes (as admin)
    const createSender = async (payload) => {
      const r = await fetch(`${baseUrl}/api/senders`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 201);
      return (await r.json()).sender;
    };

    await createSender({
      name: 'US 业务专用邮箱',
      email: 'us-sales@zep-tech.net',
      smtp_host: 'smtp.exmail.qq.com',
      smtp_user: 'us-sales@zep-tech.net',
      smtp_pass: 'pass-us',
      bound_categories: 'US 产品开发信, US',
      is_default: true,
    });
    await createSender({
      name: 'EU 业务专用邮箱',
      email: 'eu-sales@zep-tech.net',
      smtp_host: 'smtp.exmail.qq.com',
      smtp_user: 'eu-sales@zep-tech.net',
      smtp_pass: 'pass-eu',
      bound_categories: 'EU 产品开发信, EU',
    });
    await createSender({
      name: 'IPS 专项邮箱',
      email: 'ips@zep-tech.net',
      smtp_host: 'smtp.exmail.qq.com',
      smtp_user: 'ips@zep-tech.net',
      smtp_pass: 'pass-ips',
      bound_categories: 'IPS 产品开发信, IPS',
    });
    await createSender({
      name: '阀门专项邮箱',
      email: 'valves@zep-tech.net',
      smtp_host: 'smtp.exmail.qq.com',
      smtp_user: 'valves@zep-tech.net',
      smtp_pass: 'pass-valve',
      bound_categories: '阀门产品开发信, 阀门',
    });

    // 1.5 Add selectable CC contacts (1 auto-CC, 1 optional manual CC)
    const cc1Res = await fetch(`${baseUrl}/api/cc-contacts`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: '销售总监', email: 'director@zep-tech.net', auto_check: true }),
    });
    assert.equal(cc1Res.status, 201);
    const cc2Res = await fetch(`${baseUrl}/api/cc-contacts`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: '技术支持', email: 'tech@zep-tech.net', auto_check: false }),
    });
    assert.equal(cc2Res.status, 201);

    // 2. Run CRM -> LLM Analysis -> generates analyzed_customers.db
    const syncRes = await fetch(`${baseUrl}/api/analysis/sync`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ force: true }),
    });
    assert.equal(syncRes.status, 200);
    const syncData = await syncRes.json();
    assert.equal(syncData.items.length, 6);
    assert.equal(fs.existsSync(path.join(tmpDir, 'data', 'analyzed_customers.db')), true);

    const euRow = syncData.items.find((x) => x.name === 'EU Buyer');
    assert.equal(euRow.market_region, 'EU');
    assert.equal(euRow.assigned_template_name, 'EU 产品开发信 · 316L / 304 / 碳钢 / 欧标铜卡压管件');
    assert.equal(euRow.assigned_sender_email, 'eu-sales@zep-tech.net');

    const usRow = syncData.items.find((x) => x.name === 'US Buyer');
    assert.equal(usRow.assigned_sender_email, 'us-sales@zep-tech.net');

    const ipsRow = syncData.items.find((x) => x.name === 'IPS Buyer');
    assert.equal(ipsRow.assigned_sender_email, 'ips@zep-tech.net');

    const valveRow = syncData.items.find((x) => x.name === 'Valve Buyer');
    assert.equal(valveRow.assigned_sender_email, 'valves@zep-tech.net');

    // 3. Batch send all customers using their respective designated mailboxes (as sales user!)
    const batchRes = await fetch(`${baseUrl}/api/send/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: salesCookie },
      body: JSON.stringify({
        customerIds: syncData.items.map((c) => c.customer_id),
        templateId: 'auto',
        senderId: 'auto',
        skipAlreadySent: true,
        delayMs: 0,
        sync: true,
      }),
    });
    assert.equal(batchRes.status, 200);
    const batchData = await batchRes.json();
    assert.equal(batchData.sent, 5);
    assert.equal(batchData.skipped, 1);

    // Verify each customer was sent from its exact designated mailbox!
    assert.equal(sentCalls.find((c) => c.to === 'us@americanpiping.com').from, 'us-sales@zep-tech.net');
    const euCall = sentCalls.find((c) => c.to === 'eu@europress.de');
    assert.equal(euCall.from, 'eu-sales@zep-tech.net');
    // Auto-CC contact director@zep-tech.net is included automatically; optional tech@zep-tech.net is not
    assert.deepEqual(euCall.cc, ['director@zep-tech.net']);
    assert.equal(sentCalls.find((c) => c.to === 'ips@globalips.com').from, 'ips@zep-tech.net');
    assert.equal(sentCalls.find((c) => c.to === 'valve@flowcontrol.com').from, 'valves@zep-tech.net');
    assert.equal(sentCalls.find((c) => c.to === 'liam@waverider.au').from, 'us-sales@zep-tech.net'); // default fallback

    // 4. Verify send logs recorded sender_email & sent_by, and analyzed DB updated outreach_status
    const logsData = await (await fetch(`${baseUrl}/api/logs`, { headers: adminHeaders })).json();
    assert.equal(logsData.logs.length, 5);
    const euLog = logsData.logs.find((l) => l.customer_email === 'eu@europress.de');
    assert.equal(euLog.sender_email, 'eu-sales@zep-tech.net');
    assert.equal(euLog.sent_by, '销售测试');

    const anAfter = await (await fetch(`${baseUrl}/api/analysis`, { headers: adminHeaders })).json();
    assert.equal(anAfter.items.find((x) => x.name === 'EU Buyer').outreach_status, 'sent');

    // 5. Verify .eml import API creates template + extracts attachment
    const subjB64 = Buffer.from('IPS GAS 产品合作开发信 for {{company_or_team}}', 'utf8').toString('base64');
    const emlSource = [
      'From: "Sales" <sales@zep-tech.net>',
      `Subject: =?UTF-8?B?${subjB64}?=`,
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="MIXBOUNDARY"',
      '',
      '--MIXBOUNDARY',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '<p>Dear {{greeting_name}},</p><p>Please check our <strong>IPS GAS</strong> catalog.</p>',
      '--MIXBOUNDARY',
      'Content-Type: application/pdf; name="catalog.pdf"',
      'Content-Disposition: attachment; filename="catalog.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('%PDF-1.4 fake pdf').toString('base64'),
      '--MIXBOUNDARY--',
    ].join('\r\n');

    const fd = new FormData();
    fd.append('file', new Blob([emlSource], { type: 'message/rfc822' }), 'ips-gas.eml');
    fd.append('match_product_keywords', 'IPS GAS');
    fd.append('importAttachments', 'true');

    const emlRes = await fetch(`${baseUrl}/api/templates/import-eml`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: fd,
    });
    assert.equal(emlRes.status, 201);
    const emlData = await emlRes.json();
    assert.equal(emlData.item.subject_template, 'IPS GAS 产品合作开发信 for {{company_or_team}}');
    assert.match(emlData.item.body_template, /Dear \{\{greeting_name\}\},/);
    assert.match(emlData.item.body_template, /IPS GAS catalog\./);
    assert.equal(emlData.importedAttachments.length, 1);
    assert.equal(emlData.importedAttachments[0].original_name, 'catalog.pdf');
    assert.ok(emlData.item.attachment_ids.includes(String(emlData.importedAttachments[0].id)));

    // 6. Verify .eml direct replacement of existing system template (preserves match rules!)
    const usTemplate = emlData.templates.find((t) => t.name.startsWith('US 产品开发信'));
    const replaceEml = 'Subject: Replaced US Copper Offer for {{company_or_team}}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHi {{greeting_name}}, custom EML body!';
    const fdReplace = new FormData();
    fdReplace.append('file', new Blob([replaceEml], { type: 'message/rfc822' }), 'us.eml');
    fdReplace.append('replaceTemplateId', String(usTemplate.id));
    const repRes = await fetch(`${baseUrl}/api/templates/import-eml`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: fdReplace,
    });
    assert.equal(repRes.status, 200);
    const repData = await repRes.json();
    assert.equal(repData.replaced, true);
    assert.equal(repData.item.id, usTemplate.id);
    assert.equal(repData.item.match_product_keywords, 'Copper US');
    assert.equal(repData.item.subject_template, 'Replaced US Copper Offer for {{company_or_team}}');
    assert.equal(repData.item.body_template, 'Hi {{greeting_name}}, custom EML body!');

    // 7. Verify Follow-up Tracking enrollment, custom interval days, due run & threaded reply headers
    const fuListRes = await fetch(`${baseUrl}/api/followups`, { headers: adminHeaders });
    assert.equal(fuListRes.status, 200);
    const fuListData = await fuListRes.json();
    assert.equal(fuListData.followups.length, 5);

    // Customize interval days on EU Buyer and mark due immediately to test scheduled threaded reply
    const euFollowup = fuListData.followups.find((f) => f.customer_email === 'eu@europress.de');
    assert.equal(euFollowup.sender_email, 'eu-sales@zep-tech.net');
    assert.equal(euFollowup.current_round, 0);

    const updateFuRes = await fetch(`${baseUrl}/api/followups/${euFollowup.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        custom_interval_days: 5,
        next_followup_at: '2020-01-01 00:00:00',
      }),
    });
    assert.equal(updateFuRes.status, 200);

    const runDueRes = await fetch(`${baseUrl}/api/followups/run-due`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ dryRun: false }),
    });
    assert.equal(runDueRes.status, 200);
    const runDueData = await runDueRes.json();
    assert.equal(runDueData.totalDue, 1);
    assert.equal(runDueData.sent, 1);

    // Check the sent follow-up email carried Re:, In-Reply-To, References, quoted original body, and EU mailbox
    const followupCall = sentCalls[sentCalls.length - 1];
    assert.equal(followupCall.from, 'eu-sales@zep-tech.net');
    assert.equal(followupCall.to, 'eu@europress.de');
    assert.deepEqual(followupCall.cc, ['director@zep-tech.net']);
    assert.match(followupCall.subject, /^Re: /);
    assert.equal(followupCall.inReplyTo, euFollowup.last_message_id);
    assert.equal(followupCall.references, euFollowup.last_message_id);
    assert.match(followupCall.text, /Original|wrote:/);

    const fuAfter = await (await fetch(`${baseUrl}/api/followups`, { headers: adminHeaders })).json();
    const euFollowupAfter = fuAfter.followups.find((f) => f.id === euFollowup.id);
    assert.equal(euFollowupAfter.current_round, 1);

    // 8. Verify .eml with inline cid image + HTML signature preserves images & signature in preview and outgoing email
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const richEml = [
      'From: "EU Team" <eu-sales@zep-tech.net>',
      'Subject: Rich Template With Image & Signature for {{company_or_team}}',
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="RELBOUNDARY"',
      '',
      '--RELBOUNDARY',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      '<p>Hello {{greeting_name}},</p><p><img src="cid:prod-banner@zep" alt="Product" /></p><div class="sig">{{sender_signature}}</div>',
      '--RELBOUNDARY',
      'Content-Type: image/png; name="banner.png"',
      'Content-ID: <prod-banner@zep>',
      'Content-Disposition: inline; filename="banner.png"',
      'Content-Transfer-Encoding: base64',
      '',
      fakePng.toString('base64'),
      '--RELBOUNDARY--',
    ].join('\r\n');

    // Configure an HTML logo signature on eu-sales@zep-tech.net
    const euSender = (await (await fetch(`${baseUrl}/api/senders`, { headers: adminHeaders })).json()).senders.find(
      (s) => s.email === 'eu-sales@zep-tech.net'
    );
    await fetch(`${baseUrl}/api/senders/${euSender.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        signature: '<b>Alice · EU Director</b><br/>Tel: +49 30 123456',
      }),
    });

    // Parse-eml returns data-URI previewHtml with inline image visible
    const parseFd = new FormData();
    parseFd.append('file', new Blob([richEml], { type: 'message/rfc822' }), 'rich.eml');
    const parseRes = await fetch(`${baseUrl}/api/templates/parse-eml`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: parseFd,
    });
    assert.equal(parseRes.status, 200);
    const parseJson = await parseRes.json();
    assert.equal(parseJson.hasHtml, true);
    assert.match(parseJson.previewHtml, /data:image\/png;base64,/);
    assert.equal(parseJson.attachments[0].isInline, true);

    // Import rich .eml and preview draft via /api/templates/preview
    const importRichFd = new FormData();
    importRichFd.append('file', new Blob([richEml], { type: 'message/rfc822' }), 'rich.eml');
    importRichFd.append('default_sender_id', String(euSender.id));
    const importRichRes = await fetch(`${baseUrl}/api/templates/import-eml`, {
      method: 'POST',
      headers: { Cookie: adminCookie },
      body: importRichFd,
    });
    assert.equal(importRichRes.status, 201);
    const importRichData = await importRichRes.json();
    const imgAttId = importRichData.importedAttachments[0].id;
    assert.match(importRichData.item.html_template, new RegExp(`/api/attachments/${imgAttId}/content`));

    // Verify authenticated image content endpoint works for browser thumbnails/iframe
    const imgHttpRes = await fetch(`${baseUrl}/api/attachments/${imgAttId}/content`, { headers: { Cookie: adminCookie } });
    assert.equal(imgHttpRes.status, 200);
    assert.equal(imgHttpRes.headers.get('content-type'), 'image/png');

    // Verify live template preview resolves both embedded image URL and sender signature HTML
    const prevDraftRes = await fetch(`${baseUrl}/api/templates/preview`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        subject_template: importRichData.item.subject_template,
        body_template: importRichData.item.body_template,
        html_template: importRichData.item.html_template,
        default_sender_id: euSender.id,
        attachment_ids: importRichData.item.attachment_ids,
      }),
    });
    assert.equal(prevDraftRes.status, 200);
    const prevDraftData = await prevDraftRes.json();
    assert.match(prevDraftData.previewHtml, new RegExp(`/api/attachments/${imgAttId}/content`));
    assert.match(prevDraftData.previewHtml, /<b>Alice · EU Director<\/b>/);

    // Send single email with rich template -> outgoing mailer receives html with cid: + inlineAttachments
    const singleRichRes = await fetch(`${baseUrl}/api/send/single`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        customerId: euFollowup.customer_id,
        templateId: importRichData.item.id,
        senderId: euSender.id,
        enrollFollowup: false,
      }),
    });
    assert.equal(singleRichRes.status, 200);
    const richCall = sentCalls[sentCalls.length - 1];
    assert.match(richCall.html, /cid:prod-banner@zep/);
    assert.match(richCall.html, /<b>Alice · EU Director<\/b>/);
    assert.equal(richCall.inlineAttachments.length, 1);
    assert.equal(richCall.inlineAttachments[0].cid, 'prod-banner@zep');

    // 9. Verify real-time CRM DB change auto-sync (insert / update / delete in crm.db immediately reflects in CardOutreach)
    const crmWriter = new Database(crmDbPath);
    const insInfo = crmWriter
      .prepare(
        "INSERT INTO customers (name, company, title, needed_product, email, address, notes, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))"
      )
      .run(
        'Fresh CRM Lead',
        'Realtime Piping GmbH',
        'Director',
        '316L',
        'fresh@realtime-piping.de',
        'Munich, Germany',
        'Added directly in CardCRM after Outreach startup.'
      );
    const newCrmId = insInfo.lastInsertRowid;

    // Without manually calling /api/analysis/sync, reading /api/analysis and /api/customers automatically syncs!
    const autoAnData = await (await fetch(`${baseUrl}/api/analysis`, { headers: adminHeaders })).json();
    const syncedLead = autoAnData.items.find((x) => x.customer_id === Number(newCrmId));
    assert.ok(syncedLead, 'Newly inserted CRM customer must auto-sync into analyzed_customers.db');
    assert.equal(syncedLead.email, 'fresh@realtime-piping.de');

    const autoCustData = await (await fetch(`${baseUrl}/api/customers`, { headers: adminHeaders })).json();
    assert.ok(autoCustData.items.some((x) => x.id === Number(newCrmId) && x.analysis?.customer_id === Number(newCrmId)));

    // Updating email/company in CRM auto-updates analyzed_customers.db too
    crmWriter
      .prepare("UPDATE customers SET email = ?, needed_product = ? WHERE id = ?")
      .run('updated@realtime-piping.de', 'Copper US', newCrmId);
    const syncStatusRes = await (await fetch(`${baseUrl}/api/sync/status`, { headers: adminHeaders })).json();
    assert.equal(syncStatusRes.changed, true);
    const updatedLead = (await (await fetch(`${baseUrl}/api/analysis`, { headers: adminHeaders })).json()).items.find(
      (x) => x.customer_id === Number(newCrmId)
    );
    assert.equal(updatedLead.email, 'updated@realtime-piping.de');

    // Deleting customer in CRM removes stale record from analyzed_customers.db
    crmWriter.prepare('DELETE FROM customers WHERE id = ?').run(newCrmId);
    crmWriter.close();
    const afterDelAn = await (await fetch(`${baseUrl}/api/analysis`, { headers: adminHeaders })).json();
    assert.equal(afterDelAn.items.some((x) => x.customer_id === Number(newCrmId)), false);
  } finally {
    server.close();
    store.close();
    analysisStore.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseEmlBuffer decodes RFC2047 headers, quoted-printable, and HTML-to-text cleanly', () => {
  const gbkSubjectB64 = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x20, 0x45, 0x4d, 0x4c]).toString('base64'); // "中文 EML"
  const raw = [
    `Subject: =?GBK?B?${gbkSubjectB64}?=`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hello {{greeting_name}},=0D=0AThis is a test=20line.',
  ].join('\r\n');

  const parsed = parseEmlBuffer(Buffer.from(raw, 'utf8'), 'sample.eml');
  assert.equal(parsed.subject, '中文 EML');
  assert.match(parsed.body, /Hello \{\{greeting_name\}\},/);
  assert.match(parsed.body, /This is a test line\./);
});

test('CRMReader safely reads live CardCRM database in readonly mode if present', () => {
  const liveDb = '/Users/oklou/.gemini/antigravity/scratch/card-crm/data/crm.db';
  if (!fs.existsSync(liveDb)) return;
  const reader = new CRMReader(liveDb);
  const status = reader.testConnection();
  assert.equal(status.ok, true);
  assert.ok(status.totalCustomers >= 0);
});

test('IMAP reply monitor classifies human reply / OOO / bounce and AI generates threaded follow-up', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-outreach-reply-track-'));
  const crmDbPath = path.join(tmpDir, 'crm.db');
  createMockCrmDb(crmDbPath);

  const sentCalls = [];
  const mockInboxByEmail = new Map();
  let aiFollowupCalls = 0;

  const { app, store, analysisStore, runDueFollowups } = createApp({
    dataDir: path.join(tmpDir, 'data'),
    attachmentsDir: path.join(tmpDir, 'attachments'),
    defaultCrmDbPath: crmDbPath,
    mailerImpl: {
      verifySmtpConnection: async () => ({ ok: true }),
      sendOutreachEmail: async ({ settings, to, cc, subject, text, html, attachments, inlineAttachments, inReplyTo, references, dryRun }) => {
        if (dryRun) return { status: 'simulated', messageId: 'sim-track' };
        const msgId = `<track-${sentCalls.length + 1}@zep-tech.net>`;
        sentCalls.push({
          from: settings.sender_email,
          to,
          cc: cc || [],
          subject,
          text,
          html: html || '',
          attachments: attachments || [],
          inlineAttachments: inlineAttachments || [],
          inReplyTo: inReplyTo || '',
          references: references || '',
          messageId: msgId,
        });
        return { status: 'sent', messageId: msgId };
      },
    },
    imapImpl: {
      verifyImapConnection: async () => ({ ok: true, host: 'imap.exmail.qq.com', port: 993, user: 'us-sales@zep-tech.net' }),
      fetchRecentInboxMessages: async (account) => mockInboxByEmail.get(account.email || account.smtp_user) || [],
    },
    analyzerImpl: {
      generateFollowupWithAI: async ({ followup, roundNum }) => {
        aiFollowupCalls += 1;
        return {
          body: `Hi there (AI Round ${roundNum}), just checking if you had a chance to review my note about "${followup.original_subject}".`,
          modelUsed: 'mock-followup-llm',
        };
      },
    },
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'kanranhu@zep-tech.net', password: '62790100' }),
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    // Create designated sender with SMTP (IMAP host auto-derived as imap.exmail.qq.com)
    const sndRes = await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'US 跟踪主邮箱',
        email: 'us-sales@zep-tech.net',
        smtp_host: 'smtp.exmail.qq.com',
        smtp_user: 'us-sales@zep-tech.net',
        smtp_pass: 'secret123',
        is_default: true,
      }),
    });
    assert.equal(sndRes.status, 201);
    const sndJson = await sndRes.json();
    assert.equal(sndJson.sender.effective_imap_host, 'imap.exmail.qq.com');

    // Verify IMAP test endpoint
    const imapTestRes = await fetch(`${baseUrl}/api/senders/${sndJson.sender.id}/test-imap`, {
      method: 'POST',
      headers,
    });
    assert.equal(imapTestRes.status, 200);

    // Configure notification email for human replies + 4-day OOO deferral
    await fetch(`${baseUrl}/api/followups/steps`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        reply_notify_emails: 'sales-alert@zep-tech.net',
        ooo_defer_days: 4,
        followup_use_ai: true,
      }),
    });

    // Send initial outreach emails to 3 distinct CRM customers (US Buyer, EU Buyer, IPS Buyer)
    const custRes = await (await fetch(`${baseUrl}/api/customers`, { headers })).json();
    const targets = custRes.items.filter((c) => ['us@americanpiping.com', 'eu@europress.de', 'ips@globalips.com'].includes(c.email));
    assert.equal(targets.length, 3);

    await fetch(`${baseUrl}/api/send/batch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerIds: targets.map((c) => c.id),
        templateId: 'auto',
        senderId: sndJson.sender.id,
        skipAlreadySent: true,
        delayMs: 0,
        sync: true,
      }),
    });
    assert.equal(sentCalls.length, 3);

    const fuData = await (await fetch(`${baseUrl}/api/followups`, { headers })).json();
    const usFu = fuData.followups.find((f) => f.customer_email === 'us@americanpiping.com');
    const euFu = fuData.followups.find((f) => f.customer_email === 'eu@europress.de');
    const ipsFu = fuData.followups.find((f) => f.customer_email === 'ips@globalips.com');
    assert.ok(usFu.root_message_id);
    assert.ok(usFu.last_contact_at);
    assert.equal(usFu.current_round, 0);

    // Feed 3 inbound emails to mock IMAP inbox:
    // 1) US Buyer -> Out of Office (should become 'deferred' / 顺延)
    // 2) EU Buyer -> Undeliverable DSN Bounce (should become 'bounced' / 退信)
    // 3) IPS Buyer -> Real Human Reply with In-Reply-To matching root_message_id (should become 'replied' + email notify sales-alert@zep-tech.net)
    mockInboxByEmail.set('us-sales@zep-tech.net', [
      {
        accountEmail: 'us-sales@zep-tech.net',
        uid: 101,
        messageId: '<ooo-101@americanpiping.com>',
        inReplyTo: usFu.root_message_id,
        references: usFu.root_message_id,
        fromEmail: 'us@americanpiping.com',
        subject: `Automatic reply: Out of Office - Re: ${usFu.original_subject}`,
        bodyText: 'Thank you for your email. I am currently out of office on annual leave until next Monday.',
        receivedAt: '2026-11-29 10:00:00',
      },
      {
        accountEmail: 'us-sales@zep-tech.net',
        uid: 102,
        messageId: '<dsn-102@mailer.europress.de>',
        inReplyTo: '',
        references: '',
        fromEmail: 'mailer-daemon@europress.de',
        subject: `Undeliverable: ${euFu.original_subject}`,
        bodyText: `550 5.1.1 The email account eu@europress.de does not exist.\nOriginal-Message-ID: ${euFu.root_message_id}`,
        receivedAt: '2026-11-29 10:05:00',
      },
      {
        accountEmail: 'us-sales@zep-tech.net',
        uid: 103,
        messageId: '<human-103@globalips.com>',
        inReplyTo: ipsFu.root_message_id,
        references: ipsFu.root_message_id,
        fromEmail: 'ips@globalips.com',
        subject: `Re: ${ipsFu.original_subject}`,
        bodyText: 'Hi! Please send us your catalog and CIF price list for 2 inch IPS Valve 316L.',
        receivedAt: '2026-11-29 10:10:00',
      },
    ]);

    const scanRes = await fetch(`${baseUrl}/api/followups/scan-replies`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dryRunNotify: false }),
    });
    assert.equal(scanRes.status, 200);
    const scanData = await scanRes.json();
    assert.equal(scanData.processedReplies, 3);
    assert.equal(scanData.oooDeferred, 1);
    assert.equal(scanData.bounced, 1);
    assert.equal(scanData.humanReplies, 1);

    const usAfterScan = scanData.followups.find((f) => f.id === usFu.id);
    const euAfterScan = scanData.followups.find((f) => f.id === euFu.id);
    const ipsAfterScan = scanData.followups.find((f) => f.id === ipsFu.id);
    assert.equal(usAfterScan.status, 'deferred');
    assert.ok(usAfterScan.defer_until);
    assert.equal(euAfterScan.status, 'bounced');
    assert.equal(ipsAfterScan.status, 'replied');

    // Confirm sales notification email was sent for IPS Buyer human reply
    const alertEmail = sentCalls.find((c) => c.to === 'sales-alert@zep-tech.net');
    assert.ok(alertEmail, 'Sales alert email must be sent on human reply');
    assert.match(alertEmail.subject, /Global IPS Corp|IPS Buyer|ips@globalips\.com/);

    // Re-running scan must deduplicate already-processed inbound emails
    const rescanData = await (
      await fetch(`${baseUrl}/api/followups/scan-replies`, { method: 'POST', headers, body: JSON.stringify({}) })
    ).json();
    assert.equal(rescanData.processedReplies, 0);

    // Force US Buyer's deferred followup due now and trigger AI follow-up stream
    store.updateFollowup(usFu.id, { next_followup_at: '2020-01-01 00:00:00' });
    const dueSummary = await runDueFollowups({ dryRun: false, useAi: true });
    assert.equal(dueSummary.totalDue, 1);
    assert.equal(dueSummary.sent, 1);
    assert.equal(aiFollowupCalls, 1);

    const fuSent = sentCalls[sentCalls.length - 1];
    assert.equal(fuSent.to, 'us@americanpiping.com');
    assert.equal(fuSent.inReplyTo, usFu.root_message_id);
    assert.ok(fuSent.references.includes(usFu.root_message_id));
    assert.match(fuSent.text, /AI Round 1/);

    const usAfterFu = store.getFollowup(usFu.id);
    assert.equal(usAfterFu.current_round, 1);
    assert.equal(usAfterFu.status, 'active');

    // Verify plain-text template with attached signature/product image automatically embeds it inline (cid:) instead of sending as plain attachment
    const sigPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const attFd = new FormData();
    attFd.append('file', new Blob([sigPng], { type: 'image/png' }), 'zep_signature_banner.png');
    const upRes = await fetch(`${baseUrl}/api/attachments`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: attFd,
    });
    assert.equal(upRes.status, 201);
    const sigAttId = (await upRes.json()).item.id;

    const plainTplWithImg = store.createTemplate({
      name: 'Plain Text Template + Checked Signature Image',
      subject_template: 'Offer for {{company_or_team}}',
      body_template: 'Dear {{greeting_name}},\n\nBest regards,\nKanran Hu',
      html_template: '',
      attachment_ids: String(sigAttId),
    });

    const singleImgRes = await fetch(`${baseUrl}/api/send/single`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerId: targets[0].id,
        templateId: plainTplWithImg.id,
        senderId: sndJson.sender.id,
        enrollFollowup: false,
      }),
    });
    assert.equal(singleImgRes.status, 200);
    const imgSendCall = sentCalls[sentCalls.length - 1];
    assert.match(imgSendCall.html, new RegExp(`cid:att-${sigAttId}@cardoutreach`));
    assert.equal(imgSendCall.inlineAttachments.length, 1);
    assert.equal(imgSendCall.inlineAttachments[0].id, sigAttId);

    // Regression: deleting a previously embedded signature image cleans dead references and allows re-uploading & re-embedding
    const tplHtmlEmbedRes = await fetch(`${baseUrl}/api/templates/${plainTplWithImg.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        name: plainTplWithImg.name,
        subject_template: plainTplWithImg.subject_template,
        body_template: plainTplWithImg.body_template,
        html_template: `<p>Dear {{greeting_name}},</p><p><img src="/api/attachments/${sigAttId}/content" alt="zep_signature_banner.png" style="max-width:100%;height:auto;" /></p>`,
        attachment_ids: String(sigAttId),
      }),
    });
    assert.equal(tplHtmlEmbedRes.status, 200);

    const delSigRes = await fetch(`${baseUrl}/api/attachments/${sigAttId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delSigRes.status, 200);
    const delSigJson = await delSigRes.json();
    assert.equal(delSigJson.ok, true);
    const cleanedTpl = delSigJson.templates.find((t) => t.id === plainTplWithImg.id);
    assert.ok(cleanedTpl);
    assert.equal(cleanedTpl.attachment_ids, '');
    assert.ok(!cleanedTpl.html_template.includes(`/api/attachments/${sigAttId}/content`));

    // Re-upload a fresh signature image and re-embed into the same template
    const attFd2 = new FormData();
    attFd2.append('file', new Blob([sigPng], { type: 'image/png' }), 'zep_signature_banner_v2.png');
    const upRes2 = await fetch(`${baseUrl}/api/attachments`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: attFd2,
    });
    assert.equal(upRes2.status, 201);
    const newSigAttId = (await upRes2.json()).item.id;

    const reEmbedRes = await fetch(`${baseUrl}/api/templates/${plainTplWithImg.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        name: plainTplWithImg.name,
        subject_template: plainTplWithImg.subject_template,
        body_template: '',
        html_template: `<p>Dear {{greeting_name}},</p><p><img src="/api/attachments/${newSigAttId}/content" alt="zep_signature_banner_v2.png" style="max-width:100%;height:auto;" /></p>`,
        attachment_ids: String(newSigAttId),
      }),
    });
    assert.equal(reEmbedRes.status, 200);

    const singleReEmbedRes = await fetch(`${baseUrl}/api/send/single`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerId: targets[0].id,
        templateId: plainTplWithImg.id,
        senderId: sndJson.sender.id,
        enrollFollowup: false,
      }),
    });
    assert.equal(singleReEmbedRes.status, 200);
    const reEmbedCall = sentCalls[sentCalls.length - 1];
    assert.match(reEmbedCall.html, new RegExp(`cid:att-${newSigAttId}@cardoutreach`));
    assert.ok(!reEmbedCall.html.includes(`/api/attachments/${sigAttId}/content`));
    assert.equal(reEmbedCall.inlineAttachments.length, 1);
    assert.equal(reEmbedCall.inlineAttachments[0].id, newSigAttId);

    // Verify natural image dimension extraction & 1:1 preview vs outgoing email sizing normalization
    const bigPng = Buffer.alloc(32);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).copy(bigPng, 0);
    bigPng.write('IHDR', 12, 'ascii');
    bigPng.writeUInt32BE(1200, 16);
    bigPng.writeUInt32BE(400, 20);
    const attFdBig = new FormData();
    attFdBig.append('file', new Blob([bigPng], { type: 'image/png' }), 'banner_1200x400.png');
    const upBigRes = await fetch(`${baseUrl}/api/attachments`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: attFdBig,
    });
    assert.equal(upBigRes.status, 201);
    const bigItem = (await upBigRes.json()).item;
    assert.equal(bigItem.natural_width, 1200);
    assert.equal(bigItem.natural_height, 400);

    // Check legacy max-width:300px in HTML normalizes identically to width="300" height="100" in BOTH preview & sent mail
    const sizePreviewRes = await fetch(`${baseUrl}/api/templates/preview`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        subject_template: 'Size match',
        body_template: 'Hi {{greeting_name}}',
        html_template: `<p>Hi {{greeting_name}}</p><p><img src="/api/attachments/${bigItem.id}/content" style="max-width:300px;height:auto;" /></p>`,
        attachment_ids: String(bigItem.id),
        customerId: targets[0].id,
      }),
    });
    assert.equal(sizePreviewRes.status, 200);
    const sizePreviewJson = await sizePreviewRes.json();
    assert.match(sizePreviewJson.previewHtml, /width="300" height="100"/);
    assert.match(sizePreviewJson.previewHtml, /style="[^"]*width:300px/);
    assert.match(sizePreviewJson.previewHtml, /style="[^"]*max-width:100%/);
    assert.match(sizePreviewJson.previewHtml, /style="[^"]*height:auto/);

    const sizeTpl = store.createTemplate({
      name: '1:1 Dimension Sync Template',
      subject_template: 'Size match',
      body_template: 'Hi {{greeting_name}}',
      html_template: `<p>Hi {{greeting_name}}</p><p><img src="/api/attachments/${bigItem.id}/content" style="max-width:300px;height:auto;" /></p>`,
      attachment_ids: String(bigItem.id),
    });
    const sizeSendRes = await fetch(`${baseUrl}/api/send/single`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerId: targets[0].id,
        templateId: sizeTpl.id,
        senderId: sndJson.sender.id,
        enrollFollowup: false,
      }),
    });
    assert.equal(sizeSendRes.status, 200);
    const sizeSent = sentCalls[sentCalls.length - 1];
    assert.match(sizeSent.html, /width="300" height="100"/);
    assert.match(sizeSent.html, /style="[^"]*width:300px/);
    assert.match(sizeSent.html, /style="[^"]*max-width:100%/);
    assert.match(sizeSent.html, /style="[^"]*height:auto/);

    // Verify CC contacts can be added and deleted cleanly for send modals
    const addCcRes = await fetch(`${baseUrl}/api/cc-contacts`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email: 'cc-test@zeptech.com', name: 'Sales Director', auto_check: true }),
    });
    assert.equal(addCcRes.status, 201);
    const addCcJson = await addCcRes.json();
    assert.ok(addCcJson.ccContacts.some((c) => c.email === 'cc-test@zeptech.com'));
    const delCcRes = await fetch(`${baseUrl}/api/cc-contacts/${addCcJson.item.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delCcRes.status, 200);
    const delCcJson = await delCcRes.json();
    assert.equal(delCcJson.ok, true);
    assert.ok(!delCcJson.ccContacts.some((c) => c.email === 'cc-test@zeptech.com'));

    // Verify Holiday Greeting Broadcast: country classification, overrides, and sending to ALL customers (including previously contacted ones)
    assert.equal(inferCustomerCountry({ address: 'Tel Aviv, Israel', phone: '+972 3-5550199' }).country_code, 'IL');
    assert.equal(inferCustomerCountry({ address: 'Munich, Germany', email: 'hans@pipe.de' }).country_code, 'DE');
    assert.equal(inferCustomerCountry({ phone: '+44 20 7946 0958', website: 'https://ukpipe.co.uk' }).country_code, 'GB');
    assert.equal(inferCustomerCountry({ address: 'Dubai, UAE', phone: '+971-4-5550100' }).country_code, 'AE');
    assert.equal(inferCustomerCountry({ email: 'contact@example.com' }).country_code, 'UNKNOWN');

    const holOvRes = await fetch(`${baseUrl}/api/holiday/overview`, { headers: { Cookie: cookie } });
    assert.equal(holOvRes.status, 200);
    const holOv = await holOvRes.json();
    assert.ok(holOv.holidayTemplates.length >= 8);
    assert.ok(holOv.holidayTemplates.some((t) => t.holiday_key === 'christmas'));
    assert.ok(holOv.holidayTemplates.some((t) => t.holiday_key === 'jewish_hanukkah'));
    assert.ok(holOv.holidayTemplates.some((t) => t.holiday_key === 'jewish_rosh_hashanah'));

    // Ensure regular product matching NEVER picks a holiday template
    const allTemplates = store.listTemplates({ activeOnly: true });
    const regMatch = matchTemplateForCustomer({ name: 'Test', needed_product: 'Copper US' }, allTemplates);
    assert.notEqual(regMatch?.template?.template_type, 'holiday');

    // Override a customer to IL (Israel) and send Hanukkah greeting even though this customer was already sent regular outreach earlier!
    const targetCust = targets[0];
    const setCountryRes = await fetch(`${baseUrl}/api/holiday/customer-country`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ customerId: targetCust.id, country_code: 'IL' }),
    });
    assert.equal(setCountryRes.status, 200);
    const setCountryJson = await setCountryRes.json();
    const updatedTarget = setCountryJson.customers.find((c) => c.id === targetCust.id);
    assert.equal(updatedTarget.country_code, 'IL');
    assert.equal(updatedTarget.country_name, '以色列');

    const hanukkahTpl = holOv.holidayTemplates.find((t) => t.holiday_key === 'jewish_hanukkah');
    assert.ok(hanukkahTpl);
    const fuCountBefore = store.listFollowups().length;
    const holSendRes = await fetch(`${baseUrl}/api/holiday/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerIds: [targetCust.id],
        templateId: hanukkahTpl.id,
        senderId: sndJson.sender.id,
        dryRun: false,
        sync: true,
      }),
    });
    assert.equal(holSendRes.status, 200);
    const holJob = await holSendRes.json();
    assert.equal(holJob.sent, 1);
    assert.equal(holJob.skipped, 0);
    const holSentEmail = sentCalls[sentCalls.length - 1];
    assert.match(holSentEmail.subject, /Hanukkah/i);
    assert.equal(store.listFollowups().length, fuCountBefore);

    // Re-running with skipRecentDays: 14 skips duplicate send of same holiday template
    const holDupRes = await fetch(`${baseUrl}/api/holiday/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerIds: [targetCust.id],
        templateId: hanukkahTpl.id,
        senderId: sndJson.sender.id,
        skipRecentDays: 14,
        dryRun: false,
        sync: true,
      }),
    });
    assert.equal(holDupRes.status, 200);
    const holDupJob = await holDupRes.json();
    assert.equal(holDupJob.sent, 0);
    assert.equal(holDupJob.skipped, 1);

    // Verify Holiday templates save & send embedded body image + signature image with 1:1 inline CID rendering
    const saveHolImgRes = await fetch(`${baseUrl}/api/templates/${hanukkahTpl.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        subject_template: hanukkahTpl.subject_template,
        body_template: hanukkahTpl.body_template,
        html_template: `<p>Chag Sameach {{greeting_name}}!</p><p><img src="/api/attachments/${bigItem.id}/content" width="300" height="100" style="width:300px;max-width:100%;height:auto;display:block;" /></p><div style="margin-top:12px;">{{sender_signature}}</div>`,
        attachment_ids: String(bigItem.id),
      }),
    });
    assert.equal(saveHolImgRes.status, 200);
    const savedHolTpl = (await saveHolImgRes.json()).item;
    assert.equal(savedHolTpl.template_type, 'holiday');

    const holImgSendRes = await fetch(`${baseUrl}/api/holiday/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerIds: [targetCust.id],
        templateId: hanukkahTpl.id,
        senderId: sndJson.sender.id,
        attachmentIds: [bigItem.id],
        skipRecentDays: 0,
        dryRun: false,
        sync: true,
      }),
    });
    assert.equal(holImgSendRes.status, 200);
    const holImgJob = await holImgSendRes.json();
    assert.equal(holImgJob.sent, 1);
    const holImgSent = sentCalls[sentCalls.length - 1];
    assert.match(holImgSent.html, new RegExp(`cid:att-${bigItem.id}@cardoutreach`));
    assert.match(holImgSent.html, /width="300" height="100"/);
    assert.equal(holImgSent.inlineAttachments[0].id, bigItem.id);

    // Verify Exhibition & Visit Invitation campaign (EU/US/ME/Other regions + ZEP Factory Visit)
    assert.equal(inferCustomerCountry({ address: 'Munich, Germany' }).region_group, 'EU');
    assert.equal(inferCustomerCountry({ address: 'Houston, TX, USA' }).region_group, 'US');
    assert.equal(inferCustomerCountry({ address: 'Dubai, UAE' }).region_group, 'ME');
    assert.equal(inferCustomerCountry({ address: 'Tokyo, Japan' }).region_group, 'OTHER');

    const evOvRes = await fetch(`${baseUrl}/api/campaign/overview?type=event`, { headers: { Cookie: cookie } });
    assert.equal(evOvRes.status, 200);
    const evOv = await evOvRes.json();
    assert.equal(evOv.campaignType, 'event');
    assert.ok(evOv.eventTemplates.length >= 6);
    assert.ok(evOv.eventTemplates.some((t) => t.holiday_key === 'expo_eu'));
    assert.ok(evOv.eventTemplates.some((t) => t.holiday_key === 'expo_us'));
    assert.ok(evOv.eventTemplates.some((t) => t.holiday_key === 'expo_me'));
    assert.ok(evOv.eventTemplates.some((t) => t.holiday_key === 'expo_global'));
    assert.ok(evOv.eventTemplates.some((t) => t.holiday_key === 'visit_zep_factory'));

    // Ensure regular product outreach matcher never picks event templates either
    const regCheckAfterEvent = matchTemplateForCustomer({ name: 'Eu Buyer', market_region: 'EU' }, store.listTemplates({ activeOnly: true }));
    assert.equal(regCheckAfterEvent?.template?.template_type || 'outreach', 'outreach');

    const factoryTpl = evOv.eventTemplates.find((t) => t.holiday_key === 'visit_zep_factory');
    const evSendRes = await fetch(`${baseUrl}/api/campaign/send`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerIds: [targetCust.id],
        templateId: factoryTpl.id,
        campaignType: 'event',
        senderId: sndJson.sender.id,
        attachmentIds: [bigItem.id],
        htmlOverride: `<p>Welcome to ZEP Tech Factory!</p><p><img src="/api/attachments/${bigItem.id}/content" width="300" height="100" style="width:300px;max-width:100%;height:auto;" /></p>`,
        skipRecentDays: 0,
        dryRun: false,
        sync: true,
      }),
    });
    assert.equal(evSendRes.status, 200);
    const evJob = await evSendRes.json();
    assert.equal(evJob.kind, 'event');
    assert.ok(evJob.batchId.startsWith('event_'));
    assert.equal(evJob.sent, 1);
    const evSent = sentCalls[sentCalls.length - 1];
    assert.match(evSent.subject, /ZEP Tech Factory/i);
    assert.match(evSent.html, new RegExp(`cid:att-${bigItem.id}@cardoutreach`));
    assert.equal(store.listFollowups().length, fuCountBefore);

    // Verify 5-dimension customer filtering (country, website, company, created_by, created_date) and social discovery/save APIs
    const mockDb = new Database(crmDbPath);
    mockDb
      .prepare("UPDATE customers SET website = 'https://www.europress.de', phone = '+49 30 12345678', created_by = 'SalesAlice', created_at = '2026-12-20 09:30:00' WHERE company = 'EuroPress GmbH'")
      .run();
    mockDb.close();

    const filteredCustRes = await fetch(
      `${baseUrl}/api/customers?country=${encodeURIComponent('德国')}&website=europress.de&company=${encodeURIComponent('EuroPress GmbH')}&created_by=SalesAlice&created_date=2026-12-20`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(filteredCustRes.status, 200);
    const filteredCustJson = await filteredCustRes.json();
    assert.equal(filteredCustJson.items.length, 1);
    assert.equal(filteredCustJson.items[0].company, 'EuroPress GmbH');
    assert.ok(filteredCustJson.facets.websites.some((w) => w.name === 'europress.de'));
    assert.ok(filteredCustJson.facets.creators.some((u) => u.name === 'SalesAlice'));
    assert.ok(filteredCustJson.facets.dates.some((d) => d.name === '2026-12-20'));
    assert.ok(filteredCustJson.items[0].social_search_links.some((l) => l.platform === 'linkedin'));

    const filteredAnRes = await fetch(
      `${baseUrl}/api/analysis?country=${encodeURIComponent('德国')}&website=europress.de&company=${encodeURIComponent('EuroPress GmbH')}&created_by=SalesAlice&created_date=2026-12-20`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(filteredAnRes.status, 200);
    const filteredAnJson = await filteredAnRes.json();
    assert.equal(filteredAnJson.items.length, 1);
    assert.equal(filteredAnJson.items[0].company, 'EuroPress GmbH');

    // Verify social link extraction & CRUD endpoints
    const euCustomer = filteredCustJson.items[0];
    const searchLinks = buildSocialSearchLinks(euCustomer);
    assert.ok(searchLinks.some((s) => s.url.includes('linkedin.com/search/results/people')));

    const extracted = extractSocialUrlsFromHtml(
      '<a href="https://www.linkedin.com/company/europress-gmbh/">LI</a> <a href="https://instagram.com/europress_de">IG</a>'
    );
    assert.equal(extracted.length, 2);

    const disc = await discoverSocialAccountsForCustomer(euCustomer, {
      fetchFn: async (u) => ({
        ok: true,
        status: 200,
        text: async () =>
          u.includes('europress.de')
            ? '<a href="https://www.linkedin.com/company/europress-gmbh">LinkedIn</a><a href="https://wa.me/493012345678">WhatsApp</a>'
            : '',
      }),
    });
    assert.ok(disc.candidates.some((c) => c.url.includes('linkedin.com/company/europress-gmbh')));

    const saveSocialRes = await fetch(`${baseUrl}/api/customers/${euCustomer.id}/social/save`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        url: 'https://www.linkedin.com/in/eu-buyer-europress',
        label: '采购经理 LinkedIn',
      }),
    });
    assert.equal(saveSocialRes.status, 200);
    const saveSocialJson = await saveSocialRes.json();
    assert.ok(saveSocialJson.savedLinks.some((l) => l.url === 'https://www.linkedin.com/in/eu-buyer-europress'));

    const savedLinkId = saveSocialJson.savedLinks[0].id;
    const delSocialRes = await fetch(`${baseUrl}/api/customers/${euCustomer.id}/social/${savedLinkId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    assert.equal(delSocialRes.status, 200);
    const delSocialJson = await delSocialRes.json();
    assert.equal(delSocialJson.savedLinks.length, 0);
  } finally {
    server.close();
    store.close();
    analysisStore.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Selected customer AI analysis searches social media pages and saves verified links', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-outreach-an-social-'));
  const crmDbPath = path.join(tmpDir, 'crm.db');
  createMockCrmDb(crmDbPath);

  const socialDiscoverCalls = [];
  const analyzerSocialInputs = [];

  const { app, store, analysisStore } = createApp({
    dataDir: path.join(tmpDir, 'data'),
    attachmentsDir: path.join(tmpDir, 'attachments'),
    defaultCrmDbPath: crmDbPath,
    socialDiscoverImpl: async (customer) => {
      socialDiscoverCalls.push(customer.id);
      const slug = String(customer.company || customer.name || 'lead')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      return {
        customerId: customer.id,
        company: customer.company,
        name: customer.name,
        website: customer.website || '',
        candidates: [
          {
            platform: 'linkedin',
            label: 'LinkedIn',
            url: `https://www.linkedin.com/company/${slug}`,
            source: 'website_scrape',
            confidence: 'high',
            title: `${customer.company || customer.name} Official LinkedIn`,
          },
          {
            platform: 'instagram',
            label: 'Instagram',
            url: `https://www.instagram.com/${slug}/`,
            source: 'search_engine',
            confidence: 'medium',
            title: `${customer.company || customer.name} IG`,
          },
        ],
        notes: ['官网抓取发现 LinkedIn 页面', '搜索引擎命中 Instagram 页面'],
      };
    },
    analyzerImpl: {
      analyzeCustomerWithLLM: async (customer, aiSettings, { socialCandidates = [] } = {}) => {
        analyzerSocialInputs.push({ customerId: customer.id, count: socialCandidates.length });
        const linkedin = socialCandidates.find((s) => s.platform === 'linkedin');
        return {
          market_region: 'EU',
          customer_role: 'Contractor',
          inferred_products: ['PEX-a Pipe', 'Brass Fittings'],
          pain_points: ['Lead time'],
          intent_level: 'high',
          recommended_category: 'EU',
          include_ips_addon: false,
          ai_summary: `${customer.company || customer.name} high-potential lead`,
          personalized_hook: 'Notice your focus on PEX piping systems.',
          verified_social_urls: linkedin ? [linkedin.url] : [],
          analysis_engine: 'llm',
          analysis_model: 'mock-social-llm',
        };
      },
    },
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'kanranhu@zep-tech.net', password: '62790100' }),
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    const custList = await (await fetch(`${baseUrl}/api/customers`, { headers })).json();
    assert.ok(custList.items.length >= 2);
    const custA = custList.items[0];
    const custB = custList.items[1];
    analyzerSocialInputs.length = 0;

    // Analyze selected 2 customers with social discovery enabled
    const selRes = await fetch(`${baseUrl}/api/analysis/analyze-selected`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerIds: [custA.id, custB.id],
        discoverSocial: true,
      }),
    });
    assert.equal(selRes.status, 200);
    const selJson = await selRes.json();
    assert.equal(selJson.ok, true);
    assert.equal(selJson.analyzedCount, 2);
    assert.equal(selJson.failedCount, 0);
    assert.ok(selJson.socialDiscoveredTotal >= 4);
    assert.deepEqual(socialDiscoverCalls, [custA.id, custB.id]);
    assert.deepEqual(
      analyzerSocialInputs.map((x) => x.count),
      [2, 2]
    );

    // Verify discovered + AI-verified social links were saved for custA
    const socialARes = await fetch(`${baseUrl}/api/customers/${custA.id}/social`, { headers });
    assert.equal(socialARes.status, 200);
    const socialA = await socialARes.json();
    assert.ok(socialA.savedLinks.some((l) => l.platform === 'linkedin' && l.source === 'ai_verified'));
    assert.ok(socialA.savedLinks.some((l) => l.platform === 'instagram' && l.source === 'search_engine'));

    // Reanalyze custB with discoverSocial: false -> does not call socialDiscoverImpl again
    const callsBeforeSkip = socialDiscoverCalls.length;
    const reNoSocialRes = await fetch(`${baseUrl}/api/analysis/${custB.id}/reanalyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ discoverSocial: false }),
    });
    assert.equal(reNoSocialRes.status, 200);
    const reNoSocialJson = await reNoSocialRes.json();
    assert.equal(socialDiscoverCalls.length, callsBeforeSkip);
    assert.equal(reNoSocialJson.socialSavedCount, 0);

    // Reanalyze custB with default discoverSocial: true -> runs social discovery & reports candidates
    const reWithSocialRes = await fetch(`${baseUrl}/api/analysis/${custB.id}/reanalyze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(reWithSocialRes.status, 200);
    const reWithSocialJson = await reWithSocialRes.json();
    assert.equal(socialDiscoverCalls.length, callsBeforeSkip + 1);
    assert.ok(reWithSocialJson.socialSavedCount >= 2);
    assert.equal(reWithSocialJson.socialCandidates.length, 2);

    // Analysis summary & runs recorded
    const anRes = await fetch(`${baseUrl}/api/analysis`, { headers });
    assert.equal(anRes.status, 200);
    const anJson = await anRes.json();
    assert.ok(anJson.runs.length >= 1);
    assert.ok(anJson.runs[0].notes.includes('社媒'));
  } finally {
    server.close();
    store.close();
    analysisStore.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Company location geocoding caches coordinates, serves map endpoints, and supports manual overrides', async () => {
  // Verify pure address candidate extraction & offline country fallback
  const candidates = buildAddressCandidates(
    { address: '1200 Smith St, Suite 400, Houston, TX 77002', company: 'Apex Flow' },
    { country_code: 'US', country_name: '美国' }
  );
  assert.ok(candidates.some((c) => c.query.includes('1200 Smith St') && c.precision === 'exact'));
  assert.ok(candidates.some((c) => c.query === '1200 Smith St, Houston, TX 77002, United States' && c.precision === 'exact'));
  assert.ok(candidates.some((c) => c.precision === 'city'));

  const offlineFallback = await resolveCustomerGeoLocation(
    { address: '', company: 'Munich Pipe GmbH' },
    { countryInfo: { country_code: 'DE', country_name: '德国' }, allowNetwork: false }
  );
  assert.equal(offlineFallback.precision, 'country_center');
  assert.equal(offlineFallback.source, 'country_fallback');
  assert.ok(Math.abs(offlineFallback.lat - 51.1657) < 0.01);

  const mockLinks = buildExternalMapLinks(
    { company: 'Munich Pipe GmbH', address: 'Munich, Germany' },
    { lat: 48.1351, lng: 11.582, precision: 'exact' },
    { country_code: 'DE', country_name: '德国' }
  );
  assert.match(mockLinks.googleMaps, /google\.com\/maps/);
  assert.match(mockLinks.openStreetMap, /mlat=48\.135100/);
  assert.match(mockLinks.amap, /ditu\.amap\.com/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-outreach-map-'));
  const crmDbPath = path.join(tmpDir, 'crm.db');
  createMockCrmDb(crmDbPath);

  const geocodeCalls = [];
  const { app, store, analysisStore } = createApp({
    dataDir: path.join(tmpDir, 'data'),
    attachmentsDir: path.join(tmpDir, 'attachments'),
    defaultCrmDbPath: crmDbPath,
    geocodeImpl: async (customer, { customQuery = '' } = {}) => {
      geocodeCalls.push({ id: customer.id, customQuery });
      if (customQuery) {
        return {
          lat: 29.7604,
          lng: -95.3698,
          formatted_address: `Matched Custom: ${customQuery}`,
          query_used: customQuery,
          precision: 'exact',
          source: 'nominatim',
        };
      }
      return {
        lat: 48.1351 + customer.id * 0.01,
        lng: 11.582 + customer.id * 0.01,
        formatted_address: `${customer.address || customer.company} (Mock Geocoded)`,
        query_used: customer.address || customer.company,
        precision: customer.address ? 'exact' : 'city',
        source: 'nominatim',
      };
    },
  });

  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Leaflet static bundle must be served cleanly
    const leafletJsRes = await fetch(`${baseUrl}/vendor/leaflet/leaflet.js`);
    assert.equal(leafletJsRes.status, 200);
    const leafletCssRes = await fetch(`${baseUrl}/vendor/leaflet/leaflet.css`);
    assert.equal(leafletCssRes.status, 200);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'kanranhu@zep-tech.net', password: '62790100' }),
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];
    const headers = { 'Content-Type': 'application/json', Cookie: cookie };

    const mapInitRes = await fetch(`${baseUrl}/api/map/customers`, { headers });
    assert.equal(mapInitRes.status, 200);
    const mapInitJson = await mapInitRes.json();
    assert.ok(mapInitJson.items.length >= 2);
    const c1 = mapInitJson.items.find((x) => Boolean(x.address)) || mapInitJson.items[0];
    const c2 = mapInitJson.items.find((x) => x.id !== c1.id);
    assert.ok(c1.address);

    // First location resolve hits geocodeImpl and persists to cache
    const loc1Res = await fetch(`${baseUrl}/api/customers/${c1.id}/location?resolve=1`, { headers });
    assert.equal(loc1Res.status, 200);
    const loc1Json = await loc1Res.json();
    assert.equal(loc1Json.resolvedNow, true);
    assert.equal(loc1Json.geo.precision, 'exact');
    assert.match(loc1Json.externalMapLinks.googleMaps, /google\.com\/maps/);
    assert.equal(geocodeCalls.length, 1);

    // Second fetch reads cache without calling geocodeImpl again
    const loc1CachedRes = await fetch(`${baseUrl}/api/customers/${c1.id}/location?resolve=1`, { headers });
    assert.equal(loc1CachedRes.status, 200);
    const loc1CachedJson = await loc1CachedRes.json();
    assert.equal(loc1CachedJson.resolvedNow, false);
    assert.equal(geocodeCalls.length, 1);

    // Custom address re-geocode updates pin
    const reGeoRes = await fetch(`${baseUrl}/api/customers/${c1.id}/location/geocode`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: 'Houston City Hall, Houston, TX' }),
    });
    assert.equal(reGeoRes.status, 200);
    const reGeoJson = await reGeoRes.json();
    assert.equal(reGeoJson.geo.lat, 29.7604);
    assert.match(reGeoJson.geo.formatted_address, /Houston City Hall/);

    // Manual coordinate pin calibration on c2
    const manualRes = await fetch(`${baseUrl}/api/customers/${c2.id}/location`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ lat: 52.52, lng: 13.405, formatted_address: 'Manual Berlin Office' }),
    });
    assert.equal(manualRes.status, 200);
    const manualJson = await manualRes.json();
    assert.equal(manualJson.geo.precision, 'manual');
    assert.equal(manualJson.geo.source, 'manual');
    assert.equal(manualJson.geo.lat, 52.52);

    // Batch geocode processes uncached leads and preserves manual calibration on c2
    const batchRes = await fetch(`${baseUrl}/api/map/geocode-batch`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ force: false }),
    });
    assert.equal(batchRes.status, 200);
    const batchJson = await batchRes.json();
    assert.equal(batchJson.ok, true);
    assert.equal(batchJson.failedCount, 0);
    assert.ok(batchJson.resolvedCount >= 1);

    // c2 still retains manual pin
    const mapAfterRes = await fetch(`${baseUrl}/api/map/customers?precision=precise`, { headers });
    assert.equal(mapAfterRes.status, 200);
    const mapAfterJson = await mapAfterRes.json();
    const c2Updated = mapAfterJson.items.find((x) => x.id === c2.id);
    assert.ok(c2Updated);
    assert.equal(c2Updated.geo.precision, 'manual');
    assert.equal(c2Updated.geo.lat, 52.52);

    // Analysis API also carries cached geo info
    const anAfter = await (await fetch(`${baseUrl}/api/analysis`, { headers })).json();
    const anC2 = anAfter.items.find((x) => Number(x.customer_id) === c2.id);
    assert.ok(anC2);
    assert.equal(anC2.geo.precision, 'manual');
    assert.equal(anC2.geo.lat, 52.52);
  } finally {
    server.close();
    store.close();
    analysisStore.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
