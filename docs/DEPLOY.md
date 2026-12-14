# Serverga o'rnatish va zaxira nusxa

Bu yo'riqnoma Mehnat HR Portal'ni buyurtmachi serveriga (Linux, masalan Ubuntu 22.04/24.04) o'rnatish uchun.

## 1. Talablar

- Linux server: kamida 2 GB RAM, 20 GB disk (fayllar ko'payishiga qarab ko'proq).
- Domen (masalan `hr.kompaniya.uz`) — DNS'dagi A-yozuvi server IP manziliga yo'naltirilgan bo'lishi kerak.
- 80 va 443 portlari ochiq (HTTPS sertifikati avtomatik olinadi).
- Docker va Docker Compose:

```bash
curl -fsSL https://get.docker.com | sh
```

## 2. O'rnatish

```bash
git clone <repozitoriy-manzili> mehnat-hr && cd mehnat-hr
cp deploy/env.production.example .env
nano .env          # DOMAIN va DB_PASSWORD ni albatta o'zgartiring
docker compose up -d --build
```

Birinchi HR administratorni yarating (parol so'raladi, birinchi kirishda o'zgartiriladi):

```bash
docker compose exec app node server/src/create-admin.ts admin
```

Brauzerda `https://<DOMAIN>` ni oching.

Tekshirish:

```bash
docker compose ps                 # hamma xizmatlar "running / healthy"
docker compose logs -f app        # ilova jurnali
```

## 3. Yangilash

```bash
git pull
docker compose up -d --build      # baza migratsiyalari ilova ishga tushganda avtomatik qo'llanadi
```

## 4. Zaxira nusxa (backup)

`backup` xizmati har kuni soat `BACKUP_HOUR:00` da (standart 02:00) `BACKUP_DIR` (standart `./backups`) papkasiga yozadi:

Nusxalar **shifrlangan** (GPG, AES-256) — kalit `.env.production` dagi `BACKUP_PASSPHRASE`. Kalitsiz
nusxa yozilmaydi. **Kalitni server tashqarisida ham saqlang** (qog'ozda, seyfda): server buzilsa,
kalitsiz Windows'dagi nusxalarni ochib bo'lmaydi.

- `mehnat_hr_YYYY-MM-DD_HHMM.dump.gpg` — butun ma'lumotlar bazasi (~1 MB), **har kuni**; `BACKUP_KEEP_DAYS` kun (standart 30) saqlanadi;
- `uploads_YYYY-MM-DD_HHMM.tar.gz.gpg` — yuklangan fayllar (skanlar, fotosuratlar, ~150 MB), **har `BACKUP_FILES_EVERY_DAYS` kunda** (standart 10); oxirgi `BACKUP_FILES_KEEP` tasi (standart 3) saqlanadi.

Har yangilanishdan oldin (`deploy/up.sh`) faqat baza nusxasi olinadi. `backups/latest/` papkasida doim eng yangi baza va fayllar nusxasi turadi.

Hozir qo'lda to'liq nusxa olish (baza + fayllar):

```bash
docker compose exec backup bash /backup.sh
```

### Ofisdagi Windows kompyuterga ko'chirish

Nusxa faqat serverda tursa, server diski buzilganda yordam bermaydi. Shu tarmoqdagi Windows kompyuter
`backups/latest` ni har kuni o'zi tortib oladi (`deploy/windows/hr-backup.ps1`). Bu kompyuterdagi parolsiz
kalit serverda faqat **o'qish** (SFTP, `sftp-server -R`) huquqiga ega.

1. Windows'da PowerShell: `ssh-keygen -t ed25519 -f $env:USERPROFILE\.ssh\hr_backup` (parol so'raganda ikki marta Enter).
2. `hr_backup.pub` ning mazmunini serverdagi `~/.ssh/authorized_keys` ga shunday qo'shing:
   `restrict,command="/usr/lib/openssh/sftp-server -R" ssh-ed25519 AAAA... hr_backup`
3. Skriptni kompyuterga oling va bir marta o'rnating (har kuni 10:00 da ishlaydi):

   ```powershell
   powershell -ExecutionPolicy Bypass -File C:\HR_backup\hr-backup.ps1 -Install
   ```

Nusxalar `D:\HR_backup` ga (D: disk bo'lmasa `C:\HR_backup`) tushadi, jurnal: `backup.log`. U yerda ham baza
30 kun, fayllar oxirgi 3 tasi saqlanadi. Bu papkada xodimlarning shaxsiy hujjatlari bor: kompyuterga faqat
mas'ul xodim kira olsin.

## 5. Zaxiradan tiklash

Nusxalar shifrlangan: quyidagi buyruqlar ularni `backup` konteyneri ichida (u kalitni biladi) ochadi.
Boshqa serverga tiklashda avval `.env.production` ga o'sha `BACKUP_PASSPHRASE` ni yozing.
`<SANA>` o'rniga kerakli fayl nomidagi sana.

1. Ilovani to'xtating (baza ishlab tursin):

   ```bash
   docker compose stop app
   ```

2. Bazani tiklang:

   ```bash
   docker compose exec -T backup bash -c 'export GNUPGHOME=/tmp/gnupg; gpg -d --batch --quiet --pinentry-mode loopback \
     --passphrase-fd 3 /backups/mehnat_hr_<SANA>.dump.gpg 3<<<"$BACKUP_PASSPHRASE" \
     | pg_restore --clean --if-exists --no-owner -d mehnat_hr'
   ```

3. Fayllarni tiklang (`uploads` hajmi konteynerda faqat o'qish uchun, shuning uchun avval ochib, keyin joyiga qo'yamiz):

   ```bash
   docker compose exec -T backup bash -c 'export GNUPGHOME=/tmp/gnupg; gpg -d --batch --quiet --pinentry-mode loopback \
     --passphrase-fd 3 /backups/uploads_<SANA>.tar.gz.gpg 3<<<"$BACKUP_PASSPHRASE" > /backups/restore_uploads.tar.gz'
   docker compose run --rm --no-deps --user root -v "$PWD/backups:/backups" --entrypoint sh app \
     -c "tar -xzf /backups/restore_uploads.tar.gz -C /data/uploads && chown -R node:node /data/uploads && rm /backups/restore_uploads.tar.gz"
   ```

4. Ilovani ishga tushiring:

   ```bash
   docker compose start app
   ```

Kalitni bilgan holda nusxani qo'lda ochish (istalgan Linux/Windows'da GPG bilan):
`gpg -d mehnat_hr_<SANA>.dump.gpg > mehnat_hr.dump` — kalit so'raladi.

## 6. Email xabarnomalar (ixtiyoriy)

`.env` faylida `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` ni to'ldiring va
`docker compose up -d` qiling. Tizim ichidagi xabarnomalarning nusxasi xodim kartochkasidagi email manziliga yuboriladi.

## 7. Face ID (Hikvision) davomati

HR iVMS-4200 dasturidan kelib-ketish yozuvlarini Excel/CSV qilib eksport qiladi va
"Davomat → Fayl yuklash" orqali yuklaydi. Xodim kartochkasida "Face ID raqami" (apparatdagi Person ID)
ko'rsatilsa, moslashtirish aniqroq bo'ladi.

## 8. Xavfsizlik bo'yicha eslatmalar

- `.env` faylini hech kimga bermang va git'ga qo'shmang (u `.gitignore`da).
- Admin parolini birinchi kirishda o'zgartiring; ishdan bo'shagan xodimlarni arxivga o'tkazing — akkaunti avtomatik bloklanadi.
- Server va Docker'ni muntazam yangilab turing: `apt update && apt upgrade`.
- "Sozlamalar → Kirishlar tarixi / Amallar jurnali" bo'limlarida kim, qachon va nima qilganini ko'rish mumkin.

## 9. Cloudflare Tunnel orqali o'rnatish (80/443 portlarsiz)

Server boshqa servislar bilan bo'lishilgan bo'lsa yoki portlarni ochmaslik kerak bo'lsa, Caddy o'rniga tunnel ishlatiladi.
Hech bir konteyner host'ga port ochmaydi, baza esa tashqariga chiqa olmaydigan ichki tarmoqda turadi.

```bash
cloudflared tunnel create mehnat-hr
cloudflared tunnel token mehnat-hr     # natijasini TUNNEL_TOKEN ga yozing
```

Sozlamalar alohida faylda saqlanadi (`chmod 600 .env.production`). Unda `DOMAIN`, `DB_PASSWORD`, `TUNNEL_TOKEN` bo'lishi shart:

```bash
alias hr='docker compose --env-file .env.production -f docker-compose.yml -f deploy/docker-compose.cloudflare.yml'
hr up -d --build
hr exec app node server/src/create-admin.ts admin
```

DNS yozuvini oxirida qo'shing. `~/.cloudflared/config.yml` da `tunnel:` kaliti bo'lsa, cloudflared tunnel nomini
noto'g'ri aniqlashi mumkin, shuning uchun UUID va `tunnel:` kalitisiz konfig ishlating:

```bash
cloudflared --config <tunnel-kalitisiz.yml> tunnel route dns <TUNNEL-UUID> hr.kompaniya.uz
```

Yuqoridagi bo'limlardagi barcha `docker compose ...` buyruqlari o'rniga shu `hr ...` ishlatiladi (yangilash: `hr up -d --build`).

## 10. AI bilim testi

Savollarni AI tuzishi va yozma javoblarni baholashi uchun Google Gemini kaliti kerak. Uni server `.env` fayliga yozing va ilovani qayta ishga tushiring:

```bash
GEMINI_API_KEY=...
```

Kalitsiz test ishlaydi, lekin savol tuzib bo'lmaydi va yozma javoblar HR tekshiruviga tushadi.
Reglament matni va xodimlarning yozma javoblari Google'ga yuboriladi (xodim ismi yuborilmaydi).

Ish tartibi: HR "Bilim testi" bo'limida hujjat yuklaydi, "Savol tuzish"ni bosadi, savollarni tasdiqlaydi.
Har bir bo'limda tasdiqlangan savollar soni sozlamadagi sondan kam bo'lmasligi kerak.

## 11. Face ID tizimidan jonli davomat

Face ID davomat tizimi (`~/ser`: terminallar → Telegram bot → `davomat-db`) avvalgidek ishlayveradi.
Mehnat HR undan har daqiqada (`DAVOMAT_SYNC_SECONDS`, standart 60) yangi o'tishlarni va xodimlar
ro'yxatini **faqat o'qiydi**. U bazaga hech narsa yozilmaydi.

Bir martalik ulash (root bilan):

```bash
sudo bash deploy/davomat-connect.sh
```

Skript davomat bazasida faqat o'qiy oladigan `mehnat_reader` loginini yaratadi (faqat kerakli ustunlarga
`SELECT`, ko'pi bilan 5 ulanish), `davomat-db` konteynerini tashqariga chiqmaydigan `mehnat-davomat`
ichki tarmog'iga ulaydi, `DAVOMAT_DATABASE_URL` ni `.env.production` ga yozadi va ilovani qayta ishga tushiradi.

Shundan keyin yangilash uchun `sudo bash deploy/up.sh` ishlating: u davomat overlay'ini o'zi qo'shadi.

Portalda HR "Davomat → Face ID tizimi (jonli) → Xodimlarni bog'lash" orqali har bir Face ID egasini
xodimga bir marta bog'laydi. Bog'langan xodimning eski va yangi o'tishlari unga yoziladi, ish vaqti
esa davomat tizimidagi shaxsiy jadvaldan olinadi. Terminaldan o'ta olmagan xodimning vaqtini HR
"Vaqtni qo'lda kiritish" orqali sababi bilan kiritadi: bu yozuvlar audit jurnalida saqlanadi.

`davomat-db` konteyneri qayta yaratilsa, u ichki tarmoqdan chiqib qoladi va panelda ulanish xatosi
ko'rinadi. Shunda skriptni qayta ishga tushiring: u faqat yetishmagan qadamlarni bajaradi.

Ulanishni bekor qilish:

```bash
docker network disconnect mehnat-davomat davomat-db
docker exec davomat-db psql -U davomat -d face_id_terminal -c "DROP OWNED BY mehnat_reader; DROP ROLE mehnat_reader;"
# .env.production dan DAVOMAT_DATABASE_URL qatorini o'chirib, ilovani davomat overlay'isiz qayta ishga tushiring.
```

## 12. Telegram HR bot (nomzodlar)

HR bot (`/opt/21asr_hr_bot`) avvalgidek ishlayveradi: nomzodlar unga Telegram orqali ariza topshiradi,
bot AI bilan baholaydi va rezyume yaratadi. Portalning "Nomzodlar" bo'limi botning o'z bazasi bilan
ishlaydi, shuning uchun bot panelida va portalda bir xil ma'lumot ko'rinadi.

Bir martalik ulash (root bilan):

```bash
sudo bash deploy/hrbot-connect.sh
```

Skript bot tokeni va kompaniya nomini botning `.env` faylidan `.env.production` ga ko'chiradi va ilovani
botning `data/` papkasi ulangan holda qayta ishga tushiradi. Ilova bu papkaga botning guruhi orqali kiradi.
Botning fayllari, servisi va kodi o'zgarmaydi. Token faqat nomzodlarga xabar yuborish uchun ishlatiladi:
yangi xabarlarni avvalgidek bot o'zi qabul qiladi, nomzodlarning javoblari ham Telegram'dagi HR adminlariga boradi.

Shundan keyin yangilash uchun bitta buyruq kifoya, u o'rnatilgan overlay'larni o'zi topadi:

```bash
sudo bash deploy/up.sh
```

Uzish: `.env.production` dan `HRBOT_TOKEN`, `HRBOT_COMPANY`, `HRBOT_GID` qatorlarini o'chirib, `deploy/up.sh` ni qayta ishga tushiring.
