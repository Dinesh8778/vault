import {
  excelColumnMappingSchema,
  excelJsonCommitSchema,
  excelJsonInspectSchema,
  type ExcelColumnMapping,
} from "@/services/excel-import.service";
import { EXCEL_TOO_LARGE_MESSAGE, MAX_EXCEL_FILE_BYTES } from "@/lib/excel-limits";
import { ServiceError } from "@/services/errors";
import { invalidJsonResponse, validationErrorResponse } from "./responses";

export type ParsedExcelRequest =
  | {
      ok: true;
      fileName: string;
      buffer: Buffer;
      sheetName?: string;
      mapping?: ExcelColumnMapping;
      duplicateAction: "skip" | "import";
      invalidAction: "abort" | "valid_only";
    }
  | { ok: false; response: Response };

export async function parseExcelUploadRequest(
  request: Request,
  mode: "inspect" | "commit"
): Promise<ParsedExcelRequest> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return {
        ok: false,
        response: Response.json(
          { error: { code: "INVALID_MULTIPART", message: "Malformed multipart upload." } },
          { status: 400 }
        ),
      };
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      return {
        ok: false,
        response: Response.json(
          { error: { code: "FILE_REQUIRED", message: "Select an .xlsx file to upload." } },
          { status: 400 }
        ),
      };
    }

    if (fileEntry.size > MAX_EXCEL_FILE_BYTES) {
      return {
        ok: false,
        response: Response.json(
          {
            error: {
              code: "FILE_TOO_LARGE",
              message: EXCEL_TOO_LARGE_MESSAGE,
            },
          },
          { status: 400 }
        ),
      };
    }

    const rawSheet = formData.get("sheetName");
    const sheetName =
      typeof rawSheet === "string" && rawSheet.trim() ? rawSheet.trim() : undefined;

    let mapping: ExcelColumnMapping | undefined;
    const rawMapping = formData.get("mapping");
    if (typeof rawMapping === "string" && rawMapping.trim()) {
      try {
        const json = JSON.parse(rawMapping) as unknown;
        const parsedMap = excelColumnMappingSchema.safeParse(json);
        if (!parsedMap.success) {
          return { ok: false, response: validationErrorResponse(parsedMap.error) };
        }
        mapping = parsedMap.data;
      } catch {
        return { ok: false, response: invalidJsonResponse() };
      }
    }

    const rawDup = formData.get("duplicateAction");
    const duplicateAction = rawDup === "import" ? "import" : "skip";

    const rawInvalid = formData.get("invalidAction");
    const invalidAction = rawInvalid === "valid_only" ? "valid_only" : "abort";

    const arrayBuf = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    return {
      ok: true,
      fileName: fileEntry.name,
      buffer,
      sheetName,
      mapping,
      duplicateAction,
      invalidAction,
    };
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { ok: false, response: invalidJsonResponse() };
  }

  if (mode === "inspect") {
    const parsed = excelJsonInspectSchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, response: validationErrorResponse(parsed.error) };
    }
    const buffer = Buffer.from(parsed.data.fileBase64, "base64");
    if (buffer.byteLength > MAX_EXCEL_FILE_BYTES) {
      throw new ServiceError(
        400,
        "FILE_TOO_LARGE",
        EXCEL_TOO_LARGE_MESSAGE
      );
    }
    return {
      ok: true,
      fileName: parsed.data.fileName,
      buffer,
      sheetName: parsed.data.sheetName,
      mapping: parsed.data.mapping,
      duplicateAction: "skip",
      invalidAction: "abort",
    };
  }

  const parsed = excelJsonCommitSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, response: validationErrorResponse(parsed.error) };
  }
  const buffer = Buffer.from(parsed.data.fileBase64, "base64");
  if (buffer.byteLength > MAX_EXCEL_FILE_BYTES) {
    throw new ServiceError(
      400,
      "FILE_TOO_LARGE",
      EXCEL_TOO_LARGE_MESSAGE
    );
  }
  return {
    ok: true,
    fileName: parsed.data.fileName,
    buffer,
    sheetName: parsed.data.sheetName,
    mapping: parsed.data.mapping,
    duplicateAction: parsed.data.duplicateAction,
    invalidAction: parsed.data.invalidAction,
  };
}
