const REPO_OWNER = 'BeeHiveTeam';
const REPO_NAME = 'monad-grafana';
const REPO_BRANCH = 'main';
const CACHE_TTL_MS = 10 * 60_000;

export interface StackComponent {
  name: string;
  port: string | null;            // host port or "loopback-only"
  image: string;
  purpose: string;
}

export interface MonitoringStack {
  name: string;
  purpose: string;
  description: string;
  highlights: string[];
  components: StackComponent[];
  rawUrl: string;                  // raw install.sh
  githubUrl: string;
  readmeUrl: string;
  installCmd: string;
  installCmdManual: string;
  upgradeCmd: string;
  uninstallCmd: string;
  healthcheckCmd: string;
  enableHostmetricsCmd: string;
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

export interface MonitoringCatalogResponse {
  repo: RepoMeta;
  stack: MonitoringStack;
  fetchedAt: number;
  cacheAgeSeconds: number;
}

export const STATIC_STACK: MonitoringStack = {
  name: 'monad-grafana',
  purpose: 'Self-hosted monitoring for Monad nodes',
  description: 'Prometheus collects native BFT and optional RPC metrics alongside host measurements from Node Exporter. Grafana displays these time series.',
  highlights: ['Native metrics', 'Separate monitoring host or all-in-one installation'],
  components: [
    {name: 'Monad BFT', port: '9143', image: 'Native', purpose: 'Consensus, peers and ledger activity.'},
    {name: 'Monad RPC', port: '9144', image: 'Native', purpose: 'Request counts and latency when RPC is installed.'},
    {name: 'Node Exporter', port: '9100', image: 'Node Exporter', purpose: 'CPU, memory, filesystems, disk I/O and network traffic.'},
    {name: 'Prometheus', port: '9090', image: 'Prometheus', purpose: 'Collect and store time series from the configured targets.'},
    {name: 'Grafana', port: '3000', image: 'Grafana', purpose: 'Explore metrics and dashboards through a private connection.'},
  ],
  rawUrl: `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}/install.sh`,
  githubUrl: `https://github.com/${REPO_OWNER}/${REPO_NAME}`,
  readmeUrl: `https://github.com/${REPO_OWNER}/${REPO_NAME}#readme`,
  installCmd: 'git clone https://github.com/BeeHiveTeam/monad-grafana.git\ncd monad-grafana\nless install.sh\nsudo bash ./install.sh',
  installCmdManual: `git clone https://github.com/${REPO_OWNER}/${REPO_NAME}.git\ncd ${REPO_NAME}\nless install.sh           # review before running\nsudo ./install.sh`,
  upgradeCmd: 'sudo /opt/monad-grafana/install.sh --upgrade',
  uninstallCmd: 'sudo /opt/monad-grafana/install.sh --uninstall',
  healthcheckCmd: '/opt/monad-grafana/scripts/healthcheck.sh',
  enableHostmetricsCmd: 'sudo /opt/monad-grafana/install.sh --enable-hostmetrics',
};

interface CacheEntry {
  data: MonitoringCatalogResponse;
  fetchedAt: number;
}
const g = globalThis as { __monitoringCatalogCache__?: CacheEntry };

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

async function buildCatalog(): Promise<MonitoringCatalogResponse> {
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
    stack: STATIC_STACK,
    fetchedAt: Date.now(),
    cacheAgeSeconds: 0,
  };
}

export async function getMonitoringCatalog(): Promise<MonitoringCatalogResponse> {
  const now = Date.now();
  const cached = g.__monitoringCatalogCache__;
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      ...cached.data,
      cacheAgeSeconds: Math.floor((now - cached.fetchedAt) / 1000),
    };
  }
  const fresh = await buildCatalog();
  g.__monitoringCatalogCache__ = { data: fresh, fetchedAt: now };
  return fresh;
}
