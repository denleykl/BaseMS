export interface SinkDelivery {
  id: string;
  receivedAt: string;
  eventId: string | null;
  signature: "valid" | "invalid" | "unchecked";
  reason: string | null;
  respondedWith: number;
  body: string;
}

/** What /dev/webhook-sink received. In-process, development only. */
export interface WebhookSink {
  failNext: number;
  record(delivery: SinkDelivery): void;
  list(): SinkDelivery[];
  clear(): void;
}

export function createWebhookSink(limit = 100): WebhookSink {
  let deliveries: SinkDelivery[] = [];
  return {
    failNext: 0,
    record: (delivery) => {
      deliveries = [delivery, ...deliveries].slice(0, limit);
    },
    list: () => [...deliveries],
    clear: () => {
      deliveries = [];
    },
  };
}
