---
section: fixed
---

- **GPT-6.2 prices.** Usage reports now estimate the cost of GPT-6.2 Astra and GPT-6.2 Sol, which showed no cost before.
- **OpenAI cache writes.** Cost estimates for Codex sessions on GPT-5.6 and later now include OpenAI's cache-write rate (1.25× input, for the default 30-minute cache), and cache-write tokens are no longer also counted as uncached input. Older OpenAI models, which have no cache-write rate, bill those tokens at their input rate, so their estimates stay as before. Past estimates for GPT-5.6 and later are recalculated and rise slightly to include the write rate.
