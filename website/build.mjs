// Builds the static marketing site into ./dist: one page per language,
// with hreflang alternates, per-language structured data and a sitemap.
// Run: node website/build.mjs   (deploy the website/dist folder)
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
const SITE = "https://sofibabytracker.com";
const APP_STORE = "https://apps.apple.com/app/sofi-baby-tracker/id6758142736";
const PLAY_STORE = "https://play.google.com/store/apps/details?id=com.sofibaby.app";
const PRIVACY = "https://gist.github.com/SrdjanCoric/06b57c6484ca17a8bd98173f52f45033";
const CONTACT = "mailto:srdjan.coric1984@gmail.com";

// file: locale file name; path: URL path; hreflang: alternate code; og: Open Graph locale.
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

const STATIC_FILES = [
  "_headers", "_redirects", "robots.txt", "llms.txt", "og-image.jpg",
  "favicon.ico", "icon-48.png", "icon-192.png", "icon-512.png", "apple-touch-icon.png",
  "screenshot-dashboard.jpg", "screenshot-feeding.jpg", "screenshot-feeding.webp",
  "screenshot-sleep.jpg", "screenshot-sleep.webp", "screenshot-stats.jpg", "screenshot-stats.webp",
];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (html) => String(html).replace(/<[^>]+>/g, "");
const json = (value) => JSON.stringify(value, null, 2).replace(/</g, "\\u003c");
const url = (path) => `${SITE}${path}`;

function storeBadges(t, onDark) {
  const cls = onDark ? "store-badge store-badge--ondark" : "store-badge";
  return `<a href="${APP_STORE}" class="${cls}" aria-label="${esc(t.stores.appStoreAria)}">
            <svg class="store-badge-logo" viewBox="0 0 384 512" fill="#fff" aria-hidden="true"><path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zM262.1 104.5c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z"/></svg>
            <span class="store-badge-text">
              <small>${esc(t.stores.appStoreSmall)}</small>
              <b>${esc(t.stores.appStoreName)}</b>
            </span>
          </a>
          <a href="${PLAY_STORE}" class="${cls}" aria-label="${esc(t.stores.playAria)}">
            <svg class="store-badge-logo" viewBox="0 0 512 512" aria-hidden="true">
              <path fill="#00C3FF" d="M61 30 290 256 61 482Z"/>
              <path fill="#00D060" d="M61 30 380 199 290 256Z"/>
              <path fill="#FF3D44" d="M61 482 380 313 290 256Z"/>
              <path fill="#FFC400" d="M290 256 380 199 470 256 380 313Z"/>
            </svg>
            <span class="store-badge-text">
              <small>${esc(t.stores.playSmall)}</small>
              <b>${esc(t.stores.playName)}</b>
            </span>
          </a>`;
}

// Ko-fi links go through a Cloudflare redirect on our own domain, so clicks show up in the zone analytics.
const KOFI = "https://sofibabytracker.com/kofi";
const CUP = `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8.5 3v3M12.5 3v3"/></svg>`;
// The support page lives next to each homepage: /support, /de/support, ...
const supportPath = (l) => `${l.path}support`;
const homePath = (l) => l.path;

const langLinks = (locale, pathOf) => LOCALES.map((l) =>
  `<li><a href="${pathOf(l)}" hreflang="${l.hreflang}" lang="${l.htmlLang}"${l === locale ? ' aria-current="page"' : ""}>${esc(l.name)}</a></li>`
).join("\n          ");

const hreflangLinks = (pathOf) => LOCALES.map((l) => `<link rel="alternate" hreflang="${l.hreflang}" href="${url(pathOf(l))}">`)
  .concat(`<link rel="alternate" hreflang="x-default" href="${url(pathOf(LOCALES[0]))}">`).join("\n  ");

// home: prefix for the in-page links ("" on a homepage, the homepage path elsewhere).
// pathOf: where the logo and the language menu point for each locale.
function navHtml(t, locale, { home = "", pathOf = homePath, coffee = true } = {}) {
  return `  <nav class="nav" id="nav">
    <div class="nav-inner">
      <a href="${pathOf(locale)}" class="nav-logo">
        <span class="nav-logo-icon">&#x1F476;</span>
        <span class="nav-logo-text">Sofi Baby</span>
      </a>
      <ul class="nav-links" id="navLinks">
        <li><a href="${home}#features">${esc(t.nav.features)}</a></li>
        <li><a href="${home}#compare">${esc(t.nav.compare)}</a></li>
        <li><a href="${home}#story">${esc(t.nav.story)}</a></li>
        <li><a href="${home}#faq">${esc(t.nav.faq)}</a></li>
${coffee ? `        <li class="nav-support"><a href="${KOFI}" target="_blank" rel="noopener"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8.5 3v3M12.5 3v3"/></svg>${esc(t.nav.support)}</a></li>` : ""}
      </ul>
      <div class="nav-right">
        ${coffee ? `<a href="${KOFI}" class="nav-coffee" target="_blank" rel="noopener">${CUP}<span>${esc(t.nav.support)}</span></a>` : ""}
        <details class="lang-menu">
          <summary aria-label="${esc(t.nav.language)}">&#x1F310; ${esc(locale.file.slice(0, 2).toUpperCase())}</summary>
          <ul>
          ${langLinks(locale, pathOf)}
          </ul>
        </details>
        <a href="${home}#download" class="nav-cta">${esc(t.nav.cta)}</a>
        <button class="nav-mobile-toggle" id="navToggle" aria-label="${esc(t.nav.toggleMenu)}">
          <span></span><span></span><span></span>
        </button>
      </div>
    </div>
  </nav>`;
}

function footerHtml(t, locale, pathOf = homePath) {
  return `  <footer class="footer">
    <div class="footer-inner">
      <div class="footer-brand">
        <span>&#x1F476;</span> Sofi Baby
      </div>
      <ul class="footer-links">
        <li><a href="${APP_STORE}">App Store</a></li>
        <li><a href="${PLAY_STORE}">Google Play</a></li>
        <li><a href="${PRIVACY}" target="_blank" rel="noopener">${esc(t.footer.privacy)}</a></li>
        <li><a href="${CONTACT}">${esc(t.footer.contact)}</a></li>
      </ul>
      <ul class="footer-langs" aria-label="${esc(t.nav.language)}">
          ${langLinks(locale, pathOf)}
      </ul>
      <p class="footer-copy">${esc(t.footer.copyright)}</p>
    </div>
  </footer>`;
}

function compareRow(label, sofi, other) {
  const cell = (v) =>
    v === "check" ? `<span class="check">&#x2713;</span>` :
    v.check ? `<span class="check">&#x2713; ${esc(v.check)}</span>` :
    v.free ? `<span class="price-free">${esc(v.free)}</span>` :
    `<span class="price-paid">${v.paid === "—" ? "&mdash;" : esc(v.paid)}</span>`;
  return `<tr>
            <td>${esc(label)}</td>
            <td class="highlight">${cell(sofi)}</td>
            <td>${cell(other)}</td>
          </tr>`;
}

function render(t, locale) {
  const c = t.compare;
  const r = c.rows;
  const delays = [1, 2, 3, 4, 5, 5, 5];
  const alternates = LOCALES.map((l) => `<link rel="alternate" hreflang="${l.hreflang}" href="${url(l.path)}">`)
    .concat(`<link rel="alternate" hreflang="x-default" href="${url("/")}">`).join("\n  ");

  const appLd = {
    "@context": "https://schema.org",
    "@type": "MobileApplication",
    "@id": `${url("/")}#app`,
    name: "Sofi Baby Tracker",
    operatingSystem: "iOS 16+, watchOS, Android",
    isAccessibleForFree: true,
    inLanguage: locale.htmlLang,
    applicationCategory: "HealthApplication",
    url: url(locale.path),
    image: url("/og-image.jpg"),
    screenshot: ["dashboard", "sleep", "stats", "feeding"].map((s) => url(`/screenshot-${s}.jpg`)),
    featureList: t.meta.featureList,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    author: { "@type": "Organization", name: "Sofi Baby Tracker", url: url("/"), logo: url("/icon-512.png") },
    installUrl: [APP_STORE, PLAY_STORE],
    description: t.meta.appDescription,
  };
  // Tells Google, Bing and ChatGPT search the site's name, so results show
  // "Sofi Baby Tracker" with its logo instead of the bare domain.
  const siteLd = [
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "Sofi Baby Tracker",
      alternateName: ["Sofi Baby", "Sofi"],
      url: url("/"),
      inLanguage: LOCALES.map((l) => l.htmlLang),
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: "Sofi Baby Tracker",
      url: url("/"),
      logo: url("/icon-512.png"),
      sameAs: [APP_STORE, PLAY_STORE],
    },
  ];
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: locale.htmlLang,
    mainEntity: t.faq.items.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };

  return `<!DOCTYPE html>
<html lang="${locale.htmlLang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(t.meta.title)}</title>
  <meta name="description" content="${esc(t.meta.description)}">
  <meta name="keywords" content="${esc(t.meta.keywords)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta name="author" content="Sofi Baby Tracker">
  <meta name="theme-color" content="#FFF8F0">
  <meta name="apple-mobile-web-app-title" content="Sofi Baby">
  <meta name="application-name" content="Sofi Baby Tracker">

  <!-- iOS Safari Smart App Banner (drives App Store installs) -->
  <meta name="apple-itunes-app" content="app-id=6758142736">

  <link rel="icon" href="/favicon.ico" sizes="48x48">
  <link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">

  <!-- Open Graph -->
  <meta property="og:site_name" content="Sofi Baby Tracker">
  <meta property="og:title" content="${esc(t.meta.ogTitle)}">
  <meta property="og:description" content="${esc(t.meta.ogDescription)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${url(locale.path)}">
  <meta property="og:image" content="${url("/og-image.jpg")}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(t.meta.ogImageAlt)}">
  <meta property="og:locale" content="${locale.og}">
  ${LOCALES.filter((l) => l !== locale).map((l) => `<meta property="og:locale:alternate" content="${l.og}">`).join("\n  ")}

  <!-- Twitter Card -->
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(t.meta.twitterTitle)}">
  <meta name="twitter:description" content="${esc(t.meta.twitterDescription)}">
  <meta name="twitter:image" content="${url("/og-image.jpg")}">
  <meta name="twitter:image:alt" content="${esc(t.meta.twitterImageAlt)}">

  <!-- Canonical and language alternates -->
  <link rel="canonical" href="${url(locale.path)}">
  ${alternates}

  <link rel="preload" as="image" href="/screenshot-sleep.webp" type="image/webp" fetchpriority="high">

  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=Nunito:wght@400;500;600;700;800&display=swap" rel="stylesheet">

  <script type="application/ld+json">
${json(siteLd)}
  </script>
  <script type="application/ld+json">
${json(appLd)}
  </script>
  <script type="application/ld+json">
${json(faqLd)}
  </script>

  <style>
${readFileSync(join(root, "src/styles.css"), "utf8")}
  </style>
</head>
<body>

${navHtml(t, locale)}

  <section class="hero" id="home">
    <div class="hero-inner">
      <div class="hero-content">
        <div class="hero-badge">
          <span class="hero-badge-dot"></span>
          ${esc(t.hero.badge)}
        </div>
        <h1>${t.hero.titleHtml}</h1>
        <p class="hero-subtitle">${esc(t.hero.subtitle)}</p>
        <div class="hero-stores">
          ${storeBadges(t, false)}
        </div>
        <p class="hero-available">${esc(t.hero.available)}</p>
      </div>

      <div class="hero-phone">
        <div class="float-card float-card-1">${t.hero.cardNapHtml}</div>
        <div class="float-card float-card-2">${t.hero.cardFeedHtml}</div>
        <div class="float-card float-card-3">${t.hero.cardDiaperHtml}</div>
        <div class="phone-frame">
          <picture>
            <source srcset="/screenshot-sleep.webp" type="image/webp">
            <img src="/screenshot-sleep.jpg" width="1290" height="2796" fetchpriority="high" alt="${esc(t.hero.screenshotAlt)}">
          </picture>
        </div>
      </div>
    </div>
  </section>

  <section class="features" id="features">
    <div class="section-header fade-in">
      <p class="section-label">${esc(t.features.label)}</p>
      <h2>${esc(t.features.title)}</h2>
      <p>${esc(t.features.intro)}</p>
    </div>

    <div class="features-grid">
      ${t.features.items.map((f, i) => `<div class="feature-card feature-card--${f.variant} fade-in fade-in-delay-${delays[i] ?? 5}">
        <span class="feature-icon">${f.icon}</span>
        <h3>${esc(f.title)}</h3>
        <p>${esc(f.text)}</p>
      </div>`).join("\n\n      ")}
    </div>
  </section>

  <section class="showcase fade-in">
    <div class="showcase-inner">
      <div class="showcase-item">
        <picture>
          <source srcset="/screenshot-stats.webp" type="image/webp">
          <img src="/screenshot-stats.jpg" width="1290" height="2796" loading="lazy" decoding="async" alt="${esc(t.showcase.statsAlt)}">
        </picture>
        <p class="showcase-caption">${esc(t.showcase.statsTitle)}<span>${esc(t.showcase.statsText)}</span></p>
      </div>
      <div class="showcase-item">
        <picture>
          <source srcset="/screenshot-feeding.webp" type="image/webp">
          <img src="/screenshot-feeding.jpg" width="1290" height="2796" loading="lazy" decoding="async" alt="${esc(t.showcase.feedingAlt)}">
        </picture>
        <p class="showcase-caption">${esc(t.showcase.feedingTitle)}<span>${esc(t.showcase.feedingText)}</span></p>
      </div>
    </div>
  </section>

  <section class="comparison" id="compare">
    <div class="section-header fade-in">
      <p class="section-label">${esc(c.label)}</p>
      <h2>${esc(c.title)}</h2>
      <p>${esc(c.intro)}</p>
    </div>

    <div class="comparison-table-wrap fade-in">
      <table class="comparison-table">
        <thead>
          <tr>
            <th>${esc(c.colFeature)}</th>
            <th class="highlight">${esc(c.colSofi)}</th>
            <th>${esc(c.colOther)}</th>
          </tr>
        </thead>
        <tbody>
          ${[
            compareRow(r.price, { free: c.free }, { paid: c.freeTierPaid }),
            compareRow(r.predictions, { check: c.free }, { paid: c.paid }),
            compareRow(r.tracking, "check", "check"),
            compareRow(r.sync, "check", "check"),
            compareRow(r.growth, { check: c.free }, { paid: c.paid }),
            compareRow(r.watch, { check: c.free }, { paid: c.paid }),
            compareRow(r.widgets, { check: c.free }, { paid: c.paid }),
            compareRow(r.offline, "check", { paid: "—" }),
            compareRow(r.export, { check: c.free }, { paid: c.paid }),
          ].join("\n          ")}
        </tbody>
      </table>
    </div>
    <p class="comparison-note fade-in">${esc(c.note)}</p>
  </section>

  <section class="story" id="story">
    <div class="story-inner fade-in">
      <p class="section-label">${esc(t.story.label)}</p>
      <h2>${esc(t.story.title)}</h2>
      <div class="story-text">
        ${t.story.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n        ")}
      </div>
      <div class="story-signature">
        ${esc(t.story.signatureName)}<span>${esc(t.story.signatureRole)}</span>
      </div>
      <p class="story-support"><a href="${KOFI}" target="_blank" rel="noopener"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8.5 3v3M12.5 3v3"/></svg>${esc(t.nav.support)}</a></p>
    </div>
  </section>

  <section class="faq" id="faq">
    <div class="section-header fade-in">
      <p class="section-label">${esc(t.faq.label)}</p>
      <h2>${esc(t.faq.title)}</h2>
    </div>

    <div class="faq-list">
      ${t.faq.items.map((item, i) => `<div class="faq-item${i === 0 ? " open" : ""}">
        <button class="faq-question" aria-expanded="${i === 0}">
          ${esc(item.q)}
          <span class="faq-toggle">+</span>
        </button>
        <div class="faq-answer">
          <p>${esc(item.a)}</p>
        </div>
      </div>`).join("\n\n      ")}
    </div>
  </section>

  <section class="cta-section" id="download">
    <h2>${esc(t.cta.title)}</h2>
    <p>${esc(t.cta.text)}</p>
    <div class="cta-stores">
      ${storeBadges(t, true)}
    </div>
  </section>

${footerHtml(t, locale)}

  <script>
    const nav = document.getElementById('nav');
    window.addEventListener('scroll', () => {
      nav.classList.toggle('scrolled', window.scrollY > 40);
    }, { passive: true });

    const toggle = document.getElementById('navToggle');
    const links = document.getElementById('navLinks');
    toggle.addEventListener('click', () => {
      toggle.classList.toggle('active');
      links.classList.toggle('open');
    });
    links.querySelectorAll('a').forEach(a => {
      a.addEventListener('click', () => {
        toggle.classList.remove('active');
        links.classList.remove('open');
      });
    });

    document.querySelectorAll('.faq-question').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = btn.parentElement;
        const wasOpen = item.classList.contains('open');
        document.querySelectorAll('.faq-item').forEach(i => i.classList.remove('open'));
        document.querySelectorAll('.faq-question').forEach(b => b.setAttribute('aria-expanded', 'false'));
        if (!wasOpen) {
          item.classList.add('open');
          btn.setAttribute('aria-expanded', 'true');
        }
      });
    });

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1, rootMargin: '0px 0px -40px 0px' });
    document.querySelectorAll('.fade-in').forEach(el => observer.observe(el));
  </script>
</body>
</html>
`;
}

// A short page for people who tap "Support Sofi" in the app: the ask and the
// Ko-fi button first, the story below.
function renderSupport(t, locale) {
  const s = t.support;
  const home = locale.path;
  const button = `<a href="${KOFI}" class="support-button" target="_blank" rel="noopener">${CUP}${esc(t.nav.support)}</a>`;
  return `<!DOCTYPE html>
<html lang="${locale.htmlLang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(s.title)}</title>
  <meta name="description" content="${esc(s.description)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta name="theme-color" content="#FFF8F0">
  <meta name="application-name" content="Sofi Baby Tracker">

  <link rel="icon" href="/favicon.ico" sizes="48x48">
  <link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">

  <meta property="og:site_name" content="Sofi Baby Tracker">
  <meta property="og:title" content="${esc(s.title)}">
  <meta property="og:description" content="${esc(s.description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${url(supportPath(locale))}">
  <meta property="og:image" content="${url("/og-image.jpg")}">
  <meta property="og:locale" content="${locale.og}">
  <meta name="twitter:card" content="summary_large_image">

  <!-- Canonical and language alternates -->
  <link rel="canonical" href="${url(supportPath(locale))}">
  ${hreflangLinks(supportPath)}

  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=DM+Serif+Display:ital@0;1&family=Nunito:wght@400;500;600;700;800&display=swap" rel="stylesheet">

  <style>
${readFileSync(join(root, "src/styles.css"), "utf8")}
  </style>
</head>
<body>

${navHtml(t, locale, { home, pathOf: (l) => (l === locale ? l.path : supportPath(l)), coffee: false })}

  <main>
    <section class="support-hero">
      <div class="support-hero-inner">
        <img class="support-app-icon" src="/icon-192.png" alt="" width="72" height="72">
        <h1>${esc(s.heading)}</h1>
        <p class="support-intro">${esc(s.intro)}</p>
        ${button}
        <p class="support-note">${esc(s.note)}</p>
      </div>
    </section>

    <section class="story" id="story">
      <div class="story-inner">
        <p class="section-label">${esc(t.story.label)}</p>
        <h2>${esc(t.story.title)}</h2>
        <div class="story-text">
          ${t.story.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("\n          ")}
        </div>
        <div class="story-signature">
          ${esc(t.story.signatureName)}<span>${esc(t.story.signatureRole)}</span>
        </div>
      </div>
    </section>
  </main>

${footerHtml(t, locale, supportPath)}

  <script>
    const nav = document.getElementById('nav');
    window.addEventListener('scroll', () => {
      nav.classList.toggle('scrolled', window.scrollY > 40);
    }, { passive: true });
    const toggle = document.getElementById('navToggle');
    const links = document.getElementById('navLinks');
    toggle.addEventListener('click', () => {
      toggle.classList.toggle('active');
      links.classList.toggle('open');
    });
  </script>
</body>
</html>
`;
}

// Every locale must have exactly the English keys and list lengths.
function shape(value, prefix = "") {
  if (Array.isArray(value)) return [`${prefix}[${value.length}]`, ...value.flatMap((v, i) => shape(v, `${prefix}[${i}]`))];
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((k) => shape(value[k], prefix ? `${prefix}.${k}` : k));
  return [prefix];
}

function sitemap(lastmod, extraPaths = []) {
  const alternates = LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.hreflang}" href="${url(l.path)}"/>`)
    .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${url("/")}"/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${LOCALES.map((l) => `  <url>
    <loc>${url(l.path)}</loc>
    <lastmod>${lastmod}</lastmod>
${alternates}
  </url>`).join("\n")}
${[...ENGLISH_PAGES.filter((p) => p.path !== "/").map((p) => p.path), ...extraPaths].map((path) => `  <url>
    <loc>${url(path)}</loc>
    <lastmod>${lastmod}</lastmod>
  </url>`).join("\n")}
</urlset>
`;
}

// English pages are hand-designed HTML in ./proposal. The build gives them clean
// URLs (Cloudflare Pages serves pricing.html at /pricing), rewrites links and
// asset paths, makes them indexable and strips the draft-only markers.
const ENGLISH_PAGES = [
  { src: "index.html", out: "index.html", path: "/" },
  { src: "pricing.html", out: "pricing.html", path: "/pricing" },
  { src: "huckleberry-alternative.html", out: "compare/huckleberry-alternative.html", path: "/compare/huckleberry-alternative" },
  { src: "best-free-baby-tracker-apps.html", out: "compare/best-free-baby-tracker-apps.html", path: "/compare/best-free-baby-tracker-apps" },
  { src: "two-parents.html", out: "baby-tracker-for-two-parents.html", path: "/baby-tracker-for-two-parents" },
  { src: "sleep-predictions.html", out: "baby-sleep-predictions.html", path: "/baby-sleep-predictions" },
  { src: "reviews.html", out: "reviews.html", path: "/reviews" },
  { src: "privacy.html", out: "privacy.html", path: "/privacy" },
  { src: "support.html", out: "support.html", path: "/support", localize: supportPath },
];

function publishEnglishPage(html, page) {
  let out = html;
  for (const p of ENGLISH_PAGES) {
    out = out.split(`href="${p.src}`).join(`href="${p.path}`);
  }
  out = out
    .replace(/(["\s,])\.\.\/src\/styles\.css/g, "$1/styles.css")
    .replace(/href="proposal\.css"/g, 'href="/proposal.css"')
    .replace(/(["\s,])\.\.\//g, "$1/")
    .replace(/<meta name="robots" content="noindex">/g, '<meta name="robots" content="index, follow, max-image-preview:large">')
    .replace(/\s*<p class="proposal-flag">[\s\S]*?<\/p>/g, "")
    .replace(/\s*<div class="callout callout--draft"[\s\S]*?<\/div>/g, "");
  // Pages that exist in every language (the homepage and /support) list their
  // translations; Google ignores hreflang unless the English page links back.
  const localize = page.localize || (page.path === "/" ? homePath : null);
  if (localize) {
    const canonical = `<link rel="canonical" href="${url(page.path)}">`;
    out = out.replace(canonical, `${canonical}\n  ${hreflangLinks(localize)}`);
  }
  // The language menus in the hand-made pages carry placeholder links.
  for (const l of LOCALES) {
    out = out.split(`href="#" hreflang="${l.hreflang}"`).join(`href="${(page.localize || homePath)(l)}" hreflang="${l.hreflang}"`);
  }
  const leftovers = out.match(/TO VERIFY|TO CONFIRM|class="todo"|noindex|\.\.\/|proposal-flag/g);
  if (leftovers) throw new Error(`${page.src} still contains draft markers: ${[...new Set(leftovers)].join(", ")}`);
  if (!out.includes(`rel="canonical" href="${url(page.path)}"`)) throw new Error(`${page.src} canonical does not match ${page.path}`);
  return out;
}

function buildEnglishPages() {
  for (const page of ENGLISH_PAGES) {
    const html = readFileSync(join(root, "proposal", page.src), "utf8");
    const out = join(dist, page.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, publishEnglishPage(html, page));
  }
  copyFileSync(join(root, "src/styles.css"), join(dist, "styles.css"));
  copyFileSync(join(root, "proposal/proposal.css"), join(dist, "proposal.css"));
}

// Blog posts are Markdown files in ./blog/posts with a small front matter block
// (title, slug, description). They reuse the layout of the hand-made pages.
const BLOG_DATE = "2026-12-06";
const BLOG_ORDER = [
  "is-nara-baby-still-free",
  "best-free-nara-baby-alternatives-2027",
  "is-huckleberry-worth-paying-for",
  "best-free-baby-sleep-tracker-apps-2027",
  "baby-tracker-apps-without-subscription",
  "robin-baby-pro-free-alternative",
];

function parsePost(file) {
  const raw = readFileSync(join(root, "blog/posts", `${file}.md`), "utf8");
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`${file}.md has no front matter`);
  const meta = {};
  for (const line of match[1].split("\n")) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
  }
  for (const key of ["title", "slug", "description"]) {
    if (!meta[key]) throw new Error(`${file}.md is missing "${key}"`);
  }
  return { ...meta, body: match[2] };
}

const headingId = (text) => text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function mdInline(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) =>
      `<a href="${href}"${/^https?:/.test(href) ? ' rel="noopener"' : ""}>${label}</a>`)
    .replace(/(^|[^*\w])\*([^*]+)\*(?![*\w])/g, "$1<em>$2</em>");
}

function mdBlocks(markdown) {
  const lines = markdown.split("\n");
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = line.match(/^(#{2,3}) (.+)$/))) {
      const tag = m[1].length === 2 ? "h2" : "h3";
      html.push(`<${tag} id="${headingId(m[2])}">${mdInline(m[2])}</${tag}>`);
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

function blogLayout() {
  const html = readFileSync(join(root, "proposal", "pricing.html"), "utf8");
  const take = (from, to) => {
    const a = html.indexOf(from);
    const b = to ? html.indexOf(to, a) : html.length;
    if (a < 0 || b < 0) throw new Error(`pricing.html layout changed: missing ${from}`);
    return html.slice(a, b);
  };
  return {
    head: take("<!DOCTYPE html>", '  <script type="application/ld+json">'),
    nav: take("</head>", '  <main id="main">').replace(' aria-current="page"', ""),
    stores: take('<div class="hero-stores">', '<p class="hero-available">'),
    footer: take("  </main>"),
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
  return `${head}${jsonLd.map((d) => `  <script type="application/ld+json">\n${JSON.stringify(d, null, 2)}\n  </script>\n`).join("")}`;
}

const breadcrumbLd = (items) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], n) => ({ "@type": "ListItem", position: n + 1, name, item: url(path) })),
});

function blogPostPage(post, layout) {
  const path = post.slug;
  const [, h1, rest] = post.body.match(/^\s*# (.+)\n([\s\S]*)$/) || [];
  if (!h1) throw new Error(`${post.slug} has no "# " heading`);
  const lines = rest.split("\n");
  const storeLine = lines.findIndex((l) => l.startsWith("**Get Sofi Baby Tracker free:**"));
  if (storeLine < 0) throw new Error(`${post.slug} has no store line`);
  lines.splice(storeLine, 1);
  const body = lines.join("\n");
  // The opening paragraphs, before the first section, become the page intro.
  const firstSection = body.search(/^## /m);
  const intro = firstSection < 0 ? body : body.slice(0, firstSection);
  const sections = firstSection < 0 ? "" : body.slice(firstSection);

  const faq = [];
  const quick = sections.match(/^## Quick answers\n([\s\S]*?)(?=^## |$(?![\s\S]))/m);
  if (quick) {
    for (const m of quick[1].matchAll(/^\*\*(.+?\?)\*\* (.+)$/gm)) {
      const strip = (s) => s.replace(/\*\*|\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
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
      inLanguage: "en",
      image: url("/og-image.jpg"),
      author: { "@type": "Person", name: "Srdjan", url: url("/#story") },
      publisher: { "@type": "Organization", name: "Sofi Baby Tracker", url: url("/"), logo: { "@type": "ImageObject", url: url("/icon-512.png") } },
      about: { "@type": "MobileApplication", name: "Sofi Baby Tracker", applicationCategory: "HealthApplication", operatingSystem: "iOS, Android", offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } },
    },
    breadcrumbLd([["Home", "/"], ["Guides", "/blog/"], [h1, path]]),
  ];
  if (faq.length) jsonLd.push({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq });

  const html = `${blogHead(layout, { title: post.title, description: post.description, path, type: "article", jsonLd })}${layout.nav}  <main id="main">
    <header class="page-hero">
      <div class="container">
        <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="index.html">Home</a></li><li><a href="/blog/">Guides</a></li><li aria-current="page">${mdInline(h1)}</li></ol></nav>
        <h1>${mdInline(h1)}</h1>
        <div class="answer">${mdBlocks(intro)}</div>
      </div>
    </header>

    <section class="section">
      <div class="container--narrow prose post-body">
${mdBlocks(sections)}
      </div>
    </section>

    <section class="section section--cream" id="download">
      <div class="container--narrow" style="text-align:center">
        <h2>Get Sofi Baby Tracker free</h2>
        <p>No ads, no subscription. iPhone, Android and Apple Watch.</p>
        ${layout.stores}
      </div>
    </section>
${layout.footer}`;
  return publishEnglishPage(html, { src: `blog/posts/${post.slug}.md`, path });
}

function blogIndexPage(posts, layout) {
  const path = "/blog/";
  const title = "Baby tracker guides: free apps, pricing and switching | Sofi Baby Tracker";
  const description = "Guides for parents comparing baby tracker apps: which ones are free, what Huckleberry, Nara, Robin and Napper charge for, and how to switch without losing your history.";
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "Blog",
      name: "Sofi Baby Tracker guides",
      url: url(path),
      description,
      blogPost: posts.map((p) => ({ "@type": "BlogPosting", headline: p.title, url: url(p.slug), datePublished: BLOG_DATE })),
    },
    breadcrumbLd([["Home", "/"], ["Guides", path]]),
  ];
  const html = `${blogHead(layout, { title, description, path, type: "website", jsonLd })}${layout.nav}  <main id="main">
    <header class="page-hero">
      <div class="container">
        <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="index.html">Home</a></li><li aria-current="page">Guides</li></ol></nav>
        <h1>Baby tracker guides</h1>
        <p class="answer">Which baby tracker apps are really free, what the paid ones charge for, and how to move your history to Sofi Baby Tracker.</p>
      </div>
    </header>

    <section class="section">
      <div class="container--narrow prose post-list">
        <ul>
${posts.map((p) => `          <li><h2><a href="${p.slug}">${esc(p.title)}</a></h2><p>${esc(p.description)}</p></li>`).join("\n")}
        </ul>
        <p>For the full side-by-side table, see <a href="best-free-baby-tracker-apps.html">Best free baby tracker apps</a>.</p>
      </div>
    </section>
${layout.footer}`;
  return publishEnglishPage(html, { src: "blog index", path });
}

function loadPosts() {
  const files = readdirSync(join(root, "blog/posts")).filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/, ""));
  const unknown = files.filter((f) => !BLOG_ORDER.includes(f));
  if (unknown.length) throw new Error(`Add these posts to BLOG_ORDER: ${unknown.join(", ")}`);
  return BLOG_ORDER.map(parsePost);
}

function buildBlog(posts) {
  const layout = blogLayout();
  for (const post of posts) {
    const out = join(dist, `${post.slug.replace(/^\//, "")}.html`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, blogPostPage(post, layout));
  }
  writeFileSync(join(dist, "blog/index.html"), blogIndexPage(posts, layout));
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

function build() {
  const available = new Set(readdirSync(join(root, "src/locales")).map((f) => f.replace(/\.json$/, "")));
  const missing = LOCALES.filter((l) => !available.has(l.file)).map((l) => l.file);
  if (missing.length) throw new Error(`Missing locale files: ${missing.join(", ")}`);

  const load = (file) => JSON.parse(readFileSync(join(root, "src/locales", `${file}.json`), "utf8"));
  const english = shape(load("en")).join("\n");
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });

  for (const locale of LOCALES) {
    const t = load(locale.file);
    if (shape(t).join("\n") !== english) throw new Error(`${locale.file}.json does not match the keys of en.json`);
    const out = join(dist, locale.path, "index.html");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, render(t, locale));
    // English /support is the hand-made page in ./proposal.
    if (locale.path !== "/") writeFileSync(join(dist, `${supportPath(locale)}.html`), renderSupport(t, locale));
  }
  // The redesigned English pages replace the generated English homepage.
  buildEnglishPages();
  const posts = loadPosts();
  buildBlog(posts);
  for (const file of STATIC_FILES) copyFileSync(join(root, file), join(dist, file));
  writeFileSync(join(dist, "sitemap.xml"), sitemap(new Date().toISOString().slice(0, 10), ["/blog/", ...posts.map((p) => p.slug), ...LOCALES.filter((l) => l.path !== "/").map(supportPath)]));
  // Cloudflare Pages serves 404.html with a real 404 status. Without it, unknown
  // URLs return the homepage with 200, which search engines treat as soft 404s.
  writeFileSync(join(dist, "404.html"), notFoundPage());
  console.log(`Built ${LOCALES.length} pages into ${dist}`);
}

build();
