# HubSpot to Algolia Search Indexer

Syncs HubSpot CMS content into an Algolia index. One Node.js script reads your website pages, landing pages, and blog posts from the HubSpot CMS API, converts them to a flat record format, and saves them to Algolia. Run it locally, or on a schedule with the included GitHub Actions workflow.

This repo covers indexing only. It does not include a search UI or a HubSpot theme module. To add search to your site, query the index with [InstantSearch](https://www.algolia.com/doc/guides/building-search-ui/what-is-instantsearch/js/), [Autocomplete](https://www.algolia.com/doc/ui-libraries/autocomplete/introduction/what-is-autocomplete/), or your own front end.

## How it works

1. Fetches all site pages, landing pages, and blog posts, following HubSpot's pagination.
2. Maps each item to a common record and strips HTML from body content.
3. Skips drafts, scheduled content, and items that have no URL or slug.
4. Trims `body` on any record over 9,500 bytes, to stay under Algolia's record size limit.
5. Saves the records in Algolia. IDs are stable, so repeat runs update records instead of duplicating them.

The only runtime dependency is `algoliasearch` v5.

## Requirements

- Node.js 20.6 or later (the workflow uses Node.js 24)
- A HubSpot private app access token with the `content` scope
- An Algolia application and an API key with the `addObject` permission

Use a restricted Algolia key rather than your account's admin key, even though the variable is named `ALGOLIA_ADMIN_KEY`. Never expose this key in front-end code; use a search-only key there.

## Configuration

All four variables are required:

| Variable | Description |
| --- | --- |
| `ALGOLIA_APP_ID` | Your Algolia application ID |
| `ALGOLIA_ADMIN_KEY` | Algolia API key with write access to the index |
| `ALGOLIA_INDEX_NAME` | Name of the index to write to |
| `HUBSPOT_PRIVATE_APP_TOKEN` | HubSpot private app access token |

## Run locally

```bash
git clone https://github.com/bcade2448/hubspot-algolia-indexer.git
cd hubspot-algolia-indexer/modules
npm ci
cp .env.example .env
```

Replace every value in `.env` with your own, then run:

```bash
node --env-file=.env algolia-index.js
```

The script does not load `.env` by itself, so `npm run index` works only if the variables are already set in your environment. `.env` is ignored by git.

## Run on a schedule

The workflow is in `.github/workflows/algolia-index.yml`.

1. Fork or copy this repo.
2. In **Settings > Secrets and variables > Actions**, add the four variables above as repository secrets.
3. In the **Actions** tab, enable workflows if prompted. Select **Algolia Index (HubSpot)** and choose **Run workflow** to test it.
4. Uncomment the `schedule` block in the workflow file to run it every 4 hours.

To change the frequency, edit the `cron` value (times are UTC). In public repos, GitHub disables scheduled workflows after 60 days without repository activity.

## Record format

```json
{
  "objectID": "blog_post-123456789",
  "url": "https://www.example.com/blog/example-post",
  "title": "Example post",
  "content_type": "blog_post",
  "locale": "en",
  "published_at": "2026-01-15T14:00:00Z",
  "updated_at": "2026-01-20T09:30:00Z",
  "meta_description": "A short summary of the post.",
  "excerpt": "A short summary of the post.",
  "body": "Plain text of the post..."
}
```

`content_type` is `site_page`, `landing_page`, or `blog_post`. `excerpt` uses the meta description, or the first 320 characters of the body if there isn't one.

Suggested index settings, configured in Algolia:

- **Searchable attributes:** `title`, `meta_description`, `excerpt`, `body`
- **Facets:** `content_type`, `locale`

## Known limitations

- **Removed content stays in the index.** Content deleted or unpublished in HubSpot stays in Algolia until you remove it.
- **Page body text is limited.** HubSpot returns page content in nested layout and widget data, which the script does not parse. Site and landing pages are searchable mainly by title and meta description. Blog posts include body text.
- **Long posts are cut, not split.** Text past the size limit is not searchable.
- **Every run is a full sync.** All records are saved each time, which counts toward Algolia usage.

## Project structure

```
.github/workflows/algolia-index.yml   Manual or scheduled workflow
modules/algolia-index.js              Indexer
modules/.env.example                  Configuration template
modules/package.json                  Dependencies and scripts
```

## License

[MIT](LICENSE)

## Author

Built by [Brandon Cade](https://github.com/bcade2448).

This is an independent project and is not affiliated with or endorsed by HubSpot or Algolia.
