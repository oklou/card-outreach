import Database from 'better-sqlite3';
import fs from 'node:fs';

export function parseMultiValues(val) {
  if (!val) return [];
  const seen = new Set();
  const out = [];
  for (const part of String(val).split(/[,，]/)) {
    const clean = part.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function extractWebsiteDomain(raw = '') {
  const str = String(raw || '').trim().toLowerCase();
  if (!str) return '';
  let host = str.replace(/^https?:\/\//i, '').split(/[/?#]/)[0].trim();
  host = host.replace(/:\d+$/, '').replace(/^www\./, '');
  if (!host || !host.includes('.')) return '';
  return host;
}

function getCustomerTableColumns(db) {
  try {
    return new Set(db.prepare('PRAGMA table_info(customers)').all().map((c) => c.name));
  } catch {
    return new Set();
  }
}

function enrichCustomer(row) {
  if (!row) return null;
  return {
    ...row,
    website_domain: extractWebsiteDomain(row.website || ''),
    needed_products: parseMultiValues(row.needed_product),
    tag_list: parseMultiValues(row.tags),
  };
}

export class CRMReader {
  constructor(getDbPath) {
    this.getDbPath = typeof getDbPath === 'function' ? getDbPath : () => String(getDbPath || '');
  }

  withDb(fn) {
    const dbPath = this.getDbPath();
    if (!dbPath || !fs.existsSync(dbPath)) {
      throw new Error(`找不到第一个程序的客户数据库文件: ${dbPath || '(未配置)'}`);
    }
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      db.pragma('busy_timeout = 3000');
      return fn(db, dbPath);
    } finally {
      db.close();
    }
  }

  testConnection() {
    const dbPath = this.getDbPath();
    try {
      return this.withDb((db) => {
        const totalCustomers = db.prepare('SELECT COUNT(*) AS cnt FROM customers').get().cnt;
        const emailCustomers = db
          .prepare("SELECT COUNT(*) AS cnt FROM customers WHERE TRIM(email) != ''")
          .get().cnt;
        const typedCustomers = db
          .prepare("SELECT COUNT(*) AS cnt FROM customers WHERE TRIM(contact_type) != ''")
          .get().cnt;
        return {
          ok: true,
          path: dbPath,
          totalCustomers,
          emailCustomers,
          typedCustomers,
        };
      });
    } catch (err) {
      return {
        ok: false,
        path: dbPath,
        totalCustomers: 0,
        emailCustomers: 0,
        typedCustomers: 0,
        error: err.message,
      };
    }
  }

  getChangeSignature() {
    try {
      return this.withDb((db) => {
        const cust = db
          .prepare(
            `SELECT COUNT(*) AS cnt,
                    COALESCE(MAX(id), 0) AS max_id,
                    COALESCE(MAX(updated_at), '') AS max_updated,
                    COALESCE(SUM(
                      LENGTH(COALESCE(name, '')) +
                      LENGTH(COALESCE(company, '')) +
                      LENGTH(COALESCE(title, '')) +
                      LENGTH(COALESCE(email, '')) +
                      LENGTH(COALESCE(phone, '')) +
                      LENGTH(COALESCE(needed_product, '')) +
                      LENGTH(COALESCE(contact_type, '')) +
                      LENGTH(COALESCE(tags, '')) +
                      LENGTH(COALESCE(notes, ''))
                    ), 0) AS checksum
             FROM customers`
          )
          .get();
        const hasCat = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='category_options'")
          .get();
        const catCnt = hasCat ? db.prepare('SELECT COUNT(*) AS cnt FROM category_options').get().cnt : 0;
        return `${cust.cnt}:${cust.max_id}:${cust.max_updated}:${cust.checksum}:${catCnt}`;
      });
    } catch {
      return '';
    }
  }

  listCustomers({
    q = '',
    contact_type = '',
    needed_product = '',
    tag = '',
    has_email = '',
    country = '',
    company = '',
    website = '',
    created_by = '',
    created_date = '',
    limit = 500,
    offset = 0,
  } = {}) {
    return this.withDb((db) => {
      const cols = getCustomerTableColumns(db);
      const where = [];
      const params = [];

      if (q && String(q).trim()) {
        const like = `%${String(q).trim()}%`;
        const searchCols = ['name', 'company', 'title', 'needed_product', 'contact_type', 'email', 'phone', 'tags', 'notes', 'website', 'address'];
        if (cols.has('country')) searchCols.push('country');
        if (cols.has('created_by')) searchCols.push('created_by');
        if (cols.has('whatsapp')) searchCols.push('whatsapp');
        if (cols.has('social_media')) searchCols.push('social_media');
        where.push(`(${searchCols.map((col) => `${col} LIKE ?`).join(' OR ')})`);
        for (let i = 0; i < searchCols.length; i++) params.push(like);
      }

      if (contact_type === '__EMPTY__') {
        where.push("TRIM(COALESCE(contact_type, '')) = ''");
      } else if (contact_type && String(contact_type).trim()) {
        where.push('TRIM(contact_type) = ?');
        params.push(String(contact_type).trim());
      }

      if (needed_product && String(needed_product).trim()) {
        const needle = String(needed_product).trim();
        where.push(
          "(',' || REPLACE(REPLACE(REPLACE(COALESCE(needed_product, ''), '，', ','), ', ', ','), ' ,', ',') || ',') LIKE ?"
        );
        params.push(`%,${needle},%`);
      }

      if (tag && String(tag).trim()) {
        where.push('tags LIKE ?');
        params.push(`%${String(tag).trim()}%`);
      }

      if (country && String(country).trim() && cols.has('country')) {
        where.push('TRIM(COALESCE(country, \'\')) = ?');
        params.push(String(country).trim());
      }

      if (company && String(company).trim()) {
        where.push('TRIM(COALESCE(company, \'\')) = ?');
        params.push(String(company).trim());
      }

      if (website && String(website).trim()) {
        const dom = extractWebsiteDomain(website.trim()) || String(website).trim().toLowerCase();
        where.push('(LOWER(COALESCE(website, \'\')) = ? OR LOWER(COALESCE(website, \'\')) LIKE ? OR LOWER(COALESCE(website, \'\')) LIKE ? OR LOWER(COALESCE(website, \'\')) LIKE ?)');
        params.push(dom, `%://${dom}%`, `%://www.${dom}%`, `www.${dom}%`);
      }

      if (created_by && String(created_by).trim() && cols.has('created_by')) {
        where.push('TRIM(COALESCE(created_by, \'\')) = ?');
        params.push(String(created_by).trim());
      }

      if (created_date && String(created_date).trim() && cols.has('created_at')) {
        where.push('substr(COALESCE(created_at, \'\'), 1, 10) = ?');
        params.push(String(created_date).trim());
      }

      if (has_email === 'true' || has_email === true) {
        where.push("TRIM(COALESCE(email, '')) != ''");
      } else if (has_email === 'false' || has_email === false) {
        where.push("TRIM(COALESCE(email, '')) = ''");
      }

      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const sql = `SELECT * FROM customers ${whereSql} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`;
      params.push(Number(limit), Number(offset));
      return db.prepare(sql).all(...params).map(enrichCustomer);
    });
  }

  listFacets() {
    return this.withDb((db) => {
      const cols = getCustomerTableColumns(db);
      const selectCols = [
        'company',
        'website',
        cols.has('country') ? 'country' : "'' AS country",
        cols.has('created_by') ? 'created_by' : "'' AS created_by",
        cols.has('created_at') ? 'created_at' : "'' AS created_at",
      ];
      const rows = db.prepare(`SELECT ${selectCols.join(', ')} FROM customers`).all();

      const countryMap = new Map();
      const companyMap = new Map();
      const websiteMap = new Map();
      const creatorMap = new Map();
      const dateMap = new Map();

      for (const r of rows) {
        const ctry = String(r.country || '').trim();
        if (ctry) countryMap.set(ctry, (countryMap.get(ctry) || 0) + 1);

        const comp = String(r.company || '').trim();
        if (comp) companyMap.set(comp, (companyMap.get(comp) || 0) + 1);

        const dom = extractWebsiteDomain(r.website || '');
        if (dom) websiteMap.set(dom, (websiteMap.get(dom) || 0) + 1);

        const creator = String(r.created_by || '').trim();
        if (creator) creatorMap.set(creator, (creatorMap.get(creator) || 0) + 1);

        const dt = String(r.created_at || '').trim().slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) dateMap.set(dt, (dateMap.get(dt) || 0) + 1);
      }

      const toSorted = (map, sortByDateDesc = false) =>
        Array.from(map.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => (sortByDateDesc ? b.name.localeCompare(a.name) : b.count - a.count || a.name.localeCompare(b.name)));

      return {
        countries: toSorted(countryMap),
        companies: toSorted(companyMap),
        websites: toSorted(websiteMap),
        creators: toSorted(creatorMap),
        dates: toSorted(dateMap, true),
      };
    });
  }

  getCustomer(id) {
    return this.withDb((db) => {
      const row = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(id));
      return enrichCustomer(row);
    });
  }

  getCustomersByIds(ids = []) {
    const cleanIds = [...new Set(ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    if (!cleanIds.length) return [];
    return this.withDb((db) => {
      const placeholders = cleanIds.map(() => '?').join(', ');
      const rows = db.prepare(`SELECT * FROM customers WHERE id IN (${placeholders})`).all(...cleanIds);
      const byId = new Map(rows.map((r) => [r.id, enrichCustomer(r)]));
      return cleanIds.map((id) => byId.get(id)).filter(Boolean);
    });
  }

  listCategories() {
    return this.withDb((db) => {
      const hasCatTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='category_options'")
        .get();

      const contactCounts = new Map();
      const productCounts = new Map();
      let untypedCount = 0;

      for (const row of db.prepare('SELECT contact_type, needed_product FROM customers').all()) {
        const ct = String(row.contact_type || '').trim();
        if (ct) {
          contactCounts.set(ct, (contactCounts.get(ct) || 0) + 1);
        } else {
          untypedCount += 1;
        }
        for (const prod of parseMultiValues(row.needed_product)) {
          productCounts.set(prod, (productCounts.get(prod) || 0) + 1);
        }
      }

      const contactTypes = [];
      const seenContact = new Set();
      const products = [];
      const seenProduct = new Set();

      if (hasCatTable) {
        const rows = db
          .prepare('SELECT category, name FROM category_options ORDER BY sort_order ASC, id ASC')
          .all();
        for (const r of rows) {
          const clean = String(r.name || '').trim();
          if (!clean) continue;
          if (r.category === 'contact_type' && !seenContact.has(clean)) {
            seenContact.add(clean);
            contactTypes.push({ name: clean, count: contactCounts.get(clean) || 0 });
          } else if (r.category === 'product' && !seenProduct.has(clean)) {
            seenProduct.add(clean);
            products.push({ name: clean, count: productCounts.get(clean) || 0 });
          }
        }
      }

      for (const [name, count] of contactCounts.entries()) {
        if (!seenContact.has(name)) {
          seenContact.add(name);
          contactTypes.push({ name, count });
        }
      }
      for (const [name, count] of productCounts.entries()) {
        if (!seenProduct.has(name)) {
          seenProduct.add(name);
          products.push({ name, count });
        }
      }

      return {
        contact_type: contactTypes,
        product: products,
        untypedCount,
      };
    });
  }

  getInheritedAISettings() {
    try {
      return this.withDb((db) => {
        const hasSettings = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='settings'")
          .get();
        if (!hasSettings) return {};
        const rows = db
          .prepare("SELECT key, value FROM settings WHERE key IN ('ai_provider', 'ai_api_key', 'ai_base_url', 'ai_model')")
          .all();
        const out = {};
        for (const r of rows) out[r.key] = r.value;
        return out;
      });
    } catch {
      return {};
    }
  }
}
