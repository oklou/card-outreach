# CardOutreach — AI 客户分析与多邮箱开发信控制平台

第二个独立程序，用于读取第一个程序 **CardCRM** 生成的客户资料数据库（`crm.db`），借助大模型（或内置规则引擎）分析客户备注与名片信息并生成独立的客户分析数据库（`analyzed_customers.db`），在此基础上自动安排不同种类的开发信，并通过多个指定发件邮箱进行网页端预览、控制与发送。

## 核心功能

1. **CRM 客户备注分析与新数据库生成（`analyzed_customers.db`）**
   - 自动读取 `/Users/oklou/.gemini/antigravity/scratch/card-crm/data/crm.db` 中的客户资料、备注（`notes`）、名片 OCR 原文（`raw_ocr_text`）及产品分类。
   - 支持配置 **Google Gemini / OpenAI / DeepSeek / 通义千问 / Moonshot** 等大模型分析客户备注（未配置 API Key 时可自动使用内置规则引擎），提取：市场区域（US / EU / US & EU）、客户角色、识别产品、痛点摘要、意向等级（A/B/C）及个性化英文切入点（`{{ai_hook}}`），写入独立的 `data/analyzed_customers.db`（支持在网页端浏览、编辑及导出 `.db` / `.json`）。

2. **四大产品分类开发信模板**
   - **US 产品开发信**：`Copper US`（支持选择性附带 IPS 拓展内容）
   - **EU 产品开发信**：`316L`、`304`、`Carbon Steel`、`Copper M EU`、`Copper V EU`、`Copper Nickel`（支持选择性附带 IPS 拓展内容）
   - **IPS 产品开发信（US & EU 通用）**：`IPS GAS`、`IPS Water`、`IPS FKM`、`IPS 316L`、`IPS 304`、`IPS Valve`、`IPS Valve 316L`
   - **阀门产品开发信**：`IPS Valve`、`IPS Valve 316L`、`316L Valve`、`Carbon Steel Valve`、`Brass Valve`
   - 外加 `Zpress冲浪板客户` 与 `默认通用开发信` 兜底模板。
   - **支持导入 `.eml` 邮件模板（含直接替换系统模板）**：可直接上传本地 `.eml` 文件，自动解码邮件主题、正文（含 HTML 转纯文本）及内嵌附件，支持**直接替换现有系统模板**（保留原有产品匹配规则与发件箱绑定）或新建模板。

4. **定时跟踪回复（原邮件线程跟进）**
   - 首次开发信发出后，系统自动加入跟踪队列；可自定义每轮跟进的**间隔天数**（默认 3 天 / 7 天 / 14 天，支持随时调整或增删轮次）与**自动定时发送开关**。
   - 跟踪回复自动携带 `Re:` 主题、`In-Reply-To` / `References` 邮件头并引用原发送正文，通过原指定发件箱在客户邮箱同一线程中继续回复；支持「标记客户已回复」或暂停以自动停止后续跟进。

3. **多指定发件邮箱管理与自动路由**
   - 可在网页端「📮 多发件邮箱」添加多个不同业务的 SMTP 邮箱（如 US 邮箱、EU 邮箱、IPS 邮箱、阀门邮箱），并按绑定大类或模板自动路由，也可在分析库或发送弹窗中手动指定任意发件箱。

4. **网页端浏览与群发控制**
   - 单封预览编辑（可一键插入 AI 备注切入点、切换模板、切换指定邮箱、勾选 IPS 拓展内容、模拟测试或真实发送）。
   - 批量群发实时进度条，支持网页端**暂停 / 继续 / 终止**任务控制、防重发跳过与完整发送日志追踪。
   - **可选抄送列表与自动抄送 (CC)**：支持维护可选抄送对象列表，将常用主管/跟单邮箱设为「默认自动抄送」，在单发、群发及定时跟踪回复时自动添加抄送，也可按需在发送弹窗勾选或追加新邮箱。

## 启动方式

```bash
cd /Users/oklou/.gemini/antigravity/scratch/card-outreach
npm install
npm start
```

默认访问地址：`http://localhost:3100`

## AWS Debian 服务器部署 / 更新

在已部署 `CardCRM` (`/opt/card-crm`) 的 Debian 服务器上：

```bash
# 首次部署
git clone git@github.com:oklou/card-outreach.git /opt/card-outreach
cd /opt/card-outreach && bash deploy/setup-debian.sh /opt/card-outreach /opt/card-crm/data/crm.db

# 后续拉取更新并重启服务
cd /opt/card-outreach
git pull origin main
npm install --omit=dev
sudo systemctl restart card-outreach
```

服务将由 `systemd` 守护运行在 `3100` 端口，并自动实时监听 `/opt/card-crm/data/crm.db` 进行增量分析与同步。

## 运行测试

```bash
npm test
```
