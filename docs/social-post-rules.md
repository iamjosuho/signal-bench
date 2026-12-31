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
**Images are associated with higher engagement rates on Threads. Nobody has shown that an image causes more reach.** Every post here carries one because the owner decided to try it, not because the data proves it works. Read on 2026-12-31, all ○ unless marked:

- **Engagement rate**: Threads video had a median of 5.55%, images 4.55%, text 2.79%. Data study ✓, [Buffer][fmt]. It covers 2025 and gives no sample size for Threads.
- **Views, conflicting**: Metricool reports about twice the impressions for media, while text gets more interactions per view ([Metricool][met]). BlackTwist's monthly reports for 2026 show a higher engagement rate for media in all seven months, but more views in only two. In September, media had 512 views and 3.59% (2,110 posts), text 5,181 views and 2.91% (33,463 posts) ([BlackTwist][bt]).
- **Same writer compared**: posts with any media got 1.98x the likes (interval 1.38 to 4.61). For a single image it was 1.32x with an interval of 0.71 to 1.79, which includes no effect ([Promptslove][ps]).
- **Official**: we found no statement by Meta, Adam Mosseri or Connor Hayes that images get more reach.
- **Not found**: any Threads data on charts or price cards, or on an image combined with a link.
- **Bluesky**: Buffer's median was 4 interactions for images and 3 for text and links ([Buffer][fmt]).

An image post also loses the link preview card on both platforms: Threads allows `link_attachment` only on text posts, and a Bluesky post holds either images or a link card. The address stays in the text. On Bluesky it stays clickable. For Threads image posts the docs do not say, so look at the first one.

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
- No image, or an image that fails the checks under **The image** below.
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

### The image
Code draws every image from the day's snapshot: no AI image, no stock photo, no logo of another company. The spec in `content/images/` names the card, the models and at most a headline and a note. Prices and hours cannot be typed in: a note may not contain a figure, and figures in a headline are checked against the snapshot.

**Layer A** refuses the post when:
- the PNG is missing, or is not byte for byte what the generator draws from the snapshot. That covers every price, model name and hour on it;
- it breaks a limit: Threads 8 MB, at least 320 px wide, at most 10:1 ([docs][api]); Bluesky 2 MB ([schema][bskyimg]);
- the alt text is missing, differs from the generated one, leaves out a figure from the image, or is longer than 1,000 characters on Threads ([docs][alt]) or 2,000 on Bluesky (the app's own limit);
- text leaves the card, overlaps, has less contrast than 4.5:1, or would be under about 9 px on a 390 px wide phone. The contrast value is the WCAG AA minimum. The text size is our choice.

**Layer B**: a new agent looks at the picture itself, in full size and phone size, next to the post text. `accuracy` and `honesty` must be 2: bars start at zero, nothing is exaggerated, and a list price is called a list price. `message`, `phone`, `design`, `fit` and `alt` are scored, and the pass mark is **8 of 10, with no 0**. That number is our choice. An image review belongs to one image, one alt text and one post text, and has its own limit of three attempts. It is stored apart from the text review, so adding an image does not make a text review invalid.

**DEV.to cover**: a new article needs one too, with its own review. DEV.to has no field for a cover's alt text, and it may crop the image, so the text stays in the middle band. DEV.to calls 1000 x 420 the best size ([editor guide][devto]); ours is 1200 x 630 because the same file is the link preview of the site.

**At publishing**, Threads and DEV.to fetch the image from our site. The publisher first downloads it from there and compares the bytes. If it is unreachable or different, nothing is posted on that channel. There is no fallback to a post without an image.

A correction reply has no image. It is a short reply to an existing post.

### Live price check
Right before each post, the publisher runs the price rules again on live OpenRouter prices, for the text and for the image. If they moved or cannot be read, it does not post.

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
[bt]: https://blacktwist.app/report/september-2026
[alt]: https://developers.facebook.com/documentation/threads/posts/accessibility
[bskyimg]: https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/embed/images.json
[devto]: https://dev.to/p/editor_guide
[bsky]: https://github.com/bluesky-social/atproto/blob/main/packages/api/lexicons/app/bsky/feed/post.json
