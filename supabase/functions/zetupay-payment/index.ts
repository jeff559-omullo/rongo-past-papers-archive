import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { PREMIUM_PRICE_KES } from "../mpesa-payment/paymentRules.ts"

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders })
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? ""
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    const secretKey = Deno.env.get("ZETUPAY_SECRET_KEY")
    const apiUrl = (Deno.env.get("ZETUPAY_API_URL") ?? "https://pay.zetupay.co.ke").replace(/\/+$/, "")
    const redirectUrl = Deno.env.get("ZETUPAY_REDIRECT_URL") ?? "http://localhost:8080/"

    if (!secretKey) throw new Error("ZetuPay secret key is not configured")

    const authorization = req.headers.get("Authorization") ?? ""
    const supabase = createClient(supabaseUrl, serviceRoleKey)
    const userSupabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
      global: { headers: { Authorization: authorization } },
    })
    const { data: { user }, error: authError } = await userSupabase.auth.getUser()
    if (authError || !user) throw new Error("Authentication required")

    const body = await req.json().catch(() => ({}))
    const action = body.action
    const paymentId = body.paymentId

    if (action === "status") {
      if (!paymentId) throw new Error("paymentId is required")
      const { data: payment } = await supabase
        .from("user_payments")
        .select("status, transaction_id")
        .eq("id", paymentId)
        .eq("user_id", user.id)
        .maybeSingle()

      if (payment?.status === "completed") {
        return new Response(JSON.stringify({ success: true, status: "completed" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } })
      }

      if (payment?.transaction_id) {
        const statusResponse = await fetch(`${apiUrl}/api/v1/payment/${encodeURIComponent(payment.transaction_id)}`, {
          headers: { "Authorization": `Bearer ${secretKey}`, "Accept": "application/json" },
        })
        const statusRaw = await statusResponse.text()
        let statusData: any = {}
        try { statusData = JSON.parse(statusRaw) } catch (_) {}
        const status = statusData?.data?.status

        if (status === "success") {
          await supabase.from("user_payments").update({
            status: "completed",
            expires_at: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString(),
          }).eq("id", paymentId).eq("user_id", user.id)
          return new Response(JSON.stringify({ success: true, status: "completed" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } })
        }
        if (status === "failed" || status === "cancelled" || status === "expired") {
          await supabase.from("user_payments").update({ status }).eq("id", paymentId).eq("user_id", user.id)
          return new Response(JSON.stringify({ success: true, status }), { headers: { ...corsHeaders, "Content-Type": "application/json" } })
        }
      }

      return new Response(JSON.stringify({ success: true, status: payment?.status ?? "pending" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } })
    }

    const phoneNumber = String(body.phoneNumber ?? "").trim()
    if (!/^\+?(254|0)?[17]\d{8}$/.test(phoneNumber.replace(/\s+/g, ""))) {
      throw new Error("A valid Kenyan phone number is required")
    }

    const reference = `rongo-${crypto.randomUUID()}`
    const createResponse = await fetch(`${apiUrl}/api/v1/payment/initiate`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: PREMIUM_PRICE_KES,
        phoneNumber,
        reference,
        redirectUrl,
        currency: "KES",
        identifier: user.id,
      }),
    })

    const createRaw = await createResponse.text()
    let createData: any = {}
    try { createData = JSON.parse(createRaw) } catch (_) {}
    if (!createResponse.ok || !createData?.success) {
      throw new Error(createData?.message || `ZetuPay rejected the payment (${createResponse.status})`)
    }

    const paymentKey = createData.data?.paymentKey
    const waveTransactionId = createData.data?.waveTransactionId
    if (!paymentKey) throw new Error("ZetuPay did not return a payment key")

    const { data: payment, error: paymentError } = await supabase
      .from("user_payments")
      .insert({
        user_id: user.id,
        amount: PREMIUM_PRICE_KES,
        currency: "KES",
        payment_method: "zetupay",
        phone_number: phoneNumber,
        status: "pending",
        transaction_id: paymentKey,
        expires_at: new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select("id")
      .single()

    if (paymentError) throw paymentError

    await supabase.from("mpesa_transactions").insert({
      payment_id: payment.id,
      merchant_request_id: waveTransactionId,
      checkout_request_id: paymentKey,
      amount: PREMIUM_PRICE_KES,
      phone_number: phoneNumber,
    })

    return new Response(JSON.stringify({
      success: true,
      paymentId: payment.id,
      paymentKey,
      checkoutUrl: createData.data?.checkoutUrl,
      reference,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } })
  } catch (error) {
    return new Response(JSON.stringify({ success: false, error: (error as Error).message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    })
  }
})
