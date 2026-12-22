import { ReactNode, useEffect, useMemo, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Home, Users, Contact, Layers, CreditCard, CalendarCheck, TrendingUp,
  MessageCircle, BarChart3, Settings, Bell, Menu, X, MoreHorizontal, Trophy, LogOut, ClipboardList,
  AlertTriangle,
} from "lucide-react";
import { ChangePinButton } from "@/components/auth/ChangePinForm";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAcademy } from "@/context/AcademyContext";
import { useAuth } from "@/context/AuthContext";
import { initialsOf } from "@/lib/api";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/app", label: "Dashboard", icon: Home, end: true },
  { to: "/app/students", label: "Students", icon: Users },
  { to: "/app/parents", label: "Parents", icon: Contact },
  { to: "/app/batches", label: "Batches", icon: Layers },
  { to: "/app/coaches", label: "Coaches", icon: ClipboardList },
  { to: "/app/fees", label: "Fee Management", icon: CreditCard },
  { to: "/app/attendance", label: "Attendance", icon: CalendarCheck },
  { to: "/app/performance", label: "Performance", icon: TrendingUp },
  { to: "/app/communications", label: "Communications", icon: MessageCircle },
  { to: "/app/tournaments", label: "Tournaments", icon: Trophy },
  { to: "/app/reports", label: "Reports", icon: BarChart3 },
  { to: "/app/settings", label: "Settings", icon: Settings },
];

const MOBILE_NAV = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/app/students", label: "Students", icon: Users },
  { to: "/app/fees", label: "Fees", icon: CreditCard },
  { to: "/app/attendance", label: "Attend.", icon: CalendarCheck },
  { to: "/app/more", label: "More", icon: MoreHorizontal },
];

type HeaderNote = {
  id: string;
  title: string;
  desc: string;
  tone: "danger" | "warning" | "info" | "success";
  to: string;
};

export const AppLayout = ({ children }: { children: ReactNode }) => {
  const { academyName, overdueCount, overdue8Count, students, recentActivity, inr } = useAcademy();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const signOut = () => {
    logout();
    navigate("/app/login", { replace: true });
  };

  const userInitials = user?.name ? initialsOf(user.name) : "SS";

  const notifications = useMemo(() => {
    const items: HeaderNote[] = [];
    if (overdue8Count > 0) {
      items.push({
        id: "overdue8",
        title: `${overdue8Count} student${overdue8Count === 1 ? "" : "s"} overdue 8+ days`,
        desc: "Open Fees to follow up on critical dues.",
        tone: "danger",
        to: "/app/fees",
      });
    }
    if (overdueCount > overdue8Count) {
      const mild = overdueCount - overdue8Count;
      items.push({
        id: "overdue",
        title: `${mild} fee reminder${mild === 1 ? "" : "s"}`,
        desc: `${inr(students.filter((s) => s.feeStatus !== "paid").reduce((a, s) => a + (s.feeAmount || 0), 0))} pending overall.`,
        tone: "warning",
        to: "/app/fees",
      });
    }
    const atRisk = students.filter((s) => s.attendancePct > 0 && s.attendancePct < 70).length;
    if (atRisk > 0) {
      items.push({
        id: "attendance",
        title: `${atRisk} student${atRisk === 1 ? "" : "s"} below 70% attendance`,
        desc: "Review Attendance and message parents.",
        tone: "warning",
        to: "/app/attendance",
      });
    }
    for (const a of recentActivity.slice(0, 4)) {
      items.push({
        id: `act-${a.text}-${a.time}`,
        title: a.text,
        desc: a.time || "Recent",
        tone: a.tone === "warning" ? "warning" : a.tone === "success" ? "success" : "info",
        to: "/app",
      });
    }
    if (items.length === 0) {
      items.push({
        id: "clear",
        title: "You're all caught up",
        desc: "No fee or attendance alerts right now.",
        tone: "success",
        to: "/app",
      });
    }
    return items.slice(0, 8);
  }, [overdue8Count, overdueCount, students, recentActivity, inr]);

  const alertCount = notifications.filter((n) => n.tone === "danger" || n.tone === "warning").length;

  const openNote = (to: string) => {
    setNotesOpen(false);
    navigate(to);
  };

  return (
    <div className="app-shell min-h-dvh">
      <div className="flex">
        {/* Sidebar (desktop) */}
        <aside className="hidden lg:flex sticky top-0 h-screen w-64 shrink-0 flex-col border-r border-border/70 bg-card/40 backdrop-blur-md px-3 py-5">
          <div className="px-2 mb-6"><Logo /></div>
          <nav className="flex-1 space-y-1 overflow-y-auto scrollbar-thin">
            {NAV.map(item => (
              <NavItem key={item.to} {...item} />
            ))}
          </nav>
          <div className="mt-4 space-y-2">
            <div className="rounded-xl border border-border bg-muted/20 p-3 flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg gradient-primary flex items-center justify-center text-primary-foreground text-sm font-bold">
                {userInitials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{user?.name ?? academyName}</p>
                <p className="text-xs text-muted-foreground">Internal team</p>
              </div>
            </div>
            <ChangePinButton className="w-full justify-start" />
            <Button variant="outline" size="sm" className="w-full justify-start" onClick={signOut}>
              <LogOut className="h-3.5 w-3.5 mr-2" /> Sign out
            </Button>
          </div>
        </aside>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div className="lg:hidden fixed inset-0 z-50 bg-background/80 backdrop-blur-sm" onClick={() => setMobileOpen(false)}>
            <aside
              className="absolute left-0 top-0 bottom-0 w-[min(18rem,85vw)] bg-card/95 backdrop-blur-md border-r border-border/80 p-4 pt-[max(1rem,env(safe-area-inset-top))] animate-fade-in flex flex-col safe-pb"
              onClick={e => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-5">
                <Logo />
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="h-11 w-11 flex items-center justify-center rounded-lg hover:bg-muted/40"
                  aria-label="Close menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="space-y-1 flex-1 overflow-y-auto overscroll-contain">
                {NAV.map(item => <NavItem key={item.to} {...item} onClick={() => setMobileOpen(false)} />)}
              </nav>
              <div className="mt-4 space-y-2">
                <ChangePinButton className="w-full justify-start min-h-[44px]" />
                <Button variant="outline" className="w-full min-h-[44px]" onClick={() => { setMobileOpen(false); signOut(); }}>
                  <LogOut className="h-4 w-4 mr-2" /> Sign out
                </Button>
              </div>
            </aside>
          </div>
        )}

        {/* Main */}
        <main className="flex-1 min-w-0 pb-nav">
          <div className="sticky top-0 z-30 bg-background/80 backdrop-blur-md border-b border-border/70 safe-pt">
            <div className="px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-2 safe-px">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  className="lg:hidden h-11 w-11 -ml-1 flex items-center justify-center rounded-lg hover:bg-muted/40 shrink-0"
                  onClick={() => setMobileOpen(true)}
                  aria-label="Open menu"
                >
                  <Menu className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <h1 className="font-display font-semibold text-base sm:text-lg truncate">
                    {NAV.find(n => n.end ? location.pathname === n.to : location.pathname.startsWith(n.to))?.label ?? "Dashboard"}
                  </h1>
                  <p className="text-[11px] text-muted-foreground truncate hidden sm:block">{academyName}</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Popover open={notesOpen} onOpenChange={setNotesOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="relative h-11 w-11 rounded-lg border border-border flex items-center justify-center hover:bg-muted/50 transition-colors shrink-0"
                      aria-label="Notifications"
                    >
                      <Bell className="h-4 w-4" />
                      {alertCount > 0 && (
                        <Badge className="absolute -top-1 -right-1 h-4 min-w-[1rem] px-1 bg-primary text-primary-foreground text-[10px] border-0">
                          {alertCount > 9 ? "9+" : alertCount}
                        </Badge>
                      )}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    side="bottom"
                    sideOffset={8}
                    collisionPadding={12}
                    className="w-[min(22rem,calc(100vw-1.5rem))] p-0 overflow-hidden z-[60]"
                  >
                    <div className="px-4 py-3 border-b border-border text-left">
                      <p className="text-sm font-semibold">Notifications</p>
                      <p className="text-xs text-muted-foreground">Fees, attendance & recent activity</p>
                    </div>
                    <div className="max-h-[min(24rem,60vh)] overflow-y-auto divide-y divide-border">
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => openNote(n.to)}
                          className="w-full text-left px-4 py-3 flex gap-3 hover:bg-muted/30 transition-colors"
                        >
                          <span
                            className={cn(
                              "mt-1.5 h-2 w-2 rounded-full shrink-0",
                              n.tone === "danger" && "bg-destructive",
                              n.tone === "warning" && "bg-amber-400",
                              n.tone === "success" && "bg-primary",
                              n.tone === "info" && "bg-blue-400"
                            )}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="text-sm font-medium block leading-snug">{n.title}</span>
                            <span className="text-xs text-muted-foreground block mt-0.5">{n.desc}</span>
                          </span>
                          {(n.tone === "danger" || n.tone === "warning") && (
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-1" />
                          )}
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
                <Button variant="ghost" size="sm" className="hidden sm:flex h-9 text-xs" onClick={signOut}>
                  <LogOut className="h-3.5 w-3.5 mr-1.5" /> Sign out
                </Button>
                <button
                  type="button"
                  className="h-11 w-11 rounded-lg gradient-primary flex items-center justify-center text-primary-foreground text-xs font-bold lg:hidden"
                  onClick={() => setMobileOpen(true)}
                  aria-label="Account menu"
                >
                  {userInitials}
                </button>
              </div>
            </div>
          </div>

          <div className="p-3 sm:p-6 lg:p-8 animate-fade-in max-w-full min-w-0 lg:pb-8">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border/70 bg-card/90 backdrop-blur-md safe-pb safe-px">
        <ul className="grid grid-cols-5">
          {MOBILE_NAV.map(item => {
            const Icon = item.icon;
            if (item.to === "/app/more") {
              return (
                <li key={item.to}>
                  <button
                    type="button"
                    onClick={() => setMobileOpen(true)}
                    className="w-full flex flex-col items-center justify-center gap-0.5 min-h-[56px] py-2 text-muted-foreground"
                  >
                    <Icon className="h-5 w-5" />
                    <span className="text-[10px] leading-tight">{item.label}</span>
                  </button>
                </li>
              );
            }
            return (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      "flex flex-col items-center justify-center gap-0.5 min-h-[56px] py-2",
                      isActive ? "text-primary" : "text-muted-foreground"
                    )
                  }
                >
                  <Icon className="h-5 w-5" />
                  <span className="text-[10px] leading-tight">{item.label}</span>
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
};

const NavItem = ({ to, label, icon: Icon, end, onClick }: {
  to: string; label: string; icon: React.ComponentType<{ className?: string }>; end?: boolean; onClick?: () => void;
}) => (
  <NavLink
    to={to}
    end={end}
    onClick={onClick}
    className={({ isActive }) =>
      cn(
        "flex items-center gap-3 px-3 py-3 rounded-lg text-sm transition-colors min-h-[44px]",
        isActive
          ? "bg-primary/15 text-primary font-medium"
          : "text-muted-foreground hover:text-foreground hover:bg-muted/30"
      )
    }
  >
    <Icon className="h-4 w-4 shrink-0" />
    <span>{label}</span>
  </NavLink>
);
