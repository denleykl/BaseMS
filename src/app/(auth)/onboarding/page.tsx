import type { Metadata } from "next";
import { OnboardingForm } from "@/components/auth-forms";
import { getApp } from "@/server/app";
import { requireSession } from "@/server/page-context";

export const metadata: Metadata = { title: "Create a workspace" };

export default async function OnboardingPage() {
  const session = await requireSession();
  const app = await getApp();
  return <OnboardingForm hasWorkspaces={(await app.services.workspaces.listForUser(session.user.id)).length > 0} />;
}
