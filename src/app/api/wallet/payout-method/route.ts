import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { connectDB } from "@/lib/db/mongoose";
import { Driver } from "@/models/Driver";
import { normalizePlainText, validateMutationRequest } from "@/lib/security/request";

type DriverPaymentMethod = {
  type?: "instapay" | "wallet" | "bank";
  details?: {
    phone?: string;
    accountNumber?: string;
    bankName?: string;
    accountHolderName?: string;
  };
};

function legacyPayoutFields(paymentMethod?: DriverPaymentMethod | null) {
  return {
    payoutMethod: paymentMethod?.type
      ? paymentMethod.type === "bank"
        ? "bank"
        : "mobile_wallet"
      : null,
    payoutMobile: paymentMethod?.details?.phone ?? "",
    payoutBankName: paymentMethod?.details?.bankName ?? "",
    payoutAccountNumber: paymentMethod?.details?.accountNumber ?? "",
    payoutAccountHolder: paymentMethod?.details?.accountHolderName ?? "",
  };
}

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
    return NextResponse.json({ error: "Driver not found." }, { status: 404 });
  }

  return NextResponse.json(
    legacyPayoutFields(driver.paymentMethod as DriverPaymentMethod | null),
  );
}

export async function PATCH(req: NextRequest) {
  const invalidRequest = validateMutationRequest(req);
  if (invalidRequest) return invalidRequest;

  const session = await getSession();
  if (!session || session.role !== "driver") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const method = body.payoutMethod;
  if (method !== "mobile_wallet" && method !== "bank") {
    return NextResponse.json(
      { error: "payoutMethod must be mobile_wallet or bank." },
      { status: 400 },
    );
  }

  let paymentMethod: DriverPaymentMethod;

  if (method === "mobile_wallet") {
    const mobile = String(body.payoutMobile ?? "").replace(/\D/g, "");
    if (!/^01\d{9}$/.test(mobile)) {
      return NextResponse.json(
        { error: "Mobile wallet must be a valid 01xxxxxxxxx number." },
        { status: 400 },
      );
    }
    paymentMethod = { type: "wallet", details: { phone: mobile } };
  } else {
    const bankName = normalizePlainText(body.payoutBankName, { maxLength: 100 });
    const accountNumber =
      typeof body.payoutAccountNumber === "string"
        ? body.payoutAccountNumber.normalize("NFKC").trim()
        : "";
    const accountHolder = normalizePlainText(body.payoutAccountHolder, {
      maxLength: 100,
    });
    if (!bankName || !/^[A-Za-z0-9 -]{6,34}$/.test(accountNumber) || !accountHolder) {
      return NextResponse.json(
        { error: "Bank name, account number, and holder name are required." },
        { status: 400 },
      );
    }
    paymentMethod = {
      type: "bank",
      details: { bankName, accountNumber, accountHolderName: accountHolder },
    };
  }

  await connectDB();
  const driver = await Driver.findOneAndUpdate(
    { userId: session.userId },
    { paymentMethod: { ...paymentMethod, updatedAt: new Date() } },
    { returnDocument: "after" },
  )
    .select("paymentMethod")
    .lean();

  if (!driver) {
    return NextResponse.json({ error: "Driver not found." }, { status: 404 });
  }

  return NextResponse.json(
    legacyPayoutFields(driver.paymentMethod as DriverPaymentMethod | null),
  );
}
