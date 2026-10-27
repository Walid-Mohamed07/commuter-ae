import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { Driver } from "@/models/Driver";
import { AdminSettings } from "@/models/AdminSettings";
import { z } from "zod";
import type { Types } from "mongoose";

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

    const driver = await Driver.findOne({
      userId: withdrawalReq.driverId as unknown as Types.ObjectId,
    });
    if (!driver) {
      return NextResponse.json({ error: "Driver not found" }, { status: 404 });
    }

    const settings = await AdminSettings.findOne().lean();
    const reserveAmount = settings?.walletReserveAmount ?? 200;

    // Validate balance
    const wallet = driver.wallet ?? { balance: 0 };
    if (wallet.balance < withdrawalReq.amountEgp) {
      return NextResponse.json(
        { error: "Insufficient driver wallet balance" },
        { status: 400 }
      );
    }

    // Deduct from wallet
    driver.wallet.balance -= withdrawalReq.amountEgp;
    driver.wallet.totalWithdrawn =
      (driver.wallet.totalWithdrawn ?? 0) + withdrawalReq.amountEgp;
    driver.wallet.lastWithdrawalAt = new Date();

    // Ensure balance doesn't go below reserve
    if (driver.wallet.balance < 0) {
      return NextResponse.json(
        { error: "Cannot withdraw: would result in negative balance" },
        { status: 400 }
      );
    }

    await driver.save();

    // Mark request as completed
    withdrawalReq.status = "completed";
    withdrawalReq.processedBy = session.userId as unknown as Types.ObjectId;
    withdrawalReq.processedAt = new Date();
    withdrawalReq.resolvedAt = new Date();
    if (parsed.data.receiptUrl) {
      withdrawalReq.receiptUrl = parsed.data.receiptUrl;
    }
    if (parsed.data.adminNotes) {
      withdrawalReq.adminNotes = parsed.data.adminNotes;
    }
    await withdrawalReq.save();

    return NextResponse.json({
      success: true,
      newBalance: driver.wallet.balance,
      reserveAmount,
    });
  } catch (error: unknown) {
    console.error("POST /api/admin/payouts/[id]/process error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
