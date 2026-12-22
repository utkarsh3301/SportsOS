import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { ageFromDob, mapBatch, mapCoach, mapStudent } from "../lib/mappers.js";
import {
  attendanceByBatchWeeks,
  attendanceGrid,
  AttendanceWriteError,
  liveAttendancePctByStudent,
  monthlyRevenueFromPayments,
  parseSessionDate,
  recentActivityFeed,
  todayAttendanceStats,
  writeAttendanceMarks,
} from "../lib/attendance.js";
import { getDefaultPin, hashPin, requireAuth } from "../lib/auth.js";
import {
  syncCoachAccess,
  syncParentAccess,
  studentLinkedToParentPhone,
  coachLinkedToPhone,
  optionalInitialPin,
  resetParentPinForStudent,
} from "../lib/ensureUser.js";
import { applyParentImportHttp, optionalImportFile, previewParentImportHttp } from "./parentImport.js";
import { normalizePhone } from "../lib/auth.js";
import { normalizeEmail } from "../lib/email.js";
import {
  buildFeeLedger,
  enrollStudentOnFeePlan,
  ensureDefaultFeePackages,
  feePlanInputFromBody,
  feeRatesFromBody,
  monthLabelFromDate,
  optionalRupees,
  recordFeeReceived,
  refreshStudentFeeState,
  shouldEnrollFeeFromBody,
} from "../lib/feeSync.js";
import { FeeActionError, mapFeePayment, reverseFeePayment } from "../lib/feeReversal.js";

export const api = Router();

api.get("/health", (_req, res) => {
  res.json({ ok: true, service: "twinoxis-sportsos-api", time: new Date().toISOString() });
});

/** All academy admin routes below require Internal Team (admin) JWT */
api.use(requireAuth("admin"));

/** Parent login import. Preview writes nothing. Apply requires APPLY PARENT IMPORT and the ticked rows. */
api.post("/parents/import/preview", optionalImportFile, (req, res) => previewParentImportHttp(req, res));
api.post("/parents/import/apply", optionalImportFile, (req, res) => applyParentImportHttp(req, res));

// ─── Snapshot / Dashboard ───────────────────────────────────────────
api.get("/snapshot", async (_req, res) => {
  const [academy, coaches, batches, students, monthlyRevenueSeries, recentActivity, todayAtt, attendanceByBatch] =
    await Promise.all([
      prisma.academy.findFirst(),
      prisma.coach.findMany({ orderBy: { name: "asc" } }),
      prisma.batch.findMany({ include: { _count: { select: { students: true } }, coach: true }, orderBy: { name: "asc" } }),
      prisma.student.findMany({ orderBy: { name: "asc" } }),
      monthlyRevenueFromPayments(),
      recentActivityFeed(6),
      todayAttendanceStats(),
      attendanceByBatchWeeks(),
    ]);

  const pctByStudent = await liveAttendancePctByStudent(students.map((s) => s.id));
  const mappedStudents = students.map((s) => {
    const mapped = mapStudent(s);
    const live = pctByStudent.get(s.id);
    return live == null ? mapped : { ...mapped, attendancePct: live };
  });
  const paid = mappedStudents.filter((s) => s.feeStatus === "paid");
  const overdue1 = mappedStudents.filter((s) => s.feeStatus === "overdue1");
  const overdue8 = mappedStudents.filter((s) => s.feeStatus === "overdue8");
  const currentMonthRevenue = monthlyRevenueSeries[monthlyRevenueSeries.length - 1]?.revenue ?? 0;
  const overdueAmount = [...overdue1, ...overdue8].reduce((a, s) => a + s.feeAmount, 0);

  res.json({
    academyName: academy?.name ?? "TwinOxis Sports Academy",
    academy,
    coaches: coaches.map(mapCoach),
    batches: batches.map(mapBatch),
    students: mappedStudents,
    aggregates: {
      totalStudents: mappedStudents.length,
      monthlyRevenue: currentMonthRevenue,
      overdueAmount,
      overdueCount: overdue1.length + overdue8.length,
      paidCount: paid.length,
      overdue1Count: overdue1.length,
      overdue8Count: overdue8.length,
      monthlyRevenueSeries,
      todayAttendance: todayAtt,
      attendanceByBatch,
      recentActivity,
    },
  });
});

// ─── Academy ────────────────────────────────────────────────────────
api.get("/academy", async (_req, res) => {
  const academy = await prisma.academy.findFirst();
  res.json(academy);
});

api.put("/academy", async (req, res) => {
  const existing = await prisma.academy.findFirst();
  const data = {
    name: req.body.name,
    phone: req.body.phone,
    address: req.body.address,
    program: req.body.program,
  };
  const academy = existing
    ? await prisma.academy.update({ where: { id: existing.id }, data })
    : await prisma.academy.create({ data: { ...data, name: data.name || "TwinOxis Sports Academy" } });
  res.json(academy);
});

// ─── Coaches ────────────────────────────────────────────────────────
api.get("/coaches", async (_req, res) => {
  const rows = await prisma.coach.findMany({ orderBy: { name: "asc" } });
  res.json(rows.map(mapCoach));
});

api.post("/coaches", async (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name required" });
  const phone = normalizePhone(req.body.phone);
  if (!phone || phone.length < 10) {
    return res.status(400).json({ error: "Valid 10-digit coach phone required for portal login" });
  }
  const initials = name.split(" ").map((p: string) => p[0]).slice(0, 2).join("").toUpperCase();
  const email = normalizeEmail(req.body.email);
  const row = await prisma.coach.create({
    data: {
      name,
      phone,
      email,
      specialty: req.body.specialty || null,
      initials,
      salaryMonthly: Number(req.body.salaryMonthly) || 0,
      status: req.body.status === "inactive" ? "inactive" : "active",
      isHeadCoach: Boolean(req.body.isHeadCoach),
      joinDate: req.body.joinDate ? new Date(req.body.joinDate) : new Date(),
      notes: req.body.notes || null,
    },
  });
  try {
    await syncCoachAccess({
      coachId: row.id,
      name: row.name,
      oldPhone: null,
      newPhone: row.phone,
      email: row.email,
    });
  } catch (e) {
    console.warn("ensureCoachUser:", e);
  }
  res.status(201).json(mapCoach(row));
});

api.put("/coaches/:id", async (req, res) => {
  const name = req.body.name != null ? String(req.body.name).trim() : undefined;
  try {
    const existing = await prisma.coach.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Coach not found" });

    const phoneUpdate =
      req.body.phone !== undefined
        ? (() => {
            const phone = normalizePhone(req.body.phone);
            if (!phone || phone.length < 10) {
              throw new Error("phone_invalid");
            }
            return phone;
          })()
        : undefined;
    const emailUpdate =
      req.body.email !== undefined ? normalizeEmail(req.body.email) : undefined;
    const row = await prisma.coach.update({
      where: { id: req.params.id },
      data: {
        ...(name != null ? { name, initials: name.split(" ").map((p: string) => p[0]).slice(0, 2).join("").toUpperCase() } : {}),
        ...(phoneUpdate !== undefined ? { phone: phoneUpdate } : {}),
        ...(emailUpdate !== undefined ? { email: emailUpdate } : {}),
        ...(req.body.specialty !== undefined ? { specialty: req.body.specialty } : {}),
        ...(req.body.salaryMonthly !== undefined ? { salaryMonthly: Number(req.body.salaryMonthly) || 0 } : {}),
        ...(req.body.status !== undefined
          ? { status: req.body.status === "inactive" ? "inactive" : "active" }
          : {}),
        ...(req.body.isHeadCoach !== undefined ? { isHeadCoach: Boolean(req.body.isHeadCoach) } : {}),
        ...(req.body.joinDate !== undefined
          ? { joinDate: req.body.joinDate ? new Date(req.body.joinDate) : null }
          : {}),
        ...(req.body.notes !== undefined ? { notes: req.body.notes } : {}),
      },
    });
    try {
      await syncCoachAccess({
        coachId: row.id,
        name: row.name,
        oldPhone: existing.phone,
        newPhone: row.phone,
        email: row.email,
      });
    } catch (e) {
      console.warn("ensureCoachUser:", e);
    }
    res.json(mapCoach(row));
  } catch (e) {
    if (e instanceof Error && e.message === "phone_invalid") {
      return res.status(400).json({ error: "Valid 10-digit coach phone required" });
    }
    res.status(404).json({ error: "Coach not found" });
  }
});

api.delete("/coaches/:id", async (req, res) => {
  try {
    const existing = await prisma.coach.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Coach not found" });
    await prisma.coach.delete({ where: { id: req.params.id } });
    try {
      await syncCoachAccess({
        coachId: existing.id,
        name: existing.name,
        oldPhone: existing.phone,
        newPhone: null,
      });
    } catch (e) {
      console.warn("syncCoachAccess:", e);
    }
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Coach not found" });
  }
});

// ─── Batches ────────────────────────────────────────────────────────
api.get("/batches", async (_req, res) => {
  const rows = await prisma.batch.findMany({
    include: { _count: { select: { students: true } }, coach: true },
    orderBy: { name: "asc" },
  });
  res.json(rows.map(mapBatch));
});

api.post("/batches", async (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name required" });
  const row = await prisma.batch.create({
    data: {
      name,
      ageGroup: req.body.ageGroup || "Open",
      schedule: req.body.schedule || null,
      time: req.body.time || null,
      venue: req.body.venue || "TwinOxis Ground",
      capacity: Number(req.body.capacity) || 20,
      monthlyFee: optionalRupees(req.body.monthlyFee) ?? 15000,
      coachId: req.body.coachId || null,
    },
    include: { _count: { select: { students: true } } },
  });
  res.status(201).json(mapBatch(row));
});

api.put("/batches/:id", async (req, res) => {
  try {
    const row = await prisma.batch.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.name != null ? { name: String(req.body.name).trim() } : {}),
        ...(req.body.ageGroup !== undefined ? { ageGroup: req.body.ageGroup } : {}),
        ...(req.body.schedule !== undefined ? { schedule: req.body.schedule } : {}),
        ...(req.body.time !== undefined ? { time: req.body.time } : {}),
        ...(req.body.venue !== undefined ? { venue: req.body.venue } : {}),
        ...(req.body.capacity !== undefined ? { capacity: Number(req.body.capacity) } : {}),
        ...(req.body.monthlyFee !== undefined ? { monthlyFee: Number(req.body.monthlyFee) } : {}),
        ...(req.body.coachId !== undefined ? { coachId: req.body.coachId || null } : {}),
      },
      include: { _count: { select: { students: true } } },
    });
    res.json(mapBatch(row));
  } catch {
    res.status(404).json({ error: "Batch not found" });
  }
});

api.delete("/batches/:id", async (req, res) => {
  try {
    await prisma.student.updateMany({ where: { batchId: req.params.id }, data: { batchId: null } });
    await prisma.batch.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Batch not found" });
  }
});

// ─── Students ───────────────────────────────────────────────────────
api.get("/students", async (req, res) => {
  const where: Record<string, unknown> = {};
  if (req.query.batchId) where.batchId = String(req.query.batchId);
  if (req.query.feeStatus) where.feeStatus = String(req.query.feeStatus);
  if (req.query.q) {
    where.name = { contains: String(req.query.q), mode: "insensitive" };
  }
  const rows = await prisma.student.findMany({ where, orderBy: { name: "asc" } });
  res.json(rows.map(mapStudent));
});

api.get("/students/:id", async (req, res) => {
  const row = await prisma.student.findUnique({
    where: { id: req.params.id },
    include: {
      payments: { orderBy: { paidAt: "desc" }, take: 12 },
      notes: { orderBy: { createdAt: "desc" }, take: 10 },
      feeEnrollments: {
        where: { status: "active" },
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { installments: { orderBy: { dueDate: "asc" } } },
      },
    },
  });
  if (!row) return res.status(404).json({ error: "Student not found" });
  const active = row.feeEnrollments[0];
  res.json({
    ...mapStudent(row),
    payments: row.payments.map(mapFeePayment),
    notes: row.notes,
    activeEnrollment: active
      ? {
          id: active.id,
          packageId: active.packageId,
          packageName: active.packageName,
          months: active.months,
          monthlyAmount: active.monthlyAmount,
          totalAmount: active.totalAmount,
          startMonth: active.startMonth,
          endMonth: active.endMonth,
          status: active.status,
          paidCount: active.installments.filter((i) => i.status === "paid").length,
          dueCount: active.installments.filter((i) => i.status !== "paid").length,
          installments: active.installments.map(mapInstallment),
        }
      : null,
  });
});

api.post("/students", async (req, res) => {
  const pinRead = optionalInitialPin(req.body.parentPin);
  if (pinRead.error) return res.status(400).json({ error: pinRead.error });
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name required" });
  const parentPhone = normalizePhone(req.body.parentPhone);
  if (!parentPhone || parentPhone.length < 10) {
    return res.status(400).json({
      error: "Valid 10-digit parent WhatsApp required - this creates the parent portal login",
    });
  }
  const dob = req.body.dob ? new Date(req.body.dob) : null;
  const rates = feeRatesFromBody(req.body);
  const parentEmail = normalizeEmail(req.body.parentEmail);
  const row = await prisma.student.create({
    data: {
      name,
      dob,
      age: ageFromDob(dob) ?? (Number(req.body.age) || 12),
      parentName: req.body.parentName || null,
      parentPhone,
      parentEmail,
      role: req.body.role || null,
      feeStatus: req.body.feeStatus || "paid",
      feeAmount: optionalRupees(req.body.feeAmount) ?? rates.feeRate1,
      feeRate1: rates.feeRate1,
      feeRate3: rates.feeRate3,
      feeRate6: rates.feeRate6,
      feeRate12: rates.feeRate12,
      daysOverdue: Number(req.body.daysOverdue) || 0,
      attendancePct: Number(req.body.attendancePct) || 90,
      batting: Number(req.body.scores?.batting ?? req.body.batting ?? 3) || 3,
      bowling: Number(req.body.scores?.bowling ?? req.body.bowling ?? 3) || 3,
      fielding: Number(req.body.scores?.fielding ?? req.body.fielding ?? 3) || 3,
      fitness: Number(req.body.scores?.fitness ?? req.body.fitness ?? 3) || 3,
      temperament: Number(req.body.scores?.temperament ?? req.body.temperament ?? 3) || 3,
      joinDate: req.body.joinDate ? new Date(req.body.joinDate) : new Date(),
      medicalNotes: req.body.medicalNotes || null,
      batchId: req.body.batchId || null,
      bowlingSpeeds: req.body.lastBowlingSpeed || undefined,
    },
  });
  try {
    await syncParentAccess({
      oldPhone: null,
      newPhone: row.parentPhone,
      parentName: row.parentName,
      parentEmail: row.parentEmail,
      initialPin: pinRead.pin,
    });
  } catch (e) {
    console.warn("ensureParentUser:", e);
  }

  let activeEnrollment = null;
  if (shouldEnrollFeeFromBody(req.body)) {
    try {
      const enrollment = await enrollStudentOnFeePlan(row.id, feePlanInputFromBody(req.body));
      activeEnrollment = {
        id: enrollment.id,
        packageId: enrollment.packageId,
        packageName: enrollment.packageName,
        months: enrollment.months,
        monthlyAmount: enrollment.monthlyAmount,
        totalAmount: enrollment.totalAmount,
        startMonth: enrollment.startMonth,
        endMonth: enrollment.endMonth,
        status: enrollment.status,
        installments: enrollment.installments.map(mapInstallment),
      };
    } catch (e) {
      console.error("student create enroll fee:", e);
      return res.status(400).json({
        error: e instanceof Error ? e.message : "Student created but fee plan failed",
        student: mapStudent(row),
      });
    }
  }

  const fresh = await prisma.student.findUnique({ where: { id: row.id } });
  res.status(201).json({ ...mapStudent(fresh || row), activeEnrollment });
});

api.put("/students/:id", async (req, res) => {
  try {
    const pinRead = optionalInitialPin(req.body.parentPin);
    if (pinRead.error) return res.status(400).json({ error: pinRead.error });

    const existing = await prisma.student.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Student not found" });

    let nextParentPhone: string | undefined;
    if (req.body.parentPhone !== undefined) {
      const phone = normalizePhone(req.body.parentPhone);
      if (!phone || phone.length < 10) {
        return res.status(400).json({
          error: "Valid 10-digit parent WhatsApp required - this keeps the parent portal in sync",
        });
      }
      nextParentPhone = phone;
    }
    const nextParentEmail =
      req.body.parentEmail !== undefined ? normalizeEmail(req.body.parentEmail) : undefined;

    const dob = req.body.dob !== undefined ? (req.body.dob ? new Date(req.body.dob) : null) : undefined;
    const scores = req.body.scores || {};
    const row = await prisma.student.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.name != null ? { name: String(req.body.name).trim() } : {}),
        ...(dob !== undefined ? { dob, age: ageFromDob(dob) } : {}),
        ...(req.body.age !== undefined ? { age: Number(req.body.age) } : {}),
        ...(req.body.parentName !== undefined ? { parentName: req.body.parentName } : {}),
        ...(nextParentPhone !== undefined ? { parentPhone: nextParentPhone } : {}),
        ...(nextParentEmail !== undefined ? { parentEmail: nextParentEmail } : {}),
        ...(req.body.role !== undefined ? { role: req.body.role } : {}),
        ...(req.body.feeStatus !== undefined ? { feeStatus: req.body.feeStatus } : {}),
        ...(req.body.feeAmount !== undefined ? { feeAmount: Number(req.body.feeAmount) } : {}),
        ...(req.body.feeRate1 !== undefined ||
        req.body.feeRate3 !== undefined ||
        req.body.feeRate6 !== undefined ||
        req.body.feeRate12 !== undefined ||
        req.body.feeRates !== undefined
          ? feeRatesFromBody(req.body, {
              feeRate1: existing.feeRate1,
              feeRate3: existing.feeRate3,
              feeRate6: existing.feeRate6,
              feeRate12: existing.feeRate12,
            })
          : {}),
        ...(req.body.daysOverdue !== undefined ? { daysOverdue: Number(req.body.daysOverdue) } : {}),
        ...(req.body.attendancePct !== undefined ? { attendancePct: Number(req.body.attendancePct) } : {}),
        ...(scores.batting !== undefined || req.body.batting !== undefined
          ? { batting: Math.min(5, Math.max(1, Number(scores.batting ?? req.body.batting) || 3)) }
          : {}),
        ...(scores.bowling !== undefined || req.body.bowling !== undefined
          ? { bowling: Math.min(5, Math.max(1, Number(scores.bowling ?? req.body.bowling) || 3)) }
          : {}),
        ...(scores.fielding !== undefined || req.body.fielding !== undefined
          ? { fielding: Math.min(5, Math.max(1, Number(scores.fielding ?? req.body.fielding) || 3)) }
          : {}),
        ...(scores.fitness !== undefined || req.body.fitness !== undefined
          ? { fitness: Math.min(5, Math.max(1, Number(scores.fitness ?? req.body.fitness) || 3)) }
          : {}),
        ...(scores.temperament !== undefined || req.body.temperament !== undefined
          ? { temperament: Math.min(5, Math.max(1, Number(scores.temperament ?? req.body.temperament) || 3)) }
          : {}),
        ...(req.body.joinDate !== undefined ? { joinDate: req.body.joinDate ? new Date(req.body.joinDate) : null } : {}),
        ...(req.body.medicalNotes !== undefined ? { medicalNotes: req.body.medicalNotes } : {}),
        ...(req.body.batchId !== undefined ? { batchId: req.body.batchId || null } : {}),
      },
    });
    try {
      await syncParentAccess({
        oldPhone: existing.parentPhone,
        newPhone: row.parentPhone,
        parentName: row.parentName,
        parentEmail: row.parentEmail,
        initialPin: pinRead.pin,
      });
    } catch (e) {
      console.warn("ensureParentUser:", e);
    }

    let activeEnrollment = null;
    if (shouldEnrollFeeFromBody(req.body)) {
      try {
        const enrollment = await enrollStudentOnFeePlan(row.id, feePlanInputFromBody(req.body));
        activeEnrollment = {
          id: enrollment.id,
          packageId: enrollment.packageId,
          packageName: enrollment.packageName,
          months: enrollment.months,
          monthlyAmount: enrollment.monthlyAmount,
          totalAmount: enrollment.totalAmount,
          startMonth: enrollment.startMonth,
          endMonth: enrollment.endMonth,
          status: enrollment.status,
          installments: enrollment.installments.map(mapInstallment),
        };
      } catch (e) {
        console.error("student update enroll fee:", e);
        return res.status(400).json({
          error: e instanceof Error ? e.message : "Student updated but fee plan failed",
          student: mapStudent(row),
        });
      }
    } else {
      const current = await prisma.feeEnrollment.findFirst({
        where: { studentId: row.id, status: "active" },
        include: { installments: true },
      });
      if (current) {
        activeEnrollment = {
          id: current.id,
          packageId: current.packageId,
          packageName: current.packageName,
          months: current.months,
          monthlyAmount: current.monthlyAmount,
          totalAmount: current.totalAmount,
          startMonth: current.startMonth,
          endMonth: current.endMonth,
          status: current.status,
          installments: current.installments.map(mapInstallment),
        };
      }
    }

    const fresh = await prisma.student.findUnique({ where: { id: row.id } });
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...mapStudent(fresh || row), activeEnrollment });
  } catch {
    res.status(404).json({ error: "Student not found" });
  }
});

api.delete("/students/:id", async (req, res) => {
  try {
    const existing = await prisma.student.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Student not found" });
    await prisma.student.delete({ where: { id: req.params.id } });
    try {
      await syncParentAccess({
        oldPhone: existing.parentPhone,
        newPhone: null,
        parentName: existing.parentName,
      });
    } catch (e) {
      console.warn("syncParentAccess:", e);
    }
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Student not found" });
  }
});

// ─── Fees / Payments ────────────────────────────────────────────────
api.get("/payments", async (req, res) => {
  const where: Record<string, unknown> = {};
  if (req.query.studentId) where.studentId = String(req.query.studentId);
  const rows = await prisma.feePayment.findMany({
    where,
    include: { student: { select: { id: true, name: true } } },
    orderBy: { paidAt: "desc" },
    take: 100,
  });
  res.json(rows.map((row) => ({ ...mapFeePayment(row), studentName: row.student.name })));
});

api.post("/payments/:id/reverse", async (req, res) => {
  try {
    const result = await reverseFeePayment(
      String(req.params.id),
      { userId: req.user!.id, name: req.user!.name, role: req.user!.role },
      String(req.body?.reason ?? "")
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (e) {
    if (e instanceof FeeActionError) return res.status(e.status).json({ error: e.message });
    console.error("reverse payment:", e);
    res.status(500).json({ error: "Could not reverse payment" });
  }
});

api.post("/payments", async (req, res) => {
  const studentId = String(req.body.studentId || "");
  const amount = Number(req.body.amount);
  if (!studentId || !Number.isFinite(amount) || amount < 0) {
    return res.status(400).json({ error: "studentId and amount required (0 is allowed)" });
  }
  const payment = await prisma.feePayment.create({
    data: {
      studentId,
      amount,
      method: req.body.method || "cash",
      month: req.body.month || null,
      note: req.body.note || null,
      paidAt: req.body.paidAt ? new Date(req.body.paidAt) : new Date(),
    },
  });
  const markPaid = req.body.markPaid !== false && req.body.markPaid !== "false";
  if (markPaid) {
    await prisma.student.update({
      where: { id: studentId },
      data: { feeStatus: "paid", daysOverdue: 0 },
    });
  }
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json(payment);
});

api.delete("/payments/:id", async (req, res) => {
  try {
    await prisma.feePayment.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Payment not found" });
  }
});

// ─── Attendance ─────────────────────────────────────────────────────
api.get("/attendance", async (req, res) => {
  const date = req.query.date ? new Date(String(req.query.date)) : undefined;
  const batchId = req.query.batchId ? String(req.query.batchId) : undefined;
  const studentId = req.query.studentId ? String(req.query.studentId) : undefined;
  const rows = await prisma.attendanceRecord.findMany({
    where: {
      ...(date ? { date } : {}),
      ...(batchId ? { batchId } : {}),
      ...(studentId ? { studentId } : {}),
    },
    orderBy: { date: "desc" },
    take: 2000,
  });
  res.json(rows);
});

api.get("/attendance/grid/:studentId", async (req, res) => {
  const days = Math.min(90, Number(req.query.days) || 30);
  const grid = await attendanceGrid(req.params.studentId, days);
  res.json({ studentId: req.params.studentId, days, grid });
});

api.get("/attendance/analytics", async (_req, res) => {
  res.json({ byBatch: await attendanceByBatchWeeks() });
});

api.post("/attendance/bulk", async (req, res) => {
  try {
    const { date, iso } = parseSessionDate(req.body.date);
    const batchId = req.body.batchId || null;
    const marks: { studentId: string; status: string; note?: string }[] = req.body.marks || [];
    const result = await writeAttendanceMarks({ date, iso, batchId, marks });
    res.json(result);
  } catch (e) {
    if (e instanceof AttendanceWriteError) return res.status(e.status).json({ error: e.message });
    res.status(400).json({ error: "Could not save attendance" });
  }
});

// ─── Academy closures / holidays ────────────────────────────────────
api.get("/closures", async (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)) : undefined;
  const to = req.query.to ? new Date(String(req.query.to)) : undefined;
  if (from) from.setHours(0, 0, 0, 0);
  if (to) to.setHours(0, 0, 0, 0);
  const { listClosures } = await import("../lib/closures.js");
  res.json(await listClosures({ from, to, batchId: req.query.batchId ? String(req.query.batchId) : null }));
});

api.post("/closures", async (req, res) => {
  const dateStr = String(req.body.date || "").slice(0, 10);
  const title = String(req.body.title || "").trim();
  if (!dateStr || !title) return res.status(400).json({ error: "date and title required" });
  const date = new Date(dateStr);
  date.setHours(0, 0, 0, 0);
  const scope = req.body.scope === "batch" ? "batch" : "academy";
  const batchId = scope === "batch" ? String(req.body.batchId || "") : "";
  if (scope === "batch" && !batchId) return res.status(400).json({ error: "batchId required for batch scope" });

  const row = await prisma.academyClosure.upsert({
    where: { date_scope_batchId: { date, scope, batchId } },
    create: {
      date,
      title,
      reason: req.body.reason ? String(req.body.reason) : null,
      type: String(req.body.type || "holiday"),
      scope,
      batchId,
    },
    update: {
      title,
      reason: req.body.reason ? String(req.body.reason) : null,
      type: String(req.body.type || "holiday"),
    },
  });
  const { mapClosure } = await import("../lib/closures.js");
  res.status(201).json(mapClosure(row));
});

api.delete("/closures/:id", async (req, res) => {
  try {
    await prisma.academyClosure.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Closure not found" });
  }
});

api.delete("/attendance/:id", async (req, res) => {
  try {
    await prisma.attendanceRecord.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Record not found" });
  }
});

// ─── Notes ──────────────────────────────────────────────────────────
api.post("/notes", async (req, res) => {
  const studentId = String(req.body.studentId || "");
  const note = String(req.body.note || "").trim();
  if (!studentId || !note) return res.status(400).json({ error: "studentId and note required" });
  const row = await prisma.coachNote.create({
    data: { studentId, note, author: req.body.author || null },
  });
  res.status(201).json(row);
});

api.delete("/notes/:id", async (req, res) => {
  try {
    await prisma.coachNote.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Note not found" });
  }
});

// ─── Enquiries ──────────────────────────────────────────────────────
api.get("/enquiries", async (_req, res) => {
  res.json(await prisma.enquiry.findMany({ orderBy: { createdAt: "desc" } }));
});

api.post("/enquiries", async (req, res) => {
  const parentName = String(req.body.parentName || "").trim();
  const phone = String(req.body.phone || "").trim();
  if (!parentName || !phone) return res.status(400).json({ error: "parentName and phone required" });
  const row = await prisma.enquiry.create({
    data: {
      parentName,
      phone,
      childName: req.body.childName || null,
      childAge: req.body.childAge != null ? Number(req.body.childAge) : null,
      preferredBatch: req.body.preferredBatch || null,
      status: req.body.status || "new",
      notes: req.body.notes || null,
      trialDate: req.body.trialDate ? new Date(req.body.trialDate) : null,
    },
  });
  res.status(201).json(row);
});

api.put("/enquiries/:id", async (req, res) => {
  try {
    const row = await prisma.enquiry.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.parentName !== undefined ? { parentName: req.body.parentName } : {}),
        ...(req.body.phone !== undefined ? { phone: req.body.phone } : {}),
        ...(req.body.childName !== undefined ? { childName: req.body.childName } : {}),
        ...(req.body.childAge !== undefined ? { childAge: Number(req.body.childAge) } : {}),
        ...(req.body.preferredBatch !== undefined ? { preferredBatch: req.body.preferredBatch } : {}),
        ...(req.body.status !== undefined ? { status: req.body.status } : {}),
        ...(req.body.notes !== undefined ? { notes: req.body.notes } : {}),
        ...(req.body.trialDate !== undefined ? { trialDate: req.body.trialDate ? new Date(req.body.trialDate) : null } : {}),
      },
    });
    res.json(row);
  } catch {
    res.status(404).json({ error: "Enquiry not found" });
  }
});

api.delete("/enquiries/:id", async (req, res) => {
  try {
    await prisma.enquiry.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Enquiry not found" });
  }
});

// ─── Tournaments ────────────────────────────────────────────────────
function mapTournament(row: {
  id: string;
  name: string;
  startDate: Date;
  endDate: Date;
  format: string;
  venue: string | null;
  status: string;
  opponents: unknown;
  studentIds: unknown;
  matches: unknown;
}) {
  return {
    id: row.id,
    name: row.name,
    startDate: row.startDate.toISOString().slice(0, 10),
    endDate: row.endDate.toISOString().slice(0, 10),
    format: row.format,
    venue: row.venue || "",
    status: row.status as "upcoming" | "ongoing" | "completed",
    opponents: Array.isArray(row.opponents) ? (row.opponents as string[]) : [],
    studentIds: Array.isArray(row.studentIds) ? (row.studentIds as string[]) : [],
    matches: Array.isArray(row.matches) ? row.matches : [],
  };
}

api.get("/tournaments", async (_req, res) => {
  const rows = await prisma.tournament.findMany({ orderBy: { startDate: "desc" } });
  res.json(rows.map(mapTournament));
});

api.get("/tournaments/:id", async (req, res) => {
  const row = await prisma.tournament.findUnique({ where: { id: req.params.id } });
  if (!row) return res.status(404).json({ error: "Tournament not found" });
  res.json(mapTournament(row));
});

api.post("/tournaments", async (req, res) => {
  const name = String(req.body.name || "").trim();
  if (!name) return res.status(400).json({ error: "name required" });
  const startDate = new Date(req.body.startDate || new Date());
  const endDate = new Date(req.body.endDate || startDate);
  const today = new Date().toISOString().slice(0, 10);
  const start = startDate.toISOString().slice(0, 10);
  const end = endDate.toISOString().slice(0, 10);
  const status =
    req.body.status ||
    (end < today ? "completed" : start > today ? "upcoming" : "ongoing");

  const row = await prisma.tournament.create({
    data: {
      name,
      startDate,
      endDate,
      format: req.body.format || "T20",
      venue: req.body.venue || null,
      status,
      opponents: req.body.opponents || [],
      studentIds: req.body.studentIds || [],
      matches: req.body.matches || [],
    },
  });
  res.status(201).json(mapTournament(row));
});

api.put("/tournaments/:id", async (req, res) => {
  try {
    const existing = await prisma.tournament.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Tournament not found" });

    const row = await prisma.tournament.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.name != null ? { name: String(req.body.name).trim() } : {}),
        ...(req.body.startDate !== undefined ? { startDate: new Date(req.body.startDate) } : {}),
        ...(req.body.endDate !== undefined ? { endDate: new Date(req.body.endDate) } : {}),
        ...(req.body.format !== undefined ? { format: req.body.format } : {}),
        ...(req.body.venue !== undefined ? { venue: req.body.venue } : {}),
        ...(req.body.status !== undefined ? { status: req.body.status } : {}),
        ...(req.body.opponents !== undefined ? { opponents: req.body.opponents } : {}),
        ...(req.body.studentIds !== undefined ? { studentIds: req.body.studentIds } : {}),
        ...(req.body.matches !== undefined ? { matches: req.body.matches } : {}),
      },
    });
    res.json(mapTournament(row));
  } catch {
    res.status(404).json({ error: "Tournament not found" });
  }
});

api.delete("/tournaments/:id", async (req, res) => {
  try {
    await prisma.tournament.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Tournament not found" });
  }
});

// ─── Portal users (admin) ───────────────────────────────────────────
api.get("/users", async (_req, res) => {
  const rows = await prisma.user.findMany({ orderBy: [{ role: "asc" }, { name: "asc" }] });
  res.json(
    rows.map((u) => ({
      id: u.id,
      phone: u.phone,
      role: u.role,
      name: u.name,
      email: u.email || "",
      coachId: u.coachId,
      parentPhone: u.parentPhone,
      createdAt: u.createdAt.toISOString(),
    }))
  );
});

api.post("/users", async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const role = String(req.body.role || "").trim();
  const name = String(req.body.name || "").trim() || "User";
  const email = normalizeEmail(req.body.email);
  if (!phone || phone.length < 10) return res.status(400).json({ error: "Valid 10-digit phone required" });
  if (!["parent", "coach", "admin"].includes(role)) {
    return res.status(400).json({ error: "role must be parent, coach, or admin" });
  }
  if (role === "parent") {
    const linked = await studentLinkedToParentPhone(phone);
    if (!linked) {
      return res.status(400).json({
        error: "Add a student with this parent WhatsApp first - only onboarded parent phones can log in",
      });
    }
  }
  if (role === "coach") {
    const linked = await coachLinkedToPhone(phone);
    if (!linked) {
      return res.status(400).json({
        error: "Add this coach under Settings → Coaches first - only onboarded coach phones can log in",
      });
    }
  }
  const suppliedPin = String(req.body.pin || "").trim();
  if (suppliedPin && role === "parent" && !/^\d{4,6}$/.test(suppliedPin)) {
    return res.status(400).json({ error: "PIN must be 4 to 6 digits" });
  }
  if (suppliedPin && role !== "parent" && !/^\d{4,8}$/.test(suppliedPin)) {
    return res.status(400).json({ error: "PIN must be 4 to 8 digits" });
  }
  const pin = suppliedPin || getDefaultPin();

  try {
    const row = await prisma.user.create({
      data: {
        phone,
        role,
        name,
        pinHash: await hashPin(pin),
        email,
        coachId: req.body.coachId || null,
        parentPhone: role === "parent" ? phone : null,
        mustChangePin: role === "parent",
      },
    });
    res.status(201).json({
      id: row.id,
      phone: row.phone,
      role: row.role,
      name: row.name,
      email: row.email || "",
      coachId: row.coachId,
      parentPhone: row.parentPhone,
      createdAt: row.createdAt.toISOString(),
    });
  } catch {
    res.status(409).json({ error: "User already exists for this phone + portal" });
  }
});

api.put("/users/:id", async (req, res) => {
  try {
    const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "User not found" });
    const data: {
      name?: string;
      pinHash?: string;
      email?: string | null;
      coachId?: string | null;
      parentPhone?: string | null;
      mustChangePin?: boolean;
      pinChangedAt?: Date | null;
    } = {};
    if (req.body.name != null) data.name = String(req.body.name).trim();
    if (req.body.pin) {
      const pin = String(req.body.pin).trim();
      if (existing.role === "parent") {
        if (!/^\d{4,6}$/.test(pin)) return res.status(400).json({ error: "PIN must be 4 to 6 digits" });
        data.pinHash = await hashPin(pin);
        data.mustChangePin = true;
        data.pinChangedAt = null;
      } else {
        if (!/^\d{4,8}$/.test(pin)) return res.status(400).json({ error: "PIN must be 4 to 8 digits" });
        data.pinHash = await hashPin(pin);
      }
    }
    if (req.body.email !== undefined) data.email = normalizeEmail(req.body.email);
    if (req.body.coachId !== undefined) data.coachId = req.body.coachId || null;
    if (req.body.parentPhone !== undefined) {
      data.parentPhone = normalizePhone(req.body.parentPhone) || null;
    }
    const row = await prisma.user.update({ where: { id: req.params.id }, data });
    res.json({
      id: row.id,
      phone: row.phone,
      role: row.role,
      name: row.name,
      email: row.email || "",
      coachId: row.coachId,
      parentPhone: row.parentPhone,
      createdAt: row.createdAt.toISOString(),
    });
  } catch {
    res.status(404).json({ error: "User not found" });
  }
});

api.post("/users/:id/reset-pin", async (req, res) => {
  const pin = String(req.body.pin || "").replace(/\D/g, "");
  if (!/^\d{4,6}$/.test(pin)) return res.status(400).json({ error: "PIN must be 4 to 6 digits" });
  const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "User not found" });
  if (existing.role !== "parent") {
    return res.status(400).json({ error: "This reset is for parent logins" });
  }
  await prisma.user.update({
    where: { id: existing.id },
    data: {
      pinHash: await hashPin(pin),
      mustChangePin: true,
      pinChangedAt: null,
    },
  });
  res.json({
    ok: true,
    mustChangePin: true,
    message: "Starting PIN saved. The parent must choose a new PIN after signing in.",
  });
});

api.post("/students/:id/reset-parent-pin", async (req, res) => {
  const result = await resetParentPinForStudent(String(req.params.id), String(req.body.pin || ""));
  if (!("body" in result)) return res.status(result.status).json({ error: result.error });
  res.json(result.body);
});

api.delete("/users/:id", async (req, res) => {
  try {
    await prisma.user.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "User not found" });
  }
});

// ─── Fee packages / enrollments / installments ───────────────────────

function mapPackage(p: {
  id: string;
  name: string;
  description: string | null;
  months: number;
  monthlyAmount: number;
  totalAmount: number;
  active: boolean;
}) {
  return {
    id: p.id,
    name: p.name,
    description: p.description || "",
    months: p.months,
    monthlyAmount: p.monthlyAmount,
    totalAmount: p.totalAmount,
    active: p.active,
  };
}

function mapInstallment(i: {
  id: string;
  enrollmentId: string;
  studentId: string;
  monthLabel: string;
  dueDate: Date;
  amount: number;
  status: string;
  daysOverdue: number;
  paidAt: Date | null;
}) {
  return {
    id: i.id,
    enrollmentId: i.enrollmentId,
    studentId: i.studentId,
    monthLabel: i.monthLabel,
    dueDate: i.dueDate.toISOString().slice(0, 10),
    amount: i.amount,
    status: i.status,
    daysOverdue: i.daysOverdue,
    paidAt: i.paidAt ? i.paidAt.toISOString() : null,
  };
}

api.get("/fee-packages", async (_req, res) => {
  await ensureDefaultFeePackages();
  const rows = await prisma.feePackage.findMany({ orderBy: [{ months: "asc" }, { name: "asc" }] });
  res.json(rows.map(mapPackage));
});

api.post("/fee-packages", async (req, res) => {
  const name = String(req.body.name || "").trim();
  const months = Math.max(1, Number(req.body.months) || 1);
  const monthlyAmount = optionalRupees(req.body.monthlyAmount);
  if (!name || monthlyAmount == null) {
    return res.status(400).json({ error: "name and monthlyAmount required" });
  }
  const totalAmount = Number(req.body.totalAmount) || monthlyAmount * months;
  const row = await prisma.feePackage.create({
    data: {
      name,
      description: req.body.description || null,
      months,
      monthlyAmount,
      totalAmount,
      active: req.body.active !== false,
    },
  });
  res.status(201).json(mapPackage(row));
});

api.put("/fee-packages/:id", async (req, res) => {
  try {
    const months = req.body.months !== undefined ? Math.max(1, Number(req.body.months) || 1) : undefined;
    const monthlyAmount =
      req.body.monthlyAmount !== undefined ? Math.max(0, Number(req.body.monthlyAmount) || 0) : undefined;
    const row = await prisma.feePackage.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.name != null ? { name: String(req.body.name).trim() } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
        ...(months !== undefined ? { months } : {}),
        ...(monthlyAmount !== undefined ? { monthlyAmount } : {}),
        ...(req.body.totalAmount !== undefined || (months != null && monthlyAmount != null)
          ? {
              totalAmount:
                Number(req.body.totalAmount) ||
                (monthlyAmount ?? 0) * (months ?? 1),
            }
          : {}),
        ...(req.body.active !== undefined ? { active: !!req.body.active } : {}),
      },
    });
    res.json(mapPackage(row));
  } catch {
    res.status(404).json({ error: "Package not found" });
  }
});

api.delete("/fee-packages/:id", async (req, res) => {
  try {
    await prisma.feePackage.update({
      where: { id: req.params.id },
      data: { active: false },
    });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Package not found" });
  }
});

/** Month-by-month history and what is still to collect. */
api.get("/fee-ledger", async (_req, res) => {
  const ledger = await buildFeeLedger();
  res.setHeader("Cache-Control", "no-store");
  res.json(ledger);
});

/** Mark a month received, creating the due row when it is missing. Amount may be ₹0. */
api.post("/fee-receipts", async (req, res) => {
  const studentId = String(req.body.studentId || "");
  if (!studentId) return res.status(400).json({ error: "studentId required" });
  try {
    const result = await recordFeeReceived(
      studentId,
      req.body.month ? String(req.body.month) : undefined,
      req.body.method ? String(req.body.method) : "cash"
    );
    res.json(result);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Could not record fee";
    res.status(msg.includes("not found") ? 404 : 400).json({ error: msg });
  }
});

/** Enroll student on a package - creates monthly installments through package end */
api.post("/fee-enrollments", async (req, res) => {
  const studentId = String(req.body.studentId || "");
  if (!studentId) return res.status(400).json({ error: "studentId required" });
  try {
    const enrollment = await enrollStudentOnFeePlan(studentId, {
      packageId: req.body.packageId,
      packageName: req.body.packageName,
      months: req.body.months,
      monthlyAmount: req.body.monthlyAmount,
      startMonth: req.body.startMonth,
    });
    res.status(201).json({
      id: enrollment.id,
      studentId: enrollment.studentId,
      packageId: enrollment.packageId,
      packageName: enrollment.packageName,
      months: enrollment.months,
      monthlyAmount: enrollment.monthlyAmount,
      totalAmount: enrollment.totalAmount,
      startMonth: enrollment.startMonth,
      endMonth: enrollment.endMonth,
      status: enrollment.status,
      installments: enrollment.installments.map(mapInstallment),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Enrollment failed";
    const status = msg.includes("not found") ? 404 : 400;
    res.status(status).json({ error: msg });
  }
});

api.get("/fee-enrollments", async (req, res) => {
  const studentId = req.query.studentId ? String(req.query.studentId) : undefined;
  const rows = await prisma.feeEnrollment.findMany({
    where: {
      ...(studentId ? { studentId } : {}),
      ...(req.query.status ? { status: String(req.query.status) } : {}),
    },
    include: { installments: { orderBy: { dueDate: "asc" } }, student: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  res.json(
    rows.map((e) => ({
      id: e.id,
      studentId: e.studentId,
      studentName: e.student.name,
      packageId: e.packageId,
      packageName: e.packageName,
      months: e.months,
      monthlyAmount: e.monthlyAmount,
      totalAmount: e.totalAmount,
      startMonth: e.startMonth,
      endMonth: e.endMonth,
      status: e.status,
      installments: e.installments.map(mapInstallment),
      paidCount: e.installments.filter((i) => i.status === "paid").length,
      dueCount: e.installments.filter((i) => i.status !== "paid").length,
    }))
  );
});

api.get("/fee-installments", async (req, res) => {
  const studentId = req.query.studentId ? String(req.query.studentId) : undefined;
  const monthLabel = req.query.month ? String(req.query.month) : undefined;
  const status = req.query.status ? String(req.query.status) : undefined;

  // Refresh overdue for listed students' open installments (lightweight: current month filter)
  const rows = await prisma.feeInstallment.findMany({
    where: {
      ...(studentId ? { studentId } : {}),
      ...(monthLabel ? { monthLabel } : {}),
      ...(status ? { status } : {}),
      enrollment: { status: { in: ["active", "completed"] } },
    },
    include: { student: true, enrollment: true },
    orderBy: [{ dueDate: "asc" }, { studentId: "asc" }],
    take: 500,
  });

  const studentIds = [...new Set(rows.map((r) => r.studentId))];
  await Promise.all(studentIds.map((id) => refreshStudentFeeState(id).catch(() => undefined)));

  const refreshed = await prisma.feeInstallment.findMany({
    where: { id: { in: rows.map((r) => r.id) } },
    include: { student: true, enrollment: true },
    orderBy: [{ dueDate: "asc" }, { studentId: "asc" }],
  });

  res.json(
    refreshed.map((i) => ({
      ...mapInstallment(i),
      studentName: i.student.name,
      parentPhone: i.student.parentPhone || "",
      packageName: i.enrollment.packageName,
      enrollmentStatus: i.enrollment.status,
    }))
  );
});

api.put("/fee-installments/:id", async (req, res) => {
  try {
    const existing = await prisma.feeInstallment.findUnique({ where: { id: req.params.id } });
    if (!existing) return res.status(404).json({ error: "Installment not found" });

    const markPaid = req.body.status === "paid" || req.body.markPaid === true;
    const markPending = req.body.status === "pending";
    const markOverdue = req.body.status === "overdue";

    if (markPaid) {
      const method = String(req.body.method || "cash");
      const payment = await prisma.feePayment.create({
        data: {
          studentId: existing.studentId,
          amount: Number(req.body.amount) || existing.amount,
          method,
          month: existing.monthLabel,
          note: req.body.note || `Package installment ${existing.monthLabel}`,
          installmentId: existing.id,
        },
      });
      await prisma.feeInstallment.update({
        where: { id: existing.id },
        data: { status: "paid", daysOverdue: 0, paidAt: payment.paidAt },
      });
    } else if (markPending || markOverdue) {
      const days = markOverdue
        ? Math.max(1, Number(req.body.daysOverdue) || existing.daysOverdue || 1)
        : 0;
      await prisma.feeInstallment.update({
        where: { id: existing.id },
        data: {
          status: markOverdue ? "overdue" : "pending",
          daysOverdue: days,
          paidAt: null,
          ...(req.body.amount !== undefined ? { amount: Number(req.body.amount) } : {}),
        },
      });
    } else if (req.body.amount !== undefined) {
      await prisma.feeInstallment.update({
        where: { id: existing.id },
        data: { amount: Number(req.body.amount) },
      });
    }

    await refreshStudentFeeState(existing.studentId);
    const row = await prisma.feeInstallment.findUnique({ where: { id: existing.id } });
    res.json(row ? mapInstallment(row) : { ok: true });
  } catch (e) {
    console.error("fee-installment update:", e);
    res.status(500).json({ error: "Could not update installment" });
  }
});

api.get("/fee-metrics", async (_req, res) => {
  await ensureDefaultFeePackages();
  const thisMonth = monthLabelFromDate(new Date());
  const [payments, installments, enrollments, coaches] = await Promise.all([
    prisma.feePayment.findMany({ orderBy: { paidAt: "desc" }, take: 500 }),
    prisma.feeInstallment.findMany({
      where: { enrollment: { status: { in: ["active", "completed"] } } },
    }),
    prisma.feeEnrollment.findMany({ where: { status: "active" } }),
    prisma.coach.findMany(),
  ]);

  const livePayments = payments.filter((p) => !p.reversedAt);
  const collectedThisMonth = livePayments
    .filter((p) => p.month === thisMonth || monthLabelFromDate(p.paidAt) === thisMonth)
    .reduce((a, p) => a + p.amount, 0);
  const expectedThisMonth = installments
    .filter((i) => i.monthLabel === thisMonth)
    .reduce((a, i) => a + i.amount, 0);
  const paidInstallments = installments.filter((i) => i.status === "paid").length;
  const overdueInstallments = installments.filter((i) => i.status === "overdue").length;
  const pendingInstallments = installments.filter((i) => i.status === "pending").length;
  const packageBook = enrollments.reduce((a, e) => a + e.totalAmount, 0);
  const collectedAll = livePayments.reduce((a, p) => a + p.amount, 0);
  const salaryBill = coaches
    .filter((c) => (c as { status?: string }).status !== "inactive")
    .reduce((a, c) => a + ((c as { salaryMonthly?: number }).salaryMonthly || 0), 0);

  res.json({
    thisMonth,
    collectedThisMonth,
    expectedThisMonth,
    collectionRate:
      expectedThisMonth > 0 ? Math.round((collectedThisMonth / expectedThisMonth) * 100) : 100,
    paidInstallments,
    overdueInstallments,
    pendingInstallments,
    activePackages: enrollments.length,
    packageBookValue: packageBook,
    totalCollected: collectedAll,
    coachSalaryBill: salaryBill,
  });
});
