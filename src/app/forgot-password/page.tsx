"use client";

import { useState } from "react";
import Link from "next/link";
import { AuthHero } from "@/components/AuthHero";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/password/forgot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.error ?? "Something went wrong.");
      return;
    }
    setMessage(data.message);
  }

  return (
    <AuthHero windowTitle="Watchlist">
      <p className="eyebrow text-[11px] text-brand-400 mb-2">Password</p>
      <h1 className="font-display text-3xl font-semibold mb-1">Forgot password?</h1>
      <p className="text-sm text-ink-muted mb-6">Enter your email and we will send you a link to choose a new one.</p>
      {message ? (
        <p role="status" className="text-sm text-ink">
          {message}
        </p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm text-ink-muted mb-1">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm focus-ring"
              autoComplete="email"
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
            {loading ? "Sending..." : "Send reset link"}
          </button>
        </form>
      )}
      <p className="text-center text-sm text-ink-muted mt-4">
        <Link href="/login" className="text-brand-300 hover:underline focus-ring rounded">
          Back to sign in
        </Link>
      </p>
    </AuthHero>
  );
}
