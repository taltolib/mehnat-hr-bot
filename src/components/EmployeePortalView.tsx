import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileText,
  GraduationCap,
  Plus,
  ShieldCheck,
  Star,
  TrendingUp,
  Trophy,
  Wallet,
  XCircle,
} from 'lucide-react';
import { errorMessage } from '../lib/api';
import { ageYears, daysLeftLabel, daysUntil, daysUntilBirthday, formatDateUz, formatDayMonthUz, todayIso } from '../lib/dates';
import { authApi } from '../services/hrService';
import { DocThumb, PhotoControls, RecordFileActions } from './FileControls';
import { NotificationList, PositionHistory } from './Notifications';
import { EducationSection } from './EducationSection';
import { ContractSection } from './ContractSection';
import {
  Announcement,
  Certificate,
  DocumentCategory,
  Employee,
  EmployeeNavSection,
  HrDocument,
  LeaveRequest,
  TrainingCourse,
  UiLanguage,
} from '../types/hr';
import {
  CorporateHeroIllustration,
  EmployeeAvatar,
  OfficialDocumentPreview,
} from './VisualAssets';
import { RequiredDocsChecklist } from './RequiredDocs';
import { RatingOverview } from './HomeDashboard';

interface EmployeePortalViewProps {
  activeSection: EmployeeNavSection;
  onNavigate: (section: EmployeeNavSection) => void;
  /** Beside the rating chart: the daily sheet. */
  dailySide: React.ReactNode;
  /** The signed-in user's own employee record. Nobody can open another person's cabinet. */
  activeEmployee: Employee;
  /** Reloads workspace data after uploads. */
  onReload: () => Promise<void>;
  /** Open the section a notification points to. */
  onOpenLink: (link: string) => void;
  documents: HrDocument[];
  certificates: Certificate[];
  leaveRequests: LeaveRequest[];
  courses: TrainingCourse[];
  announcements: Announcement[];
  language: UiLanguage;
  onChangeLanguage: (lang: UiLanguage) => void;
  onOpenEditProfile: (emp: Employee) => void;
  onOpenUploadDocument: (category?: DocumentCategory) => void;
  onOpenAddCertificate: () => void;
  onOpenLeaveModal: () => void;
  onAdvanceCourse: (course: TrainingCourse) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const EmployeePortalView: React.FC<EmployeePortalViewProps> = ({
  activeSection,
  onNavigate,
  dailySide,
  activeEmployee,
  onReload,
  onOpenLink,
  documents,
  certificates,
  leaveRequests,
  courses,
  announcements,
  language,
  onChangeLanguage,
  onOpenEditProfile,
  onOpenUploadDocument,
  onOpenAddCertificate,
  onOpenLeaveModal,
  onAdvanceCourse,
  onNotify,
}) => {
  const raw = activeEmployee.raw;
  const pii = { phone: raw.phone ?? '—', email: raw.email ?? '—', address: raw.address ?? '—' };
  const [infoTab, setInfoTab] = useState<'basic' | 'docs' | 'contract' | 'education' | 'experience' | 'family'>('basic');
  const [docCategoryTab, setDocCategoryTab] = useState<'ALL' | DocumentCategory>('ALL');
  const today = todayIso();
  // Profiles imported from the Face ID system may not have a birth date yet.
  const birthdayIn = raw.birthDate ? daysUntilBirthday(raw.birthDate, today) : null;
  const nextCourseDeadline = useMemo(
    () =>
      courses
        .filter((c) => c.raw.status === 'active' && c.raw.deadlineDate && daysUntil(c.raw.deadlineDate, today) >= 0)
        .sort((a, b) => (a.raw.deadlineDate! < b.raw.deadlineDate! ? -1 : 1))[0] ?? null,
    [courses, today]
  );

  const myDocuments = useMemo(
    () => documents.filter((d) => d.employeeId === activeEmployee.id),
    [documents, activeEmployee.id]
  );

  const myCertificates = useMemo(
    () => certificates.filter((c) => c.employeeId === activeEmployee.id),
    [certificates, activeEmployee.id]
  );

  const myLeaveRequests = useMemo(
    () => leaveRequests.filter((l) => l.employeeId === activeEmployee.id),
    [leaveRequests, activeEmployee.id]
  );

  const renderStatus = (status: string) => {
    if (status === 'Tasdiqlangan' || status === 'Faol' || status === 'Yakunlangan') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    if (status === 'Kutilmoqda' || status === 'Rejalashtirilgan') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>{status}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{status}</span>
      </span>
    );
  };

  // 1. Bosh sahifa (Employee Personal Dashboard — Screenshot 2 Top)
  if (activeSection === 'home') {
    const activeCoursesCount = courses.filter((c) => c.courseStatus === 'Faol').length;

    const missing = (activeEmployee.incompleteFields ?? []).filter((f) => f !== 'hire_date');
    const missingLabel = missing
      .map((f) => ({ birth_date: "tug'ilgan sana", gender: 'jinsi', name: 'familiya va ism' } as Record<string, string>)[f] ?? f)
      .join(', ');
    return (
      <div className="space-y-6">
        {/* Personal Hero Banner + Birthday Countdown */}
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="relative bg-gradient-to-r from-[#EFF8F0] via-[#E6F4E8] to-[#D7EFDA] p-6 lg:p-8 overflow-hidden">
            <div className="hidden md:block absolute inset-y-0 right-0 w-1/2 opacity-65 pointer-events-none">
              <CorporateHeroIllustration />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center relative z-10">
              <div className="lg:col-span-8 space-y-5">
                <div className="space-y-1">
                  <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-slate-900">
                    Assalomu alaykum, {activeEmployee.fullName}!
                  </h1>
                  <p className="text-sm text-slate-600">
                    Sizning mehnatingiz biz uchun muhim!
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-5 bg-white/95 border border-slate-200/80 rounded-xl p-4 max-w-xl">
                  <EmployeeAvatar
                    fullName={activeEmployee.fullName}
                    gender={activeEmployee.gender}
                    tone={activeEmployee.avatarTone} photoUrl={activeEmployee.photoUrl}
                    size="xl"
                  />
                  <div className="space-y-1.5 text-sm">
                    <div className="text-base font-bold text-slate-900">
                      {activeEmployee.fullName}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      Tug&apos;ilgan sana: {activeEmployee.birthDateLabel}
                    </div>
                    <div className="text-xs text-slate-600">
                      Ichki lavozimi:{' '}
                      <strong className="text-slate-900">{activeEmployee.position}</strong>
                    </div>
                    <div className="text-xs text-slate-600">
                      Bo&apos;lim:{' '}
                      <strong className="text-slate-900">{activeEmployee.department}</strong>
                    </div>
                    <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenEditProfile(activeEmployee)}
                        className="relative inline-flex items-center justify-center p-1.5 text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                        title={missing.length ? `Ma'lumotlarimni to'ldirish (yetishmayapti: ${missingLabel})` : "Ma'lumotlarimni to'ldirish"}
                        aria-label="Ma'lumotlarimni to'ldirish"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        {/* Something is missing: a small amber dot instead of the old warning box. */}
                        {missing.length > 0 && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white" />}
                      </button>
                      <PhotoControls employeeId={raw.id} hasPhoto={raw.hasPhoto} onChanged={onReload} onNotify={onNotify} />
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2.5 text-blue-600">
                    <Calendar className="w-5 h-5 shrink-0" />
                    <span className="text-xs font-semibold text-slate-600">
                      Tug&apos;ilgan kuningizga
                    </span>
                  </div>
                  <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                    {birthdayIn === null ? '—' : birthdayIn === 0 ? "Bugun! Tabriklaymiz!" : `${birthdayIn} kun qoldi`}
                  </div>
                  <div className="text-xs text-slate-500">{raw.birthDate ? formatDayMonthUz(raw.birthDate) : "HR hali kiritmagan"}</div>
                </div>
              </div>
            </div>
          </div>

          {/* 4 Metric Strip matching Screenshot 2 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 border-t border-slate-200 bg-white">
            <div className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Jami sertifikatlar</span>
                <Award className="w-4 h-4 text-blue-600 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {myCertificates.length}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('certificates')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Ko&apos;rish <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Reyting balli</span>
                <Star className="w-4 h-4 text-amber-500 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {activeEmployee.points ?? '—'} <span className="text-sm font-normal text-slate-400">ball</span>
              </div>
              {activeEmployee.rank && (
                <div className="text-xs font-semibold text-blue-700">
                  <span aria-hidden="true">{activeEmployee.rank.badge}</span> {activeEmployee.rank.title}
                </div>
              )}
              <button
                type="button"
                onClick={() => onNavigate('points')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Batafsil <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Lavozim staji</span>
                <Briefcase className="w-4 h-4 text-teal-600 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-slate-900 tabular-nums">
                {activeEmployee.tenureLabel}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('position_dept')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Rivojlanish <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="p-5 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Faol o&apos;qishlar</span>
                <GraduationCap className="w-4 h-4 text-indigo-600 shrink-0" />
              </div>
              <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                {activeCoursesCount}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('learning')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Ko&apos;rish <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        </section>

        {/* Points standings: the same for everyone (admin home shows them too). */}
        <RatingOverview side={dailySide} />

        {/* 3 Columns: Muhim hujjatlar | Yaqin kunlar | So'nggi yangiliklar */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Muhim hujjatlar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Muhim hujjatlar</h2>
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                Barchasi
              </button>
            </div>

            {myDocuments.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">
                Hozircha shaxsiy hujjat yuklanmagan.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {myDocuments.slice(0, 3).map((docItem) => (
                  <div
                    key={docItem.id}
                    className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="text-sm font-medium text-slate-800 truncate">
                        {docItem.title}
                      </span>
                    </div>
                    <RecordFileActions record={docItem} canUpload={docItem.rawStatus !== 'approved'} onChanged={onReload} onNotify={onNotify} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Yaqin kunlar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Yaqin kunlar</h2>
            <div className="divide-y divide-slate-100 text-sm">
              <div className="py-3 first:pt-0 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-emerald-800">Tug&apos;ilgan kun</div>
                  <div className="text-xs text-slate-500">{raw.birthDate ? formatDayMonthUz(raw.birthDate) : "HR hali kiritmagan"}</div>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700">
                  {birthdayIn === null ? '—' : daysLeftLabel(birthdayIn)}
                </span>
              </div>
              {nextCourseDeadline && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">Kurs muddati</div>
                    <div className="text-xs text-slate-500">{nextCourseDeadline.title}</div>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    {daysLeftLabel(daysUntil(nextCourseDeadline.raw.deadlineDate!, today))}
                  </span>
                </div>
              )}
              <div className="py-3 last:pb-0 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">Mehnat ta&apos;tili qoldig&apos;i</div>
                  <div className="text-xs text-slate-500">Joriy yil hisobidan</div>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-blue-700">
                  {activeEmployee.vacationDaysLeft} kun
                </span>
              </div>
            </div>
          </div>

          {/* So'nggi yangiliklar */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between space-y-4">
            <h2 className="text-base font-bold text-slate-900">So&apos;nggi yangiliklar</h2>
            <div className="divide-y divide-slate-100 text-sm">
              {announcements.length === 0 && <p className="text-sm text-slate-500">Hozircha e&apos;lonlar yo&apos;q.</p>}
              {announcements.slice(0, 3).map((ann) => (
                <div key={ann.id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="font-medium text-slate-900 line-clamp-1">{ann.title}</div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {ann.publishDate} · {ann.category}
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              Barchasini ko&apos;rish <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </div>
    );
  }

  // 2. Mening ma'lumotlarim (Personal Profile + Tabs — Bottom-Left Card in Screenshot 2)
  if (activeSection === 'my_info') {
    return (
      <div className="max-w-4xl space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
            <div className="flex items-center gap-4">
              <EmployeeAvatar
                fullName={activeEmployee.fullName}
                gender={activeEmployee.gender}
                tone={activeEmployee.avatarTone} photoUrl={activeEmployee.photoUrl}
                size="xl"
              />
              <div className="space-y-1">
                <h1 className="text-xl font-bold text-slate-900">{activeEmployee.fullName}</h1>
                <p className="text-xs text-slate-500 tabular-nums">
                  {activeEmployee.birthDateLabel}{raw.birthDate ? ` (${ageYears(raw.birthDate, today)} yosh)` : ''}
                </p>
                <p className="text-sm font-medium text-slate-800">{activeEmployee.position}</p>
                <p className="text-xs text-slate-500">{activeEmployee.department}</p>
                <div className="pt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenEditProfile(activeEmployee)}
                    className="inline-flex items-center justify-center p-1.5 text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                    title="Ma'lumotlarimni to'ldirish"
                    aria-label="Ma'lumotlarimni to'ldirish"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <PhotoControls employeeId={raw.id} hasPhoto={raw.hasPhoto} onChanged={onReload} onNotify={onNotify} />
                </div>
              </div>
            </div>
          </div>

          {/* Segmented Sub-tabs */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'basic', label: "Asosiy ma'lumotlar" },
                { id: 'docs', label: 'Hujjatlar' },
                { id: 'contract', label: 'Mehnat shartnomasi' },
                { id: 'education', label: "Ta'lim" },
                { id: 'experience', label: 'Ish tajribasi' },
                { id: 'family', label: 'Oilaviy holat' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInfoTab(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  infoTab === tab.id
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {infoTab === 'basic' && (
            <dl className="divide-y divide-slate-100 text-sm">
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">To&apos;liq ism-sharif</dt>
                <dd className="sm:col-span-2 font-semibold text-slate-900">
                  {activeEmployee.fullName}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Tug&apos;ilgan sana</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900 tabular-nums">
                  {activeEmployee.birthDateLabel}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Jinsi</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900">
                  {activeEmployee.genderLabel}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Telefon</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900 font-mono tabular-nums">
                  {pii.phone}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Email</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900">
                  {pii.email}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Ichki lavozimi</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900">
                  {activeEmployee.position}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Bo&apos;lim</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900">
                  {activeEmployee.department}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Bevosita rahbar</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900">{raw.managerName ? `${raw.managerName}${raw.managerAuto ? ' (avtomatik)' : ''}` : '—'}</dd>
              </div>
              {raw.passport && (raw.passport.series || raw.passport.number) && (
                <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <dt className="text-slate-500">Pasport</dt>
                  <dd className="sm:col-span-2 font-medium text-slate-900 font-mono">
                    {raw.passport.series} {raw.passport.number}
                  </dd>
                </div>
              )}
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Ishga kirgan sana</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900 tabular-nums">
                  {activeEmployee.hireDate}
                </dd>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <dt className="text-slate-500">Yashash manzili</dt>
                <dd className="sm:col-span-2 font-medium text-slate-900">
                  {pii.address}
                </dd>
              </div>
            </dl>
          )}

          {infoTab === 'docs' && (
            <div className="space-y-3">
              {myDocuments.map((d) => (
                <div
                  key={d.id}
                  className="py-3 border-b border-slate-100 flex items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{d.title}</div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      {d.issuer} · {d.issuedDate}
                    </div>
                  </div>
                  <RecordFileActions record={d} canUpload={d.rawStatus !== 'approved'} onChanged={onReload} onNotify={onNotify} />
                </div>
              ))}
            </div>
          )}

          {infoTab === 'contract' && <ContractSection employeeId={raw.id} mode="view" onNotify={onNotify} />}

          {infoTab === 'education' && <EducationSection employeeId={raw.id} mode="self" onNotify={onNotify} />}

          {infoTab === 'experience' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-700">
                Umumiy tajriba tavsifi: <strong>{activeEmployee.previousExperience}</strong>
              </p>
              <PositionHistory employeeId={raw.id} />
            </div>
          )}

          {infoTab === 'family' && (
            <div className="space-y-3 text-sm">
              <div className="py-2 border-b border-slate-100 flex justify-between">
                <span className="text-slate-500">Oilaviy holati:</span>
                <span className="font-semibold text-slate-900">{activeEmployee.familyStatus}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 3. Hujjatlar (Diplom | Sudlanmaganlik | Narkologiya — Card 2 in Screenshot 2)
  if (activeSection === 'documents') {
    const filteredDocs =
      docCategoryTab === 'ALL'
        ? myDocuments
        : myDocuments.filter((d) => d.category === docCategoryTab);

    return (
      <div className="max-w-4xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Hujjatlarim</h1>
            <p className="text-sm text-slate-600">
              Shaxsiy rasmiy hujjatlar, diplom va ma&apos;lumotnomalar elektron nusxalari
            </p>
          </div>
                      <button
              type="button"
              onClick={() => onOpenUploadDocument()}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Hujjat yuklash
            </button>
        </div>

        <RequiredDocsChecklist employeeId={activeEmployee.raw.id} version={documents} onUpload={(c) => onOpenUploadDocument(c)} />

        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {[
            { id: 'ALL' as const, label: 'Barchasi' },
            // Only the types the employee has, so the bar stays short.
            ...[...new Set(myDocuments.map((d) => d.category))].map((c) => ({ id: c, label: c })),
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setDocCategoryTab(tab.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                docCategoryTab === tab.id
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {filteredDocs.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm text-slate-600">Ushbu turkumda hujjat mavjud emas.</p>
                          <button
                type="button"
                onClick={() => onOpenUploadDocument()}
                className="px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 cursor-pointer"
              >
                + Hujjat qo&apos;shish
              </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredDocs.map((docItem) => (
              <div
                key={docItem.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
              >
                <div className="flex items-start gap-4">
                  <DocThumb record={docItem} fallback={<OfficialDocumentPreview category={docItem.category} />} />
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="text-base font-bold text-slate-900">{docItem.title}</h3>
                      {renderStatus(docItem.verificationStatus)}
                    </div>
                    <p className="text-xs text-slate-600">{docItem.issuer}</p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Berilgan sana: {docItem.issuedDate} · Amal qilish muddati: {docItem.expiryDate}
                    </p>
                    {docItem.rawStatus === 'rejected' && docItem.reviewComment && (
                      <p className="text-xs text-red-700">Rad etish sababi: {docItem.reviewComment}</p>
                    )}
                  </div>
                </div>

                <RecordFileActions record={docItem} canUpload={docItem.rawStatus !== 'approved'} onChanged={onReload} onNotify={onNotify} />
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 4. Sertifikatlar va reyting (Card 3 in Screenshot 2)
  if (activeSection === 'certificates') {
    return (
      <div className="max-w-4xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Sertifikatlar</h1>
            <p className="text-sm text-slate-600">
              Malaka sertifikatlari. Ballaringiz va darajangiz «Ball reytingi» bo&apos;limida.
            </p>
          </div>
                      <button
              type="button"
              onClick={onOpenAddCertificate}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Sertifikat qo&apos;shish
            </button>
        </div>

          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100">
            {myCertificates.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Hozircha sertifikatlar kiritilmagan.
              </div>
            ) : (
              myCertificates.map((cert) => (
                <div
                  key={cert.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-3">
                      <h3 className="text-base font-bold text-slate-900">{cert.title}</h3>
                      {renderStatus(cert.approvalStatus)}
                    </div>
                    <p className="text-xs text-slate-600">
                      {cert.provider} · <span className="tabular-nums">{cert.issuedDate}</span>
                      {cert.approvalStatus === 'Tasdiqlangan' && cert.scorePoints > 0 && (
                        <>
                          {' · '}
                          <span className="font-mono font-semibold text-blue-700">+{cert.scorePoints} ball</span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
                    <span className="text-xs text-slate-500 tabular-nums">Amal qiladi: {cert.expiryDate}</span>
                    {cert.rawStatus === 'rejected' && cert.reviewComment && (
                      <span className="text-xs text-red-700">Rad etish sababi: {cert.reviewComment}</span>
                    )}
                    <RecordFileActions record={cert} canUpload={cert.rawStatus !== 'approved'} onChanged={onReload} onNotify={onNotify} />
                  </div>
                </div>
              ))
            )}
          </div>
      </div>
    );
  }

  // 5. Ta'lim va rivojlanish (Roadmap item 1)
  if (activeSection === 'learning') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Ta&apos;lim va rivojlanish</h1>
          <p className="text-sm text-slate-600">
            Onlayn kurslar, treninglar va shaxsiy o&apos;quv rejangiz
          </p>
        </div>

        {courses.length === 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Hozircha kurslar yo&apos;q.
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {[...courses].sort((a, b) => Number(b.raw.assignedToMe) - Number(a.raw.assignedToMe)).map((course) => (
            <div
              key={course.id}
              className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{course.category} · {course.durationHours} soat</span>
                  {renderStatus(course.courseStatus)}
                </div>
                <h3 className="text-base font-bold text-slate-900">{course.title}</h3>
                {course.raw.assignedToMe && (
                  <span className="inline-block px-2 py-0.5 text-xs font-semibold text-blue-700 bg-blue-50 rounded-full">
                    Sizga biriktirilgan
                  </span>
                )}
                <p className="text-xs text-slate-600">
                  Trener: {course.instructor} · Yakunlash muddati:{' '}
                  <span className="tabular-nums">{course.deadlineDate}</span>
                </p>
              </div>

              <div className="space-y-2 pt-3 border-t border-slate-100">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-500">Mening ko&apos;rsatkichim</span>
                  <span className="font-mono tabular-nums font-bold text-slate-900">
                    {course.progressPercent}%
                  </span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full"
                    style={{ width: `${course.progressPercent}%` }}
                  />
                </div>
                {course.raw.status === 'active' && course.progressPercent < 100 && (
                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={() => onAdvanceCourse(course)}
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
                    >
                      Darsni davom ettirish (+20%)
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // 6. Lavozim va bo'lim (Card 4 in Screenshot 2)
  if (activeSection === 'position_dept') {
    return (
      <div className="max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Lavozim va bo&apos;lim</h1>
          <p className="text-sm text-slate-600">
            Joriy shtat lavozimi, mehnat faoliyati tarixi va mansab pillapoyasi
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6" />
            </div>
            <div>
              <div className="text-xs text-slate-500">Ichki lavozim</div>
              <div className="text-lg font-bold text-slate-900">{activeEmployee.position}</div>
              <div className="text-xs text-slate-600">
                Bo&apos;lim: <strong>{activeEmployee.department}</strong> · Staj: {activeEmployee.tenureLabel}
              </div>
            </div>
          </div>


        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold text-slate-900">Lavozim tarixi</h2>
          <PositionHistory employeeId={raw.id} />
        </div>
      </div>
    );
  }

  // 7. Ish va dam olish (Roadmap item 2: Leave balance, Leave request, Work hours)
  if (activeSection === 'work_leave') {
    return (
      <div className="max-w-5xl space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Ta&apos;til va arizalar</h1>
            <p className="text-sm text-slate-600">
              Mehnat ta&apos;tili qoldig&apos;i, ta&apos;til va boshqa arizalaringiz
            </p>
          </div>
                      <button
              type="button"
              onClick={onOpenLeaveModal}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Calendar className="w-4 h-4" />
              Ariza yuborish
            </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1">
            <div className="text-xs text-slate-500">Yillik ta&apos;til qoldig&apos;i</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {activeEmployee.vacationDaysLeft} kun
            </div>
            <div className="text-xs text-emerald-700">Foydalanish mumkin</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1">
            <div className="text-xs text-slate-500">Ko&apos;rib chiqilayotgan arizalar</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {myLeaveRequests.filter((l) => l.requestStatus === 'Kutilmoqda').length}
            </div>
            <div className="text-xs text-slate-500">HR qarorini kutmoqda</div>
          </div>
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-1">
            <div className="text-xs text-slate-500">Tasdiqlangan arizalar</div>
            <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {myLeaveRequests.filter((l) => l.requestStatus === 'Tasdiqlangan').length}
            </div>
            <div className="text-xs text-slate-500">Jami</div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="text-base font-bold text-slate-900">Mening arizalarim</h2>
          </div>
          {myLeaveRequests.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              Sizda hozircha yuborilgan arizalar yo&apos;q.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-5">Tur</th>
                    <th className="py-3 px-4">Sanalar</th>
                    <th className="py-3 px-4 text-right">Kunlar</th>
                    <th className="py-3 px-4">Izoh</th>
                    <th className="py-3 px-4">Hujjat</th>
                    <th className="py-3 px-5">Qaror</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {myLeaveRequests.map((req) => (
                    <tr key={req.id}>
                      <td className="py-3.5 px-5 font-semibold text-slate-900">{req.leaveType}</td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-600 whitespace-nowrap">
                        {req.isAbsence ? `${req.startDate} → ${req.endDate}` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {req.daysCount !== null ? `${req.daysCount} kun` : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 max-w-sm">
                        {req.subject && <span className="block font-semibold text-slate-800">{req.subject}</span>}
                        <span className="block whitespace-pre-wrap break-words">{req.reason}</span>
                      </td>
                      <td className="py-3.5 px-4">
                        <RecordFileActions record={req} canUpload={req.rawStatus !== 'approved'} onChanged={onReload} onNotify={onNotify} compact />
                      </td>
                      <td className="py-3.5 px-5">{renderStatus(req.requestStatus)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 9. Xabarnomalar (Announcements & Notifications)
  if (activeSection === 'notifications') {
    return (
      <div className="max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Xabarnomalar va HR e&apos;lonlari</h1>
          <p className="text-sm text-slate-600">
            Kompaniya yangiliklari, korporativ tadbirlar va shaxsiy bildirishnomalar
          </p>
        </div>

        <section className="space-y-3">
          <h2 className="text-base font-bold text-slate-900">Shaxsiy xabarnomalar</h2>
          <NotificationList onOpenLink={onOpenLink} />
        </section>

        <h2 className="text-base font-bold text-slate-900">E&apos;lonlar</h2>
        <div className="space-y-4">
          {announcements.map((ann) => (
            <article
              key={ann.id}
              className="bg-white border border-slate-200 rounded-2xl p-6 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-blue-700">{ann.category}</span>
                <span>·</span>
                <span className="tabular-nums">{ann.publishDate}</span>
                <span>·</span>
                <span>{ann.authorName}</span>
              </div>
              <h3 className="text-lg font-bold text-slate-900">{ann.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{ann.summary}</p>
            </article>
          ))}
        </div>
      </div>
    );
  }

  // 10. Sozlamalar
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Sozlamalar</h1>
        <p className="text-sm text-slate-600">Interfeys tili va xavfsizlik</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
        <div className="space-y-2">
          <div className="text-sm font-bold text-slate-900">Tizim tili</div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'uz', label: "O'zbekcha" },
                { id: 'ru', label: 'Русский' },
              ] as const
            ).map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => onChangeLanguage(l.id)}
                className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  language === l.id ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
          {language === 'ru' && (
            <p className="text-xs text-amber-700">Rus tilidagi tarjima keyingi bosqichda qo&apos;shiladi.</p>
          )}
        </div>

        <ChangePasswordCard onNotify={onNotify} />

        <div className="pt-5 border-t border-slate-100 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
          <p className="text-xs text-slate-600 leading-relaxed">
            Shaxsiy ma&apos;lumotlaringizni (telefon, manzil, pasport) faqat siz va HR bo&apos;limi ko&apos;radi.
            Sudlanmaganlik va narkologiya ma&apos;lumotnomalari ham faqat HR bo&apos;limiga ko&apos;rinadi.
          </p>
        </div>
      </div>
    </div>
  );
};

export const ChangePasswordCard: React.FC<{ onNotify: (msg: string) => void }> = ({ onNotify }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const cls = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg';
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (next !== repeat) {
          setError('Yangi parollar bir xil emas.');
          return;
        }
        setSaving(true);
        setError(null);
        try {
          await authApi.changePassword(current, next);
          setCurrent('');
          setNext('');
          setRepeat('');
          onNotify("Parol o'zgartirildi. Boshqa qurilmalardagi seanslar yopildi.");
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setSaving(false);
        }
      }}
      className="pt-5 border-t border-slate-100 space-y-3"
    >
      <div className="text-sm font-bold text-slate-900">Parolni o&apos;zgartirish</div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <input type="password" required autoComplete="current-password" placeholder="Joriy parol" aria-label="Joriy parol" className={cls} value={current} onChange={(e) => setCurrent(e.target.value)} />
        <input type="password" required minLength={8} autoComplete="new-password" placeholder="Yangi parol" aria-label="Yangi parol" className={cls} value={next} onChange={(e) => setNext(e.target.value)} />
        <input type="password" required minLength={8} autoComplete="new-password" placeholder="Takrorlang" aria-label="Yangi parolni takrorlang" className={cls} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
      </div>
      <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-60">
        {saving ? 'Saqlanmoqda...' : 'Parolni saqlash'}
      </button>
    </form>
  );
};
