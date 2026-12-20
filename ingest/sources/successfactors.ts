import { BROWSER_HEADERS, stripHtml, toJob } from "../classify.ts";
import { companySearchTexts } from "../search.ts";
import { IngestStats, type IngestResult } from "../stats.ts";
import type { Company } from "../types.ts";

type SfJob = {
  id?: string;
  title?: string;
  location?: string;
  postedDate?: string;
  url?: string;
  description?: string;
};

function pickJobs(payload: unknown): SfJob[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  for (const key of ["jobs", "jobSearchResults", "requisitionList", "data"]) {
    const value = data[key];
    if (Array.isArray(value)) return value as SfJob[];
  }
  return [];
}

function decodeCdata(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function tag(block: string, name: string): string {
  const match = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "i"));
  return match ? decodeCdata(match[1]) : "";
}

function splitTitle(raw: string): { title: string; location: string } {
  const match = raw.match(/^(.*)\s+\(([^)]+)\)\s*$/);
  if (!match) return { title: raw, location: "" };
  return { title: match[1].trim(), location: match[2].trim() };
}

const SF_RSS_QUERY =
  "feedId=null&utm_source=J2WRSS&utm_medium=rss&utm_campaign=J2W_RSS";

/** Sitemap job links omit the RSS tracking query that existing board IDs hash. */
export function canonicalSfJobUrl(url: string): string {
  try {
    const parsed = new URL(url.replace(/&amp;/g, "&"));
    if (!parsed.search && /\/job\//i.test(parsed.pathname)) {
      parsed.search = SF_RSS_QUERY;
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

export function sfJobDedupeKey(urlOrId: string): string {
  try {
    const parsed = new URL(urlOrId.replace(/&amp;/g, "&"));
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return urlOrId;
  }
}

const SF_FEED_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (compatible; PackagingJobBoard/0.1; +https://github.com/albertalec/packaging-job-board)",
  Accept: "application/rss+xml, application/xml, text/xml, */*",
};

/** Parse SuccessFactors RSS / sitemap `<item>` blocks into jobs. */
export function parseSfFeedItems(xml: string): SfJob[] {
  const jobs: SfJob[] = [];
  const seen = new Set<string>();
  for (const item of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = item[1];
    const rawTitle = tag(block, "title");
    const rawLink = tag(block, "link") || tag(block, "guid");
    const link = rawLink ? canonicalSfJobUrl(rawLink) : "";
    const key = link ? sfJobDedupeKey(link) : rawTitle;
    if (!rawTitle || seen.has(key)) continue;
    seen.add(key);
    const { title, location } = splitTitle(rawTitle);
    jobs.push({
      id: link || title,
      title,
      location,
      url: link || undefined,
      description: tag(block, "description"),
      postedDate: tag(block, "pubDate") || undefined,
    });
  }
  return jobs;
}

async function fromRss(origin: string, query: string): Promise<SfJob[]> {
  const jobs: SfJob[] = [];
  const seen = new Set<string>();
  for (const start of [0, 20, 40, 60, 80]) {
    const url = `${origin}/services/rss/job/?locale=en_US&keywords=(${encodeURIComponent(query)})&startrow=${start}`;
    const res = await fetch(url, { headers: SF_FEED_HEADERS });
    if (!res.ok) break;
    const pageJobs = parseSfFeedItems(await res.text());
    if (!pageJobs.length) break;
    let added = 0;
    for (const job of pageJobs) {
      const key = sfJobDedupeKey(job.id || job.url || job.title || "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      jobs.push(job);
      added += 1;
    }
    // Colgate and some RMK tenants ignore startrow and repeat the first page.
    if (added === 0 || pageJobs.length < 20) break;
  }
  return jobs;
}

/**
 * Keyword RSS on RMK boards often returns a capped, poorly ranked first page
 * and ignores startrow. The public sitemap lists the full board.
 */
async function fromSitemap(origin: string): Promise<SfJob[]> {
  const res = await fetch(`${origin}/sitemap.xml`, { headers: SF_FEED_HEADERS });
  if (!res.ok) return [];
  const xml = await res.text();
  if (!/<item[\s>]/i.test(xml)) return [];
  return parseSfFeedItems(xml);
}

export async function ingestSuccessFactors(
  company: Company,
): Promise<IngestResult> {
  const origin = new URL(company.careerUrl).origin;
  const seenRaw = new Set<string>();
  let raw: SfJob[] = [];

  for (const query of companySearchTexts(company)) {
    const urls = [
      `${origin}/search-jobs/results?Keywords=${encodeURIComponent(query)}`,
      `${company.careerUrl.replace(/\/$/, "")}/search-jobs/results?Keywords=${encodeURIComponent(query)}`,
    ];
    let pageJobs: SfJob[] = [];
    for (const url of urls) {
      const res = await fetch(url, { headers: BROWSER_HEADERS });
      if (!res.ok) continue;
      const type = res.headers.get("content-type") ?? "";
      if (type.includes("json")) {
        pageJobs = pickJobs(await res.json());
        if (pageJobs.length) break;
      }
    }
    if (!pageJobs.length) pageJobs = await fromRss(origin, query);
    for (const job of pageJobs) {
      const key = sfJobDedupeKey(job.id || job.url || job.title || "");
      if (!key || seenRaw.has(key)) continue;
      seenRaw.add(key);
      raw.push(job);
    }
  }

  for (const job of await fromSitemap(origin)) {
    const key = sfJobDedupeKey(job.id || job.url || job.title || "");
    if (!key || seenRaw.has(key)) continue;
    seenRaw.add(key);
    raw.push(job);
  }

  if (!raw.length) {
    throw new Error(
      `SuccessFactors public JSON not available for ${company.name}`,
    );
  }
  const stats = new IngestStats();
  const jobs = [];
  for (const job of raw) {
    const sourceId = job.id || job.title || "";
    stats.recordScan(sourceId);
    const normalized = toJob(company, {
      sourceId,
      title: job.title ?? "",
      location: job.location ?? "",
      postedAt: job.postedDate ?? null,
      applyUrl: job.url || company.careerUrl,
      description: stripHtml(job.description ?? job.title ?? ""),
    }, stats);
    if (normalized) jobs.push(normalized);
  }
  return { jobs, stats: stats.summary() };
}
