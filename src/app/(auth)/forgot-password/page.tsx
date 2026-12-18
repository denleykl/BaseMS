import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/components/auth-forms";
import { authPageProps, type SearchParams } from "@/server/auth-page";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPasswordPage({ searchParams }: { searchParams: SearchParams }) {
  const { dev } = await authPageProps(searchParams);
  return <ForgotPasswordForm dev={dev} />;
}
