import type { MemberRole } from "@/domain/types";

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

const ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

function compose(input: {
  appName: string;
  subject: string;
  lines: string[];
  action?: { label: string; url: string };
  footer: string;
}): EmailContent {
  const { action } = input;
  return {
    subject: input.subject.replace(/[\r\n]+/g, " "),
    text: [...input.lines, ...(action ? [`${action.label}: ${action.url}`] : []), input.footer, `-- ${input.appName}`].join(
      "\n\n",
    ),
    html: `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f3f4f1;font-family:Helvetica,Arial,sans-serif;color:#17201c">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #d9ddd6;border-radius:8px;padding:32px">
<p style="margin:0 0 24px;font-weight:700">${escapeHtml(input.appName)}</p>
${input.lines.map((line) => `<p style="margin:0 0 16px;line-height:1.55">${escapeHtml(line)}</p>`).join("\n")}
${
  action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#1f5f4a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${escapeHtml(action.label)}</a></p>`
    : ""
}
<p style="margin:24px 0 0;font-size:13px;color:#5b665f;line-height:1.5">${escapeHtml(input.footer)}</p>
</div></body></html>`,
  };
}

export const emailTemplates = {
  verifyEmail: (appName: string, url: string) =>
    compose({
      appName,
      subject: `Verify your email for ${appName}`,
      lines: ["Confirm this address to finish creating your account."],
      action: { label: "Verify email", url },
      footer: "The link works once and expires in 1 hour. If you did not sign up, ignore this email.",
    }),
  resetPassword: (appName: string, url: string) =>
    compose({
      appName,
      subject: `Reset your ${appName} password`,
      lines: ["Someone asked to reset the password for this account."],
      action: { label: "Choose a new password", url },
      footer: "The link works once and expires in 1 hour. If this was not you, ignore this email; nothing has changed.",
    }),
  accountExists: (appName: string, signInUrl: string) =>
    compose({
      appName,
      subject: `You already have a ${appName} account`,
      lines: ["Someone tried to sign up with this address, but it already has an account."],
      action: { label: "Sign in", url: signInUrl },
      footer: "Forgot your password? Use the reset link on the sign-in page. If this was not you, ignore this email.",
    }),
  invitation: (
    appName: string,
    input: { workspace: string; inviter: string; role: MemberRole; url: string; expiresAt: Date },
  ) =>
    compose({
      appName,
      subject: `${input.inviter} invited you to ${input.workspace}`,
      lines: [
        `${input.inviter} invited you to join ${input.workspace} on ${appName} as ${input.role.toLowerCase()}.`,
      ],
      action: { label: "Accept invitation", url: input.url },
      footer: `The invitation expires on ${input.expiresAt.toUTCString()}. Sign in or sign up with this email address to accept it.`,
    }),
};
