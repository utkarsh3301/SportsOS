import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { MessageCircle, Phone, Calendar, Pencil, Trash2, Loader2 } from "lucide-react";
import { AttendanceDayGrid, AttendanceLegend } from "@/components/app/AttendanceCalendar";
import { PaymentHistoryList } from "@/components/app/PaymentHistoryList";
import { StartingPinBox } from "@/components/app/StartingPinBox";
import { useAcademy } from "@/context/AcademyContext";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { AttendanceGridDay, FeePayment, Student } from "@/lib/api";

export const StudentDetailModal = ({
  studentId,
  onClose,
  onEdit,
  onDelete,
}: {
  studentId: string | null;
  onClose: () => void;
  onEdit?: (s: Student) => void;
  onDelete?: (s: Student) => void;
}) => {
  const { students, getBatch, getCoach, initialsOf, initialsColor, inr, api, refresh } = useAcademy();
  const student = studentId ? students.find((s) => s.id === studentId) ?? null : null;
  const [grid, setGrid] = useState<AttendanceGridDay[]>([]);
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [enrollment, setEnrollment] = useState<{
    packageName?: string;
    startMonth?: string;
    endMonth?: string;
    months?: number;
    monthlyAmount?: number;
    paidCount?: number;
    dueCount?: number;
  } | null>(null);
  const [loadingExtra, setLoadingExtra] = useState(false);

  useEffect(() => {
    if (!studentId) {
      setGrid([]);
      setPayments([]);
      setEnrollment(null);
      return;
    }
    let cancelled = false;
    setLoadingExtra(true);
    Promise.all([
      api.attendanceGrid(studentId, 30).catch(() => ({ grid: [] as AttendanceGridDay[] })),
      api.listPayments(studentId).catch(() => [] as FeePayment[]),
      api.listFeeEnrollments({ studentId, status: "active" }).catch(() => []),
    ])
      .then(([g, p, enrollments]) => {
        if (cancelled) return;
        setGrid(g.grid || []);
        setPayments(p || []);
        setEnrollment((enrollments[0] as typeof enrollment) || null);
      })
      .finally(() => {
        if (!cancelled) setLoadingExtra(false);
      });
    return () => {
      cancelled = true;
    };
  }, [studentId, api]);

  const open = !!studentId && !!student;
  const batch = student ? getBatch(student.batchId) : undefined;
  const coach = batch ? getCoach(batch.coachId) : undefined;
  const wa = student?.parentPhone?.replace(/\D/g, "").replace(/^91/, "") || "";

  const scoreRows: [string, number][] = student
    ? [
        ["Batting", student.scores.batting],
        ["Bowling", student.scores.bowling],
        ["Fielding", student.scores.fielding],
        ["Fitness", student.scores.fitness],
      ]
    : [];

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto scrollbar-thin">
        {student && (
          <>
            <DialogHeader>
              <DialogTitle className="sr-only">{student.name}</DialogTitle>
            </DialogHeader>

            <div className="flex items-start gap-4 pb-5 border-b border-border">
              <div className={cn("h-16 w-16 rounded-2xl flex items-center justify-center text-lg font-bold", initialsColor(student.name))}>
                {initialsOf(student.name)}
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="font-display text-xl font-bold">{student.name}</h2>
                <p className="text-sm text-muted-foreground">
                  {batch?.name ?? "Unassigned"}{student.role ? ` · ${student.role}` : ""}
                  {coach ? ` • Coach ${coach.name}` : ""} • Age {student.age}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Badge variant="outline">Parent: {student.parentName || "-"}</Badge>
                  {student.parentPhone && (
                    <Badge variant="outline" className="gap-1"><Phone className="h-3 w-3" />{student.parentPhone}</Badge>
                  )}
                </div>
              </div>
              <div className="hidden sm:flex gap-2">
                {onEdit && (
                  <Button size="sm" variant="outline" onClick={() => onEdit(student)}>
                    <Pencil className="h-4 w-4 mr-1.5" /> Edit
                  </Button>
                )}
                {onDelete && (
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => onDelete(student)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
                {wa && (
                  <a href={`https://wa.me/91${wa}`} target="_blank" rel="noreferrer">
                    <Button size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90">
                      <MessageCircle className="h-4 w-4 mr-1.5" /> WhatsApp
                    </Button>
                  </a>
                )}
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-5 pt-2">
              <section>
                <h3 className="font-display font-semibold mb-3">Fee plan & payments</h3>
                {enrollment && (
                  <div className="mb-3 rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs space-y-0.5">
                    <p className="font-medium text-sm">{enrollment.packageName || "Active plan"}</p>
                    <p className="text-muted-foreground">
                      {enrollment.startMonth} → {enrollment.endMonth}
                      {enrollment.months ? ` · ${enrollment.months} months` : ""}
                      {enrollment.monthlyAmount != null
                        ? ` · ${inr(enrollment.monthlyAmount)}/mo`
                        : ""}
                    </p>
                    {(enrollment.paidCount != null || enrollment.dueCount != null) && (
                      <p className="text-muted-foreground">
                        Paid {enrollment.paidCount ?? 0} · Remaining {enrollment.dueCount ?? 0}
                      </p>
                    )}
                  </div>
                )}
                {loadingExtra ? (
                  <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
                ) : (
                  <PaymentHistoryList
                    payments={payments}
                    canReverse
                    onReverse={async (paymentId, reason) => {
                      await api.reversePayment(paymentId, reason);
                      toast.success("Receipt reversed. This month is unpaid again.");
                      const next = await api.listPayments(student.id).catch(() => [] as FeePayment[]);
                      setPayments(next);
                      const enrollments = await api.listFeeEnrollments({ studentId: student.id, status: "active" }).catch(() => []);
                      setEnrollment((enrollments[0] as typeof enrollment) || null);
                      await refresh();
                    }}
                  />
                )}
              </section>

              <section>
                <h3 className="font-display font-semibold mb-3 flex items-center gap-2">
                  <Calendar className="h-4 w-4" /> Last 30 days
                  <span className="text-xs font-normal text-muted-foreground">
                    ({student.attendancePct > 0 ? `${student.attendancePct}% overall` : "no marks yet"})
                  </span>
                </h3>
                <AttendanceDayGrid
                  days={grid.length ? grid : Array.from({ length: 30 }, (_, i) => ({ date: String(i), status: "none" as const }))}
                />
                <AttendanceLegend />
              </section>

              <section className="md:col-span-2">
                <StartingPinBox
                  description={`Sets a starting PIN for ${student.parentPhone || "this parent"}. They must choose a new PIN after signing in.`}
                  onSave={async (pin) => {
                    const res = await api.resetParentPinForStudent(student.id, pin);
                    toast.success(res.message);
                  }}
                />
              </section>

              <section className="md:col-span-2">
                <h3 className="font-display font-semibold mb-3">Performance scores</h3>
                <div className="space-y-3">
                  {scoreRows.map(([label, score]) => (
                    <div key={label}>
                      <div className="flex justify-between text-sm mb-1">
                        <span>{label}</span>
                        <span className="text-muted-foreground">{score}/5</span>
                      </div>
                      <Progress value={(Number(score) / 5) * 100} className="h-2" />
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
