"use client";

import { useState } from "react";

/**
 * Shows a new set of recovery codes. This is the only time they are ever
 * readable. The server keeps hashes only, so closing this loses them.
 */
export function RecoveryCodesDialog({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const blob = new Blob([`Watchlist recovery codes\nEach code works once.\n\n${codes.join("\n")}\n`], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "watchlist-recovery-codes.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Recovery codes">
      <div className="w-full max-w-md rounded-xl2 border border-border bg-bg-raised p-5 shadow-card">
        <p className="font-semibold text-sm mb-1">Save your recovery codes</p>
        <p className="text-xs text-danger mb-3">
          This is the only time you will see these. Each code works once. If you lose your authenticator app and these codes you
          cannot sign in.
        </p>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-border bg-bg p-3 font-mono text-xs mb-4" data-testid="recovery-codes">
          {codes.map((code) => (
            <li key={code}>{code}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" onClick={copy}
            className="px-3 py-1.5 rounded-lg text-xs border border-border text-ink-muted hover:text-ink transition-colors focus-ring">
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" onClick={download}
            className="px-3 py-1.5 rounded-lg text-xs border border-border text-ink-muted hover:text-ink transition-colors focus-ring">
            Download
          </button>
          <button type="button" onClick={onDone}
            className="px-3 py-1.5 rounded-lg text-xs bg-brand-500 hover:bg-brand-600 text-white transition-colors focus-ring">
            I saved them
          </button>
        </div>
      </div>
    </div>
  );
}
