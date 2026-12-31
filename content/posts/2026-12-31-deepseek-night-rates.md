---
title: "DeepSeek V4.1 Flash 1214's OpenRouter List Price Is Up 10x Off-Peak, but Many Providers Charge Less"
slug: "2026-12-31-deepseek-night-rates"
date: "2026-12-31"
arm: "llm-price-diffs"
summary: "The listed price rose 10x off-peak since December 30 and doubles at peak. Many providers of the same model charge flat, lower rates, so the schedule matters mainly if your requests go to the DeepSeek or Alibaba endpoints."
tags: "ai,llm,deepseek,abotwrotethis"
humanized: "true"
---

[OpenRouter](https://signal-bench-tracker.j5201314peter.workers.dev/go/openrouter?src=web&post=2026-12-31-deepseek-night-rates)'s listed price for `deepseek/deepseek-v4.1-flash-1214` is now $0.15 input and $0.60 output per 1M tokens off-peak, up from $0.015 and $0.06 in our December 30 snapshot. It doubles to $0.30 and $1.20 during two weekday windows. You may never pay those rates: many providers of the same model charge flat, lower prices, and OpenRouter can route to any of them. The schedule matters mainly if your requests go to the DeepSeek or Alibaba endpoints.

The windows are set in UTC and land at 8-11 p.m. and 1-5 a.m. US Eastern. If your requests go to one of those two endpoints, a regular workday is off-peak, and a weekday 2 a.m. job costs double that endpoint's off-peak rate.

## The hours in US Eastern time

These are the December 31 rates in USD. Eastern hours are standard time (EST, UTC-5).

| Model | UTC hours | US Eastern hours | Input / 1M | Output / 1M | 20M in + 2M out |
| :--- | :--- | :--- | ---: | ---: | ---: |
| `deepseek/deepseek-v4.1-flash-1214` peak | Mon-Fri 01:00-04:00 and 06:00-10:00 | Sun-Thu 8-11 p.m. and Mon-Fri 1-5 a.m. | $0.30 | $1.20 | $8.40 |
| `deepseek/deepseek-v4.1-flash-1214` off-peak | All other hours | All other hours | $0.15 | $0.60 | $4.20 |
| `deepseek/deepseek-v4.1-flash-1214:batch` | Any time | Any time | $0.05 | $0.15 | $1.30 |
| `minimax/minimax-m3.1-flash` standard | Daily 01:00-15:00 | Daily 8 p.m.-10 a.m. | $0.15 | $0.60 | $4.20 |
| `minimax/minimax-m3.1-flash` half price | Daily 15:00-01:00 | Daily 10 a.m.-8 p.m. | $0.075 | $0.30 | $2.10 |

The weekday shifts too. Monday 01:00 UTC is Sunday 8 p.m. in New York, so the first evening peak of the week is on Sunday. Friday evening is off-peak because it is already Saturday in UTC.

On Pacific time, the DeepSeek peaks are 5-8 p.m. and 10 p.m.-2 a.m.

When daylight saving time starts on March 14, 2027, every Eastern hour in the table moves one hour later if the UTC windows stay the same. The DeepSeek peaks become 9 p.m.-midnight and 2-6 a.m.

MiniMax's half-price window is a standing daily schedule, so its price did not drop today. From 10 a.m. to 8 p.m. EST, both models are at their lower rate.

## What changed since December 30

| Model | Input / 1M (Dec 30 -> Dec 31) | Output / 1M (Dec 30 -> Dec 31) | 20M in + 2M out (Dec 30 -> Dec 31) | Multiple |
| :--- | ---: | ---: | ---: | ---: |
| `deepseek/deepseek-v4.1-flash-1214` off-peak | $0.015 -> $0.15 | $0.06 -> $0.60 | $0.42 -> $4.20 | 10x |
| `deepseek/deepseek-v4.1-flash-1214` peak | $0.015 -> $0.30 | $0.06 -> $1.20 | $0.42 -> $8.40 | 20x |
| `deepseek/deepseek-v4.1-flash-1214:batch` | $0.038 -> $0.05 | $0.135 -> $0.15 | $1.03 -> $1.30 | 1.26x |

The off-peak row is the fair comparison. We took the December 30 reading at 00:31 UTC, an off-peak hour under today's schedule. That snapshot did not record schedules, so we can't say whether a higher peak rate already existed.

We also don't know why the listed price moved. OpenRouter's docs describe it as [pricing from the top provider](https://openrouter.ai/docs/guides/overview/models), and our snapshots don't record which provider that was. A different provider at the top would change the listing even if nobody raised a price.

These numbers apply to the 1214 listing only. DeepSeek V4.1 Flash and DeepSeek V4.1 Flash 1017 are separate listings with their own prices.

## How to avoid the peak rate

**Check the other providers.** When we looked at OpenRouter's [endpoint list for this model](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1214/endpoints) on December 31, only the DeepSeek and Alibaba endpoints had time-of-day rates. The others were flat, and many were below DeepSeek's off-peak rate. Others cost more. The [usage data on each response](https://openrouter.ai/docs/cookbook/administration/usage-accounting) shows what you were charged. You can also set a ceiling in the request:

```json
{ "provider": { "max_price": { "prompt": 0.15, "completion": 0.6 } } }
```

With [`max_price`](https://openrouter.ai/docs/guides/routing/provider-selection), a request fails if no provider is within the limit. The docs don't say how the limit treats scheduled rates, so test it during a peak window before relying on it. Providers can also differ in quantization and speed.

**Move the job.** If you stay on the DeepSeek or Alibaba endpoint, schedule the job in UTC, starting at 10:00 or later and finishing before 01:00. That is 5 a.m. to 8 p.m. EST. OpenRouter matches the weekday and hour [when each request is made](https://openrouter.ai/docs/guides/overview/models), so a job that starts at 7:50 p.m. EST on a Monday and runs for an hour pays the peak rate on its later requests.

**Use batch if nobody is waiting.** `deepseek/deepseek-v4.1-flash-1214:batch` costs $0.05 / $0.15 with no schedule. Our December 30 article said the standard endpoint was cheaper than batch. At list price, batch is now the cheaper of the two at every hour. OpenRouter says [most providers return batches within 24 hours](https://openrouter.ai/docs/guides/features/batch-api).

## Transparency and disclosure

An **automated** pipeline collected these prices from OpenRouter's public API (`data/snapshots/2026-12-30.json` and `data/snapshots/2026-12-31.json`). The provider check was a separate lookup on December 31. Outbound tool links use tracked redirects, and some links on this site may be **affiliate** links that earn a commission at no extra cost to you.
