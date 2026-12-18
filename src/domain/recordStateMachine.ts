import { ConflictError } from "@/lib/errors";
import type { RecordStatus } from "./types";

/**
 * DRAFT -> ACTIVE | ARCHIVED, ACTIVE -> DRAFT | ARCHIVED, ARCHIVED -> DRAFT (restore only).
 */
const TRANSITIONS: Readonly<Record<RecordStatus, readonly RecordStatus[]>> = {
  DRAFT: ["ACTIVE", "ARCHIVED"],
  ACTIVE: ["DRAFT", "ARCHIVED"],
  ARCHIVED: [],
};

export class InvalidTransitionError extends ConflictError {
  constructor(from: RecordStatus, to: RecordStatus) {
    super(
      "INVALID_STATUS_TRANSITION",
      from === "ARCHIVED"
        ? "Archived records must be restored before they can change."
        : `A record cannot move from ${from} to ${to}.`,
      { from, to },
    );
  }
}

export function canTransition(from: RecordStatus, to: RecordStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: RecordStatus, to: RecordStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}

/** The only way out of ARCHIVED. */
export function restoredStatus(from: RecordStatus): RecordStatus {
  if (from !== "ARCHIVED")
    throw new ConflictError("NOT_ARCHIVED", "Only archived records can be restored.", { from });
  return "DRAFT";
}
