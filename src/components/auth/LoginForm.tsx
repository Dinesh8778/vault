"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { InputField } from "@/components/ui/InputField";
import { MaterialIcon } from "@/components/ui/MaterialIcon";

export interface LoginFormProps {
  ownerName: string;
  ownerInitials: string;
}

export function LoginForm({ ownerName, ownerInitials }: LoginFormProps) {
  const router = useRouter();
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [statusMessage, setStatusMessage] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    setStatusMessage(undefined);

    if (!passphrase.trim()) {
      setError("Enter your passphrase to unlock VAULT.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passphrase, clientType: "web" }),
      });

      const payload = (await response.json()) as {
        authenticated?: boolean;
        error?: { message?: string };
      };

      if (!response.ok || !payload.authenticated) {
        setError(payload.error?.message ?? "Unable to unlock VAULT.");
        return;
      }

      setStatusMessage(`Unlocked — opening ${ownerName}’s workspace…`);
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error while unlocking VAULT.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="w-full max-w-[380px] mx-auto flex flex-col gap-2xl my-auto py-3xl">
      <div className="flex flex-col gap-md">
        <div className="inline-flex items-center gap-sm text-text-secondary">
          <MaterialIcon name="lock" size={18} className="text-strong-accent" />
          <span className="font-label text-label-xs uppercase text-text-secondary">
            {ownerName.toUpperCase()} · {ownerInitials.toUpperCase()}
          </span>
        </div>
        <h1 className="font-headline text-display-lg-mobile sm:text-display-lg text-on-background tracking-tight">
          VAULT
        </h1>
        <p className="font-title text-title-md text-text-secondary">
          Your money. Your control.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-lg" noValidate>
        <InputField
          id="passphraseInput"
          label="Master passphrase"
          type={showPassphrase ? "text" : "password"}
          autoComplete="current-password"
          placeholder="Enter passphrase to unlock"
          value={passphrase}
          onChange={(e) => {
            setPassphrase(e.target.value);
            if (error) setError(undefined);
          }}
          error={error}
          monospace
          className="min-h-[48px] bg-surface"
          trailingElement={
            <button
              type="button"
              onClick={() => setShowPassphrase((prev) => !prev)}
              aria-label={showPassphrase ? "Hide passphrase" : "Show passphrase"}
              className="w-[36px] h-[36px] inline-flex items-center justify-center rounded text-text-secondary hover:text-on-surface transition-colors duration-state-change"
            >
              <MaterialIcon
                name={showPassphrase ? "visibility_off" : "visibility"}
                size={18}
              />
            </button>
          }
        />

        <Button
          type="submit"
          variant="primary"
          leadingIcon="key"
          disabled={submitting}
          className="w-full min-h-[48px]"
        >
          <span>{submitting ? "Unlocking…" : "Unlock VAULT"}</span>
        </Button>

        {statusMessage ? (
          <p role="status" className="font-body text-body-sm text-strong-accent text-center">
            {statusMessage}
          </p>
        ) : null}
      </form>
    </main>
  );
}
