import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import { z } from "zod";
import type { Types } from "mongoose";

const RejectSchema = z.object({
  reason: z.string().min(5, "Reason must be at least 5 characters"),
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
    const parsed = RejectSchema.safeParse(body);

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
        { error: `Cannot reject request with status: ${withdrawalReq.status}` },
        { status: 400 }
      );
    }

    withdrawalReq.status = "rejected";
    withdrawalReq.rejectionReason = parsed.data.reason;
    withdrawalReq.resolvedBy = session.userId as unknown as Types.ObjectId;
    withdrawalReq.resolvedAt = new Date();
    await withdrawalReq.save();

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("POST /api/admin/payouts/[id]/reject error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
