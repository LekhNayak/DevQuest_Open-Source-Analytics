// ─── Types ────────────────────────────────────────────────────────────────────

export interface SonarIssue {
  external_id:         string;
  source:              'sonarqube';
  title:               string;
  body:                string | null;
  state:               'open';
  labels:              Array<{ name: string; color: string }>;
  assignees:           [];
  author_username:     string | null;
  author_avatar_url:   string | null;
  github_url:          string | null;
  comment_count:       number;
  created_at:          string;
  updated_at:          string;
  closed_at:           null;
  sonarqube_type:      string;
  sonarqube_severity:  string;
  sonarqube_file:      string;
  sonarqube_line:      number;
  sonarqube_component: string;
}

export type ScanStatus = 'PENDING' | 'IN_PROGRESS' | 'SUCCESS' | 'FAILED';

// ─── Stub data helpers ───────────────────────────────────────────────────────

const MOCK_ISSUES: Omit<SonarIssue, 'external_id' | 'created_at' | 'updated_at'>[] = [
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'BUG', sonarqube_severity: 'CRITICAL',
    sonarqube_file: 'src/services/authService.ts',
    sonarqube_line: 42,
    sonarqube_component: 'com.example:project:src/services/authService.ts',
    title: 'Null pointer dereference: "user" can be null here',
    body: 'The object "user" can be null on line 42. A NullPointerException could be thrown at runtime.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'CODE_SMELL', sonarqube_severity: 'MAJOR',
    sonarqube_file: 'src/utils/helpers.ts',
    sonarqube_line: 87,
    sonarqube_component: 'com.example:project:src/utils/helpers.ts',
    title: 'Cognitive Complexity of 24 is too high (max 15)',
    body: 'Refactor this function to reduce its Cognitive Complexity from 24 to the 15 allowed.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'VULNERABILITY', sonarqube_severity: 'BLOCKER',
    sonarqube_file: 'src/routes/upload.ts',
    sonarqube_line: 23,
    sonarqube_component: 'com.example:project:src/routes/upload.ts',
    title: 'Change this code to not construct SQL queries directly from user input',
    body: 'User-controlled data is used directly in an SQL query without sanitization. This is susceptible to SQL injection.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'CODE_SMELL', sonarqube_severity: 'MINOR',
    sonarqube_file: 'src/components/Dashboard.tsx',
    sonarqube_line: 156,
    sonarqube_component: 'com.example:project:src/components/Dashboard.tsx',
    title: 'Remove this useless assignment to local variable "temp"',
    body: 'The value assigned to "temp" on line 156 is never used. Remove this useless assignment.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'BUG', sonarqube_severity: 'MAJOR',
    sonarqube_file: 'src/lib/redis.ts',
    sonarqube_line: 31,
    sonarqube_component: 'com.example:project:src/lib/redis.ts',
    title: 'Either re-interrupt this method or rethrow the caught InterruptedException',
    body: 'InterruptedException caught at line 31 is swallowed and the interrupted flag is not restored.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'VULNERABILITY', sonarqube_severity: 'CRITICAL',
    sonarqube_file: 'src/auth/passport.ts',
    sonarqube_line: 18,
    sonarqube_component: 'com.example:project:src/auth/passport.ts',
    title: 'Make sure this weak hash algorithm is not used in a security context',
    body: 'MD5 is a weak hash algorithm and should not be used for cryptographic purposes. Use SHA-256 or stronger.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'CODE_SMELL', sonarqube_severity: 'INFO',
    sonarqube_file: 'src/db/migrate.ts',
    sonarqube_line: 9,
    sonarqube_component: 'com.example:project:src/db/migrate.ts',
    title: 'Add a nested comment explaining why this method is empty',
    body: 'This method body is empty. Add a comment to explain the intention, or throw an UnsupportedOperationException if this is not intended.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'BUG', sonarqube_severity: 'MAJOR',
    sonarqube_file: 'src/queues/repoSyncQueue.ts',
    sonarqube_line: 54,
    sonarqube_component: 'com.example:project:src/queues/repoSyncQueue.ts',
    title: 'Promise returned by async function is not handled',
    body: 'The Promise returned by this async call on line 54 is not handled. Add await or .catch() to handle potential rejections.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'CODE_SMELL', sonarqube_severity: 'MAJOR',
    sonarqube_file: 'src/services/githubService.ts',
    sonarqube_line: 203,
    sonarqube_component: 'com.example:project:src/services/githubService.ts',
    title: 'Refactor this function to not have too many parameters (8 params, max 7)',
    body: 'This function has 8 parameters which is greater than the maximum authorized (7). Reduce the number of parameters.',
  },
  {
    source: 'sonarqube', state: 'open', labels: [], assignees: [],
    author_username: null, author_avatar_url: null, github_url: null,
    comment_count: 0, closed_at: null,
    sonarqube_type: 'VULNERABILITY', sonarqube_severity: 'MAJOR',
    sonarqube_file: 'src/utils/webhookVerifier.ts',
    sonarqube_line: 7,
    sonarqube_component: 'com.example:project:src/utils/webhookVerifier.ts',
    title: 'Make sure that this HMAC verification cannot be bypassed',
    body: 'Ensure the signature comparison uses a constant-time algorithm to prevent timing attacks.',
  },
];

// ─── Service ──────────────────────────────────────────────────────────────────

class SonarQubeService {
  // Real version: POST {SONARQUBE_URL}/api/ce/submit with projectKey + token
  async triggerScan(repoFullName: string): Promise<{ taskId: string }> {
    void repoFullName;
    return { taskId: `stub-task-${Date.now()}` };
  }

  // Real version: GET {SONARQUBE_URL}/api/ce/task?id={taskId} and poll until status is terminal
  async getScanStatus(taskId: string): Promise<ScanStatus> {
    void taskId;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return 'SUCCESS';
  }

  // Real version: GET {SONARQUBE_URL}/api/issues/search?projectKeys={projectKey}&ps=500
  async getIssues(projectKey: string): Promise<SonarIssue[]> {
    void projectKey;
    const now = new Date().toISOString();
    // Return a random 8–12 issue slice from the pool so results feel varied
    const count = 8 + Math.floor(Math.random() * 5);
    const shuffled = [...MOCK_ISSUES].sort(() => Math.random() - 0.5).slice(0, count);

    return shuffled.map((issue, idx) => ({
      ...issue,
      external_id: `sonar-${Date.now()}-${idx}`,
      created_at:  now,
      updated_at:  now,
    }));
  }
}

export const sonarqubeService = new SonarQubeService();
