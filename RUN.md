# RUN.md — mehnat-hr-bot (Mehnat HR Portal)

## Loyiha
Korporativ HR portal: xodimlar reestri, hujjatlar, baholash, ta'til arizalari, kurslar. Fastify (TypeScript) API + React/Vite interfeys + PostgreSQL.

## Talablar
- Node.js **24** (yoki 22.18+ — `.ts` fayllarni to'g'ridan-to'g'ri ishga tushirish uchun type-stripping kerak)
- PostgreSQL 15+ (sinovda 17/18)
- `libvips-tools` (`vipsthumbnail`) — hujjat kartalari uchun kichik rasmlar
- Ixtiyoriy: Docker + Docker Compose (production: `docker-compose.yml`)

## Sozlash
`cp .env.example .env` (maxfiy qiymatlarni Git ga qo'shmang):

| O'zgaruvchi | Nima uchun | Qayerdan |
|---|---|---|
| `DATABASE_URL` | asosiy baza | o'zingiz yaratgan PostgreSQL foydalanuvchi/baza |
| `TEST_DATABASE_URL` | testlar bazasi — **har testda tozalanadi**, alohida baza bo'lsin | shu yerda |
| `PORT`, `HOST` | API manzili (sukut 127.0.0.1:3001) | ajratilgan port diapazoni |
| `ALLOWED_ORIGINS` | CORS — interfeys manzili | interfeys URL |
| `SESSION_HOURS`, `LOGIN_RATE_LIMIT`, `SECURE_COOKIES` | sessiya, login cheklovi, HTTPS cookie | sukut qiymatlar yetarli |
| `UPLOAD_DIR` | yuklangan fayllar papkasi | sukut `storage/uploads` |
| `SMTP_*` | email yuborish (ixtiyoriy) | pochta provayderi |

Baza yaratish (misol):
```sql
CREATE ROLE mehnat_hr LOGIN PASSWORD '<parol>';
CREATE DATABASE mehnat_hr OWNER mehnat_hr;
CREATE DATABASE mehnat_hr_test OWNER mehnat_hr;
```

## Ishga tushirish
```bash
npm ci
npm run db:migrate                 # server/migrations/*.sql
npm run create-admin -- admin      # birinchi HR administrator (parol so'raladi)
npm run build                      # interfeys -> dist/ (API uni o'zi beradi)
npm start                          # API + interfeys: http://127.0.0.1:$PORT
# Ishlab chiqish rejimi: npm run dev:server  va  npm run dev (vite, 3000-port, /api -> 3001)
```
### Docker Compose bilan (umumiy VM / lokal — Caddy siz)
`docker-compose.yml` 80/443 portlarni egallaydi (Caddy, HTTPS). Umumiy VM da bu portlar boshqalarniki, shuning uchun `compose.local.yml` faqat `db` + `app` ni o'z portimizda ochadi:
```bash
cat > .env.docker <<E          # Git ga kirmaydi (.gitignore: .env*)
DOMAIN=localhost:11001
DB_PASSWORD=<tasodifiy_parol>
TZ=Asia/Tashkent
E
docker compose -p cand2 --env-file .env.docker -f docker-compose.yml -f compose.local.yml up -d --build db app
docker compose -p cand2 ps                    # app: healthy, 127.0.0.1:11001->3001
docker compose -p cand2 logs app --tail 20    # "Migratsiya qo'llandi: ..." — migratsiyalar startda avtomatik
docker compose -p cand2 exec app node server/src/create-admin.ts admin
```
Production (domen + HTTPS): `docs/DEPLOY.md`, `docker compose -p <nom> up -d --build`.

## Tekshirish
```bash
curl http://127.0.0.1:$PORT/api/health   # {"ok":true}
npm run lint                              # tsc, xatosiz
npm test                                  # 231 ta test
```
Brauzerda: `http://127.0.0.1:$PORT` (masofadan: `ssh -L $PORT:127.0.0.1:$PORT ...`).

## To'xtatish
`Ctrl+C` / `kill <pid>`; Docker: `docker compose -p cand2 down` (`-v` — baza tomini ham o'chiradi). Test bazasini tozalash: `DROP DATABASE mehnat_hr_test`.

## Ma'lum muammolar
- **Node TypeScript'siz yig'ilgan** (Ubuntu paketidagi Node 22: `process.features.typescript=false`) -> `ERR_UNKNOWN_FILE_EXTENSION ".ts"`. Yechim: Node 24 yoki `export NODE_OPTIONS="--import tsx"`.
- **Testlarda 429**: testlar `.env` ni yuklaydi va `.env` dagi `LOGIN_RATE_LIMIT=10` testning `??= '1000'` qiymatini bosib ketadi. Yechim: `LOGIN_RATE_LIMIT=1000 npm test`.
- **document thumbnails testi** `vipsthumbnail` bo'lmasa yiqiladi -> `libvips-tools` o'rnating.
- `vite.config.ts` da `/api` proxy `127.0.0.1:3001` ga qattiq yozilgan — API portini o'zgartirsangiz dev rejimida proxy ishlamaydi.
