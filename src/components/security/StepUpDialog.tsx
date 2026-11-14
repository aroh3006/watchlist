"use client";

import { useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";

type Method = "totp" | "passkey" | "recovery";

/**
 * Asks for a second step inside a signed-in session. A success is good for 10
 * minutes. Codes are only ever sent to the server, never stored here.
 */
export function StepUpDialog({
  totp,
  passkeys,
  onSuccess,
  onCancel,
}: {
  totp: boolean;
  passkeys: boolean;
  onSuccess: () => void;
  onCancel: () => void;
}) {
  const available: Method[] = [...(totp ? (["totp"] as const) : []), ...(passkeys ? (["passkey"] as const) : []), "recovery"];
  const [method, setMethod] = useState<Method>(available[0]);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function send(body: unknown) {
    const res = await fetch("/api/security/stepup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.error ?? "That did not work.");
      return;
    }
    onSuccess();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    await send({ method, code });
  }

  async function usePasskey() {
    setLoading(true);
    setError(null);
    try {
      const optionsRes = await fetch("/api/security/passkey/stepup/options", { method: "POST" });
      if (!optionsRes.ok) throw new Error("options");
      const { options } = await optionsRes.json();
      const response = await startAuthentication({ optionsJSON: options });
      await send({ method: "passkey", response });
    } catch {
      setLoading(false);
      setError("The passkey was cancelled or did not work.");
    }
  }

  const other = available.filter((m) => m !== method);
  const label: Record<Method, string> = {
    totp: "Use the authenticator app",
    passkey: "Use a passkey",
    recovery: "Use a recovery code",
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Confirm a second step">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl2 border border-border bg-bg-raised p-5 shadow-card">
        <p className="font-semibold text-sm mb-1">Confirm it is you</p>
        <p className="text-xs text-ink-muted mb-4">
          {method === "totp" && "Enter the 6 digit code from your authenticator app."}
          {method === "passkey" && "Use a passkey on this device or your phone."}
          {method === "recovery" && "Enter one of your recovery codes. It will be used up."}
        </p>
        {method !== "passkey" && (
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
        )}
        {error && (
          <p role="alert" className="text-xs text-danger mb-3">
            {error}
          </p>
        )}
        <div className="mb-4 space-y-1">
          {other.map((m) => (
            <button key={m} type="button" onClick={() => { setMethod(m); setCode(""); setError(null); }}
              className="text-xs text-brand-300 hover:underline focus-ring rounded block">
              {label[m]}
            </button>
          ))}
        </div>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs border border-border text-ink-muted hover:text-ink transition-colors focus-ring">
            Cancel
          </button>
          {method === "passkey" ? (
            <button type="button" onClick={usePasskey} disabled={loading}
              className="px-3 py-1.5 rounded-lg text-xs bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white transition-colors focus-ring">
              {loading ? "Waiting..." : "Use passkey"}
            </button>
          ) : (
            <button type="submit" disabled={loading}
              className="px-3 py-1.5 rounded-lg text-xs bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white transition-colors focus-ring">
              {loading ? "Checking..." : "Confirm"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
