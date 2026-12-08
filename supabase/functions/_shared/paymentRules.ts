export const PREMIUM_PRICE_KES = 20
export const PREMIUM_ACCESS_DAYS = 120

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000

export function calculatePremiumExpiry(from: Date = new Date()): string {
  return new Date(from.getTime() + PREMIUM_ACCESS_DAYS * DAY_IN_MILLISECONDS).toISOString()
}

export function isPremiumAmount(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value === PREMIUM_PRICE_KES
}

export function hasValidPremiumPaymentAmounts(payload: Record<string, unknown>): boolean {
  if (!isPremiumAmount(payload.amount)) return false

  for (const field of ["gross", "net"]) {
    const value = payload[field]
    if (value !== undefined && value !== null && !isPremiumAmount(value)) return false
  }

  return true
}

export type PremiumPaymentStatus = "completed" | "failed" | "cancelled" | "expired" | "pending"

export function normalizeZetuPayStatus(value: unknown): PremiumPaymentStatus {
  switch (value) {
    case "success":
    case "completed":
      return "completed"
    case "failed":
      return "failed"
    case "cancelled":
      return "cancelled"
    case "expired":
      return "expired"
    default:
      return "pending"
  }
}

export function isValidKenyanPhoneNumber(value: string): boolean {
  return /^\+?(254|0)?[17]\d{8}$/.test(value.replace(/\s+/g, ""))
}

export async function verifyZetuPaySignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
  nowMilliseconds: number = Date.now(),
): Promise<boolean> {
  const parts: Record<string, string> = {}
  for (const part of signatureHeader.split(",")) {
    const separator = part.indexOf("=")
    if (separator <= 0) continue
    parts[part.slice(0, separator).trim()] = part.slice(separator + 1).trim()
  }

  const timestampText = parts.t ?? ""
  const supplied = (parts.v1 ?? "").toLowerCase()
  if (!/^\d+$/.test(timestampText) || !/^[0-9a-f]{64}$/.test(supplied) || !secret) return false

  const timestamp = Number(timestampText)
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowMilliseconds / 1000 - timestamp) >= 300) return false

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    )
    const digest = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestampText}.${rawBody}`),
    )
    const expected = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("")

    let mismatch = expected.length ^ supplied.length
    for (let index = 0; index < expected.length; index += 1) {
      mismatch |= expected.charCodeAt(index) ^ (supplied.charCodeAt(index) ?? 0)
    }
    return mismatch === 0
  } catch {
    return false
  }
}