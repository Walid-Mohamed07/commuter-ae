import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { computeWithdrawableBalance } from "@/lib/cancellationPolicy";
import { reconcileDriverEarnings } from "@/lib/services/tripEarnings";
import { AdminSettings } from "@/models/AdminSettings";
import { Driver } from "@/models/Driver";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { getOrCreateWallet } from "@/lib/wallet/wallet";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await reconcileDriverEarnings(session.userId);

    const driver = await Driver.findOne({ userId: session.userId })
      .select("paymentMethod")
      .lean();
    if (!driver) {
      return NextResponse.json({ error: "Driver profile not found" }, { status: 404 });
    }

    const wallet = await getOrCreateWallet(session.userId);
    const settings = await AdminSettings.findOne().lean();
    const reserveAmount = settings?.walletReserveAmount ?? 200;
    const maxWithdrawalLimit = wallet.withdrawalLimit ?? settings?.defaultWithdrawalLimit ?? null;
    const expressWithdrawalFee = settings?.expressWithdrawalFee ?? 100;
    const payoutDaysOfWeek = settings?.payoutDaysOfWeek ?? [1];
    const pendingWithdrawals = wallet.pendingWithdrawalAmount ?? 0;
    const availableBalance = computeWithdrawableBalance(
      wallet.balanceEgp ?? 0,
      reserveAmount,
      pendingWithdrawals,
      wallet.owedEgp ?? 0,
    );

    // Get recent withdrawal requests
    const requests = await WithdrawalRequest.find({ driverId: session.userId })
      .sort({ requestedAt: -1 })
      .limit(20)
      .lean();

    return NextResponse.json({
      wallet: {
        balance: wallet.balanceEgp ?? 0,
        balanceEgp: wallet.balanceEgp ?? 0,
        totalEarnings: wallet.totalCreditedEgp ?? 0,
        totalWithdrawn: wallet.totalDebitedEgp ?? 0,
        pendingWithdrawals,
        pendingWithdrawalAmount: pendingWithdrawals,
        reserveAmount,
        availableBalance,
        maxWithdrawalLimit,
        expressWithdrawalFee,
        payoutDaysOfWeek,
        paymentMethod: driver.paymentMethod ?? null,
      },
      requests: requests.map((r) => ({
        id: String(r._id),
        amountEgp: r.amountEgp,
        fee: r.fee ?? 0,
        netAmount: r.netAmount,
        isExpress: r.isExpress ?? false,
        status: r.status,
        rejectionReason: r.rejectionReason ?? null,
        requestedAt: new Date(r.requestedAt).toISOString(),
        resolvedAt: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : null,
      })),
    });
  } catch (error: unknown) {
    console.error("GET /api/driver/wallet error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
