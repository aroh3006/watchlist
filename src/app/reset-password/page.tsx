"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AuthHero } from "@/components/AuthHero";

type Stage = "checking" | "invalid" | "form";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("checking");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // The token lives in the URL fragment, so it never reaches the server or a
  // Referer header. Read it once, then remove it from the address bar.
  useEffect(() => {
    const match = window.location.hash.match(/[#&]t=([^&]+)/);
    const value = match ? decodeURIComponent(match[1]) : null;
    window.history.replaceState(null, "", window.location.pathname);
    if (!value) {
      setStage("invalid");
      return;
    }
    setToken(value);
    fetch("/api/password/reset-validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: value }),
    })
      .then((r) => r.json())
      .then((data) => setStage(data.valid ? "form" : "invalid"))
      .catch(() => setStage("invalid"));
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setLoading(true);
    setError(null);
    const res = await fetch("/api/password/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password, confirmPassword: confirm }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      if (res.status === 400 && /invalid or has expired/i.test(data.error ?? "")) {
        setStage("invalid");
        return;
      }
      setError(data.error ?? "Something went wrong.");
      return;
    }
    router.push("/login?reset=1");
  }

  return (
    <AuthHero windowTitle="Watchlist">
      <p className="eyebrow text-[11px] text-brand-400 mb-2">Password</p>
      <h1 className="font-display text-3xl font-semibold mb-1">Choose a new password</h1>
      {stage === "checking" && <p className="text-sm text-ink-muted mt-4">Checking your link...</p>}
      {stage === "invalid" && (
        <div className="mt-4 space-y-4">
          <p role="alert" className="text-sm text-danger">
            This reset link is invalid or has expired.
          </p>
          <Link href="/forgot-password" className="text-sm text-brand-300 hover:underline focus-ring rounded">
            Request a new link
          </Link>
        </div>
      )}
      {stage === "form" && (
        <>
          <p className="text-sm text-ink-muted mb-6">At least 8 characters.</p>
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <label htmlFor="password" className="block text-sm text-ink-muted mb-1">
                New password
              </label>
              <input
                id="password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm focus-ring"
                autoComplete="new-password"
              />
            </div>
            <div>
              <label htmlFor="confirm" className="block text-sm text-ink-muted mb-1">
                Repeat new password
              </label>
              <input
                id="confirm"
                type="password"
                required
                minLength={8}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm focus-ring"
                autoComplete="new-password"
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-medium py-2 text-sm transition-colors focus-ring"
            >
              {loading ? "Saving..." : "Change password"}
            </button>
          </form>
        </>
      )}
    </AuthHero>
  );
}
