import nodemailer from "nodemailer";
import { waitUntil } from "@vercel/functions";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

function gmailConfigured(): boolean {
  return process.env.EMAIL_PROVIDER === "gmail" && !!process.env.GMAIL_USER && !!process.env.GMAIL_APP_PASSWORD;
}

/**
 * Sends through Gmail SMTP when configured. Without it, development logs the
 * message to the server console so the flow can be tested locally. In
 * production an unconfigured provider logs a short error and sends nothing,
 * never the message body, since the body can contain a reset link.
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (gmailConfigured()) {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    });
    const name = process.env.EMAIL_FROM_NAME ?? "Watchlist";
    await transport.sendMail({
      from: `"${name}" <${process.env.GMAIL_USER}>`,
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
    });
    return;
  }
  if (process.env.NODE_ENV === "production") {
    console.error("[mail] no email provider configured, message not sent");
    return;
  }
  console.log(`[dev mail] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
}

/** Sends after the response has gone out, so response time does not depend on SMTP. */
export function sendMailAfterResponse(mail: Mail): void {
  const job = sendMail(mail).catch((err: unknown) => {
    console.error("[mail] send failed", err instanceof Error ? err.name : "error");
  });
  waitUntil(job);
}

export function resetLinkMail(to: string, link: string): Mail {
  return {
    to,
    subject: "Reset your Watchlist password",
    text: [
      "Someone asked to reset the password for your Watchlist account.",
      "",
      "Open this link to choose a new password. It works once and expires in 30 minutes:",
      link,
      "",
      "If you did not ask for this you can ignore this email. Your password has not changed.",
    ].join("\n"),
  };
}

export function passwordChangedMail(to: string): Mail {
  return {
    to,
    subject: "Your Watchlist password was changed",
    text: [
      "The password for your Watchlist account was just changed.",
      "",
      "If this was you there is nothing to do.",
      "If it was not, reset your password again right away from the sign in page.",
    ].join("\n"),
  };
}
