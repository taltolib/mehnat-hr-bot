/**
 * Basic arithmetic questions for accountants, computed by the program so the right answer is
 * always right (an AI can slip on sums). Wrong options are the usual mistakes: the rate
 * applied the wrong way, a step forgotten, a digit off. Every rate the question needs is
 * given in it, so nothing depends on today's law.
 */
import type { GeneratedQuestion } from './testAi.ts';

const fmt = (n: number) => `${Math.round(n).toLocaleString('ru-RU').replace(/ /g, ' ')} so'm`;
const pick = <T,>(xs: readonly T[], r: () => number) => xs[Math.floor(r() * xs.length)];

/** Small seeded generator, so a re-run produces the same set and duplicates are recognised. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 1_000_000) / 1_000_000;
  };
}

interface Draft {
  text: string;
  right: number;
  wrong: number[];
  explanation: string;
  unit?: 'som' | 'pct' | 'pcs';
}

const kinds: ((r: () => number) => Draft)[] = [
  (r) => {
    const a = pick([1_200_000, 2_500_000, 3_600_000, 4_800_000, 750_000, 6_400_000], r);
    const p = pick([5, 8, 12, 15, 20, 25], r);
    const right = (a * p) / 100;
    return { text: `${fmt(a)}ning ${p} foizi qancha?`, right, wrong: [right * 10, a - right, (a * p) / 1000], explanation: `${fmt(a)} × ${p} / 100` };
  },
  (r) => {
    const b = pick([1_000_000, 2_000_000, 2_500_000, 4_000_000, 5_000_000], r);
    const rate = pick([10, 12, 15, 20], r);
    const right = b * (1 + rate / 100);
    return {
      text: `Tovar QQSsiz narxi ${fmt(b)}. Unga ${rate}% QQS qo'shilsa, QQS bilan jami narx qancha bo'ladi?`,
      right,
      wrong: [b * (1 - rate / 100), b + rate * 1000, b * (rate / 100)],
      explanation: `${fmt(b)} × (1 + ${rate}/100)`,
    };
  },
  (r) => {
    const rate = pick([10, 12, 20, 25], r);
    const base = pick([1_000_000, 1_500_000, 2_000_000, 3_000_000, 4_000_000], r);
    const total = base * (1 + rate / 100);
    const right = total - base;
    return {
      text: `QQS bilan birga summa ${fmt(total)}, QQS stavkasi ${rate}%. Shu summaning ichidagi QQS qancha?`,
      right,
      wrong: [(total * rate) / 100, (base * rate) / 200, total - (total * rate) / 100],
      explanation: `${fmt(total)} × ${rate} / (100 + ${rate})`,
    };
  },
  (r) => {
    const price = pick([800_000, 1_200_000, 1_500_000, 2_400_000, 3_000_000], r);
    const d = pick([5, 10, 15, 20, 30], r);
    const right = price * (1 - d / 100);
    return {
      text: `Xizmat narxi ${fmt(price)}. Mijozga ${d}% chegirma berilsa, u qancha to'laydi?`,
      right,
      wrong: [(price * d) / 100, price * (1 + d / 100), price - d * 1000],
      explanation: `${fmt(price)} − ${d}%`,
    };
  },
  (r) => {
    const s = pick([3_000_000, 4_500_000, 5_000_000, 6_000_000, 8_000_000], r);
    const t = pick([10, 12, 15], r);
    const right = s * (1 - t / 100);
    return {
      text: `Xodimga ${fmt(s)} ish haqi hisoblandi, undan ${t}% soliq ushlanadi (boshqa ushlanma yo'q). Qo'liga qancha beriladi?`,
      right,
      wrong: [(s * t) / 100, s * (1 + t / 100), s - t * 10_000],
      explanation: `${fmt(s)} × (1 − ${t}/100)`,
    };
  },
  (r) => {
    const a = pick([500_000, 1_250_000, 2_000_000, 3_400_000], r);
    const inn = pick([4_200_000, 6_800_000, 9_500_000, 12_300_000], r);
    const out = pick([3_100_000, 5_400_000, 7_200_000, 8_900_000], r);
    const right = a + inn - out;
    return {
      text: `Kun boshida kassada ${fmt(a)} bor edi. Kun davomida ${fmt(inn)} kirim, ${fmt(out)} chiqim bo'ldi. Kun oxiridagi qoldiq qancha?`,
      right,
      wrong: [a + inn + out, inn - out, a - inn + out],
      explanation: 'Boshlang\'ich qoldiq + kirim − chiqim',
    };
  },
  (r) => {
    const cost = pick([24_000_000, 36_000_000, 48_000_000, 60_000_000, 120_000_000], r);
    const years = pick([4, 5, 6, 8, 10], r);
    const right = cost / years;
    return {
      text: `Asosiy vositaning boshlang'ich qiymati ${fmt(cost)}, foydali xizmat muddati ${years} yil, tugatish qiymati nol. To'g'ri chiziqli usulda yillik amortizatsiya qancha?`,
      right,
      wrong: [right / 12, cost / (years + 1), (cost * years) / 100],
      explanation: `${fmt(cost)} / ${years}`,
    };
  },
  (r) => {
    const x = pick([10_000_000, 20_000_000, 25_000_000, 40_000_000], r);
    const g = pick([10, 15, 20, 25, 40], r);
    const y = x * (1 + g / 100);
    return {
      text: `Oylik tushum ${fmt(x)}dan ${fmt(y)}ga oshdi. Tushum necha foizga oshgan?`,
      right: g,
      wrong: [Math.round((g / (100 + g)) * 100), g * 2, Math.round(g / 2)],
      explanation: `(${fmt(y)} − ${fmt(x)}) / ${fmt(x)} × 100`,
      unit: 'pct',
    };
  },
  (r) => {
    const q = pick([4, 5, 8, 10], r);
    const unit = pick([45_000, 60_000, 75_000, 120_000], r);
    const q2 = pick([12, 15, 20, 25], r);
    const right = unit * q2;
    return {
      text: `${q} dona tovar ${fmt(unit * q)} turadi. Xuddi shu narxda ${q2} donasi qancha turadi?`,
      right,
      wrong: [unit * q * q2, unit * (q2 - q), unit * q + unit * q2 * 2],
      explanation: `${fmt(unit * q)} / ${q} × ${q2}`,
    };
  },
  (r) => {
    const a = pick([3_600_000, 4_200_000, 5_100_000], r);
    const b = pick([3_900_000, 4_500_000, 4_800_000], r);
    const c = pick([4_200_000, 5_400_000, 6_000_000], r);
    const right = (a + b + c) / 3;
    return {
      text: `Xodimning oxirgi uch oylik ish haqi: ${fmt(a)}, ${fmt(b)} va ${fmt(c)}. O'rtacha oylik ish haqi qancha?`,
      right,
      wrong: [(a + b + c) / 2, a + b + c, (a + c) / 2 + 100_000],
      explanation: '(uch oy yig\'indisi) / 3',
    };
  },
  (r) => {
    const total = pick([1_000_000, 2_000_000, 5_000_000], r);
    const parts = pick([[2, 3], [1, 4], [3, 7], [1, 3]] as const, r);
    const right = (total * parts[0]) / (parts[0] + parts[1]);
    return {
      text: `${fmt(total)} mukofot ikki xodim o'rtasida ${parts[0]}:${parts[1]} nisbatda bo'linadi. Birinchi xodim qancha oladi?`,
      right,
      wrong: [(total * parts[1]) / (parts[0] + parts[1]), total / parts[0], (total * parts[0]) / parts[1]],
      explanation: `${fmt(total)} × ${parts[0]} / ${parts[0] + parts[1]}`,
    };
  },
];

function render(d: Draft): string[] {
  return [d.right, ...d.wrong].map((v) => (d.unit === 'pct' ? `${Math.round(v)}%` : fmt(v)));
}

/** Up to `count` distinct arithmetic questions (closed, four options, one right). */
export function mathQuestions(count: number, seed = 2026): GeneratedQuestion[] {
  const r = rng(seed);
  const out: GeneratedQuestion[] = [];
  const seen = new Set<string>();
  for (let tries = 0; out.length < count && tries < count * 40; tries++) {
    const d = pick(kinds, r)(r);
    if (seen.has(d.text)) continue;
    const texts = render(d);
    if (new Set(texts).size !== 4 || [d.right, ...d.wrong].some((v) => !(v > 0))) continue; // no clashes, no negatives
    seen.add(d.text);
    // Shuffled here only for storage; the test shuffles again for every employee.
    const options = texts.map((t, i) => ({ t, correct: i === 0 })).sort(() => r() - 0.5);
    out.push({
      type: 'closed',
      text: d.text,
      options: options.map((o, i) => ({ id: i + 1, text: o.t, correct: o.correct })),
      explanation: `Hisob: ${d.explanation}`,
      criteria: null,
      sampleAnswer: null,
      sourceExcerpt: null,
    });
  }
  return out;
}
