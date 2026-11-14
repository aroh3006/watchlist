"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { startRegistration } from "@simplewebauthn/browser";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog";
import { StepUpDialog } from "./StepUpDialog";

interface Status {
  twoFactorEnabled: boolean;
  totpEnabled: boolean;
  recoveryRemaining: number;
  stepUpFresh: boolean;
  totpAvailable: boolean;
  passkeysAvailable: boolean;
  passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[];
}

interface ApiResult {
  ok: boolean;
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

async function api(path: string, body?: unknown): Promise<ApiResult> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

const inputClass = "w-full rounded-lg bg-bg border border-border px-3 py-2 text-sm focus-ring";
const primaryButton =
  "rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-medium px-4 py-2 text-sm transition-colors focus-ring";
const secondaryButton =
  "rounded-lg border border-border bg-bg-overlay text-ink-muted hover:text-ink px-4 py-2 text-sm transition-colors focus-ring disabled:opacity-60";

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-ink-muted mb-1">
        {label}
      </label>
      {children}
    </div>
  );
}

export function SecuritySection() {
  const router = useRouter();
  const { update } = useSession();
  const [status, setStatus] = useState<Status | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [showStepUp, setShowStepUp] = useState(false);
  const stepUpResolver = useRef<((ok: boolean) => void) | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/security/status");
    if (res.ok) setStatus(await res.json());
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function askStepUp(): Promise<boolean> {
    return new Promise((resolve) => {
      stepUpResolver.current = resolve;
      setShowStepUp(true);
    });
  }

  /** Sends a request. If the server wants a fresh second step it asks for one, then retries once. */
  async function guarded(path: string, body?: unknown): Promise<ApiResult | null> {
    let res = await api(path, body);
    if (res.status === 403 && res.data.needsStepUp) {
      if (!(await askStepUp())) return null;
      res = await api(path, body);
    }
    return res;
  }

  /** Keeps this tab signed in after the session version moved, then reloads. */
  async function keepSession(permit?: string) {
    if (permit) await update({ permit });
    router.refresh();
    await load();
  }

  if (!status) {
    return <p className="text-sm text-ink-muted">Loading security settings...</p>;
  }

  return (
    <div className="space-y-6">
      <ChangePassword guarded={guarded} keepSession={keepSession} />
      <Authenticator
        status={status}
        guarded={guarded}
        keepSession={keepSession}
        onCodes={setCodes}
      />
      {status.passkeysAvailable && <Passkeys status={status} guarded={guarded} keepSession={keepSession} onCodes={setCodes} />}
      {status.twoFactorEnabled && <RecoveryCodes status={status} guarded={guarded} onCodes={setCodes} reload={load} />}

      {showStepUp && (
        <StepUpDialog
          totp={status.totpEnabled}
          passkeys={status.passkeysAvailable && status.passkeys.length > 0}
          onSuccess={() => {
            setShowStepUp(false);
            stepUpResolver.current?.(true);
          }}
          onCancel={() => {
            setShowStepUp(false);
            stepUpResolver.current?.(false);
          }}
        />
      )}
      {codes && (
        <RecoveryCodesDialog
          codes={codes}
          onDone={() => {
            setCodes(null);
            load();
          }}
        />
      )}
    </div>
  );
}

type Guarded = (path: string, body?: unknown) => Promise<ApiResult | null>;

function ChangePassword({ guarded, keepSession }: { guarded: Guarded; keepSession: (permit?: string) => Promise<void> }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    const res = await guarded("/api/security/password/change", {
      currentPassword: current,
      newPassword: next,
      confirmPassword: confirm,
    });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.data.error ?? "Something went wrong.");
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    setDone(true);
    await keepSession(res.data.permit);
  }

  return (
    <form onSubmit={submit} className="space-y-3 max-w-sm" aria-label="Change password">
      <h3 className="text-sm font-semibold">Change password</h3>
      <Field id="current-password" label="Current password">
        <input id="current-password" type="password" required value={current} onChange={(e) => setCurrent(e.target.value)}
          className={inputClass} autoComplete="current-password" />
      </Field>
      <Field id="new-password" label="New password">
        <input id="new-password" type="password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)}
          className={inputClass} autoComplete="new-password" />
      </Field>
      <Field id="confirm-new-password" label="Repeat new password">
        <input id="confirm-new-password" type="password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)}
          className={inputClass} autoComplete="new-password" />
      </Field>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {done && <p role="status" className="text-sm text-ink">Password changed. Your other devices were signed out.</p>}
      <button type="submit" disabled={busy} className={primaryButton}>
        {busy ? "Saving..." : "Change password"}
      </button>
    </form>
  );
}

function Authenticator({
  status,
  guarded,
  keepSession,
  onCodes,
}: {
  status: Status;
  guarded: Guarded;
  keepSession: (permit?: string) => Promise<void>;
  onCodes: (codes: string[]) => void;
}) {
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setError(null);
    const res = await guarded("/api/security/totp/setup");
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.data.error ?? "Something went wrong.");
      return;
    }
    setSetup({ qr: res.data.qr, secret: res.data.secret });
    setCode("");
  }

  async function enable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await guarded("/api/security/totp/enable", { code });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.data.error ?? "That code did not work.");
      return;
    }
    setSetup(null);
    setCode("");
    // Keep this tab signed in first. The permit only lasts a couple of minutes.
    await keepSession(res.data.permit);
    if (res.data.recoveryCodes) onCodes(res.data.recoveryCodes);
  }

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await guarded("/api/security/factors/remove", { type: "totp", password });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.data.error ?? "Something went wrong.");
      return;
    }
    setPassword("");
    await keepSession(res.data.permit);
  }

  return (
    <div className="space-y-3 max-w-sm">
      <h3 className="text-sm font-semibold">
        Authenticator app{" "}
        <span className={`ml-1 text-xs font-normal ${status.totpEnabled ? "text-brand-400" : "text-ink-faint"}`}>
          {status.totpEnabled ? "On" : "Off"}
        </span>
      </h3>
      {!status.totpEnabled && !setup && (
        <>
          <p className="text-xs text-ink-muted">
            Ask for a 6 digit code from an app like Google Authenticator, Authy or 1Password when you sign in.
          </p>
          {!status.totpAvailable && <p className="text-xs text-ink-faint">Authenticator setup is not available right now.</p>}
          <button type="button" onClick={start} disabled={busy || !status.totpAvailable} className={primaryButton}>
            Set up authenticator app
          </button>
        </>
      )}
      {setup && (
        <form onSubmit={enable} className="space-y-3">
          <p className="text-xs text-ink-muted">Scan this with your authenticator app, or type the key in by hand.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt="QR code for your authenticator app" width={220} height={220} className="rounded-lg bg-white p-1" />
          <p className="text-xs text-ink-muted">
            Manual key: <span className="font-mono text-ink select-all break-all">{setup.secret}</span>
          </p>
          <Field id="totp-code" label="6 digit code from the app">
            <input id="totp-code" required autoFocus value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric"
              autoComplete="one-time-code" maxLength={7} className={`${inputClass} tracking-widest`} />
          </Field>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={primaryButton}>Turn on</button>
            <button type="button" onClick={() => { setSetup(null); setError(null); }} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      )}
      {status.totpEnabled && (
        <form onSubmit={remove} className="space-y-3">
          <Field id="remove-password" label="Password, to turn it off">
            <input id="remove-password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
              className={inputClass} autoComplete="current-password" />
          </Field>
          <button type="submit" disabled={busy} className={secondaryButton}>Turn off authenticator app</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}

function RecoveryCodes({
  status,
  guarded,
  onCodes,
  reload,
}: {
  status: Status;
  guarded: Guarded;
  onCodes: (codes: string[]) => void;
  reload: () => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function regenerate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await guarded("/api/security/recovery/regenerate", { password });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.data.error ?? "Something went wrong.");
      return;
    }
    setPassword("");
    onCodes(res.data.recoveryCodes);
    await reload();
  }

  return (
    <form onSubmit={regenerate} className="space-y-3 max-w-sm" aria-label="Recovery codes">
      <h3 className="text-sm font-semibold">
        Recovery codes{" "}
        <span className="ml-1 text-xs font-normal text-ink-faint" data-testid="recovery-remaining">
          {status.recoveryRemaining} of 10 left
        </span>
      </h3>
      <p className="text-xs text-ink-muted">
        Each code signs you in once if you lose your authenticator app. They cannot be shown again. Making a new set cancels the old one.
      </p>
      <Field id="regen-password" label="Password, to make a new set">
        <input id="regen-password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
          className={inputClass} autoComplete="current-password" />
      </Field>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy} className={secondaryButton}>Make a new set</button>
    </form>
  );
}


function Passkeys({
  status,
  guarded,
  keepSession,
  onCodes,
}: {
  status: Status;
  guarded: Guarded;
  keepSession: (permit?: string) => Promise<void>;
  onCodes: (codes: string[]) => void;
}) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const optionsRes = await guarded("/api/security/passkey/register/options");
      if (!optionsRes) return;
      if (!optionsRes.ok) {
        setError(optionsRes.data.error ?? "Something went wrong.");
        return;
      }
      const response = await startRegistration({ optionsJSON: optionsRes.data.options });
      const res = await guarded("/api/security/passkey/register/verify", { response, name });
      if (!res) return;
      if (!res.ok) {
        setError(res.data.error ?? "That passkey could not be added.");
        return;
      }
      setName("");
      await keepSession(res.data.permit);
      if (res.data.recoveryCodes) onCodes(res.data.recoveryCodes);
    } catch {
      setError("The passkey was cancelled or this device could not make one.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    if (!removing) return;
    setBusy(true);
    setError(null);
    const res = await guarded("/api/security/factors/remove", { type: "passkey", id: removing, password });
    setBusy(false);
    if (!res) return;
    if (!res.ok) {
      setError(res.data.error ?? "Something went wrong.");
      return;
    }
    setPassword("");
    setRemoving(null);
    await keepSession(res.data.permit);
  }

  return (
    <div className="space-y-3 max-w-sm">
      <h3 className="text-sm font-semibold">
        Passkeys{" "}
        <span className={`ml-1 text-xs font-normal ${status.passkeys.length ? "text-brand-400" : "text-ink-faint"}`}>
          {status.passkeys.length ? `${status.passkeys.length} added` : "None"}
        </span>
      </h3>
      <p className="text-xs text-ink-muted">
        Use your fingerprint, face or screen lock as a second step after your password. A passkey only works on this site.
      </p>
      {status.passkeys.length > 0 && (
        <ul className="space-y-2">
          {status.passkeys.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block truncate">{p.name}</span>
                <span className="block text-xs text-ink-faint">
                  Added {new Date(p.createdAt).toLocaleDateString()}
                  {p.lastUsedAt ? `, last used ${new Date(p.lastUsedAt).toLocaleDateString()}` : ""}
                </span>
              </span>
              <button type="button" onClick={() => { setRemoving(p.id); setError(null); }} className="text-xs text-ink-muted hover:text-danger focus-ring rounded">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {removing && (
        <form onSubmit={remove} className="space-y-3">
          <Field id="remove-passkey-password" label="Password, to remove this passkey">
            <input id="remove-passkey-password" type="password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)}
              className={inputClass} autoComplete="current-password" />
          </Field>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={secondaryButton}>Remove passkey</button>
            <button type="button" onClick={() => { setRemoving(null); setPassword(""); }} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      )}
      {!removing && (
        <form onSubmit={add} className="space-y-3">
          <Field id="passkey-name" label="Name for this passkey (optional)">
            <input id="passkey-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Laptop, phone..."
              className={inputClass} />
          </Field>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? "Waiting..." : "Add a passkey"}
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </div>
  );
}
