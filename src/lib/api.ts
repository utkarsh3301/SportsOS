export type FeeStatus = "paid" | "overdue1" | "overdue8";
export type AttendanceMark = "present" | "absent" | "late" | "leave" | "no_session" | "none";
export type Portal = "parent" | "coach" | "admin";
export type UserRole = Portal;

export interface AuthUser {
  id: string;
  phone: string;
  role: UserRole;
  name: string;
  coachId?: string | null;
  parentPhone?: string | null;
  mustChangePin?: boolean;
}

export interface DemoLogins {
  pin: string;
  logins: Record<Portal, { phone: string; label: string }>;
}

export interface Coach {
  id: string;
  name: string;
  initials: string;
  phone: string;
  specialty: string;
  email?: string;
  salaryMonthly?: number;
  status?: string;
  isHeadCoach?: boolean;
  joinDate?: string;
  notes?: string;
}

export interface Batch {
  id: string;
  name: string;
  ageGroup: string;
  schedule: string;
  time: string;
  venue: string;
  coachId: string;
  capacity: number;
  studentCount: number;
  monthlyFee: number;
}

export interface Student {
  id: string;
  name: string;
  age: number;
  dob?: string;
  parentName: string;
  parentPhone: string;
  parentEmail?: string;
  batchId: string;
  role?: string;
  feeStatus: FeeStatus;
  feeAmount: number;
  feeRates?: { m1: number; m3: number; m6: number; m12: number };
  daysOverdue: number;
  attendancePct: number;
  scores: { batting: number; bowling: number; fielding: number; fitness: number; temperament: number };
  scoresUpdatedAt?: string;
  joinDate: string;
  medicalNotes?: string;
  lastBowlingSpeed?: number[];
}

export interface FeeLedgerMonth {
  monthLabel: string;
  amount: number;
  status: "paid" | "pending" | "overdue" | "upcoming";
  paidAt: string | null;
  paymentId?: string | null;
}

export interface FeeLedgerRow {
  studentId: string;
  studentName: string;
  parentName: string;
  parentPhone: string;
  monthlyAmount: number;
  toCollect: number;
  received: number;
  openMonths: number;
  months: FeeLedgerMonth[];
}

export interface FeeLedger {
  asOfMonth: string;
  toCollect: number;
  received: number;
  peopleToCollect: number;
  peopleClear: number;
  rows: FeeLedgerRow[];
}

export interface AttendanceGridDay {
  date: string;
  status: AttendanceMark;
  note?: string;
  closureTitle?: string;
  closureReason?: string;
  /** weekend = Saturday or Sunday. closure = a published no-session day. */
  offReason?: "weekend" | "closure";
}

export interface AcademyClosure {
  id: string;
  date: string;
  title: string;
  reason: string;
  type: string;
  scope: string;
  batchId: string | null;
  createdById?: string | null;
}

export interface FeePackage {
  id: string;
  name: string;
  description: string;
  months: number;
  monthlyAmount: number;
  totalAmount: number;
  active: boolean;
}

export interface FeePayment {
  id: string;
  studentId: string;
  amount: number;
  method: string;
  month?: string | null;
  note?: string | null;
  paidAt: string;
  installmentId?: string | null;
  reversedAt?: string | null;
  reversalReason?: string | null;
  reversedByName?: string | null;
  reversedByRole?: string | null;
  studentName?: string;
}

export interface AcademySnapshot {
  academyName: string;
  coaches: Coach[];
  batches: Batch[];
  students: Student[];
  aggregates?: {
    totalStudents: number;
    monthlyRevenue: number;
    overdueAmount: number;
    overdueCount: number;
    paidCount: number;
    overdue1Count: number;
    overdue8Count: number;
    monthlyRevenueSeries: { month: string; revenue: number }[];
    todayAttendance?: { marked: number; present: number; absent: number; offDay?: boolean };
    attendanceByBatch?: { batch: string; batchId: string; w1: number; w2: number; w3: number; w4: number }[];
    recentActivity?: { type: string; text: string; time: string; tone: "success" | "warning" | "info" | "default" }[];
  };
}

export interface ParentChild extends Student {
  batch: Batch | null;
  coach: Coach | null;
  attendanceGrid: AttendanceGridDay[];
  payments: FeePayment[];
  feeSchedule?: {
    id: string;
    monthLabel: string;
    amount: number;
    status: string;
    daysOverdue: number;
    dueDate: string;
    paidAt: string | null;
  }[];
  notes?: { id: string; note: string; author?: string | null; createdAt: string }[];
}

export interface ParentPortalData {
  parent: { name: string; phone: string };
  children: ParentChild[];
  tournaments?: TournamentSummary[];
  closures?: AcademyClosure[];
}

export interface TournamentSummary {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  format: string;
  venue: string;
  status: string;
  studentIds: string[];
  opponents: string[];
  matches: unknown[];
}

export interface CoachPortalData {
  coach: Coach;
  isHeadCoach?: boolean;
  canViewFees?: boolean;
  canManageStudents?: boolean;
  batches: Batch[];
  students: Student[];
  coaches?: Coach[];
  attendanceByBatch: { batch: string; batchId: string; w1: number; w2: number; w3: number; w4: number }[];
  myBatchIds?: string[];
  tournaments?: TournamentSummary[];
  notes?: { id: string; studentId: string; note: string; author?: string | null; createdAt: string }[];
  closures?: AcademyClosure[];
  feePackages?: FeePackage[];
}

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") || "";

let activeAuthToken: string | null = null;

/** Set by AuthContext when the active portal session changes */
export function setAuthToken(token: string | null) {
  activeAuthToken = token;
}

function authHeaders(): Record<string, string> {
  if (activeAuthToken) return { Authorization: `Bearer ${activeAuthToken}` };
  // Fallback if memory token was lost (e.g. HMR) - prefer path-matching role later via AuthContext
  try {
    for (const role of ["admin", "parent", "coach"] as const) {
      const t = localStorage.getItem(`sportsos_token_${role}`);
      if (t) return { Authorization: `Bearer ${t}` };
    }
  } catch {
    /* ignore */
  }
  return {};
}

function parentImportPath(mode: "admin" | "coach", action: "preview" | "apply") {
  return mode === "admin" ? `/api/parents/import/${action}` : `/api/portal/coach/parents/import/${action}`;
}

async function uploadForm<T>(path: string, file: File, fields: Record<string, string>): Promise<T> {
  const body = new FormData();
  body.append("file", file);
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    body,
    headers: authHeaders(),
    cache: "no-store",
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((payload as { error?: string }).error || `API ${res.status}`);
  return payload as T;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-cache",
      ...authHeaders(),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error || `API ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  baseUrl: API_BASE || "(same origin / relative)",
  health: () => request<{ ok: boolean }>("/api/health"),
  login: (body: { phone: string; pin: string; portal: Portal }) =>
    request<{ token: string; user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  authMethods: () =>
    request<{
      otp: boolean;
      pin: boolean;
      pinRecovery?: boolean;
      emailConfigured?: boolean;
      emailProvider?: string;
      smsConfigured: boolean;
      smsProvider: string;
      demo?: DemoLogins;
    }>("/api/auth/methods"),
  forgotPinRequest: (body: { phone: string; portal: Portal }) =>
    request<{
      ok: boolean;
      message: string;
      emailDelivered?: boolean;
      emailHint?: string;
      devPin?: string;
    }>("/api/auth/forgot-pin/request", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  changePin: (body: { newPin: string; currentPin?: string }) =>
    request<{ ok: boolean; user: AuthUser }>("/api/auth/change-pin", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  requestOtp: (body: { phone: string; portal: Portal }) =>
    request<{
      ok: boolean;
      expiresInSeconds: number;
      smsDelivered: boolean;
      smsProvider: string;
      message?: string;
      devOtp?: string;
    }>("/api/auth/request-otp", { method: "POST", body: JSON.stringify(body) }),
  verifyOtp: (body: { phone: string; portal: Portal; otp: string }) =>
    request<{ token: string; user: AuthUser }>("/api/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listUsers: () =>
    request<
      {
        id: string;
        phone: string;
        role: string;
        name: string;
        email?: string;
        coachId?: string | null;
        parentPhone?: string | null;
        createdAt: string;
      }[]
    >("/api/users"),
  createUser: (body: { phone: string; role: Portal; name: string; pin?: string; email?: string; coachId?: string }) =>
    request("/api/users", { method: "POST", body: JSON.stringify(body) }),
  updateUser: (
    id: string,
    body: { name?: string; pin?: string; email?: string; coachId?: string | null; parentPhone?: string | null }
  ) => request(`/api/users/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteUser: (id: string) => request<{ ok: boolean }>(`/api/users/${id}`, { method: "DELETE" }),
  authMe: (token?: string) =>
    request<AuthUser>("/api/auth/me", {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    }),
  parentPortal: () => request<ParentPortalData>("/api/portal/parent"),
  coachPortal: () => request<CoachPortalData>("/api/portal/coach"),
  coachListAttendance: (q: { date: string; batchId?: string }) => {
    const qs = "?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
    return request<{
      marks: { id: string; studentId: string; batchId?: string | null; date: string; status: string; note: string }[];
      closure: AcademyClosure | null;
    }>(`/api/portal/coach/attendance${qs}`);
  },
  coachSaveAttendance: (body: {
    date: string;
    batchId?: string;
    marks: { studentId: string; status: string; note?: string }[];
  }) => request("/api/portal/coach/attendance", { method: "POST", body: JSON.stringify(body) }),
  coachAddNote: (body: { studentId: string; note: string }) =>
    request("/api/portal/coach/notes", { method: "POST", body: JSON.stringify(body) }),
  coachUpdateScores: (studentId: string, scores: Student["scores"]) =>
    request<Student>(`/api/portal/coach/students/${studentId}/scores`, {
      method: "PUT",
      body: JSON.stringify({ scores }),
    }),
  coachListClosures: () => request<AcademyClosure[]>("/api/portal/coach/closures"),
  coachCreateClosure: (body: {
    date: string;
    title: string;
    reason?: string;
    type?: string;
    scope?: string;
    batchId?: string;
  }) => request<AcademyClosure>("/api/portal/coach/closures", { method: "POST", body: JSON.stringify(body) }),
  coachDeleteClosure: (id: string) =>
    request<{ ok: boolean }>(`/api/portal/coach/closures/${id}`, { method: "DELETE" }),
  coachUpdateFeePackage: (
    id: string,
    body: { name?: string; description?: string; months?: number; monthlyAmount?: number; active?: boolean }
  ) =>
    request<FeePackage>(`/api/portal/coach/fee-packages/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  coachCreateFeePackage: (body: {
    name: string;
    description?: string;
    months: number;
    monthlyAmount: number;
  }) =>
    request<FeePackage>("/api/portal/coach/fee-packages", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  coachCreateStudent: (body: Partial<Student> & Record<string, unknown>) =>
    request<Student>("/api/portal/coach/students", { method: "POST", body: JSON.stringify(body) }),
  coachUpdateStudent: (id: string, body: Partial<Student> & Record<string, unknown>) =>
    request<Student>(`/api/portal/coach/students/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  coachDeleteStudent: (id: string) =>
    request<{ ok: boolean }>(`/api/portal/coach/students/${id}`, { method: "DELETE" }),
  coachResetParentPin: (studentId: string, pin: string) =>
    request<{
      ok: boolean;
      parentPhone: string;
      parentName: string;
      mustChangePin: boolean;
      message: string;
    }>(`/api/portal/coach/students/${studentId}/reset-parent-pin`, {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  resetParentPinForStudent: (studentId: string, pin: string) =>
    request<{
      ok: boolean;
      parentPhone: string;
      parentName: string;
      mustChangePin: boolean;
      message: string;
    }>(`/api/students/${studentId}/reset-parent-pin`, {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  resetParentUserPin: (userId: string, pin: string) =>
    request<{ ok: boolean; mustChangePin: boolean; message: string }>(`/api/users/${userId}/reset-pin`, {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  coachEnrollFeePackage: (body: {
    studentId: string;
    packageId?: string;
    packageName?: string;
    months?: number;
    monthlyAmount?: number;
    startMonth?: string;
  }) =>
    request("/api/portal/coach/fee-enrollments", { method: "POST", body: JSON.stringify(body) }),
  listClosures: (q?: { from?: string; to?: string; batchId?: string }) => {
    const qs = q ? "?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString() : "";
    return request<AcademyClosure[]>(`/api/closures${qs}`);
  },
  createClosure: (body: {
    date: string;
    title: string;
    reason?: string;
    type?: string;
    scope?: string;
    batchId?: string;
  }) => request<AcademyClosure>("/api/closures", { method: "POST", body: JSON.stringify(body) }),
  deleteClosure: (id: string) =>
    request<{ ok: boolean }>(`/api/closures/${id}`, { method: "DELETE" }),
  listTournaments: () => request<TournamentSummary[]>("/api/tournaments"),
  createTournament: (body: Partial<TournamentSummary> & { name: string; startDate: string; endDate: string }) =>
    request<TournamentSummary>("/api/tournaments", { method: "POST", body: JSON.stringify(body) }),
  updateTournament: (id: string, body: Partial<TournamentSummary>) =>
    request<TournamentSummary>(`/api/tournaments/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteTournament: (id: string) =>
    request<{ ok: boolean }>(`/api/tournaments/${id}`, { method: "DELETE" }),
  snapshot: () => request<AcademySnapshot>("/api/snapshot"),
  listStudents: (q?: Record<string, string>) => {
    const qs = q ? "?" + new URLSearchParams(q).toString() : "";
    return request<Student[]>(`/api/students${qs}`);
  },
  createStudent: (body: Partial<Student> & Record<string, unknown>) =>
    request<Student>("/api/students", { method: "POST", body: JSON.stringify(body) }),
  updateStudent: (id: string, body: Partial<Student> & Record<string, unknown>) =>
    request<Student>(`/api/students/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteStudent: (id: string) =>
    request<{ ok: boolean }>(`/api/students/${id}`, { method: "DELETE" }),
  createCoach: (body: Partial<Coach>) =>
    request<Coach>("/api/coaches", { method: "POST", body: JSON.stringify(body) }),
  updateCoach: (id: string, body: Partial<Coach>) =>
    request<Coach>(`/api/coaches/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteCoach: (id: string) =>
    request<{ ok: boolean }>(`/api/coaches/${id}`, { method: "DELETE" }),
  createBatch: (body: Partial<Batch>) =>
    request<Batch>("/api/batches", { method: "POST", body: JSON.stringify(body) }),
  updateBatch: (id: string, body: Partial<Batch>) =>
    request<Batch>(`/api/batches/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteBatch: (id: string) =>
    request<{ ok: boolean }>(`/api/batches/${id}`, { method: "DELETE" }),
  listPayments: (studentId?: string) => {
    const qs = studentId ? `?studentId=${encodeURIComponent(studentId)}` : "";
    return request<FeePayment[]>(`/api/payments${qs}`);
  },
  createPayment: (body: {
    studentId: string;
    amount: number;
    method?: string;
    month?: string;
    note?: string;
    markPaid?: boolean;
  }) => request("/api/payments", { method: "POST", body: JSON.stringify(body) }),
  updateStudentFees: (
    id: string,
    body: { feeAmount?: number; feeStatus?: FeeStatus; daysOverdue?: number }
  ) => request<Student>(`/api/students/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  listFeePackages: () =>
    request<
      { id: string; name: string; description: string; months: number; monthlyAmount: number; totalAmount: number; active: boolean }[]
    >("/api/fee-packages"),
  createFeePackage: (body: {
    name: string;
    description?: string;
    months: number;
    monthlyAmount: number;
    totalAmount?: number;
  }) => request("/api/fee-packages", { method: "POST", body: JSON.stringify(body) }),
  updateFeePackage: (id: string, body: Record<string, unknown>) =>
    request(`/api/fee-packages/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  enrollFeePackage: (body: {
    studentId: string;
    packageId?: string;
    packageName?: string;
    months?: number;
    monthlyAmount?: number;
    startMonth?: string;
  }) => request("/api/fee-enrollments", { method: "POST", body: JSON.stringify(body) }),
  listFeeEnrollments: (q?: { studentId?: string; status?: string }) => {
    const qs = q ? "?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString() : "";
    return request<Record<string, unknown>[]>(`/api/fee-enrollments${qs}`);
  },
  listFeeInstallments: (q?: { studentId?: string; month?: string; status?: string }) => {
    const qs = q ? "?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString() : "";
    return request<
      {
        id: string;
        studentId: string;
        studentName: string;
        monthLabel: string;
        amount: number;
        status: string;
        daysOverdue: number;
        packageName: string;
        parentPhone?: string;
      }[]
    >(`/api/fee-installments${qs}`);
  },
  feeLedger: () => request<FeeLedger>("/api/fee-ledger"),
  coachFeeLedger: () => request<FeeLedger>("/api/portal/coach/fee-ledger"),
  recordFeeReceived: (body: { studentId: string; month?: string; method?: string }) =>
    request<{ ok: boolean; alreadyRecorded: boolean; month: string; amount: number }>("/api/fee-receipts", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  coachRecordFeeReceived: (body: { studentId: string; month?: string; method?: string }) =>
    request<{ ok: boolean; alreadyRecorded: boolean; month: string; amount: number }>(
      "/api/portal/coach/fee-receipts",
      { method: "POST", body: JSON.stringify(body) }
    ),
  coachListPayments: (studentId: string) =>
    request<FeePayment[]>(`/api/portal/coach/payments?studentId=${encodeURIComponent(studentId)}`),
  reversePayment: (id: string, reason: string) =>
    request<{ ok: boolean }>(`/api/payments/${id}/reverse`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  coachReversePayment: (id: string, reason: string) =>
    request<{ ok: boolean }>(`/api/portal/coach/payments/${id}/reverse`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  updateFeeInstallment: (
    id: string,
    body: { status?: string; markPaid?: boolean; method?: string; amount?: number; daysOverdue?: number; note?: string }
  ) => request(`/api/fee-installments/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  feeMetrics: () =>
    request<{
      thisMonth: string;
      collectedThisMonth: number;
      expectedThisMonth: number;
      collectionRate: number;
      paidInstallments: number;
      overdueInstallments: number;
      pendingInstallments: number;
      activePackages: number;
      packageBookValue: number;
      totalCollected: number;
      coachSalaryBill: number;
    }>("/api/fee-metrics"),
  deletePayment: (id: string) =>
    request<{ ok: boolean }>(`/api/payments/${id}`, { method: "DELETE" }),
  listAttendance: (q: { date?: string; batchId?: string; studentId?: string }) => {
    const qs = "?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
    return request<{ id: string; studentId: string; status: string; date: string; note?: string | null }[]>(`/api/attendance${qs}`);
  },
  attendanceGrid: (studentId: string, days = 30) =>
    request<{ studentId: string; days: number; grid: AttendanceGridDay[] }>(
      `/api/attendance/grid/${studentId}?days=${days}`
    ),
  saveAttendance: (body: {
    date: string;
    batchId?: string;
    marks: { studentId: string; status: string; note?: string }[];
  }) => request("/api/attendance/bulk", { method: "POST", body: JSON.stringify(body) }),
  createEnquiry: (body: Record<string, unknown>) =>
    request("/api/enquiries", { method: "POST", body: JSON.stringify(body) }),
  updateEnquiry: (id: string, body: Record<string, unknown>) =>
    request(`/api/enquiries/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteEnquiry: (id: string) =>
    request<{ ok: boolean }>(`/api/enquiries/${id}`, { method: "DELETE" }),
  listEnquiries: () => request<Record<string, unknown>[]>("/api/enquiries"),
  previewParentImport: (mode: "admin" | "coach", text: string) =>
    request<ParentImportPreview>(parentImportPath(mode, "preview"), {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  previewParentImportFile: async (mode: "admin" | "coach", file: File) => {
    const body = await uploadForm<ParentImportPreview>(parentImportPath(mode, "preview"), file, {});
    return body;
  },
  applyParentImport: (mode: "admin" | "coach", body: { text: string; confirm: string; include: number[] }) =>
    request<ParentImportApplyResult>(parentImportPath(mode, "apply"), {
      method: "POST",
      body: JSON.stringify(body),
    }),
  applyParentImportFile: (mode: "admin" | "coach", file: File, confirm: string, include: number[]) =>
    uploadForm<ParentImportApplyResult>(parentImportPath(mode, "apply"), file, {
      confirm,
      include: JSON.stringify(include),
    }),
  previewExcel: async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`${API_BASE}/api/import/excel/preview`, {
      method: "POST",
      body: fd,
      headers: authHeaders(),
    });
    if (!res.ok) throw new Error("Could not read the workbook");
    return res.json() as Promise<ExcelImportPreview>;
  },
  importExcel: async (file: File, mode: "upsert" | "replace", confirm: string) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("mode", mode);
    fd.append("confirm", confirm);
    const res = await fetch(`${API_BASE}/api/import/excel`, {
      method: "POST",
      body: fd,
      headers: authHeaders(),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as { error?: string }).error || "Import failed");
    return body as {
      ok: boolean;
      imported: number;
      students: number;
      coaches: number;
      batches: number;
      backup?: unknown;
    };
  },
};

export type ParentImportPreview = {
  confirm: string;
  columns: string[];
  counts: { create: number; update: number; unchanged: number; problem: number };
  rows: {
    index: number;
    status: "create" | "update" | "unchanged" | "problem";
    selectable: boolean;
    suggested: boolean;
    studentName: string;
    parentName: string;
    phone: string;
    problems: string[];
    match: { studentId: string; studentName: string; confidence: number; label: string } | null;
    candidates: { studentId: string; studentName: string; confidence: number; label: string }[];
    diff: {
      parentName: { before: string; after: string };
      parentPhone: { before: string; after: string };
      pin: "set" | "unchanged";
      parentRecord: "create" | "update" | "unchanged";
      note: string;
    } | null;
  }[];
};

export type ParentImportApplyResult = {
  ok: boolean;
  created: number;
  updated: number;
  linked: number;
  unchanged: number;
  skipped: { index: number; studentName: string; problems: string[] }[];
  logId: string | null;
};

export type ExcelImportPreview = {
  replaceAllowed: boolean;
  upsertConfirm: string;
  replaceConfirm: string;
  coaches: { create: number; update: number };
  batches: { create: number; update: number };
  students: { create: number; update: number; unchanged: number };
  studentUpdates: { name: string; fields: string[] }[];
  replaceWouldDelete: {
    attendance: number;
    payments: number;
    notes: number;
    enrollments: number;
    installments: number;
    students: number;
    batches: number;
    coaches: number;
  };
};

export const initialsColor = (name: string) => {
  const palette = [
    "bg-teal-500/20 text-teal-300",
    "bg-blue-500/20 text-blue-400",
    "bg-amber-500/20 text-amber-400",
    "bg-rose-500/20 text-rose-400",
    "bg-violet-500/20 text-violet-400",
    "bg-cyan-500/20 text-cyan-400",
  ];
  return palette[name.charCodeAt(0) % palette.length];
};

export const initialsOf = (name: string) =>
  name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export const inr = (n: number) => "₹" + n.toLocaleString("en-IN");
