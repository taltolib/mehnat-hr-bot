import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Clock, FileUp, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { errorMessage, MAX_UPLOAD_MB } from '../lib/api';
import {
  testApi,
  type AdminDepartment,
  type BankQuestion,
  type MyTests,
  type ResultQuestion,
  type RunningTest,
  type TestConfig,
  type TestDocument,
  type TestResult,
  type TestStatus,
  type TestSummary,
} from '../services/testService';

const CARD = 'bg-white border border-slate-200 rounded-2xl';
const INPUT = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900';
const BUTTON = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
const PRIMARY = `${BUTTON} bg-blue-600 text-white hover:bg-blue-700`;
const SECONDARY = `${BUTTON} border border-slate-300 text-slate-700 hover:bg-slate-50`;
const POLL_MS = 3000;

function statusText(s: TestSummary): { label: string; className: string } {
  if (s.voided) return { label: 'Qayta topshirishga ruxsat berilgan', className: 'text-slate-500' };
  const map: Record<TestStatus, { label: string; className: string }> = {
    in_progress: { label: 'Davom etmoqda', className: 'text-blue-700' },
    grading: { label: 'AI tekshirmoqda', className: 'text-blue-700' },
    needs_review: { label: 'HR tekshiruvida', className: 'text-amber-700' },
    completed: s.passed ? { label: "O'tdi", className: 'text-emerald-700' } : { label: "O'tmadi", className: 'text-rose-700' },
    cancelled_cheat: { label: 'Qoidabuzarlik sababli bekor qilindi', className: 'text-rose-700' },
  };
  return map[s.status];
}

const mmss = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

// ---- Results, shared by the employee and HR ---------------------------------------------

function QuestionResult({ q, index }: { q: ResultQuestion; index: number }) {
  return (
    <li className="px-5 py-4 space-y-1.5 text-sm">
      <div className="flex items-start justify-between gap-3">
        <p className="font-medium text-slate-900 break-words min-w-0">{index + 1}. {q.text}</p>
        <span className="font-bold tabular-nums text-slate-700 whitespace-nowrap">{q.score ?? '—'}/{q.maxScore}</span>
      </div>
      {q.type === 'closed' ? (
        <p className={q.isCorrect ? 'text-emerald-700' : 'text-rose-700'}>
          {q.isCorrect ? "To'g'ri" : "Noto'g'ri"}: {q.selectedText ?? 'javob berilmagan'}
        </p>
      ) : (
        <div className="rounded-lg border-l-4 border-slate-400 bg-slate-50 px-3 py-2">
          <span className="text-xs font-bold uppercase tracking-wide text-slate-700">Xodim javobi</span>
          <p className="text-slate-800 whitespace-pre-wrap break-words">{q.answerText?.trim() || 'Javob berilmagan'}</p>
        </div>
      )}
      {q.evaluation?.explanation && (
        <div className="rounded-lg border-l-4 border-blue-500 bg-blue-50 px-3 py-2">
          <span className="text-xs font-bold uppercase tracking-wide text-blue-800">AI xulosasi</span>
          <p className="text-slate-800 break-words">{q.evaluation.explanation}</p>
        </div>
      )}
      {!!q.evaluation?.strengths?.length && (
        <div className="rounded-lg border-l-4 border-emerald-500 bg-emerald-50 px-3 py-2">
          <span className="text-xs font-bold uppercase tracking-wide text-emerald-800">Kuchli tomonlari</span>
          <p className="text-slate-800 break-words">{q.evaluation.strengths.join('; ')}</p>
        </div>
      )}
      {!!q.evaluation?.weaknesses?.length && (
        <div className="rounded-lg border-l-4 border-amber-500 bg-amber-50 px-3 py-2">
          <span className="text-xs font-bold uppercase tracking-wide text-amber-800">Kamchiliklar</span>
          <p className="text-slate-800 break-words">{q.evaluation.weaknesses.join('; ')}</p>
        </div>
      )}
      {q.gradedByHr && <p className="text-xs text-slate-500">HR baholagan</p>}
      {q.correctText && <p className="text-xs text-slate-500 break-words">To&apos;g&apos;ri javob: {q.correctText}</p>}
      {q.sampleAnswer && <p className="text-xs text-slate-500 break-words">Namunaviy javob: {q.sampleAnswer}</p>}
    </li>
  );
}

function ResultSummary({ r }: { r: TestSummary }) {
  const st = statusText(r);
  return (
    <section className={`${CARD} p-5 flex flex-wrap items-center justify-between gap-4`}>
      <div>
        <p className={`text-lg font-bold ${st.className}`}>{st.label}</p>
        <p className="text-sm text-slate-600">
          O&apos;tish bali: {r.passingScore}%{r.timedOut ? ' · Vaqt tugagani uchun avtomatik yakunlandi' : ''}
          {r.warnings > 0 ? ` · Ogohlantirishlar: ${r.warnings}` : ''}
        </p>
        {r.pointsAwarded ? <p className="text-sm font-semibold text-emerald-700">Reytingga +{r.pointsAwarded} ball yozildi</p> : null}
      </div>
      {r.percentage !== null && <p className="text-3xl font-bold tabular-nums text-slate-900">{r.percentage}%</p>}
    </section>
  );
}

// ---- Employee: taking the test -----------------------------------------------------------

function RunningTestView({ initial, onDone }: { initial: RunningTest; onDone: (id: number) => void }) {
  const [answers, setAnswers] = useState(() => new Map(initial.questions.map((q) => [q.id, { selectedOption: q.selectedOption, answerText: q.answerText }])));
  const [remaining, setRemaining] = useState(initial.remainingSeconds);
  const [warnings, setWarnings] = useState(initial.warnings);
  const [warningOpen, setWarningOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dirtyText = useRef(new Map<number, string>());
  const finished = useRef(false);
  const lastEvent = useRef(0);
  const id = initial.id;

  const saveText = useCallback(
    (questionId: number, answerText: string) =>
      testApi
        .saveAnswer(id, questionId, { answerText })
        .then(() => {
          if (dirtyText.current.get(questionId) === answerText) dirtyText.current.delete(questionId);
          setSaveError(null);
        })
        .catch((err) => setSaveError(errorMessage(err))),
    [id]
  );

  const finish = useCallback(async () => {
    if (finished.current) return;
    finished.current = true;
    setBusy(true);
    timers.current.forEach(clearTimeout);
    await Promise.all([...dirtyText.current].map(([q, text]) => saveText(q, text)));
    await testApi.submit(id).catch(() => undefined);
    onDone(id);
  }, [id, onDone, saveText]);

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      const left = Math.max(0, initial.remainingSeconds - Math.floor((Date.now() - started) / 1000));
      setRemaining(left);
      if (left === 0) void finish();
    }, 1000);
    return () => clearInterval(timer);
  }, [initial.remainingSeconds, finish]);

  useEffect(() => {
    const report = (eventType: string) => {
      const now = Date.now();
      if (finished.current || now - lastEvent.current < 2000) return;
      lastEvent.current = now;
      testApi
        .event(id, eventType)
        .then((r) => {
          setWarnings(r.warnings);
          setWarningOpen(true);
          if (r.terminated) {
            finished.current = true;
            onDone(id);
          }
        })
        .catch(() => undefined);
    };
    const onVisibility = () => document.hidden && report('tab_hidden');
    const onBlur = () => report('window_blur');
    const block = (eventType: string) => (e: Event) => {
      e.preventDefault();
      report(eventType);
    };
    const onCopy = block('copy');
    const onPaste = block('paste');
    const onMenu = block('context_menu');
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('copy', onCopy);
    document.addEventListener('paste', onPaste);
    document.addEventListener('contextmenu', onMenu);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('contextmenu', onMenu);
    };
  }, [id, onDone]);

  const answered = initial.questions.filter((q) => {
    const a = answers.get(q.id);
    return q.type === 'closed' ? a?.selectedOption != null : !!a?.answerText.trim();
  }).length;

  return (
    <div className="space-y-4 select-none">
      <div className={`${CARD} sticky top-2 z-10 p-4 flex flex-wrap items-center justify-between gap-3`}>
        <p className="text-sm font-semibold text-slate-700 tabular-nums">Javob berildi: {answered}/{initial.questions.length}</p>
        <p className="text-sm text-slate-600 tabular-nums">Ogohlantirish: {warnings}/{initial.maxWarnings}</p>
        <p className={`inline-flex items-center gap-1.5 font-bold tabular-nums ${remaining < 300 ? 'text-rose-700' : 'text-slate-900'}`} role="timer">
          <Clock className="w-4 h-4" /> {mmss(remaining)}
        </p>
      </div>

      {warningOpen && (
        // Over the page wherever the employee has scrolled; the test goes on once it is closed.
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="alertdialog" aria-modal="true" aria-labelledby="cheat-title" aria-describedby="cheat-text">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-100">
              <AlertTriangle className="h-6 w-6 text-rose-700" />
            </div>
            <h2 id="cheat-title" className="text-lg font-bold text-slate-900">
              Qoidabuzarlik qayd etildi ({warnings}/{initial.maxWarnings})
            </h2>
            <p id="cheat-text" className="text-sm text-slate-700">
              Test vaqtida boshqa oynaga o&apos;tish, nusxalash yoki joylashtirish mumkin emas.{' '}
              {initial.maxWarnings - warnings > 0 ? (
                <>
                  Yana <strong>{initial.maxWarnings - warnings}</strong> marta takrorlansa, test bekor qilinadi va ball berilmaydi.
                </>
              ) : (
                'Test bekor qilindi.'
              )}{' '}
              Vaqt to&apos;xtamaydi.
            </p>
            <button
              type="button"
              autoFocus
              onClick={() => setWarningOpen(false)}
              className="w-full inline-flex items-center justify-center rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              Tushundim, testni davom ettirish
            </button>
          </div>
        </div>
      )}
      {saveError && <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">Javob saqlanmadi: {saveError}</div>}

      <ol className="space-y-4">
        {initial.questions.map((q, i) => {
          const a = answers.get(q.id)!;
          return (
            <li key={q.id} className={`${CARD} p-5 space-y-3`}>
              <p className="font-medium text-slate-900 break-words">{i + 1}. {q.text}</p>
              {q.type === 'closed' ? (
                <div className="space-y-2" role="radiogroup" aria-label={`${i + 1}-savol`}>
                  {q.options.map((o) => (
                    <label key={o.id} className={`flex items-start gap-2.5 rounded-lg border p-3 text-sm cursor-pointer ${a.selectedOption === o.id ? 'border-blue-600 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                      <input
                        type="radio"
                        name={`q${q.id}`}
                        className="mt-0.5"
                        checked={a.selectedOption === o.id}
                        onChange={() => {
                          setAnswers((m) => new Map(m).set(q.id, { ...a, selectedOption: o.id }));
                          testApi.saveAnswer(id, q.id, { selectedOption: o.id }).then(() => setSaveError(null)).catch((err) => setSaveError(errorMessage(err)));
                        }}
                      />
                      <span className="break-words min-w-0">{o.text}</span>
                    </label>
                  ))}
                </div>
              ) : (
                <textarea
                  aria-label={`${i + 1}-savolga javob`}
                  rows={5}
                  maxLength={5000}
                  value={a.answerText}
                  className={`${INPUT} select-text`}
                  onChange={(e) => {
                    const text = e.target.value;
                    setAnswers((m) => new Map(m).set(q.id, { ...a, answerText: text }));
                    dirtyText.current.set(q.id, text);
                    clearTimeout(timers.current.get(q.id));
                    timers.current.set(q.id, setTimeout(() => void saveText(q.id, text), 800));
                  }}
                />
              )}
            </li>
          );
        })}
      </ol>

      {confirming ? (
        <div className={`${CARD} p-5 space-y-3`}>
          <p className="text-sm text-slate-800">
            Testni yakunlaysizmi? {answered < initial.questions.length && `${initial.questions.length - answered} ta savolga javob berilmagan. `}Keyin javoblarni o&apos;zgartirib bo&apos;lmaydi.
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void finish()} className={PRIMARY}>Ha, yakunlash</button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={SECONDARY}>Davom etish</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className={PRIMARY}>Testni yakunlash</button>
      )}
    </div>
  );
}

export const TestCabinetView: React.FC<{ onNotify: (msg: string) => void }> = ({ onNotify }) => {
  const [mine, setMine] = useState<MyTests | null>(null);
  const [running, setRunning] = useState<RunningTest | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const m = await testApi.me();
      setMine(m);
      setError(null);
      if (m.runningId) setRunning((await testApi.session(m.runningId)) as RunningTest);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const openResult = useCallback(async (id: number) => {
    setRunning(null);
    setResult((await testApi.session(id)) as TestResult);
    setMine(await testApi.me());
  }, []);

  useEffect(() => {
    if (result?.status !== 'grading') return;
    const t = setTimeout(() => void openResult(result.id).catch(() => undefined), POLL_MS);
    return () => clearTimeout(t);
  }, [result, openResult]);

  if (error) return <div className={`${CARD} p-6 text-sm text-rose-700`} role="alert">{error}</div>;
  if (running) return <RunningTestView initial={running} onDone={(id) => void openResult(id)} />;
  if (!mine) return <div className={`${CARD} p-6 text-sm text-slate-500`}>Yuklanmoqda...</div>;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900">Bilim testi</h1>
        <p className="text-sm text-slate-600">Ichki reglamentlar bo&apos;yicha oylik test. O&apos;tgan xodimga reytingda avtomatik ball yoziladi.</p>
      </header>

      {result ? (
        <>
          <button type="button" onClick={() => setResult(null)} className={SECONDARY}>Orqaga</button>
          <ResultSummary r={result} />
          {result.status === 'grading' && <p className={`${CARD} p-5 text-sm text-slate-600`}>Yozma javoblaringiz tekshirilmoqda. Sahifani yopsangiz ham natija xabarnoma bilan keladi.</p>}
          {result.status === 'needs_review' && <p className={`${CARD} p-5 text-sm text-slate-600`}>Yozma javoblaringizni HR tekshiradi. Natija xabarnoma bilan keladi.</p>}
          {result.questions.length > 0 && (
            <ul className={`${CARD} divide-y divide-slate-100`}>
              {result.questions.map((q, i) => <QuestionResult key={q.id} q={q} index={i} />)}
            </ul>
          )}
        </>
      ) : (
        <>
          <section className={`${CARD} p-5 space-y-3`}>
            <dl className="grid gap-3 grid-cols-2 sm:grid-cols-4 text-sm">
              <div><dt className="text-xs text-slate-500">Vaqt</dt><dd className="font-bold text-slate-900">{mine.config.durationMinutes} daqiqa</dd></div>
              <div><dt className="text-xs text-slate-500">Test savollari</dt><dd className="font-bold text-slate-900">{mine.config.closedCount}</dd></div>
              <div><dt className="text-xs text-slate-500">Yozma savollar</dt><dd className="font-bold text-slate-900">{mine.config.openCount}</dd></div>
              <div><dt className="text-xs text-slate-500">O&apos;tish bali</dt><dd className="font-bold text-slate-900">{mine.config.passingScore}%</dd></div>
            </dl>
            <ul className="list-disc pl-5 text-sm text-slate-600 space-y-1">
              <li>Boshqa oynaga o&apos;tish, nusxalash va qo&apos;yish qayd etiladi. 3-ogohlantirishda test bekor qilinadi.</li>
              <li>Javoblar avtomatik saqlanadi. Vaqt tugaganda test o&apos;zi yakunlanadi.</li>
              <li>Yozma javoblaringiz baholash uchun Google Gemini xizmatiga yuboriladi. Ismingiz yuborilmaydi.</li>
            </ul>
            {mine.blocked ? (
              <p className="text-sm font-medium text-amber-700">{mine.blocked}</p>
            ) : (
              <button
                type="button"
                disabled={busy}
                className={PRIMARY}
                onClick={() => {
                  setBusy(true);
                  testApi.start().then(setRunning).catch((err) => onNotify(errorMessage(err))).finally(() => setBusy(false));
                }}
              >
                Testni boshlash
              </button>
            )}
          </section>
          {mine.history.length > 0 && (
            <section className={CARD}>
              <h2 className="px-5 pt-5 pb-3 font-bold text-slate-900">Natijalarim</h2>
              <ul className="divide-y divide-slate-100">
                {mine.history.map((h) => (
                  <li key={h.id}>
                    <button type="button" onClick={() => void openResult(h.id)} className="w-full flex items-center justify-between gap-3 px-5 py-3 text-left text-sm hover:bg-slate-50 cursor-pointer">
                      <span>
                        <span className="tabular-nums text-slate-900">{new Date(h.startedAt).toLocaleDateString('uz-UZ')}</span>
                        <span className={`ml-2 ${statusText(h).className}`}>{statusText(h).label}</span>
                      </span>
                      <span className="font-bold tabular-nums text-slate-900">{h.percentage !== null ? `${h.percentage}%` : '—'}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
};

// ---- HR: question bank -------------------------------------------------------------------

function ConfigForm({ dept, bank, onSave }: { dept: AdminDepartment; bank: { closed: number; open: number }; onSave: (c: TestConfig) => Promise<void> }) {
  const [c, setC] = useState<TestConfig>(dept);
  useEffect(() => setC(dept), [dept]);
  const field = (key: keyof TestConfig, label: string, min: number, max: number) => (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input type="number" required min={min} max={max} value={c[key]} onChange={(e) => setC({ ...c, [key]: Number(e.target.value) })} className={`${INPUT} mt-1`} />
    </label>
  );
  return (
    <form
      className={`${CARD} p-5 space-y-3`}
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ durationMinutes: c.durationMinutes, closedCount: c.closedCount, openCount: c.openCount, passingScore: c.passingScore });
      }}
    >
      <h2 className="font-bold text-slate-900">Test sozlamalari</h2>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {field('durationMinutes', 'Vaqt (daqiqa)', 5, 180)}
        {field('closedCount', 'Test savollari', 0, 100)}
        {field('openCount', 'Yozma savollar', 0, 20)}
        {field('passingScore', "O'tish bali (%)", 1, 100)}
      </div>
      <p className="text-xs text-slate-500">
        Tasdiqlangan: {dept.approvedClosed} ta test, {dept.approvedOpen} ta yozma savol. AI har bir bo&apos;lim uchun {bank.closed + bank.open} tagacha savol
        tuzadi ({bank.closed} test, {bank.open} yozma); har bir xodimga ulardan tasodifiy, avval tushmaganlari birinchi beriladi.
        {(dept.approvedClosed < c.closedCount || dept.approvedOpen < c.openCount) && ' Xodimlar test boshlashi uchun savollar yetarli emas.'}
      </p>
      <button type="submit" className={PRIMARY}>Saqlash</button>
    </form>
  );
}

/** Groups questions by source and "generate" run, newest run first. */
function batches(list: BankQuestion[]) {
  const groups = new Map<string, { key: string; label: string; at: string; items: BankQuestion[] }>();
  for (const q of list) {
    const key = `${q.origin}|${q.documentId ?? ''}|${q.batchAt}`;
    let g = groups.get(key);
    if (!g) {
      const label =
        q.origin === 'document' ? `Reglament: ${q.documentName ?? "o'chirilgan hujjat"}` : q.origin === 'math' ? 'Matematik savollar' : 'Umumiy kasbiy savollar';
      g = { key, label, at: q.batchAt, items: [] };
      groups.set(key, g);
    }
    g.items.push(q);
  }
  return [...groups.values()].sort((a, b) => b.at.localeCompare(a.at));
}

/** What the employee did during the test, in plain words. */
const EVENT_LABEL: Record<string, string> = {
  window_blur: 'Test oynasidan chiqdi (boshqa oyna yoki dasturga o\'tdi)',
  tab_hidden: 'Test sahifasini yopdi yoki boshqa sahifaga o\'tdi',
  copy: 'Matnni nusxalashga urindi',
  paste: 'Matn joylashtirishga urindi',
  context_menu: 'Sichqonchaning o\'ng tugmasini bosdi',
};

function BankQuestionRow({ q, actions }: { q: BankQuestion; actions: React.ReactNode }) {
  return (
    <li className="px-5 py-4 flex flex-wrap items-start justify-between gap-3 text-sm">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-slate-900 break-words">{q.text}</p>
        {q.type === 'closed' ? (
          <ul className="space-y-0.5">
            {q.options.map((o) => (
              <li key={o.id} className={`break-words ${o.correct ? 'font-semibold text-emerald-700' : 'text-slate-600'}`}>{o.correct ? '✓ ' : ''}{o.text}</li>
            ))}
          </ul>
        ) : (
          <>
            <p className="text-slate-600 break-words">Mezon: {q.criteria}</p>
            <p className="text-slate-600 break-words">Namunaviy javob: {q.sampleAnswer}</p>
          </>
        )}
      </div>
      <div className="flex gap-2">{actions}</div>
    </li>
  );
}

function BankTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof testApi.admin>> | null>(null);
  const [deptId, setDeptId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<BankQuestion[]>([]);
  const [approved, setApproved] = useState<BankQuestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const d = await testApi.admin();
      setData(d);
      setError(null);
      setDeptId((cur) => cur ?? d.departments[0]?.id ?? null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  const loadQuestions = useCallback(async () => {
    if (deptId === null) return;
    const [a, b] = await Promise.all([testApi.questions(deptId, 'draft'), testApi.questions(deptId, 'approved')]);
    setDrafts(a);
    setApproved(b);
  }, [deptId]);

  useEffect(() => void load(), [load]);
  useEffect(() => void loadQuestions().catch((err) => setError(errorMessage(err))), [loadQuestions]);

  const docs = data?.documents.filter((d) => d.departmentId === deptId) ?? [];
  const generating = docs.some((d) => d.generationStatus === 'running');
  const wasGenerating = useRef(false);
  useEffect(() => {
    if (wasGenerating.current && !generating) void loadQuestions();
    wasGenerating.current = generating;
    if (!generating) return;
    // The bank fills batch by batch: show the new drafts as they come.
    const t = setTimeout(() => {
      void load();
      void loadQuestions().catch(() => undefined);
    }, POLL_MS);
    return () => clearTimeout(t);
  }, [generating, data, load, loadQuestions]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      onNotify(done);
      await Promise.all([load(), loadQuestions()]);
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };

  if (error && !data) return <div className={`${CARD} p-6 text-sm text-rose-700`} role="alert">{error}</div>;
  if (!data) return <div className={`${CARD} p-6 text-sm text-slate-500`}>Yuklanmoqda...</div>;
  if (!data.departments.length) return <div className={`${CARD} p-6 text-sm text-slate-500`}>Avval bo&apos;lim yarating.</div>;
  const dept = data.departments.find((d) => d.id === deptId) ?? data.departments[0];

  return (
    <div className="space-y-6">
      {!data.aiConfigured && (
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Sun&apos;iy intellekt xizmati ulanmagan: savol tuzib bo&apos;lmaydi, yozma javoblar esa HR tekshiruviga tushadi. Tizim administratoriga murojaat qiling.
        </div>
      )}
      <label className="block text-sm font-medium text-slate-700 max-w-sm">
        Bo&apos;lim
        <select value={dept.id} onChange={(e) => setDeptId(Number(e.target.value))} className={`${INPUT} mt-1`}>
          {data.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>

      <ConfigForm dept={dept} bank={data.bank} onSave={(c) => run(() => testApi.saveConfig(dept.id, c), 'Sozlamalar saqlandi')} />

      <section className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3">
          <div>
            <h2 className="font-bold text-slate-900">Reglament hujjatlari</h2>
            <p className="text-xs text-slate-500">PDF, DOCX yoki TXT. Savol tuzishda hujjat matni Google Gemini xizmatiga yuboriladi.</p>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.txt"
            className="hidden"
            aria-label="Hujjat fayli"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (!/\.(pdf|docx|txt)$/i.test(file.name)) return onNotify('Faqat PDF, DOCX yoki TXT fayl.');
              const tooBig = file.size > MAX_UPLOAD_MB * 1024 * 1024 ? `Fayl hajmi ${MAX_UPLOAD_MB} MB dan oshmasligi kerak.` : null;
              if (tooBig) return onNotify(tooBig);
              void run(() => testApi.uploadDocument(dept.id, file), 'Hujjat yuklandi');
            }}
          />
          <button type="button" onClick={() => fileRef.current?.click()} className={SECONDARY}><FileUp className="w-4 h-4" /> Hujjat yuklash</button>
        </div>
        {docs.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-slate-500">Bu bo&apos;lim uchun hujjat yo&apos;q.</p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 break-words">{d.filename}</p>
                  <p className="text-xs text-slate-500">
                    {d.chars.toLocaleString('uz-UZ')} belgi
                    {d.truncated && " · Uzun hujjat: AI faqat boshidagi 60 000 belgini o'qiydi"}
                    {d.generationStatus === 'running' && ` · Savollar tuzilmoqda (hozircha ${drafts.length + approved.length} ta), bir necha daqiqa olishi mumkin...`}
                    {d.generationStatus === 'done' && ' · Savollar tuzilgan'}
                  </p>
                  {d.generationError && <p className="text-xs text-rose-700 break-words">{d.generationError}</p>}
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={!data.aiConfigured || d.generationStatus === 'running'} onClick={() => void run(() => testApi.generate(d.id), 'Savol tuzish boshlandi')} className={PRIMARY}>
                    <Sparkles className="w-4 h-4" /> Savol tuzish
                  </button>
                  <button type="button" aria-label={`${d.filename} ni o'chirish`} onClick={() => {
                    if (!window.confirm(`"${d.filename}" o'chirilsinmi?`)) return;
                    const withQuestions = window.confirm(
                      "Shu hujjatdan tuzilgan savollar ham olib tashlansinmi?\n\nOK — ha, savollari ham (yangi reglament yuklayotgan bo'lsangiz).\nBekor qilish — yo'q, savollar qolsin."
                    );
                    void run(() => testApi.deleteDocument(d.id, withQuestions), withQuestions ? "Hujjat va uning savollari olib tashlandi" : "Hujjat o'chirildi, savollari qoldi");
                  }} className={SECONDARY}><Trash2 className="w-4 h-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {drafts.length > 0 && (
        <section className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5 pb-3">
            <div>
              <h2 className="font-bold text-slate-900">Tasdiqlash kutilmoqda ({drafts.length})</h2>
              <p className="text-xs text-slate-500">AI xato qilishi mumkin. Xodimlarga faqat siz tasdiqlagan savollar tushadi.</p>
            </div>
            <button type="button" onClick={() => void run(() => testApi.approveDrafts(dept.id), 'Savollar tasdiqlandi')} className={PRIMARY}><Check className="w-4 h-4" /> Hammasini tasdiqlash</button>
          </div>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {drafts.map((q) => (
              <BankQuestionRow
                key={q.id}
                q={q}
                actions={
                  <>
                    <button type="button" aria-label="Tasdiqlash" onClick={() => void run(() => testApi.setQuestion(q.id, 'approved'), 'Tasdiqlandi')} className={SECONDARY}><Check className="w-4 h-4" /></button>
                    <button type="button" aria-label="Rad etish" onClick={() => void run(() => testApi.setQuestion(q.id, 'rejected'), 'Rad etildi')} className={SECONDARY}><X className="w-4 h-4" /></button>
                  </>
                }
              />
            ))}
          </ul>
        </section>
      )}

      {approved.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-bold text-slate-900">Tasdiqlangan savollar: jami {approved.length}</h2>
          {/* Every "generate" run (and each source) is its own group, newest first. */}
          {batches(approved).map((g) => (
            <details key={g.key} className={CARD}>
              <summary className="px-5 py-4 cursor-pointer">
                <span className="font-bold text-slate-900">Tasdiqlangan savollar ({g.items.length})</span>
                <span className="block sm:inline sm:ml-2 text-xs text-slate-500">
                  {g.label} · {new Date(g.at).toLocaleString('uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  {' · '}
                  {g.items.filter((q) => q.type === 'closed').length} test, {g.items.filter((q) => q.type === 'open').length} yozma
                </span>
              </summary>
              <ul className="divide-y divide-slate-100 border-t border-slate-100">
                {g.items.map((q) => (
                  <BankQuestionRow
                    key={q.id}
                    q={q}
                    actions={<button type="button" onClick={() => void run(() => testApi.setQuestion(q.id, 'rejected'), 'Savol olib tashlandi')} className={SECONDARY}>Olib tashlash</button>}
                  />
                ))}
              </ul>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}

// ---- Results for HR, the director and managers --------------------------------------------

function ResultDetail({ id, canManage, onChanged, onNotify, onClose }: { id: number; canManage: boolean; onChanged: () => void; onNotify: (m: string) => void; onClose: () => void }) {
  const [r, setR] = useState<TestResult | null>(null);
  const [scores, setScores] = useState<Record<number, string>>({});
  const load = useCallback(() => testApi.result(id).then(setR).catch((err) => onNotify(errorMessage(err))), [id, onNotify]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (r?.status !== 'grading') return;
    const t = setTimeout(() => void load(), POLL_MS);
    return () => clearTimeout(t);
  }, [r, load]);
  if (!r) return <div className={`${CARD} p-6 text-sm text-slate-500`}>Yuklanmoqda...</div>;

  const act = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      onNotify(done);
      await load();
      onChanged();
    } catch (err) {
      onNotify(errorMessage(err));
    }
  };
  const ungraded = r.questions.filter((q) => q.score === null);
  const canVoid = canManage && !r.voided && !r.passed && (r.status === 'completed' || r.status === 'cancelled_cheat');

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">{r.employeeName}</h2>
        <button type="button" onClick={onClose} className={SECONDARY}>Yopish</button>
      </div>
      <ResultSummary r={r} />

      {canManage && r.status === 'needs_review' && (
        <div className={`${CARD} p-5 space-y-3`}>
          <p className="text-sm text-slate-700">AI bu javoblarni baholay olmadi. 0–5 ball qo&apos;ying yoki AI bilan qayta urinib ko&apos;ring.</p>
          {ungraded.map((q) => (
            <div key={q.id} className="space-y-1 text-sm">
              <p className="font-medium text-slate-900 break-words">{q.text}</p>
              <p className="text-slate-600 whitespace-pre-wrap break-words">{q.answerText}</p>
              {q.sampleAnswer && <p className="text-xs text-slate-500 break-words">Namunaviy javob: {q.sampleAnswer}</p>}
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
                Ball
                <input type="number" min={0} max={5} value={scores[q.id] ?? ''} onChange={(e) => setScores({ ...scores, [q.id]: e.target.value })} className={`${INPUT} w-20`} />
              </label>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={ungraded.some((q) => scores[q.id] === undefined || scores[q.id] === '')}
              onClick={() => void act(() => testApi.grade(id, ungraded.map((q) => ({ questionId: q.id, score: Number(scores[q.id]) }))), 'Baholandi')}
              className={PRIMARY}
            >
              Baholarni saqlash
            </button>
            <button type="button" onClick={() => void act(() => testApi.retryAi(id), 'AI qayta tekshirmoqda')} className={SECONDARY}><RefreshCw className="w-4 h-4" /> AI bilan qayta urinish</button>
          </div>
        </div>
      )}

      {canVoid && <button type="button" onClick={() => void act(() => testApi.voidResult(id), 'Qayta topshirishga ruxsat berildi')} className={SECONDARY}>Qayta topshirishga ruxsat berish</button>}

      {r.events.length > 0 && (
        <div className={`${CARD} p-5 text-sm`}>
          <h3 className="font-bold text-slate-900 mb-2">Qoidabuzarlik hodisalari</h3>
          <ul className="space-y-1 text-slate-600">
            {r.events.map((e, i) => <li key={i} className="tabular-nums">{new Date(e.createdAt).toLocaleTimeString('uz-UZ')} · {EVENT_LABEL[e.eventType] ?? 'Boshqa qoidabuzarlik'}</li>)}
          </ul>
        </div>
      )}
      {r.questions.length > 0 && (
        <ul className={`${CARD} divide-y divide-slate-100`}>
          {r.questions.map((q, i) => <QuestionResult key={q.id} q={q} index={i} />)}
        </ul>
      )}
    </section>
  );
}

function ResultsTab({ canManage, onNotify }: { canManage: boolean; onNotify: (m: string) => void }) {
  const [rows, setRows] = useState<TestSummary[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => testApi.results().then(setRows).catch((err) => setError(errorMessage(err))), []);
  useEffect(() => void load(), [load]);
  if (error) return <div className={`${CARD} p-6 text-sm text-rose-700`} role="alert">{error}</div>;
  if (!rows) return <div className={`${CARD} p-6 text-sm text-slate-500`}>Yuklanmoqda...</div>;
  if (openId !== null) return <ResultDetail id={openId} canManage={canManage} onChanged={() => void load()} onNotify={onNotify} onClose={() => setOpenId(null)} />;
  return (
    <div className="space-y-4">
    <section className={`${CARD} overflow-hidden`}>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
              <th className="py-3 px-5">Xodim</th>
              <th className="py-3 px-4">Sana</th>
              <th className="py-3 px-4">Holat</th>
              <th className="py-3 px-4 text-right">Natija</th>
              <th className="py-3 px-5 text-right">Ball</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50/70">
                <td className="py-3 px-5">
                  <button type="button" onClick={() => setOpenId(r.id)} className="font-semibold text-blue-600 hover:underline text-left cursor-pointer">{r.employeeName}</button>
                  <p className="text-xs text-slate-500">{r.departmentName ?? '—'}</p>
                </td>
                <td className="py-3 px-4 tabular-nums text-slate-600 whitespace-nowrap">{new Date(r.startedAt).toLocaleDateString('uz-UZ')}</td>
                <td className={`py-3 px-4 ${statusText(r).className}`}>{statusText(r).label}</td>
                <td className="py-3 px-4 text-right font-bold tabular-nums text-slate-900">{r.percentage !== null ? `${r.percentage}%` : '—'}</td>
                <td className="py-3 px-5 text-right tabular-nums text-emerald-700">{r.pointsAwarded ? `+${r.pointsAwarded}` : '—'}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-8 px-5 text-center text-slate-500">Hali natijalar yo&apos;q.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
    </div>
  );
}

export const TestAdminView: React.FC<{ canManage: boolean; onNotify: (msg: string) => void }> = ({ canManage, onNotify }) => {
  const [tab, setTab] = useState<'results' | 'bank'>(canManage ? 'bank' : 'results');
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold text-slate-900">Bilim testi</h1>
        <p className="text-sm text-slate-600">Reglamentdan AI tuzgan testlar. O&apos;tgan xodimga reytingda avtomatik +10 ball yoziladi, oyiga bir marta.</p>
      </header>
      {canManage && (
        <div className="flex gap-2" role="tablist">
          {([['bank', 'Savollar bazasi'], ['results', 'Natijalar']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={tab === id ? PRIMARY : SECONDARY}>{label}</button>
          ))}
        </div>
      )}
      {tab === 'bank' ? <BankTab onNotify={onNotify} /> : <ResultsTab canManage={canManage} onNotify={onNotify} />}
    </div>
  );
};
