// Builds the static marketing site into ./dist. Every page exists in every
// language: English sources are hand-designed HTML in ./proposal and Markdown
// posts in ./blog/posts; translations sit next to them in a folder per locale
// (./proposal/de/pricing.html, ./blog/posts/de/is-nara-baby-still-free.md).
// Run: node website/build.mjs   (deploy the website/dist folder)
// Check some languages only:   node website/build.mjs --locales=de,fr --out=/tmp/site
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const SITE = "https://sofibabytracker.com";
const APP_STORE = "https://apps.apple.com/app/sofi-baby-tracker/id6758142736";

// file: translation folder name; path: URL prefix; hreflang: alternate code; og: Open Graph locale.
export const LOCALES = [
  { file: "en", path: "/", hreflang: "en", htmlLang: "en", og: "en_US", name: "English" },
  { file: "de", path: "/de/", hreflang: "de", htmlLang: "de", og: "de_DE", name: "Deutsch" },
  { file: "es", path: "/es/", hreflang: "es", htmlLang: "es", og: "es_LA", name: "Español (Latinoamérica)" },
  { file: "es-ES", path: "/es-es/", hreflang: "es-ES", htmlLang: "es-ES", og: "es_ES", name: "Español (España)" },
  { file: "fr", path: "/fr/", hreflang: "fr", htmlLang: "fr", og: "fr_FR", name: "Français" },
  { file: "it", path: "/it/", hreflang: "it", htmlLang: "it", og: "it_IT", name: "Italiano" },
  { file: "nb", path: "/nb/", hreflang: "nb", htmlLang: "nb", og: "nb_NO", name: "Norsk" },
  { file: "pt-BR", path: "/pt-br/", hreflang: "pt-BR", htmlLang: "pt-BR", og: "pt_BR", name: "Português (Brasil)" },
  { file: "pt-PT", path: "/pt-pt/", hreflang: "pt-PT", htmlLang: "pt-PT", og: "pt_PT", name: "Português (Portugal)" },
  { file: "sr", path: "/sr/", hreflang: "sr", htmlLang: "sr-Latn", og: "sr_RS", name: "Srpski" },
];
const ENGLISH = LOCALES[0];

const STATIC_FILES = [
  "_headers", "_redirects", "robots.txt", "llms.txt", "og-image.jpg",
  "favicon.ico", "icon-48.png", "icon-192.png", "icon-512.png", "apple-touch-icon.png",
  "screenshot-dashboard.jpg", "screenshot-feeding.jpg", "screenshot-feeding.webp",
  "screenshot-sleep.jpg", "screenshot-sleep.webp", "screenshot-stats.jpg", "screenshot-stats.webp", "srdjan-and-sofija.jpg",
  // IndexNow key: Bing and other IndexNow engines fetch it to confirm a URL submission is ours.
  "70a6796b1fcb7d2033448d0fccb10c1d.txt",
];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const url = (path) => `${SITE}${path}`;
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The URL of an English path in another language: /pricing -> /de/pricing, / -> /de/.
const pathIn = (locale, path) => (path === "/" ? locale.path : `${locale.path.replace(/\/$/, "")}${path}`);

const hreflangLinks = (pathOf) => LOCALES.map((l) => `<link rel="alternate" hreflang="${l.hreflang}" href="${url(pathOf(l))}">`)
  .concat(`<link rel="alternate" hreflang="x-default" href="${url(pathOf(ENGLISH))}">`).join("\n  ");

// Hand-designed pages. src: file name in ./proposal (and in each ./proposal/<locale>);
// out: output file under the language folder; path: the English URL.
const PAGES = [
  { src: "index.html", out: "index.html", path: "/" },
  { src: "pricing.html", out: "pricing.html", path: "/pricing" },
  { src: "huckleberry-alternative.html", out: "compare/huckleberry-alternative.html", path: "/compare/huckleberry-alternative" },
  { src: "best-free-baby-tracker-apps.html", out: "compare/best-free-baby-tracker-apps.html", path: "/compare/best-free-baby-tracker-apps" },
  { src: "two-parents.html", out: "baby-tracker-for-two-parents.html", path: "/baby-tracker-for-two-parents" },
  { src: "sleep-predictions.html", out: "baby-sleep-predictions.html", path: "/baby-sleep-predictions" },
  { src: "reviews.html", out: "reviews.html", path: "/reviews" },
  { src: "privacy.html", out: "privacy.html", path: "/privacy" },
  { src: "support.html", out: "support.html", path: "/support" },
];

const pageSource = (locale, src) => (locale === ENGLISH ? join(root, "proposal", src) : join(root, "proposal", locale.file, src));

// Turns a source page into the published page for one language: clean URLs,
// links that stay in the reader's language, a language menu that points to the
// same page in every language, hreflang alternates and no draft markers.
// sitePaths: every English URL on the site, so links to them can be localized.
function publishPage(html, { src, path }, locale, sitePaths) {
  const here = (l) => pathIn(l, path);
  let out = html;
  for (const p of PAGES) out = out.split(`href="${p.src}`).join(`href="${p.path}`);
  out = out
    .replace(/(["\s,])\.\.\/src\/styles\.css/g, "$1/styles.css")
    .replace(/href="proposal\.css"/g, 'href="/proposal.css"')
    .replace(/(["\s,])\.\.\//g, "$1/")
    .replace(/<meta name="robots" content="noindex">/g, '<meta name="robots" content="index, follow, max-image-preview:large">')
    .replace(/\s*<!-- PROTOTYPE ONLY:[^>]*-->/g, "")
    .replace(/\s*<p class="proposal-flag">[\s\S]*?<\/p>/g, "")
    .replace(/\s*<div class="callout callout--draft"[\s\S]*?<\/div>/g, "")
    .replace(/<html lang="[^"]*">/, `<html lang="${locale.htmlLang}">`);

  // Links and URLs to our own pages (hrefs, canonical, og:url, structured data)
  // stay in the reader's language.
  if (locale !== ENGLISH) {
    const known = [...sitePaths].sort((a, b) => b.length - a.length).map(reEscape).join("|");
    out = out.replace(new RegExp(`(href="|${reEscape(SITE)})(${known})(?=["#])`, "g"), (_, lead, p) => `${lead}${pathIn(locale, p)}`);
  }

  out = out.replace(/(<meta property="og:type" content="[^"]*">)/, `$1\n  <meta property="og:locale" content="${locale.og}">`);
  const canonical = `<link rel="canonical" href="${url(here(locale))}">`;
  out = out.replace(canonical, `${canonical}\n  ${hreflangLinks(here)}`);

  // The language menus carry placeholder links and the English label.
  const byHreflang = new Map(LOCALES.map((l) => [l.hreflang, l]));
  out = out.replace(/<a href="#" hreflang="([^"]+)" lang="([^"]+)"(?: aria-current="page")?>/g, (match, hreflang, lang) => {
    const l = byHreflang.get(hreflang);
    if (!l) throw new Error(`${src} (${locale.file}): unknown language ${hreflang} in the language menu`);
    return `<a href="${here(l)}" hreflang="${hreflang}" lang="${lang}"${l === locale ? ' aria-current="page"' : ""}>`;
  });
  out = out.replace(/(<summary[^>]*>&#x1F310; )[A-Z]{2}(<\/summary>)/g, `$1${locale.file.slice(0, 2).toUpperCase()}$2`);

  const where = `${locale.file}/${src}`;
  const leftovers = out.match(/TO VERIFY|TO CONFIRM|class="todo"|noindex|\.\.\/|proposal-flag|PROTOTYPE/g);
  if (leftovers) throw new Error(`${where} still contains draft markers: ${[...new Set(leftovers)].join(", ")}`);
  if (!out.includes(`rel="canonical" href="${url(here(locale))}"`)) throw new Error(`${where} canonical does not match ${here(locale)}`);
  if (!out.includes(`<html lang="${locale.htmlLang}">`)) throw new Error(`${where} has no <html lang> tag`);
  const stray = out.match(/href="(?!https?:|\/|#|mailto:)[^"]*\.html[^"]*"/);
  if (stray) throw new Error(`${where} links to a page the build does not know: ${stray[0]}`);
  if (locale !== ENGLISH) {
    const english = out.match(/href="\/(?!(?:de|es|es-es|fr|it|nb|pt-br|pt-pt|sr)\/)[^"]*"(?! hreflang=)/g)?.filter((h) => !/\.(css|ico|png|jpg|webp|txt|xml)"$/.test(h));
    if (english?.length) throw new Error(`${where} links to English pages: ${[...new Set(english)].join(", ")}`);
  }
  return out;
}

// Browsers keep stylesheets for hours. Without a version in the address, a
// returning visitor gets the new page with the old styles after a deploy.
const CSS_VERSION = createHash("sha1")
  .update(readFileSync(join(root, "src/styles.css")))
  .update(readFileSync(join(root, "proposal/proposal.css")))
  .digest("hex").slice(0, 8);
const versionCss = (html) => html.replace(/href="\/(styles|proposal)\.css"/g, `href="/$1.css?v=${CSS_VERSION}"`);

const writeOut = (outDir, locale, file, html) => {
  const out = join(outDir, locale.path, file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, versionCss(html));
};

function buildPages(outDir, locales, sitePaths) {
  for (const locale of locales) {
    for (const page of PAGES) {
      writeOut(outDir, locale, page.out, publishPage(readFileSync(pageSource(locale, page.src), "utf8"), page, locale, sitePaths));
    }
  }
  copyFileSync(join(root, "src/styles.css"), join(outDir, "styles.css"));
  copyFileSync(join(root, "proposal/proposal.css"), join(outDir, "proposal.css"));
}

// Blog posts are Markdown files with a small front matter block (title, slug,
// description). Translations keep the English slug; the build adds the
// language prefix. Words the build adds around a post live in ./blog/i18n.
const BLOG_DATE = "2026-12-06";
const BLOG_ORDER = [
  "is-nara-baby-still-free",
  "best-free-nara-baby-alternatives-2027",
  "is-huckleberry-worth-paying-for",
  "best-free-baby-sleep-tracker-apps-2027",
  "baby-tracker-apps-without-subscription",
  "robin-baby-pro-free-alternative",
];
const BLOG_STRINGS = ["home", "guides", "quickAnswers", "downloadTitle", "downloadText", "indexTitle", "indexDescription", "indexH1", "indexAnswer", "indexTableNote", "indexTableLink"];

const postSource = (locale, file) => (locale === ENGLISH ? join(root, "blog/posts", `${file}.md`) : join(root, "blog/posts", locale.file, `${file}.md`));

function blogStrings(locale) {
  const strings = JSON.parse(readFileSync(join(root, "blog/i18n", `${locale.file}.json`), "utf8"));
  const missing = BLOG_STRINGS.filter((k) => typeof strings[k] !== "string" || !strings[k].trim());
  if (missing.length) throw new Error(`blog/i18n/${locale.file}.json is missing ${missing.join(", ")}`);
  if (!strings.indexTableNote.includes("{link}")) throw new Error(`blog/i18n/${locale.file}.json: indexTableNote needs a {link} placeholder`);
  return strings;
}

function parsePost(locale, file, englishSlug) {
  const raw = readFileSync(postSource(locale, file), "utf8");
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`${locale.file}/${file}.md has no front matter`);
  const meta = {};
  for (const line of match[1].split("\n")) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  for (const key of ["title", "slug", "description"]) {
    if (!meta[key]) throw new Error(`${locale.file}/${file}.md is missing "${key}"`);
  }
  if (englishSlug && meta.slug !== englishSlug) throw new Error(`${locale.file}/${file}.md must keep the English slug ${englishSlug}`);
  return { ...meta, body: match[2] };
}

const headingId = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

function mdInline(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) =>
      `<a href="${href}"${/^https?:/.test(href) ? ' rel="noopener"' : ""}>${label}</a>`)
    .replace(/(^|[^*\w])\*([^*]+)\*(?![*\w])/g, "$1<em>$2</em>");
}

// idFor: the anchor id of each heading. Translations reuse the English ids so
// in-page links (#how-sofis-free-sleep-predictions-work) work in every language.
function mdBlocks(markdown, idFor = headingId) {
  const lines = markdown.split("\n");
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = line.match(/^(#{2,3}) (.+)$/))) {
      const tag = m[1].length === 2 ? "h2" : "h3";
      html.push(`<${tag} id="${idFor(m[2])}">${mdInline(m[2])}</${tag}>`);
      i++;
    } else if (line.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith("|")) rows.push(lines[i++]);
      const cells = (row) => row.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const [head, , ...body] = rows;
      html.push(`<div class="post-table"><table class="data-table"><thead><tr>${cells(head).map((c) => `<th scope="col">${mdInline(c)}</th>`).join("")}</tr></thead><tbody>${
        body.map((r) => `<tr>${cells(r).map((c, n) => n === 0 ? `<th scope="row">${mdInline(c)}</th>` : `<td>${mdInline(c)}</td>`).join("")}</tr>`).join("")
      }</tbody></table></div>`);
    } else if (/^(- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\d+\. /.test(lines[i]) : lines[i].startsWith("- "))) {
        items.push(lines[i++].replace(/^(- |\d+\. )/, ""));
      }
      const tag = ordered ? "ol" : "ul";
      html.push(`<${tag}>${items.map((it) => `<li>${mdInline(it)}</li>`).join("")}</${tag}>`);
    } else if (line.startsWith("> ")) {
      const quote = [];
      while (i < lines.length && lines[i].startsWith("> ")) quote.push(lines[i++].slice(2));
      html.push(`<div class="callout"><p>${mdInline(quote.join(" "))}</p></div>`);
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{2,3} |\||- |\d+\. |> )/.test(lines[i])) para.push(lines[i++]);
      html.push(`<p>${mdInline(para.join(" "))}</p>`);
    }
  }
  return html.join("\n");
}

// Posts reuse the head, navigation, store badges and footer of the pricing page
// in the same language.
function blogLayout(locale) {
  const html = readFileSync(pageSource(locale, "pricing.html"), "utf8");
  const take = (from, to) => {
    const a = html.indexOf(from);
    const b = to ? html.indexOf(to, a) : html.length;
    if (a < 0 || b < 0) throw new Error(`${locale.file}/pricing.html layout changed: missing ${from}`);
    return html.slice(a, b);
  };
  return {
    head: take("<!DOCTYPE html>", '  <script type="application/ld+json">'),
    nav: take("</head>", '  <main id="main">').replace(' aria-current="page"', ""),
    stores: take('<div class="hero-stores">', '<p class="hero-available">'),
    footer: take("  </main>"),
    breadcrumbLabel: html.match(/<nav class="breadcrumbs" aria-label="([^"]*)"/)?.[1] ?? "Breadcrumb",
  };
}

function blogHead(layout, { title, description, path, type, jsonLd }) {
  const setMeta = (html, attr, name, value) =>
    html.replace(new RegExp(`(<meta ${attr}="${name}" content=")[^"]*(")`), `$1${esc(value)}$2`);
  let head = layout.head
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url(path)}">`);
  head = setMeta(head, "name", "description", description);
  head = setMeta(head, "property", "og:title", title);
  head = setMeta(head, "property", "og:description", description);
  head = setMeta(head, "property", "og:url", url(path));
  head = setMeta(head, "property", "og:type", type);
  return `${head}${jsonLd.map((d) => `  <script type="application/ld+json">\n${JSON.stringify(d, null, 2).replace(/</g, "\\u003c")}\n  </script>\n`).join("")}`;
}

const breadcrumbLd = (items) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], n) => ({ "@type": "ListItem", position: n + 1, name, item: url(path) })),
});

function blogPostPage(post, layout, s, locale, englishPost) {
  const path = post.slug;
  const where = `${locale.file}${path}`;
  const [, h1, rest] = post.body.match(/^\s*# (.+)\n([\s\S]*)$/) || [];
  if (!h1) throw new Error(`${where} has no "# " heading`);
  const lines = rest.split("\n");
  const storeLine = lines.findIndex((l) => l.startsWith("**") && l.includes(APP_STORE));
  if (storeLine < 0) throw new Error(`${where} has no store line`);
  lines.splice(storeLine, 1);
  const body = lines.join("\n");
  // The opening paragraphs, before the first section, become the page intro.
  const firstSection = body.search(/^## /m);
  const introBlocks = (firstSection < 0 ? body : body.slice(0, firstSection)).split(/\n{2,}/).filter((block) => block.trim());
  // A paragraph that is all italics is the "prices checked" note. It sits under the answer box, not inside it.
  const isNote = (block) => /^\*[^*].*\*$/s.test(block.trim());
  const intro = introBlocks.filter((block) => !isNote(block)).join("\n\n");
  const notes = introBlocks.filter(isNote).map((block) => `\n        <p class="updated">${mdInline(block.trim().slice(1, -1))}</p>`).join("");
  const sections = firstSection < 0 ? "" : body.slice(firstSection);
  const headings = (md) => [...md.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]);
  const englishIds = headings(englishPost.body).map(headingId);
  if (englishIds.length !== headings(post.body).length) throw new Error(`${where} has a different number of headings than the English post`);
  let heading = 0;
  const idFor = () => englishIds[heading++];

  const faq = [];
  const quick = sections.match(new RegExp(`^## ${reEscape(s.quickAnswers)}\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m"));
  if (!quick && /^\*\*[^*]+\?\*\* /m.test(sections)) {
    throw new Error(`${where}: the FAQ heading must be "## ${s.quickAnswers}" (blog/i18n/${locale.file}.json quickAnswers)`);
  }
  if (quick) {
    for (const m of quick[1].matchAll(/^\*\*(.+?\?)\*\* (.+)$/gm)) {
      const strip = (t) => t.replace(/\*\*|\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
      faq.push({ "@type": "Question", name: strip(m[1]), acceptedAnswer: { "@type": "Answer", text: strip(m[2]) } });
    }
  }
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: h1,
      description: post.description,
      url: url(path),
      mainEntityOfPage: url(path),
      datePublished: BLOG_DATE,
      dateModified: BLOG_DATE,
      inLanguage: locale.htmlLang,
      image: url("/og-image.jpg"),
      author: { "@type": "Person", name: "Srdjan", url: url("/#story") },
      publisher: { "@type": "Organization", name: "Sofi Baby Tracker", url: url("/"), logo: { "@type": "ImageObject", url: url("/icon-512.png") } },
      about: { "@type": "MobileApplication", name: "Sofi Baby Tracker", applicationCategory: "HealthApplication", operatingSystem: "iOS, Android", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } },
    },
    breadcrumbLd([[s.home, "/"], [s.guides, "/blog/"], [h1, path]]),
  ];
  if (faq.length) jsonLd.push({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq });

  const html = `${blogHead(layout, { title: post.title, description: post.description, path, type: "article", jsonLd })}${layout.nav}  <main id="main">
    <header class="page-hero">
      <div class="container">
        <nav class="breadcrumbs" aria-label="${esc(layout.breadcrumbLabel)}"><ol><li><a href="index.html">${esc(s.home)}</a></li><li><a href="/blog/">${esc(s.guides)}</a></li><li aria-current="page">${mdInline(h1)}</li></ol></nav>
        <h1>${mdInline(h1)}</h1>
        <div class="answer">${mdBlocks(intro, idFor)}</div>${notes}
      </div>
    </header>

    <section class="section">
      <div class="container--narrow prose post-body">
${mdBlocks(sections, idFor)}
      </div>
    </section>

    <section class="section section--cream" id="download">
      <div class="container--narrow" style="text-align:center">
        <h2>${esc(s.downloadTitle)}</h2>
        <p>${esc(s.downloadText)}</p>
        ${layout.stores}
      </div>
    </section>
${layout.footer}`;
  return html;
}

function blogIndexPage(posts, layout, s) {
  const path = "/blog/";
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Blog",
      name: s.indexH1,
      url: url(path),
      description: s.indexDescription,
      blogPost: posts.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: url(p.slug), datePublished: BLOG_DATE })),
    },
    breadcrumbLd([[s.home, "/"], [s.guides, path]]),
  ];
  const tableNote = esc(s.indexTableNote).replace("{link}", `<a href="best-free-baby-tracker-apps.html">${esc(s.indexTableLink)}</a>`);
  return `${blogHead(layout, { title: s.indexTitle, description: s.indexDescription, path, type: "website", jsonLd })}${layout.nav}  <main id="main">
    <header class="page-hero">
      <div class="container">
        <nav class="breadcrumbs" aria-label="${esc(layout.breadcrumbLabel)}"><ol><li><a href="index.html">${esc(s.home)}</a></li><li aria-current="page">${esc(s.guides)}</li></ol></nav>
        <h1>${esc(s.indexH1)}</h1>
        <p class="answer">${esc(s.indexAnswer)}</p>
      </div>
    </header>

    <section class="section">
      <div class="container--narrow prose post-list">
        <ul>
${posts.map((p) => `          <li><h2><a href="${p.slug}">${esc(p.title)}</a></h2><p>${esc(p.description)}</p></li>`).join("\n")}
        </ul>
        <p>${tableNote}</p>
      </div>
    </section>
${layout.footer}`;
}

function checkBlogFiles() {
  const files = readdirSync(join(root, "blog/posts")).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  const unknown = files.filter((f) => !BLOG_ORDER.includes(f));
  if (unknown.length) throw new Error(`Add these posts to BLOG_ORDER: ${unknown.join(", ")}`);
}

function buildBlog(outDir, locales, englishPosts, sitePaths) {
  for (const locale of locales) {
    const layout = blogLayout(locale);
    const s = blogStrings(locale);
    const posts = locale === ENGLISH ? englishPosts : BLOG_ORDER.map((f, n) => parsePost(locale, f, englishPosts[n].slug));
    posts.forEach((post, n) => {
      const page = { src: `blog${post.slug}.md`, path: post.slug };
      writeOut(outDir, locale, `${post.slug.replace(/^\//, "")}.html`, publishPage(blogPostPage(post, layout, s, locale, englishPosts[n]), page, locale, sitePaths));
    });
    writeOut(outDir, locale, "blog/index.html", publishPage(blogIndexPage(posts, layout, s), { src: "blog/index", path: "/blog/" }, locale, sitePaths));
  }
}

function sitemap(lastmod, paths) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${paths.flatMap((path) => {
    const alternates = LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.hreflang}" href="${url(pathIn(l, path))}"/>`)
      .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${url(path)}"/>`).join("\n");
    return LOCALES.map((l) => `  <url>
    <loc>${url(pathIn(l, path))}</loc>
    <lastmod>${lastmod}</lastmod>
${alternates}
  </url>`);
  }).join("\n")}
</urlset>
`;
}

function notFoundPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex">
  <title>Page not found — Sofi Baby Tracker</title>
  <link rel="icon" href="/favicon.ico" sizes="48x48">
  <style>
    body { font-family: system-ui, sans-serif; background: #FFF8F0; color: #2D2A26;
      display: grid; place-items: center; min-height: 100vh; margin: 0; text-align: center; padding: 24px; }
    a { color: #5A7A4E; font-weight: 700; }
    ul { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: center; }
  </style>
</head>
<body>
  <main>
    <h1>Page not found</h1>
    <p><a href="/">Go to Sofi Baby Tracker</a></p>
    <ul>
      ${LOCALES.map((l) => `<li><a href="${l.path}" hreflang="${l.hreflang}" lang="${l.htmlLang}">${esc(l.name)}</a></li>`).join("\n      ")}
    </ul>
  </main>
</body>
</html>
`;
}

function build({ outDir, only }) {
  const locales = only ? LOCALES.filter((l) => l === ENGLISH || only.includes(l.file)) : LOCALES;
  if (only) {
    const unknown = only.filter((f) => !LOCALES.some((l) => l.file === f));
    if (unknown.length) throw new Error(`Unknown locales: ${unknown.join(", ")}`);
  }
  const missing = locales.flatMap((l) => [
    ...PAGES.map((p) => pageSource(l, p.src)),
    ...BLOG_ORDER.map((f) => postSource(l, f)),
    join(root, "blog/i18n", `${l.file}.json`),
  ]).filter((f) => !existsSync(f)).map((f) => f.slice(root.length + 1));
  if (missing.length) throw new Error(`Missing translations:\n  ${missing.join("\n  ")}`);

  checkBlogFiles();
  const englishPosts = BLOG_ORDER.map((f) => parsePost(ENGLISH, f));
  const sitePaths = [...PAGES.map((p) => p.path), "/blog/", ...englishPosts.map((p) => p.slug)];

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  buildPages(outDir, locales, sitePaths);
  buildBlog(outDir, locales, englishPosts, sitePaths);
  for (const file of STATIC_FILES) copyFileSync(join(root, file), join(outDir, file));
  if (!only) writeFileSync(join(outDir, "sitemap.xml"), sitemap(new Date().toISOString().slice(0, 10), sitePaths));
  // Cloudflare Pages serves 404.html with a real 404 status. Without it, unknown
  // URLs return the homepage with 200, which search engines treat as soft 404s.
  writeFileSync(join(outDir, "404.html"), versionCss(notFoundPage()));
  console.log(`Built ${sitePaths.length} pages in ${locales.length} languages into ${outDir}`);
}

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
build({ outDir: arg("out") || join(root, "dist"), only: arg("locales")?.split(",").filter(Boolean) });
