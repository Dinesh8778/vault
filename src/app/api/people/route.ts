import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createPersonSchema } from "@/lib/validation/people";
import { createPerson, listPeople } from "@/services/people.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const includeInactive = searchParams.get("includeInactive") === "true";

  try {
    const people = await listPeople({ includeInactive });
    return jsonNoStore({ people });
  } catch (error) {
    return handleServiceError(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidJsonResponse();
  }

  const parsed = createPersonSchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const person = await createPerson(parsed.data);
    return jsonNoStore({ person }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
