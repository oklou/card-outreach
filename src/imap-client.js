import { ImapFlow } from 'imapflow';
import { parseEmlBuffer } from './eml-parser.js';

const SMTP_TO_IMAP_MAP = {
  'smtp.exmail.qq.com': 'imap.exmail.qq.com',
  'smtp.qq.com': 'imap.qq.com',
  'smtp.qiye.aliyun.com': 'imap.qiye.aliyun.com',
  'smtp.mxhichina.com': 'imap.mxhichina.com',
  'smtp.163.com': 'imap.163.com',
  'smtp.126.com': 'imap.126.com',
  'smtp.gmail.com': 'imap.gmail.com',
  'smtp.office365.com': 'outlook.office365.com',
  'smtp-mail.outlook.com': 'outlook.office365.com',
  'smtp.zoho.com': 'imap.zoho.com',
  'smtp.zoho.com.cn': 'imap.zoho.com.cn',
};

export function inferImapHost(smtpHost = '') {
  const clean = String(smtpHost || '').trim().toLowerCase();
  if (!clean) return '';
  if (SMTP_TO_IMAP_MAP[clean]) return SMTP_TO_IMAP_MAP[clean];
  if (clean.startsWith('smtp.')) return `imap.${clean.slice(5)}`;
  if (clean.startsWith('smtp-')) return `imap-${clean.slice(5)}`;
  return clean;
}

export function resolveImapConfig(account = {}) {
  const smtpHost = String(account.smtp_host || '').trim();
  const host = String(account.imap_host || '').trim() || inferImapHost(smtpHost);
  const port = Number(account.imap_port) || 993;
  const secure =
    account.imap_secure === undefined
      ? port === 993
      : account.imap_secure === true || account.imap_secure === 'true' || account.imap_secure === 1 || account.imap_secure === '1';
  const user = String(account.imap_user || account.smtp_user || account.email || '').trim();
  const pass = String(account.imap_pass || account.smtp_pass || '').trim();
  return {
    accountId: account.id || null,
    accountName: account.name || account.sender_name || user,
    accountEmail: String(account.email || user || '').trim(),
    host,
    port,
    secure,
    user,
    pass,
  };
}

export function isImapConfigured(config = {}) {
  return Boolean(String(config.host || '').trim() && String(config.user || '').trim() && String(config.pass || '').trim());
}

export async function verifyImapConnection(account = {}) {
  const cfg = account.host && account.user ? account : resolveImapConfig(account);
  if (!isImapConfigured(cfg)) {
    throw new Error('IMAP 尚未完整配置（需要 IMAP 服务器、账号与密码/授权码）');
  }
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
    connectionTimeout: 15000,
  });
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    lock.release();
  } finally {
    await client.logout().catch(() => {});
  }
  return { ok: true, host: cfg.host, port: cfg.port, user: cfg.user };
}

function formatIsoToLocalDateTime(dt) {
  const d = dt ? new Date(dt) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function firstAddress(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return String(list[0]?.address || '').trim().toLowerCase();
}

export async function fetchRecentInboxMessages(account = {}, { lookbackDays = 14, maxMessages = 80 } = {}) {
  const cfg = account.host && account.user ? account : resolveImapConfig(account);
  if (!isImapConfigured(cfg)) {
    return [];
  }

  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    logger: false,
    connectionTimeout: 15000,
  });

  const messages = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - Math.max(1, lookbackDays) * 24 * 60 * 60 * 1000);
      let uids = await client.search({ since }, { uid: true });
      if (!Array.isArray(uids)) uids = [];
      if (uids.length > maxMessages) {
        uids = uids.slice(-maxMessages);
      }
      if (!uids.length) return [];

      for await (const msg of client.fetch(uids, { uid: true, envelope: true, source: true })) {
        const parsed = msg.source ? parseEmlBuffer(msg.source) : { subject: '', body: '' };
        const rawSource = msg.source ? msg.source.toString('latin1') : '';
        const inReplyToHeader =
          msg.envelope?.inReplyTo ||
          (/In-Reply-To:\s*([^\r\n]+)/i.exec(rawSource)?.[1] || '').trim();
        const referencesHeader = (/References:\s*([^\r\n]+(?:\r?\n[ \t]+[^\r\n]+)*)/i.exec(rawSource)?.[1] || '')
          .replace(/\r?\n[ \t]+/g, ' ')
          .trim();

        messages.push({
          accountEmail: cfg.accountEmail || cfg.user,
          uid: Number(msg.uid || 0),
          messageId: String(msg.envelope?.messageId || '').trim(),
          inReplyTo: String(inReplyToHeader || '').trim(),
          references: referencesHeader,
          fromEmail: firstAddress(msg.envelope?.from),
          fromName: String(msg.envelope?.from?.[0]?.name || '').trim(),
          subject: String(parsed.subject || msg.envelope?.subject || '').trim(),
          bodyText: String(parsed.body || '').trim(),
          receivedAt: formatIsoToLocalDateTime(msg.envelope?.date),
        });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return messages;
}
