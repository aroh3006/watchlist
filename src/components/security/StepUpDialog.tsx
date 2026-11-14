"use client";

import { useState } from "react";

/**
 * Asks for a second step inside a signed-in session. A success is good for 10
 * minutes. The code is only ever sent to the server, never stored here.
 */
export function StepUpDialog({ onSuccess, onCancel }: { onSuccess: () => void; onCancel: () => void }) {
  const [method, setMethod] = useState<"totp" | "recovery">("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/security/stepup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method, code }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.error ?? "That code did not work.");
      return;
    }
    onSuccess();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Confirm a second step">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl2 border border-border bg-bg-raised p-5 shadow-card">
        <p className="font-semibold text-sm mb-1">Confirm it is you</p>
        <p className="text-xs text-ink-muted mb-4">
          {method === "totp" ? "Enter the 6 digit code from your authenticator app." : "Enter one of your recovery codes. It will be used up."}
        </p>
        <input
          autoFocus
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          aria-label={method === "totp" ? "Authenticator code" : "Recovery code"}
          inputMode={method === "totp" ? "numeric" : "text"}
          autoComplete="one-time-code"
          className="w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm tracking-widest focus-ring mb-3"
        />
        {error && (
          <p role="alert" className="text-xs text-danger mb-3">
            {error}
          </p>
        )}
        <button type="button" onClick={() => { setMethod(method === "totp" ? "recovery" : "totp"); setCode(""); setError(null); }}
          className="text-xs text-brand-300 hover:underline focus-ring rounded mb-4 block">
          {method === "totp" ? "Use a recovery code instead" : "Use the authenticator app instead"}
        </button>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs border border-border text-ink-muted hover:text-ink transition-colors focus-ring">
            Cancel
          </button>
          <button type="submit" disabled={loading}
            className="px-3 py-1.5 rounded-lg text-xs bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white transition-colors focus-ring">
            {loading ? "Checking..." : "Confirm"}
          </button>
        </div>
      </form>
    </div>
  );
}
