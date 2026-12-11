import { requireApiAuth } from "@/lib/auth/middleware";
import {
  handleServiceError,
  invalidJsonResponse,
  jsonNoStore,
  validationErrorResponse,
} from "@/lib/api/responses";
import { createCategorySchema } from "@/lib/validation/categories";
import { createCategory, listCategoriesHierarchy } from "@/services/categories.service";

export async function GET(request: Request) {
  const auth = await requireApiAuth(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const includeInactive = searchParams.get("includeInactive") === "true";
  const kindParam = searchParams.get("kind");
  const kind =
    kindParam === "EXPENSE" || kindParam === "INCOME" ? kindParam : undefined;

  try {
    const categories = await listCategoriesHierarchy({ includeInactive, kind });
    return jsonNoStore({ categories });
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

  const parsed = createCategorySchema.safeParse(body);
  if (!parsed.success) {
    return validationErrorResponse(parsed.error);
  }

  try {
    const category = await createCategory(parsed.data);
    return jsonNoStore({ category }, 201);
  } catch (error) {
    return handleServiceError(error);
  }
}
