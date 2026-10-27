import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { Wallet } from "lucide-react";
import AdminPayoutQueueClient from "@/components/admin/AdminPayoutQueueClient";
import {
  AdminPageContainer,
  AdminPageHeader,
} from "@/components/admin/layout";

export default async function AdminPayoutsPage() {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    redirect("/admin/login");
  }

  return (
    <AdminPageContainer>
      <AdminPageHeader
        title="Driver Payouts"
        description="Process withdrawal requests, transfer funds to drivers, and manage wallet balances."
        icon={Wallet}
      />
      <AdminPayoutQueueClient />
    </AdminPageContainer>
  );
}
