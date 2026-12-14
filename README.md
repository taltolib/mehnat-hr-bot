# Mehnat HR Portal

Korporativ HR tizimi: xodimlar reestri, hujjatlar va sertifikatlar, baholash, ta'til arizalari, kurslar va e'lonlar.

**Texnologiyalar:** React 19 + Vite + Tailwind (frontend), Node.js + Fastify (backend), PostgreSQL.

## Rollar

| Rol | Nimani ko'radi / qiladi |
|---|---|
| HR administrator | Hamma narsa: xodim qo'shish, tahrirlash, arxivlash, akkauntlar, bo'lim/lavozimlar, tasdiqlash, jurnallar |
| Bosh direktor | Barcha xodimlar va bo'limlar — faqat ish ma'lumotlari (shaxsiy ma'lumotlarsiz), faqat ko'rish |
| Bo'lim boshlig'i | O'z bo'limi xodimlari (ish ma'lumotlari), baholash, HR'ga hujjat/sertifikat yuborish |
| Xodim | Faqat o'z kabineti. Bevosita rahbar bo'lsa (masalan, menejer) — qo'l ostidagilarni ko'radi va baholaydi |

Shaxsiy ma'lumotlar (telefon, email, manzil, pasport, oilaviy holat), sudlanmaganlik va narkologiya
ma'lumotnomalari faqat HR administrator va xodimning o'ziga ko'rinadi. Ruxsatlar server tomonida tekshiriladi.

## O'rnatish (ishlab chiqish)

Talablar: Node.js 22.6+ (tavsiya: 24), PostgreSQL 15+.

```bash
npm install
cp .env.example .env          # DATABASE_URL va TEST_DATABASE_URL ni to'ldiring
npm run db:migrate            # baza sxemasini yaratadi / yangilaydi
npm run create-admin -- admin # birinchi HR administrator (parol so'raladi)
```

Ikki terminalda:

```bash
npm run dev:server   # API: http://127.0.0.1:3001
npm run dev          # Interfeys: http://localhost:3000
```

## Buyruqlar

| Buyruq | Vazifasi |
|---|---|
| `npm run dev` / `npm run dev:server` | Interfeys / API (o'zgarishlarni kuzatib qayta ishga tushadi) |
| `npm run build` | Interfeysni `dist/` ga yig'ish |
| `npm start` | API serverni ishga tushirish (production) |
| `npm run db:migrate` | `server/migrations/*.sql` ni qo'llash |
| `npm run create-admin -- <login>` | HR admin yaratish yoki uning parolini tiklash |
| `npm test` | API testlari (`TEST_DATABASE_URL` bazasi har safar tozalanadi!) |
| `npm run lint` | TypeScript tekshiruvi (frontend + server) |

## Serverga o'rnatish

Docker Compose (PostgreSQL + ilova + HTTPS + kunlik backup): [docs/DEPLOY.md](docs/DEPLOY.md).

## Tuzilma

```
server/
  migrations/   Baza sxemasi (SQL) — tartib bo'yicha qo'llanadi
  src/routes/   API: auth, employees, org, users, records, evaluations, files,
                attendance, notifications, reports, education
  src/access.ts Rollar bo'yicha ko'rish doirasi
  tests/        Qabul mezonlari bo'yicha integratsion testlar
deploy/         Caddyfile, backup.sh, production .env namunasi
docs/           O'rnatish yo'riqnomasi
src/
  components/   Interfeys (admin paneli, xodim kabineti, formalar, sozlamalar)
  services/     API chaqiruvlari
  lib/          API mijozi, sanalar, API → ko'rinish adapterlari
```
