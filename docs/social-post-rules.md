# What makes a post travel on Threads, and what we check

Research date: 2026-12-31. Review it again by 2027-03-31, or sooner if Threads announces a ranking change.

**No checklist guarantees reach.** Meta publishes which signals it uses, not how much they weigh. Almost every number below is a correlation from one tool's customers. The gate can stop wrong, misleading or spammy posts. It cannot make a post spread.

**Evidence levels**
- **Official**: Meta or a named Threads employee said it. That shows the signal exists, not how strong it is.
- **Data study**: a dataset with a stated size. Correlational unless marked otherwise.
- **Opinion**: no data behind it that we could find.

**How the sources were read**: ✓ means the wording was checked on the page itself. ○ means it was read through a fetch tool that summarizes, or came from a press report, so check the wording before quoting it.

## The rules that matter most

| # | Rule | Evidence | Source | In the gate |
|---|---|---|---|---|
| 1 | Give people a reason to respond, not only to look. Threads predicts "liking, replying, saving, sharing, following you, spending time on it, scrolling past, and more". | Official ✓ | [Meta, 2026-12-07][d7] | Review: `share`, `takeaway` |
| 2 | Be specific and write for a small interested group. Such a post "can be recommended more widely, depending on how people respond early on". | Official ✓ | [Meta, 2026-12-07][d7] | Review: `hook`, `specificity` |
| 3 | Do not trigger a skip, hide or mute. If Threads expects one, the post "may be less likely to appear". | Official ✓ | [Meta, 2026-12-07][d7] | Review: `readable`, `human` |
| 4 | No engagement bait or clickbait. Meta lists both as content it does not recommend. | Official ○ | [Threads creator page][cp], undated | Hard failure |
| 5 | Be original. Unoriginal content can limit distribution. | Official ○ | [Threads creator page][cp], undated | Near-duplicate: hard failure |
| 6 | Answer comments on your posts. Posts with author replies had about 42% more engagement. | Data study ✓, 128,000+ posts | [Buffer, 2026-02-24][buf] | Not checked: happens after publishing |
| 7 | Use one relevant topic tag. | Official ✓, no effect size | [Meta, 2026-12-07][d7] | Warning |
| 8 | Expect link posts to do worse, so put the finding in the post itself. | Data studies ✓, but older than a ranking change | [Buffer, 2026-03-19][fmt]; [Promptslove, 2026-10-06][ps] | Warning |

Accuracy is not on this list because of reach. It is a hard rule because the account is worthless if its prices are wrong.

## Details by topic

### Ranking signals
- The Threads feed [system card][sc] (updated 2026-12-14, ○) lists predictions such as like, reply, open the share menu, tap the profile, follow, screenshot, time spent, scroll past, and block, mute or report. No weights are given.
- **Relationships**: "How often a person has viewed or interacted with someone's posts previously" is among the most significant signals. Official ✓, [Meta][d7].
- **Early response**: "How your post performs early impacts whether it's recommended more widely." Official ✓, [Meta][d7]. No time window is given.
- **Reposts** are not named as a separate prediction in either source.

### First line
- No official statement found.
- **Weak data**: no type of opening line was measurably better when the same writer's posts were compared (questions 0.95x, numbers 1.00x). [Promptslove, 2026-10-06][ps], 12,045 scraped posts, likes only. The test had little power, so this does not prove there is no effect.
- Headline experiments found that concrete wording helps when the alternatives are vague ([8,977 Upworthy tests, 2025][upw], ○). Those were 2013–2015 news headlines. Applying them to Threads is a guess.
- In the gate: the reviewer scores the hook. A first line over 100 characters is only a warning, and that number is our opinion.

### Length
- **Hard limit**: 500 characters and 5 links on Threads ([API docs][api]), 300 graphemes on Bluesky ([schema][bsky]).
- **Conflicting**: shorter posts had more likes overall, but the effect disappeared when the same writer's posts were compared ([Promptslove][ps]). No "ideal length" is supported, so there is no rule.

### Links
- **Outdated**: "Threads does not value links" (Mosseri, 2024). In June 2025 he said links had been "working much better". Both ○, [Engadget, 2025-07-14][eng].
- **Current**: since 2026-12-18 Threads considers how likely someone is to open a link "much earlier" in ranking. Official statement through the press ✓, [Social Media Today, 2026-12-20][smt].
- **Data**: link posts had the lowest median engagement rate, 2.34%, against 2.79% for text ([Buffer][fmt], 45M+ posts on all platforms, Threads share not stated). For the same writer, link posts got 0.30x the likes, with an interval of 0.13 to 0.73 ([Promptslove][ps]).
- **Conflict**: the data predates the December change, and nobody has published reach data since. That is why a link is a warning and not a failure.

### Topic tags
- Meta recommends one relevant tag ([2026-12-07][d7] ✓) and says tagged posts "generally receive more views" ([2025-03-20][tags] ○). It shows no data for that.
- Several hashtags typed into the text are not the same feature. They showed no measurable effect ([Promptslove][ps]).

### Images and video
- Threads video had a median engagement rate of 5.55%, images 4.55%, text 2.79%. Data study ✓, [Buffer][fmt].
- **Conflict**: Metricool reports that text gets the most interactions per view, while media gets about twice the impressions ([Metricool, 2026][met], ○).
- Our publisher posts text only. This is the largest untested opportunity in the data, not a gate rule.

### Timing and frequency
- **Conflicting**: Buffer puts the best time on weekday mornings and Thursday at 9 a.m., with Saturday among the worst ([2026-02-04][time] ✓, 2.5M posts). Two smaller studies put Saturday first (○).
- Meta suggests at least 2 to 5 posts a week, based on data from early 2024 ([creator page][cp] ○).
- The feed spaces out posts from the same account ([system card][sc] ○), so several posts in a row compete with each other.
- In the gate: the existing daily cap. There is no timing rule.

### Replying to comments
- Buffer found about 42% more engagement on posts where the author replied, and a positive effect for about two-thirds of profiles ([2026-02-24][buf] ✓). It cannot show the cause: popular posts also attract more replies to answer.
- Replies "can be recommended in feed to people who don't follow you". Official ✓, [Meta][d7].
- Our pipeline does not reply. Someone has to do it by hand.

### What gets demoted
- Posts predicted to be low quality or to break the rules rank lower. Official ○, [system card][sc].
- Clickbait, engagement bait and unoriginal content. Official ○, [creator page][cp].
- **Unverified**: that posts rated false by fact-checkers get less distribution on Threads. The help page did not load.
- **Not found**: any Threads rule that demotes AI-written or automated posts.
- **Do not transfer**: Facebook's demotion list and Instagram's originality rules do not say that they cover Threads.

### New accounts with no followers
- No official boost and no official penalty found. Posts can reach people who do not follow you, depending on early response ([Meta][d7] ✓).
- **Folklore**: the idea that each post gets a guaranteed test audience. We found it only in a third-party summary of an interview.
- Expect small numbers. The median post in a large study got about 5 engagements ([Buffer, 2025-03-10][small] ○, three platforms, all account sizes). We found no median for accounts under 1,000 followers.

### Bluesky differences
- 300 graphemes. Clickable links need facets, which the publisher adds.
- Links did as well as text: a median of 3 interactions each ([Buffer][fmt] ○).
- Replying to comments was linked to only about 5% more engagement (Buffer, ○).
- People choose their own feeds, so there is no single ranking to write for. No official list of signals for the Discover feed was found.

## The gate

### Layer A: automatic
A **failure** blocks the post. Reasons are facts, platform limits, legal disclosure or an official "not recommended" list.
- A price, percentage, ratio or model count that does not match the day's snapshot, or an old price given as current.
- A model name that is not the exact listing. "DeepSeek V4.1 Flash" and "DeepSeek V4.1 Flash 1214" are different listings with different prices.
- A model with time-of-day prices without its UTC hours and days, or with wrong ones.
- An affiliate link without its disclosure, engagement bait, clickbait, too long, too many links, or not in English.
- A near-duplicate: half or more of all three-word sequences shared with a post from the last 30 days, with numbers ignored. The threshold is our choice. Our first three daily posts scored 0.05 or less against each other.

A **warning** is advice with weaker evidence: long first line, more than two hashtags, a link on Threads, no topic tag, some similarity to a recent post.

Not covered: numbers written as words ("seven models"), and prices that only apply above a prompt length. The reviewer has to catch those.

### Layer B: scored review
A new agent that did not write the post scores it from 0 to 2 on each criterion, with a reason.
- **Must be 2**: `accuracy`, `honesty`. A high total cannot make up for them.
- **Scored**: `hook`, `takeaway`, `specificity`, `share`, `readable`, `human`. The pass mark is **9 of 12, with no 0**.

Why 9: a post can be only partly good on at most three of the six, and cannot miss any completely. This is a judgement. In the first three trial reviews all posts scored 11 or 12 on style, so the total separates posts poorly so far. The must-pass criteria did the work: one trial post scored 12 and failed on accuracy.

A post gets at most two rewrites, and the same text cannot be scored twice.

### Live price check
Right before each post, the publisher runs the price rules again on live OpenRouter prices. If they moved or cannot be read, it does not post.

### What the gate cannot do
Anyone who can write to this repository could write a false review by hand. The gate catches missing, outdated, self-written and incomplete reviews, not a deliberate forgery. Every review is in git, so a forgery is visible.

## Learning from results

`state/social-performance.json` stores each post's review scores and text features next to its insights on day 1, 3 and 7. Nothing is tuned automatically.

**Minimum before drawing conclusions: 50 reviewed Threads posts with a day-7 measurement.** With 47 posts, a correlation of 0.4 can be detected with 80% power at the 5% level. That is a strong effect. To be clear about the limits:
- Testing all eight criteria at once needs about 75 posts for the same effect. A weaker correlation of 0.3 needs about 85, even for a single test.
- For a yes/no rule such as "has a link", wait for at least 20 posts on each side.
- Only posts that passed get published, so low scores are missing from the data and real effects will look smaller.
- Use the median and day-7 views. One lucky post can distort an average.

At one post a day, 50 posts take about two months.

[d7]: https://about.fb.com/news/2026/12/how-to-make-your-posts-go-further-on-threads/
[sc]: https://transparency.meta.com/features/explaining-ranking/ig-threads-feed/
[cp]: https://creators.instagram.com/threads
[buf]: https://buffer.com/resources/threads-comments-engagement/
[fmt]: https://buffer.com/resources/data-best-content-format-social-media/
[time]: https://buffer.com/resources/the-best-time-to-post-on-threads/
[small]: https://buffer.com/resources/x-threads-bluesky-data/
[ps]: https://promptslove.com/blog/i-scraped-threads-posts-to-find-what-went-viral-research/
[met]: https://metricool.com/social-media-statistics-to-know/
[eng]: https://www.engadget.com/social-media/threads-users-still-barely-click-links-170139103.html
[smt]: https://www.socialmediatoday.com/news/threads-wants-to-improve-the-reach-of-link-posts/886390/
[tags]: https://about.fb.com/news/2025/03/new-threads-features/
[upw]: https://pmc.ncbi.nlm.nih.gov/articles/PMC11704130/
[api]: https://developers.facebook.com/documentation/threads/posts
[bsky]: https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json
