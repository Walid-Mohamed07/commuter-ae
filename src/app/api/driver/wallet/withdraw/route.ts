import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { Driver } from "@/models/Driver";
import { Wallet } from "@/models/Wallet";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { AdminSettings } from "@/models/AdminSettings";
import mongoose, { Types } from "mongoose";
import { z } from "zod";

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
    const driverId = new Types.ObjectId(session.userId);

    const driver = await Driver.findOne({ userId: session.userId });
    if (!driver) {
      return NextResponse.json(
        { error: "Driver profile not found" },
        { status: 404 }
      );
    }

    // Check payment method
    if (!driver.paymentMethod?.type) {
      return NextResponse.json(
        { error: "Please set up your payment method first" },
        { status: 400 }
      );
    }

    const wallet = await Wallet.findOne({ userId: session.userId });
    if (!wallet) {
      return NextResponse.json(
        { error: "Wallet not found" },
        { status: 404 }
      );
    }

    const settings = await AdminSettings.findOne().lean();
    const reserveAmount = settings?.walletReserveAmount ?? 200;
    const maxWithdrawalLimit = settings?.defaultWithdrawalLimit ?? null;
    const expressWithdrawalFee = settings?.expressWithdrawalFee ?? 100;
    const payoutDaysOfWeek = settings?.payoutDaysOfWeek ?? [1]; // Default: Monday

    const { amountEgp, isExpress } = parsed.data;

    // Check if today is a payout day (0=Sunday, 1=Monday, ..., 6=Saturday)
    const today = new Date().getDay();
    const isPayoutDay = payoutDaysOfWeek.includes(today);

    if (!isPayoutDay && !isExpress) {
      const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const allowedDays = payoutDaysOfWeek.map((d: number) => dayNames[d]).join(", ");
      return NextResponse.json(
        {
          error: `Regular withdrawals are only allowed on: ${allowedDays}. Use express withdrawal for immediate processing (${expressWithdrawalFee} EGP fee).`,
        },
        { status: 400 }
      );
    }

    const fee = isExpress ? expressWithdrawalFee : 0;
    const netAmount = amountEgp - fee;

    if (netAmount <= 0) {
      return NextResponse.json(
        { error: "Net amount must be positive after fees" },
        { status: 400 }
      );
    }

    // The wallet hold is the source of truth for pending withdrawal funds.
    const pendingWithdrawals = wallet.pendingWithdrawalAmount ?? 0;
    const availableBalance = Math.max(
      0,
      wallet.balanceEgp - reserveAmount - pendingWithdrawals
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
      driverId,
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
      driver.paymentMethod.type === "instapay" ||
      driver.paymentMethod.type === "wallet"
    ) {
      payoutDestination = driver.paymentMethod.details?.phone ?? "";
      if (driver.paymentMethod.type === "wallet" && driver.paymentMethod.details?.provider) {
        payoutDestination = `${driver.paymentMethod.details.provider} - ${payoutDestination}`;
      }
      payoutMethod = "mobile_wallet";
    } else if (driver.paymentMethod.type === "bank") {
      payoutMethod = "bank";
      const details = driver.paymentMethod.details;
      payoutDestination = `${details?.bankName ?? ""} - ${details?.accountNumber ?? ""}`;
    }

    // Hold the requested amount before adding it to the admin queue. This keeps
    // concurrent withdrawal requests from spending the same balance.
    const dbSession = await mongoose.startSession();
    let result;
    try {
      result = await dbSession.withTransaction(async () => {
        const heldWallet = await Wallet.findOneAndUpdate(
          {
            userId: driverId,
            status: "active",
            owedEgp: { $in: [0, null] },
            $expr: {
              $gte: [
                {
                  $subtract: [
                    { $ifNull: ["$balanceEgp", 0] },
                    {
                      $add: [
                        reserveAmount,
                        { $ifNull: ["$pendingWithdrawalAmount", 0] },
                      ],
                    },
                  ],
                },
                amountEgp,
              ],
            },
          },
          {
            $inc: { pendingWithdrawalAmount: amountEgp },
            $set: { lastTransactionAt: new Date() },
          },
          {
            returnDocument: "after",
            runValidators: true,
            session: dbSession,
          },
        );

        if (!heldWallet) return null;

        const [withdrawalRequest] = await WithdrawalRequest.create(
          [
            {
              driverId,
              amountEgp,
              fee,
              netAmount,
              isExpress: !!isExpress,
              status: "pending",
              paymentMethod: driver.paymentMethod,
              payoutMethod,
              payoutDestination,
              requestedAt: new Date(),
            },
          ],
          { session: dbSession },
        );

        return {
          requestId: String(withdrawalRequest._id),
          balanceEgp: heldWallet.balanceEgp,
          pendingWithdrawalAmount: heldWallet.pendingWithdrawalAmount,
        };
      });
    } finally {
      await dbSession.endSession();
    }

    if (!result) {
      return NextResponse.json(
        { error: "Insufficient available balance." },
        { status: 400 },
      );
    }

    return NextResponse.json({
      success: true,
      requestId: result.requestId,
      netAmount,
      balanceEgp: result.balanceEgp,
      pendingWithdrawalAmount: result.pendingWithdrawalAmount,
    });
  } catch (error: unknown) {
    console.error("POST /api/driver/wallet/withdraw error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
