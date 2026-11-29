import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export function initAnalyzedDatabase(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS analyzed_customers (
      customer_id INTEGER PRIMARY KEY,
      name TEXT DEFAULT '',
      company TEXT DEFAULT '',
      title TEXT DEFAULT '',
      needed_product TEXT DEFAULT '',
      contact_type TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      website TEXT DEFAULT '',
      address TEXT DEFAULT '',
      tags TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      raw_ocr_text TEXT DEFAULT '',
      crm_updated_at TEXT DEFAULT '',

      -- LLM / AI Analysis Fields
      analysis_engine TEXT DEFAULT 'local_rule',
      analysis_model TEXT DEFAULT '',
      market_region TEXT DEFAULT '',
      customer_role TEXT DEFAULT '',
      inferred_products TEXT DEFAULT '',
      pain_points TEXT DEFAULT '',
      intent_level TEXT DEFAULT 'B',
      recommended_category TEXT DEFAULT '',
      include_ips_addon INTEGER DEFAULT 1,
      ai_summary TEXT DEFAULT '',
      personalized_hook TEXT DEFAULT '',
      analysis_raw_json TEXT DEFAULT '{}',

      -- Outreach Arrangement Fields (template & designated sender mailbox)
      assigned_template_id INTEGER,
      assigned_template_name TEXT DEFAULT '',
      match_reason TEXT DEFAULT '',
      assigned_sender_id INTEGER,
      assigned_sender_email TEXT DEFAULT '',
      assigned_sender_name TEXT DEFAULT '',
      outreach_status TEXT DEFAULT 'pending' CHECK(outreach_status IN ('pending', 'ready', 'sent', 'simulated', 'failed', 'paused')),
      last_sent_at TEXT DEFAULT '',
      analyzed_at TEXT DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS analysis_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      engine TEXT DEFAULT '',
      model TEXT DEFAULT '',
      total_scanned INTEGER DEFAULT 0,
      analyzed_count INTEGER DEFAULT 0,
      skipped_count INTEGER DEFAULT 0,
      failed_count INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_ac_region ON analyzed_customers(market_region);
    CREATE INDEX IF NOT EXISTS idx_ac_intent ON analyzed_customers(intent_level);
    CREATE INDEX IF NOT EXISTS idx_ac_status ON analyzed_customers(outreach_status);
    CREATE INDEX IF NOT EXISTS idx_ac_sender ON analyzed_customers(assigned_sender_id);
  `);

  return new AnalyzedCustomerStore(db, dbPath);
}

export class AnalyzedCustomerStore {
  constructor(db, dbPath = '') {
    this.db = db;
    this.dbPath = dbPath;
  }

  close() {
    this.db.close();
  }

  getCustomer(customerId) {
    return this.db
      .prepare('SELECT * FROM analyzed_customers WHERE customer_id = ?')
      .get(Number(customerId));
  }

  listCustomers({
    q = '',
    market_region = '',
    intent_level = '',
    outreach_status = '',
    assigned_sender_id = '',
    has_email = '',
    limit = 500,
    offset = 0,
  } = {}) {
    const where = [];
    const params = [];

    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push(
        '(name LIKE ? OR company LIKE ? OR email LIKE ? OR needed_product LIKE ? OR inferred_products LIKE ? OR notes LIKE ? OR ai_summary LIKE ? OR pain_points LIKE ?)'
      );
      for (let i = 0; i < 8; i++) params.push(like);
    }
    if (market_region && String(market_region).trim()) {
      where.push('market_region = ?');
      params.push(String(market_region).trim());
    }
    if (intent_level && String(intent_level).trim()) {
      where.push('intent_level = ?');
      params.push(String(intent_level).trim());
    }
    if (outreach_status && String(outreach_status).trim()) {
      where.push('outreach_status = ?');
      params.push(String(outreach_status).trim());
    }
    if (assigned_sender_id && String(assigned_sender_id).trim()) {
      where.push('assigned_sender_id = ?');
      params.push(Number(assigned_sender_id));
    }
    if (has_email === 'true' || has_email === true) {
      where.push("TRIM(COALESCE(email, '')) != ''");
    } else if (has_email === 'false' || has_email === false) {
      where.push("TRIM(COALESCE(email, '')) = ''");
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const sql = `SELECT * FROM analyzed_customers ${whereSql} ORDER BY CASE intent_level WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END, updated_at DESC, customer_id DESC LIMIT ? OFFSET ?`;
    params.push(Number(limit), Number(offset));
    return this.db.prepare(sql).all(...params);
  }

  getCustomersByIds(ids = []) {
    const cleanIds = [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (!cleanIds.length) return [];
    const placeholders = cleanIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT * FROM analyzed_customers WHERE customer_id IN (${placeholders})`)
      .all(...cleanIds);
    const byId = new Map(rows.map((r) => [r.customer_id, r]));
    return cleanIds.map((id) => byId.get(id)).filter(Boolean);
  }

  upsertAnalyzedCustomer(record) {
    const existing = this.getCustomer(record.customer_id);
    const nowStatus = record.outreach_status || existing?.outreach_status || 'ready';

    this.db
      .prepare(`
        INSERT INTO analyzed_customers (
          customer_id, name, company, title, needed_product, contact_type,
          phone, email, website, address, tags, notes, raw_ocr_text, crm_updated_at,
          analysis_engine, analysis_model, market_region, customer_role, inferred_products,
          pain_points, intent_level, recommended_category, include_ips_addon,
          ai_summary, personalized_hook, analysis_raw_json,
          assigned_template_id, assigned_template_name, match_reason,
          assigned_sender_id, assigned_sender_email, assigned_sender_name,
          outreach_status, last_sent_at, analyzed_at, updated_at
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime')
        )
        ON CONFLICT(customer_id) DO UPDATE SET
          name = excluded.name,
          company = excluded.company,
          title = excluded.title,
          needed_product = excluded.needed_product,
          contact_type = excluded.contact_type,
          phone = excluded.phone,
          email = excluded.email,
          website = excluded.website,
          address = excluded.address,
          tags = excluded.tags,
          notes = excluded.notes,
          raw_ocr_text = excluded.raw_ocr_text,
          crm_updated_at = excluded.crm_updated_at,
          analysis_engine = excluded.analysis_engine,
          analysis_model = excluded.analysis_model,
          market_region = excluded.market_region,
          customer_role = excluded.customer_role,
          inferred_products = excluded.inferred_products,
          pain_points = excluded.pain_points,
          intent_level = excluded.intent_level,
          recommended_category = excluded.recommended_category,
          include_ips_addon = excluded.include_ips_addon,
          ai_summary = excluded.ai_summary,
          personalized_hook = excluded.personalized_hook,
          analysis_raw_json = excluded.analysis_raw_json,
          assigned_template_id = excluded.assigned_template_id,
          assigned_template_name = excluded.assigned_template_name,
          match_reason = excluded.match_reason,
          assigned_sender_id = excluded.assigned_sender_id,
          assigned_sender_email = excluded.assigned_sender_email,
          assigned_sender_name = excluded.assigned_sender_name,
          outreach_status = CASE
            WHEN analyzed_customers.outreach_status IN ('sent', 'simulated') THEN analyzed_customers.outreach_status
            ELSE excluded.outreach_status
          END,
          analyzed_at = datetime('now', 'localtime'),
          updated_at = datetime('now', 'localtime')
      `)
      .run(
        Number(record.customer_id),
        String(record.name || ''),
        String(record.company || ''),
        String(record.title || ''),
        String(record.needed_product || ''),
        String(record.contact_type || ''),
        String(record.phone || ''),
        String(record.email || ''),
        String(record.website || ''),
        String(record.address || ''),
        String(record.tags || ''),
        String(record.notes || ''),
        String(record.raw_ocr_text || ''),
        String(record.crm_updated_at || ''),
        String(record.analysis_engine || 'local_rule'),
        String(record.analysis_model || ''),
        String(record.market_region || ''),
        String(record.customer_role || ''),
        String(record.inferred_products || ''),
        String(record.pain_points || ''),
        String(record.intent_level || 'B'),
        String(record.recommended_category || ''),
        record.include_ips_addon ? 1 : 0,
        String(record.ai_summary || ''),
        String(record.personalized_hook || ''),
        JSON.stringify(record.analysis_raw_json || {}),
        record.assigned_template_id ? Number(record.assigned_template_id) : null,
        String(record.assigned_template_name || ''),
        String(record.match_reason || ''),
        record.assigned_sender_id ? Number(record.assigned_sender_id) : null,
        String(record.assigned_sender_email || ''),
        String(record.assigned_sender_name || ''),
        nowStatus,
        existing?.last_sent_at || ''
      );

    return this.getCustomer(record.customer_id);
  }

  updateArrangement(customerId, data = {}) {
    const existing = this.getCustomer(customerId);
    if (!existing) return null;

    const allowed = [
      'market_region',
      'customer_role',
      'inferred_products',
      'pain_points',
      'intent_level',
      'recommended_category',
      'include_ips_addon',
      'ai_summary',
      'personalized_hook',
      'assigned_template_id',
      'assigned_template_name',
      'match_reason',
      'assigned_sender_id',
      'assigned_sender_email',
      'assigned_sender_name',
      'outreach_status',
      'last_sent_at',
    ];

    const updates = [];
    const values = [];
    for (const key of allowed) {
      if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
      let val = data[key];
      if (key === 'include_ips_addon') val = val ? 1 : 0;
      else if (key === 'assigned_template_id' || key === 'assigned_sender_id') {
        val = val ? Number(val) : null;
      } else {
        val = String(val ?? '');
      }
      updates.push(`${key} = ?`);
      values.push(val);
    }

    if (!updates.length) return existing;
    updates.push("updated_at = datetime('now', 'localtime')");
    values.push(Number(customerId));
    this.db.prepare(`UPDATE analyzed_customers SET ${updates.join(', ')} WHERE customer_id = ?`).run(...values);
    return this.getCustomer(customerId);
  }

  recordRun(entry) {
    const info = this.db
      .prepare(
        'INSERT INTO analysis_runs (engine, model, total_scanned, analyzed_count, skipped_count, failed_count, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        String(entry.engine || ''),
        String(entry.model || ''),
        Number(entry.total_scanned || 0),
        Number(entry.analyzed_count || 0),
        Number(entry.skipped_count || 0),
        Number(entry.failed_count || 0),
        String(entry.notes || '')
      );
    return this.db.prepare('SELECT * FROM analysis_runs WHERE id = ?').get(info.lastInsertRowid);
  }

  listRuns(limit = 20) {
    return this.db.prepare('SELECT * FROM analysis_runs ORDER BY id DESC LIMIT ?').all(Number(limit));
  }

  deleteMissingCustomers(validCustomerIds = []) {
    const cleanIds = validCustomerIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
    if (!cleanIds.length) {
      const info = this.db.prepare('DELETE FROM analyzed_customers').run();
      return info.changes || 0;
    }
    const existingIds = this.db.prepare('SELECT customer_id FROM analyzed_customers').all().map((r) => r.customer_id);
    const validSet = new Set(cleanIds);
    const toDelete = existingIds.filter((id) => !validSet.has(id));
    if (!toDelete.length) return 0;
    const tx = this.db.transaction((ids) => {
      const stmt = this.db.prepare('DELETE FROM analyzed_customers WHERE customer_id = ?');
      let deleted = 0;
      for (const id of ids) {
        deleted += stmt.run(id).changes || 0;
      }
      return deleted;
    });
    return tx(toDelete);
  }

  getStats() {
    const total = this.db.prepare('SELECT COUNT(*) AS cnt FROM analyzed_customers').get().cnt;
    const llmAnalyzed = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM analyzed_customers WHERE analysis_engine = 'llm'")
      .get().cnt;
    const intentA = this.db.prepare("SELECT COUNT(*) AS cnt FROM analyzed_customers WHERE intent_level = 'A'").get().cnt;
    const readyCount = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM analyzed_customers WHERE outreach_status IN ('ready', 'pending')")
      .get().cnt;
    const sentCount = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM analyzed_customers WHERE outreach_status = 'sent'")
      .get().cnt;
    return {
      dbPath: this.dbPath,
      total,
      llmAnalyzed,
      intentA,
      readyCount,
      sentCount,
    };
  }
}
