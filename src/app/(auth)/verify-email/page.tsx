import type { Metadata } from "next";
import { VerifyEmailPanel } from "@/components/auth-forms";
import { authPageProps, type SearchParams } from "@/server/auth-page";

export const metadata: Metadata = { title: "Verify your email", referrer: "no-referrer" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: SearchParams }) {
  const { next, token } = await authPageProps(searchParams);
  return <VerifyEmailPanel token={token} next={next} />;
}
