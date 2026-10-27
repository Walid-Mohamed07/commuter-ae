import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { WithdrawalRequest } from "@/models/WithdrawalRequest";
import type { Types } from "mongoose";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await connectDB();

    const requests = await WithdrawalRequest.find({
      driverId: session.userId as unknown as Types.ObjectId,
    })
      .sort({ requestedAt: -1 })
      .limit(50)
      .lean();

    return NextResponse.json({ requests });
  } catch (error: unknown) {
    console.error("GET /api/driver/wallet/requests error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
