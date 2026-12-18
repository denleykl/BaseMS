import Link from "next/link";
import type { ReactNode } from "react";
import { getEnv } from "@/config/env";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[22rem_minmax(0,1fr)]">
      <div className="rail flex items-center bg-brand px-6 py-5 text-on-brand lg:items-start lg:px-8 lg:py-10">
        <Link href="/" className="text-xl font-semibold tracking-tight">{getEnv().APP_NAME}</Link>
      </div>
      <main className="px-6 py-10 lg:px-16 lg:py-24">
        <div className="max-w-md">{children}</div>
      </main>
    </div>
  );
}
