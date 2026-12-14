# Mehnat HR Portal — loyiha hujjati

Kompaniyaning ichki HR tizimi: xodimlar reestri, Face ID davomat, ball reytingi va darajalar, sun'iy intellekt (AI) tuzadigan bilim testi, nomzodlar (HR bot), hujjat va sertifikatlar, arizalar, hisobotlar va Telegram guruhiga avtomatik xabarlar.

- **Manzil:** https://hr.asr21call-ai.uz
- **Til:** interfeys o'zbek tilida (lotin yozuvi)
- **Holati:** ishlab turibdi (production), kunlik zaxira nusxa bilan

---

## 1. Maqsad

| Muammo | Yechim |
|---|---|
| Xodimlar ma'lumoti Excel va qog'ozda tarqoq | Yagona xodimlar reestri, har kim o'z ma'lumotini o'zi to'ldiradi, HR tasdiqlaydi |
| Davomat alohida Face ID tizimida | Face ID bazasidan avtomatik sinxronizatsiya, kechikish va kelmaganlar hisobi |
| Rag'batlantirish shaffof emas | Mezonli ball tizimi, darajalar (Stajyor → Ekspert), oylik nominatsiyalar |
| Bilimni tekshirish qo'lda | AI har bir bo'lim uchun savol tuzadi, har bir xodimga tasodifiy test, avtomatik baholash |
| Nomzodlar Telegram botda qoladi | HR bot nomzodlari portalda: holat, izoh, suhbatlar |
| Rahbariyat kunlik holatni bilmaydi | Telegram guruhiga 09:00 va 19:00 da hisobot |

---

## 2. Texnologiyalar

| Qatlam | Texnologiya |
|---|---|
| Interfeys | React 19, Vite, Tailwind CSS v4, lucide-react ikonlar |
| Server | Node.js 24 (TypeScript to'g'ridan-to'g'ri), Fastify 5, zod (kiruvchi ma'lumot tekshiruvi) |
| Baza | PostgreSQL 17, SQL migratsiyalar (`server/migrations`) |
| Parollar | argon2 xeshlash, sessiya cookie (HttpOnly) |
| Hujjatlar | pdfkit (PDF), exceljs (Excel), mammoth / unpdf (yuklangan DOCX/PDF matnini o'qish) |
| AI | Google Gemini (flash-lite → flash, navbat bilan) |
| Xabarlar | Telegram Bot API (faqat yuborish), SMTP pochta (ixtiyoriy) |
| Joylash | Docker Compose, Cloudflare Tunnel (HTTPS), kunlik `pg_dump` zaxira |

---

## 3. Arxitektura

```
 Brauzer (React SPA)
        │  HTTPS
        ▼
 Cloudflare Tunnel ──► app (Fastify, :3001) ──► db (PostgreSQL 17)
                          │        │
                          │        ├──► Face ID davomat bazasi (faqat o'qish, alohida tarmoq)
                          │        ├──► HR bot SQLite bazasi (faqat o'qish)
                          │        ├──► Gemini API (savol tuzish va ochiq javoblarni baholash)
                          │        └──► Telegram Bot API (guruhga hisobot va xabarlar)
                          │
                       backup (har kuni pg_dump, eski nusxalar avtomatik o'chiriladi)
```

**Asosiy tamoyillar:**
- Huquqlar **server tomonida** tekshiriladi, interfeys faqat ko'rinishni boshqaradi.
- Eski tizimlar (Face ID davomat boti va paneli, HR bot) **o'zgarishsiz** ishlayveradi. Portal ularning bazasini faqat o'qiydi.
- Har bir muhim amal **audit jurnali**ga yoziladi.
- 30 daqiqa harakatsizlikdan keyin sessiya avtomatik yopiladi (brauzerda ham, serverda ham).

---

## 4. Rollar va huquqlar

| Rol | Kim | Huquqlar |
|---|---|---|
| **HR administrator** | HR lavozimidagi xodim | Hamma narsa: xodimlar, akkauntlar, bo'lim/lavozimlar, tasdiqlash, ball berish, davomatni tuzatish, test sozlamalari, jurnallar |
| **Direktor** | Direktor darajasidagi lavozim | HR bilan bir xil huquq (ball berish, davomatni qo'lda tuzatish va boshqalar) |
| **Bo'lim boshlig'i** | Boshliq darajasidagi lavozim | O'z bo'limi xodimlari, ball taklif qilish (HR tasdiqlaydi), hujjat/sertifikat yuborish, hisobotlar |
| **Xodim** | Qolganlar | O'z kabineti, o'z davomati, xodimlar ro'yxati (ism, lavozim, daraja, ball), ball reytingi, bilim testi. Bevosita rahbar bo'lsa, qo'l ostidagilarni ko'radi va ularga ball taklif qiladi |

- Rol **lavozimdan avtomatik** aniqlanadi (HR → HR administrator, direktor darajasi → direktor, boshliq darajasi → bo'lim boshlig'i).
- Shaxsiy ma'lumotlar (telefon, manzil, pasport, oilaviy holat) va maxfiy ma'lumotnomalar faqat HR va xodimning o'ziga ko'rinadi.
- Yangi akkauntlar bitta vaqtinchalik parol bilan ommaviy yaratiladi. Birinchi kirishda parolni almashtirish majburiy. Login: familiya+ism, kichik harflarda (masalan, `aliyevvali`).

---

## 5. Funksiyalar

### 5.1. Boshqaruv paneli (HR, direktor, bo'lim boshlig'i)

| Bo'lim | Vazifasi |
|---|---|
| **Bosh sahifa** | Bugungi davomat, kutilayotgan arizalar, muddati tugayotgan hujjatlar, tug'ilgan kunlar |
| **Xodimlar** | Reestr: qo'shish, tahrirlash, arxivlash/qaytarish, Excel/CSV eksport. Face ID'dagi xodimlar ham shu ro'yxatda |
| **Nomzodlar** | HR bot nomzodlari: yo'nalish va filial bo'yicha filtr, holat (yangi, suhbat, qabul, rad), **izohlar tarixi**, suhbatlar, Excel eksport |
| **Davomat** | Face ID sinxronizatsiyasi, kunlik jadval, kechikishlar, qo'lda tuzatish (HR/direktor), tabel |
| **Tashkiliy tuzilma** | Bo'limlar, rahbarlar va xodimlar daraxti |
| **Arizalar** | Ta'til, ishdan bo'shash, moddiy yordam, o'tkazish, ma'lumotnoma va boshqa arizalar: ko'rib chiqish, tasdiqlash/rad etish |
| **Hujjatlar** | Xodim nomlari plitka ko'rinishida. Bosilganda xodimning hujjatlari alohida oynada ochiladi (skan, holat, muddat) |
| **Sertifikatlar** | Xuddi shunday: xodim → sertifikatlari oynasi, tasdiqlash |
| **Ball reytingi** | Mezonlar bo'yicha ball berish, HR tasdiqlash navbati, oylik reyting taxtasi, nominatsiyalar, **📚 Bilim Sherifi reytingi** |
| **Bilim testi** | Savollar bazasi (hujjatdan, umumiy va matematik savollar), sozlamalar, natijalar va HR baholashi |
| **Ta'lim va rivojlanish** | Kurslar, xodimlarga kurs biriktirish |
| **Ichki kommunikatsiya** | E'lonlar |
| **Hisobotlar** | PDF/Excel: xodimlar, bo'limlar, qabul/bo'shatish, ball reytingi, sertifikatlar, yetishmayotgan hujjatlar, muddati tugayotganlar, tabel |
| **Sozlamalar** | Akkauntlar (ommaviy yaratish), davomat sozlamalari, kirish tarixi, audit jurnali |

### 5.2. Xodim kabineti

Bosh sahifa (ball, daraja, yaqin muddatlar), **Mening ma'lumotlarim** (xodim o'zi to'ldiradi: shaxsiy ma'lumot, ta'lim, ish tajribasi, oila, hujjat skanlari), Hujjatlar, Sertifikatlar, Ball reytingi, Xodimlar ro'yxati, Bilim testi, Ta'lim, Lavozim va bo'lim, Ta'til va arizalar, **faqat o'z davomati**, Xabarnomalar, Sozlamalar (parol). Sarlavhada xodimning fotosurati chiqadi.

### 5.3. Ball reytingi va darajalar

**Mezonlar** (takrorlanmaydi):

| Mezon | Ball | Izoh |
|---|---|---|
| Tushum bo'yicha | 5 / 10 | oyiga 1 marta |
| Ish sifati | 5 / 10 | oyiga 1 marta |
| Yangi xizmat o'rganganligi | 5 | xodim o'zi ariza beradi |
| Yangi qiymat yaratish va mijoz jalb qilish | 10 | |
| Kasbiy rivojlanish, sertifikat va malaka oshirish | 5 | xodim o'zi ariza beradi |
| CRM ni yengillashtirish uchun kreativ taklif | 5 | xodim o'zi ariza beradi |
| Intizom: ichki tartib va CRM qoidalariga amal qilish | 10 | oyiga 1 marta |
| Yangi kitob o'qish | 10 | xodim o'zi ariza beradi |
| Mijozlar e'tirofi | 5 | |
| Xushmuomalalik | 5 | |
| Jamoaviy tadbirlar | 5 | |
| Ijro intizomi: topshiriqlarni o'z vaqtida bajarish | 5 | |
| Bevosita rahbar bahosi | 5 / 10 | oyiga 1 marta |
| Bilim testidan o'tish (malaka va bilim darajasi) | 10 | **avtomatik**, oyiga 1 marta |
| Ishga o'z vaqtida kelish (Face ID) | 1 | **avtomatik**, har kuni |
| Jarima | −1 … −50 | sababi majburiy |

**Tartib:**
- HR yoki direktor bergan ball darhol hisoblanadi. Bo'lim boshlig'i, rahbar yoki xodimning o'zi bergan ball HR tasdig'ini kutadi.
- HR tasdiqlangan ballni bekor qilishi mumkin.
- Ballning yuqori chegarasi yo'q. HR boshlang'ich ball va ofisni (Samarqand, Urgut, Pastdarg'om) belgilaydi.

**Darajalar:** Stajyor (0+) → Junior (101+) → Middle (301+) → Senior (1000+) → Ekspert (4000+). HR darajani qo'lda ham belgilay oladi; bu daraja eng past chegara hisoblanadi, ballar uni yanada oshirishi mumkin. Yangi darajaga chiqilganda butun jamoaga bir marta xabar boriladi.

**Oylik nominatsiyalar:** 🏆 Oylik Generali, 💡 Kreativ Boshqaruvchi, 📚 Bilim Sherifi (kitob, malaka oshirish va bilim testi ballari; teng bo'lsa test natijasi hal qiladi), 🛡 Temir Intizom (jarimasiz), 🤝 Mijozlar Do'sti.

### 5.4. Bilim testi (AI)

- **Savol manbalari:**
  - bo'limga yuklangan reglament hujjati (DOCX/PDF);
  - bo'lim yo'nalishi bo'yicha umumiy kasbiy savollar (bo'lim boshiga 200 tagacha, kamida uchdan biri bazaviy);
  - buxgalteriya uchun dastur hisoblaydigan matematik savollar (foiz, QQS, chegirma, ish haqi, kassa qoldig'i, amortizatsiya va boshqalar). Bu savollarning javobi har doim to'g'ri.
- **Sifat qoidalari:**
  - har bir savolda bitta to'g'ri javob bo'ladi;
  - to'g'ri javob uzunligi bilan bilinib qolmaydi;
  - o'zgarib turadigan aniq raqamlar (muddat, stavka, modda raqami) so'ralmaydi;
  - bir-biriga o'xshash savollar avtomatik chiqarib tashlanadi.
- **Partiyalar:** har bir savol tuzish jarayoni sahifada alohida guruh bo'lib turadi («Tasdiqlangan savollar (N)»).
- **Test topshirish:**
  - har bir xodimga savollar va javob variantlari tasodifiy aralashtirib beriladi;
  - vaqt chegarasi va o'tish bali bor, test oyiga bir marta topshiriladi;
  - oynadan chiqib ketish kabi qoidabuzarliklar oddiy so'zlar bilan qayd etiladi.
- **Baholash:** yopiq savollarni dastur, ochiq savollarni AI baholaydi. AI baholay olmasa, HR qo'lda ball qo'yadi. HR qayta topshirishga ruxsat berishi mumkin.
- Testdan o'tgan xodimga avtomatik **+10 ball** beriladi va bu ball «Bilim Sherifi» nominatsiyasiga qo'shiladi.

### 5.5. Davomat (Face ID integratsiyasi)

- Face ID bazasidan alohida, faqat o'qish huquqi bor foydalanuvchi orqali davriy sinxronizatsiya.
- Face ID xodimlari portal xodimlariga bog'lanadi yoki ulardan yangi profil yaratiladi.
- Ish boshlanish vaqti bo'yicha kechikish va kelmaganlik hisoblanadi, o'z vaqtida kelganga avtomatik +1 ball beriladi.
- HR va direktor davomatni qo'lda tuzata oladi.

### 5.6. HR bot (nomzodlar)

- HR botning bazasi faqat o'qiladi, bot o'zgarishsiz ishlayveradi.
- Portalda nomzodlarning holati yuritiladi va izohlar qo'shiladi. Holat o'zgarganda izoh yozish taklif qilinadi.
- Telegram guruhining «Nomzodlar» mavzusiga yangi nomzodlar haqida xabar boradi.

### 5.7. Telegram guruhi

- **09:00** va **19:00** da kunlik hisobot boradi: davomat, ball reytingi, nomzodlar.
- Yangi daraja va oy boshida nominatsiya g'oliblari haqida xabar boradi.
- Xabarlar mavzular bo'yicha yuboriladi (Davomat, Reyting, Nomzodlar). Telegram ishlamay qolsa, xabar navbatda saqlanadi va keyin yuboriladi.

### 5.8. Xabarnomalar va eslatmalar

Portal ichida xabarnoma qo'ng'irog'i bor. Hujjat va sertifikat muddati tugashi, tug'ilgan kunlar va ko'rib chiqilishi kerak bo'lgan arizalar haqida avtomatik eslatma keladi. SMTP sozlangan bo'lsa, eslatma pochta orqali ham yuboriladi.

### 5.9. Xavfsizlik

- Parollar argon2 bilan saqlanadi, kirishga urinishlar soni cheklangan, sessiya HttpOnly cookie'da.
- Ko'rish doirasi rol bo'yicha serverda tekshiriladi.
- Fayllar faqat ruxsati bor foydalanuvchiga beriladi.
- Audit jurnali yuritiladi, kirish tarixi saqlanadi.
- Brauzerdagi xatolar serverga yuboriladi va jurnalga yoziladi.
- Kalitlar va tokenlar faqat serverdagi `.env.production` faylida turadi va repozitoriyga kiritilmaydi.

---

## 6. Papkalar tuzilmasi

```
Mehnat HR bot/
├── src/                          Interfeys (React)
│   ├── App.tsx                   Asosiy qobiq: menyu, rollar, URL (#/boshqaruv/..., #/kabinet/...), modallar
│   ├── components/
│   │   ├── AdminPortalView.tsx   Boshqaruv bo'limlari (bosh sahifa, xodimlar, hujjatlar, sertifikatlar...)
│   │   ├── EmployeePortalView.tsx Xodim kabineti
│   │   ├── RatingPointsView.tsx  Ball reytingi, nominatsiyalar, Bilim Sherifi
│   │   ├── TestViews.tsx         Bilim testi: savollar bazasi, test topshirish, natijalar
│   │   ├── AttendanceView.tsx    Davomat
│   │   ├── AttendanceSyncPanels.tsx Face ID sinxronizatsiya paneli
│   │   ├── RecruitingView.tsx    Nomzodlar (HR bot)
│   │   ├── DirectoryView.tsx     Xodimlar ro'yxati (hamma uchun)
│   │   ├── ReportsView.tsx       Hisobotlar
│   │   ├── AdminSettingsView.tsx Sozlamalar, akkauntlar, jurnallar
│   │   ├── EducationSection.tsx  Ta'lim ma'lumotlari
│   │   ├── Modals.tsx            Formalar va oynalar
│   │   ├── Notifications.tsx     Xabarnomalar
│   │   ├── FileControls.tsx      Fayl yuklash/yuklab olish
│   │   ├── AuthGate.tsx          Kirish va parol almashtirish
│   │   └── ErrorBoundary.tsx, VisualAssets.tsx
│   ├── services/                 API bilan ishlash (hr, rating, test, recruiting, attendanceSync)
│   ├── lib/                      api.ts, adapters.ts, dates.ts, errorReport.ts
│   └── types/                    api.ts (server javoblari), hr.ts (interfeys modellari)
│
├── server/
│   ├── src/
│   │   ├── index.ts              Server va fon vazifalari (eslatmalar, sinxronizatsiya, Telegram)
│   │   ├── app.ts                Fastify ilovasi va marshrutlar
│   │   ├── auth.ts, access.ts    Sessiya, rollar, ko'rish doirasi
│   │   ├── rating.ts             Mezonlar, darajalar, nominatsiyalar
│   │   ├── autoPoints.ts         O'z vaqtida kelish uchun avtomatik ball
│   │   ├── davomat.ts, davomatEmployees.ts  Face ID integratsiyasi
│   │   ├── hrbot.ts              HR bot bazasini o'qish
│   │   ├── telegramGroup.ts      Guruhga hisobotlar va navbat
│   │   ├── gemini.ts             AI so'rovlari
│   │   ├── testAi.ts, topicQuestions.ts, mathQuestions.ts, testGrading.ts, testDocuments.ts
│   │   ├── seed-topic-questions.ts  Bo'limlarga umumiy savollarni to'ldirish
│   │   ├── reminders.ts, notify.ts  Eslatma va xabarnomalar
│   │   ├── report-render.ts      PDF/Excel yaratish
│   │   ├── positionRoles.ts, usernames.ts, files.ts, audit.ts, config.ts, db.ts, migrate.ts
│   │   └── routes/               API marshrutlari (pastda)
│   ├── migrations/               001…022 SQL migratsiyalar
│   └── tests/                    API testlari (node:test, alohida test bazasida)
│
├── deploy/
│   ├── up.sh                     Saytga joylash: zaxira → yig'ish → kerakli qo'shimchalar bilan ishga tushirish
│   ├── docker-compose.cloudflare.yml, docker-compose.davomat.yml, docker-compose.hrbot.yml
│   ├── davomat-connect.sh, hrbot-connect.sh   Integratsiyalarni bir marta ulash
│   ├── backup.sh, Caddyfile, env.production.example
├── docs/
│   ├── DEPLOY.md                 Serverga o'rnatish qo'llanmasi
│   └── LOYIHA.md                 Shu hujjat
├── public/brand/                 Logotip
├── Dockerfile, docker-compose.yml, package.json, vite.config.ts
```

---

## 7. API (asosiy marshrutlar)

| Guruh | Marshrutlar |
|---|---|
| Kirish | `POST /api/auth/login`, `logout`, `change-password`, `GET /api/auth/me` |
| Xodimlar | `GET/POST /api/employees`, `GET /api/directory` |
| Tuzilma | `GET/POST /api/departments`, `/api/positions` |
| Akkauntlar | `GET/POST /api/users`, `POST /api/users/bulk-employee-accounts`, `/api/login-history`, `/api/audit-log` |
| Yozuvlar | `/api/documents`, `/api/certificates`, `/api/leave-requests`, `/api/courses`, `/api/announcements`, `/api/education` |
| Davomat | `/api/attendance/daily`, `manual`, `settings`, `import`, `davomat/sync`, `davomat/link`, `davomat/create` |
| Ball reytingi | `/api/rating/meta`, `leaderboard`, `entries` (+ `approve` / `reject` / `revoke`), `entries/pending`, `employees/:id`, `profiles/:employeeId` |
| Bilim testi | `/api/tests/admin`, `config/:id`, `documents`, `questions`, `start`, `sessions/:id/...`, `results` (+ `grade` / `retry-ai` / `void`), `me` |
| Nomzodlar | `/api/recruiting/candidates`, `directions`, `locations`, `interviews`, `status`, `export`, izohlar |
| Hisobotlar | `GET /api/reports` (PDF/Excel) |
| Xabarnomalar | `/api/notifications`, `read-all`, `run-reminders` |

---

## 8. Ma'lumotlar bazasi (migratsiyalar)

| № | Mazmuni |
|---|---|
| 001 | Bo'limlar, lavozimlar, xodimlar, foydalanuvchilar, sessiyalar, kirish tarixi, audit |
| 002 | Hujjatlar, sertifikatlar, ta'til arizalari, kurslar, e'lonlar |
| 003 | Eski 100 ballik baholash (endi faqat tarix sifatida saqlanadi) |
| 004 | Lavozimlar ro'yxati |
| 005 | Fayllar (skanlar) |
| 006 | Davomat sozlamalari va hodisalari |
| 007 | Xabarnomalar, lavozim tarixi |
| 008 | Ta'lim |
| 009 | Ball reytingi: profillar va ball yozuvlari |
| 010 | Bilim testi: hujjatlar, savollar, sessiyalar, javoblar |
| 011 | Face ID sinxronizatsiyasi |
| 012 | Face ID'dan import qilingan to'liq bo'lmagan profillar |
| 013 | Nomzodlar (HR bot) |
| 014 | Avtomatik ball (o'z vaqtida kelish) |
| 015 | Telegram guruh navbati |
| 016 | HR belgilaydigan daraja |
| 017 | Rol lavozimdan |
| 018 | Ball chegarasi olib tashlandi |
| 019 | Nomzodlarga izohlar |
| 020 | Savol partiyalari va manbasi (hujjat, umumiy, matematika) |
| 021 | Baholash mezonlari ball reytingiga birlashtirildi |
| 022 | Arizalar turlari kengaytirildi, kurslarni biriktirish |

---

## 9. Ishga tushirish va joylash

**Ishlab chiqish:**
```bash
npm install
cp .env.example .env            # DATABASE_URL, TEST_DATABASE_URL
npm run db:migrate
npm run create-admin -- admin
npm run dev:server              # API  :3001
npm run dev                     # Interfeys :3000
npm test                        # testlar (test bazasi tozalanadi!)
npm run lint                    # TypeScript tekshiruvi
```

**Serverga joylash:** `sudo bash deploy/up.sh`. Skript avval zaxira oladi, so'ng ilovani yig'adi va Cloudflare, Face ID hamda HR bot qo'shimchalarini mavjud bo'lsa o'zi ulaydi. Batafsil: [DEPLOY.md](DEPLOY.md).

**Sozlamalar** (`.env.production`, repozitoriyga kiritilmaydi): domen, baza paroli, vaqt mintaqasi (Asia/Tashkent), sessiya muddati, zaxira soati va saqlash kunlari, Gemini kaliti va modellari, SMTP, Telegram bot tokeni va guruh, Face ID va HR bot ulanishlari.

---

## 10. Sifat

- **Avtomatik testlar:** 170 ta. Ular rollar, huquqlar, ball qoidalari, davomat, bilim testi, nomzodlar va Telegram xabarlarini tekshiradi. Testlar alohida, har safar tozalanadigan bazada ishlaydi.
- **Brauzer tekshiruvi:** muhim o'zgarishlar ishlayotgan bazaning nusxasida brauzerda (Playwright) tekshiriladi.
- **TypeScript:** interfeys va server qat'iy rejimda tekshiriladi.

---

## 11. Rejalar (yo'l xaritasi)

### Hozir jarayonda
- [ ] Barcha bo'limlarga 200 tadan umumiy savolni to'ldirish (fonda ishlayapti, AI navbati bilan)
- [ ] Oxirgi o'zgarishlarni git'ga commit qilish va GitHub'ga yuklash

### Taklif qilingan, kelishilishi kerak
- [ ] Saytni Google qidiruvidan yashirish (`noindex`)
- [ ] Eslatmalarning nusxasini direktorga ham yuborish
- [ ] Nominatsiya nomlarini qayta ko'rib chiqish
- [ ] Nomzodlarning botdagi javoblarini portalda ko'rsatish (HR botga kichik o'zgartirish kerak)
- [ ] Virtual kassa (Soliq servis, POSVK) bilan CRM integratsiyasi; hozircha faqat o'rganildi
- [ ] Xodim kabinetidagi «Sertifikatlar va baholash» menyu nomini «Sertifikatlar» deb o'zgartirish

### Kelajak g'oyalari
- [ ] Mobil ilova yoki Telegram Mini App orqali kabinet
- [ ] Ish haqi va KPI hisob-kitobini ball tizimiga bog'lash
- [ ] Ballar dinamikasi grafiklari (oyma-oy, bo'limlar bo'yicha)
- [ ] Bilim testi uchun HR o'z savollarini qo'lda kiritish va tahrirlash
- [ ] Elektron imzo bilan arizalar

### Ma'lum cheklovlar
- Gemini ba'zan band bo'lib qoladi (503 xatosi), shuning uchun savol tuzish qayta urinish bilan sekin ishlaydi.
- Cloudflare tunnel har bir so'rovga taxminan 0,4 soniya qo'shadi.
- Saytga har joylanganda fondagi savol to'ldirish jarayoni to'xtaydi va uni qayta ishga tushirish kerak.

---

## 12. O'zgarishlar tarixi (qisqacha)

1. Asosiy HR portal: xodimlar, hujjatlar, sertifikatlar, ta'til, kurslar, e'lonlar, hisobotlar
2. Production joylash: Docker, HTTPS, kunlik zaxira; vaqt mintaqasi tuzatildi
3. Ball reytingi, AI bilim testi, Cloudflare tunnel
4. Face ID davomat integratsiyasi, xodimlarni import qilish, avtomatik ball
5. HR bot integratsiyasi (nomzodlar), izohlar
6. 21-ASR logotipi va yashil mavzu
7. Bitta vaqtinchalik parol bilan ommaviy akkauntlar, rol lavozimdan
8. Telegram guruhiga 09:00 va 19:00 hisobotlari
9. Bo'limlarga 200 tadan AI savol, buxgalteriya uchun matematik savollar, o'xshash savollarni chiqarib tashlash, savollarni partiyalarga ajratish
10. Direktorga HR huquqlari, HR belgilaydigan daraja, ballar chegarasiz
11. Baholash sahifasi ball reytingiga birlashtirildi; bilim testi «Bilim Sherifi»ga qo'shildi
