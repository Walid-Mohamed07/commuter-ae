import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { Driver } from "@/models/Driver";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { AdminSettings } from "@/models/AdminSettings";
import { z } from "zod";
import type { Types } from "mongoose";

const WithdrawSchema = z.object({
  amountEgp: z.number().positive("Amount must be positive"),
  isExpress: z.boolean().optional(),
});

export async function POST(request: Request) {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = WithdrawSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    await connectDB();

    const driver = await Driver.findOne({ userId: session.userId });
    if (!driver) {
      return NextResponse.json(
        { error: "Driver profile not found" },
        { status: 404 }
      );
    }

    // Check payment method
    if (!driver.wallet?.paymentMethod?.type) {
      return NextResponse.json(
        { error: "Please set up your payment method first" },
        { status: 400 }
      );
    }

    const settings = await AdminSettings.findOne().lean();
    const reserveAmount = settings?.walletReserveAmount ?? 200;
    const maxWithdrawalLimit = settings?.defaultWithdrawalLimit ?? null;
    const expressWithdrawalFee = settings?.expressWithdrawalFee ?? 100;

    const wallet = driver.wallet;
    const { amountEgp, isExpress } = parsed.data;
    const fee = isExpress ? expressWithdrawalFee : 0;
    const netAmount = amountEgp - fee;

    if (netAmount <= 0) {
      return NextResponse.json(
        { error: "Net amount must be positive after fees" },
        { status: 400 }
      );
    }

    // Calculate available balance
    const pendingRequests = await WithdrawalRequest.aggregate([
      {
        $match: {
          driverId: session.userId as unknown as Types.ObjectId,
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

    if (amountEgp > availableBalance) {
      return NextResponse.json(
        {
          error: `Insufficient available balance. Available: ${availableBalance} EGP`,
        },
        { status: 400 }
      );
    }

    if (maxWithdrawalLimit && amountEgp > maxWithdrawalLimit) {
      return NextResponse.json(
        {
          error: `Withdrawal amount exceeds limit of ${maxWithdrawalLimit} EGP`,
        },
        { status: 400 }
      );
    }

    // Rate limiting: max 1 request per day
    const recentRequest = await WithdrawalRequest.findOne({
      driverId: session.userId as unknown as Types.ObjectId,
      requestedAt: {
        $gte: new Date(Date.now() - 24 * 60 * 60 * 1000),
      },
    });

    if (recentRequest) {
      return NextResponse.json(
        { error: "You can only request one withdrawal per day" },
        { status: 429 }
      );
    }

    // Build payout destination string
    let payoutDestination = "";
    let payoutMethod: "mobile_wallet" | "bank" = "mobile_wallet";

    if (
      wallet.paymentMethod.type === "instapay" ||
      wallet.paymentMethod.type === "wallet"
    ) {
      payoutDestination = wallet.paymentMethod.details?.phone ?? "";
      if (wallet.paymentMethod.type === "wallet" && wallet.paymentMethod.details?.provider) {
        payoutDestination = `${wallet.paymentMethod.details.provider} - ${payoutDestination}`;
      }
      payoutMethod = "mobile_wallet";
    } else if (wallet.paymentMethod.type === "bank") {
      payoutMethod = "bank";
      const details = wallet.paymentMethod.details;
      payoutDestination = `${details?.bankName ?? ""} - ${details?.accountNumber ?? ""}`;
    }

    // Create withdrawal request
    const withdrawalRequest = await WithdrawalRequest.create({
      driverId: session.userId,
      amountEgp,
      fee,
      netAmount,
      isExpress: !!isExpress,
      status: "pending",
      paymentMethod: wallet.paymentMethod,
      payoutMethod,
      payoutDestination,
      requestedAt: new Date(),
    });

    return NextResponse.json({
      success: true,
      requestId: String(withdrawalRequest._id),
      netAmount,
    });
  } catch (error: unknown) {
    console.error("POST /api/driver/wallet/withdraw error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
