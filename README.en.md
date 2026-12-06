<p align="center">
  <b>Robotics news, curated hot topics and a daily robotics briefing.</b><br>
  For robotics researchers, builders and people entering the field, with public updates from companies, labs, products and industry media in one readable stream.
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://robohot.news/">Live site</a> ·
  <a href="https://robohot.news/daily">Daily briefing</a> ·
  <a href="https://robohot.news/hot">Trending</a> ·
  <a href="https://robohot.news/agent">Agent, RSS and API</a> ·
  <a href="docs/deploy.md">Self-host</a>
</p>

<br>

**RoboHot is a Chinese-language robotics news site for people who work in robotics.** It turns public updates from companies, products, papers and industry media into curated stories, grouped events and a daily robotics briefing. The source code and robotics industry configuration are on GitHub.

[Visit RoboHot](https://robohot.news/) · [GitHub repository](https://github.com/jasonsunai/robohot) · [Daily briefing](https://robohot.news/daily) · [Trending](https://robohot.news/hot) · [Agent, RSS and API](https://robohot.news/agent)

## Overview

RoboHot brings public information scattered across robotics companies, research institutions and industry media into a structured reading experience that can be revisited, shared and subscribed to. Curation, event grouping and trend views help researchers and product teams decide which products, models, papers and partnerships are worth following.

The live site offers curated stories, trending events, topics, search and daily, weekly and monthly reports. Reports about the same event are grouped together. RSS, a REST API and MCP expose the same public reading layer to agents and other software.

The open-source code is based on the AIHOT framework and includes a robotics industry configuration and public source setup. The live site can be read directly; a self-hosted instance needs its own database, model, sources and deployment environment. The source code, README and deployment guide are in the [GitHub repository](https://github.com/jasonsunai/robohot).

## Key points

- **What it is.** A robotics news curation, event tracking and daily briefing site.
- **Who it is for.** Robotics researchers, product teams and people entering the field who want less information noise.
- **How to read it.** Start with the live site's curated stories and daily report, then use trending events and topics to follow a story or research direction.
- **How to connect.** Subscribe over RSS or use MCP and the REST API to bring the feed into agents, scripts and other applications.
- **How to self-host.** The repository contains the robotics configuration and deployment source. A new instance starts from an empty database and seeds robotics sources; production data is not included.

## Why RoboHot

Robotics information is spread across company sites, lab publications, GitHub projects, industry media and social updates. The same announcement is often repeated and reframed by several sources.

Watching everything creates noise; watching only a few companies misses important work. RoboHot joins collection, editorial selection, event grouping and daily publishing into one pipeline, and gives selected items a Chinese headline, summary and reason for inclusion.

The pipeline comes from the [AIHOT open-source framework](https://github.com/KKKKhazix/AIHOT). RoboHot adds robotics categories, topics, company names and terminology, along with prompts for collecting, selecting and writing robotics content, plus web and agent access.

## Features

### Curated robotics news

Stories can be browsed by first-party, models, products, industry, papers, tutorials and opinion. Each item shows its source, time, score, summary and reason for selection, with a link to the original. Reports about the same event are grouped into one story.

The source framework supports RSS, web lists, JSON APIs, X, WeChat official accounts and external ingestion. The repository includes source configuration for each input type and adapters for selected company sites, lab publication pages and GitHub releases. Collection and model calls must be explicitly enabled by the operator.

### Trending events

The trending page ranks events discussed by multiple public sources over the past 48 hours. It shows heat, trend, participants, reporting sources and a 24-hour curve. Each event has its own page with a timeline, recent updates, an AI overview and related events.

Trending shows the distribution of public reporting around grouped events. It does not prove that a claim is true or that a technology is mature.

### Daily, weekly and monthly reports

The daily report is published at 08:00 Beijing time with the day's top stories, highlights, categories and an archive. Weekly and monthly reports compile the daily editions for a longer review. Reports keep source links and support copying a share summary.

### Topics, search and bilingual reading

Topics cover companies and products, technology directions and content types, with search, filters and historical event archives. The Chinese site and the optional `/en` edition share the same public-content rules; an English page is not filled with Chinese copy while its translation is pending.

### RSS, REST API and MCP

The live site provides anonymous, read-only RSS, REST API and MCP access. MCP lets compatible clients query recent stories, search results and reports. For long-running sync, consumers can take a curated snapshot and then fetch additions, changes and withdrawals.

### Mobile and desktop reading

The desktop layout uses a left navigation and a multi-column report layout. On phones the navigation moves into a tab bar while the curated feed stays a centered single column. Long reports keep scannable headings, categories and a table of contents.

## Using RoboHot

### Read robotics news

Open the [live site](https://robohot.news/), browse the curated feed and categories, follow grouped reports on the trending page, or read the daily report. For regular updates, copy the RSS address for the curated feed or a report into an RSS reader.

### Connect the feed to an agent

Choose MCP, RSS or the REST API from the [Agent page](https://robohot.news/agent). The public access listed there is anonymous and read-only, with no registration or API key.

After connecting MCP, an agent can call `robohot_get_latest` to read the important stories from the past 24 hours and return RoboHot links. A self-hosted instance also publishes its own connection details at `/agent`.

### Self-host a robotics news site

The public repository is [github.com/jasonsunai/robohot](https://github.com/jasonsunai/robohot). Its default `main` branch contains the deployable source and robotics configuration. It builds on AIHOT's collection, selection, grouping and publishing framework; a new instance starts from an empty database and seeds robotics sources on first start.

You need Docker Compose, PostgreSQL and Node.js 24.22.1 or newer. From the repository root:

```bash
git clone https://github.com/jasonsunai/robohot.git robohot
cd robohot
node scripts/init-env.ts
docker compose up -d --build
```

Open `http://localhost:3000`; the admin is at `/admin`. Review the sample sources in the admin, replace them with the robotics companies and research groups you follow, then configure an OpenAI-compatible model and set `COLLECT_ENABLED=true` and `MODEL_CALLS_ENABLED=true`. Set `ENGLISH_PUBLIC_ENABLED=true` if you want the English edition. Only open these safety switches when you are ready to enable collection, model calls or English publishing.

The deployment guide recommends at least 2 CPU cores and 4 GB of memory, and suggests npm and Docker mirrors plus a working outbound proxy for mainland China. Before a public launch, set your own domain, contact channel and site rules, check each source's terms, and follow the existing cache and withdrawal policy. The code is under the MIT License; the AIHOT name and logo are not included, and third-party source content remains with its respective rights holders.

## Boundaries

RoboHot is an aggregation of summaries and a reading index. Model-written summaries help with screening, but technical details should be checked against the original release, paper or announcement. Trending reflects public reporting, not a judgement that a technology is mature.

Collection and model calls on a self-hosted instance must be configured and enabled by the operator. Once enabled, they can incur model and collection costs. Paid requests are bounded per minute, hour and day. Start with a small source set and review collection, summaries and classification before expanding.

Three areas remain under validation: whether more company and research sources can flow through the same pipeline reliably, whether event grouping and long-term topic tracking stay accurate, and whether the web, RSS, API, MCP and English outputs always follow the same publication and withdrawal rules. Keeping collection and writing observable and calibratable lets readers retain their own judgement.

## Customize

Open this repository with a coding agent and say:

```text
Please read AGENTS.md and docs/customize.md, and turn this site into a news site for the "XX" field.
What I care about: ... (the sources you want to watch, what matters and what doesn't).
When you're done, run npm run typecheck, npm test and node scripts/smoke.ts, and tell me which decisions are still mine to make.
```

Most changes live in [`site/`](site/) and [`industry/`](industry/); the application code usually stays as it is.

| Path | What to change |
|---|---|
| `site/site.ts` | Site name, field terms, publishing times, home page copy, about page, item and report wording, public interface categories |
| `industry/taxonomy.ts`, `industry/topics.json` | Categories, tags and topics |
| `industry/sources.json` | Sources imported on first start |
| `industry/prompts/` | Selection standards and writing requirements. **Your field's know-how goes here** |
| `industry/selection.ts` | Selection thresholds |
| `site/models.ts` | Which model each step uses by default |
| `site/brand/`, `site/pages/`, `site/public/`, `site/changelog.json` | Brand assets, policies, root files such as `robots.txt`, and the changelog |
| `modules/` | Site-specific features that do not belong in the shared framework |

## Documentation

The detailed documents are in Chinese.

| Document | Contents |
|---|---|
| [Customization](docs/customize.md) | Site name, categories, topics, sources, prompts, thresholds, models and brand |
| [Sources](docs/sources.md) | The six source types, tiers and full text, fetch frequency, archives and external ingestion |
| [Selection and calibration](docs/selection.md) | How an item becomes a selection and enters a report, and how to calibrate with your own samples |
| [Event grouping](docs/grouping.md) | How relations between events are judged and evaluated |
| [Overview evaluation](docs/story-digest-evaluation.md) | Comparing event overview prompts on the same events |
| [Deployment](docs/deploy.md) | Docker, domains, HTTPS, updates, backups and non-Docker setups |
| [Architecture](docs/architecture.md) | Processes, invariants, directories, modules, migrations, public outputs and tests |

Stack: Node.js 24 · TypeScript · React Router (SSR) · Fastify · PostgreSQL · pg-boss · Tailwind CSS · Docker Compose.

## Contributing

Open a [GitHub Issue](https://github.com/jasonsunai/robohot/issues) for deployment questions, feature requests or content corrections. Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code; report security vulnerabilities through [SECURITY.md](SECURITY.md).

## License

The code is under the [MIT License](LICENSE). The AIHOT name and logo are not covered by the license, and third-party source content remains with its respective rights holders. Fonts have their own licenses; see [NOTICE](NOTICE).

## References

- [RoboHot live site](https://robohot.news/)
- [RoboHot GitHub repository](https://github.com/jasonsunai/robohot)
- [Deployment guide](docs/deploy.md)
- [AIHOT open-source framework](https://github.com/KKKKhazix/AIHOT)
