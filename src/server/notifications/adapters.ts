import type { AppEnv } from "@/config/env";
import type { Logger } from "@/lib/logger";
import type { DevMailbox } from "./dev-mailbox";
import type { EmailNotifier, SmsNotifier } from "./notifier";

const TIMEOUT_MS = 10_000;

async function expectOk(provider: string, response: Response): Promise<void> {
  if (response.ok) {
    await response.body?.cancel();
    return;
  }
  const detail = (await response.text()).slice(0, 300);
  throw new Error(`${provider} responded ${response.status}: ${detail}`);
}

/** Logs recipient and subject only. The body, with its live links, goes to the dev mailbox. */
export function createConsoleEmailNotifier(logger: Logger, mailbox: DevMailbox | null): EmailNotifier {
  return {
    name: "console",
    send: async (message) => {
      mailbox?.capture({
        id: message.idempotencyKey,
        channel: "EMAIL",
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      logger.info({ to: message.to, subject: message.subject }, "email captured (console notifier)");
    },
  };
}

export function createConsoleSmsNotifier(logger: Logger, mailbox: DevMailbox | null): SmsNotifier {
  return {
    name: "console",
    send: async (message) => {
      mailbox?.capture({
        id: message.idempotencyKey,
        channel: "SMS",
        to: message.to,
        subject: "SMS",
        text: message.body,
        html: null,
      });
      logger.info({ to: message.to }, "sms captured (console notifier)");
    },
  };
}

export function createResendEmailNotifier(config: { apiKey: string; from: string }): EmailNotifier {
  return {
    name: "resend",
    send: async (message) => {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": message.idempotencyKey,
        },
        body: JSON.stringify({
          from: config.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk("Resend", response);
    },
  };
}

export function createAfricasTalkingSmsNotifier(config: {
  username: string;
  apiKey: string;
  senderId: string | undefined;
}): SmsNotifier {
  const host =
    config.username === "sandbox" ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com";
  return {
    name: "africastalking",
    send: async (message) => {
      const form = new URLSearchParams({ username: config.username, to: message.to, message: message.body });
      if (config.senderId) form.set("from", config.senderId);
      const response = await fetch(`${host}/version1/messaging`, {
        method: "POST",
        headers: {
          apiKey: config.apiKey,
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await expectOk("Africa's Talking", response);
    },
  };
}

export function createEmailNotifier(env: AppEnv, logger: Logger, mailbox: DevMailbox): EmailNotifier {
  if (env.EMAIL_PROVIDER === "resend" && env.RESEND_API_KEY)
    return createResendEmailNotifier({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
  return createConsoleEmailNotifier(logger, env.isProduction ? null : mailbox);
}

export function createSmsNotifier(env: AppEnv, logger: Logger, mailbox: DevMailbox): SmsNotifier {
  if (env.SMS_PROVIDER === "africastalking" && env.AFRICASTALKING_USERNAME && env.AFRICASTALKING_API_KEY)
    return createAfricasTalkingSmsNotifier({
      username: env.AFRICASTALKING_USERNAME,
      apiKey: env.AFRICASTALKING_API_KEY,
      senderId: env.AFRICASTALKING_SENDER_ID,
    });
  return createConsoleSmsNotifier(logger, env.isProduction ? null : mailbox);
}
