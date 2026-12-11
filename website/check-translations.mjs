// Checks that translated pages and posts keep the structure of the English
// originals: the same tags, attributes and link targets in the same order, the
// same Markdown blocks. Text, and the attributes that hold text, may differ.
// Run: node website/check-translations.mjs de [fr ...]   (no arguments: all languages)
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const LOCALES = ["de", "es", "es-ES", "fr", "it", "nb", "pt-BR", "pt-PT", "sr"];
const TEXT_ATTRIBUTES = new Set(["alt", "aria-label", "title", "content", "placeholder", "data-label", "data-less"]);

// Tags with their attributes; text attributes keep only their name.
function tags(html) {
  const body = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "<script ld>");
  return [...body.matchAll(/<[^!>][^>]*>/g)].map(([tag]) =>
    tag.replace(/\s([a-zA-Z-:]+)="([^"]*)"/g, (_, name, value) => (TEXT_ATTRIBUTES.has(name) ? ` ${name}` : name === "href" && value.startsWith("mailto:") ? ` href="${value.split("?")[0]}"` : ` ${name}="${value}"`)).replace(/\s+/g, " "));
}

// The structured data must stay valid JSON with the same shape.
function ldShapes(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(([, text]) => {
    const shape = (v) => (Array.isArray(v) ? v.map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).map((k) => [k, shape(v[k])])) : typeof v);
    return JSON.stringify(shape(JSON.parse(text)));
  });
}

function markdownShape(md) {
  const [, front = "", body = ""] = md.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) || [];
  const lines = body.split("\n");
  return {
    frontKeys: front.split("\n").map((l) => l.split(":")[0]).join(","),
    slug: front.match(/^slug:\s*(.*)$/m)?.[1],
    blocks: lines.map((l) => (/^#{1,3} /.test(l) ? l.match(/^#+/)[0] : /^- /.test(l) ? "-" : /^\d+\. /.test(l) ? "1." : /^\|/.test(l) ? `|${l.split("|").length}` : /^> /.test(l) ? ">" : null)).filter(Boolean).join(" "),
    links: [...body.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).join(" "),
    faq: (body.match(/^\*\*[^*]+\?\*\* /gm) || []).length,
  };
}

const problems = [];
const compare = (label, a, b) => {
  if (a === b) return;
  problems.push(`${label}\n    English:     ${String(a).slice(0, 300)}\n    Translation: ${String(b).slice(0, 300)}`);
};

for (const locale of process.argv.slice(2).length ? process.argv.slice(2) : LOCALES) {
  if (!LOCALES.includes(locale)) throw new Error(`Unknown locale ${locale}`);
  for (const file of readdirSync(join(root, "proposal")).filter((f) => f.endsWith(".html"))) {
    const target = join(root, "proposal", locale, file);
    if (!existsSync(target)) { problems.push(`${locale}/${file}: missing`); continue; }
    const en = readFileSync(join(root, "proposal", file), "utf8");
    const tr = readFileSync(target, "utf8");
    const [a, b] = [tags(en), tags(tr)];
    const n = a.findIndex((t, i) => t !== b[i]);
    if (n >= 0 || a.length !== b.length) {
      const i = n >= 0 ? n : Math.min(a.length, b.length);
      compare(`${locale}/${file}: tag ${i + 1} differs (English has ${a.length} tags, translation ${b.length})`, a[i], b[i]);
    }
    try {
      compare(`${locale}/${file}: structured data shape`, ldShapes(en).join("\n"), ldShapes(tr).join("\n"));
    } catch (e) {
      problems.push(`${locale}/${file}: structured data is not valid JSON (${e.message})`);
    }
    if (/<title>([^<]*)<\/title>/.exec(en)?.[1] === /<title>([^<]*)<\/title>/.exec(tr)?.[1]) problems.push(`${locale}/${file}: <title> is not translated`);
  }
  for (const file of readdirSync(join(root, "blog/posts")).filter((f) => f.endsWith(".md"))) {
    const target = join(root, "blog/posts", locale, file);
    if (!existsSync(target)) { problems.push(`${locale}/${file}: missing`); continue; }
    const en = markdownShape(readFileSync(join(root, "blog/posts", file), "utf8"));
    const tr = markdownShape(readFileSync(target, "utf8"));
    for (const key of Object.keys(en)) compare(`${locale}/${file}: ${key}`, en[key], tr[key]);
  }
  const strings = join(root, "blog/i18n", `${locale}.json`);
  if (!existsSync(strings)) problems.push(`blog/i18n/${locale}.json: missing`);
  else {
    const en = JSON.parse(readFileSync(join(root, "blog/i18n/en.json"), "utf8"));
    const tr = JSON.parse(readFileSync(strings, "utf8"));
    compare(`blog/i18n/${locale}.json: keys`, Object.keys(en).sort().join(","), Object.keys(tr).sort().join(","));
    if (!String(tr.indexTableNote).includes("{link}")) problems.push(`blog/i18n/${locale}.json: indexTableNote lost {link}`);
  }
}

if (problems.length) {
  console.error(`${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log("Translations match the English structure.");
