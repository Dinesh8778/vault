import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createTripSchema } from "@/lib/validation/trips";
import { createOrGetTrip, listTrips } from "@/services/trips.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const trips = await listTrips();
    return jsonNoStore({ trips });
  } catch (error) {
    return handleServiceError(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = createTripSchema.safeParse(rawBody);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const trip = await createOrGetTrip(parsed.data);
    return jsonNoStore({ trip }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
