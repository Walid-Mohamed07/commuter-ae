import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { Driver } from "@/models/Driver";
import { z } from "zod";

const PaymentMethodSchema = z.object({
  type: z.enum(["instapay", "wallet", "bank"]),
  details: z.object({
    phone: z.string().optional(),
    provider: z.string().optional(),
    accountNumber: z.string().optional(),
    bankName: z.string().optional(),
    accountHolderName: z.string().optional(),
    iban: z.string().optional(),
  }),
});

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const driver = await Driver.findOne({ userId: session.userId })
    .select("paymentMethod")
    .lean();

  if (!driver) {
    return NextResponse.json({ error: "Driver profile not found" }, { status: 404 });
  }

  return NextResponse.json({ paymentMethod: driver.paymentMethod ?? null });
}

export async function PUT(request: Request) {
  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = PaymentMethodSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { type, details } = parsed.data;

    // Validate based on type
    if (type === "instapay" || type === "wallet") {
      if (!details.phone || details.phone.length < 10) {
        return NextResponse.json(
          { error: "Valid phone number is required" },
          { status: 400 }
        );
      }
    } else if (type === "bank") {
      if (!details.bankName || !details.accountNumber || !details.accountHolderName) {
        return NextResponse.json(
          { error: "Bank name, account number, and account holder name are required" },
          { status: 400 }
        );
      }
    }

    await connectDB();

    const driver = await Driver.findOne({ userId: session.userId });
    if (!driver) {
      return NextResponse.json(
        { error: "Driver profile not found" },
        { status: 404 }
      );
    }

    // Update payment method
    driver.paymentMethod = {
      type,
      details,
      updatedAt: new Date(),
    };

    await driver.save();

    return NextResponse.json({
      success: true,
      paymentMethod: driver.paymentMethod ?? null,
    });
  } catch (error: unknown) {
    console.error("PUT /api/driver/wallet/payment-method error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
