set -e
echo $(date)
export PATH=/www/server/nodejs/v26.13.1/bin:$PATH
cd /www/wwwroot/printpixel
git -c safe.directory=/www/wwwroot/printpixel pull origin main
npm ci
npm run db:deploy
npm run build
pm2 restart printpixel
echo "🚀 Application deployed!"
echo ""