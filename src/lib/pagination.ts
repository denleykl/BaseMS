import { z } from "zod";
import type { Page, PageRequest } from "@/db/store.interface";

export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export interface Paginated<T> {
  data: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export function paginated<T, U>(result: Page<T>, request: PageRequest, map: (item: T) => U): Paginated<U> {
  return {
    data: result.items.map(map),
    pagination: {
      page: request.page,
      pageSize: request.pageSize,
      total: result.total,
      totalPages: Math.max(1, Math.ceil(result.total / request.pageSize)),
    },
  };
}
