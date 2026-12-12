import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { Badge } from "@/components/ui/Badge";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { getServerSession } from "@/lib/auth/middleware";
import { getServerEnv } from "@/lib/env";

export default async function LoginPage() {
  const session = await getServerSession();
  if (session) {
    redirect("/");
  }

  const env = getServerEnv();

  return (
    <div className="min-h-screen w-full flex flex-col justify-between p-xl lg:p-3xl bg-background text-on-background">
      {/* Top subtle private indicator */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-sm">
          <span className="w-2 h-2 rounded-full bg-primary" aria-hidden="true" />
          <span className="font-label text-label-xs uppercase text-text-secondary">
            PRIVATE SYSTEM · OWNER ONLY
          </span>
        </div>
        <div className="flex items-center gap-sm">
          <ThemeToggle variant="topbar" />
          <Badge variant="info">PRIVATE</Badge>
        </div>
      </header>

      {/* Centered quiet luxury lock block */}
      <LoginForm
        ownerName={env.VAULT_OWNER_NAME}
        ownerInitials={env.VAULT_OWNER_INITIALS}
      />

      {/* Footer */}
      <footer className="flex items-center justify-between border-t border-border pt-lg">
        <span className="font-body text-body-sm text-text-secondary">
          A private system for tracking, understanding and organizing everyday money.
        </span>
        <span className="font-mono text-mono-sm text-text-secondary hidden sm:inline">
          LOCAL SESSION
        </span>
      </footer>
    </div>
  );
}
