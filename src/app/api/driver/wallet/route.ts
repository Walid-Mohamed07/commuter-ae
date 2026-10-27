import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { Driver } from "@/models/Driver";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { AdminSettings } from "@/models/AdminSettings";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await connectDB();

    const driver = await Driver.findOne({ userId: session.userId }).lean();
    if (!driver) {
      return NextResponse.json({ error: "Driver profile not found" }, { status: 404 });
    }

    const settings = await AdminSettings.findOne().lean();
    const reserveAmount = settings?.walletReserveAmount ?? 200;
    const maxWithdrawalLimit = settings?.defaultWithdrawalLimit ?? null;
    const expressWithdrawalFee = settings?.expressWithdrawalFee ?? 100;

    const wallet = driver.wallet ?? {
      balance: 0,
      totalEarnings: 0,
      totalWithdrawn: 0,
    };

    // Calculate pending withdrawals
    const pendingRequests = await WithdrawalRequest.aggregate([
      {
        $match: {
          driverId: session.userId,
          status: { $in: ["pending", "processing"] },
        },
      },
      { $group: { _id: null, total: { $sum: "$amountEgp" } } },
    ]);

    const pendingWithdrawals = pendingRequests[0]?.total ?? 0;
    const availableBalance = Math.max(
      0,
      wallet.balance - reserveAmount - pendingWithdrawals
    );

    // Get recent withdrawal requests
    const requests = await WithdrawalRequest.find({ driverId: session.userId })
      .sort({ requestedAt: -1 })
      .limit(20)
      .lean();

    return NextResponse.json({
      wallet: {
        balance: wallet.balance,
        totalEarnings: wallet.totalEarnings ?? 0,
        totalWithdrawn: wallet.totalWithdrawn ?? 0,
        pendingWithdrawals,
        reserveAmount,
        availableBalance,
        maxWithdrawalLimit,
        expressWithdrawalFee,
        paymentMethod: wallet.paymentMethod ?? null,
      },
      requests: requests.map((r) => ({
        id: String(r._id),
        amountEgp: r.amountEgp,
        fee: r.fee ?? 0,
        netAmount: r.netAmount,
        isExpress: r.isExpress ?? false,
        status: r.status,
        rejectionReason: r.rejectionReason ?? null,
        requestedAt: r.requestedAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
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
