// Leave room for multipart form fields within Vercel's 4.5 MB request limit.
export const MAX_EXCEL_FILE_MB = 4;
export const MAX_EXCEL_FILE_BYTES = MAX_EXCEL_FILE_MB * 1_000_000;
export const EXCEL_TOO_LARGE_MESSAGE =
  `This workbook is too large. Choose an .xlsx file of ${MAX_EXCEL_FILE_MB} MB or less, or split it into smaller files.`;
