// Fetches openly licensed (CC0) trivia datasets from Wikidata SPARQL and caches them under
// scripts/data/wikidata/{pop,classic}/ for build-time question generation.
// Usage: npx tsx scripts/fetch-wikidata.ts [--refresh] [--only=pop|classic|<dataset>]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UA = 'SportsQuizGameBuilder/1.0 (https://github.com/605tokenpodcast-ctrl/Sports-Quiz-Game)';
const BASE_DIR = join(process.cwd(), 'scripts', 'data', 'wikidata');

const args = process.argv.slice(2);
const REFRESH = args.includes('--refresh');
const ONLY = args.find((a) => a.startsWith('--only='))?.slice(7);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function parseTsv(tsv: string): Record<string, string>[] {
  const lines = tsv.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split('\t').map((h) => h.replace(/^\?/, '').trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split('\t');
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      let v = (cols[j] ?? '').trim();
      if (v.startsWith('"')) {
        const end = v.lastIndexOf('"');
        if (end > 0) v = v.slice(1, end).replace(/\\"/g, '"');
      } else if (v.startsWith('<http://www.wikidata.org/entity/')) {
        v = v.slice('<http://www.wikidata.org/entity/'.length, -1);
      }
      obj[headers[j]] = v;
    }
    rows.push(obj);
  }
  return rows;
}

async function runSparql(query: string, label: string): Promise<Record<string, string>[]> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 50000);
      const res = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: {
          'User-Agent': UA,
          'Accept': 'text/tab-separated-values',
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        },
        body: 'query=' + encodeURIComponent(query),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const text = await res.text();
        return parseTsv(text);
      }
      console.warn(`  [warn] ${label} HTTP ${res.status} (attempt ${attempt}/3)`);
      if (res.status === 429 || res.status >= 500) {
        await sleep(3000 * attempt);
        continue;
      }
      return [];
    } catch (err: any) {
      console.warn(`  [warn] ${label} error: ${err?.message ?? err} (attempt ${attempt}/3)`);
      if (attempt < 3) await sleep(3000 * attempt);
      else return [];
    }
  }
  return [];
}

interface QuerySpec {
  mode: 'pop' | 'classic';
  name: string;
  keyFields?: string[];
  queries: { tag: string; sparql: string }[];
}

function slBands(bands: [number, number | null, number][], fn: (filter: string, limit: number) => string) {
  return bands.map(([lo, hi, lim]) => ({
    tag: hi ? `sl_${lo}_${hi}` : `sl_${lo}plus`,
    sparql: fn(hi ? `?sl >= ${lo} && ?sl < ${hi}` : `?sl >= ${lo}`, lim),
  }));
}

const SPECS: QuerySpec[] = [
  // ==================== POP CULTURE ====================
  {
    mode: 'pop',
    name: 'films',
    keyFields: ['item', 'dirLabel'],
    queries: slBands(
      [[55, null, 8000], [32, 55, 10000], [20, 32, 12000], [13, 20, 12000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?dirLabel ?sl WHERE {
          ?item wdt:P31 wd:Q11424; wdt:P577 ?date; wdt:P57 ?dir; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?dir rdfs:label ?dirLabel. FILTER(LANG(?dirLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'tv_net',
    keyFields: ['item', 'netLabel'],
    queries: slBands(
      [[40, null, 5000], [20, 40, 8000], [10, 20, 10000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?netLabel ?sl WHERE {
          ?item wdt:P31 wd:Q5398426; wdt:P580 ?date; wdt:P449 ?net; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?net rdfs:label ?netLabel. FILTER(LANG(?netLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'tv_creator',
    keyFields: ['item', 'creatorLabel'],
    queries: slBands(
      [[25, null, 6000], [10, 25, 8000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?creatorLabel ?sl WHERE {
          ?item wdt:P31 wd:Q5398426; wdt:P580 ?date; wdt:P170 ?cr; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?cr rdfs:label ?creatorLabel. FILTER(LANG(?creatorLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'albums',
    keyFields: ['item', 'artLabel'],
    queries: slBands(
      [[30, null, 8000], [16, 30, 10000], [9, 16, 12000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?artLabel ?sl WHERE {
          ?item wdt:P31 wd:Q482994; wdt:P577 ?date; wdt:P175 ?art; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?art rdfs:label ?artLabel. FILTER(LANG(?artLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'songs',
    keyFields: ['item', 'artLabel'],
    queries: slBands(
      [[30, null, 8000], [15, 30, 10000], [8, 15, 12000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?artLabel ?sl WHERE {
          ?item wdt:P31 wd:Q134556; wdt:P577 ?date; wdt:P175 ?art; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?art rdfs:label ?artLabel. FILTER(LANG(?artLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'games',
    keyFields: ['item', 'devLabel'],
    queries: slBands(
      [[35, null, 8000], [18, 35, 10000], [10, 18, 12000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?devLabel ?sl WHERE {
          ?item wdt:P31 wd:Q7889; wdt:P577 ?date; wdt:P178 ?dev; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?dev rdfs:label ?devLabel. FILTER(LANG(?devLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'bands',
    keyFields: ['item', 'origLabel'],
    queries: slBands(
      [[35, null, 5000], [15, 35, 8000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?origLabel ?date ?sl WHERE {
          ?item wdt:P31 wd:Q215380; wdt:P740 ?orig; wdt:P571 ?date; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?orig rdfs:label ?origLabel. FILTER(LANG(?origLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'celebs',
    keyFields: ['item', '_tag'],
    queries: [
      ...slBands(
        [[60, null, 5000], [25, 60, 6000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?birthName ?sl WHERE {
            VALUES ?occ { wd:Q33999 wd:Q10800557 wd:Q177220 wd:Q2252262 }
            ?item wdt:P31 wd:Q5; wdt:P106 ?occ; wdt:P1477 ?birthName; wikibase:sitelinks ?sl.
            FILTER(${f})
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          } LIMIT ${lim}`
      ),
      ...slBands(
        [[70, null, 6000], [45, 70, 6000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?bpLabel ?dob ?sl WHERE {
            VALUES ?occ { wd:Q33999 wd:Q10800557 wd:Q177220 wd:Q2526255 }
            ?item wdt:P31 wd:Q5; wdt:P106 ?occ; wdt:P19 ?bp; wdt:P569 ?dob; wikibase:sitelinks ?sl.
            FILTER(${f})
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?bp rdfs:label ?bpLabel. FILTER(LANG(?bpLabel) = "en")
          } LIMIT ${lim}`
      ),
    ],
  },
  {
    mode: 'pop',
    name: 'fandom',
    keyFields: ['item', 'workLabel', 'authLabel'],
    queries: [
      ...slBands(
        [[25, null, 5000], [10, 25, 6000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?workLabel ?sl WHERE {
            VALUES ?type { wd:Q15632617 wd:Q15773317 wd:Q1114461 wd:Q95074 }
            ?item wdt:P31 ?type; wdt:P1441 ?work; wikibase:sitelinks ?sl.
            FILTER(${f})
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?work rdfs:label ?workLabel. FILTER(LANG(?workLabel) = "en")
          } LIMIT ${lim}`
      ),
      {
        tag: 'comics_manga',
        sparql: `
          SELECT ?item ?itemLabel ?authLabel ?sl WHERE {
            VALUES ?type { wd:Q21198342 wd:Q1004 wd:Q8274 }
            ?item wdt:P31 ?type; wdt:P50 ?a; wikibase:sitelinks ?sl.
            FILTER(?sl >= 10)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?a rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },
  {
    mode: 'pop',
    name: 'brands_tech',
    keyFields: ['item', 'founderLabel', 'hqLabel'],
    queries: [
      {
        tag: 'founders',
        sparql: `
          SELECT ?item ?itemLabel ?founderLabel ?date ?sl WHERE {
            VALUES ?type { wd:Q4830453 wd:Q783794 wd:Q35127 }
            ?item wdt:P31 ?type; wdt:P112 ?f; wdt:P571 ?date; wikibase:sitelinks ?sl.
            FILTER(?sl >= 20)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?f rdfs:label ?founderLabel. FILTER(LANG(?founderLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'hq',
        sparql: `
          SELECT ?item ?itemLabel ?hqLabel ?date ?sl WHERE {
            VALUES ?type { wd:Q4830453 wd:Q783794 }
            ?item wdt:P31 ?type; wdt:P159 ?hq; wdt:P571 ?date; wikibase:sitelinks ?sl.
            FILTER(?sl >= 25)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?hq rdfs:label ?hqLabel. FILTER(LANG(?hqLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },
  {
    mode: 'pop',
    name: 'awards',
    keyFields: ['item', 'awardLabel'],
    queries: [
      {
        tag: 'oscars_grammys',
        sparql: `
          SELECT ?item ?itemLabel ?awardLabel ?pt ?sl WHERE {
            VALUES ?award { wd:Q102427 wd:Q103360 wd:Q103916 wd:Q103618 wd:Q106291 wd:Q106301 wd:Q1324407 wd:Q904528 wd:Q1027904 wd:Q843219 }
            ?item p:P166 ?stmt.
            ?stmt ps:P166 ?award; pq:P585 ?pt.
            ?item wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?award rdfs:label ?awardLabel. FILTER(LANG(?awardLabel) = "en")
          } LIMIT 5000`,
      },
    ],
  },

  // ==================== CLASSIC ====================
  {
    mode: 'classic',
    name: 'geography',
    keyFields: ['item', 'capLabel', 'countryLabel', '_tag'],
    queries: [
      {
        tag: 'countries',
        sparql: `
          SELECT ?item ?itemLabel ?capLabel ?contLabel ?sl WHERE {
            ?item wdt:P31 wd:Q6256; wdt:P36 ?cap; wdt:P30 ?cont; wikibase:sitelinks ?sl.
            FILTER(?sl >= 30)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?cap rdfs:label ?capLabel. FILTER(LANG(?capLabel) = "en")
            ?cont rdfs:label ?contLabel. FILTER(LANG(?contLabel) = "en")
          } LIMIT 600`,
      },
      ...slBands(
        [[50, null, 6000], [28, 50, 8000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?countryLabel ?sl WHERE {
            ?item wdt:P31 wd:Q515; wdt:P17 ?country; wdt:P1082 ?pop; wikibase:sitelinks ?sl.
            FILTER(${f} && ?pop >= 100000)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?country rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT ${lim}`
      ),
      {
        tag: 'big_cities',
        sparql: `
          SELECT ?item ?itemLabel ?countryLabel ?sl WHERE {
            ?item wdt:P31 wd:Q1549591; wdt:P17 ?country; wikibase:sitelinks ?sl.
            FILTER(?sl >= 22)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?country rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'rivers',
        sparql: `
          SELECT ?item ?itemLabel ?countryLabel ?sl WHERE {
            ?item wdt:P31 wd:Q4022; wdt:P17 ?country; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?country rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'mountains_lakes_islands',
        sparql: `
          SELECT ?item ?itemLabel ?typeLabel ?countryLabel ?sl WHERE {
            VALUES ?t { wd:Q8502 wd:Q23397 wd:Q23442 wd:Q8514 wd:Q8072 }
            ?item wdt:P31 ?t; wdt:P17 ?country; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?t rdfs:label ?typeLabel. FILTER(LANG(?typeLabel) = "en")
            ?country rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 10000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'literature',
    keyFields: ['item', 'authLabel'],
    queries: [
      ...slBands(
        [[30, null, 8000], [15, 30, 10000], [8, 15, 12000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?date ?authLabel ?sl WHERE {
            ?item wdt:P31 wd:Q7725634; wdt:P50 ?auth; wdt:P577 ?date; wikibase:sitelinks ?sl.
            FILTER(${f})
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?auth rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT ${lim}`
      ),
      {
        tag: 'plays_poems',
        sparql: `
          SELECT ?item ?itemLabel ?authLabel ?sl WHERE {
            VALUES ?t { wd:Q25379 wd:Q5185279 wd:Q8261 }
            ?item wdt:P31 ?t; wdt:P50 ?auth; wikibase:sitelinks ?sl.
            FILTER(?sl >= 10)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?auth rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'arts',
    keyFields: ['item', 'crLabel', 'compLabel', 'movLabel'],
    queries: [
      ...slBands(
        [[25, null, 6000], [10, 25, 8000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?crLabel ?date ?sl WHERE {
            ?item wdt:P31 wd:Q3305213; wdt:P170 ?cr; wdt:P571 ?date; wikibase:sitelinks ?sl.
            FILTER(${f})
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?cr rdfs:label ?crLabel. FILTER(LANG(?crLabel) = "en")
          } LIMIT ${lim}`
      ),
      {
        tag: 'sculptures',
        sparql: `
          SELECT ?item ?itemLabel ?crLabel ?sl WHERE {
            ?item wdt:P31 wd:Q860861; wdt:P170 ?cr; wikibase:sitelinks ?sl.
            FILTER(?sl >= 10)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?cr rdfs:label ?crLabel. FILTER(LANG(?crLabel) = "en")
          } LIMIT 5000`,
      },
      {
        tag: 'classical_music',
        sparql: `
          SELECT ?item ?itemLabel ?compLabel ?typeLabel ?sl WHERE {
            VALUES ?t { wd:Q1344 wd:Q9734 wd:Q207628 wd:Q189201 }
            ?item wdt:P31 ?t; wdt:P86 ?comp; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?comp rdfs:label ?compLabel. FILTER(LANG(?compLabel) = "en")
            ?t rdfs:label ?typeLabel. FILTER(LANG(?typeLabel) = "en")
          } LIMIT 10000`,
      },
      {
        tag: 'artists_movement',
        sparql: `
          SELECT ?item ?itemLabel ?movLabel ?countryLabel ?sl WHERE {
            VALUES ?occ { wd:Q1028181 wd:Q36834 wd:Q1281618 }
            ?item wdt:P31 wd:Q5; wdt:P106 ?occ; wdt:P135 ?m; wdt:P27 ?cit; wikibase:sitelinks ?sl.
            FILTER(?sl >= 20)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?m rdfs:label ?movLabel. FILTER(LANG(?movLabel) = "en")
            ?cit rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'science',
    keyFields: ['item', 'awardLabel', 'parentLabel', 'occLabel'],
    queries: [
      {
        tag: 'elements',
        sparql: `
          SELECT ?item ?itemLabel ?sym ?num ?sl WHERE {
            ?item wdt:P31 wd:Q11344; wdt:P246 ?sym; wdt:P1086 ?num; wikibase:sitelinks ?sl.
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          } LIMIT 150`,
      },
      {
        tag: 'nobel',
        sparql: `
          SELECT ?item ?itemLabel ?awardLabel ?pt ?sl WHERE {
            VALUES ?award { wd:Q38104 wd:Q44585 wd:Q80061 wd:Q37922 wd:Q35637 wd:Q47170 }
            ?item p:P166 ?stmt.
            ?stmt ps:P166 ?award; pq:P585 ?pt.
            ?item wikibase:sitelinks ?sl.
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?award rdfs:label ?awardLabel. FILTER(LANG(?awardLabel) = "en")
          } LIMIT 3000`,
      },
      {
        tag: 'moons',
        sparql: `
          SELECT ?item ?itemLabel ?parentLabel ?date ?sl WHERE {
            ?item wdt:P31 wd:Q2537; wdt:P397 ?p; wdt:P575 ?date; wikibase:sitelinks ?sl.
            FILTER(?sl >= 12)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?p rdfs:label ?parentLabel. FILTER(LANG(?parentLabel) = "en")
          } LIMIT 500`,
      },
      {
        tag: 'scientists',
        sparql: `
          SELECT ?item ?itemLabel ?occLabel ?countryLabel ?dob ?sl WHERE {
            VALUES ?occ { wd:Q169470 wd:Q593644 wd:Q170790 wd:Q205375 wd:Q864503 wd:Q11063 }
            ?item wdt:P31 wd:Q5; wdt:P106 ?occ; wdt:P27 ?cit; wdt:P569 ?dob; wikibase:sitelinks ?sl.
            FILTER(?sl >= 30)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?occ rdfs:label ?occLabel. FILTER(LANG(?occLabel) = "en")
            ?cit rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 10000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'history',
    keyFields: ['item', 'conflictLabel', 'stateLabel', 'occLabel'],
    queries: [
      {
        tag: 'battles',
        sparql: `
          SELECT ?item ?itemLabel ?date ?conflictLabel ?sl WHERE {
            ?item wdt:P31 wd:Q178561; wdt:P585 ?date; wdt:P361 ?p; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?p rdfs:label ?conflictLabel. FILTER(LANG(?conflictLabel) = "en")
          } LIMIT 10000`,
      },
      {
        tag: 'us_states',
        sparql: `
          SELECT ?item ?itemLabel ?capLabel ?date ?sl WHERE {
            ?item wdt:P31 wd:Q35657; wdt:P36 ?cap; wdt:P571 ?date; wikibase:sitelinks ?sl.
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?cap rdfs:label ?capLabel. FILTER(LANG(?capLabel) = "en")
          } LIMIT 100`,
      },
      {
        tag: 'us_parks_landmarks',
        sparql: `
          SELECT ?item ?itemLabel ?stateLabel ?sl WHERE {
            VALUES ?t { wd:Q34918903 wd:Q15243209 wd:Q570116 }
            ?item wdt:P31 ?t; wdt:P17 wd:Q30; wdt:P131 ?st; wikibase:sitelinks ?sl.
            ?st wdt:P31 wd:Q35657.
            FILTER(?sl >= 10)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?st rdfs:label ?stateLabel. FILTER(LANG(?stateLabel) = "en")
          } LIMIT 6000`,
      },
      {
        tag: 'monarchs_philosophers',
        sparql: `
          SELECT ?item ?itemLabel ?occLabel ?countryLabel ?dob ?sl WHERE {
            VALUES ?occ { wd:Q116 wd:Q11900058 wd:Q4964182 }
            ?item wdt:P31 wd:Q5; wdt:P106 ?occ; wdt:P27 ?cit; wdt:P569 ?dob; wikibase:sitelinks ?sl.
            FILTER(?sl >= 35)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?occ rdfs:label ?occLabel. FILTER(LANG(?occLabel) = "en")
            ?cit rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'nature',
    keyFields: ['item', 'taxonName', 'partLabel'],
    queries: [
      {
        tag: 'species',
        sparql: `
          SELECT ?item ?itemLabel ?taxonName ?sl WHERE {
            ?item wdt:P31 wd:Q16521; wdt:P225 ?taxonName; wdt:P105 wd:Q7432; wikibase:sitelinks ?sl.
            FILTER(?sl >= 38)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          } LIMIT 10000`,
      },
      {
        tag: 'anatomy_dinosaurs',
        sparql: `
          SELECT ?item ?itemLabel ?typeLabel ?partLabel ?sl WHERE {
            VALUES ?t { wd:Q712378 wd:Q265868 wd:Q7365 }
            ?item wdt:P31 ?t; wdt:P361 ?p; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?t rdfs:label ?typeLabel. FILTER(LANG(?typeLabel) = "en")
            ?p rdfs:label ?partLabel. FILTER(LANG(?partLabel) = "en")
          } LIMIT 5000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'culture_misc',
    keyFields: ['item', 'countryLabel', 'typeLabel', 'famLabel'],
    queries: [
      {
        tag: 'dishes_drinks',
        sparql: `
          SELECT ?item ?itemLabel ?countryLabel ?typeLabel ?sl WHERE {
            VALUES ?t { wd:Q746549 wd:Q10943 wd:Q154 wd:Q2095 }
            ?item wdt:P31 ?t; wdt:P495 ?co; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?co rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
            ?t rdfs:label ?typeLabel. FILTER(LANG(?typeLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'mythology',
        sparql: `
          SELECT ?item ?itemLabel ?typeLabel ?sl WHERE {
            VALUES ?t { wd:Q22989102 wd:Q11688446 wd:Q16513881 wd:Q1470705 wd:Q22988604 }
            ?item wdt:P31 ?t; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?t rdfs:label ?typeLabel. FILTER(LANG(?typeLabel) = "en")
          } LIMIT 5000`,
      },
      {
        tag: 'universities_museums',
        sparql: `
          SELECT ?item ?itemLabel ?countryLabel ?typeLabel ?sl WHERE {
            VALUES ?t { wd:Q3918 wd:Q33506 wd:Q4989906 }
            ?item wdt:P31 ?t; wdt:P17 ?co; wikibase:sitelinks ?sl.
            FILTER(?sl >= 25)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?co rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
            ?t rdfs:label ?typeLabel. FILTER(LANG(?typeLabel) = "en")
          } LIMIT 10000`,
      },
      {
        tag: 'languages',
        sparql: `
          SELECT ?item ?itemLabel ?famLabel ?sl WHERE {
            ?item wdt:P31 wd:Q34770; wdt:P279 ?f; wikibase:sitelinks ?sl.
            FILTER(?sl >= 30)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?f rdfs:label ?famLabel. FILTER(LANG(?famLabel) = "en")
          } LIMIT 5000`,
      },
    ],
  },
  // ==================== EXTRA POP ====================
  {
    mode: 'pop',
    name: 'films_extra',
    keyFields: ['item', 'dirLabel'],
    queries: slBands(
      [[8, 13, 15000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?dirLabel ?sl WHERE {
          ?item wdt:P31 wd:Q11424; wdt:P577 ?date; wdt:P57 ?dir; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?dir rdfs:label ?dirLabel. FILTER(LANG(?dirLabel) = "en")
        } LIMIT ${lim}`
    ),
  },
  {
    mode: 'pop',
    name: 'games_pub',
    keyFields: ['item', 'pubLabel'],
    queries: slBands(
      [[25, null, 6000], [10, 25, 10000]],
      (f, lim) => `
        SELECT ?item ?itemLabel ?date ?pubLabel ?sl WHERE {
          ?item wdt:P31 wd:Q7889; wdt:P577 ?date; wdt:P123 ?pub; wikibase:sitelinks ?sl.
          FILTER(${f})
          ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          ?pub rdfs:label ?pubLabel. FILTER(LANG(?pubLabel) = "en")
        } LIMIT ${lim}`
    ),
  },

  // ==================== EXTRA CLASSIC ====================
  {
    mode: 'classic',
    name: 'geography_extra',
    keyFields: ['item', 'countryLabel', '_tag'],
    queries: [
      ...slBands(
        [[18, 28, 10000], [12, 18, 10000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?countryLabel ?sl WHERE {
            ?item wdt:P31 wd:Q515; wdt:P17 ?country; wdt:P1082 ?pop; wikibase:sitelinks ?sl.
            FILTER(${f} && ?pop >= 50000)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?country rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT ${lim}`
      ),
      {
        tag: 'us_cities',
        sparql: `
          SELECT ?item ?itemLabel ?stateLabel ?sl WHERE {
            ?item wdt:P31 wd:Q1093829; wdt:P17 wd:Q30; wdt:P131 ?st; wikibase:sitelinks ?sl.
            ?st wdt:P31 wd:Q35657.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?st rdfs:label ?stateLabel. FILTER(LANG(?stateLabel) = "en")
          } LIMIT 6000`,
      },
      {
        tag: 'currencies',
        sparql: `
          SELECT ?item ?itemLabel ?currLabel ?sl WHERE {
            ?item wdt:P31 wd:Q6256; wdt:P38 ?curr; wikibase:sitelinks ?sl.
            FILTER(?sl >= 30)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?curr rdfs:label ?currLabel. FILTER(LANG(?currLabel) = "en")
          } LIMIT 400`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'literature_extra',
    keyFields: ['item', 'authLabel', '_tag'],
    queries: [
      {
        tag: 'plays',
        sparql: `
          SELECT ?item ?itemLabel ?authLabel ?sl WHERE {
            ?item wdt:P31 wd:Q25379; wdt:P50 ?auth; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?auth rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'poems',
        sparql: `
          SELECT ?item ?itemLabel ?authLabel ?sl WHERE {
            ?item wdt:P31 wd:Q5185279; wdt:P50 ?auth; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?auth rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT 6000`,
      },
      {
        tag: 'novels_q8261',
        sparql: `
          SELECT ?item ?itemLabel ?authLabel ?sl WHERE {
            ?item wdt:P31 wd:Q8261; wdt:P50 ?auth; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?auth rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'short_stories',
        sparql: `
          SELECT ?item ?itemLabel ?authLabel ?sl WHERE {
            ?item wdt:P31 wd:Q49084; wdt:P50 ?auth; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?auth rdfs:label ?authLabel. FILTER(LANG(?authLabel) = "en")
          } LIMIT 6000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'arts_extra',
    keyFields: ['item', 'compLabel', 'archLabel', '_tag'],
    queries: [
      {
        tag: 'operas',
        sparql: `
          SELECT ?item ?itemLabel ?compLabel ?sl WHERE {
            ?item wdt:P31 wd:Q1344; wdt:P86 ?comp; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?comp rdfs:label ?compLabel. FILTER(LANG(?compLabel) = "en")
          } LIMIT 6000`,
      },
      {
        tag: 'symphonies',
        sparql: `
          SELECT ?item ?itemLabel ?compLabel ?sl WHERE {
            ?item wdt:P31 wd:Q9734; wdt:P86 ?comp; wikibase:sitelinks ?sl.
            FILTER(?sl >= 6)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?comp rdfs:label ?compLabel. FILTER(LANG(?compLabel) = "en")
          } LIMIT 5000`,
      },
      {
        tag: 'paintings_nodate',
        sparql: `
          SELECT ?item ?itemLabel ?crLabel ?sl WHERE {
            ?item wdt:P31 wd:Q3305213; wdt:P170 ?cr; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8 && ?sl < 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?cr rdfs:label ?crLabel. FILTER(LANG(?crLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'buildings_architects',
        sparql: `
          SELECT ?item ?itemLabel ?archLabel ?countryLabel ?sl WHERE {
            ?item wdt:P84 ?arch; wdt:P17 ?co; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?arch rdfs:label ?archLabel. FILTER(LANG(?archLabel) = "en")
            ?co rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'history_extra',
    keyFields: ['item', 'conflictLabel', 'countryLabel', '_tag'],
    queries: [
      {
        tag: 'battles_more',
        sparql: `
          SELECT ?item ?itemLabel ?date ?conflictLabel ?sl WHERE {
            ?item wdt:P31 wd:Q178561; wdt:P585 ?date; wdt:P361 ?p; wikibase:sitelinks ?sl.
            FILTER(?sl >= 8 && ?sl < 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?p rdfs:label ?conflictLabel. FILTER(LANG(?conflictLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'wars',
        sparql: `
          SELECT ?item ?itemLabel ?date ?sl WHERE {
            ?item wdt:P31 wd:Q198; wdt:P580 ?date; wikibase:sitelinks ?sl.
            FILTER(?sl >= 12)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          } LIMIT 5000`,
      },
      {
        tag: 'treaties',
        sparql: `
          SELECT ?item ?itemLabel ?date ?sl WHERE {
            ?item wdt:P31 wd:Q131569; wdt:P585 ?date; wikibase:sitelinks ?sl.
            FILTER(?sl >= 10)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          } LIMIT 4000`,
      },
      {
        tag: 'us_presidents',
        sparql: `
          SELECT ?item ?itemLabel ?dob ?bpLabel ?sl WHERE {
            ?item wdt:P39 wd:Q11696; wdt:P569 ?dob; wdt:P19 ?bp; wikibase:sitelinks ?sl.
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?bp rdfs:label ?bpLabel. FILTER(LANG(?bpLabel) = "en")
          } LIMIT 100`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'nature_extra',
    keyFields: ['item', 'taxonName', '_tag'],
    queries: [
      ...slBands(
        [[60, null, 6000], [35, 60, 8000], [22, 35, 8000]],
        (f, lim) => `
          SELECT ?item ?itemLabel ?taxonName ?sl WHERE {
            ?item wdt:P105 wd:Q7432; wdt:P225 ?taxonName; wikibase:sitelinks ?sl.
            FILTER(${f})
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
          } LIMIT ${lim}`
      ),
    ],
  },
  {
    mode: 'classic',
    name: 'science_extra',
    keyFields: ['item', 'discLabel', 'countryLabel', '_tag'],
    queries: [
      {
        tag: 'spacecraft',
        sparql: `
          SELECT ?item ?itemLabel ?date ?opLabel ?sl WHERE {
            VALUES ?t { wd:Q40218 wd:Q26529 wd:Q2133344 }
            ?item wdt:P31 ?t; wdt:P619 ?date; wdt:P137 ?op; wikibase:sitelinks ?sl.
            FILTER(?sl >= 10)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?op rdfs:label ?opLabel. FILTER(LANG(?opLabel) = "en")
          } LIMIT 5000`,
      },
      {
        tag: 'scientists_more',
        sparql: `
          SELECT ?item ?itemLabel ?occLabel ?countryLabel ?dob ?sl WHERE {
            VALUES ?occ { wd:Q169470 wd:Q593644 wd:Q170790 wd:Q205375 wd:Q864503 wd:Q11063 }
            ?item wdt:P31 wd:Q5; wdt:P106 ?occ; wdt:P27 ?cit; wdt:P569 ?dob; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15 && ?sl < 30)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?occ rdfs:label ?occLabel. FILTER(LANG(?occLabel) = "en")
            ?cit rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 10000`,
      },
    ],
  },
  {
    mode: 'classic',
    name: 'culture_extra',
    keyFields: ['item', 'countryLabel', 'cityLabel', '_tag'],
    queries: [
      {
        tag: 'universities_city',
        sparql: `
          SELECT ?item ?itemLabel ?cityLabel ?countryLabel ?date ?sl WHERE {
            ?item wdt:P31 wd:Q3918; wdt:P17 ?co; wdt:P131 ?ci; wdt:P571 ?date; wikibase:sitelinks ?sl.
            FILTER(?sl >= 20)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?ci rdfs:label ?cityLabel. FILTER(LANG(?cityLabel) = "en")
            ?co rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
      {
        tag: 'museums_city',
        sparql: `
          SELECT ?item ?itemLabel ?cityLabel ?countryLabel ?sl WHERE {
            ?item wdt:P31 wd:Q33506; wdt:P17 ?co; wdt:P131 ?ci; wikibase:sitelinks ?sl.
            FILTER(?sl >= 15)
            ?item rdfs:label ?itemLabel. FILTER(LANG(?itemLabel) = "en")
            ?ci rdfs:label ?cityLabel. FILTER(LANG(?cityLabel) = "en")
            ?co rdfs:label ?countryLabel. FILTER(LANG(?countryLabel) = "en")
          } LIMIT 8000`,
      },
    ],
  },

];

async function main() {
  for (const spec of SPECS) {
    if (ONLY && ONLY !== spec.mode && ONLY !== spec.name) continue;
    const outDir = join(BASE_DIR, spec.mode);
    mkdirSync(outDir, { recursive: true });
    const outFile = join(outDir, `${spec.name}.json`);
    if (!REFRESH && existsSync(outFile)) {
      console.log(`[skip] ${spec.mode}/${spec.name}.json already cached`);
      continue;
    }
    const combined: Record<string, string>[] = [];
    const seen = new Set<string>();
    const keys = spec.keyFields ?? ['item'];
    for (const q of spec.queries) {
      const t0 = Date.now();
      const rows = await runSparql(q.sparql, `${spec.mode}/${spec.name}:${q.tag}`);
      let added = 0;
      for (const r of rows) {
        const rec: Record<string, string> = { ...r, _tag: q.tag };
        const key = keys.map((k) => rec[k] ?? '').join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        combined.push(rec);
        added++;
      }
      console.log(`  ${spec.mode}/${spec.name}:${q.tag} -> ${added} rows (${Date.now() - t0}ms)`);
      await sleep(300);
    }
    writeFileSync(outFile, JSON.stringify(combined));
    console.log(`[saved] ${spec.mode}/${spec.name}.json (${combined.length} total rows)`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
