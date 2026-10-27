import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { Wallet } from "lucide-react";
import DriverWalletClient from "@/components/driver/DriverWalletClient";

export default async function DriverWalletPage() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    redirect("/login");
  }

  return (
    <div style={{ minHeight: "100vh", backgroundColor: "var(--color-background)" }}>
      <div style={{ maxWidth: "800px", margin: "0 auto", padding: "16px" }}>
        <div style={{ marginBottom: "24px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "8px" }}>
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "12px",
                backgroundColor: "var(--color-secondary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 4px 12px rgba(0, 194, 168, 0.25)",
              }}
            >
              <Wallet size={24} style={{ color: "#fff" }} />
            </div>
            <div>
              <h1 style={{ fontSize: "24px", fontWeight: 700, color: "var(--color-text)", margin: 0 }}>
                My Wallet
              </h1>
              <p style={{ fontSize: "14px", color: "var(--color-text-secondary)", margin: 0 }}>
                Manage your earnings and withdrawal requests
              </p>
            </div>
          </div>
        </div>
        <DriverWalletClient />
      </div>
    </div>
  );
}
