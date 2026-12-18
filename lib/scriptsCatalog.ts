const REPO_OWNER = 'BeeHiveTeam';
const REPO_NAME = 'monad-tools';
const REPO_BRANCH = 'main';
const CACHE_TTL_MS = 10 * 60_000;

export interface ScriptEntry {
  name: string;
  path: string;            // file path inside repo, e.g. "doctor/monad-doctor"
  purpose: string;         // one-liner for card title
  description: string;     // 2-3 sentences for body
  highlights: string[];    // bullets shown on card
  rawUrl: string;
  githubUrl: string;       // tree URL of the directory
  installCmd: string;
  // Live-fetched (may be null if API unavailable)
  lines: number | null;
  lastCommitSha: string | null;
  lastCommitDate: string | null;
}

export interface RepoMeta {
  url: string;
  description: string | null;
  stars: number;
  forks: number;
  lastCommitSha: string | null;
  lastCommitDate: string | null;
  defaultBranch: string;
}

export interface CatalogResponse {
  repo: RepoMeta;
  scripts: ScriptEntry[];
  fetchedAt: number;
  cacheAgeSeconds: number;
}

export const repository = 'https://github.com/BeeHiveTeam/monad-tools';
export const quickStart = `git clone ${repository}.git
cd monad-tools
./monad-tools --help
./monad-tools doctor --quick`;
export const commands = [
  ['Monad Installer', 'Review the network, node role, storage device and snapshot requirements before installing.', 'install --help'],
  ['Monad Doctor', 'Run a quick check of hardware, operating system, firewall and services.', 'doctor --quick'],
  ['Monad Upgrade', 'Compare installed packages with the recommended Testnet releases.', 'upgrade --check --network testnet'],
  ['Monad VDP Checker', 'Inspect the registry snapshot, rotation, version and compliance for validator #279.', 'vdp --network testnet --validator 279'],
  ['Monad Network Analyzer', 'Review peer sessions, discovery, WireAuth and UDP errors over 15 minutes.', 'network --minutes 15'],
  ['Monad Performance', 'Inspect votes, proposals, round counts and local timeouts.', 'performance --minutes 15'],
  ['Monad Security', 'Check file permissions, UFW rules and services listening on the host.', 'security'],
  ['Monad Recovery', 'Compare local and reference heights and check BFT, execution and RPC without restarting services.', 'recovery --check'],
  ['Monad Tools GUI', 'Open local reports in the browser. Keep the loopback session URL private.', 'gui'],
].map(([name, description, args]) => ({
  name, description, purpose: description, highlights: [] as string[], path: 'monad-tools',
  githubUrl: repository + '#readme', rawUrl: 'https://raw.githubusercontent.com/BeeHiveTeam/monad-tools/main/monad-tools',
  installCmd: './monad-tools ' + args, lines: null, lastCommitSha: null, lastCommitDate: null,
}));

interface CacheEntry {
  data: CatalogResponse;
  fetchedAt: number;
}
const g = globalThis as { __scriptsCatalogCache__?: CacheEntry };

async function fetchGitHub<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface GhRepo {
  description: string | null;
  stargazers_count: number;
  forks_count: number;
  default_branch: string;
}
interface GhCommit {
  sha: string;
  commit: { committer: { date: string } };
}

async function buildCatalog(): Promise<CatalogResponse> {
  const apiBase = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}`;

  const [repoMeta, latestCommit] = await Promise.all([
    fetchGitHub<GhRepo>(apiBase),
    fetchGitHub<GhCommit[]>(`${apiBase}/commits?per_page=1&sha=${REPO_BRANCH}`),
  ]);

  return {
    repo: {
      url: `https://github.com/${REPO_OWNER}/${REPO_NAME}`,
      description: repoMeta?.description ?? null,
      stars: repoMeta?.stargazers_count ?? 0,
      forks: repoMeta?.forks_count ?? 0,
      lastCommitSha: latestCommit?.[0]?.sha?.slice(0, 7) ?? null,
      lastCommitDate: latestCommit?.[0]?.commit?.committer?.date ?? null,
      defaultBranch: repoMeta?.default_branch ?? REPO_BRANCH,
    },
    scripts: commands,
    fetchedAt: Date.now(),
    cacheAgeSeconds: 0,
  };
}

export async function getScriptsCatalog(): Promise<CatalogResponse> {
  const now = Date.now();
  const cached = g.__scriptsCatalogCache__;
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      ...cached.data,
      cacheAgeSeconds: Math.floor((now - cached.fetchedAt) / 1000),
    };
  }
  const fresh = await buildCatalog();
  g.__scriptsCatalogCache__ = { data: fresh, fetchedAt: now };
  return fresh;
}
