import { Navigate } from "react-router-dom";
import { ForceChangePin } from "@/components/auth/ChangePinForm";
import { useAuth } from "@/context/AuthContext";
import type { UserRole } from "@/lib/api";

export function RequireAuth({
  role,
  loginPath,
  children,
}: {
  role: UserRole;
  loginPath: string;
  children: React.ReactNode;
}) {
  const { user, loading, token } = useAuth();

  // While validating an existing token, show spinner - but if we already have
  // a matching user (fresh login), let them through immediately.
  if (role === "parent" && loading) {
    return (
      <div className="app-shell min-h-dvh flex items-center justify-center text-muted-foreground text-sm safe-pt safe-pb">
        Checking session…
      </div>
    );
  }

  if (loading && !(user?.role === role && token)) {
    return (
      <div className="app-shell min-h-dvh flex items-center justify-center text-muted-foreground text-sm safe-pt safe-pb">
        Checking session…
      </div>
    );
  }

  if (!user || user.role !== role || !token) {
    return <Navigate to={loginPath} replace />;
  }

  if (user.mustChangePin) {
    return <ForceChangePin />;
  }

  return <>{children}</>;
}
