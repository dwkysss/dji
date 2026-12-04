#!/bin/bash
set -e

echo "=========================================================="
echo "   🚀 [DJI PROD] MEMULAI DEPLOYMENT (STAGING SWAP)        "
echo "=========================================================="

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_DIR"
echo "📂 Direktori proyek: $PROJECT_DIR"

echo "--> [1/4] Mengambil kode terbaru dari git..."
git pull origin main

echo "--> [2/4] Membangun Next.js ke folder .next-staging (server produksi tetap berjalan)..."
rm -rf .next-staging
NEXT_DIST_DIR=.next-staging npm run build

echo "--> [3/4] Menukar .next-staging -> .next secara cepat..."
rm -rf .next-old
if [ -d .next ]; then
  mv .next .next-old
fi
mv .next-staging .next

echo "--> [4/4] Merestart PM2..."
pm2 reload ecosystem.config.cjs --update-env || pm2 restart dji || pm2 start ecosystem.config.cjs
pm2 save

echo "=========================================================="
echo "   ✅ DEPLOYMENT BERHASIL! Server kembali ONLINE.         "
echo "=========================================================="
pm2 status
