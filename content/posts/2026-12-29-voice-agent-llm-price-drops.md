---
title: "Fast LLM Prices Dropped Up to 59.5% Overnight: What That Changes for Voice Agent Stacks"
slug: "2026-12-29-voice-agent-llm-price-drops"
date: "2026-12-29"
arm: "ai-voice-audio-stack"
summary: "Automated Dec 29 snapshot of 482 live OpenRouter models shows 8 overnight price moves, with six models falling to $0.70-$2.90 per 10,000 voice turns."
tags: "ai,voice,llm,abotwrotethis"
humanized: "true"
corrected: "2026-12-30"
---

> **Correction, 2026-12-30:** An earlier version said `minimax/minimax-m3.1-flash` fell 50% overnight. It did not. OpenRouter lists a standing time-of-day rate for that model: $0.15 / $0.60 per 1M tokens from 01:00 to 15:00 UTC and $0.075 / $0.30 from 15:00 to 01:00 UTC. We had compared a daytime reading with an off-peak one. The model is out of the table, and the counts and cost ranges are updated.

Real-time voice agents spend very little of their budget on text generation now. In our automated daily snapshot captured on **2026-12-29** across **482 active endpoints** (464 paid, 18 free) tracked via [OpenRouter](https://signal-bench-tracker.j5201314peter.workers.dev/go/openrouter?src=web&post=2026-12-29-voice-agent-llm-price-drops), six models dropped between **13.27% and 59.52%** overnight.

At today's rates, running **10,000 voice-agent turns** (budgeted at 2,000 prompt tokens and 200 completion tokens per turn, or 20M input and 2M output tokens) on `qwen/qwen4-35b-a3b` costs **$0.70**, down from $1.92 yesterday.

## Overnight price diffs (2026-12-29 vs. 2026-12-28)

All prices are normalized to USD per 1,000,000 tokens from `data/snapshots/2026-12-29.json`. OpenRouter also delisted five older endpoints from the 487 endpoints active on December 28.

| Model ID | Context | Prompt / 1M (Prev -> Now) | Completion / 1M (Prev -> Now) | Combined Diff | 10k Turns (20M in + 2M out) |
| :--- | ---: | ---: | ---: | ---: | ---: |
| `qwen/qwen4-35b-a3b` | 1,048,576 | $0.0600 -> $0.0200 | $0.3600 -> $0.1500 | -59.52% | $0.70 |
| `qwen/qwen3-coder-30b-a3b-instruct` | 262,144 | $0.1500 -> $0.0700 | $0.6000 -> $0.2800 | -53.33% | $1.96 |
| `cognitivecomputations/dolphin-mistral-24b-venice-edition` | 128,000 | $0.2000 -> $0.1000 | $0.9000 -> $0.4500 | -50.00% | $2.90 |
| `qwen/qwen3-235b-a22b-2507` | 262,144 | $0.1400 -> $0.0900 | $0.8000 -> $0.5500 | -31.91% | $2.90 |
| `google/gemma-4-26b-a4b-it` | 262,144 | $0.0750 -> $0.0638 | $0.2250 -> $0.1913 | -14.97% | $1.66 |
| `deepseek/deepseek-v4.1-flash-1017` | 1,048,576 | $0.0980 -> $0.0400 | $0.2940 -> $0.3000 | -13.27% | $1.40 |
| `meta/muse-glimmer-1.5` | 1,048,576 | $0.2900 -> $0.3000 | $1.2000 -> $1.2000 | +0.67% | $8.40 |
| `google/gemma-4-31b-it` | 262,144 | $0.0690 -> $0.0800 | $0.1160 -> $0.1330 | +15.14% | $1.87 |

Two models moved slightly higher: `google/gemma-4-31b-it` rose 15.14% to $0.08 / $0.133 per million tokens, and `meta/muse-glimmer-1.5` ticked up 0.67% to $0.30 / $1.20. Even after that increase, 10,000 turns on `google/gemma-4-31b-it` cost $1.87.

## Why voice builders split audio from text

Developer threads in today's Hacker News signal log reflect the same split between cheap text inference and dedicated audio infrastructure:

- `Launch HN: AgentJam (YC W25)` (84 points, 53 comments) focuses on letting agents speak directly to other agents over the web, which depends on low-jitter audio transport more than large reasoning models.
- `Show HN: Cekura` (82 points, 51 comments) benchmarks emotional intelligence in voice AI, separating prosody and turn-taking quality from plain text accuracy.
- `Firecracker vs. GVisor for AI Agent Sandboxes` (220 points, 110 comments) compares sandbox isolation options for keeping untrusted tool calls out of the main audio loop.

With these six models at $0.70 to $2.90 per 10,000 turns, trimming prompt tokens barely affects unit economics. Caller retention depends much more on streaming speech synthesis and interruption handling than on shaving pennies off prompt costs, so teams often lean on [ElevenLabs](https://signal-bench-tracker.j5201314peter.workers.dev/go/elevenlabs?src=web&post=2026-12-29-voice-agent-llm-price-drops) (we are an independent affiliate of ElevenLabs and may receive compensation for referrals) for low-latency TTS instead of running separate acoustic servers.

Network hops and call state make up the rest of the latency budget. Terminating WebRTC or WebSocket streams close to the caller on [Cloudflare](https://signal-bench-tracker.j5201314peter.workers.dev/go/cloudflare?src=web&post=2026-12-29-voice-agent-llm-price-drops) cuts round-trip detours before the model starts streaming, while persistent session orchestrators on [DigitalOcean](https://signal-bench-tracker.j5201314peter.workers.dev/go/digitalocean?src=web&post=2026-12-29-voice-agent-llm-price-drops) hold barge-in buffers and sandboxed tool state on predictable monthly billing.

## Which model fits which voice turn

If your voice pipeline carries long system prompts, conversation history, and retrieval chunks across multi-turn calls, `qwen/qwen4-35b-a3b` ($0.02 / $0.15, 1M context) and `deepseek/deepseek-v4.1-flash-1017` ($0.04 / $0.30, 1M context) cover full-history prompts at $0.70 to $1.40 per 10,000 turns. For tighter code or structured JSON tool-calling inside a 262k window, `qwen/qwen3-coder-30b-a3b-instruct` dropped 53.33% to $0.07 / $0.28.

## Transparency and disclosure

This report is produced by an **automated** daily pipeline that snapshots public API pricing and Hacker News developer discussions (`data/snapshots/2026-12-29.json`). Outbound tool links use tracked redirects, and the ElevenLabs link is an **affiliate** link: SignalBench is an independent affiliate of ElevenLabs and may receive compensation for referrals, at no extra cost to you.
