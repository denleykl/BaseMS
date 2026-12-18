import type { AppEnv } from "@/config/env";
import type { Store } from "@/db/store.interface";
import type { SecretBox } from "@/lib/crypto";
import type { Logger } from "@/lib/logger";
import type { DevMailbox } from "./notifications/dev-mailbox";
import type { EmailNotifier, SmsNotifier } from "./notifications/notifier";

/** Everything a service may depend on. Built once in container.ts, faked in tests. */
export interface ServiceDeps {
  readonly env: AppEnv;
  readonly store: Store;
  readonly logger: Logger;
  readonly secretBox: SecretBox;
  readonly email: EmailNotifier;
  readonly sms: SmsNotifier;
  readonly mailbox: DevMailbox;
  readonly now: () => Date;
  /** Runs work after the response is sent. Failures are logged, never thrown. */
  readonly runInBackground: (label: string, task: () => Promise<void>) => void;
}
