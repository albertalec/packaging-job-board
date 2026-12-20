import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalSfJobUrl,
  parseSfFeedItems,
  sfJobDedupeKey,
} from "./successfactors.ts";

describe("parseSfFeedItems", () => {
  it("reads Colgate-style RSS and sitemap items", () => {
    const xml = `<?xml version="1.0"?>
      <rss><channel>
        <item>
          <title><![CDATA[Director, Global Packaging (Piscataway, NJ, US)]]></title>
          <link>https://jobs.colgate.com/job/Piscataway-Director%2C-Global-Packaging-NJ/1459953700/</link>
          <description><![CDATA[Global Oral Care Packaging Director]]></description>
        </item>
        <item>
          <title>Sr Packaging Engineer (Piscataway, NJ, US)</title>
          <guid>https://jobs.colgate.com/job/sr-packaging-engineer/1/</guid>
          <description>Package development</description>
        </item>
      </channel></rss>`;
    const jobs = parseSfFeedItems(xml);
    assert.equal(jobs.length, 2);
    assert.equal(jobs[0]?.title, "Director, Global Packaging");
    assert.equal(jobs[0]?.location, "Piscataway, NJ, US");
    assert.match(jobs[0]?.url ?? "", /1459953700/);
    assert.equal(jobs[1]?.title, "Sr Packaging Engineer");
    assert.match(jobs[0]?.url ?? "", /utm_source=J2WRSS/);
  });

  it("treats sitemap and RSS job URLs as the same posting", () => {
    const rss =
      "https://jobs.colgate.com/job/Piscataway-Director%2C-Global-Packaging-NJ/1459953700/?feedId=null&utm_source=J2WRSS&utm_medium=rss&utm_campaign=J2W_RSS";
    const sitemap =
      "https://jobs.colgate.com/job/Piscataway-Director%2C-Global-Packaging-NJ/1459953700/";
    assert.equal(sfJobDedupeKey(rss), sfJobDedupeKey(sitemap));
    assert.equal(canonicalSfJobUrl(sitemap), rss);
  });
});

