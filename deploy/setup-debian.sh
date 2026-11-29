#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${1:-/opt/card-outreach}"
CRM_DB_PATH="${2:-/opt/card-crm/data/crm.db}"
SERVICE_USER="${SUDO_USER:-$(whoami)}"

echo "==> 1. 检查 Node.js (需 >= 20) 与基础编译工具..."
sudo apt-get update -y
sudo apt-get install -y curl ca-certificates gnupg build-essential python3

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

echo "==> 2. 安装 CardOutreach 依赖..."
cd "$APP_DIR"
mkdir -p data attachments
npm ci --omit=dev || npm install --omit=dev

echo "==> 3. 配置 systemd 后台常驻服务 (card-outreach.service)..."
sudo tee /etc/systemd/system/card-outreach.service >/dev/null <<EOF
[Unit]
Description=CardOutreach Smart Analysis & Outreach Platform
After=network.target card-crm.service

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=PORT=3100
Environment=HOST=0.0.0.0
Environment=CRM_DB_PATH=${CRM_DB_PATH}
ExecStart=$(command -v node) ${APP_DIR}/src/server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable card-outreach
sudo systemctl restart card-outreach
sleep 2
sudo systemctl status card-outreach --no-pager -l
