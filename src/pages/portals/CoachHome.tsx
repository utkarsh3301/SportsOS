import { useEffect, useMemo, useState } from "react";
import {
  Calendar, Users, CreditCard, Award, Home, AlertTriangle, TrendingUp, Trophy,
  CalendarCheck, ArrowRight, Layers, Plus, Pencil, Trash2, Save,
} from "lucide-react";
import {
  StudentFormDialog,
  type FeePackageOption,
  type StudentFormValues,
} from "@/components/app/StudentFormDialog";
import { AttendanceStatusPicker, WeekendOffNotice } from "@/components/app/AttendanceStatusPicker";
import { FeeCollectionBoard } from "@/components/app/FeeCollectionBoard";
import { PaymentHistoryList } from "@/components/app/PaymentHistoryList";
import { PortalShell } from "@/components/portals/PortalShell";
import { PageHeader } from "@/components/app/PageHeader";
import { ParentImportPanel } from "@/components/app/ParentImportPanel";
import { StatCard } from "@/components/app/StatCard";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  api,
  initialsColor,
  initialsOf,
  inr,
  type AttendanceMark,
  type CoachPortalData,
  type FeeLedger,
  type FeePayment,
  type Student,
} from "@/lib/api";
import { isHistoricalStatus, isMarkableStatus, isWeekend, weekdayName } from "@/lib/academyDays";
import { cn, parseRupees } from "@/lib/utils";
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { toast } from "sonner";

const SCORE_LEVELS = [1, 2, 3, 4, 5] as const;

export default function CoachHome() {
  const [data, setData] = useState<CoachPortalData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("home");
  const [batchId, setBatchId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [marks, setMarks] = useState<Record<string, AttendanceMark>>({});
  const [notesByStudent, setNotesByStudent] = useState<Record<string, string>>({});
  const [dayClosure, setDayClosure] = useState<{ title: string; reason: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [closureForm, setClosureForm] = useState({
    date: new Date().toISOString().slice(0, 10),
    title: "",
    reason: "",
    type: "closure",
  });
  const [closureBusy, setClosureBusy] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null | undefined>(undefined);
  const [showParentImport, setShowParentImport] = useState(false);
  const [studentBusy, setStudentBusy] = useState(false);
  const [pkgDrafts, setPkgDrafts] = useState<Record<string, string>>({});
  const [pkgBusy, setPkgBusy] = useState<string | null>(null);
  const [receiptBusy, setReceiptBusy] = useState<string | null>(null);
  const [ledger, setLedger] = useState<FeeLedger | null>(null);
  const [feeRevision, setFeeRevision] = useState(0);

  const [studentFilter, setStudentFilter] = useState<"all" | "overdue" | "lowatt">("all");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [assessId, setAssessId] = useState("");
  const [scoreDraft, setScoreDraft] = useState({ batting: 3, bowling: 3, fielding: 3, fitness: 3, temperament: 3 });
  const [noteText, setNoteText] = useState("");
  const [assessBusy, setAssessBusy] = useState(false);

  const refresh = async () => {
    const d = await api.coachPortal();
    setData(d);
    if (!batchId && d.batches[0]) setBatchId(d.batches[0].id);
    return d;
  };

  useEffect(() => {
    void refresh()
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const batches = data?.batches ?? [];
  const students = data?.students ?? [];
  const tournaments = data?.tournaments ?? [];
  const notes = data?.notes ?? [];
  const activeBatch = batchId || batches[0]?.id || "";
  const batchStudents = useMemo(
    () => students.filter((s) => s.batchId === activeBatch),
    [students, activeBatch]
  );
  const assessStudent = students.find((s) => s.id === assessId) ?? students[0];

  useEffect(() => {
    if (!assessStudent) return;
    setAssessId(assessStudent.id);
    setScoreDraft({ ...assessStudent.scores });
  }, [assessStudent?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload saved marks when date / batch changes (edit logged attendance)
  useEffect(() => {
    if (!date || !activeBatch) {
      setMarks({});
      setNotesByStudent({});
      setDayClosure(null);
      return;
    }
    void api
      .coachListAttendance({ date, batchId: activeBatch })
      .then((res) => {
        const next: Record<string, AttendanceMark> = {};
        const notes: Record<string, string> = {};
        for (const r of res.marks) {
          if (
            r.status === "present" ||
            r.status === "absent" ||
            r.status === "late" ||
            r.status === "leave" ||
            r.status === "no_session"
          ) {
            next[r.studentId] = r.status;
            if (r.note) notes[r.studentId] = r.note;
          }
        }
        setMarks(next);
        setNotesByStudent(notes);
        setDayClosure(
          res.closure
            ? { title: res.closure.title, reason: res.closure.reason || "" }
            : null
        );
      })
      .catch(() => {
        setMarks({});
        setNotesByStudent({});
        setDayClosure(null);
      });
  }, [date, activeBatch]);

  const isHeadCoach = Boolean(data?.isHeadCoach || data?.coach?.isHeadCoach || data?.canViewFees);

  useEffect(() => {
    if (!isHeadCoach || tab !== "fees") return;
    void api.coachFeeLedger().then(setLedger).catch((e) => toast.error(e instanceof Error ? e.message : "Could not load fees"));
  }, [isHeadCoach, tab]);
  const overdue = isHeadCoach ? students.filter((s) => s.feeStatus !== "paid") : [];
  const lowAtt = students.filter((s) => s.attendancePct > 0 && s.attendancePct < 70);
  const avgAtt = students.length
    ? Math.round(students.reduce((a, s) => a + s.attendancePct, 0) / students.length)
    : 0;
  const overdueAmount = overdue.reduce((a, s) => a + s.feeAmount, 0);
  const feePackages = data?.feePackages ?? [];
  const closures = data?.closures ?? [];

  useEffect(() => {
    if (!feePackages.length) return;
    setPkgDrafts((prev) => {
      const next = { ...prev };
      for (const p of feePackages) {
        if (next[p.id] == null) next[p.id] = String(p.monthlyAmount);
      }
      return next;
    });
  }, [feePackages]);

  const filteredStudents = useMemo(() => {
    if (studentFilter === "overdue") return overdue;
    if (studentFilter === "lowatt") return lowAtt;
    return students;
  }, [studentFilter, students, overdue, lowAtt]);

  const trendData = useMemo(() => {
    const rows = data?.attendanceByBatch ?? [];
    if (!rows.length) {
      return [
        { week: "W1", attendance: 0 },
        { week: "W2", attendance: 0 },
        { week: "W3", attendance: 0 },
        { week: "W4", attendance: 0 },
      ];
    }
    const avg = (key: "w1" | "w2" | "w3" | "w4") =>
      Math.round(rows.reduce((a, r) => a + r[key], 0) / rows.length);
    return [
      { week: "W1", attendance: avg("w1") },
      { week: "W2", attendance: avg("w2") },
      { week: "W3", attendance: avg("w3") },
      { week: "W4", attendance: avg("w4") },
    ];
  }, [data]);

  const saveScores = async () => {
    if (!assessStudent) return;
    setAssessBusy(true);
    try {
      await api.coachUpdateScores(assessStudent.id, scoreDraft);
      toast.success(`Scores updated for ${assessStudent.name} - parents see this on Performance`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Score update failed");
    } finally {
      setAssessBusy(false);
    }
  };

  const saveNote = async () => {
    if (!assessStudent || !noteText.trim()) {
      toast.error("Enter a note");
      return;
    }
    setAssessBusy(true);
    try {
      await api.coachAddNote({ studentId: assessStudent.id, note: noteText.trim() });
      toast.success("Note saved");
      setNoteText("");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Note failed");
    } finally {
      setAssessBusy(false);
    }
  };

  const weekend = isWeekend(date);

  const saveAttendance = async () => {
    if (weekend) {
      toast.error("No session on Saturday or Sunday.");
      return;
    }
    const payload = batchStudents
      .map((s) => ({
        studentId: s.id,
        status: marks[s.id],
        note: notesByStudent[s.id] || undefined,
      }))
      .filter((m) => isMarkableStatus(m.status));
    if (!payload.length) {
      toast.error("Mark at least one student");
      return;
    }
    setSaving(true);
    try {
      await api.coachSaveAttendance({ date, batchId: activeBatch, marks: payload });
      toast.success(`Saved ${payload.length} marks. Earlier leave and late marks stay as they are.`);
      const res = await api.coachListAttendance({ date, batchId: activeBatch });
      const next: Record<string, AttendanceMark> = {};
      const notes: Record<string, string> = {};
      for (const r of res.marks) {
        if (
          r.status === "present" ||
          r.status === "absent" ||
          r.status === "late" ||
          r.status === "leave" ||
          r.status === "no_session"
        ) {
          next[r.studentId] = r.status;
          if (r.note) notes[r.studentId] = r.note;
        }
      }
      setMarks(next);
      setNotesByStudent(notes);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const saveClosure = async () => {
    if (!closureForm.title.trim()) {
      toast.error("Enter a title for the closure / holiday");
      return;
    }
    setClosureBusy(true);
    try {
      await api.coachCreateClosure({
        date: closureForm.date,
        title: closureForm.title.trim(),
        reason: closureForm.reason.trim() || undefined,
        type: closureForm.type,
        scope: "academy",
      });
      toast.success("No-session day published - parents & coaches will see it on calendars");
      setClosureForm((f) => ({ ...f, title: "", reason: "" }));
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save closure");
    } finally {
      setClosureBusy(false);
    }
  };

  const removeClosure = async (id: string) => {
    try {
      await api.coachDeleteClosure(id);
      toast.success("Closure removed");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const feePlanBody = (values: StudentFormValues, shouldEnroll: boolean) => {
    const months = Math.max(1, Number(values.planMonths) || 1);
    const monthlyAmount = parseRupees(values.feeAmount, 15000);
    const rates = {
      feeRate1: parseRupees(values.feeRate1, 15000),
      feeRate3: parseRupees(values.feeRate3, 14000),
      feeRate6: parseRupees(values.feeRate6, 13000),
      feeRate12: parseRupees(values.feeRate12, 12000),
    };
    const packageName =
      months === 12 ? "1 year" : months === 1 ? "Monthly" : months === 3 ? "Quarterly" : months === 6 ? "Half year" : `${months}-month plan`;
    const matchedPkg = feePackages.find((p) => p.months === months);
    return {
      ...rates,
      feeAmount: monthlyAmount,
      ...(shouldEnroll
        ? {
            enrollFee: true as const,
            startMonth: values.startMonth,
            feeMonths: months,
            months,
            monthlyAmount,
            packageName,
            ...(matchedPkg ? { packageId: matchedPkg.id } : {}),
          }
        : { enrollFee: false as const }),
    };
  };

  const saveStudentAsHead = async (values: StudentFormValues) => {
    const parentPin = values.parentPin.replace(/\D/g, "");
    if (parentPin && !/^\d{4,6}$/.test(parentPin)) {
      toast.error("Parent PIN must be 4 to 6 digits");
      return;
    }
    setStudentBusy(true);
    try {
      const monthly = parseRupees(values.feeAmount, 15000);
      const shouldEnroll = !editingStudent || values.enrollFee;
      const body = {
        name: values.name.trim(),
        dob: values.dob || undefined,
        parentName: values.parentName,
        parentPhone: values.parentPhone,
        parentEmail: values.parentEmail || undefined,
        ...(parentPin ? { parentPin } : {}),
        batchId: values.batchId || undefined,
        role: values.role,
        feeAmount: monthly,
        joinDate: values.joinDate || undefined,
        medicalNotes: values.medicalNotes,
        ...feePlanBody(values, shouldEnroll),
      };
      if (editingStudent) {
        await api.coachUpdateStudent(editingStudent.id, body);
        toast.success(shouldEnroll ? "Student & fee plan updated" : "Student updated");
      } else {
        await api.coachCreateStudent(body);
        toast.success("Student added with their fee plan");
      }
      setEditingStudent(undefined);
      await refresh();
      if (isHeadCoach) setLedger(await api.coachFeeLedger());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setStudentBusy(false);
    }
  };

  const deleteStudentAsHead = async (s: Student) => {
    if (!confirm(`Delete ${s.name}? This cannot be undone.`)) return;
    try {
      await api.coachDeleteStudent(s.id);
      toast.success("Student deleted");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const markReceived = async (studentId: string, studentName: string, month: string) => {
    const key = `${studentId}:${month}`;
    setReceiptBusy(key);
    try {
      const res = await api.coachRecordFeeReceived({ studentId, month });
      toast.success(
        res.alreadyRecorded ? `${studentName} - ${month} was already received` : `${studentName} - ${month} marked received`
      );
      setLedger(await api.coachFeeLedger());
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not record fee");
    } finally {
      setReceiptBusy(null);
    }
  };

  const savePackageAmount = async (pkgId: string) => {
    const amount = Number(pkgDrafts[pkgId]);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error("Enter a monthly amount. 0 is allowed.");
      return;
    }
    setPkgBusy(pkgId);
    try {
      await api.coachUpdateFeePackage(pkgId, { monthlyAmount: amount });
      toast.success("Fee package updated");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setPkgBusy(null);
    }
  };

    const onTabChange = (id: string) => {
    setTab(id);
    void refresh().catch(() => undefined);
  };

  const tabs = [
    { id: "home", label: "Dashboard", shortLabel: "Home", icon: <Home className="h-4 w-4" /> },
    { id: "students", label: "Players", shortLabel: "Players", icon: <Users className="h-4 w-4" /> },
    { id: "attendance", label: "Attendance", shortLabel: "Attend.", icon: <Calendar className="h-4 w-4" /> },
    ...(isHeadCoach
      ? [{ id: "fees", label: "Fee structures", shortLabel: "Fees", icon: <CreditCard className="h-4 w-4" /> }]
      : []),
    { id: "assess", label: "Assessments", shortLabel: "Assess", icon: <Award className="h-4 w-4" /> },
  ];

  return (
    <PortalShell
      title="Coach Dashboard"
      subtitle="TwinOxis SportsOS"
      roleLabel="Coach"
      tabs={tabs}
      activeTab={tab}
      onTabChange={onTabChange}
    >
      {loading && <p className="text-sm text-muted-foreground py-8 text-center">Loading coach dashboard…</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}

      {data && (
        <div className="space-y-6">
          {tab === "home" && (
            <div className="space-y-6">
              <PageHeader
                title="Welcome back"
                description={
                  isHeadCoach
                    ? `Academy overview and fee prices, ${data.coach.name.split(" ")[0]}.`
                    : `All academy players, ${data.coach.name.split(" ")[0]}.`
                }
                actions={
                  <Button className="bg-primary text-primary-foreground" onClick={() => setTab("attendance")}>
                    <CalendarCheck className="h-4 w-4 mr-2" /> Mark attendance
                  </Button>
                }
              />

              <div className={cn("grid grid-cols-2 gap-3 sm:gap-4", isHeadCoach ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
                <StatCard label="Batches" value={String(batches.length)} icon={<Layers className="h-4 w-4" />} />
                <StatCard label="Players" value={String(students.length)} icon={<Users className="h-4 w-4" />} />
                <StatCard
                  label="Avg attendance"
                  value={avgAtt ? `${avgAtt}%` : "-"}
                  icon={<CalendarCheck className="h-4 w-4" />}
                  tone={avgAtt > 0 && avgAtt < 70 ? "warning" : "success"}
                />
                {isHeadCoach && (
                  <StatCard
                    label="Overdue fees"
                    value={String(overdue.length)}
                    icon={<AlertTriangle className="h-4 w-4" />}
                    hint={overdue.length ? inr(overdueAmount) : "All clear"}
                    tone={overdue.length ? "danger" : "success"}
                  />
                )}
              </div>

              {isHeadCoach && feePackages.length > 0 && (
                <div className="rounded-2xl border border-border bg-card p-5">
                  <h3 className="font-display font-semibold">Fee prices</h3>
                  <p className="text-xs text-muted-foreground mt-1">Visible to head coach and the team portal only.</p>
                  <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {feePackages.map((p) => (
                      <div key={p.id} className="rounded-xl border border-border px-3 py-3">
                        <p className="text-xs text-muted-foreground">{p.name}</p>
                        <p className="font-display font-semibold mt-1">{inr(p.monthlyAmount)}<span className="text-xs font-normal text-muted-foreground">/mo</span></p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{p.months} mo · {inr(p.totalAmount)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className={cn("grid gap-4", isHeadCoach ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
                {isHeadCoach && (
                  <AlertCard
                    tone={overdue.length ? "danger" : "info"}
                    icon={<AlertTriangle className="h-4 w-4" />}
                    title={overdue.length ? `${overdue.length} player(s) with overdue fees` : "No fee alerts"}
                    desc={overdue.length ? `${inr(overdueAmount)} pending across the academy.` : "All players paid up."}
                    cta="Review fees"
                    onClick={() => { setStudentFilter("overdue"); setTab("fees"); }}
                  />
                )}
                <AlertCard
                  tone={lowAtt.length ? "warning" : "info"}
                  icon={<TrendingUp className="h-4 w-4" />}
                  title={lowAtt.length ? `${lowAtt.length} below 70% attendance` : "Attendance healthy"}
                  desc="Based on recorded sessions across the academy."
                  cta="View players"
                  onClick={() => { setStudentFilter("lowatt"); setTab("students"); }}
                />
                <AlertCard
                  tone="info"
                  icon={<Award className="h-4 w-4" />}
                  title="Update assessments"
                  desc="Edit monthly batting, bowling, fielding scores."
                  cta="Assessments"
                  onClick={() => setTab("assess")}
                />
              </div>

              <div className="grid lg:grid-cols-5 gap-4">
                <div className="lg:col-span-3 min-w-0 rounded-2xl border border-border bg-card p-5 overflow-hidden">
                  <div className="mb-4">
                    <h3 className="font-display font-semibold">Attendance trend</h3>
                    <p className="text-xs text-muted-foreground">All batches - last 4 weeks</p>
                  </div>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={trendData} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                        <XAxis dataKey="week" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                        <YAxis domain={[0, 100]} stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} width={28} />
                        <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8 }} />
                        <Line type="monotone" dataKey="attendance" stroke="hsl(var(--primary))" strokeWidth={2.5} dot={{ r: 4, fill: "hsl(var(--primary))" }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="lg:col-span-2 rounded-2xl border border-border bg-card overflow-hidden">
                  <div className="p-5 border-b border-border flex items-center justify-between">
                    <div>
                      <h3 className="font-display font-semibold">Academy batches</h3>
                      <p className="text-xs text-muted-foreground">{students.length} players</p>
                    </div>
                    <Button size="sm" variant="ghost" className="text-primary" onClick={() => setTab("attendance")}>
                      Mark <ArrowRight className="ml-1 h-3 w-3" />
                    </Button>
                  </div>
                  <div className="divide-y divide-border">
                    {batches.length === 0 ? (
                      <p className="px-5 py-6 text-sm text-muted-foreground">No batches yet.</p>
                    ) : (
                      batches.map((b) => (
                        <div key={b.id} className="px-5 py-4 flex items-center justify-between gap-2 hover:bg-muted/20 transition-colors">
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{b.name}</p>
                            <p className="text-xs text-muted-foreground truncate">{b.time} · {b.venue}</p>
                          </div>
                          <Badge variant="outline">{b.studentCount}</Badge>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {tournaments.length > 0 && (
                <div className="rounded-2xl border border-border bg-card overflow-hidden">
                  <div className="p-5 border-b border-border flex items-center gap-2">
                    <Trophy className="h-4 w-4 text-primary" />
                    <h3 className="font-display font-semibold">Tournaments</h3>
                  </div>
                  <div className="divide-y divide-border sm:grid sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
                    {tournaments.slice(0, 3).map((t) => (
                      <div key={t.id} className="px-5 py-4 border-b border-border sm:border-b-0 sm:border-r last:border-0">
                        <p className="text-sm font-medium">{t.name}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {t.format} · {t.startDate} → {t.endDate}
                        </p>
                        <Badge variant="outline" className="mt-2 text-[10px] capitalize">{t.status}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "students" && (
            <div className="space-y-6">
              <PageHeader
                title="Players"
                description={
                  isHeadCoach
                    ? "Add, edit, and enroll students on fee packages."
                    : "Every academy player. Open a player for details. Attendance and scores can be updated for anyone."
                }
                actions={
                  isHeadCoach ? (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" onClick={() => setShowParentImport((open) => !open)}>
                        Import parent logins
                      </Button>
                      <Button className="bg-primary text-primary-foreground" onClick={() => setEditingStudent(null)}>
                        <Plus className="h-4 w-4 mr-1.5" /> Add student
                      </Button>
                    </div>
                  ) : undefined
                }
              />
              {isHeadCoach && showParentImport && <ParentImportPanel mode="coach" />}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {([
                  ["all", `All (${students.length})`],
                  ...(isHeadCoach ? [["overdue", `Fees due (${overdue.length})`] as const] : []),
                  ["lowatt", `Low att. (${lowAtt.length})`],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setStudentFilter(id)}
                    className={cn(
                      "shrink-0 px-3 py-1.5 rounded-lg text-xs border",
                      studentFilter === id
                        ? "bg-primary text-primary-foreground border-primary"
                        : "border-border text-muted-foreground hover:bg-muted/30"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="rounded-2xl border border-border bg-card overflow-hidden">
                <div className="divide-y divide-border">
                  {filteredStudents.length === 0 ? (
                    <p className="px-5 py-8 text-sm text-muted-foreground text-center">No players in this filter.</p>
                  ) : (
                    filteredStudents.map((s) => (
                      <StudentRow
                        key={s.id}
                        s={s}
                        batches={batches}
                        showFees={isHeadCoach}
                        onOpen={() => setDetailId(s.id)}
                        onEdit={isHeadCoach ? () => setEditingStudent(s) : undefined}
                        onDelete={isHeadCoach ? () => void deleteStudentAsHead(s) : undefined}
                      />
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === "attendance" && (
            <div className="space-y-6">
              <PageHeader
                title="Attendance"
                description="Saturday and Sunday are off for every batch. On other days, mark present, absent, or no session."
                actions={
                  <Button
                    className="bg-primary text-primary-foreground"
                    disabled={saving || weekend || !batchStudents.length}
                    onClick={() => void saveAttendance()}
                  >
                    {saving ? "Saving…" : "Save attendance"}
                  </Button>
                }
              />
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="flex-1">
                  <label className="text-xs text-muted-foreground mb-1.5 block">Batch</label>
                  <Select value={activeBatch} onValueChange={setBatchId}>
                    <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                    <SelectContent>
                      {batches.map((b) => (
                        <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Date</label>
                  <input
                    type="date"
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
              </div>

              {weekend ? (
                <WeekendOffNotice
                  date={date}
                  weekday={weekdayName(date)}
                  closureTitle={dayClosure?.title}
                  closureReason={dayClosure?.reason}
                />
              ) : dayClosure ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
                  <p className="font-medium">No session: {dayClosure.title}</p>
                  {dayClosure.reason ? <p className="text-xs text-muted-foreground mt-0.5">{dayClosure.reason}</p> : null}
                </div>
              ) : null}

              <div className="rounded-2xl border border-border bg-card overflow-hidden">
                <div className="p-5 border-b border-border">
                  <h3 className="font-display font-semibold">Roster</h3>
                  <p className="text-xs text-muted-foreground">
                    {batchStudents.length} students. P Present, A Absent, NS No session. Saved leave and late marks stay as they are.
                  </p>
                </div>
                <div className="divide-y divide-border">
                  {batchStudents.length === 0 ? (
                    <p className="px-5 py-8 text-sm text-muted-foreground text-center">No students in this batch.</p>
                  ) : (
                    batchStudents.map((s) => (
                      <div key={s.id} className="px-5 py-4 space-y-2 hover:bg-muted/20 transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={cn("h-10 w-10 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0", initialsColor(s.name))}>
                              {initialsOf(s.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{s.name}</p>
                              <p className="text-xs text-muted-foreground truncate">{s.role || "Player"}</p>
                            </div>
                          </div>
                          <AttendanceStatusPicker
                            value={marks[s.id]}
                            locked={weekend}
                            onChange={(status) =>
                              setMarks((prev) => {
                                if (isHistoricalStatus(prev[s.id])) return prev;
                                return { ...prev, [s.id]: status };
                              })
                            }
                          />
                        </div>
                        {(weekend || isHistoricalStatus(marks[s.id])) && notesByStudent[s.id] ? (
                          <p className="text-[11px] text-muted-foreground">{notesByStudent[s.id]}</p>
                        ) : null}
                        {!weekend && marks[s.id] === "no_session" ? (
                          <Input
                            className="h-8 text-xs"
                            placeholder="Note for parents"
                            value={notesByStudent[s.id] || ""}
                            onChange={(e) =>
                              setNotesByStudent((prev) => ({ ...prev, [s.id]: e.target.value }))
                            }
                          />
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              </div>

              {isHeadCoach && (
                <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
                  <h3 className="font-display font-semibold">Declare academy no-session / holiday</h3>
                  <p className="text-xs text-muted-foreground">
                    Head coach only - parents and all coaches see this on calendars.
                  </p>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Date</label>
                      <input
                        type="date"
                        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                        value={closureForm.date}
                        onChange={(e) => setClosureForm((f) => ({ ...f, date: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className="text-xs text-muted-foreground mb-1 block">Type</label>
                      <Select value={closureForm.type} onValueChange={(v) => setClosureForm((f) => ({ ...f, type: v }))}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="holiday">Holiday</SelectItem>
                          <SelectItem value="closure">Academy closure</SelectItem>
                          <SelectItem value="rain">Rain / weather</SelectItem>
                          <SelectItem value="other">Other</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <Input
                    placeholder="Title (e.g. Independence Day / Ground closed)"
                    value={closureForm.title}
                    onChange={(e) => setClosureForm((f) => ({ ...f, title: e.target.value }))}
                  />
                  <Input
                    placeholder="Reason shown to parents"
                    value={closureForm.reason}
                    onChange={(e) => setClosureForm((f) => ({ ...f, reason: e.target.value }))}
                  />
                  <Button
                    className="bg-primary text-primary-foreground"
                    disabled={closureBusy}
                    onClick={() => void saveClosure()}
                  >
                    {closureBusy ? "Saving…" : "Publish no-session day"}
                  </Button>
                  {closures.length > 0 && (
                    <div className="pt-2 space-y-2">
                      {closures.slice(0, 8).map((c) => (
                        <div key={c.id} className="flex items-center justify-between gap-2 text-sm border border-border rounded-lg px-3 py-2">
                          <div className="min-w-0">
                            <p className="font-medium truncate">{c.date} · {c.title}</p>
                            {c.reason ? <p className="text-xs text-muted-foreground truncate">{c.reason}</p> : null}
                          </div>
                          <Button size="sm" variant="outline" className="text-destructive shrink-0" onClick={() => void removeClosure(c.id)}>
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === "fees" && isHeadCoach && (
            <div className="space-y-6">
              <PageHeader
                title="Fee collection"
                description="Month-by-month history. Mark a month received once. A mistaken receipt can be reversed and stays in the history."
                actions={
                  <Button variant="outline" onClick={() => setEditingStudent(null)}>
                    <Plus className="h-4 w-4 mr-1.5" /> Add student
                  </Button>
                }
              />
              <div className="grid sm:grid-cols-2 gap-3">
                {feePackages.map((p) => {
                  const draft = pkgDrafts[p.id] ?? String(p.monthlyAmount);
                  const draftNum = Number(draft) || 0;
                  return (
                    <div key={p.id} className="rounded-2xl border border-border bg-card p-5 space-y-3">
                      <div>
                        <p className="font-display font-semibold">{p.name}</p>
                        <p className="text-xs text-muted-foreground mt-1">{p.description || `${p.months} months`}</p>
                      </div>
                      <div className="flex items-end gap-2">
                        <div className="flex-1 space-y-1">
                          <label className="text-[11px] text-muted-foreground">Monthly ₹</label>
                          <Input
                            type="number"
                            min={0}
                            className="h-10"
                            value={draft}
                            onChange={(e) => setPkgDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          />
                        </div>
                        <Button
                          size="sm"
                          className="h-10 bg-primary text-primary-foreground"
                          disabled={pkgBusy === p.id || draftNum === p.monthlyAmount}
                          onClick={() => void savePackageAmount(p.id)}
                        >
                          <Save className="h-3.5 w-3.5 mr-1" />
                          {pkgBusy === p.id ? "…" : "Save"}
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {p.months} mo · total {inr(draftNum * p.months)}
                      </p>
                    </div>
                  );
                })}
              </div>
              <FeeCollectionBoard
                ledger={ledger}
                inr={inr}
                busyKey={receiptBusy}
                onMark={(id, name, month) => void markReceived(id, name, month)}
                onReverse={async ({ paymentId, studentName, month, reason }) => {
                  await api.coachReversePayment(paymentId, reason);
                  toast.success(`${studentName}: ${month} receipt reversed`);
                  setLedger(await api.coachFeeLedger());
                  setFeeRevision((n) => n + 1);
                  await refresh();
                }}
              />
            </div>
          )}

          {tab === "assess" && (
            <div className="space-y-6">
              <PageHeader title="Assessments" description="Update monthly performance scores and coach notes." />
              {students.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">No players yet.</p>
              ) : (
                <div className="grid lg:grid-cols-2 gap-4">
                  <div className="space-y-4">
                    <div>
                      <label className="text-xs text-muted-foreground mb-1.5 block">Player</label>
                      <Select
                        value={assessStudent?.id || ""}
                        onValueChange={(id) => {
                          setAssessId(id);
                          const s = students.find((x) => x.id === id);
                          if (s) setScoreDraft({ ...s.scores });
                        }}
                      >
                        <SelectTrigger><SelectValue placeholder="Select player" /></SelectTrigger>
                        <SelectContent>
                          {students.map((s) => (
                            <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
                      <h3 className="font-display font-semibold">Monthly assessment (1–5)</h3>
                      {(
                        [
                          ["batting", "Batting"],
                          ["bowling", "Bowling"],
                          ["fielding", "Fielding"],
                          ["fitness", "Fitness"],
                          ["temperament", "Temperament"],
                        ] as const
                      ).map(([key, label]) => (
                        <div key={key} className="flex items-center justify-between gap-3">
                          <span className="text-sm">{label}</span>
                          <div className="flex gap-1">
                            {SCORE_LEVELS.map((n) => (
                              <button
                                key={n}
                                type="button"
                                onClick={() => setScoreDraft((d) => ({ ...d, [key]: n }))}
                                className={cn(
                                  "h-9 w-9 rounded-lg text-sm font-semibold border",
                                  Math.round(scoreDraft[key]) === n
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : "border-border text-muted-foreground hover:bg-muted/30"
                                )}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      <Button
                        className="w-full bg-primary text-primary-foreground"
                        disabled={assessBusy || !assessStudent}
                        onClick={() => void saveScores()}
                      >
                        {assessBusy ? "Saving…" : "Save scores"}
                      </Button>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
                    <h3 className="font-display font-semibold">Coach note</h3>
                    <textarea
                      className="w-full min-h-[100px] rounded-md border border-input bg-background px-3 py-2 text-sm"
                      placeholder={`Note about ${assessStudent?.name || "player"}…`}
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                    />
                    <Button variant="outline" className="w-full" disabled={assessBusy} onClick={() => void saveNote()}>
                      Add note
                    </Button>
                    <div className="divide-y divide-border max-h-56 overflow-y-auto">
                      {notes
                        .filter((n) => n.studentId === assessStudent?.id)
                        .slice(0, 8)
                        .map((n) => (
                          <div key={n.id} className="py-3">
                            <p className="text-xs text-muted-foreground">
                              {n.author || "Coach"} · {new Date(n.createdAt).toLocaleDateString("en-IN")}
                            </p>
                            <p className="text-sm mt-0.5">{n.note}</p>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <PlayerDetail
        student={students.find((s) => s.id === detailId) || null}
        batches={batches}
        notes={notes}
        showFees={isHeadCoach}
        canResetParentPin={isHeadCoach}
        feeRevision={feeRevision}
        onClose={() => setDetailId(null)}
        onFeeReversed={async () => {
          setFeeRevision((n) => n + 1);
          if (isHeadCoach) setLedger(await api.coachFeeLedger());
          await refresh();
        }}
      />

      <StudentFormDialog
        open={editingStudent !== undefined}
        onClose={() => setEditingStudent(undefined)}
        student={editingStudent ?? null}
        batches={batches}
        packages={feePackages as FeePackageOption[]}
        onSubmit={saveStudentAsHead}
        busy={studentBusy}
      />
    </PortalShell>
  );
}

function AlertCard({
  tone,
  icon,
  title,
  desc,
  cta,
  onClick,
}: {
  tone: "danger" | "warning" | "info";
  icon: React.ReactNode;
  title: string;
  desc: string;
  cta: string;
  onClick: () => void;
}) {
  const tones = {
    danger: "border-destructive/30 bg-destructive/5",
    warning: "border-amber-500/30 bg-amber-500/5",
    info: "border-blue-500/30 bg-blue-500/5",
  };
  return (
    <div className={cn("rounded-2xl border p-5 h-full", tones[tone])}>
      <div className="flex items-start gap-3">
        <div className="mt-0.5">{icon}</div>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">{title}</p>
          <p className="text-xs text-muted-foreground mt-1">{desc}</p>
          <Button type="button" size="sm" variant="outline" className="mt-3 h-8 text-xs" onClick={onClick}>
            {cta} <ArrowRight className="ml-1 h-3 w-3" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function generateParentPin(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function PlayerDetail({
  student,
  batches,
  notes,
  showFees,
  canResetParentPin,
  feeRevision,
  onClose,
  onFeeReversed,
}: {
  student: Student | null;
  batches: { id: string; name: string }[];
  notes: { id: string; studentId: string; note: string; author?: string | null; createdAt: string }[];
  showFees: boolean;
  canResetParentPin?: boolean;
  feeRevision: number;
  onClose: () => void;
  onFeeReversed: () => Promise<void>;
}) {
  const batch = batches.find((b) => b.id === student?.batchId);
  const playerNotes = notes.filter((n) => n.studentId === student?.id).slice(0, 6);
  const [pin, setPin] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState("");
  const [payments, setPayments] = useState<FeePayment[]>([]);

  useEffect(() => {
    setPin("");
    setPinError("");
    setPinBusy(false);
  }, [student?.id]);

  useEffect(() => {
    if (!student || !showFees) {
      setPayments([]);
      return;
    }
    let cancelled = false;
    void api.coachListPayments(student.id)
      .then((rows) => { if (!cancelled) setPayments(rows); })
      .catch(() => { if (!cancelled) setPayments([]); });
    return () => { cancelled = true; };
  }, [student, showFees, feeRevision]);

  const resetParentPin = async () => {
    if (!student) return;
    const next = pin.replace(/\D/g, "");
    if (!/^\d{4,6}$/.test(next)) {
      setPinError("PIN must be 4 to 6 digits");
      return;
    }
    setPinBusy(true);
    setPinError("");
    try {
      const res = await api.coachResetParentPin(student.id, next);
      toast.success(res.message);
      setPin("");
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Could not reset parent PIN");
    } finally {
      setPinBusy(false);
    }
  };

  return (
    <Dialog open={!!student} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[85dvh] overflow-y-auto">
        {student && (
          <>
            <DialogHeader>
              <DialogTitle>{student.name}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">
                {batch?.name || "Unassigned"} · {student.role || "Player"}
                {student.age ? ` · ${student.age} yrs` : ""}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-border px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Attendance</p>
                  <p className="font-medium">{student.attendancePct > 0 ? `${student.attendancePct}%` : "-"}</p>
                </div>
                <div className="rounded-lg border border-border px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Parent</p>
                  <p className="font-medium truncate">{student.parentName || "-"}</p>
                  <p className="text-xs text-muted-foreground">{student.parentPhone || ""}</p>
                </div>
              </div>
              <div className="rounded-lg border border-border px-3 py-2 space-y-1">
                <p className="text-[11px] text-muted-foreground">Scores</p>
                <p>Batting {student.scores.batting} · Bowling {student.scores.bowling}</p>
                <p>Fielding {student.scores.fielding} · Fitness {student.scores.fitness} · Temperament {student.scores.temperament}</p>
              </div>
              {showFees && (
                <div className="rounded-lg border border-border px-3 py-2 space-y-2">
                  <p className="text-[11px] text-muted-foreground">Fee</p>
                  <p className="font-medium">
                    {inr(student.feeAmount)} / month · {student.feeStatus === "paid" ? "Paid" : "Due"}
                  </p>
                  <PaymentHistoryList
                    payments={payments}
                    canReverse
                    onReverse={async (paymentId, reason) => {
                      await api.coachReversePayment(paymentId, reason);
                      toast.success("Receipt reversed. This month is unpaid again.");
                      await onFeeReversed();
                    }}
                  />
                </div>
              )}
              {canResetParentPin && (
                <div className="rounded-lg border border-border px-3 py-3 space-y-2">
                  <p className="text-[11px] text-muted-foreground">Reset parent PIN</p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Sets the parent portal PIN for {student.parentPhone || "this WhatsApp"}. They must choose a new PIN after signing in.
                  </p>
                  {!student.parentPhone ? (
                    <p className="text-xs text-destructive">Add a parent WhatsApp on the student first.</p>
                  ) : (
                    <>
                      <div className="flex gap-2">
                        <Input
                          className="h-10 font-mono tracking-widest"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="4 to 6 digits"
                          maxLength={6}
                          value={pin}
                          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="h-10 shrink-0"
                          onClick={() => {
                            setPin(generateParentPin());
                            setPinError("");
                          }}
                        >
                          Generate
                        </Button>
                      </div>
                      {pinError && <p className="text-xs text-destructive">{pinError}</p>}
                      <Button
                        type="button"
                        className="w-full h-10 bg-primary text-primary-foreground"
                        disabled={pinBusy || !pin}
                        onClick={() => void resetParentPin()}
                      >
                        {pinBusy ? "Saving…" : "Reset parent PIN"}
                      </Button>
                    </>
                  )}
                </div>
              )}
              {student.medicalNotes ? (
                <div className="rounded-lg border border-border px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Medical notes</p>
                  <p>{student.medicalNotes}</p>
                </div>
              ) : null}
              {playerNotes.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] text-muted-foreground">Coach notes</p>
                  {playerNotes.map((n) => (
                    <div key={n.id} className="rounded-lg border border-border px-3 py-2">
                      <p className="text-xs text-muted-foreground">{n.author || "Coach"}</p>
                      <p>{n.note}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StudentRow({
  s,
  batches,
  showFees,
  onOpen,
  onEdit,
  onDelete,
}: {
  s: Student;
  batches: { id: string; name: string }[];
  showFees?: boolean;
  onOpen?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const batch = batches.find((b) => b.id === s.batchId);
  return (
    <div
      className="px-5 py-4 flex items-center justify-between gap-2 hover:bg-muted/20 transition-colors cursor-pointer"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") onOpen?.();
      }}
      role="button"
      tabIndex={0}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className={cn("h-10 w-10 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0", initialsColor(s.name))}>
          {initialsOf(s.name)}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{s.name}</p>
          <p className="text-xs text-muted-foreground truncate">
            {batch?.name || "Unassigned"} · {s.role || "Player"}
            {showFees ? ` · ${inr(s.feeAmount)}/mo` : ""}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <div className="text-right space-y-0.5">
          <p className={cn("text-sm font-medium", s.attendancePct > 0 && s.attendancePct < 70 ? "text-destructive" : "text-primary")}>
            {s.attendancePct > 0 ? `${s.attendancePct}%` : "-"}
          </p>
          {showFees && s.feeStatus !== "paid" && (
            <Badge variant="outline" className="text-[10px] text-destructive border-destructive/30">Fee due</Badge>
          )}
        </div>
        {onEdit && (
          <Button size="sm" variant="outline" className="h-8 px-2" onClick={(e) => { e.stopPropagation(); onEdit(); }}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}
        {onDelete && (
          <Button size="sm" variant="outline" className="h-8 px-2 text-destructive" onClick={(e) => { e.stopPropagation(); onDelete(); }}>
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}
