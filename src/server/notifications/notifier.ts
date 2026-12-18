export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Unique per logical email, so a provider can drop a duplicate retry. */
  idempotencyKey: string;
}

export interface SmsMessage {
  /** E.164, e.g. +254700000000 */
  to: string;
  body: string;
  idempotencyKey: string;
}

/** Throw to have the outbox retry; return once the provider has accepted the message. */
export interface EmailNotifier {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

export interface SmsNotifier {
  readonly name: string;
  send(message: SmsMessage): Promise<void>;
}
