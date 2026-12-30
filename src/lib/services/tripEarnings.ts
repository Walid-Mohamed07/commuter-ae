import "server-only";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db/mongoose";
import { Trip } from "@/models/Trip";
import { Ride } from "@/models/Ride";
import { WalletTransaction } from "@/models/WalletTransaction";
import { driverEarningFromTrip } from "@/lib/config/earnings";
import { creditDriverEarning } from "@/lib/wallet/wallet";

/**
 * Credit the assigned driver when a trip is marked completed.
 * Idempotent — safe to call multiple times for the same trip.
 */
export async function settleTripEarning(tripId: string): Promise<number | null> {
  if (!Types.ObjectId.isValid(tripId)) return null;

  await connectDB();

  const trip = await Trip.findById(tripId)
    .select("driverId priceEgp basePriceEgp status paymentStatus tripNumber")
    .lean<{
      driverId?: Types.ObjectId;
      priceEgp: number;
      basePriceEgp?: number;
      status: string;
      paymentStatus: string;
      tripNumber?: number;
    }>();
  if (
    !trip ||
    trip.status !== "completed" ||
    trip.paymentStatus !== "paid" ||
    !trip.driverId
  ) {
    return null;
  }

  const earning = driverEarningFromTrip(trip.basePriceEgp ?? trip.priceEgp);
  if (earning <= 0) return null;

  const label = trip.tripNumber
    ? `Trip #${trip.tripNumber} earnings`
    : "Trip earnings";

  return creditDriverEarning(String(trip.driverId), earning, {
    description: label,
    tripId,
  });
}

/** Batch-settle any completed trips that somehow missed driver credit. */
export async function reconcileDriverEarnings(driverId: string): Promise<number> {
  await connectDB();
  const uid = new Types.ObjectId(driverId);

  const unfinishedPaidTrips = await Trip.find({
    driverId: uid,
    status: { $in: ["matched", "confirmed", "active"] },
    paymentStatus: "paid",
    rideId: { $ne: null },
  })
    .select("_id rideId")
    .lean<{ _id: Types.ObjectId; rideId: Types.ObjectId }[]>();
  const candidateTripIds = unfinishedPaidTrips.map((trip) => trip._id);
  const completedRides = candidateTripIds.length
    ? await Ride.find({
        driverId: uid,
        status: "completed",
        "passengers.tripId": { $in: candidateTripIds },
      })
        .select("_id passengers.tripId passengers.status")
        .lean<{
          _id: Types.ObjectId;
          passengers: { tripId: Types.ObjectId; status: string }[];
        }[]>()
    : [];
  const completedRideIds = new Set(
    completedRides.map((ride) => String(ride._id)),
  );
  const eligibleCompletedTripIds = new Set(
    completedRides.flatMap((ride) =>
      ride.passengers
        .filter(
          (passenger) =>
            !["cancelled", "no_show"].includes(
              String(passenger.status).toLowerCase(),
            ),
        )
        .map((passenger) => String(passenger.tripId)),
    ),
  );

  let credited = 0;
  for (const trip of unfinishedPaidTrips) {
    const tripId = String(trip._id);
    if (
      !completedRideIds.has(String(trip.rideId)) ||
      !eligibleCompletedTripIds.has(tripId)
    ) {
      continue;
    }

    const completedTrip = await Trip.findOneAndUpdate(
      {
        _id: trip._id,
        rideId: trip.rideId,
        driverId: uid,
        paymentStatus: "paid",
        status: { $in: ["matched", "confirmed", "active"] },
      },
      { $set: { status: "completed" } },
      { returnDocument: "after" },
    )
      .select("_id")
      .lean<{ _id: Types.ObjectId } | null>();
    if (completedTrip) {
      const balance = await settleTripEarning(tripId);
      if (balance !== null) credited += 1;
    }
  }

  const completed = await Trip.find({
    driverId: uid,
    status: "completed",
    paymentStatus: "paid",
  })
    .select("_id")
    .lean<{ _id: Types.ObjectId }[]>();

  const creditedTripIds = new Set(
    (
      await WalletTransaction.find({
        userId: uid,
        type: "earning",
        status: "completed",
        tripId: { $exists: true },
      })
        .select("tripId")
        .lean<{ tripId: Types.ObjectId }[]>()
    ).map((t) => String(t.tripId)),
  );

  for (const trip of completed) {
    const id = String(trip._id);
    if (creditedTripIds.has(id)) continue;
    const balance = await settleTripEarning(id);
    if (balance !== null) credited += 1;
  }
  return credited;
}
