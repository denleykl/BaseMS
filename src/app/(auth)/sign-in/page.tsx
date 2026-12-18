import type { Metadata } from "next";
import { SignInForm } from "@/components/auth-forms";
import { authPageProps, type SearchParams } from "@/server/auth-page";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const { next, google, dev } = await authPageProps(searchParams);
  return <SignInForm next={next} google={google} dev={dev} />;
}
