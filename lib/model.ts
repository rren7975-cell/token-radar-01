// Token launch radar, model "peerfit-2": the board's implied values are fitted from the snapshot's
// own record, not from a hand-kept list of names or a single flat multiple.
//
// Method (every number below is recomputed from the sealed snapshot at run time):
//   1. Peers: the snapshot's token-bearing protocols (a market cap is recorded). On them, fit
//      log(mcap) = a + b * log(tvl) by least squares. A multiple that falls as TVL rises
//      (b < 1) is what the record shows; a flat mcap/TVL multiple is not.
//   2. Category offset: each category's mean residual from that fit, shrunk toward zero by
//      K/(n+K), so a category with two peers barely moves the value and one with thirty does.
//   3. Two bounded adjustments from the protocol's own figures, stated as adjustments and not
//      as fits: a momentum factor from the 7-day TVL change (tanh-damped, at most about
//      x1.28 either way) and a maturity factor from the days it has run with no token
//      (log-scaled, x0.88 to x1.12). Neither can overturn the fitted base.
//   4. Held-out check, computed in buildValidation: peers are split by a slug hash, the base
//      fit is retrained on one half and scored on the other against the flat 0.25 x TVL
//      baseline, so the dashboard can show the fit's log-space error beside the baseline's.
//
// A protocol is pre-token when its record carries no market cap, no CoinGecko id and no symbol.
// The board ranks every rankable pre-token protocol (not an exchange's own product, not a
// versioned pool of another protocol), covers the whole watchlist, and keeps the live-token
// protocols apart with the market's own values, never a model's.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'peerfit-2';

/** The fitted and chosen constants of the model, as the dashboard states them. */
export interface Fit {
  a: number;
  b: number;
  shrink_k: number;
  category_offset: Record<string, number>;
  peer_count: number;
  growth_strength: number;
  growth_scale_pct: number;
  age_low: number;
  age_high: number;
}

const SHRINK_K = 8;
const GROWTH_STRENGTH = 0.28;
const GROWTH_SCALE_PCT = 30;
const AGE_LOW = 0.88;
const AGE_HIGH = 1.12;
const UNKNOWN_AGE_DAYS = 365;
const DAY_MS = 86_400_000;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories the watchlist rule names as wrapped, staked or bridged products, or an exchange itself. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const PRODUCT_WORDS = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/**
 * Whether a protocol may be ranked as still to come. The snapshot carries no parent-protocol
 * field, so the watchlist's own textual rule is applied to every ranked row: a wrapped, staked
 * or bridged product of a token that already trades (WBTC is the rules' own example) is not a
 * launch that has not happened, whatever its record's token fields say.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p)
    && !(p.category !== null && PRODUCT_CATEGORIES.has(p.category))
    && !VERSIONED.test(p.name)
    && !PRODUCT_WORDS.test(p.name)
    && !EXCHANGE_PREFIX.test(p.name);
}

/** Least squares for y = a + b*x over rows that carry both figures. */
function fitLine(rows: { x: number; y: number }[]): { a: number; b: number } {
  const n = rows.length;
  const mx = rows.reduce((s, r) => s + r.x, 0) / n;
  const my = rows.reduce((s, r) => s + r.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const r of rows) {
    num += (r.x - mx) * (r.y - my);
    den += (r.x - mx) * (r.x - mx);
  }
  const b = den === 0 ? 0 : num / den;
  return { a: my - b * mx, b };
}

/** The model's fit over the snapshot's token-bearing peers. */
export function fitModel(snapshot: Snapshot): Fit {
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const { a, b } = fitLine(peers.map((p) => ({ x: Math.log(p.tvl_usd), y: Math.log(p.mcap_usd!) })));
  const resid = new Map<string, number[]>();
  for (const p of peers) {
    const key = p.category ?? '(uncategorised)';
    const r = Math.log(p.mcap_usd!) - (a + b * Math.log(p.tvl_usd));
    if (!resid.has(key)) resid.set(key, []);
    resid.get(key)!.push(r);
  }
  const category_offset: Record<string, number> = {};
  for (const [key, arr] of resid) {
    const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
    category_offset[key] = mean * (arr.length / (arr.length + SHRINK_K));
  }
  return {
    a, b, shrink_k: SHRINK_K, category_offset,
    peer_count: peers.length,
    growth_strength: GROWTH_STRENGTH, growth_scale_pct: GROWTH_SCALE_PCT,
    age_low: AGE_LOW, age_high: AGE_HIGH,
  };
}

export interface ValueParts {
  implied: number;
  base: number;
  category_multiplier: number;
  growth_multiplier: number;
  age_multiplier: number;
  age: number | null;
}

/** One protocol's implied value and the parts that made it, under `fit`. */
export function impliedValue(p: SnapshotProtocol, asOf: string, fit: Fit): ValueParts {
  const age = ageDays(asOf, p.listed_at);
  const base = Math.exp(fit.a + fit.b * Math.log(Math.max(1, p.tvl_usd)));
  const category_multiplier = Math.exp(fit.category_offset[p.category ?? '(uncategorised)'] ?? 0);
  const g = Math.min(60, Math.max(-40, p.change_7d ?? 0));
  const growth_multiplier = Math.exp(fit.growth_strength * Math.tanh(g / fit.growth_scale_pct));
  const ageForModel = age ?? UNKNOWN_AGE_DAYS;
  const t = Math.min(1, Math.max(0, (Math.log1p(ageForModel) - Math.log1p(30)) / (Math.log1p(1825) - Math.log1p(30))));
  const age_multiplier = fit.age_low + (fit.age_high - fit.age_low) * t;
  const implied = Math.max(1, Math.round(base * category_multiplier * growth_multiplier * age_multiplier));
  return { implied, base: Math.round(base), category_multiplier, growth_multiplier, age_multiplier, age };
}

/** Held-out evidence for the fitted base, computed on the snapshot's peers. */
export interface Validation {
  train_size: number;
  test_size: number;
  fit_log_rmse: number;
  flat_log_rmse: number;
  fit_median_abs_err: number;
  flat_median_abs_err: number;
}

function slugHalf(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h += slug.charCodeAt(i);
  return h % 2;
}

/** Split the peers by slug hash, refit the base on one half, score both models on the other. */
export function buildValidation(snapshot: Snapshot): Validation {
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const train = peers.filter((p) => slugHalf(p.slug) === 0);
  const test = peers.filter((p) => slugHalf(p.slug) === 1);
  const { a, b } = fitLine(train.map((p) => ({ x: Math.log(p.tvl_usd), y: Math.log(p.mcap_usd!) })));
  const score = (predict: (p: SnapshotProtocol) => number) => {
    let se = 0;
    const errs: number[] = [];
    for (const p of test) {
      const e = Math.log(predict(p)) - Math.log(p.mcap_usd!);
      se += e * e;
      errs.push(Math.abs(e));
    }
    errs.sort((x, y) => x - y);
    return { rmse: Math.sqrt(se / test.length), med: errs[Math.floor(errs.length / 2)]! };
  };
  const fit = score((p) => Math.exp(a + b * Math.log(p.tvl_usd)));
  const flat = score((p) => p.tvl_usd * 0.25);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    train_size: train.length, test_size: test.length,
    fit_log_rmse: r3(fit.rmse), flat_log_rmse: r3(flat.rmse),
    fit_median_abs_err: r3(fit.med), flat_median_abs_err: r3(flat.med),
  };
}

// ---- farm plans -----------------------------------------------------------

export interface FarmStep { text: string; cost: string; time: string }

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas for one transaction on the protocol's first chain: mainnet costs more than a rollup. */
function gasFor(chain: string): string {
  if (chain === 'Ethereum') return 'about $6 of gas';
  if (chain === 'Bitcoin') return 'about $3 of fees';
  return 'about $1 of gas';
}

function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 250;
  if (tvl >= 1_000_000_000) return 150;
  if (tvl >= 100_000_000) return 100;
  if (tvl >= 20_000_000) return 75;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's core farming action, in words a reader can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC as collateral to ${n} on ${chain}, then borrow a small amount against it so both sides of the market see the wallet.`;
  if (c.includes('dex') || c.includes('aggregator')) return `Swap through ${n} on ${chain} and provide $${capital} to its main liquidity pool, keeping the LP position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${n}, then use the bridged funds in one app on the far side.`;
  if (c.includes('restak') || c.includes('staking')) return `Stake $${capital} of the chain's staking asset through ${n} and hold the receipt token in the same wallet.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC margin on ${n} and run one small hedged position, so the wallet has real trading history.`;
  if (c.includes('yield')) return `Deposit $${capital} into ${n}'s main vault on ${chain} and leave the shares untouched while they accrue.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Deposit $${capital} into one curated vault on ${n} (${chain}) and keep the vault shares in the wallet.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${n}'s yield-bearing asset on ${chain} and hold it past the next monthly distribution.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain} and hold it in the wallet.`;
  if (c.includes('prediction')) return `Fund the wallet with $${capital} and take one position in a liquid market on ${n}.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy active for a full term.`;
  if (c.includes('gaming') || c.includes('nft')) return `Play or mint through ${n} on ${chain} with a $${capital} budget, keeping the assets in the farming wallet.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open and visible.`;
}

/** Six concrete steps per protocol, derived from its own record, each with a cost and a time. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const trend = p.change_7d === null ? 'unreported' : `${p.change_7d >= 0 ? 'up' : 'down'} ${Math.abs(p.change_7d).toFixed(1)}% over 7 days`;
  return [
    {
      text: `Set up a fresh wallet for ${p.name} alone and fund it on ${chain}; a wallet that farms one protocol is easier to count and to unwind.`,
      cost: `${gas} for the first transaction`,
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital plus ${gas}`,
      time: '20 minutes to set up',
    },
    {
      text: `Repeat one qualifying action every week (a deposit, a swap, a vote or a claim), so the wallet appears in at least four weekly snapshots in a row.`,
      cost: `about ${gas} a week`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days. ${p.name} is ${trend}; do not chase a falling week by doubling the position.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Open the protocol's own points or rewards page from inside its app and check what the wallet has earned; claim only from links the app itself publishes.`,
      cost: 'nothing to check; never pay a fee to claim',
      time: '10 minutes',
    },
    {
      text: `Log the wallet address, every date and every transaction hash in a farm log, so the position can be repeated, proved or unwound later.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A step as one string: action, cost and time, inside the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check again next week.`;
  return s;
}

// ---- board ----------------------------------------------------------------

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_usd: number;
    category_multiplier: number;
    growth_multiplier: number;
    age_multiplier: number;
  };
  farm_steps: string[];
}

export interface RadarRow extends Omit<BoardRow, 'model'> {
  base_usd: number;
  category_multiplier: number;
  growth_multiplier: number;
  age_multiplier: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: { a: number; b: number; peer_count: number; shrink_k: number };
  validation: Validation;
  watchlist_size: number;
  board_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Every rankable pre-token protocol, ranked by implied value, watchlist covered first by construction. */
export function buildBoard(snapshot: Snapshot, fit: Fit): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => watch.has(p.slug) || isRankable(p));
  const scored = chosen.map((p) => ({ p, v: impliedValue(p, snapshot.as_of, fit) }));
  scored.sort((x, y) => y.v.implied - x.v.implied || (x.p.slug < y.p.slug ? -1 : 1));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    token_status: 'pre-token',
    watchlist: watch.has(s.p.slug),
    age_days: s.v.age,
    implied_value_usd: s.v.implied,
    model: {
      base_usd: s.v.base,
      category_multiplier: round4(s.v.category_multiplier),
      growth_multiplier: round4(s.v.growth_multiplier),
      age_multiplier: round4(s.v.age_multiplier),
    },
    farm_steps: farmSteps(s.p, s.v.age).map(stepText),
  }));
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
    }));
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitModel(snapshot);
  const board = buildBoard(snapshot, fit);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit: { a: round4(fit.a), b: round4(fit.b), peer_count: fit.peer_count, shrink_k: fit.shrink_k },
    validation: buildValidation(snapshot),
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    rows: board.map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, category: r.category, chains: r.chains,
      tvl_usd: r.tvl_usd, change_7d: r.change_7d, listed_at: r.listed_at,
      token_status: r.token_status, watchlist: r.watchlist, age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      base_usd: r.model.base_usd, category_multiplier: r.model.category_multiplier,
      growth_multiplier: r.model.growth_multiplier, age_multiplier: r.model.age_multiplier,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

// ---- snapshot parsing and board self-check ---------------------------------

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. Mirrors the gate's board rows. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
