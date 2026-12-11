/**
 * Integer-paise monetary utilities for VAULT.
 *
 * All currency math uses `bigint` paise (1 INR = 100 paise).
 * Floating-point arithmetic is never used for money calculations.
 */

const RUPEE_INPUT_PATTERN = /^([+-])?(\d+)(?:\.(\d{1,2}))?$/;

export class MoneyValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyValidationError";
  }
}

/**
 * Parses a rupee string (e.g. "1544.50", "₹1,12,480.00", "-185") into exact integer paise (`bigint`).
 * Rejects floating-point numbers with more than 2 decimal places or malformed strings.
 */
export function parseRupeesToPaise(input: string): bigint {
  if (typeof input !== "string") {
    throw new MoneyValidationError("Rupee amount must be a string to avoid floating-point precision loss.");
  }

  const normalized = input.replace(/[₹,\s]/g, "").trim();
  if (!normalized) {
    throw new MoneyValidationError("Amount cannot be empty.");
  }

  const match = RUPEE_INPUT_PATTERN.exec(normalized);
  if (!match) {
    throw new MoneyValidationError(
      `Invalid rupee amount "${input}". Expected up to 2 decimal places (e.g. "1250.50").`
    );
  }

  const sign = match[1] === "-" ? -1n : 1n;
  const wholePart = BigInt(match[2]);
  const fractionalRaw = match[3] ?? "";
  const fractionalPadded = fractionalRaw.padEnd(2, "0");
  const paisePart = BigInt(fractionalPadded);

  const result = sign * (wholePart * 100n + paisePart);
  return result === 0n ? 0n : result;
}

/**
 * Converts an integer paise value (bigint or safe integer) to a canonical signed decimal string ("1544.50").
 */
export function paiseToDecimalString(paise: bigint | number): string {
  const value = toPaiseBigInt(paise);
  const isNegative = value < 0n;
  const abs = isNegative ? -value : value;
  const rupees = abs / 100n;
  const remainder = abs % 100n;
  const formatted = `${rupees.toString()}.${remainder.toString().padStart(2, "0")}`;
  return isNegative && abs > 0n ? `-${formatted}` : formatted;
}

/**
 * Formats an integer paise amount using Indian numbering commas (e.g. ₹1,12,480.00).
 */
export function formatInrFromPaise(
  paise: bigint | number,
  options: {
    showPositiveSign?: boolean;
    includePaise?: boolean;
  } = {}
): string {
  const { showPositiveSign = false, includePaise = true } = options;
  const value = toPaiseBigInt(paise);
  const isNegative = value < 0n;
  const abs = isNegative ? -value : value;

  const rupees = abs / 100n;
  const remainder = abs % 100n;

  const groupedRupees = formatIndianGrouping(rupees.toString());
  const decimalPart = includePaise ? `.${remainder.toString().padStart(2, "0")}` : "";

  let prefix = "";
  if (isNegative && abs > 0n) {
    prefix = "-";
  } else if (showPositiveSign && value > 0n) {
    prefix = "+";
  }

  return `${prefix}₹${groupedRupees}${decimalPart}`;
}

/**
 * Normalizes a `bigint` or safe integer `number` into `bigint` paise.
 * Rejects non-integer / unsafe numbers.
 */
export function toPaiseBigInt(value: bigint | number): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isInteger(value) || !Number.isSafeInteger(value)) {
      throw new MoneyValidationError(`Paise value must be a safe integer, received: ${value}`);
    }
    return BigInt(value);
  }
  throw new MoneyValidationError("Paise value must be a bigint or safe integer.");
}

/**
 * Converts `bigint` paise to a JSON-safe integer number when within `Number.MAX_SAFE_INTEGER`.
 */
export function paiseToSafeNumber(paise: bigint): number {
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  const minSafe = BigInt(Number.MIN_SAFE_INTEGER);
  if (paise > maxSafe || paise < minSafe) {
    throw new MoneyValidationError("Paise value exceeds JavaScript safe integer range.");
  }
  return Number(paise);
}

export function sumPaise(values: ReadonlyArray<bigint>): bigint {
  return values.reduce((acc, current) => acc + current, 0n);
}

export function assertPositivePaise(paise: bigint, label = "Amount"): bigint {
  if (paise <= 0n) {
    throw new MoneyValidationError(`${label} must be greater than ₹0.00.`);
  }
  return paise;
}

export function assertNonNegativePaise(paise: bigint, label = "Amount"): bigint {
  if (paise < 0n) {
    throw new MoneyValidationError(`${label} cannot be negative.`);
  }
  return paise;
}

function formatIndianGrouping(digits: string): string {
  if (digits.length <= 3) {
    return digits;
  }
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${groupedRest},${lastThree}`;
}
