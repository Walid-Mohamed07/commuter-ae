import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { cancelWithdrawalRequest } from "@/lib/wallet/wallet";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "Missing request ID" }, { status: 400 });
  }

  try {
    const { request, wallet } = await cancelWithdrawalRequest(id, session.userId);
    return NextResponse.json({
      success: true,
      message: "Withdrawal request cancelled successfully.",
      status: request.status,
      pendingWithdrawalAmount: wallet?.pendingWithdrawalAmount ?? 0,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to cancel withdrawal request.",
      },
      { status: 400 },
    );
  }
}
