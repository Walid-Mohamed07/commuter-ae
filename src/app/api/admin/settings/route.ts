import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db/mongoose";
import { getSession } from "@/lib/auth/session";
import { AdminSettings } from "@/models/AdminSettings";
import { DEFAULT_ADMIN_SETTINGS } from "@/lib/cancellationPolicy";
import { isVerificationMethod } from "@/lib/config/verification";

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const settings = await AdminSettings.findOne().lean();
  if (!settings) {
    return NextResponse.json({ data: DEFAULT_ADMIN_SETTINGS });
  }

  return NextResponse.json({ data: settings });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      walletReserveAmount,
      defaultWithdrawalLimit,
      expressWithdrawalFee,
      payoutDaysOfWeek,
      availabilityLockTime,
      nomatchCutoffTime,
      cancellationTiers,
      passengerCancellationTiers,
      verificationMethod,
      broadcastOriginFilter,
      broadcastDestinationFilter,
    } = body;

    if (
      typeof walletReserveAmount !== "number" ||
      walletReserveAmount < 0 ||
      !Number.isFinite(walletReserveAmount)
    ) {
      return NextResponse.json(
        { error: "walletReserveAmount must be a non-negative number." },
        { status: 400 },
      );
    }

    if (
      defaultWithdrawalLimit !== undefined &&
      defaultWithdrawalLimit !== null &&
      (typeof defaultWithdrawalLimit !== "number" ||
        defaultWithdrawalLimit <= 0 ||
        !Number.isFinite(defaultWithdrawalLimit))
    ) {
      return NextResponse.json(
        { error: "defaultWithdrawalLimit must be a positive number or null." },
        { status: 400 },
      );
    }

    if (
      expressWithdrawalFee !== undefined &&
      (typeof expressWithdrawalFee !== "number" ||
        expressWithdrawalFee < 0 ||
        !Number.isFinite(expressWithdrawalFee))
    ) {
      return NextResponse.json(
        { error: "expressWithdrawalFee must be a non-negative number." },
        { status: 400 },
      );
    }

    if (
      payoutDaysOfWeek !== undefined &&
      (!Array.isArray(payoutDaysOfWeek) ||
        payoutDaysOfWeek.length === 0 ||
        !payoutDaysOfWeek.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))
    ) {
      return NextResponse.json(
        { error: "payoutDaysOfWeek must be an array of integers 0-6 (0=Sunday, 6=Saturday)." },
        { status: 400 },
      );
    }

    if (
      typeof availabilityLockTime !== "string" ||
      !/^\d{2}:\d{2}$/.test(availabilityLockTime)
    ) {
      return NextResponse.json(
        { error: "availabilityLockTime must be in HH:MM format (e.g. 17:00)." },
        { status: 400 },
      );
    }

    if (
      typeof nomatchCutoffTime !== "string" ||
      !/^\d{2}:\d{2}$/.test(nomatchCutoffTime)
    ) {
      return NextResponse.json(
        { error: "nomatchCutoffTime must be in HH:MM format (e.g. 23:00)." },
        { status: 400 },
      );
    }

    if (cancellationTiers && !Array.isArray(cancellationTiers)) {
      return NextResponse.json(
        { error: "cancellationTiers must be an array." },
        { status: 400 },
      );
    }

    if (
      passengerCancellationTiers &&
      !Array.isArray(passengerCancellationTiers)
    ) {
      return NextResponse.json(
        { error: "passengerCancellationTiers must be an array." },
        { status: 400 },
      );
    }

    if (
      verificationMethod !== undefined &&
      !isVerificationMethod(verificationMethod)
    ) {
      return NextResponse.json(
        {
          error: "verificationMethod must be 'sms_otp' or 'security_question'.",
        },
        { status: 400 },
      );
    }

    const defaultBroadcastFilter = { enabled: true, radiusKm: 7 };
    const originFilter = broadcastOriginFilter ?? defaultBroadcastFilter;
    const destinationFilter =
      broadcastDestinationFilter ?? defaultBroadcastFilter;
    const validBroadcastFilter = (value: unknown) => {
      if (!value || typeof value !== "object") return false;
      const filter = value as { enabled?: unknown; radiusKm?: unknown };
      return (
        typeof filter.enabled === "boolean" &&
        typeof filter.radiusKm === "number" &&
        Number.isFinite(filter.radiusKm) &&
        filter.radiusKm >= 0
      );
    };
    if (!validBroadcastFilter(originFilter)) {
      return NextResponse.json(
        { error: "broadcastOriginFilter must include enabled and a non-negative radiusKm." },
        { status: 400 },
      );
    }
    if (!validBroadcastFilter(destinationFilter)) {
      return NextResponse.json(
        { error: "broadcastDestinationFilter must include enabled and a non-negative radiusKm." },
        { status: 400 },
      );
    }

    await connectDB();

    const updated = await AdminSettings.findOneAndUpdate(
      {},
      {
        $set: {
          walletReserveAmount,
          defaultWithdrawalLimit: defaultWithdrawalLimit ?? null,
          ...(expressWithdrawalFee !== undefined && { expressWithdrawalFee }),
          ...(payoutDaysOfWeek !== undefined && { payoutDaysOfWeek }),
          availabilityLockTime,
          nomatchCutoffTime,
          ...(cancellationTiers && { cancellationTiers }),
          ...(passengerCancellationTiers && { passengerCancellationTiers }),
          ...(verificationMethod && { verificationMethod }),
          broadcastOriginFilter: originFilter,
          broadcastDestinationFilter: destinationFilter,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true },
    ).lean();

    return NextResponse.json({ ok: true, data: updated });
  } catch (err: unknown) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to update admin settings",
      },
      { status: 500 },
    );
  }
}
