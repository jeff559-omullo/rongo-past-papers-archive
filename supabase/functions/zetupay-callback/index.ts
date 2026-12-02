import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { PREMIUM_PRICE_KES } from "../mpesa-payment/paymentRules.ts"

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 })

  try {
    const secretKey = Deno.env.get("ZETUPAY_SECRET_KEY") ?? ""
    if (!secretKey) throw new Error("ZetuPay secret key is not configured")

    const rawBody = await req.text()
    const signature = req.headers.get("x-zetupay-signature") ?? ""
    const parts = Object.fromEntries(signature.split(",").map((part) => {
      const [key, ...rest] = part.split("=")
      return [key, rest.join("=")]
    }))

    const timestamp = Number(parts.t)
    const fresh = Math.abs(Date.now() / 1000 - timestamp) < 300
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secretKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    )
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`))
    const expected = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("")

    const supplied = parts.v1 ?? ""
    if (!fresh || supplied.length !== expected.length) {
      return new Response("Invalid signature", { status: 401 })
    }
    let mismatch = 0
    for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ supplied.charCodeAt(i)
    if (mismatch !== 0) return new Response("Invalid signature", { status: 401 })

    const payload = JSON.parse(rawBody)
    if (payload.status !== "success") return new Response("OK", { status: 200 })

    const paidAmount = Number(payload.net ?? payload.amount)
    if (!Number.isFinite(paidAmount) || paidAmount !== PREMIUM_PRICE_KES) {
      console.error("ZetuPay amount mismatch", { paidAmount, reference: payload.reference })
      return new Response("Invalid payment amount", { status: 400 })
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    )

    const reference = String(payload.reference ?? "")
    const identifier = String(payload.identifier ?? "")
    const paymentKey = String(payload.paymentKey ?? payload.waveTransactionId ?? "")

    let payment: any = null
    if (paymentKey) {
      const { data: transaction } = await supabase
        .from("mpesa_transactions")
        .select("payment_id")
        .or(`checkout_request_id.eq.${paymentKey},merchant_request_id.eq.${paymentKey}`)
        .limit(1)
        .maybeSingle()
      if (transaction) {
        const { data: matchedPayment } = await supabase
          .from("user_payments")
          .select("id, status")
          .eq("id", transaction.payment_id)
          .maybeSingle()
        payment = matchedPayment
      }
    }

    if (!payment && identifier) {
      const { data } = await supabase
        .from("user_payments")
        .select("id, status")
        .eq("user_id", identifier)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      payment = data
    }

    if (!payment) {
      console.error("ZetuPay payment not found", { reference, identifier, paymentKey })
      return new Response("OK", { status: 200 })
    }

    if (payment.status !== "completed") {
      const { data: storedPayment } = await supabase
        .from("user_payments")
        .select("amount, currency")
        .eq("id", payment.id)
        .maybeSingle()

      if (!storedPayment || Number(storedPayment.amount) !== PREMIUM_PRICE_KES || storedPayment.currency !== "KES") {
        console.error("Stored payment amount mismatch", { paymentId: payment.id })
        return new Response("Invalid stored payment", { status: 400 })
      }

      await supabase.from("mpesa_transactions").update({
        result_code: 0,
        result_desc: "ZetuPay payment successful",
        mpesa_receipt_number: payload.receiptNumber ?? null,
        amount: PREMIUM_PRICE_KES,
        phone_number: payload.phoneNumber ?? null,
        merchant_request_id: payload.waveTransactionId ?? null,
        updated_at: new Date().toISOString(),
      }).eq("payment_id", payment.id)

      await supabase.from("user_payments").update({
        status: "completed",
        transaction_id: paymentKey || payload.waveTransactionId || payload.receiptNumber,
        expires_at: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString(),
      }).eq("id", payment.id)
    }

    return new Response("OK", { status: 200 })
  } catch (error) {
    console.error("ZetuPay callback error", error)
    return new Response("Internal server error", { status: 500 })
  }
})
