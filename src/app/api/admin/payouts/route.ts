import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { Wallet } from "@/models/Wallet";
import { User } from "@/models/User";
import { AdminSettings } from "@/models/AdminSettings";
import type { Types } from "mongoose";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const statusFilter = searchParams.get("status");

    await connectDB();

    const match: Record<string, unknown> = {};
    if (statusFilter && statusFilter !== "all") {
      match.status = statusFilter;
    }

    const requests = await WithdrawalRequest.find(match)
      .sort({ requestedAt: -1 })
      .lean();

    const driverIds = requests.map((r) => r.driverId);
    const wallets = await Wallet.find({
      userId: { $in: driverIds },
    }).lean();
    const users = await User.find({
      _id: { $in: driverIds },
    }).lean();

    const settings = await AdminSettings.findOne().lean();
    const reserveAmount = settings?.walletReserveAmount ?? 200;

    const walletMap = new Map(
      wallets.map((w: { userId: unknown }) => [String(w.userId), w])
    );
    const userMap = new Map(users.map((u: { _id: unknown }) => [String(u._id), u]));

    const enriched = await Promise.all(
      requests.map(async (req) => {
        const driverId = String(req.driverId);
        const user = userMap.get(driverId);

        const pendingWithdrawals = await WithdrawalRequest.aggregate([
          {
            $match: {
              driverId: req.driverId as unknown as Types.ObjectId,
              status: { $in: ["pending", "processing"] },
              _id: { $ne: req._id },
            },
          },
          { $group: { _id: null, total: { $sum: "$amountEgp" } } },
        ]);

        const pendingAmount = pendingWithdrawals[0]?.total ?? 0;
        const wallet = walletMap.get(driverId) ?? { balanceEgp: 0 };
        const availableBalance = Math.max(
          0,
          (wallet as { balanceEgp: number }).balanceEgp - reserveAmount - pendingAmount
        );

        const userRecord = user as unknown as { name?: string; email?: string; phone?: string; userNumber?: number };

        return {
          id: String(req._id),
          driverId,
          driverName: userRecord?.name ?? "Unknown",
          driverEmail: userRecord?.email ?? "",
          driverPhone: userRecord?.phone ?? "",
          driverUserNumber: userRecord?.userNumber ?? null,
          amountEgp: req.amountEgp,
          fee: req.fee ?? 0,
          netAmount: req.netAmount,
          isExpress: req.isExpress ?? false,
          status: req.status,
          paymentMethod: req.paymentMethod,
          payoutMethod: req.payoutMethod,
          payoutDestination: req.payoutDestination,
          rejectionReason: req.rejectionReason,
          requestedAt: req.requestedAt.toISOString(),
          processedAt: req.processedAt?.toISOString() ?? null,
          resolvedAt: req.resolvedAt?.toISOString() ?? null,
          wallet: {
            balanceEgp: (wallet as { balanceEgp: number }).balanceEgp,
            reserveAmount,
            pendingWithdrawalAmount: pendingAmount,
            availableBalance,
          },
        };
      })
    );

    return NextResponse.json({ requests: enriched });
  } catch (error: unknown) {
    console.error("GET /api/admin/payouts error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
