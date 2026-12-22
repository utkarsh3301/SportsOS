import { Router, type Request, type Response } from "express";
import { prisma } from "../lib/prisma.js";
import { mapBatch, mapCoach, mapStudent } from "../lib/mappers.js";
import {
  attendanceByBatchWeeks,
  attendanceGrid,
  AttendanceWriteError,
  liveAttendancePctByStudent,
  parseSessionDate,
  writeAttendanceMarks,
} from "../lib/attendance.js";
import { normalizePhone, parentNeedsPinChange, requireAuth } from "../lib/auth.js";
import { FeeActionError, mapFeePayment, reverseFeePayment } from "../lib/feeReversal.js";
import { applyParentImportHttp, optionalImportFile, previewParentImportHttp } from "./parentImport.js";

export const portalRouter = Router();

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
    status: row.status,
    opponents: Array.isArray(row.opponents) ? row.opponents : [],
    studentIds: Array.isArray(row.studentIds) ? (row.studentIds as string[]) : [],
    matches: Array.isArray(row.matches) ? row.matches : [],
  };
}

/** Parent: children + fees + attendance + progress + tournaments for those kids only */
portalRouter.get("/parent", requireAuth("parent"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const account = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!account) return res.status(401).json({ error: "User not found" });
  if (await parentNeedsPinChange(account)) {
    return res.status(403).json({
      error: "Choose a new PIN before continuing",
      code: "MUST_CHANGE_PIN",
    });
  }
  const phone = normalizePhone(req.user!.parentPhone || req.user!.phone);
  const students = await prisma.student.findMany({
    where: { parentPhone: { not: null } },
    orderBy: { name: "asc" },
  });
  const mine = students.filter((s) => normalizePhone(s.parentPhone) === phone);
  const myIds = new Set(mine.map((s) => s.id));
  const batches = await prisma.batch.findMany({
    include: { _count: { select: { students: true } }, coach: true },
  });
  const coaches = await prisma.coach.findMany();
  const batchMap = Object.fromEntries(batches.map((b) => [b.id, mapBatch(b)]));
  const coachMap = Object.fromEntries(coaches.map((c) => [c.id, mapCoach(c)]));

  const pctByStudent = await liveAttendancePctByStudent(mine.map((s) => s.id));
  const children = await Promise.all(
    mine.map(async (s) => {
      const mapped = mapStudent(s);
      const livePct = pctByStudent.get(s.id);
      if (livePct != null) mapped.attendancePct = livePct;
      const batch = s.batchId ? batchMap[s.batchId] : undefined;
      const coach = batch?.coachId ? coachMap[batch.coachId] : undefined;
      const [grid, payments, notes, installments] = await Promise.all([
        attendanceGrid(s.id, 30),
        prisma.feePayment.findMany({
          where: { studentId: s.id },
          orderBy: { paidAt: "desc" },
          take: 12,
        }),
        prisma.coachNote.findMany({
          where: { studentId: s.id },
          orderBy: { createdAt: "desc" },
          take: 10,
        }),
        prisma.feeInstallment.findMany({
          where: {
            studentId: s.id,
            enrollment: { status: { in: ["active", "completed"] } },
          },
          orderBy: { dueDate: "asc" },
          take: 24,
        }),
      ]);
      return {
        ...mapped,
        batch: batch || null,
        coach: coach || null,
        attendanceGrid: grid,
        payments: payments.map(mapFeePayment),
        feeSchedule: installments.map((i) => ({
          id: i.id,
          monthLabel: i.monthLabel,
          amount: i.amount,
          status: i.status,
          daysOverdue: i.daysOverdue,
          dueDate: i.dueDate.toISOString().slice(0, 10),
          paidAt: i.paidAt ? i.paidAt.toISOString() : null,
        })),
        notes: notes.map((n) => ({
          id: n.id,
          note: n.note,
          author: n.author,
          createdAt: n.createdAt.toISOString(),
        })),
      };
    })
  );

  const allTournaments = await prisma.tournament.findMany({ orderBy: { startDate: "desc" } });
  const tournaments = allTournaments
    .map(mapTournament)
    .filter((t) => t.studentIds.some((id) => myIds.has(id)))
    .slice(0, 10);

  const from = new Date();
  from.setDate(from.getDate() - 30);
  from.setHours(0, 0, 0, 0);
  const to = new Date();
  to.setDate(to.getDate() + 60);
  to.setHours(0, 0, 0, 0);
  const { listClosures } = await import("../lib/closures.js");
  const closures = await listClosures({ from, to });

  res.json({
    parent: { name: req.user!.name, phone: req.user!.phone },
    children,
    tournaments,
    closures,
  });
});

/**
 * Every coach sees the full academy roster and can mark attendance and scores.
 * Fee amounts and fee tools stay with the head coach.
 */
portalRouter.get("/coach", requireAuth("coach"), async (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  const coachId = req.user!.coachId;
  const phone = normalizePhone(req.user!.phone);
  let coach = coachId
    ? await prisma.coach.findUnique({ where: { id: coachId } })
    : null;
  if (!coach) {
    const all = await prisma.coach.findMany({ where: { phone: { not: null } } });
    coach = all.find((c) => normalizePhone(c.phone) === phone) || null;
  }

  if (!coach) {
    return res.status(404).json({ error: "Coach profile not linked - contact academy admin" });
  }

  // Heal stale JWT coachId link
  if (coachId !== coach.id) {
    await prisma.user.updateMany({
      where: { phone, role: "coach" },
      data: { coachId: coach.id },
    });
  }

  const isHead = Boolean((coach as { isHeadCoach?: boolean }).isHeadCoach);

  const batches = await prisma.batch.findMany({
    include: { _count: { select: { students: true } }, coach: true },
    orderBy: { name: "asc" },
  });
  const batchIds = batches.map((b) => b.id);
  const students = await prisma.student.findMany({
    orderBy: { name: "asc" },
  });
  const studentIds = new Set(students.map((s) => s.id));
  const [coaches, attendanceByBatch, allTournaments, closures, feePackages] = await Promise.all([
    prisma.coach.findMany({ orderBy: { name: "asc" } }),
    attendanceByBatchWeeks(),
    prisma.tournament.findMany({ orderBy: { startDate: "desc" } }),
    prisma.academyClosure.findMany({
      where: {
        date: { gte: new Date(new Date().setDate(new Date().getDate() - 7)) },
      },
      orderBy: { date: "asc" },
      take: 60,
    }),
    isHead
      ? prisma.feePackage.findMany({ where: { active: true }, orderBy: { months: "asc" } })
      : Promise.resolve([]),
  ]);

  const tournaments = allTournaments
    .map(mapTournament)
    .filter((t) => t.studentIds.some((id) => studentIds.has(id)))
    .slice(0, 10);

  const notes = await prisma.coachNote.findMany({
    where: { studentId: { in: [...studentIds] } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  const pctByStudent = await liveAttendancePctByStudent(students.map((s) => s.id));
  // Strip fee amounts/status from non-head coaches
  const mappedStudents = students.map((s) => {
    const m = mapStudent(s);
    const livePct = pctByStudent.get(s.id);
    if (livePct != null) m.attendancePct = livePct;
    if (!isHead) {
      return {
        ...m,
        feeStatus: "paid" as const,
        feeAmount: 0,
        daysOverdue: 0,
        feeRates: undefined,
      };
    }
    return m;
  });

  const { mapClosure } = await import("../lib/closures.js");

  res.json({
    coach: mapCoach(coach),
    isHeadCoach: isHead,
    canViewFees: isHead,
    canManageStudents: isHead,
    batches: batches.map((b) => {
      const mapped = mapBatch(b);
      if (isHead) return mapped;
      return { ...mapped, monthlyFee: 0 };
    }),
    students: mappedStudents,
    coaches: coaches.map(mapCoach),
    attendanceByBatch: attendanceByBatch.filter((r) => batchIds.includes(r.batchId)),
    myBatchIds: batchIds,
    tournaments,
    notes,
    closures: closures.map(mapClosure),
    feePackages: isHead
      ? feePackages.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description || "",
          months: p.months,
          monthlyAmount: p.monthlyAmount,
          totalAmount: p.totalAmount,
          active: p.active,
        }))
      : [],
  });
});

async function resolveCoach(req: { user?: { coachId?: string | null; phone: string } }) {
  const coachId = req.user!.coachId;
  const phone = normalizePhone(req.user!.phone);
  let coach = coachId
    ? await prisma.coach.findUnique({ where: { id: coachId } })
    : null;
  if (!coach) {
    const all = await prisma.coach.findMany({ where: { phone: { not: null } } });
    coach = all.find((c) => normalizePhone(c.phone) === phone) || null;
  }
  return coach;
}

/** Any coach can load attendance marks for any batch */
portalRouter.get("/coach/attendance", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach) return res.status(404).json({ error: "Coach profile not linked" });

  const date = new Date(String(req.query.date || new Date().toISOString().slice(0, 10)));
  date.setHours(0, 0, 0, 0);
  const batchId = req.query.batchId ? String(req.query.batchId) : undefined;
  if (batchId) {
    const batch = await prisma.batch.findUnique({ where: { id: batchId }, select: { id: true } });
    if (!batch) return res.status(404).json({ error: "Batch not found" });
  }

  const rows = await prisma.attendanceRecord.findMany({
    where: {
      date,
      ...(batchId ? { batchId } : {}),
    },
    orderBy: { studentId: "asc" },
  });
  const closure = await prisma.academyClosure.findFirst({
    where: {
      date,
      OR: [
        { scope: "academy" },
        ...(batchId ? [{ scope: "batch" as const, batchId }] : []),
      ],
    },
  });
  const { mapClosure } = await import("../lib/closures.js");
  res.json({
    marks: rows.map((r) => ({
      id: r.id,
      studentId: r.studentId,
      batchId: r.batchId,
      date: r.date.toISOString().slice(0, 10),
      status: r.status,
      note: r.note || "",
    })),
    closure: closure ? mapClosure(closure) : null,
  });
});

/** Any coach can mark attendance for any academy player */
portalRouter.post("/coach/attendance", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach) return res.status(400).json({ error: "Coach profile not linked" });

  let parsed: { date: Date; iso: string };
  try {
    parsed = parseSessionDate(req.body.date);
  } catch (e) {
    if (e instanceof AttendanceWriteError) return res.status(e.status).json({ error: e.message });
    return res.status(400).json({ error: "Date is not valid." });
  }
  const batchId = req.body.batchId || null;
  if (batchId) {
    const batch = await prisma.batch.findUnique({ where: { id: batchId }, select: { id: true } });
    if (!batch) return res.status(404).json({ error: "Batch not found" });
  }

  const marks: { studentId: string; status: string; note?: string }[] = req.body.marks || [];
  const found = await prisma.student.findMany({
    where: { id: { in: marks.map((m) => m.studentId) } },
    select: { id: true },
  });
  const allowedStudents = new Set(found.map((s) => s.id));
  for (const m of marks) {
    if (!allowedStudents.has(m.studentId)) {
      return res.status(404).json({ error: "Student not found" });
    }
  }

  try {
    const result = await writeAttendanceMarks({ date: parsed.date, iso: parsed.iso, batchId, marks });
    res.json(result);
  } catch (e) {
    if (e instanceof AttendanceWriteError) return res.status(e.status).json({ error: e.message });
    res.status(400).json({ error: "Could not save attendance" });
  }
});

/** Head coach (or any coach for own awareness) - list closures */
portalRouter.get("/coach/closures", requireAuth("coach"), async (req, res) => {
  const { listClosures } = await import("../lib/closures.js");
  const from = req.query.from ? new Date(String(req.query.from)) : undefined;
  const to = req.query.to ? new Date(String(req.query.to)) : undefined;
  res.json(await listClosures({ from, to }));
});

/** Head coach declares academy / batch no-session (holiday, closure, rain) */
portalRouter.post("/coach/closures", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach) return res.status(400).json({ error: "Coach profile not linked" });
  if (!coach.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can declare academy closures" });
  }

  const dateStr = String(req.body.date || "").slice(0, 10);
  const title = String(req.body.title || "").trim();
  if (!dateStr || !title) return res.status(400).json({ error: "date and title required" });
  const date = new Date(dateStr);
  date.setHours(0, 0, 0, 0);
  const scope = req.body.scope === "batch" ? "batch" : "academy";
  const batchId = scope === "batch" ? String(req.body.batchId || "") : "";
  if (scope === "batch" && !batchId) return res.status(400).json({ error: "batchId required" });

  const row = await prisma.academyClosure.upsert({
    where: { date_scope_batchId: { date, scope, batchId } },
    create: {
      date,
      title,
      reason: req.body.reason ? String(req.body.reason) : null,
      type: String(req.body.type || "closure"),
      scope,
      batchId,
      createdById: coach.id,
    },
    update: {
      title,
      reason: req.body.reason ? String(req.body.reason) : null,
      type: String(req.body.type || "closure"),
      createdById: coach.id,
    },
  });
  const { mapClosure } = await import("../lib/closures.js");
  res.status(201).json(mapClosure(row));
});

portalRouter.delete("/coach/closures/:id", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can remove closures" });
  }
  try {
    await prisma.academyClosure.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  } catch {
    res.status(404).json({ error: "Not found" });
  }
});

/** Head coach fee package structures */
portalRouter.get("/coach/fee-packages", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can view fee structures" });
  }
  const { ensureDefaultFeePackages } = await import("../lib/feeSync.js");
  await ensureDefaultFeePackages();
  const rows = await prisma.feePackage.findMany({
    where: { active: true },
    orderBy: { months: "asc" },
  });
  res.json(
    rows.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description || "",
      months: p.months,
      monthlyAmount: p.monthlyAmount,
      totalAmount: p.totalAmount,
      active: p.active,
    }))
  );
});

portalRouter.put("/coach/fee-packages/:id", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can edit fee structures" });
  }
  const id = String(req.params.id);
  const months = req.body.months != null ? Math.max(1, Number(req.body.months) || 1) : undefined;
  const monthlyAmount =
    req.body.monthlyAmount != null ? Math.max(0, Number(req.body.monthlyAmount) || 0) : undefined;
  try {
    const existing = await prisma.feePackage.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "Package not found" });
    const nextMonths = months ?? existing.months;
    const nextMonthly = monthlyAmount ?? existing.monthlyAmount;
    const row = await prisma.feePackage.update({
      where: { id },
      data: {
        ...(req.body.name != null ? { name: String(req.body.name).trim() } : {}),
        ...(req.body.description !== undefined ? { description: String(req.body.description || "") } : {}),
        ...(months != null ? { months: nextMonths } : {}),
        ...(monthlyAmount != null ? { monthlyAmount: nextMonthly } : {}),
        totalAmount: nextMonthly * nextMonths,
        ...(req.body.active !== undefined ? { active: Boolean(req.body.active) } : {}),
      },
    });
    res.json({
      id: row.id,
      name: row.name,
      description: row.description || "",
      months: row.months,
      monthlyAmount: row.monthlyAmount,
      totalAmount: row.totalAmount,
      active: row.active,
    });
  } catch {
    res.status(404).json({ error: "Package not found" });
  }
});

portalRouter.post("/coach/fee-packages", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can create fee structures" });
  }
  const name = String(req.body.name || "").trim();
  const { optionalRupees } = await import("../lib/feeSync.js");
  const months = Math.max(1, Number(req.body.months) || 1);
  const monthlyAmount = optionalRupees(req.body.monthlyAmount);
  if (!name || monthlyAmount == null) {
    return res.status(400).json({ error: "name and monthlyAmount required" });
  }
  const row = await prisma.feePackage.create({
    data: {
      name,
      description: req.body.description ? String(req.body.description) : null,
      months,
      monthlyAmount,
      totalAmount: monthlyAmount * months,
      active: true,
    },
  });
  res.status(201).json({
    id: row.id,
    name: row.name,
    description: row.description || "",
    months: row.months,
    monthlyAmount: row.monthlyAmount,
    totalAmount: row.totalAmount,
    active: row.active,
  });
});

/** Head coach - add / edit / delete students (+ fee plan enrollment) */
portalRouter.post("/coach/students", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can add students" });
  }
  const { ageFromDob, mapStudent } = await import("../lib/mappers.js");
  const { optionalInitialPin, syncParentAccess } = await import("../lib/ensureUser.js");
  const {
    enrollStudentOnFeePlan,
    feePlanInputFromBody,
    feeRatesFromBody,
    optionalRupees,
    shouldEnrollFeeFromBody,
  } = await import("../lib/feeSync.js");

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
  const row = await prisma.student.create({
    data: {
      name,
      dob,
      age: ageFromDob(dob) ?? (Number(req.body.age) || 12),
      parentName: req.body.parentName || null,
      parentPhone,
      role: req.body.role || null,
      feeStatus: req.body.feeStatus || "paid",
      feeAmount: optionalRupees(req.body.feeAmount) ?? rates.feeRate1,
      feeRate1: rates.feeRate1,
      feeRate3: rates.feeRate3,
      feeRate6: rates.feeRate6,
      feeRate12: rates.feeRate12,
      daysOverdue: Number(req.body.daysOverdue) || 0,
      attendancePct: Number(req.body.attendancePct) || 90,
      batting: 3,
      bowling: 3,
      fielding: 3,
      fitness: 3,
      temperament: 3,
      joinDate: req.body.joinDate ? new Date(req.body.joinDate) : new Date(),
      medicalNotes: req.body.medicalNotes || null,
      batchId: req.body.batchId || null,
    },
  });
  try {
    await syncParentAccess({
      oldPhone: null,
      newPhone: row.parentPhone,
      parentName: row.parentName,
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
      };
    } catch (e) {
      return res.status(400).json({
        error: e instanceof Error ? e.message : "Student created but fee plan failed",
        student: mapStudent(row),
      });
    }
  }

  const fresh = await prisma.student.findUnique({ where: { id: row.id } });
  res.status(201).json({ ...mapStudent(fresh || row), activeEnrollment });
});

portalRouter.put("/coach/students/:id", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can edit students" });
  }
  const { ageFromDob, mapStudent } = await import("../lib/mappers.js");
  const { optionalInitialPin, syncParentAccess } = await import("../lib/ensureUser.js");
  const {
    enrollStudentOnFeePlan,
    feePlanInputFromBody,
    feeRatesFromBody,
    shouldEnrollFeeFromBody,
  } = await import("../lib/feeSync.js");

  const pinRead = optionalInitialPin(req.body.parentPin);
  if (pinRead.error) return res.status(400).json({ error: pinRead.error });

  const id = String(req.params.id);
  try {
    const existing = await prisma.student.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "Student not found" });

    let nextParentPhone: string | undefined;
    if (req.body.parentPhone !== undefined) {
      const phone = normalizePhone(req.body.parentPhone);
      if (!phone || phone.length < 10) {
        return res.status(400).json({ error: "Valid 10-digit parent WhatsApp required" });
      }
      nextParentPhone = phone;
    }

    const dob = req.body.dob !== undefined ? (req.body.dob ? new Date(req.body.dob) : null) : undefined;
    const row = await prisma.student.update({
      where: { id },
      data: {
        ...(req.body.name != null ? { name: String(req.body.name).trim() } : {}),
        ...(dob !== undefined ? { dob, age: ageFromDob(dob) } : {}),
        ...(req.body.parentName !== undefined ? { parentName: req.body.parentName } : {}),
        ...(nextParentPhone !== undefined ? { parentPhone: nextParentPhone } : {}),
        ...(req.body.role !== undefined ? { role: req.body.role } : {}),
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
        ...(req.body.joinDate !== undefined
          ? { joinDate: req.body.joinDate ? new Date(req.body.joinDate) : null }
          : {}),
        ...(req.body.medicalNotes !== undefined ? { medicalNotes: req.body.medicalNotes } : {}),
        ...(req.body.batchId !== undefined ? { batchId: req.body.batchId || null } : {}),
      },
    });
    try {
      await syncParentAccess({
        oldPhone: existing.parentPhone,
        newPhone: row.parentPhone,
        parentName: row.parentName,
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
        };
      } catch (e) {
        return res.status(400).json({
          error: e instanceof Error ? e.message : "Student updated but fee plan failed",
          student: mapStudent(row),
        });
      }
    }

    const fresh = await prisma.student.findUnique({ where: { id: row.id } });
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...mapStudent(fresh || row), activeEnrollment });
  } catch {
    res.status(404).json({ error: "Student not found" });
  }
});

portalRouter.delete("/coach/students/:id", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can delete students" });
  }
  const { syncParentAccess } = await import("../lib/ensureUser.js");
  const id = String(req.params.id);
  try {
    const existing = await prisma.student.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "Student not found" });
    await prisma.student.delete({ where: { id } });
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

/** Head coach - set parent portal PIN for a student's parent WhatsApp */
portalRouter.post("/coach/students/:id/reset-parent-pin", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can reset parent PINs" });
  }
  const { resetParentPinForStudent } = await import("../lib/ensureUser.js");
  const result = await resetParentPinForStudent(String(req.params.id), String(req.body.pin || ""));
  if ("error" in result && result.status !== 200) return res.status(result.status).json({ error: result.error });
  if (!("body" in result)) return res.status(400).json({ error: "Could not reset the parent PIN" });
  res.json(result.body);
});

portalRouter.post("/coach/fee-enrollments", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can enroll fee plans" });
  }
  const { enrollStudentOnFeePlan } = await import("../lib/feeSync.js");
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
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Enrollment failed";
    res.status(msg.includes("not found") ? 404 : 400).json({ error: msg });
  }
});

/** Head coach - month-by-month collection board. */
portalRouter.get("/coach/fee-ledger", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can view fee collection" });
  }
  const { buildFeeLedger } = await import("../lib/feeSync.js");
  const ledger = await buildFeeLedger();
  res.setHeader("Cache-Control", "no-store");
  res.json(ledger);
});

/** Head coach - receipt history, including reversed receipts. */
portalRouter.get("/coach/payments", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only the head coach can view fee receipts" });
  }
  const studentId = String(req.query.studentId || "");
  if (!studentId) return res.status(400).json({ error: "studentId required" });
  const rows = await prisma.feePayment.findMany({
    where: { studentId },
    orderBy: { paidAt: "desc" },
    take: 100,
  });
  res.setHeader("Cache-Control", "no-store");
  res.json(rows.map(mapFeePayment));
});

/** Head coach - void one receipt. The row is kept. The month goes back to unpaid. */
portalRouter.post("/coach/payments/:id/reverse", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only the head coach can reverse fee receipts" });
  }
  try {
    const result = await reverseFeePayment(
      String(req.params.id),
      { userId: req.user!.id, name: req.user!.name, role: "coach" },
      String(req.body?.reason ?? "")
    );
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (e) {
    if (e instanceof FeeActionError) return res.status(e.status).json({ error: e.message });
    console.error("coach reverse payment:", e);
    res.status(500).json({ error: "Could not reverse payment" });
  }
});

/** Head coach - mark this month received even when no due row exists. ₹0 is allowed. */
portalRouter.post("/coach/fee-receipts", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    return res.status(403).json({ error: "Only head coach can record fees" });
  }
  const { recordFeeReceived } = await import("../lib/feeSync.js");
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

/** Any coach can update performance scores for any player */
portalRouter.put("/coach/students/:id/scores", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach) return res.status(400).json({ error: "Coach profile not linked" });

  const studentId = String(req.params.id);
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student) return res.status(404).json({ error: "Student not found" });

  const scores = req.body.scores || req.body;
  const clamp = (v: unknown, fallback: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(5, Math.max(1, n));
  };
  const row = await prisma.student.update({
    where: { id: student.id },
    data: {
      batting: clamp(scores.batting, student.batting),
      bowling: clamp(scores.bowling, student.bowling),
      fielding: clamp(scores.fielding, student.fielding),
      fitness: clamp(scores.fitness, student.fitness),
      temperament: clamp(scores.temperament, student.temperament),
    },
  });
  res.setHeader("Cache-Control", "no-store");
  res.json(mapStudent(row));
});

/** Any coach can leave a note on any player */
portalRouter.post("/coach/notes", requireAuth("coach"), async (req, res) => {
  const coach = await resolveCoach(req);
  if (!coach) return res.status(400).json({ error: "Coach profile not linked" });

  const studentId = String(req.body.studentId || "");
  const note = String(req.body.note || "").trim();
  if (!studentId || !note) return res.status(400).json({ error: "studentId and note required" });

  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student) return res.status(404).json({ error: "Student not found" });

  const row = await prisma.coachNote.create({
    data: { studentId, note, author: req.user!.name },
  });
  res.status(201).json(row);
});

async function requireHeadCoach(req: Request, res: Response) {
  const coach = await resolveCoach(req);
  if (!coach?.isHeadCoach) {
    res.status(403).json({ error: "Only the head coach can import parent logins" });
    return null;
  }
  return coach;
}

/** Head coach - preview parent login import. Writes nothing. */
portalRouter.post("/coach/parents/import/preview", requireAuth("coach"), optionalImportFile, async (req, res) => {
  if (!(await requireHeadCoach(req, res))) return;
  return previewParentImportHttp(req, res);
});

/** Head coach - apply ticked parent login rows. */
portalRouter.post("/coach/parents/import/apply", requireAuth("coach"), optionalImportFile, async (req, res) => {
  if (!(await requireHeadCoach(req, res))) return;
  return applyParentImportHttp(req, res);
});

/** Local demo account list. Disabled in production so live phones and the default PIN are not public. */
portalRouter.get("/demo-accounts", async (_req, res) => {
  if (process.env.NODE_ENV === "production") {
    return res.status(404).json({ error: "Not found" });
  }
  const [parents, coaches, admin] = await Promise.all([
    prisma.user.findMany({
      where: { role: "parent" },
      select: { phone: true, name: true },
      orderBy: { name: "asc" },
      take: 20,
    }),
    prisma.user.findMany({
      where: { role: "coach" },
      select: { phone: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findFirst({
      where: { role: "admin" },
      select: { phone: true, name: true },
    }),
  ]);
  res.json({
    admin: admin || { phone: "9000000001", name: "TwinOxis Admin" },
    coaches,
    parents,
  });
});
