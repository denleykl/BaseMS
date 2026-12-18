export interface CapturedMessage {
  id: string;
  channel: "EMAIL" | "SMS";
  to: string;
  subject: string;
  text: string;
  html: string | null;
  sentAt: string;
}

export interface DevMailbox {
  capture(message: Omit<CapturedMessage, "sentAt">): void;
  list(): CapturedMessage[];
  clear(): void;
}

/** In-process ring buffer behind /dev. Constructed empty and never written to in production. */
export function createDevMailbox(limit = 200): DevMailbox {
  let messages: CapturedMessage[] = [];
  return {
    capture: (message) => {
      messages = [{ ...message, sentAt: new Date().toISOString() }, ...messages].slice(0, limit);
    },
    list: () => [...messages],
    clear: () => {
      messages = [];
    },
  };
}
