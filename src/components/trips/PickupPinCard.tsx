"use client";

import { useEffect, useState } from "react";
import { useClientLocale } from "@/lib/i18n/client";

type PickupPinData = {
  pin: string;
  passengerNumber: number;
};

type PickupPinResult = {
  tripId: string;
  retry: number;
  data: PickupPinData | null;
};

export default function PickupPinCard({ tripId }: { tripId: string }) {
  const { t } = useClientLocale();
  const [result, setResult] = useState<PickupPinResult | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/trips/${encodeURIComponent(tripId)}/pickup-pin`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("PICKUP_PIN_UNAVAILABLE");
        const result: unknown = await response.json();
        if (
          !result ||
          typeof result !== "object" ||
          !("pin" in result) ||
          typeof result.pin !== "string" ||
          !/^\d{4}$/.test(result.pin) ||
          !("passengerNumber" in result) ||
          typeof result.passengerNumber !== "number"
        ) {
          return null;
        }
        return {
          pin: result.pin,
          passengerNumber: result.passengerNumber,
        };
      })
      .then((result) => {
        if (!controller.signal.aborted) {
          setResult({ tripId, retry, data: result });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setResult({ tripId, retry, data: null });
        }
      });

    return () => controller.abort();
  }, [tripId, retry]);

  const currentResult =
    result?.tripId === tripId && result.retry === retry ? result : null;
  if (!currentResult) return null;

  if (!currentResult.data) {
    return (
      <section
        role="status"
        className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
      >
        <p className="m-0">{t("pickup_pin.unavailable")}</p>
        <button
          type="button"
          onClick={() => setRetry((current) => current + 1)}
          className="mt-2 font-bold underline"
        >
          {t("ride.refresh")}
        </button>
      </section>
    );
  }

  const data = currentResult.data;
  return (
    <section
      aria-labelledby="pickup-pin-title"
      className="rounded-xl border border-teal-200 bg-teal-50 p-5 text-center"
    >
      <h2 id="pickup-pin-title" className="m-0 text-sm font-bold text-slate-800">
        {t("pickup_pin.title", { n: data.passengerNumber })}
      </h2>
      <p
        aria-label={t("pickup_pin.title", { n: data.passengerNumber })}
        className="my-3 text-4xl font-black tracking-[0.3em] text-slate-900"
        dir="ltr"
      >
        {data.pin}
      </p>
      <p className="m-0 text-sm font-medium text-slate-700">
        {t("pickup_pin.share_instruction")}
      </p>
    </section>
  );
}
