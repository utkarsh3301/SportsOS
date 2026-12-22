import { FormEvent, useEffect, useState, type ComponentType } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import {
  Award,
  BarChart3,
  CalendarCheck,
  CreditCard,
  Home,
  Layers,
  MessageCircle,
  Settings,
  StickyNote,
  TrendingUp,
  Trophy,
  User,
  Users,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/context/AuthContext";
import { api, type DemoLogins, type Portal } from "@/lib/api";
import { cn } from "@/lib/utils";

type Module = {
  icon: ComponentType<{ className?: string }>;
  title: string;
  desc: string;
};

type PortalTheme = {
  title: string;
  eyebrow: string;
  subtitle: string;
  home: string;
  hint: string;
  cta: string;
  accent: string;
  accentSoft: string;
  modules: Module[];
};

const THEMES: Record<Portal, PortalTheme> = {
  parent: {
    title: "Parent Portal",
    eyebrow: "For parents & guardians",
    subtitle: "Stay on top of fees, attendance, coach feedback, and your child’s progress - from your phone.",
    home: "/parent",
    hint: "Sign in with the WhatsApp number already on your child’s academy profile.",
    cta: "Enter parent portal",
    accent: "from-sky-500/25 via-cyan-400/10 to-transparent",
    accentSoft: "bg-cyan-500/15 text-cyan-300 border-cyan-500/25",
    modules: [
      { icon: CreditCard, title: "Fee Management", desc: "Dues, reminders, and payment history" },
      { icon: CalendarCheck, title: "Attendance", desc: "Present, absent, and holidays" },
      { icon: TrendingUp, title: "Performance", desc: "Batting, bowling, fielding & fitness" },
      { icon: StickyNote, title: "Coach notes", desc: "Feedback as soon as coaches post it" },
      { icon: User, title: "Profile", desc: "Batch, coach, and student details" },
    ],
  },
  coach: {
    title: "Coach Portal",
    eyebrow: "For coaches",
    subtitle: "Mark attendance, score players, and leave notes for every academy player.",
    home: "/coach",
    hint: "Sign in with the mobile number registered for your coach profile.",
    cta: "Enter coach portal",
    accent: "from-primary/30 via-teal-400/10 to-transparent",
    accentSoft: "bg-primary/15 text-primary border-primary/25",
    modules: [
      { icon: Home, title: "Dashboard", desc: "Today’s batch overview at a glance" },
      { icon: Users, title: "Players", desc: "Every player in the academy" },
      { icon: CalendarCheck, title: "Attendance", desc: "Mark and edit session logs" },
      { icon: Award, title: "Assessments", desc: "Scores and performance notes" },
    ],
  },
  admin: {
    title: "Internal Team",
    eyebrow: "Academy staff · SportsOS",
    subtitle: "Full academy console - students, batches, fees, attendance, tournaments, and reports.",
    home: "/app",
    hint: "Team login for academy staff.",
    cta: "Enter team console",
    accent: "from-indigo-500/25 via-primary/10 to-transparent",
    accentSoft: "bg-indigo-500/15 text-indigo-300 border-indigo-500/25",
    modules: [
      { icon: Home, title: "Dashboard", desc: "Ops snapshot and alerts" },
      { icon: Users, title: "Students", desc: "Roster and profiles" },
      { icon: Layers, title: "Batches", desc: "Groups and coach assignments" },
      { icon: CreditCard, title: "Fees", desc: "Packages, dues, and collections" },
      { icon: CalendarCheck, title: "Attendance", desc: "Sessions and holidays" },
      { icon: TrendingUp, title: "Performance", desc: "Scorecards across batches" },
      { icon: MessageCircle, title: "Communications", desc: "Parent outreach" },
      { icon: Trophy, title: "Tournaments", desc: "Events and registrations" },
      { icon: BarChart3, title: "Reports", desc: "Exports and summaries" },
      { icon: Settings, title: "Settings", desc: "Academy configuration" },
    ],
  },
};

const OTHER_PORTALS: { portal: Portal; label: string; path: string }[] = [
  { portal: "parent", label: "Parent", path: "/parent/login" },
  { portal: "coach", label: "Coach", path: "/coach/login" },
  { portal: "admin", label: "Team", path: "/app/login" },
];

function normalizePhoneInput(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

type ResetStep = "login" | "phone" | "sent";

export function LoginPage({ portal }: { portal: Portal }) {
  const { login, user, loading } = useAuth();
  const navigate = useNavigate();
  const theme = THEMES[portal];
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [step, setStep] = useState<ResetStep>("login");
  const [info, setInfo] = useState("");
  const [emailHint, setEmailHint] = useState("");
  const [devHint, setDevHint] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [demo, setDemo] = useState<DemoLogins | null>(null);

  useEffect(() => {
    api
      .authMethods()
      .then((m) => setDemo(m.demo ?? null))
      .catch(() => undefined);
  }, []);

  if (!loading && user?.role === portal) {
    return <Navigate to={theme.home} replace />;
  }

  const demoLogin = demo?.logins[portal];

  const signIn = async (phoneValue: string, pinValue: string) => {
    setError("");
    const normalized = normalizePhoneInput(phoneValue);
    if (normalized.length < 10) {
      setError("Enter a valid 10-digit mobile number");
      return;
    }
    if (!pinValue.trim()) {
      setError("Enter your PIN");
      return;
    }
    setSubmitting(true);
    try {
      await login(portal, normalized, pinValue.trim());
      navigate(theme.home, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signIn(phone, pin);
  };

  const signInWithDemo = () => {
    if (!demo || !demoLogin) return;
    setPhone(demoLogin.phone);
    setPin(demo.pin);
    void signIn(demoLogin.phone, demo.pin);
  };

  const requestReset = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    setEmailHint("");
    setDevHint("");
    const normalized = normalizePhoneInput(phone);
    if (normalized.length < 10) {
      setError("Enter a valid 10-digit mobile number");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.forgotPinRequest({ phone: normalized, portal });
      setPhone(normalized);
      setInfo(res.message);
      setEmailHint(res.emailHint || "");
      setDevHint(res.devPin || "");
      setPin("");
      setStep("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not email a temporary PIN");
    } finally {
      setSubmitting(false);
    }
  };

  const backToLogin = () => {
    setStep("login");
    setError("");
    setInfo("");
    setEmailHint("");
    setDevHint("");
  };

  return (
    <div className="app-shell min-h-dvh">
      <div className={cn("absolute inset-0 bg-gradient-to-br pointer-events-none", theme.accent)} aria-hidden />
      <div className="absolute inset-0 gradient-hero opacity-70 pointer-events-none" aria-hidden />

      <div className="relative mx-auto flex min-h-[100dvh] max-w-6xl flex-col lg:flex-row lg:items-stretch">
        {/* Brand column - compact on mobile so sign-in is visible first */}
        <section className="order-2 lg:order-1 flex flex-1 flex-col justify-center px-4 py-6 sm:px-8 lg:px-12 lg:py-16">
          <Link to="/" className="mb-4 lg:mb-8 w-fit hidden lg:block">
            <Logo variant="full" className="h-24 w-24" />
          </Link>
          <p
            className={cn(
              "hidden lg:inline-flex w-fit text-[11px] uppercase tracking-wider rounded-full border px-3 py-1 mb-4",
              theme.accentSoft
            )}
          >
            {theme.eyebrow}
          </p>
          <h1 className="hidden lg:block font-display text-3xl sm:text-4xl font-bold tracking-tight text-balance">
            {theme.title}
          </h1>
          <p className="hidden lg:block mt-3 max-w-md text-sm sm:text-base text-muted-foreground leading-relaxed">
            {theme.subtitle}
          </p>

          <div
            className={cn(
              "mt-4 lg:mt-8 grid gap-2.5 sm:gap-3",
              "hidden sm:grid",
              portal === "admin" ? "sm:grid-cols-2" : "sm:grid-cols-1 max-w-md"
            )}
          >
            {theme.modules.map(({ icon: Icon, title, desc }) => (
              <div key={title} className="surface-soft rounded-xl px-3.5 py-3 flex items-start gap-3">
                <div className="mt-0.5 h-9 w-9 shrink-0 rounded-lg bg-primary/15 text-primary flex items-center justify-center">
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium leading-tight">{title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="order-1 lg:order-2 flex flex-1 items-start sm:items-center justify-center px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-4 sm:px-8 lg:px-10 lg:py-16 safe-pb safe-px">
          <div className="w-full max-w-md surface-elevated rounded-2xl sm:rounded-3xl p-5 sm:p-8 space-y-4 sm:space-y-5">
            <div className="flex flex-col items-center gap-3 text-center lg:items-start lg:text-left">
              <Logo variant="full" className="h-24 w-24 sm:h-28 sm:w-28" />
              <h2 className="font-display text-lg sm:text-xl font-bold">{theme.title}</h2>
            </div>

            {demo && demoLogin && step === "login" && (
              <div className="rounded-xl border border-primary/30 bg-primary/10 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-primary-glow">Demo login</p>
                  <span className="text-[11px] text-muted-foreground">{demoLogin.label}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="block text-[11px] text-muted-foreground">Mobile number</span>
                    <span className="font-mono text-base font-semibold tracking-wide">{demoLogin.phone}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-muted-foreground">PIN</span>
                    <span className="font-mono text-base font-semibold tracking-[0.2em]">{demo.pin}</span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full h-10 border-primary/40 hover:bg-primary/15"
                  disabled={submitting}
                  onClick={signInWithDemo}
                >
                  Sign in with demo login
                </Button>
              </div>
            )}

            {step === "login" ? (
              <form onSubmit={onSubmit} className="space-y-3.5 sm:space-y-4">
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Mobile number</label>
                  <Input
                    className="h-12 text-base bg-background/50 border-border/80"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="10-digit mobile"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="text-xs text-muted-foreground">PIN</label>
                    {!demo && (
                    <button
                      type="button"
                      className="text-xs text-primary hover:underline"
                      onClick={() => {
                        setError("");
                        setInfo("");
                        setStep("phone");
                      }}
                    >
                      Forgot PIN?
                    </button>
                    )}
                  </div>
                  <Input
                    className="h-12 text-base bg-background/50 border-border/80"
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    placeholder="PIN"
                    maxLength={8}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                    required
                  />
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button
                  type="submit"
                  className="w-full h-12 text-base bg-primary text-primary-foreground shadow-glow"
                  disabled={submitting}
                >
                  {submitting ? "Signing in…" : theme.cta}
                </Button>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  if (step === "phone") void requestReset(e);
                  else e.preventDefault();
                }}
                className="space-y-3.5 sm:space-y-4"
              >
                <div>
                  <p className="text-sm font-medium">Reset PIN</p>
                  {step === "phone" ? (
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                      Enter your mobile number. We will send a temporary PIN to your{" "}
                      <span className="rounded-md bg-primary/15 px-1.5 py-0.5 font-medium text-foreground">
                        registered email
                      </span>
                      . Use that PIN to log in, then set a new PIN.
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                      We sent a temporary PIN to your registered email. Sign in with it, then set a new PIN.
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-xs text-muted-foreground mb-1.5 block">Mobile number</label>
                  <Input
                    className="h-12 text-base bg-background/50 border-border/80"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="10-digit mobile"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    disabled={step !== "phone"}
                    required
                  />
                </div>
                {emailHint && (
                  <p className="rounded-xl border border-primary/30 bg-primary/10 px-3 py-3 text-center">
                    <span className="block text-xs text-muted-foreground mb-1">Registered email</span>
                    <span className="font-mono text-sm font-semibold break-all">{emailHint}</span>
                  </p>
                )}
                {info && step === "sent" && !emailHint && (
                  <p className="text-sm text-muted-foreground">{info}</p>
                )}
                {devHint && (
                  <p className="rounded-xl border border-border bg-background/50 px-3 py-3 text-center">
                    <span className="block text-xs text-muted-foreground mb-1">Temporary PIN (email is off)</span>
                    <span className="font-mono text-2xl tracking-[0.25em] font-semibold">{devHint}</span>
                  </p>
                )}
                {error && <p className="text-sm text-destructive">{error}</p>}
                {step === "phone" ? (
                  <Button
                    type="submit"
                    className="w-full h-12 text-base bg-primary text-primary-foreground shadow-glow"
                    disabled={submitting}
                  >
                    {submitting ? "Please wait…" : "Send temporary PIN"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    className="w-full h-12 text-base bg-primary text-primary-foreground shadow-glow"
                    onClick={backToLogin}
                  >
                    Sign in with the temporary PIN
                  </Button>
                )}
                {step === "phone" && (
                  <button type="button" className="w-full text-xs text-muted-foreground hover:text-foreground" onClick={backToLogin}>
                    Back to sign in
                  </button>
                )}
              </form>
            )}

            <div className="pt-1 border-t border-border/60">
              <p className="text-[11px] text-muted-foreground text-center mb-2">Other portals</p>
              <div className="flex justify-center gap-2 flex-wrap">
                {OTHER_PORTALS.filter((p) => p.portal !== portal).map((p) => (
                  <Link
                    key={p.path}
                    to={p.path}
                    className="text-xs px-3 py-2 min-h-[40px] inline-flex items-center rounded-lg border border-border/70 hover:border-primary/40 hover:bg-primary/5 transition-colors"
                  >
                    {p.label}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
