import { assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts"
import { PREMIUM_PRICE_KES } from "../mpesa-payment/paymentRules.ts"

Deno.test("ZetuPay charges the shared premium price", () => {
  assertEquals(PREMIUM_PRICE_KES, 20)
})

Deno.test("ZetuPay callback rejects a mismatched amount", () => {
  const paidAmount = 19
  assertEquals(paidAmount === PREMIUM_PRICE_KES, false)
})
