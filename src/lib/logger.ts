import pino, { type DestinationStream, type Bindings, type Logger } from "pino";
import { redact, redactString } from "./redact";

export type { Logger } from "pino";

export function createLogger(options: { level: string; name?: string }, destination?: DestinationStream): Logger {
  const logger = pino(
    {
      level: options.level,
      base: { service: options.name ?? "web-saas-base" },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level: (label) => ({ level: label }),
        log: (object) => redact(object) as Record<string, unknown>,
      },
      serializers: { err: (value: unknown) => value },
      hooks: {
        logMethod(args, method) {
          const cleaned = args.map((arg) => (typeof arg === "string" ? redactString(arg) : arg));
          method.apply(this, cleaned as Parameters<typeof method>);
        },
      },
    },
    destination ?? pino.destination({ dest: 1, sync: true }),
  );
  // Pino serialises child bindings without calling our formatter, so clean them first.
  const createChild = logger.child;
  logger.child = function child(this: Logger, bindings, childOptions) {
    return createChild.call(this, redact(bindings) as Bindings, childOptions);
  } as typeof logger.child;
  return logger;
}
