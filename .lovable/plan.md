# Finish ZetuPay deployment

- Route payment initiation and polling through Lovable Cloud edge functions; harden validation and callback matching while keeping the shared KES 20 rule and M-Pesa support.
- Remove email-based admin shortcuts, safely grant the requested existing account once, and do not apply the current migration's future email-trigger behavior.
- Configure the missing ZetuPay settings through secure project secrets, deploy both ZetuPay functions, and verify database state, logs, tests, and the app build.
- Verify preview and published app paths against the shared backend. Do not run a real-money payment unless the user separately authorizes one.

## Technical details

- Store shared gateway price rules in `supabase/functions/_shared/` so deployed functions do not import from another function's directory.
- Match successful callbacks only to saved transaction identifiers; require a valid timestamped HMAC signature and the exact KES 20 amount.
- Use `supabase.functions.invoke()` from the browser, and use the database role record as the only admin authority.
