import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, Shield, Users } from "lucide-react";
import { Logo } from "@/components/Logo";
import { api, type DemoLogins, type Portal } from "@/lib/api";

const PORTALS: { portal: Portal; to: string; icon: typeof Users; title: string; desc: string }[] = [
  {
    portal: "admin",
    to: "/app/login",
    icon: Shield,
    title: "Team",
    desc: "Full academy console: students, fees, tournaments",
  },
  {
    portal: "coach",
    to: "/coach/login",
    icon: ClipboardList,
    title: "Coach",
    desc: "Batches, attendance, assessments, and notes",
  },
  {
    portal: "parent",
    to: "/parent/login",
    icon: Users,
    title: "Parent",
    desc: "Fees, attendance, coach notes, and progress",
  },
];

/** Minimal chooser, no marketing landing. */
const PortalGate = () => {
  const [demo, setDemo] = useState<DemoLogins | null>(null);

  useEffect(() => {
    api
      .authMethods()
      .then((m) => setDemo(m.demo ?? null))
      .catch(() => undefined);
  }, []);

  return (
    <div className="app-shell min-h-dvh flex items-center justify-center p-5 sm:p-8 safe-pt safe-pb safe-px">
      <div className="absolute inset-0 gradient-hero opacity-80 pointer-events-none" aria-hidden />
      <div className="relative w-full max-w-lg space-y-8">
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <Logo variant="full" className="mx-auto h-32 w-32 sm:h-40 sm:w-40" />
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
            TwinOxis <span className="text-primary-glow">SportsOS</span>
          </h1>
          <p className="text-sm text-muted-foreground">Choose your portal to sign in</p>
        </div>

        <div className="space-y-3">
          {PORTALS.map(({ portal, to, icon: Icon, title, desc }) => {
            const login = demo?.logins[portal];
            return (
              <Link
                key={to}
                to={to}
                className="surface-elevated flex items-start gap-4 rounded-2xl p-4 sm:p-5 hover:border-primary/40 transition-colors group"
              >
                <div className="h-11 w-11 shrink-0 rounded-xl bg-primary/15 text-primary-glow flex items-center justify-center group-hover:bg-primary/25 transition-colors">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 pt-0.5">
                  <p className="font-display font-semibold text-base">{title}</p>
                  <p className="text-sm text-muted-foreground mt-0.5 leading-snug">{desc}</p>
                  {demo && login && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Demo: <span className="font-mono text-foreground">{login.phone}</span>
                      {" / PIN "}
                      <span className="font-mono text-foreground">{demo.pin}</span>
                    </p>
                  )}
                </div>
              </Link>
            );
          })}
        </div>

        {demo && (
          <p className="text-center text-xs text-muted-foreground">
            Demo environment with sample data. Every parent and coach number in the demo also uses PIN {demo.pin}.
          </p>
        )}
      </div>
    </div>
  );
};

export default PortalGate;
