import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/client";
import { getEnv } from "@/config/env";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const { APP_NAME, APP_URL } = getEnv();
  return {
    metadataBase: new URL(APP_URL),
    title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
    description: "A multi-tenant foundation for B2B apps.",
  };
}

export const viewport: Viewport = { themeColor: "#eff2f1" };

/** Dynamic on purpose: src/proxy.ts issues a CSP nonce per request, which static HTML cannot carry. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
