import crypto from 'node:crypto';

const PRICE = 20;

function env(value) {
  return String(value || '').trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks);
  try { return { raw, data: raw.length ? JSON.parse(raw.toString()) : {} }; }
  catch { return { raw, data: null }; }
}

function config() {
  return {
    url: env(process.env.VITE_SUPABASE_URL),
    publishable: env(process.env.VITE_SUPABASE_PUBLISHABLE_KEY),
    service: env(process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

async function rest(path, options = {}) {
  const { url, service } = config();
  if (!url || !service) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured');
  const res = await fetch(`${url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: service,
      Authorization: `Bearer ${service}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) throw new Error(typeof data === 'string' ? data : JSON.stringify(data));
  return data;
}

async function user(request) {
  const { url, publishable } = config();
  const token = String(request.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!url || !publishable || !token) return null;
  const res = await fetch(`${url}/auth/v1/user`, { headers: { apikey: publishable, Authorization: `Bearer ${token}` } });
  return res.ok ? res.json() : null;
}

function phone(value) {
  let p = String(value || '').trim().replace(/\s+/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0')) p = `254${p.slice(1)}`;
  if (!p.startsWith('254')) p = `254${p}`;
  return /^254[17]\d{8}$/.test(p) ? p : null;
}

export async function initiate(request, response) {
  try {
    const account = await user(request);
    if (!account?.id) return json(response, 401, { success: false, error: 'Authentication required' });
    const parsed = await body(request);
    if (!parsed.data) return json(response, 400, { success: false, error: 'Invalid JSON' });
    const msisdn = phone(parsed.data.phoneNumber);
    if (!msisdn) return json(response, 400, { success: false, error: 'A valid Kenyan phone number is required' });

    const secret = env(process.env.ZETUPAY_SECRET_KEY);
    const api = env(process.env.ZETUPAY_API_URL || 'https://pay.zetupay.co.ke');
    const redirect = env(process.env.ZETUPAY_REDIRECT_URL || 'https://rongo-past-papers-archive.onrender.com/');
    if (!secret) throw new Error('ZETUPAY_SECRET_KEY is not configured');

    const reference = `rongo-${crypto.randomUUID()}`;
    const created = await fetch(`${api}/api/v1/payment/initiate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ amount: PRICE, phoneNumber: msisdn, reference, redirectUrl: redirect, currency: 'KES', identifier: account.id }),
    });
    const text = await created.text();
    let data = {};
    try { data = JSON.parse(text); } catch {}
    if (!created.ok || !data.success) throw new Error(data.message || `ZetuPay rejected the payment (${created.status})`);

    const paymentKey = data.data?.paymentKey;
    if (!paymentKey) throw new Error('ZetuPay did not return a payment key');

    const payments = await rest('user_payments?select=id', {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ user_id: account.id, amount: PRICE, currency: 'KES', payment_method: 'zetupay', phone_number: msisdn, status: 'pending', transaction_id: paymentKey }),
    });
    const payment = Array.isArray(payments) ? payments[0] : payments;

    await rest('mpesa_transactions', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ payment_id: payment.id, merchant_request_id: data.data?.waveTransactionId, checkout_request_id: paymentKey, amount: PRICE, phone_number: msisdn }),
    });

    json(response, 200, { success: true, paymentId: payment.id, paymentKey, checkoutUrl: data.data?.checkoutUrl, reference });
  } catch (error) {
    json(response, 400, { success: false, error: error.message });
  }
}

export async function status(request, response) {
  try {
    const account = await user(request);
    if (!account?.id) return json(response, 401, { success: false, error: 'Authentication required' });
    const parsed = await body(request);
    if (!parsed.data?.paymentId) return json(response, 400, { success: false, error: 'paymentId is required' });

    const records = await rest(`user_payments?select=status,transaction_id&id=eq.${encodeURIComponent(parsed.data.paymentId)}&user_id=eq.${encodeURIComponent(account.id)}&limit=1`);
    const payment = records?.[0];
    if (!payment) return json(response, 404, { success: false, error: 'Payment not found' });
    if (payment.status === 'completed') return json(response, 200, { success: true, status: 'completed' });

    const secret = env(process.env.ZETUPAY_SECRET_KEY);
    const api = env(process.env.ZETUPAY_API_URL || 'https://pay.zetupay.co.ke');
    if (payment.transaction_id) {
      const checked = await fetch(`${api}/api/v1/payment/${encodeURIComponent(payment.transaction_id)}`, { headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' } });
      const current = await checked.json().catch(() => ({}));
      const currentStatus = current?.data?.status;
      if (currentStatus === 'success') {
        await rest(`user_payments?id=eq.${encodeURIComponent(parsed.data.paymentId)}&user_id=eq.${encodeURIComponent(account.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'completed', expires_at: new Date(Date.now() + 120 * 86400000).toISOString() }) });
        return json(response, 200, { success: true, status: 'completed' });
      }
      if (['failed', 'cancelled', 'expired'].includes(currentStatus)) {
        await rest(`user_payments?id=eq.${encodeURIComponent(parsed.data.paymentId)}&user_id=eq.${encodeURIComponent(account.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: currentStatus }) });
        return json(response, 200, { success: true, status: currentStatus });
      }
    }
    json(response, 200, { success: true, status: payment.status || 'pending' });
  } catch (error) {
    json(response, 400, { success: false, error: error.message });
  }
}

export async function webhook(request, response) {
  if (request.method !== 'POST') return json(response, 405, { error: 'Method not allowed' });
  const parsed = await body(request);
  const secret = env(process.env.ZETUPAY_SECRET_KEY);
  if (!secret) return json(response, 500, { error: 'ZETUPAY_SECRET_KEY is not configured' });

  const parts = Object.fromEntries(String(request.headers['x-zetupay-signature'] || '').split(',').map(part => { const [key, ...rest] = part.split('='); return [key, rest.join('=')]; }));
  const timestamp = Number(parts.t);
  const fresh = Number.isFinite(timestamp) && Math.abs(Date.now() / 1000 - timestamp) < 300;
  const supplied = parts.v1 || '';
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${parsed.raw.toString('utf8')}`).digest('hex');
  const valid = supplied.length === expected.length && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  if (!fresh || !valid) return json(response, 401, { error: 'Invalid signature' });
  if (!parsed.data || parsed.data.status !== 'success') {
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return response.end('OK');
  }

  try {
    const paidAmount = Number(parsed.data.net ?? parsed.data.amount);
    if (paidAmount !== PRICE) return json(response, 400, { error: 'Invalid payment amount' });

    const paymentKey = String(parsed.data.paymentKey || parsed.data.waveTransactionId || '');
    const identifier = String(parsed.data.identifier || '');
    let paymentId = null;

    if (paymentKey) {
      const transactions = await rest(`mpesa_transactions?select=payment_id&or=(checkout_request_id.eq.${encodeURIComponent(paymentKey)},merchant_request_id.eq.${encodeURIComponent(paymentKey)})&limit=1`);
      paymentId = transactions?.[0]?.payment_id;
    }
    if (!paymentId && identifier) {
      const pending = await rest(`user_payments?select=id&user_id=eq.${encodeURIComponent(identifier)}&status=eq.pending&order=created_at.desc&limit=1`);
      paymentId = pending?.[0]?.id;
    }
    if (!paymentId) { response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return response.end('OK'); }

    const stored = await rest(`user_payments?select=status,amount,currency&id=eq.${encodeURIComponent(paymentId)}&limit=1`);
    const payment = stored?.[0];
    if (!payment || Number(payment.amount) !== PRICE || payment.currency !== 'KES') return json(response, 400, { error: 'Invalid stored payment' });

    if (payment.status !== 'completed') {
      await rest(`mpesa_transactions?payment_id=eq.${encodeURIComponent(paymentId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ result_code: 0, result_desc: 'ZetuPay payment successful', mpesa_receipt_number: parsed.data.receiptNumber || null, amount: PRICE, phone_number: parsed.data.phoneNumber || null, merchant_request_id: parsed.data.waveTransactionId || null, updated_at: new Date().toISOString() }) });
      await rest(`user_payments?id=eq.${encodeURIComponent(paymentId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'completed', transaction_id: paymentKey || parsed.data.receiptNumber, expires_at: new Date(Date.now() + 120 * 86400000).toISOString() }) });
    }

    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('OK');
  } catch (error) {
    json(response, 500, { error: 'Callback processing failed' });
  }
}
