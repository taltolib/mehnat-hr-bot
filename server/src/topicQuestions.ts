/**
 * Questions on a department's general professional knowledge, for departments that have
 * no regulation uploaded yet. Same checks as the regulation questions: one right answer,
 * the right answer not given away by its length, no repeats.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { generateJson } from './gemini.ts';
import { lengthGivesAway, type GeneratedQuestion } from './testAi.ts';

/** What each department works on; the AI asks about these topics. */
export const DEPARTMENT_TOPICS: Record<string, string> = {
  Buxgalteriya:
    "buxgalteriya hisobi asoslari, O'zbekiston buxgalteriya hisobi milliy standartlari (BHMS), birlamchi hujjatlar, kassa va bank operatsiyalari, hisob-faktura, ish haqi hisoblash tartibi, inventarizatsiya, moliyaviy hisobot, soliq hisobotining umumiy tartibi",
  Online:
    "mijozlarga onlayn xizmat ko'rsatish: telefon (call-markaz), Telegram va chat orqali muloqot, murojaatni qabul qilish va yo'naltirish, CRM bilan ishlash, davlat xizmatlarini onlayn ko'rsatish (my.gov.uz va boshqa portallar), shaxsiy ma'lumotlarni himoya qilish, nizoli vaziyatda muomala",
  iT:
    "kompyuter va ofis texnikasi, operatsion tizimlar, kompyuter tarmoqlari (IP, Wi-Fi, router), axborot xavfsizligi (parollar, fishing, zaxira nusxa), ofis dasturlari, foydalanuvchilarga texnik yordam, printer va periferiya, ma'lumotlarni zaxiralash",
  Ofline:
    "ofisda mijozga yuzma-yuz xizmat ko'rsatish: navbat va qabul tartibi, hujjatlarni qabul qilish va tekshirish, davlat xizmatlari ko'rsatish markazidagi ish tartibi, muomala madaniyati, shikoyat bilan ishlash, shaxsiy ma'lumotlar maxfiyligi, ish joyi tartibi",
  SMM:
    "ijtimoiy tarmoqlarda marketing: Telegram, Instagram, Facebook, kontent reja, post va video tayyorlash, maqsadli auditoriya, reklama kampaniyasi, statistikani tahlil qilish (qamrov, ishtirok), brend ovozi, kommentlar va inqirozli vaziyatlar bilan ishlash",
  "Ko'chmas Mulk":
    "ko'chmas mulk bilan bog'liq xizmatlar: kadastr hujjatlari, ko'chmas mulkka huquqni davlat ro'yxatidan o'tkazish, oldi-sotdi, ijara, hadya shartnomalari, notarial tasdiqlash, mulkni baholash, mijozga hujjatlar ro'yxatini tushuntirish",
  "Samarqand ofis":
    "filialda mijozlarga xizmat ko'rsatish: qabul tartibi, xizmatlar haqida ma'lumot berish, hujjat qabul qilish, kassa va to'lovlar, muomala madaniyati, ichki tartib qoidalari, xavfsizlik va ish joyi tartibi",
  HR:
    "kadrlar ishi: O'zbekiston Mehnat kodeksi asoslari, ishga qabul qilish va mehnat shartnomasi, sinov muddati, ta'til turlari, ish vaqti, intizomiy jazo, ishdan bo'shatish tartibi, kadrlar hujjatlari, xodimlarni baholash va rag'batlantirish",
};

const generated = z.object({
  closed_questions: z
    .array(
      z.object({
        question: z.string().min(3).max(3000),
        options: z.array(z.object({ text: z.string().min(1).max(1000), is_correct: z.boolean() })),
        explanation: z.string().max(3000).nullish(),
      })
    )
    .default([]),
  open_questions: z
    .array(z.object({ question: z.string().min(3).max(3000), evaluation_criteria: z.string().max(3000), sample_answer: z.string().max(5000) }))
    .default([]),
});

export async function generateTopicQuestions(
  departmentName: string,
  topics: string,
  closedCount: number,
  openCount: number,
  avoid: string[]
): Promise<GeneratedQuestion[]> {
  const boundary = randomBytes(12).toString('hex');
  const list = avoid.slice(-250).map((t) => `- ${t.replace(/\s+/g, ' ').slice(0, 140)}`);
  const result = await generateJson(
    {
      system: "Siz xodimlarning kasbiy bilimini tekshiradigan test tuzuvchisiz. Faqat JSON qaytaring.",
      temperature: 0.7,
      timeoutMs: 180_000,
      prompt: `O'zbekistondagi kompaniyaning "${departmentName}" bo'limi xodimlari uchun o'zbek tilida (lotin yozuvida) kasbiy bilim testi tuzing.

Mavzular: ${topics}

Yopiq savollar: aynan ${closedCount} ta, har birida 4 ta variant va faqat bitta to'g'ri javob.
Ochiq (amaliy vaziyat) savollar: aynan ${openCount} ta, baholash mezoni va namunaviy javob bilan.

Qoidalar:
1. Faqat umumqabul qilingan, barqaror bilimni so'rang: tushunchalar, tartib-qoidalar, to'g'ri amaliyot, vaziyatda to'g'ri harakat. Aniq son talab qiladigan savol bermang: muddat (necha kun, necha oy), stavka, summa, foiz, sana va qonun moddasi raqamini so'ramang, chunki ular o'zgaradi va xato bo'lishi mumkin.
2a. Ishonchingiz komil bo'lmagan qoidani savolga aylantirmang.
2. Har bir savolning to'g'ri javobi aniq va bahssiz bo'lsin.
3. To'rtala variant uzunligi va tuzilishi bir xil bo'lsin (farq 15% dan oshmasin). To'g'ri javob eng uzun yoki eng batafsil variant bo'lmasin.
4. Noto'g'ri variantlar ishonarli bo'lsin, aniq bema'ni variant yozmang. "Barcha javoblar to'g'ri" kabi variantlardan foydalanmang.
5. Savollarning kamida uchdan biri BAZAVIY bo'lsin: yo'nalishning asosiy tushunchalari va har kuni ishlatiladigan bilim (yangi xodim ham bilishi kerak bo'lgan narsalar). Qolganlari o'rta va qiyin. Har bir savol boshqa mavzuni tekshirsin.
6. Ochiq savollar ish joyidagi real vaziyat bo'lsin; mezonda nimalar aytilishi kerakligini yozing.
${list.length ? `7. Quyidagi savollar allaqachon bor, ularni va mazmunini takrorlamang:\n${list.join('\n')}\n` : ''}
JSON shakli (${boundary}):
{"closed_questions":[{"question":"...","options":[{"text":"...","is_correct":false}],"explanation":"..."}],
 "open_questions":[{"question":"...","evaluation_criteria":"...","sample_answer":"..."}]}`,
    },
    generated
  );
  const closed = result.closed_questions
    .filter((q) => q.options.length === 4 && q.options.filter((o) => o.is_correct).length === 1)
    .filter((q) => !lengthGivesAway(q.options.map((o) => ({ text: o.text, correct: o.is_correct }))))
    .map<GeneratedQuestion>((q) => ({
      type: 'closed',
      text: q.question,
      options: q.options.map((o, i) => ({ id: i + 1, text: o.text, correct: o.is_correct })),
      explanation: q.explanation ?? null,
      criteria: null,
      sampleAnswer: null,
      sourceExcerpt: null,
    }));
  const open = result.open_questions.map<GeneratedQuestion>((q) => ({
    type: 'open',
    text: q.question,
    options: [],
    explanation: null,
    criteria: q.evaluation_criteria,
    sampleAnswer: q.sample_answer,
    sourceExcerpt: null,
  }));
  return [...closed, ...open];
}
