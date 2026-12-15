import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { isServiceError } from "@/services/errors";

export function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function rateLimitedResponse(retryAfterSeconds: number) {
  const response = jsonNoStore(
    { error: { code: "RATE_LIMITED", message: "Too many attempts. Try again later." } },
    429
  );
  response.headers.set("Retry-After", String(retryAfterSeconds));
  return response;
}

export function validationErrorResponse(error: ZodError) {
  return jsonNoStore(
    {
      error: {
        code: "VALIDATION_ERROR",
        message: error.issues[0]?.message ?? "Invalid request payload.",
        details: error.flatten(),
      },
    },
    400
  );
}

export function invalidJsonResponse() {
  return jsonNoStore(
    {
      error: {
        code: "INVALID_JSON",
        message: "Request body must be valid JSON.",
      },
    },
    400
  );
}

export function logServerError(context: string, error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error &&
    typeof error.code === "string" && /^P\d{4}$/.test(error.code) ? error.code : "UNKNOWN";
  console.error(context, { code, ...(process.env.NODE_ENV === "development" && code === "P2022"
    ? { hint: "A queried column is missing. Compare the Prisma selection with the deployed schema." } : {}) });
}

export function handleServiceError(error: unknown, context = "Unhandled VAULT API error.") {
  if (isServiceError(error)) {
    return jsonNoStore(
      {
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      },
      error.status
    );
  }

  if (typeof error === "object" && error !== null && "code" in error && error.code === "P2034") {
    return jsonNoStore({ error: { code: "WRITE_CONFLICT", message: "The balance changed during this request. Refresh and try again." } }, 409);
  }

  logServerError(context, error);
  return jsonNoStore(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
      },
    },
    500
  );
}
