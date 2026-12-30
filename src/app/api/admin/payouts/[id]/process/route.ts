import { NextResponse } from "next/server";
import mongoose from "mongoose";
import type { Types } from "mongoose";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { Wallet } from "@/models/Wallet";
import { WalletTransaction } from "@/models/WalletTransaction";
import { z } from "zod";

const ProcessSchema = z.object({
  receiptUrl: z.string().optional(),
  adminNotes: z.string().optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = ProcessSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    await connectDB();

    const withdrawalReq = await WithdrawalRequest.findById(id);
    if (!withdrawalReq) {
      return NextResponse.json(
        { error: "Withdrawal request not found" },
        { status: 404 }
      );
    }

    if (withdrawalReq.status !== "pending") {
      return NextResponse.json(
        { error: `Cannot process request with status: ${withdrawalReq.status}` },
        { status: 400 }
      );
    }

    const dbSession = await mongoose.startSession();
    let newBalance = 0;
    try {
      await dbSession.withTransaction(async () => {
        const claimedRequest = await WithdrawalRequest.findOneAndUpdate(
          { _id: withdrawalReq._id, status: "pending" },
          {
            $set: {
              status: "processing",
              processedBy: session.userId as unknown as Types.ObjectId,
              processedAt: new Date(),
            },
          },
          { returnDocument: "after", session: dbSession, runValidators: true },
        );

        if (!claimedRequest) {
          throw new Error("This payout request is already being processed.");
        }

        const wallet = await Wallet.findOneAndUpdate(
          {
            userId: withdrawalReq.driverId,
            status: "active",
            balanceEgp: { $gte: withdrawalReq.amountEgp },
            pendingWithdrawalAmount: { $gte: withdrawalReq.amountEgp },
            owedEgp: { $in: [0, null] },
          },
          {
            $inc: {
              balanceEgp: -withdrawalReq.amountEgp,
              pendingWithdrawalAmount: -withdrawalReq.amountEgp,
              totalDebitedEgp: withdrawalReq.amountEgp,
            },
            $set: { lastTransactionAt: new Date() },
          },
          {
            returnDocument: "after",
            session: dbSession,
            runValidators: true,
          },
        );

        if (!wallet) {
          throw new Error("Driver wallet no longer has enough held balance.");
        }

        await WalletTransaction.create(
          [
            {
              userId: withdrawalReq.driverId,
              type: "withdrawal",
              amountEgp: withdrawalReq.amountEgp,
              status: "completed",
              description: `Withdrawal processed: ${withdrawalReq.payoutDestination}`,
              balanceAfterEgp: wallet.balanceEgp,
              payoutMethod: withdrawalReq.payoutMethod,
              payoutDestination: withdrawalReq.payoutDestination,
            },
          ],
          { session: dbSession },
        );

        claimedRequest.status = "completed";
        claimedRequest.resolvedAt = new Date();
        if (parsed.data.receiptUrl) {
          claimedRequest.receiptUrl = parsed.data.receiptUrl;
        }
        if (parsed.data.adminNotes) {
          claimedRequest.adminNotes = parsed.data.adminNotes;
        }
        await claimedRequest.save({ session: dbSession });
        newBalance = wallet.balanceEgp;
      });
    } finally {
      await dbSession.endSession();
    }

    return NextResponse.json({
      success: true,
      newBalance,
      status: "completed",
    });
  } catch (error: unknown) {
    console.error("POST /api/admin/payouts/[id]/process error:", error);
    const message = error instanceof Error ? error.message : "";
    const status =
      message.includes("already being processed") ||
      message.includes("no longer has enough")
        ? 400
        : 500;
    return NextResponse.json(
      { error: status === 500 ? "Internal server error" : message },
      { status },
    );
  }
}
