import { algoliasearch } from 'algoliasearch';

const HUBSPOT_LIMIT = 100;
const ALGOLIA_RECORD_TARGET_BYTES = 9_500;
const PUBLISHED_STATES = new Set(['PUBLISHED', 'PUBLISHED_AB', 'PUBLISHED_AB_VARIANT']);

function requireEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

const APP_ID = requireEnv('ALGOLIA_APP_ID');
const ADMIN_KEY = requireEnv('ALGOLIA_ADMIN_KEY');
const INDEX_NAME = requireEnv('ALGOLIA_INDEX_NAME');
const HUBSPOT_TOKEN = requireEnv('HUBSPOT_PRIVATE_APP_TOKEN');

const client = algoliasearch(APP_ID, ADMIN_KEY);

async function hubspotFetch(path, params = {}) {
  const url = new URL(`https://api.hubapi.com${path}`);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  });
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${HUBSPOT_TOKEN}`,
      'Content-Type': 'application/json'
    }
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`HubSpot API ${path} failed: ${resp.status} ${resp.statusText} - ${text}`);
  }
  return resp.json();
}

async function paginate(path, params = {}, itemsKey = 'results') {
  const results = [];
  let after = undefined;
  do {
    const page = await hubspotFetch(path, { ...params, limit: HUBSPOT_LIMIT, after });
    const chunk = page[itemsKey] || page.results || [];
    results.push(...chunk);
    after = page.paging && page.paging.next && page.paging.next.after;
  } while (after);
  return results;
}

// Drafts and scheduled content must not reach a public search index.
// An item with no recognizable publish status is treated as unpublished.
function isPublished(item) {
  if (typeof item.currentlyPublished === 'boolean') return item.currentlyPublished;
  return PUBLISHED_STATES.has(item.currentState);
}

function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toRecord(item, type) {
  const id = item.id || item.contentId || item.postId || item.slug || item.name || Math.random().toString(36).slice(2);
  const url = item.url || item.absoluteUrl || item.absolute_url || item.fullUrl || item.full_url || item.slug || '';
  const title = item.htmlTitle || item.pageTitle || item.title || item.name || 'Untitled';
  const metaDesc = item.metaDescription || item.meta_desc || '';
  const lang = item.language || item.locale || '';
  const publishedAt = item.publishedAt || item.publishDate || item.createdAt || item.updatedAt || null;
  const updatedAt = item.updatedAt || item.updated || null;
  const body = stripHtml(item.html || item.htmlContent || item.postBody || item.post_body || item.body || '');
  const excerpt = metaDesc || body.slice(0, 320);

  return {
    objectID: `${type}-${id}`,
    url,
    title,
    content_type: type,
    locale: lang,
    published_at: publishedAt,
    updated_at: updatedAt,
    meta_description: metaDesc,
    excerpt,
    body
  };
}

function serializedBytes(record) {
  return Buffer.byteLength(JSON.stringify(record), 'utf8');
}

function fitRecordToAlgoliaLimit(record) {
  const originalBytes = serializedBytes(record);
  if (originalBytes <= ALGOLIA_RECORD_TARGET_BYTES) return record;

  const bodyCharacters = Array.from(record.body);
  const recordWithoutBody = { ...record, body: '' };
  if (serializedBytes(recordWithoutBody) > ALGOLIA_RECORD_TARGET_BYTES) {
    throw new Error(`Record ${record.objectID} metadata exceeds the Algolia record size limit.`);
  }

  let lowerBound = 0;
  let upperBound = bodyCharacters.length;
  while (lowerBound < upperBound) {
    const midpoint = Math.ceil((lowerBound + upperBound) / 2);
    const candidate = { ...record, body: bodyCharacters.slice(0, midpoint).join('') };
    if (serializedBytes(candidate) <= ALGOLIA_RECORD_TARGET_BYTES) {
      lowerBound = midpoint;
    } else {
      upperBound = midpoint - 1;
    }
  }

  const fittedRecord = { ...record, body: bodyCharacters.slice(0, lowerBound).join('') };
  console.warn(
    `Trimmed ${record.objectID} from ${originalBytes} to ${serializedBytes(fittedRecord)} bytes.`
  );
  return fittedRecord;
}

async function fetchSitePages() {
  return paginate('/cms/v3/pages/site-pages');
}

async function fetchLandingPages() {
  return paginate('/cms/v3/pages/landing-pages');
}

async function fetchBlogPosts() {
  return paginate('/cms/v3/blogs/posts');
}

async function run() {
  console.log('Fetching HubSpot content...');
  const [sitePages, landingPages, blogPosts] = await Promise.all([
    fetchSitePages(),
    fetchLandingPages(),
    fetchBlogPosts()
  ]);

  const total = sitePages.length + landingPages.length + blogPosts.length;
  const records = [
    ...sitePages.filter(isPublished).map((p) => toRecord(p, 'site_page')),
    ...landingPages.filter(isPublished).map((p) => toRecord(p, 'landing_page')),
    ...blogPosts.filter(isPublished).map((p) => toRecord(p, 'blog_post'))
  ].filter((r) => r.url).map(fitRecordToAlgoliaLimit);

  console.log(`Fetched ${total} items, skipped ${total - records.length} (unpublished or no URL).`);
  console.log(`Pushing ${records.length} records to Algolia index "${INDEX_NAME}"...`);
  const res = await client.saveObjects({ indexName: INDEX_NAME, objects: records });
  const batches = Array.isArray(res) ? res : [res];
  const totalObjects = batches.reduce((n, b) => n + (b.objectIDs?.length ?? 0), 0);
  console.log(`Indexed. ${totalObjects} objects saved across ${batches.length} batch(es).`);
}

run().catch((err) => {
  console.error('Indexing failed:', err.message);
  if (err.status) console.error('HTTP status:', err.status);
  const responseContent = err.stackTrace?.at(-1)?.response?.content || err.response?.content;
  if (responseContent) console.error('Response body:', responseContent);
  if (err.cause) console.error('Cause:', err.cause);
  process.exit(1);
});
