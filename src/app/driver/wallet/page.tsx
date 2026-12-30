import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSession } from "@/lib/auth/session";
import AppHeader from "@/components/layout/AppHeader";
import WalletClient from "@/components/wallet/WalletClient";

export const metadata = { title: "Driver wallet - Commuter" };
export const dynamic = "force-dynamic";

export default async function DriverWalletPage() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    redirect("/login");
  }

  return (
    <div dir="ltr" style={{ minHeight: "100dvh", background: "#f8f9fa" }}>
      <AppHeader
        authed
        email={session.email}
        role="driver"
        variant="app"
        backHref="/my-trips"
      />
      <Suspense fallback={null}>
        <WalletClient role="driver" />
      </Suspense>
    </div>
  );
}
