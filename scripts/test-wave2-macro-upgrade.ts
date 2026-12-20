import assert from 'node:assert/strict';
import {
  buildFredMacroStructuralBundle,
  buildOfficialFedBlsDigest,
  classifyFomcPillar,
  computeCreditSpreadPulse,
  computeDeterministicMacroSnapshot,
  computeLiveFundamentalPulse,
  computeRealYieldProxyPulse,
  evaluateCmeFedWatchScoring,
  evaluateSingleEventForGold,
  extractOfficialFedBlsHeadlines,
  parseBlsLatestRssHighlights,
  parseFomcStatementHtmlDigest,
  parseFredSeriesObservations,
  parseOfficialFeedEntries,
  XAUUSD_MACRO_MASTER_PLAYBOOK_SYSTEM_INSTRUCTION,
  type MacroCalendarEvent,
  type MacroNewsSnapshot,
} from '../src/utils/macroNewsEngine';

// Minimal localStorage shim for Node environment
const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => mem.set(k, String(v)),
    removeItem: (k: string) => mem.delete(k),
    clear: () => mem.clear(),
  },
  configurable: true,
});

function makeEvent(overrides: Partial<MacroCalendarEvent>): MacroCalendarEvent {
  const title = overrides.title || 'Core CPI m/m';
  const actualNum = overrides.actualNum !== undefined ? overrides.actualNum : null;
  const forecastNum = overrides.forecastNum !== undefined ? overrides.forecastNum : 0.3;
  const previousNum = overrides.previousNum !== undefined ? overrides.previousNum : 0.3;
  const evalRes = evaluateSingleEventForGold(title, actualNum, forecastNum, previousNum);

  return {
    id: overrides.id || `ev-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    title,
    country: 'USD',
    date: overrides.date || new Date(Date.now() + 2 * 3600_000).toISOString(),
    impact: overrides.impact || 'High',
    forecast: overrides.forecast ?? (forecastNum !== null ? `${forecastNum}%` : ''),
    previous: overrides.previous ?? (previousNum !== null ? `${previousNum}%` : ''),
    actual: overrides.actual ?? (actualNum !== null ? `${actualNum}%` : ''),
    forecastNum,
    previousNum,
    actualNum,
    unit: overrides.unit ?? '%',
    pillar: overrides.pillar || classifyFomcPillar(title),
    isInverseIndicator: overrides.isInverseIndicator ?? true,
    eventBiasForGold: overrides.eventBiasForGold || evalRes.bias,
    biasReasonId: overrides.biasReasonId || evalRes.reasonId,
    biasReasonEn: overrides.biasReasonEn || evalRes.reasonEn,
    isLiveFeed: true,
    eventCategory: 'PRIMARY_HIGH_IMPACT',
    ...overrides,
  };
}

function makeBaseIntermarket(
  overrides: Partial<MacroNewsSnapshot['intermarketPulse']> = {}
): MacroNewsSnapshot['intermarketPulse'] {
  const nowIso = new Date().toISOString();
  return {
    dxy: {
      symbol: 'DXY',
      yahooTicker: 'DX-Y.NYB',
      name: 'US Dollar Index',
      price: 105.0,
      previousClose: 105.0,
      change: 0,
      changePercent: 0,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'DXY mendatar',
      summaryEn: 'DXY flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    us10y: {
      symbol: 'US10Y',
      yahooTicker: '^TNX',
      name: 'US 10Y Treasury Yield',
      price: 4.35,
      previousClose: 4.35,
      change: 0,
      changePercent: 0,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'US10Y stabil',
      summaryEn: 'US10Y flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    us02y: {
      symbol: 'US02Y',
      yahooTicker: '2YY=F',
      name: 'US 2Y Treasury Yield',
      price: 4.1,
      previousClose: 4.1,
      change: 0,
      changePercent: 0,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'US02Y stabil',
      summaryEn: 'US02Y flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    usoil: {
      symbol: 'USOIL',
      yahooTicker: 'CL=F',
      name: 'WTI Crude Oil',
      price: 70.5,
      previousClose: 70.5,
      change: 0,
      changePercent: 0,
      direction: 'FLAT',
      goldCorrelationEffect: 'NEUTRAL',
      summaryId: 'WTI stabil',
      summaryEn: 'WTI flat',
      updatedAt: nowIso,
      isAvailable: true,
    },
    ...overrides,
  };
}

function buildDailyCsv(header: string, values: number[], startIso = '2026-11-01'): string {
  const start = new Date(`${startIso}T00:00:00Z`).getTime();
  const rows = [header];
  values.forEach((v, idx) => {
    const dt = new Date(start + idx * 86_400_000).toISOString().slice(0, 10);
    rows.push(`${dt},${v}`);
  });
  return rows.join('\n');
}

// ---------------------------------------------------------------------------
// 1. FRED CSV Parsing (Missing "." handling & Chronological Sorting)
// ---------------------------------------------------------------------------
{
  const unsortedCsv = [
    'observation_date,DFII10',
    '2026-12-03,2.28',
    '2026-12-01,.',
    '2026-11-30,2.34',
    '2026-12-02,NaN',
    '2026-12-04,2.19',
  ].join('\n');

  const obs = parseFredSeriesObservations(unsortedCsv);
  assert.equal(obs.length, 3);
  assert.deepEqual(
    obs.map((o) => o.date),
    ['2026-11-30', '2026-12-03', '2026-12-04']
  );
  assert.equal(obs[2].value, 2.19);
  console.log('✓ PASS [1]: FRED CSV parser skips "."/"NaN" and sorts chronologically');
}

// ---------------------------------------------------------------------------
// 2. FRED Macro Structural Bundle: WALCL (QE / QT / Ample Reserves), DFII10, T10YIE, HY OAS, SOFR
// ---------------------------------------------------------------------------
{
  // WALCL is reported in Millions on FRED -> 6,740,000M = $6,740B ($6.74T)
  // Ample reserves steady (+$35B 4w / -$10B 13w) -> STEADY_AMPLE_RESERVES (NOT false QE!)
  const walclSteadyCsv = [
    'observation_date,WALCL',
    ...Array.from({ length: 14 }, (_, i) => {
      const dt = new Date(Date.parse('2026-09-02T00:00:00Z') + i * 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const valMillions = 6_720_000 + (i >= 10 ? 12_000 : 0);
      return `${dt},${valMillions}`;
    }),
  ].join('\n');

  const walclQeCsv = [
    'observation_date,WALCL',
    ...Array.from({ length: 14 }, (_, i) => {
      const dt = new Date(Date.parse('2026-09-02T00:00:00Z') + i * 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const valMillions = 6_700_000 + i * 18_000; // +198B over 11w, +72B 4w
      return `${dt},${valMillions}`;
    }),
  ].join('\n');

  const walclQtCsv = [
    'observation_date,WALCL',
    ...Array.from({ length: 14 }, (_, i) => {
      const dt = new Date(Date.parse('2026-09-02T00:00:00Z') + i * 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const valMillions = 7_000_000 - i * 25_000; // -100B 4w, -325B 13w
      return `${dt},${valMillions}`;
    }),
  ].join('\n');

  const dfii10FallingCsv = buildDailyCsv(
    'observation_date,DFII10',
    [...Array(18).fill(2.35), 2.31, 2.28, 2.24, 2.18]
  );
  const t10yieElevatedCsv = buildDailyCsv(
    'observation_date,T10YIE',
    [...Array(20).fill(2.22), 2.38, 2.46]
  );
  const hyOasStressCsv = buildDailyCsv(
    'observation_date,BAMLH0A0HYM2',
    [...Array(18).fill(3.6), 3.72, 3.85, 3.98, 4.18]
  );
  const sofrSpikeCsv = buildDailyCsv(
    'observation_date,SOFR',
    [...Array(18).fill(4.32), 4.33, 4.34, 4.49] // +15 bps 1D jump
  );

  const bundleSteady = buildFredMacroStructuralBundle({
    walclCsv: walclSteadyCsv,
    hyOasCsv: hyOasStressCsv,
    breakeven10yCsv: t10yieElevatedCsv,
    realYield10yCsv: dfii10FallingCsv,
    sofrCsv: sofrSpikeCsv,
  });

  assert.equal(bundleSteady.isAvailable, true);
  assert.equal(bundleSteady.walcl?.latestBillions, 6732);
  assert.equal(bundleSteady.walcl?.regime, 'STEADY_AMPLE_RESERVES');
  assert.equal(bundleSteady.hyOas?.oasBps, 418);
  assert.equal(bundleSteady.hyOas?.isWideningStress, true);
  assert.equal(bundleSteady.breakeven10y?.anchorState, 'ELEVATED_INFLATION');
  assert.equal(bundleSteady.realYield10y?.signalForGold, 'BULLISH_GOLD');
  assert.equal(bundleSteady.sofr?.isFundingSpike, true);

  const bundleQe = buildFredMacroStructuralBundle({ walclCsv: walclQeCsv });
  assert.equal(bundleQe.walcl?.regime, 'QE_EXPANSION');

  const bundleQt = buildFredMacroStructuralBundle({ walclCsv: walclQtCsv });
  assert.equal(bundleQt.walcl?.regime, 'QT_RUNOFF');

  console.log('✓ PASS [2]: FRED bundle WALCL (QE / QT / Ample Reserves), DFII10, T10YIE, HY OAS, SOFR verified');
}

// ---------------------------------------------------------------------------
// 3. Official RSS 2.0 (<item>) + BLS Atom (<entry>) Parsing
// ---------------------------------------------------------------------------
{
  const fedSpeechesXml = `<?xml version="1.0" encoding="utf-8"?>
  <rss version="2.0">
    <channel>
      <title>Federal Reserve Speeches</title>
      <item>
        <title><![CDATA[Chair Warsh — Productivity, Ample Reserves, and Financial Stability]]></title>
        <link>https://www.federalreserve.gov/newsevents/speech/warsh20261209a.htm</link>
        <pubDate>Wed, 09 Dec 2026 19:30:00 GMT</pubDate>
        <description><![CDATA[<p>Remarks on credit spreads tightening naturally and productivity lowering unit labor costs.</p>]]></description>
      </item>
    </channel>
  </rss>`;

  const fedEntries = parseOfficialFeedEntries(fedSpeechesXml, 'Federal Reserve Speeches');
  assert.equal(fedEntries.length, 1);
  assert.ok(fedEntries[0].title.includes('Chair Warsh'));
  assert.equal(
    fedEntries[0].link,
    'https://www.federalreserve.gov/newsevents/speech/warsh20261209a.htm'
  );
  assert.ok(fedEntries[0].summary.includes('credit spreads'));

  const blsCpiAtomXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>Bureau of Labor Statistics - Consumer Price Index</title>
    <entry>
      <title>Consumer Price Index Summary - November 2026</title>
      <link rel="alternate" type="text/html" href="https://www.bls.gov/news.release/cpi.nr0.htm"/>
      <updated>2026-12-10T13:30:00Z</updated>
      <content type="html">&lt;p&gt;CPI-U rose 0.2 percent in November as shelter cooled.&lt;/p&gt;</content>
    </entry>
  </feed>`;

  const blsCpiEntries = parseOfficialFeedEntries(blsCpiAtomXml, 'BLS CPI');
  assert.equal(blsCpiEntries.length, 1);
  assert.ok(blsCpiEntries[0].title.includes('Consumer Price Index Summary'));
  assert.equal(blsCpiEntries[0].link, 'https://www.bls.gov/news.release/cpi.nr0.htm');
  assert.ok(blsCpiEntries[0].summary.includes('CPI-U rose 0.2 percent'));

  console.log('✓ PASS [3]: Federal Reserve RSS 2.0 & BLS Atom <entry> feed parsers verified');
}

// ---------------------------------------------------------------------------
// 4. Official FOMC Statement HTML Digest Extraction
// ---------------------------------------------------------------------------
{
  const fomcHtml = `
    <html><body>
      <div id="article">
        <p>Recent indicators suggest that economic activity has continued to expand at a solid pace. Job gains have remained moderate, and the unemployment rate has remained low. Strong productivity growth has helped contain unit labor cost pressures, though inflation remains somewhat elevated.</p>
        <p>In support of its goals, the Committee decided to maintain the target range for the federal funds rate at 4 to 4-1/4 percent and continue purchases of shorter-term Treasury bills as needed to maintain an ample reserves supply in the standing repo framework.</p>
        <p>Voting for the monetary policy action were Kevin Warsh, Chair; John C. Williams, Vice Chair. Voting against the action was Christopher J. Waller, who preferred to raise the target range by 25 basis points.</p>
      </div>
      <div class="lastUpdate">Last Update</div>
    </body></html>
  `;

  const digest = parseFomcStatementHtmlDigest({
    html: fomcHtml,
    title: 'Federal Reserve issues FOMC statement',
    pubDate: new Date().toISOString(),
    url: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm',
  });

  assert.ok(digest, 'FOMC statement digest must parse');
  assert.equal(digest?.rateAction, 'HOLD');
  assert.equal(digest?.targetRangeText, '4 to 4-1/4 percent');
  assert.ok(digest?.voteSummary?.startsWith('Dissent: Christopher J. Waller'));
  assert.equal(digest?.mentionsAmpleReserves, true);
  assert.equal(digest?.mentionsProductivityStrength, true);
  assert.equal(digest?.inflationElevated, true);
  assert.equal(digest?.laborStable, true);
  console.log('✓ PASS [4]: Official FOMC statement HTML digest (action, range, dissent, ample reserves, productivity) verified');
}

// ---------------------------------------------------------------------------
// 5. BLS Latest RSS Highlights: ECI + Productivity Supply-Side Disinflation
// ---------------------------------------------------------------------------
{
  const blsLatestXml = `<?xml version="1.0" encoding="utf-8"?>
  <rss version="2.0">
    <channel>
      <item>
        <title>BLS Economic News Releases</title>
        <pubDate>Thu, 10 Dec 2026 13:30:00 GMT</pubDate>
        <description><![CDATA[
          <p>Consumer Price Index:<br><strong><span class="data">+0.2% in Nov 2026</span></strong> (<a href="https://www.bls.gov/cpi/">CPI</a>)</p>
          <p>Unemployment Rate:<br><strong><span class="data">4.2% in Nov 2026</span></strong></p>
          <p>Payroll Employment:<br><strong><span class="data">+155,000 in Nov 2026</span></strong></p>
          <p>Employment Cost Index (ECI):<br><strong><span class="data">+0.8% in 3rd Qtr of 2026</span></strong></p>
          <p>Productivity:<br><strong><span class="data">+4.9% in 3rd Qtr of 2026</span></strong></p>
        ]]></description>
      </item>
    </channel>
  </rss>`;

  const bls = parseBlsLatestRssHighlights(blsLatestXml);
  assert.ok(bls, 'BLS highlights must parse');
  assert.equal(bls?.eciPercent, 0.8);
  assert.equal(bls?.productivityPercent, 4.9);
  assert.equal(bls?.supplySideDisinflationActive, true);
  assert.ok(bls?.noteEn.includes('Supply') || bls?.noteEn.includes('supply-side disinflation'));
  console.log('✓ PASS [5]: BLS latest RSS ECI & Productivity supply-side disinflation extraction verified');
}

// ---------------------------------------------------------------------------
// 6. Official Digest -> BreakingNewsHeadline Extraction
// ---------------------------------------------------------------------------
{
  const nowIso = new Date().toISOString();
  const officialDigest = buildOfficialFedBlsDigest({
    monetaryXml: `<rss version="2.0"><channel><item>
      <title>Federal Reserve issues FOMC statement</title>
      <link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm</link>
      <pubDate>${nowIso}</pubDate>
    </item></channel></rss>`,
    fomcStatementHtml: `<div id="article">
      <p>The Committee decided to lower the target range for the federal funds rate to 3-3/4 to 4 percent and keep ample reserves stable.</p>
      <p>Voting for the monetary policy action were Kevin Warsh, Chair.</p>
    </div>`,
    speechesXml: `<rss version="2.0"><channel><item>
      <title>Governor remarks on tightening credit spreads curb inflation without hikes</title>
      <link>https://www.federalreserve.gov/newsevents/speech/warsh20261209a.htm</link>
      <pubDate>${nowIso}</pubDate>
      <description>Tightening financial conditions and strong productivity lower rate pressure.</description>
    </item></channel></rss>`,
  });

  assert.equal(officialDigest.isAvailable, true);
  assert.equal(officialDigest.fomcStatement?.rateAction, 'CUT');
  assert.equal(officialDigest.fomcStatement?.policyStance, 'DOVISH');

  const headlines = extractOfficialFedBlsHeadlines(officialDigest, Date.now());
  assert.ok(headlines.length >= 1, 'Fresh official Fed statement/speech should emit breaking headline(s)');
  assert.ok(headlines.some((h) => h.source === 'Federal Reserve Official'));
  console.log('✓ PASS [6]: Official Fed/BLS digest builds & converts into BreakingNewsHeadline items');
}

// ---------------------------------------------------------------------------
// 7. Non-Double-Counting + Wave 2 Scoring in Snapshot & Live Pulse
// ---------------------------------------------------------------------------
{
  const neutralEv = makeEvent({
    id: 'wave2-fomc',
    title: 'Federal Funds Rate',
    previousNum: 4.25,
    forecastNum: 4.25,
    actualNum: null,
    previous: '4.25%',
    forecast: '4.25%',
    pillar: 'POLICY',
  });

  const nowTs = new Date().toISOString();
  const realYieldProxyBull = computeRealYieldProxyPulse(
    { symbol: 'TIP', yahooTicker: 'TIP', name: 'TIP', category: 'REAL_YIELD', price: 108, previousClose: 107.4, changePercent: 0.56, direction: 'UP', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs },
    { symbol: 'IEF', yahooTicker: 'IEF', name: 'IEF', category: 'REAL_YIELD', price: 94, previousClose: 93.8, changePercent: 0.21, direction: 'UP', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs }
  );
  const creditStress = computeCreditSpreadPulse(
    { symbol: 'HYG', yahooTicker: 'HYG', name: 'HYG', category: 'CREDIT_STRESS', price: 77, previousClose: 77.5, changePercent: -0.65, direction: 'DOWN', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs },
    { symbol: 'IEF', yahooTicker: 'IEF', name: 'IEF', category: 'REAL_YIELD', price: 94, previousClose: 93.8, changePercent: 0.21, direction: 'UP', effectOnGold: 'BULLISH', noteId: '', noteEn: '', isAvailable: true, updatedAt: nowTs }
  );

  const fredBullBundle = buildFredMacroStructuralBundle({
    walclCsv: [
      'observation_date,WALCL',
      ...Array.from({ length: 14 }, (_, i) => {
        const dt = new Date(Date.parse('2026-09-02T00:00:00Z') + i * 7 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        return `${dt},${6_700_000 + i * 20_000}`;
      }),
    ].join('\n'),
    hyOasCsv: buildDailyCsv('observation_date,BAMLH0A0HYM2', [...Array(18).fill(3.5), 4.15]),
    realYield10yCsv: buildDailyCsv('observation_date,DFII10', [...Array(18).fill(2.35), 2.15]),
    sofrCsv: buildDailyCsv('observation_date,SOFR', [...Array(18).fill(4.3), 4.48]),
  });

  const blsLatestXml = `<rss version="2.0"><channel><item><pubDate>${nowTs}</pubDate><description><![CDATA[
    <p>Employment Cost Index:<br><strong><span class="data">+0.7% in 3rd Qtr of 2026</span></strong></p>
    <p>Productivity:<br><strong><span class="data">+4.5% in 3rd Qtr of 2026</span></strong></p>
  ]]></description></item></channel></rss>`;
  const officialDovish = buildOfficialFedBlsDigest({
    monetaryXml: `<rss version="2.0"><channel><item><title>FOMC statement</title><link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm</link><pubDate>${nowTs}</pubDate></item></channel></rss>`,
    fomcStatementHtml: `<div id="article"><p>The Committee decided to lower the target range for the federal funds rate to 3-3/4 to 4 percent, noting strong productivity growth and ample reserves.</p><p>Voting for the monetary policy action were Kevin Warsh, Chair.</p></div>`,
    blsLatestXml,
  });

  // Case A: Only Wave 2 FRED + Official Digest (without TIP/IEF & HYG/IEF)
  const snapOnlyFred = computeDeterministicMacroSnapshot({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket({ fredMacro: fredBullBundle }),
    breakingNews: [],
    selectedEventId: neutralEv.id,
    officialMacroDigest: officialDovish,
  });

  // Case B: Both Wave 1 TIP/IEF + HYG/IEF AND Wave 2 DFII10 + HY OAS -> DFII10/HY OAS dampened (5+4 instead of 10+9) so no excessive runaway weighting
  const snapWithWave1Overlap = computeDeterministicMacroSnapshot({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket({
      realYieldProxy: realYieldProxyBull,
      creditSpread: creditStress,
      fredMacro: fredBullBundle,
    }),
    breakingNews: [],
    selectedEventId: neutralEv.id,
    officialMacroDigest: officialDovish,
  });

  assert.equal(snapOnlyFred.scenarioMatrix.dominantBias, 'BUY');
  assert.ok(snapOnlyFred.scenarioMatrix.buyArguments.some((a) => a.tag === 'FRED REAL YIELD (DFII10)'));
  assert.ok(snapOnlyFred.scenarioMatrix.buyArguments.some((a) => a.tag === 'OFFICIAL FOMC STATEMENT'));
  assert.ok(snapOnlyFred.scenarioMatrix.buyArguments.some((a) => a.tag === 'FOMC LIQUIDITY & PRODUCTIVITY NUANCE'));
  assert.ok(snapOnlyFred.scenarioMatrix.buyArguments.some((a) => a.tag === 'OFFICIAL BLS • PRODUCTIVITY vs ECI'));
  assert.ok(snapWithWave1Overlap.officialMacroDigest?.isAvailable);
  assert.ok(snapWithWave1Overlap.scenarioMatrix.buyProbability >= snapOnlyFred.scenarioMatrix.buyProbability);

  const pulseBase = computeLiveFundamentalPulse({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket(),
    breakingNews: [],
  });
  const pulseWave2 = computeLiveFundamentalPulse({
    calendarEvents: [neutralEv],
    intermarketPulse: makeBaseIntermarket({ fredMacro: fredBullBundle }),
    breakingNews: [],
    officialMacroDigest: officialDovish,
  });
  assert.ok(pulseWave2.buyProbability > pulseBase.buyProbability);

  console.log('✓ PASS [7]: Wave 2 deterministic snapshot & live pulse scoring (including Official BLS/FOMC + non-double-counting) verified');
}

// ---------------------------------------------------------------------------
// 8. System Instruction Rule 9 & Legacy Assertion Substrings Preserved
// ---------------------------------------------------------------------------
{
  for (const required of [
    '3 FOMC PILLARS',
    'DUAL-CHANNEL GEOPOLITICS & US OIL',
    'PERUBAHAN ARAH',
    'OFFICIAL STRUCTURAL ANCHORS',
    'DFII10',
    'WALCL',
    'Ample Reserves',
  ]) {
    assert.ok(
      XAUUSD_MACRO_MASTER_PLAYBOOK_SYSTEM_INSTRUCTION.includes(required),
      `System instruction missing "${required}"`
    );
  }
  console.log('✓ PASS [8]: System instruction Rule 9 & required legacy playbook keys preserved');
}

// ---------------------------------------------------------------------------
// 9. Zero Contradiction Guard: FOMC Statement Must Not Override Separate CPI Release & Bond Fall Softens Hawkish Override
// ---------------------------------------------------------------------------
{
  const slotIso = new Date(Date.now() + 5 * 3600_000).toISOString();
  const cpiEvents: MacroCalendarEvent[] = [
    makeEvent({ id: 'reg-cpi-core-m', title: 'Core CPI m/m', date: slotIso, previousNum: 0.3, forecastNum: 0.2, previous: '0.3%', forecast: '0.2%' }),
    makeEvent({ id: 'reg-cpi-core-y', title: 'Core CPI y/y', date: slotIso, previousNum: 2.6, forecastNum: 2.9, previous: '2.6%', forecast: '2.9%' }),
    makeEvent({ id: 'reg-cpi-m', title: 'CPI m/m', date: slotIso, previousNum: 0.4, forecastNum: -0.1, previous: '0.4%', forecast: '-0.1%' }),
    makeEvent({ id: 'reg-cpi-y', title: 'CPI y/y', date: slotIso, previousNum: 3.7, forecastNum: 3.7, previous: '3.7%', forecast: '3.7%' }),
  ];

  const holdFedWatch = evaluateCmeFedWatchScoring({
    fomcMeetingDate: 'FOMC Desember 2026',
    cutProbability: 14.6,
    holdProbability: 76.4,
    hikeProbability: 9.0,
    hawkishShiftDetected: false,
  });
  assert.equal(holdFedWatch.dominantOutcome, 'HOLD');
  assert.ok(
    !holdFedWatch.summaryNoteId.includes('SELL XAU/USD'),
    'HOLD FedWatch with Cut >= Hike must not falsely claim SELL XAU/USD tie-breaker'
  );

  const nowTs = new Date().toISOString();
  const fomcDigest = buildOfficialFedBlsDigest({
    monetaryXml: `<rss version="2.0"><channel><item><title>Federal Reserve issues FOMC statement</title><link>https://www.federalreserve.gov/newsevents/pressreleases/monetary20261209a.htm</link><pubDate>${nowTs}</pubDate></item></channel></rss>`,
    fomcStatementHtml: `<div id="article"><p>The Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent. Inflation remains elevated. Productivity growth is strong and maintaining ample reserves.</p><p>Voting for the monetary policy action were Kevin Warsh, Chair.</p></div>`,
  });
  const officialHeadlines = extractOfficialFedBlsHeadlines(fomcDigest, Date.now());

  const bondsFallingDxyTinyUp = makeBaseIntermarket({
    dxy: {
      ...makeBaseIntermarket().dxy,
      changePercent: 0.24,
      direction: 'UP',
    },
    us10y: {
      ...makeBaseIntermarket().us10y,
      price: 4.94,
      changePercent: -1.34,
      direction: 'DOWN',
      intradayReversalState: 'BEARISH_REVERSAL_FROM_SPIKE',
    },
    us02y: {
      ...makeBaseIntermarket().us02y!,
      price: 4.85,
      changePercent: 0.37,
      direction: 'FLAT',
      intradayReversalState: 'BEARISH_REVERSAL_FROM_SPIKE',
    },
  });

  const cpiSnap = computeDeterministicMacroSnapshot({
    calendarEvents: cpiEvents,
    intermarketPulse: bondsFallingDxyTinyUp,
    breakingNews: officialHeadlines,
    cmeFedWatch: holdFedWatch,
    selectedEventId: 'reg-cpi-core-m',
    officialMacroDigest: fomcDigest,
  });

  assert.notEqual(
    cpiSnap.scenarioMatrix.dynamicPivotType,
    'HAWKISH_OVERRIDE',
    'Past scheduled FOMC statement release must NOT trigger HAWKISH_OVERRIDE against upcoming CPI'
  );
  assert.ok(
    cpiSnap.scenarioMatrix.buyProbability >= 30,
    `Pro-BUY CPI components must NOT be crushed to single digits; got ${cpiSnap.scenarioMatrix.buyProbability}%`
  );

  // Also test live hawkish speaker remark softened when US10Y + US02Y reverse downward despite DXY +0.24%
  const speakerHawkSnap = computeDeterministicMacroSnapshot({
    calendarEvents: cpiEvents,
    intermarketPulse: bondsFallingDxyTinyUp,
    breakingNews: [
      {
        id: 'live-speaker-hawk',
        title: 'Fed Governor Waller signals support for interest rate hike if inflation persists',
        source: 'FinancialJuice',
        pubDate: nowTs,
        matchedKeywords: ['Fed', 'Waller', 'Rate Hike'],
        impact: 'HIGH',
        sentimentForGold: 'BEARISH',
        channelType: 'FED_SPEECH',
        aiEvaluationId: 'Waller mendukung kenaikan suku bunga.',
        aiEvaluationEn: 'Waller backs rate hike.',
      },
    ],
    cmeFedWatch: holdFedWatch,
    selectedEventId: 'reg-cpi-core-m',
  });
  assert.notEqual(
    speakerHawkSnap.scenarioMatrix.dynamicPivotType,
    'HAWKISH_OVERRIDE',
    'Falling US10Y + intraday reversing US02Y must soften HAWKISH_OVERRIDE even if DXY ticks up slightly'
  );

  console.log('✓ PASS [9]: Zero-contradiction FOMC!=CPI Perubahan Arah & Bond-Soften guards verified');
}

console.log('\n=== ALL WAVE 2 MACRO UPGRADE TESTS PASSED ===');
