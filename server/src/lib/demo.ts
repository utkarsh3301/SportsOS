import type { Portal } from "./auth.js";

/** Demo mode is on unless DEMO_MODE=false. It seeds data on boot and keeps the shared demo logins usable. */
export function isDemoMode(): boolean {
  return process.env.DEMO_MODE?.trim().toLowerCase() !== "false";
}

export const DEMO_PIN = "1234";

export const DEMO_LOGINS: Record<Portal, { phone: string; name: string; label: string }> = {
  admin: { phone: "9000000001", name: "TwinOxis Admin", label: "Academy admin" },
  coach: { phone: "9000000002", name: "Rahul Menon", label: "Head coach" },
  parent: { phone: "9000000101", name: "Priya Sharma", label: "Parent of 2 players" },
};

export function demoLoginInfo() {
  if (!isDemoMode()) return null;
  return {
    pin: DEMO_PIN,
    logins: Object.fromEntries(
      Object.entries(DEMO_LOGINS).map(([portal, l]) => [portal, { phone: l.phone, label: l.label }])
    ),
  };
}
