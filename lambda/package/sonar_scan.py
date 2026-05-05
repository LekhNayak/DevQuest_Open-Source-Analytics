import json, os, redis, hashlib, requests, subprocess, tempfile, shutil

r = redis.Redis(
    host=os.environ['REDIS_HOST'],
    port=6379,
    decode_responses=True
)

SONAR_TOKEN = os.environ['SONAR_TOKEN']
SONAR_ORG   = os.environ['SONAR_ORG']

def create_project(project_key, project_name):
    requests.post(
        'https://sonarcloud.io/api/projects/create',
        auth=(SONAR_TOKEN, ''),
        data={
            'name':         project_name,
            'project':      project_key,
            'organization': SONAR_ORG,
            'visibility':   'public'
        }
    )

def fetch_all_issues(project_key):
    issues = []
    page = 1
    while True:
        resp = requests.get(
            'https://sonarcloud.io/api/issues/search',
            params={
                'componentKeys': project_key,
                'ps':            500,
                'p':             page,
                'resolved':      'false',
            },
            auth=(SONAR_TOKEN, '')
        )
        data = resp.json()
        for issue in data['issues']:
            issues.append({
                'rule':     issue.get('rule'),
                'severity': issue.get('severity'),
                'type':     issue.get('type'),
                'file':     issue.get('component', '').split(':')[-1],
                'line':     issue.get('line'),
                'message':  issue.get('message'),
                'effort':   issue.get('effort'),
                'status':   issue.get('status'),
                'tags':     issue.get('tags', []),
            })
        if page * 500 >= data.get('total', 0):
            break
        page += 1
    return issues

def fetch_metrics(project_key):
    resp = requests.get(
        'https://sonarcloud.io/api/measures/component',
        params={
            'component':  project_key,
            'metricKeys': 'bugs,vulnerabilities,code_smells,coverage,duplicated_lines_density,ncloc,security_hotspots'
        },
        auth=(SONAR_TOKEN, '')
    )
    data = resp.json()
    if 'component' not in data:
        return {}
    return {m['metric']: m['value'] for m in data['component']['measures']}

def handler(event, context):
    repo_url     = event['repo_url']
    repo_name    = repo_url.rstrip('/').split('/')[-1]
    project_key  = f"{SONAR_ORG}_{repo_name}"
    cache_key    = f"scan:{hashlib.md5(repo_url.encode()).hexdigest()}"

    # Return cache if exists
    cached = r.get(cache_key)
    if cached:
        return {'statusCode': 200, 'body': json.loads(cached), 'source': 'cache'}

    # Create project on SonarCloud if not exists
    create_project(project_key, repo_name)

    # Fetch existing analysis results
    issues  = fetch_all_issues(project_key)
    metrics = fetch_metrics(project_key)

    by_file = {}
    for issue in issues:
        f = issue['file'] or 'unknown'
        by_file.setdefault(f, []).append(issue)

    result = {
        'repo':         repo_url,
        'project_key':  project_key,
        'metrics':      metrics,
        'by_file':      by_file,
        'total_issues': len(issues),
        'issues':       issues,
    }

    r.setex(cache_key, 86400, json.dumps(result))

    return {'statusCode': 200, 'body': result, 'source': 'fresh'}