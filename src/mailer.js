import nodemailer from 'nodemailer';

export const SMTP_PRESETS = {
  qq_exmail: { label: '腾讯企业邮 (QQ Exmail)', host: 'smtp.exmail.qq.com', port: 465, secure: true },
  qq: { label: 'QQ 邮箱', host: 'smtp.qq.com', port: 465, secure: true },
  aliyun: { label: '阿里企业邮箱', host: 'smtp.qiye.aliyun.com', port: 465, secure: true },
  netease163: { label: '网易 163 邮箱', host: 'smtp.163.com', port: 465, secure: true },
  gmail: { label: 'Gmail (需应用专用密码)', host: 'smtp.gmail.com', port: 465, secure: true },
  outlook: { label: 'Outlook / Office 365', host: 'smtp.office365.com', port: 587, secure: false },
  zoho: { label: 'Zoho Mail', host: 'smtp.zoho.com', port: 465, secure: true },
};

export function senderAccountToSettings(account, fallbackSettings = {}) {
  if (!account) return fallbackSettings;
  return {
    ...fallbackSettings,
    smtp_host: account.smtp_host,
    smtp_port: String(account.smtp_port || 465),
    smtp_secure: account.smtp_secure ? 'true' : 'false',
    smtp_user: account.smtp_user,
    smtp_pass: account.smtp_pass,
    sender_name: account.sender_name || account.name || fallbackSettings.sender_name || '',
    sender_company: account.sender_company || fallbackSettings.sender_company || 'ZEP Tech',
    sender_email: account.email || account.smtp_user,
    reply_to: account.reply_to || '',
    signature: account.signature || fallbackSettings.signature || '',
  };
}

export function isSmtpConfigured(settings = {}) {
  return Boolean(
    String(settings.smtp_host || '').trim() &&
      String(settings.smtp_user || '').trim() &&
      String(settings.smtp_pass || '').trim()
  );
}

export function createTransporter(settings = {}) {
  const host = String(settings.smtp_host || '').trim();
  const port = Number(settings.smtp_port) || 465;
  const secure =
    settings.smtp_secure === true ||
    settings.smtp_secure === 'true' ||
    settings.smtp_secure === '1' ||
    (settings.smtp_secure === undefined && port === 465);
  const user = String(settings.smtp_user || '').trim();
  const pass = String(settings.smtp_pass || '').trim();

  if (!host || !user || !pass) {
    throw new Error('SMTP 尚未完整配置（需要 SMTP 服务器、发件账号和授权码/密码）');
  }

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
}

export async function verifySmtpConnection(settings = {}) {
  const transporter = createTransporter(settings);
  await transporter.verify();
  return { ok: true };
}

export function normalizeEmailList(val) {
  const arr = Array.isArray(val) ? val : String(val || '').split(/[,;，；\s]+/);
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const clean = String(item || '').trim();
    if (clean && clean.includes('@') && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  }
  return out;
}

export async function sendOutreachEmail({
  settings = {},
  to,
  cc = '',
  subject,
  text,
  html = '',
  attachments = [],
  inlineAttachments = [],
  inReplyTo = '',
  references = '',
  dryRun = false,
}) {
  const recipient = String(to || '').trim();
  if (!recipient || !recipient.includes('@')) {
    throw new Error('客户缺少有效的邮箱地址');
  }
  if (!String(subject || '').trim()) {
    throw new Error('邮件主题不能为空');
  }
  if (!String(text || '').trim() && !String(html || '').trim()) {
    throw new Error('邮件正文不能为空');
  }

  if (dryRun) {
    return {
      status: 'simulated',
      messageId: `<sim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@local>`,
    };
  }

  const transporter = createTransporter(settings);
  const senderEmail = String(settings.sender_email || settings.smtp_user || '').trim();
  const senderName = String(settings.sender_name || '').trim();
  const from = senderName ? `"${senderName.replace(/"/g, '')}" <${senderEmail}>` : senderEmail;
  const replyTo = String(settings.reply_to || '').trim() || undefined;

  const ccList = normalizeEmailList(cc).filter((e) => e.toLowerCase() !== recipient.toLowerCase());

  const inlineIds = new Set(inlineAttachments.map((a) => a.id).filter(Boolean));
  const regularAttachments = attachments
    .filter((att) => !att.id || !inlineIds.has(att.id))
    .map((att) => ({
      filename: att.original_name || att.filename,
      path: att.file_path,
      contentType: att.mime_type || undefined,
    }));

  const cidAttachments = inlineAttachments.map((att) => ({
    filename: att.original_name || att.filename,
    path: att.file_path,
    contentType: att.mime_type || undefined,
    cid: att.cid,
    contentDisposition: 'inline',
  }));

  const mailOptions = {
    from,
    to: recipient,
    replyTo,
    subject: String(subject).trim(),
    text: String(text || ''),
    attachments: [...regularAttachments, ...cidAttachments],
  };

  if (String(html || '').trim()) {
    mailOptions.html = String(html);
  }

  if (ccList.length) {
    mailOptions.cc = ccList;
  }

  if (inReplyTo && String(inReplyTo).trim()) {
    const cleanReplyId = String(inReplyTo).trim();
    mailOptions.inReplyTo = cleanReplyId;
    mailOptions.headers = { ...(mailOptions.headers || {}), 'In-Reply-To': cleanReplyId };
  }
  if (references && String(references).trim()) {
    const cleanRefs = String(references).trim();
    mailOptions.references = cleanRefs;
    mailOptions.headers = { ...(mailOptions.headers || {}), References: cleanRefs };
  }

  const info = await transporter.sendMail(mailOptions);
  return {
    status: 'sent',
    messageId: info?.messageId || '',
  };
}
