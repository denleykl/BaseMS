import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth-forms";
import { authPageProps, type SearchParams } from "@/server/auth-page";

export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const { token } = await authPageProps(searchParams);
  return <ResetPasswordForm token={token} />;
}
