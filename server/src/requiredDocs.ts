/**
 * Documents every employee hands in on hiring (Uzbekistan practice). A required
 * document counts as handed in once a scan of it is uploaded and not rejected.
 * HR can mark one as not needed for a person (e.g. a residence certificate).
 * The diploma is optional: employees may upload it, it is not required.
 */
import { query, type Db } from './db.ts';

export interface RequiredDoc {
  category: string;
  label: string;
  /** Only for men (military registration). */
  maleOnly?: boolean;
}

export const REQUIRED_DOCS: RequiredDoc[] = [
  { category: 'passport', label: 'Pasport (ID karta) nusxasi' },
  { category: 'application', label: "Ishga qabul qilish to'g'risidagi ariza" },
  { category: 'contract', label: 'Mehnat shartnomasi (imzolangan nusxasi)' },
  { category: 'hiring_order', label: "Ishga qabul qilish to'g'risidagi buyruq" },
  { category: 'mymehnat', label: "my.mehnat.uz ma'lumotnomasi (elektron mehnat daftarchasi)" },
  { category: 'criminal_record', label: "Sudlanmaganlik haqida ma'lumotnoma" },
  { category: 'narcology', label: "Narkologik dispanserdan ma'lumotnoma" },
  { category: 'psychiatric', label: "Psixonevrologik dispanserdan ma'lumotnoma (ruhiy salomatlik)" },
  { category: 'residence', label: "Yashash joyidan ma'lumotnoma" },
];

export type RequiredStatus = 'missing' | 'rejected' | 'pending' | 'approved' | 'exempt';

export interface RequiredItem {
  category: string;
  label: string;
  status: RequiredStatus;
}

/** Statuses for the given employees (all active ones when `ids` is null). */
export async function requiredDocStatus(ids: number[] | null, db?: Db): Promise<Map<number, RequiredItem[]>> {
  const emps = await query<{ id: number; gender: string }>(
    `SELECT id, gender::text AS gender FROM employees
      WHERE status <> 'dismissed' AND ($1::int[] IS NULL OR id = ANY($1::int[]))`,
    [ids],
    db
  );
  const docs = await query<{ employee_id: number; category: string; status: string }>(
    `SELECT d.employee_id, d.category::text AS category, d.status::text AS status
       FROM hr_documents d
      WHERE d.file_id IS NOT NULL AND ($1::int[] IS NULL OR d.employee_id = ANY($1::int[]))`,
    [ids],
    db
  );
  const exempt = await query<{ employee_id: number; category: string }>(
    `SELECT employee_id, category FROM required_doc_exempt WHERE ($1::int[] IS NULL OR employee_id = ANY($1::int[]))`,
    [ids],
    db
  );
  const rank: Record<string, number> = { rejected: 1, pending: 2, approved: 3 };
  const best = new Map<string, string>();
  for (const d of docs) {
    const k = `${d.employee_id}:${d.category}`;
    if ((rank[d.status] ?? 0) > (rank[best.get(k) ?? ''] ?? 0)) best.set(k, d.status);
  }
  const skip = new Set(exempt.map((x) => `${x.employee_id}:${x.category}`));
  const out = new Map<number, RequiredItem[]>();
  for (const e of emps) {
    out.set(
      e.id,
      REQUIRED_DOCS.filter((r) => !r.maleOnly || e.gender === 'male').map((r) => {
        const k = `${e.id}:${r.category}`;
        const status: RequiredStatus = skip.has(k) ? 'exempt' : ((best.get(k) as RequiredStatus | undefined) ?? 'missing');
        return { category: r.category, label: r.label, status };
      })
    );
  }
  return out;
}

/** Still to hand in: nothing uploaded yet, or the upload was rejected. */
export const isMissing = (i: RequiredItem) => i.status === 'missing' || i.status === 'rejected';
