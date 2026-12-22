import { useEffect, useMemo, useState } from "react";
import { Search, Grid3x3, List, Eye, Plus, Pencil, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/app/PageHeader";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StudentDetailModal } from "@/components/app/StudentDetailModal";
import {
  StudentFormDialog,
  type FeePackageOption,
  type StudentFormValues,
} from "@/components/app/StudentFormDialog";
import { useAcademy } from "@/context/AcademyContext";
import { cn, parseRupees } from "@/lib/utils";
import { toast } from "sonner";
import type { Student } from "@/lib/api";

const FEE_BADGES: Record<string, string> = {
  paid: "bg-primary/15 text-primary border-primary/30",
  overdue1: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  overdue8: "bg-destructive/15 text-destructive border-destructive/30",
};
const FEE_LABEL: Record<string, string> = { paid: "Paid", overdue1: "Overdue", overdue8: "Critical" };

type ActiveEnrollment = {
  packageId?: string | null;
  packageName?: string;
  months?: number;
  monthlyAmount?: number;
  startMonth?: string;
  endMonth?: string;
};

const Students = () => {
  const {
    students, batches, coaches, getBatch, getCoach, initialsOf, initialsColor, inr, api, refresh, loading,
  } = useAcademy();
  const [q, setQ] = useState("");
  const [batchFilter, setBatchFilter] = useState("all");
  const [feeFilter, setFeeFilter] = useState("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Student | null | undefined>(undefined); // undefined=closed, null=create
  const [busy, setBusy] = useState(false);
  const [packages, setPackages] = useState<FeePackageOption[]>([]);
  const [activeEnrollment, setActiveEnrollment] = useState<ActiveEnrollment | null>(null);

  useEffect(() => {
    void api.listFeePackages()
      .then((rows) => setPackages(rows as FeePackageOption[]))
      .catch(() => setPackages([]));
  }, [api]);

  useEffect(() => {
    if (!editing?.id) {
      setActiveEnrollment(null);
      return;
    }
    let cancelled = false;
    void api.listFeeEnrollments({ studentId: editing.id, status: "active" })
      .then((rows) => {
        if (cancelled) return;
        const row = rows[0] as ActiveEnrollment | undefined;
        setActiveEnrollment(row || null);
      })
      .catch(() => {
        if (!cancelled) setActiveEnrollment(null);
      });
    return () => {
      cancelled = true;
    };
  }, [editing, api]);

  const filtered = useMemo(() => students.filter((s) => {
    if (q && !s.name.toLowerCase().includes(q.toLowerCase())) return false;
    if (batchFilter !== "all" && s.batchId !== batchFilter) return false;
    if (feeFilter !== "all" && s.feeStatus !== feeFilter) return false;
    return true;
  }), [q, batchFilter, feeFilter, students]);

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
    const matchedPkg = packages.find((p) => p.months === months);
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
            // Link template by duration for naming only - amount stays this student's
            ...(matchedPkg ? { packageId: matchedPkg.id } : {}),
          }
        : { enrollFee: false as const }),
    };
  };

  const saveStudent = async (values: StudentFormValues) => {
    const parentPin = values.parentPin.replace(/\D/g, "");
    if (parentPin && !/^\d{4,6}$/.test(parentPin)) {
      toast.error("Parent PIN must be 4 to 6 digits");
      return;
    }
    setBusy(true);
    try {
      const monthly = parseRupees(values.feeAmount, 15000);
      const shouldEnroll = !editing || values.enrollFee;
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

      if (editing) {
        await api.updateStudent(editing.id, body);
        const phoneChanged =
          (editing.parentPhone || "").replace(/\D/g, "").slice(-10) !==
          (values.parentPhone || "").replace(/\D/g, "").slice(-10);
        toast.success(
          shouldEnroll
            ? phoneChanged
              ? `Updated + fee plan set - parent signs in with ${values.parentPhone.replace(/\D/g, "").slice(-10)}`
              : "Student & fee plan updated - monthly dues ready through package end"
            : phoneChanged
              ? `Student updated - parent must sign in with ${values.parentPhone.replace(/\D/g, "").slice(-10)}`
              : "Student updated - parent & coach portals stay in sync"
        );
      } else {
        await api.createStudent(body);
        toast.success(
          shouldEnroll
            ? "Student added with their fee plan - dues created through end date"
            : "Student added - parent portal login ready for that WhatsApp"
        );
      }
      setEditing(undefined);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const removeStudent = async (s: Student) => {
    if (!confirm(`Delete ${s.name}? This cannot be undone.`)) return;
    try {
      await api.deleteStudent(s.id);
      toast.success("Student deleted");
      if (openId === s.id) setOpenId(null);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Students"
        description={loading ? "Loading…" : `${students.length} active athletes across ${batches.length} batches.`}
        actions={
          <Button className="bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => setEditing(null)}>
            <Plus className="h-4 w-4 mr-1.5" /> Add student
          </Button>
        }
      />

      <div className="rounded-2xl border border-border bg-card p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input placeholder="Search students..." value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
        <Select value={batchFilter} onValueChange={setBatchFilter}>
          <SelectTrigger className="sm:w-44"><SelectValue placeholder="Batch" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All batches</SelectItem>
            {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={feeFilter} onValueChange={setFeeFilter}>
          <SelectTrigger className="sm:w-40"><SelectValue placeholder="Fee status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="overdue1">Overdue 1-7d</SelectItem>
            <SelectItem value="overdue8">Overdue 8+d</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex rounded-lg border border-border">
          <button onClick={() => setView("grid")} className={cn("px-3 py-2", view === "grid" ? "bg-primary/15 text-primary" : "text-muted-foreground")}><Grid3x3 className="h-4 w-4" /></button>
          <button onClick={() => setView("list")} className={cn("px-3 py-2", view === "list" ? "bg-primary/15 text-primary" : "text-muted-foreground")}><List className="h-4 w-4" /></button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card/50 py-16 text-center">
          <p className="font-display font-semibold">No students match your filters</p>
          <Button className="mt-4" variant="outline" onClick={() => setEditing(null)}>Add student</Button>
        </div>
      ) : (
        <>
        <div className={cn("grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3", view === "list" && "md:hidden")}>
          {filtered.map((s) => {
            const b = getBatch(s.batchId);
            const c = b ? getCoach(b.coachId) : undefined;
            return (
              <div key={s.id} className="rounded-2xl border border-border bg-card p-4 hover:border-primary/40 transition-colors">
                <div className="flex items-start gap-3">
                  <div className={cn("h-11 w-11 rounded-full flex items-center justify-center font-semibold text-sm", initialsColor(s.name))}>
                    {initialsOf(s.name)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium truncate">{s.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{b?.name ?? "Unassigned"}{s.role ? ` · ${s.role}` : ""}{c ? ` • ${c.name}` : ""}</p>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between">
                  <Badge variant="outline" className={cn("text-[10px]", FEE_BADGES[s.feeStatus])}>{FEE_LABEL[s.feeStatus]} • {inr(s.feeAmount)}</Badge>
                  <span className={cn("text-xs font-medium", s.attendancePct < 70 ? "text-destructive" : "text-primary")}>{s.attendancePct}%</span>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  <Button size="sm" variant="outline" className="text-xs" onClick={() => setOpenId(s.id)}>
                    <Eye className="h-3 w-3 mr-1" /> View
                  </Button>
                  <Button size="sm" variant="outline" className="text-xs" onClick={() => setEditing(s)}>
                    <Pencil className="h-3 w-3 mr-1" /> Edit
                  </Button>
                  <Button size="sm" variant="outline" className="text-xs text-destructive" onClick={() => void removeStudent(s)}>
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
        {view === "list" && (
        <div className="hidden md:block rounded-2xl border border-border bg-card overflow-hidden overflow-x-auto">
          <table className="w-full text-sm min-w-[700px]">
            <thead className="bg-muted/30 text-xs text-muted-foreground">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Student</th>
                <th className="text-left px-4 py-3 font-medium">Batch</th>
                <th className="text-left px-4 py-3 font-medium">Fee</th>
                <th className="text-left px-4 py-3 font-medium">Attendance</th>
                <th className="text-right px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((s) => {
                const b = getBatch(s.batchId);
                return (
                  <tr key={s.id} className="hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className={cn("h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold", initialsColor(s.name))}>{initialsOf(s.name)}</div>
                        <span className="font-medium">{s.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{b?.name ?? "-"}</td>
                    <td className="px-4 py-3"><Badge variant="outline" className={FEE_BADGES[s.feeStatus]}>{FEE_LABEL[s.feeStatus]}</Badge></td>
                    <td className={cn("px-4 py-3 font-medium", s.attendancePct < 70 ? "text-destructive" : "text-primary")}>{s.attendancePct}%</td>
                    <td className="px-4 py-3 text-right space-x-2">
                      <Button size="sm" variant="outline" onClick={() => setOpenId(s.id)}>View</Button>
                      <Button size="sm" variant="outline" onClick={() => setEditing(s)}>Edit</Button>
                      <Button size="sm" variant="outline" className="text-destructive" onClick={() => void removeStudent(s)}>Delete</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
      </>
      )}

      <StudentDetailModal
        studentId={openId}
        onClose={() => setOpenId(null)}
        onEdit={(s) => { setOpenId(null); setEditing(s); }}
        onDelete={(s) => void removeStudent(s)}
      />

      <StudentFormDialog
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        student={editing ?? null}
        batches={batches}
        coaches={coaches}
        packages={packages}
        activeEnrollment={activeEnrollment}
        onSubmit={saveStudent}
        busy={busy}
      />
    </div>
  );
};

export default Students;
