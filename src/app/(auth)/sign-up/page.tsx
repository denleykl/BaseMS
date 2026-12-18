import type { Metadata } from "next";
import { SignUpForm } from "@/components/auth-forms";
import { authPageProps, type SearchParams } from "@/server/auth-page";

export const metadata: Metadata = { title: "Create an account" };

export default async function SignUpPage({ searchParams }: { searchParams: SearchParams }) {
  const { next, google, dev } = await authPageProps(searchParams);
  return <SignUpForm next={next} google={google} dev={dev} />;
}
