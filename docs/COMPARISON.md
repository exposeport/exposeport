# Comparison with ngrok's free plan

Source: https://ngrok.com/docs/pricing-limits/free-plan-limits, read on **2026-12-20**. The page shows no
"last updated" date. Re-check it before reusing these numbers in marketing; `apps/web/src/app/page.tsx`
shows the same table and date.

| Free plan | ExposePort | ngrok (per source above) |
|---|---|---|
| Endpoints / tunnels online at once | 5 | Up to 3 |
| Data transfer out | No monthly quota | 1 GB per month |
| HTTP requests | No monthly quota | 20,000 per month |
| Address | Names the user chooses, kept between sessions | 1 assigned development domain |
| Session timeout | None | None ("Free endpoints have no timeout") |
| Browser warning page on HTML | Off by default, can be enabled as an abuse control | Shown on the free tier |
| HTTP request rate limit | 1,200 per minute per tunnel (internal control) | 4,000 per minute |

## Claims we make

- More tunnels online at once (5 vs 3).
- No monthly data or request quota.
- Tunnel names you choose.

## Claims we do not make

- **"No session timeout" as an advantage.** ngrok's free plan has none either. It is parity.
- **"No interstitial".** It is off today, but it is one of our abuse controls and may be switched on.
- **"Unlimited".** Fair-use controls apply, and ngrok's per-minute request ceiling is
  higher than our default.
- Anything about ngrok features we have not verified (TCP endpoints, traffic policy, paid plans).
