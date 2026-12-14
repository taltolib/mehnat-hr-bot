import React, { useState } from 'react';
import { Award, Eye, EyeOff, FileCheck2, KeyRound, LogIn, ShieldCheck, Users } from 'lucide-react';
import { errorMessage } from '../lib/api';
import { authApi } from '../services/hrService';
import type { Me } from '../types/api';
import { BrandLogo, CorporateHeroIllustration } from './VisualAssets';

const inputCls =
  'w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white';

const PasswordInput: React.FC<{
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  minLength?: number;
}> = ({ id, value, onChange, autoComplete, minLength }) => {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        required
        minLength={minLength}
        maxLength={128}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} pr-10`}
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Parolni yashirish' : "Parolni ko'rsatish"}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 cursor-pointer"
      >
        {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
};

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen bg-[#F5F8F6] flex flex-col">
    <header className="bg-white border-b border-slate-200 px-6 lg:px-12 py-4">
      <BrandLogo subtitle="Korporativ HR tizimi" tone="onLight" />
    </header>
    <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-12 py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
      <section className="hidden lg:flex lg:col-span-7 flex-col gap-6">
        <div className="space-y-3">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 leading-tight">
            Mehnat HR Portal
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            Xodimlar ma&apos;lumotlari, hujjatlar, diplom va sertifikatlar, baholash natijalari hamda
            ta&apos;til arizalari yagona himoyalangan tizimda.
          </p>
        </div>
        <div className="h-56 rounded-2xl overflow-hidden border border-slate-200 bg-white">
          <CorporateHeroIllustration />
        </div>
        <ul className="grid grid-cols-2 gap-3 text-sm text-slate-700">
          <li className="flex items-center gap-2"><Users className="w-4 h-4 text-blue-600" /> Xodimlar reestri</li>
          <li className="flex items-center gap-2"><FileCheck2 className="w-4 h-4 text-blue-600" /> Hujjatlar nazorati</li>
          <li className="flex items-center gap-2"><Award className="w-4 h-4 text-blue-600" /> Sertifikatlar va baholash</li>
          <li className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-blue-600" /> Rollar asosida kirish</li>
        </ul>
      </section>
      <section className="lg:col-span-5 w-full max-w-md mx-auto">{children}</section>
    </main>
  </div>
);

export const LoginPage: React.FC<{ onLoggedIn: (me: Me) => void; notice?: string | null }> = ({ onLoggedIn, notice }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      onLoggedIn(await authApi.login(username.trim(), password));
    } catch (err) {
      setError(errorMessage(err));
      setPassword('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Shell>
      <form onSubmit={submit} className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
        <img
          src="/brand/21-asr-logo.png"
          alt="21-ASR Raqamli xizmatlar markazi"
          width={522}
          height={290}
          className="mx-auto w-48 sm:w-56 h-auto"
        />
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-slate-900">Tizimga kirish</h2>
          <p className="text-sm text-slate-500">Login va parolni HR bo&apos;limi beradi.</p>
        </div>
        {notice && !error && (
          <div className="p-3 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg">{notice}</div>
        )}
        {error && (
          <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="username" className="block text-xs font-medium text-slate-700">Login</label>
          <input
            id="username"
            required
            autoFocus
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={64}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className={inputCls}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="password" className="block text-xs font-medium text-slate-700">Parol</label>
          <PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-60"
        >
          <LogIn className="w-4 h-4" />
          {loading ? 'Tekshirilmoqda...' : 'Kirish'}
        </button>
        <p className="text-xs text-slate-500">Parolingizni unutgan bo&apos;lsangiz, HR bo&apos;limiga murojaat qiling.</p>
      </form>
    </Shell>
  );
};

export const ChangePasswordPage: React.FC<{
  me: Me;
  onChanged: (me: Me) => void;
  onLogout: () => void;
}> = ({ me, onChanged, onLogout }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== repeat) {
      setError('Yangi parollar bir xil emas.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      onChanged(await authApi.changePassword(current, next));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Shell>
      <form onSubmit={submit} className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="space-y-1">
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-blue-600" /> Yangi parol o&apos;rnating
          </h2>
          <p className="text-sm text-slate-500">
            <strong>{me.username}</strong>, xavfsizlik uchun HR bergan vaqtinchalik parolni o&apos;zingizning
            parolingizga almashtiring.
          </p>
        </div>
        {error && (
          <div role="alert" className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">{error}</div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="cur" className="block text-xs font-medium text-slate-700">Joriy (vaqtinchalik) parol</label>
          <PasswordInput id="cur" value={current} onChange={setCurrent} autoComplete="current-password" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="new" className="block text-xs font-medium text-slate-700">Yangi parol</label>
          <PasswordInput id="new" value={next} onChange={setNext} autoComplete="new-password" minLength={8} />
          <p className="text-[11px] text-slate-500">Kamida 8 belgi, kamida bitta harf va bitta raqam.</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="rep" className="block text-xs font-medium text-slate-700">Yangi parolni takrorlang</label>
          <PasswordInput id="rep" value={repeat} onChange={setRepeat} autoComplete="new-password" minLength={8} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={onLogout} className="text-sm text-slate-600 hover:text-slate-900 cursor-pointer">
            Chiqish
          </button>
          <button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Saqlanmoqda...' : 'Parolni saqlash'}
          </button>
        </div>
      </form>
    </Shell>
  );
};
