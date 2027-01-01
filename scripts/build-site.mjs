import fs from 'node:fs/promises';
import path from 'node:path';
import { VARIANTS } from './image-card.mjs';
import { imagePublicPath, imageUrl, loadImages, sha256 } from './social-image.mjs';
import { parseFrontmatter } from './validate-cycle.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const POSTS_DIR = path.join(ROOT_DIR, 'content', 'posts');
const SNAPSHOTS_DIR = path.join(ROOT_DIR, 'data', 'snapshots');
const WORKER_AFFILIATES_OUT = path.join(ROOT_DIR, 'worker', 'src', 'affiliates.generated.json');

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineMarkdown(line) {
  let out = escapeHtml(line);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return out;
}

function renderMarkdownToHtml(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inList = false;
  let inTable = false;
  let inCode = false;
  let codeLines = [];

  function closeOpenBlocks() {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
    if (inTable) {
      html.push('</tbody></table></div>');
      inTable = false;
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      closeOpenBlocks();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (trimmed === '<!-- guide-evidence:start -->' || trimmed === '<!-- guide-evidence:end -->') continue;
    if (!trimmed) {
      closeOpenBlocks();
      continue;
    }

    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) {
        continue;
      }
      if (!inTable) {
        closeOpenBlocks();
        inTable = true;
        html.push('<div class="table-wrap"><table><thead><tr>');
        for (const cell of cells) {
          html.push(`<th>${renderInlineMarkdown(cell)}</th>`);
        }
        html.push('</tr></thead><tbody>');
      } else {
        html.push('<tr>');
        for (const cell of cells) {
          html.push(`<td>${renderInlineMarkdown(cell)}</td>`);
        }
        html.push('</tr>');
      }
      continue;
    }

    if (trimmed.startsWith('### ')) {
      closeOpenBlocks();
      html.push(`<h3>${renderInlineMarkdown(trimmed.slice(4))}</h3>`);
      continue;
    }
    if (trimmed.startsWith('## ')) {
      closeOpenBlocks();
      html.push(`<h2>${renderInlineMarkdown(trimmed.slice(3))}</h2>`);
      continue;
    }
    if (trimmed.startsWith('# ')) {
      closeOpenBlocks();
      html.push(`<h1>${renderInlineMarkdown(trimmed.slice(2))}</h1>`);
      continue;
    }
    if (trimmed.startsWith('> ')) {
      closeOpenBlocks();
      html.push(`<blockquote>${renderInlineMarkdown(trimmed.slice(2))}</blockquote>`);
      continue;
    }
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (inTable) {
        html.push('</tbody></table></div>');
        inTable = false;
      }
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${renderInlineMarkdown(trimmed.slice(2))}</li>`);
      continue;
    }

    closeOpenBlocks();
    html.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }

  closeOpenBlocks();
  return html.join('\n');
}

function renderPreviewTags({ title, description, canonicalUrl, siteConfig, type, image }) {
  const tags = [
    ['property', 'og:type', type],
    ['property', 'og:site_name', siteConfig.brandName],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:url', canonicalUrl],
    ['name', 'twitter:card', image ? 'summary_large_image' : 'summary']
  ];
  if (image) {
    tags.push(
      ['property', 'og:image', image.url],
      ['property', 'og:image:type', 'image/png'],
      ['property', 'og:image:width', image.width],
      ['property', 'og:image:height', image.height],
      ['property', 'og:image:alt', image.alt],
      ['name', 'twitter:image', image.url],
      ['name', 'twitter:image:alt', image.alt]
    );
  }
  return tags.map(([kind, name, content]) => `  <meta ${kind}="${name}" content="${escapeHtml(content)}">`).join('\n');
}

function renderLayout({ title, description, canonicalUrl, siteConfig, bodyHtml, type = 'website', image }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | ${escapeHtml(siteConfig.brandName)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
${renderPreviewTags({ title, description, canonicalUrl, siteConfig, type, image })}
  <link rel="alternate" type="application/rss+xml" title="${escapeHtml(siteConfig.brandName)}" href="${escapeHtml(siteConfig.siteBaseUrl)}/rss.xml">
  <style>
    :root { color-scheme: light dark; --bg: #0b0f17; --card: #121826; --text: #e6edf3; --muted: #93a4b8; --accent: #38bdf8; --border: #233044; }
    @media (prefers-color-scheme: light) { :root { --bg: #f8fafc; --card: #ffffff; --text: #0f172a; --muted: #475569; --accent: #0284c7; --border: #e2e8f0; } }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.65; }
    .container { max-width: 880px; margin: 0 auto; padding: 28px 20px 64px; }
    header { border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 28px; display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 12px; }
    .brand { font-size: 1.25rem; font-weight: 700; color: var(--text); text-decoration: none; }
    .tagline { color: var(--muted); font-size: 0.92rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 20px 22px; margin-bottom: 18px; }
    h1 { font-size: 1.85rem; line-height: 1.25; margin-top: 0; }
    h2 { font-size: 1.35rem; margin-top: 28px; }
    h3 { font-size: 1.1rem; margin-top: 22px; }
    a { color: var(--accent); }
    .meta { color: var(--muted); font-size: 0.88rem; margin-bottom: 14px; }
    .table-wrap { overflow-x: auto; margin: 18px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
    th, td { border: 1px solid var(--border); padding: 8px 10px; text-align: left; }
    th { background: rgba(56, 189, 248, 0.08); }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; padding: 2px 5px; border-radius: 4px; background: rgba(148, 163, 184, 0.15); }
    pre { overflow-x: auto; padding: 14px; border-radius: 8px; background: rgba(15, 23, 42, 0.7); border: 1px solid var(--border); }
    pre code { background: none; padding: 0; }
    blockquote { margin: 16px 0; padding: 10px 16px; border-left: 3px solid var(--accent); background: rgba(56, 189, 248, 0.06); }
    footer { margin-top: 48px; padding-top: 18px; border-top: 1px solid var(--border); color: var(--muted); font-size: 0.85rem; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <a class="brand" href="/">${escapeHtml(siteConfig.brandName)}</a>
      <span class="tagline">${escapeHtml(siteConfig.tagline)}</span>
    </header>
    <main>${bodyHtml}</main>
    <footer>
      <p>${escapeHtml(siteConfig.brandName)} publishes automated daily pricing snapshots and developer infrastructure benchmarks. Some outbound links may be affiliate links that support ongoing data collection at no extra cost to you.</p>
    </footer>
  </div>
</body>
</html>`;
}

async function readLatestSnapshot() {
  try {
    const files = (await fs.readdir(SNAPSHOTS_DIR))
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort();
    if (files.length === 0) {
      return null;
    }
    return JSON.parse(await fs.readFile(path.join(SNAPSHOTS_DIR, files[files.length - 1]), 'utf8'));
  } catch {
    return null;
  }
}

async function syncWorkerAffiliates() {
  const affiliatesRaw = await fs.readFile(path.join(ROOT_DIR, 'state', 'affiliates.json'), 'utf8');
  await fs.mkdir(path.dirname(WORKER_AFFILIATES_OUT), { recursive: true });
  await fs.writeFile(WORKER_AFFILIATES_OUT, affiliatesRaw, 'utf8');
}

async function main() {
  const siteConfig = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'config', 'site.json'), 'utf8'));
  await syncWorkerAffiliates();
  await fs.rm(DIST_DIR, { recursive: true, force: true });
  await fs.mkdir(path.join(DIST_DIR, 'posts'), { recursive: true });
  await fs.mkdir(POSTS_DIR, { recursive: true });

  // Published under an address that contains the hash, so a changed image never hides behind a cache.
  const images = await loadImages();
  await fs.mkdir(path.join(DIST_DIR, 'images'), { recursive: true });
  for (const [key, { files }] of Object.entries(images)) {
    for (const [variant, bytes] of Object.entries(files)) {
      await fs.writeFile(path.join(DIST_DIR, imagePublicPath(key, variant, sha256(bytes))), bytes);
    }
  }

  const postFiles = (await fs.readdir(POSTS_DIR)).filter((f) => f.endsWith('.md')).sort().reverse();
  const posts = [];

  for (const fileName of postFiles) {
    const raw = await fs.readFile(path.join(POSTS_DIR, fileName), 'utf8');
    const parsed = parseFrontmatter(raw);
    if (!parsed) {
      continue;
    }
    const slug = parsed.fields.slug || fileName.replace(/\.md$/, '');
    const post = {
      slug,
      title: parsed.fields.title || slug,
      date: parsed.fields.date || '',
      arm: parsed.fields.arm || '',
      summary: parsed.fields.summary || '',
      tags: parsed.fields.tags || '',
      bodyHtml: renderMarkdownToHtml(parsed.body)
    };
    posts.push(post);

    const postDir = path.join(DIST_DIR, 'posts', slug);
    await fs.mkdir(postDir, { recursive: true });
    const canonicalUrl = `${siteConfig.siteBaseUrl.replace(/\/$/, '')}/posts/${slug}/`;
    const cover = images[slug]?.files.cover;
    const pageHtml = renderLayout({
      type: 'article',
      image: cover && {
        url: imageUrl(siteConfig.siteBaseUrl, slug, 'cover', sha256(cover)),
        alt: images[slug].spec.alt,
        width: VARIANTS.cover.width,
        height: VARIANTS.cover.height
      },
      title: post.title,
      description: post.summary,
      canonicalUrl,
      siteConfig,
      bodyHtml: `<article class="card"><div class="meta">${escapeHtml(post.date)} &middot; Track: ${escapeHtml(post.arm)}</div><h1>${escapeHtml(post.title)}</h1>${post.bodyHtml}</article>`
    });
    await fs.writeFile(path.join(postDir, 'index.html'), pageHtml, 'utf8');
  }

  const latestSnapshot = await readLatestSnapshot();
  const cheapestRows = (latestSnapshot?.openRouter?.cheapestPaid || [])
    .slice(0, 10)
    .map(
      (m) =>
        `<tr><td><code>${escapeHtml(m.id)}</code></td><td>$${m.promptPer1M}</td><td>$${m.completionPer1M}</td><td>${m.contextLength.toLocaleString('en-US')}</td></tr>`
    )
    .join('');

  const liveTableHtml = latestSnapshot?.openRouter?.ok
    ? `<section class="card"><h2>Live Snapshot: Lowest-Cost 32k+ Context Models (${escapeHtml(latestSnapshot.date)})</h2><p class="meta">Tracked ${latestSnapshot.openRouter.totalModels} models via public pricing APIs (${latestSnapshot.diffs.newModels.length} new, ${latestSnapshot.diffs.priceChanges.length} price changes vs previous snapshot).</p><div class="table-wrap"><table><thead><tr><th>Model</th><th>Prompt / 1M</th><th>Completion / 1M</th><th>Context</th></tr></thead><tbody>${cheapestRows}</tbody></table></div></section>`
    : '';

  const postsListHtml = posts.length
    ? posts
        .map(
          (p) =>
            `<article class="card"><div class="meta">${escapeHtml(p.date)} &middot; ${escapeHtml(p.arm)}</div><h2><a href="/posts/${escapeHtml(p.slug)}/">${escapeHtml(p.title)}</a></h2><p>${escapeHtml(p.summary)}</p></article>`
        )
        .join('\n')
    : '<section class="card"><p>Autonomous benchmark reports initialize on the first daily cycle.</p></section>';

  const homeHtml = renderLayout({
    title: 'Home',
    description: siteConfig.tagline,
    canonicalUrl: `${siteConfig.siteBaseUrl.replace(/\/$/, '')}/`,
    siteConfig,
    bodyHtml: `${liveTableHtml}<section><h2>Latest Automated Reports</h2>${postsListHtml}</section>`
  });
  await fs.writeFile(path.join(DIST_DIR, 'index.html'), homeHtml, 'utf8');

  const baseUrl = siteConfig.siteBaseUrl.replace(/\/$/, '');
  const urls = [`${baseUrl}/`, ...posts.map((p) => `${baseUrl}/posts/${p.slug}/`)];
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${escapeHtml(u)}</loc></url>`)
    .join('\n')}\n</urlset>\n`;
  await fs.writeFile(path.join(DIST_DIR, 'sitemap.xml'), sitemapXml, 'utf8');

  const rssItems = posts
    .slice(0, 20)
    .map(
      (p) =>
        `  <item><title>${escapeHtml(p.title)}</title><link>${baseUrl}/posts/${escapeHtml(p.slug)}/</link><description>${escapeHtml(p.summary)}</description><pubDate>${new Date(`${p.date}T00:30:00Z`).toUTCString()}</pubDate></item>`
    )
    .join('\n');
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${escapeHtml(siteConfig.brandName)}</title><link>${baseUrl}/</link><description>${escapeHtml(siteConfig.tagline)}</description>\n${rssItems}\n</channel></rss>\n`;
  await fs.writeFile(path.join(DIST_DIR, 'rss.xml'), rssXml, 'utf8');

  await fs.writeFile(path.join(DIST_DIR, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`, 'utf8');

  console.log(JSON.stringify({ status: 'built', postsCount: posts.length, hasSnapshot: Boolean(latestSnapshot) }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
