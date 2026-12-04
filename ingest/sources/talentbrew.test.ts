import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSearchHits } from "./talentbrew.ts";

describe("ingestTalentBrew parsing", () => {
  it("parses classic TalentBrew search hits with nested h2 titles", () => {
    const searchHtml = `
      <section data-total-pages="3">
        <a href="/job/minnesota/disaster-recovery-resiliency-analyst/34088/99721857344" data-job-id="99721857344">
          <h2>Disaster Recovery Resiliency Analyst</h2>
        </a>
      </section>`;
    const hits = parseSearchHits(searchHtml);
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.jobId, "99721857344");
    assert.match(hits[0]?.title ?? "", /Disaster Recovery/i);
    assert.equal(
      hits[0]?.path,
      "/job/minnesota/disaster-recovery-resiliency-analyst/34088/99721857344",
    );
  });

  it("parses Ford-style TalentBrew hits with /en/job paths and anchor titles", () => {
    const searchHtml = `
      <h2 class="search-results-list__job-title">
        <a class="search-results-list__job-link" href="/en/job/louisville/mp-and-l-packaging-engineer-lap/48560/102303971280" data-job-id="102303971280" id="job-102303971280">MP&amp;L Packaging Engineer  (LAP)</a>
      </h2>
      <h2 class="search-results-list__job-title">
        <a class="search-results-list__job-link" href="/en/job/dearborn/manufacturing-engineer-package-attach-reflow-soldering/48560/102859004400" data-job-id="102859004400">Manufacturing Engineer-Package Attach/ Reflow Soldering</a>
      </h2>`;
    const hits = parseSearchHits(searchHtml);
    assert.equal(hits.length, 2);
    assert.equal(hits[0]?.jobId, "102303971280");
    assert.equal(hits[0]?.title, "MP&L Packaging Engineer  (LAP)");
    assert.match(hits[0]?.path ?? "", /^\/en\/job\/louisville\//);
  });

  it("parses job posting JSON-LD", () => {
    const jobHtml = `<script type="application/ld+json">{"@type":"JobPosting","title":"Disaster Recovery Resiliency Analyst","description":"<p>Disaster Recovery plan management</p>","datePosted":"2026-8-25","jobLocation":{"address":{"addressLocality":"Eden Prairie","addressRegion":"MN","addressCountry":"US"}}}</script>`;
    const ldMatch = jobHtml.match(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    );
    assert.ok(ldMatch);
    const posting = JSON.parse(ldMatch[1]) as {
      title?: string;
      description?: string;
    };
    assert.match(posting.title ?? "", /Disaster Recovery Resiliency Analyst/i);
    assert.match(posting.description ?? "", /Disaster Recovery plan management/i);
  });
});
