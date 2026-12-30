import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { z } from "zod";
import { rejectWithdrawalRequest } from "@/lib/wallet/wallet";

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

    const { request: withdrawalReq, wallet } = await rejectWithdrawalRequest(
      id,
      session.userId,
      parsed.data.reason,
    );

    return NextResponse.json({
      success: true,
      status: withdrawalReq.status,
      pendingWithdrawalAmount: wallet?.pendingWithdrawalAmount ?? 0,
    });
  } catch (error: unknown) {
    console.error("POST /api/admin/payouts/[id]/reject error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
