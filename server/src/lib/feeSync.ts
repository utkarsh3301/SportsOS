import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "./prisma.js";
import {
  addMonths,
  buildMonthSchedule,
  daysBetween,
  monthLabelFromDate,
  parseMonthLabel,
  studentFeeFieldsFromInstallment,
} from "./fees.js";

type FeeDb = PrismaClient | Prisma.TransactionClient;

export {
  monthLabelFromDate,
  parseMonthLabel,
  addMonths,
  buildMonthSchedule,
  daysBetween,
  studentFeeFieldsFromInstallment,
} from "./fees.js";

/** Blank is missing. 0 is a real fee. */
export function optionalRupees(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n);
}

/** Refresh overdue flags, then sync student.fee* from the next open installment. */
export async function refreshStudentFeeState(studentId: string, db: FeeDb = prisma) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const openWhere = {
    studentId,
    status: { in: ["pending", "overdue"] },
    enrollment: { status: { in: ["active", "completed"] } },
  };
  const open = await db.feeInstallment.findMany({
    where: openWhere,
    orderBy: { dueDate: "asc" },
  });

  for (const inst of open) {
    const days = daysBetween(inst.dueDate, today);
    const status = days > 0 ? "overdue" : "pending";
    if (inst.status !== status || inst.daysOverdue !== days) {
      await db.feeInstallment.update({
        where: { id: inst.id },
        data: { status, daysOverdue: days },
      });
    }
  }

  const next = await db.feeInstallment.findFirst({
    where: openWhere,
    orderBy: { dueDate: "asc" },
  });

  if (!next) {
    const last = await db.feeInstallment.findFirst({
      where: { studentId },
      orderBy: { dueDate: "desc" },
    });
    await db.student.update({
      where: { id: studentId },
      data: {
        feeStatus: "paid",
        daysOverdue: 0,
        ...(last ? { feeAmount: last.amount } : {}),
      },
    });
  } else {
    const fields = studentFeeFieldsFromInstallment({
      status: next.status === "overdue" || next.daysOverdue > 0 ? "overdue" : "pending",
      amount: next.amount,
      daysOverdue: next.daysOverdue,
    });
    await db.student.update({
      where: { id: studentId },
      data: fields,
    });
  }

  const enrollments = await db.feeEnrollment.findMany({
    where: { studentId, status: "active" },
    include: { installments: true },
  });
  for (const en of enrollments) {
    if (en.installments.length && en.installments.every((i) => i.status === "paid")) {
      await db.feeEnrollment.update({
        where: { id: en.id },
        data: { status: "completed" },
      });
    }
  }
}

const feePackageDefaults = [
    {
      name: "Monthly",
      description: "1-month fee structure - ₹15,000",
      months: 1,
      monthlyAmount: 15000,
    },
    {
      name: "Quarterly",
      description: "3-month fee structure - ₹14,000/mo (₹42,000 total)",
      months: 3,
      monthlyAmount: 14000,
    },
    {
      name: "Half year",
      description: "6-month fee structure - ₹13,000/mo (₹78,000 total)",
      months: 6,
      monthlyAmount: 13000,
    },
    {
      name: "Annual",
      description: "1-year fee structure - ₹12,000/mo (₹1,44,000 total)",
      months: 12,
      monthlyAmount: 12000,
    },
  ];

/** Create a package for 1, 3, 6, and 12 months only when that duration is missing. Does not change existing rows. */
export async function ensureDefaultFeePackages() {
  for (const d of feePackageDefaults) {
    const existing = await prisma.feePackage.findFirst({
      where: { months: d.months },
      orderBy: { createdAt: "asc" },
    });
    if (existing) continue;
    await prisma.feePackage.create({
      data: {
        ...d,
        totalAmount: d.monthlyAmount * d.months,
        active: true,
      },
    });
  }
}

export async function previewFeePackageAmountSync() {
  const plan: { action: "create" | "update"; months: number; name: string; fromAmount?: number; toAmount: number }[] = [];
  for (const d of feePackageDefaults) {
    const existing = await prisma.feePackage.findFirst({
      where: { months: d.months },
      orderBy: { createdAt: "asc" },
    });
    if (!existing) {
      plan.push({ action: "create", months: d.months, name: d.name, toAmount: d.monthlyAmount });
      continue;
    }
    if (
      existing.name !== d.name ||
      existing.description !== d.description ||
      existing.monthlyAmount !== d.monthlyAmount ||
      existing.totalAmount !== d.monthlyAmount * d.months ||
      existing.active !== true
    ) {
      plan.push({
        action: "update",
        months: d.months,
        name: d.name,
        fromAmount: existing.monthlyAmount,
        toAmount: d.monthlyAmount,
      });
    }
  }
  return plan;
}

/** Overwrite the earliest package of each standard duration. Used only by the maintenance script. */
export async function applyFeePackageAmountSync() {
  let changed = 0;
  for (const d of feePackageDefaults) {
    const existing = await prisma.feePackage.findFirst({
      where: { months: d.months },
      orderBy: { createdAt: "asc" },
    });
    if (!existing) {
      await prisma.feePackage.create({
        data: { ...d, totalAmount: d.monthlyAmount * d.months, active: true },
      });
      changed += 1;
      continue;
    }
    await prisma.feePackage.update({
      where: { id: existing.id },
      data: {
        name: d.name,
        description: d.description,
        monthlyAmount: d.monthlyAmount,
        totalAmount: d.monthlyAmount * d.months,
        active: true,
      },
    });
    changed += 1;
  }
  return changed;
}

/** Ensure a Head Coach specialty has the isHeadCoach privilege */
export async function ensureHeadCoachFlags() {
  await prisma.coach.updateMany({
    where: {
      specialty: { contains: "Head Coach", mode: "insensitive" },
      isHeadCoach: false,
    },
    data: { isHeadCoach: true },
  });
}

export type FeePlanInput = {
  packageId?: string | null;
  packageName?: string | null;
  months?: number | null;
  monthlyAmount?: number | null;
  startMonth?: string | null;
};

export type EnrolledFeePlan = {
  id: string;
  studentId: string;
  packageId: string | null;
  packageName: string;
  months: number;
  monthlyAmount: number;
  totalAmount: number;
  startMonth: string;
  endMonth: string;
  status: string;
  installments: {
    id: string;
    enrollmentId: string;
    studentId: string;
    monthLabel: string;
    dueDate: Date;
    amount: number;
    status: string;
    daysOverdue: number;
    paidAt: Date | null;
  }[];
};

/**
 * Cancel prior active enrollments and create a new package schedule
 * (monthly installments from startMonth through package end).
 */
export async function enrollStudentOnFeePlan(
  studentId: string,
  input: FeePlanInput,
  fallbackMonthlyAmount = 15000
): Promise<EnrolledFeePlan> {
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student) throw new Error("Student not found");

  let packageName = String(input.packageName || "").trim();
  let months = Math.max(1, Number(input.months) || 1);
  const explicitAmount = optionalRupees(input.monthlyAmount);
  let monthlyAmount =
    explicitAmount ??
    (Number.isFinite(student.feeAmount) && student.feeAmount >= 0
      ? student.feeAmount
      : fallbackMonthlyAmount);
  let packageId: string | null = input.packageId ? String(input.packageId) : null;

  if (packageId) {
    const pkg = await prisma.feePackage.findUnique({ where: { id: packageId } });
    if (!pkg) throw new Error("Package not found");
    if (!packageName) packageName = pkg.name;
    months = pkg.months;
    // Keep a per-student amount when it was sent, including ₹0. Package amount is only the default.
    if (explicitAmount == null) monthlyAmount = pkg.monthlyAmount;
  }
  if (!packageName) {
    packageName =
      months === 12 ? "1 year" : months === 1 ? "Monthly" : `${months}-month package`;
  }

  const startMonth = String(input.startMonth || monthLabelFromDate(new Date()));
  const schedule = buildMonthSchedule(startMonth, months);
  const endMonth = schedule[schedule.length - 1]?.monthLabel || startMonth;
  const totalAmount = monthlyAmount * months;

  await prisma.feeEnrollment.updateMany({
    where: { studentId, status: "active" },
    data: { status: "cancelled" },
  });

  // Drop unpaid installments from cancelled enrollments so dues board stays clean
  await prisma.feeInstallment.deleteMany({
    where: {
      studentId,
      status: { in: ["pending", "overdue"] },
      enrollment: { status: "cancelled" },
    },
  });

  const enrollment = await prisma.feeEnrollment.create({
    data: {
      studentId,
      packageId,
      packageName,
      months,
      monthlyAmount,
      totalAmount,
      startMonth,
      endMonth,
      status: "active",
      installments: {
        create: schedule.map((s) => ({
          studentId,
          monthLabel: s.monthLabel,
          dueDate: s.dueDate,
          amount: monthlyAmount,
          status: "pending",
          daysOverdue: 0,
        })),
      },
    },
    include: { installments: { orderBy: { dueDate: "asc" } } },
  });

  await prisma.student.update({
    where: { id: studentId },
    data: { feeAmount: monthlyAmount },
  });

  await refreshStudentFeeState(studentId);

  return enrollment;
}

/**
 * Record that a month's fee was received.
 * If that month has no installment, one is created and marked paid (amount may be ₹0).
 */
export async function recordFeeReceived(
  studentId: string,
  monthLabel?: string,
  method = "cash"
) {
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student) throw new Error("Student not found");

  const month = canonMonth(String(monthLabel || monthLabelFromDate(new Date())));
  const dueDate = parseMonthLabel(month);
  const existing = await prisma.feeInstallment.findFirst({
    where: { studentId, monthLabel: month },
    orderBy: { dueDate: "desc" },
  });

  if (existing?.status === "paid") {
    await refreshStudentFeeState(studentId);
    return { ok: true as const, alreadyRecorded: true, month, amount: existing.amount };
  }

  const active = await prisma.feeEnrollment.findFirst({
    where: { studentId, status: "active" },
    orderBy: { createdAt: "desc" },
  });
  const amount =
    existing?.amount ??
    active?.monthlyAmount ??
    (Number.isFinite(student.feeAmount) && student.feeAmount >= 0 ? student.feeAmount : 0);

  let installmentId = existing?.id;
  if (!installmentId) {
    let enrollmentId = active?.id;
    if (!enrollmentId) {
      const created = await prisma.feeEnrollment.create({
        data: {
          studentId,
          packageName: "Recorded receipt",
          months: 1,
          monthlyAmount: amount,
          totalAmount: amount,
          startMonth: month,
          endMonth: month,
          status: "completed",
        },
      });
      enrollmentId = created.id;
    }
    const createdInst = await prisma.feeInstallment.create({
      data: {
        enrollmentId,
        studentId,
        monthLabel: month,
        dueDate,
        amount,
        status: "pending",
        daysOverdue: 0,
      },
    });
    installmentId = createdInst.id;
  }

  const payment = await prisma.feePayment.create({
    data: {
      studentId,
      amount,
      method,
      month,
      note: `Fee received ${month}`,
      installmentId,
    },
  });
  await prisma.feeInstallment.update({
    where: { id: installmentId },
    data: { status: "paid", daysOverdue: 0, paidAt: payment.paidAt, amount },
  });
  await refreshStudentFeeState(studentId);
  return { ok: true as const, alreadyRecorded: false, month, amount };
}

/** True when request body asks to create/replace a fee plan */
export function shouldEnrollFeeFromBody(body: Record<string, unknown>): boolean {
  if (body.enrollFee === false || body.enrollFee === "false") return false;
  if (body.enrollFee === true || body.enrollFee === "true") return true;
  if (body.packageId) return true;
  if (body.feeMonths != null || body.months != null) return true;
  if (body.feePlan && typeof body.feePlan === "object") return true;
  return false;
}

export function feeRatesFromBody(body: Record<string, unknown>, fallbacks?: {
  feeRate1?: number;
  feeRate3?: number;
  feeRate6?: number;
  feeRate12?: number;
}) {
  const nested =
    body.feeRates && typeof body.feeRates === "object"
      ? (body.feeRates as Record<string, unknown>)
      : {};
  const pick = (keys: string[], fallback: number) => {
    for (const k of keys) {
      const fromBody = optionalRupees(body[k]);
      if (fromBody != null) return fromBody;
      const fromNested = optionalRupees(nested[k]);
      if (fromNested != null) return fromNested;
    }
    return fallback;
  };
  return {
    feeRate1: pick(["feeRate1", "m1"], fallbacks?.feeRate1 ?? 15000),
    feeRate3: pick(["feeRate3", "m3"], fallbacks?.feeRate3 ?? 14000),
    feeRate6: pick(["feeRate6", "m6"], fallbacks?.feeRate6 ?? 13000),
    feeRate12: pick(["feeRate12", "m12"], fallbacks?.feeRate12 ?? 12000),
  };
}

export function rateForMonths(
  months: number,
  rates: { feeRate1: number; feeRate3: number; feeRate6: number; feeRate12: number }
) {
  if (months >= 12) return rates.feeRate12;
  if (months >= 6) return rates.feeRate6;
  if (months >= 3) return rates.feeRate3;
  return rates.feeRate1;
}

export function feePlanInputFromBody(body: Record<string, unknown>): FeePlanInput {
  const nested =
    body.feePlan && typeof body.feePlan === "object"
      ? (body.feePlan as Record<string, unknown>)
      : {};
  const months = Number(nested.months ?? body.feeMonths ?? body.months) || undefined;
  let monthlyAmount = optionalRupees(nested.monthlyAmount ?? body.monthlyAmount ?? body.feeAmount);
  // If amount not sent, derive from this student's rate card fields on the body
  if (monthlyAmount == null && months) {
    const rates = feeRatesFromBody(body);
    monthlyAmount = rateForMonths(months, rates);
  }
  return {
    packageId: (nested.packageId ?? body.packageId) as string | null | undefined,
    packageName: (nested.packageName ?? body.packageName) as string | null | undefined,
    months,
    monthlyAmount,
    startMonth: String(nested.startMonth ?? body.startMonth ?? "") || undefined,
  };
}

export type FeeLedgerMonth = {
  monthLabel: string;
  amount: number;
  status: "paid" | "pending" | "overdue" | "upcoming";
  paidAt: string | null;
  /** Active receipt for this month, when one exists. Null once that receipt is reversed. */
  paymentId: string | null;
};

export type FeeLedgerRow = {
  studentId: string;
  studentName: string;
  parentName: string;
  parentPhone: string;
  monthlyAmount: number;
  toCollect: number;
  received: number;
  openMonths: number;
  months: FeeLedgerMonth[];
};

export type FeeLedger = {
  asOfMonth: string;
  toCollect: number;
  received: number;
  peopleToCollect: number;
  peopleClear: number;
  rows: FeeLedgerRow[];
};

function monthIndex(d: Date) {
  return d.getFullYear() * 12 + d.getMonth();
}

function canonMonth(label: string) {
  return monthLabelFromDate(parseMonthLabel(label));
}

/** Month-by-month fee history and what is still to collect, for admin and head coach. */
export async function buildFeeLedger(): Promise<FeeLedger> {
  const today = new Date();
  const current = new Date(today.getFullYear(), today.getMonth(), 1);
  const currentIdx = monthIndex(current);

  const students = await prisma.student.findMany({ orderBy: { name: "asc" } });
  await Promise.all(students.map((s) => refreshStudentFeeState(s.id).catch(() => undefined)));

  const [installments, enrollments, activePayments] = await Promise.all([
    prisma.feeInstallment.findMany({
      where: {
        OR: [
          { enrollment: { status: { in: ["active", "completed"] } } },
          { status: "paid" },
        ],
      },
      include: { payment: true },
    }),
    prisma.feeEnrollment.findMany({
      where: { status: "active" },
      orderBy: { createdAt: "desc" },
    }),
    prisma.feePayment.findMany({
      where: { reversedAt: null, installmentId: null },
      select: { id: true, studentId: true, month: true },
    }),
  ]);

  const instByStudent = new Map<string, typeof installments>();
  for (const inst of installments) {
    const list = instByStudent.get(inst.studentId) || [];
    list.push(inst);
    instByStudent.set(inst.studentId, list);
  }
  const enrollByStudent = new Map<string, (typeof enrollments)[number]>();
  for (const en of enrollments) {
    if (!enrollByStudent.has(en.studentId)) enrollByStudent.set(en.studentId, en);
  }

  const rows: FeeLedgerRow[] = students.map((student) => {
    const mine = instByStudent.get(student.id) || [];
    const enroll = enrollByStudent.get(student.id);
    const monthlyAmount = enroll?.monthlyAmount ?? Math.max(0, student.feeAmount || 0);
    const byLabel = new Map<string, (typeof mine)[number]>();
    for (const inst of mine) {
      const label = canonMonth(inst.monthLabel);
      const prev = byLabel.get(label);
      if (!prev || inst.status === "paid") byLabel.set(label, inst);
    }

    let start = enroll ? parseMonthLabel(enroll.startMonth) : current;
    let end = enroll ? parseMonthLabel(enroll.endMonth) : current;
    for (const inst of byLabel.values()) {
      if (inst.dueDate < start) start = inst.dueDate;
      if (inst.dueDate > end) end = inst.dueDate;
    }
    if (monthIndex(end) < currentIdx) end = current;

    const months: FeeLedgerMonth[] = [];
    for (let cursor = new Date(start.getFullYear(), start.getMonth(), 1); monthIndex(cursor) <= monthIndex(end); cursor = addMonths(cursor, 1)) {
      const label = monthLabelFromDate(cursor);
      const inst = byLabel.get(label);
      const idx = monthIndex(cursor);
      const amount = inst?.amount ?? monthlyAmount;
      if (inst?.status === "paid") {
        let paymentId: string | null = null;
        if (inst.payment && !inst.payment.reversedAt) paymentId = inst.payment.id;
        if (!paymentId) {
          const loose = activePayments.filter(
            (p) => p.studentId === student.id && p.month && canonMonth(p.month) === label
          );
          if (loose.length === 1) paymentId = loose[0].id;
        }
        months.push({
          monthLabel: label,
          amount,
          status: "paid",
          paidAt: inst.paidAt ? inst.paidAt.toISOString() : null,
          paymentId,
        });
        continue;
      }
      if (idx > currentIdx) {
        months.push({ monthLabel: label, amount, status: "upcoming", paidAt: null, paymentId: null });
        continue;
      }
      const overdue = inst?.status === "overdue" || (inst?.daysOverdue || 0) > 0 || idx < currentIdx;
      months.push({
        monthLabel: label,
        amount,
        status: overdue ? "overdue" : "pending",
        paidAt: null,
        paymentId: null,
      });
    }

    const open = months.filter((m) => m.status === "pending" || m.status === "overdue");
    const paid = months.filter((m) => m.status === "paid");
    return {
      studentId: student.id,
      studentName: student.name,
      parentName: student.parentName || "",
      parentPhone: student.parentPhone || "",
      monthlyAmount,
      toCollect: open.reduce((sum, m) => sum + m.amount, 0),
      received: paid.reduce((sum, m) => sum + m.amount, 0),
      openMonths: open.length,
      months,
    };
  });

  rows.sort((a, b) => b.toCollect - a.toCollect || a.studentName.localeCompare(b.studentName));
  const peopleToCollect = rows.filter((r) => r.openMonths > 0).length;
  return {
    asOfMonth: monthLabelFromDate(current),
    toCollect: rows.reduce((sum, r) => sum + r.toCollect, 0),
    received: rows.reduce((sum, r) => sum + r.received, 0),
    peopleToCollect,
    peopleClear: rows.length - peopleToCollect,
    rows,
  };
}
