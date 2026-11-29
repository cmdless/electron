// A pull request or a run, looked up by its GitHub URL as the tray's person
// sees it: whether they can approve it, and - for a run - which of its
// deployments' environments are waiting on them.

const API = 'https://api.github.com';

export type Environment = { id: number; name: string };

export type PullRequestTarget = { kind: 'pull-request'; repo: string; number: number; title: string; url: string };
export type DeploymentTarget = {
  kind: 'deployment'; repo: string; runId: number; number: number; title: string; url: string;
  // the environments waiting on this person's approval
  environments: Environment[];
};
export type Target = PullRequestTarget | DeploymentTarget;

type PullRequest = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  merged_at: string | null;
  draft: boolean;
  commits: number;
  user: { login: string };
  base: { ref: string; repo: { full_name: string } };
};
type Commit = { author: { login: string } | null };
type Rule = { type: string; parameters?: { require_last_push_approval?: boolean } };
type Run = { id: number; run_number: number; name: string; display_title: string; html_url: string };
type PendingDeployment = { environment: { id: number; name: string }; current_user_can_approve: boolean };

// what a URL points at: a pull request, or a workflow run - any page under
// either, a run's job say
export function parseTargetUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${url} isn't a URL`);
  }
  const [owner, name, kind, id] = parsed.pathname.split('/').filter(Boolean);
  const repo = `${owner}/${name}`;
  if (parsed.hostname === 'github.com' && owner && name) {
    if (kind === 'pull' && /^\d+$/.test(id ?? '')) return { kind: 'pull-request' as const, repo, number: Number(id) };
    const runId = /^\/[^/]+\/[^/]+\/actions\/runs\/(\d+)/.exec(parsed.pathname)?.[1];
    if (runId) return { kind: 'deployment' as const, repo, runId: Number(runId) };
  }
  throw new Error(`${url} isn't a pull request or a workflow run on GitHub`);
}

async function get<T>(token: string, path: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'gh-approvals-tab',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({})) as { message?: string };
    throw new Error(`GitHub ${response.status} for ${path}: ${message ?? response.statusText}`);
  }
  return response.json() as Promise<T>;
}

// whether a pull request's latest push is this person's, on a branch whose
// rules won't count the last pusher's approval. GitHub doesn't say who
// pushed, so the latest commit's author stands in.
async function pushedLastBy(token: string, me: string, pull: PullRequest) {
  const repo = pull.base.repo.full_name;
  const lastPage = Math.max(1, Math.ceil(pull.commits / 100));
  const commits = await get<Commit[]>(token, `/repos/${repo}/pulls/${pull.number}/commits?per_page=100&page=${lastPage}`);
  if (commits.at(-1)?.author?.login.toLowerCase() !== me) return false;
  const rules = await get<Rule[]>(token, `/repos/${repo}/rules/branches/${encodeURIComponent(pull.base.ref)}`).catch(() => []);
  return rules.some(rule => rule.type === 'pull_request' && rule.parameters?.require_last_push_approval === true);
}

// What a URL is, if this person can approve it - otherwise an error saying
// why not: merged, closed or a draft; their own; pushed to last by them where
// that rules them out; or a run with nothing waiting on them.
export async function lookUp(token: string, user: string, url: string): Promise<Target> {
  const target = parseTargetUrl(url);
  const me = user.toLowerCase();
  if (target.kind === 'pull-request') {
    const pull = await get<PullRequest>(token, `/repos/${target.repo}/pulls/${target.number}`);
    const what = `#${pull.number} in ${target.repo}`;
    if (pull.merged_at) throw new Error(`${what} is merged already`);
    if (pull.state !== 'open') throw new Error(`${what} is closed`);
    if (pull.draft) throw new Error(`${what} is a draft`);
    if (pull.user.login.toLowerCase() === me) throw new Error(`${what} is ${user}'s own, so ${user} can't approve it`);
    if (await pushedLastBy(token, me, pull)) throw new Error(`${user} pushed to ${what} last, so someone else has to approve it`);
    return { kind: 'pull-request', repo: target.repo, number: pull.number, title: pull.title, url: pull.html_url };
  }
  const [run, pending] = await Promise.all([
    get<Run>(token, `/repos/${target.repo}/actions/runs/${target.runId}`),
    get<PendingDeployment[]>(token, `/repos/${target.repo}/actions/runs/${target.runId}/pending_deployments`),
  ]);
  const environments = pending.filter(each => each.current_user_can_approve)
    .map(({ environment }) => ({ id: environment.id, name: environment.name }));
  if (!environments.length) throw new Error(`nothing in run ${run.run_number} of ${target.repo} is waiting on ${user}`);
  return {
    kind: 'deployment', repo: target.repo, runId: run.id, number: run.run_number,
    title: `${run.name}: ${run.display_title}`, url: run.html_url, environments,
  };
}
