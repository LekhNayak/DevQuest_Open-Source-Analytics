import path from 'path';
import dotenv from 'dotenv';
import { pool } from './client';

dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const SEED_REPOS = [
  {
    github_id: 10270250,
    owner: 'facebook',
    name: 'react',
    full_name: 'facebook/react',
    description: 'The library for web and native user interfaces.',
    language: 'JavaScript',
    stars: 228000,
    forks: 46700,
    watchers: 6700,
    open_issues_count: 900,
    license: 'MIT',
    topics: ['declarative', 'efficient', 'flexible', 'javascript', 'library', 'ui'],
    default_branch: 'main',
    homepage: 'https://react.dev',
    github_url: 'https://github.com/facebook/react',
  },
  {
    github_id: 8190390,
    owner: 'expressjs',
    name: 'express',
    full_name: 'expressjs/express',
    description: 'Fast, unopinionated, minimalist web framework for node.',
    language: 'JavaScript',
    stars: 65000,
    forks: 15500,
    watchers: 2000,
    open_issues_count: 170,
    license: 'MIT',
    topics: ['javascript', 'nodejs', 'web-framework'],
    default_branch: 'master',
    homepage: 'https://expressjs.com',
    github_url: 'https://github.com/expressjs/express',
  },
  {
    github_id: 116653598,
    owner: 'vercel',
    name: 'next.js',
    full_name: 'vercel/next.js',
    description: 'The React Framework for the Web.',
    language: 'TypeScript',
    stars: 127000,
    forks: 27000,
    watchers: 3400,
    open_issues_count: 2900,
    license: 'MIT',
    topics: ['blog', 'compiler', 'hybrid', 'nextjs', 'react', 'ssr', 'static'],
    default_branch: 'canary',
    homepage: 'https://nextjs.org',
    github_url: 'https://github.com/vercel/next.js',
  },
  {
    github_id: 41986369,
    owner: 'vitejs',
    name: 'vite',
    full_name: 'vitejs/vite',
    description: 'Next generation frontend tooling. It\'s fast!',
    language: 'TypeScript',
    stars: 68000,
    forks: 6200,
    watchers: 1100,
    open_issues_count: 420,
    license: 'MIT',
    topics: ['build-tool', 'dev-server', 'esmodules', 'frontend', 'hmr', 'vite'],
    default_branch: 'main',
    homepage: 'https://vite.dev',
    github_url: 'https://github.com/vitejs/vite',
  },
  {
    github_id: 139426350,
    owner: 'tailwindlabs',
    name: 'tailwindcss',
    full_name: 'tailwindlabs/tailwindcss',
    description: 'A utility-first CSS framework for rapid UI development.',
    language: 'JavaScript',
    stars: 83000,
    forks: 4200,
    watchers: 1400,
    open_issues_count: 60,
    license: 'MIT',
    topics: ['css', 'css-framework', 'design', 'tailwind', 'utility-first'],
    default_branch: 'next',
    homepage: 'https://tailwindcss.com',
    github_url: 'https://github.com/tailwindlabs/tailwindcss',
  },
  {
    github_id: 1141960251,
    owner: 'the404packet',
    name: 'beetle',
    full_name: 'the404packet/beetle',
    description: null,
    language: 'Shell',
    stars: 1,
    forks: 0,
    watchers: 1,
    open_issues_count: 2,
    license: 'MIT',
    topics: [],
    default_branch: 'main',
    homepage: null,
    github_url: 'https://github.com/the404packet/beetle',
  },
];

async function seed() {
  const client = await pool.connect();

  try {
    console.log('Seeding repos…');

    for (const repo of SEED_REPOS) {
      await client.query(
        `INSERT INTO repos (
          github_id, owner, name, full_name, description, language,
          stars, forks, watchers, open_issues_count, license, topics,
          default_branch, homepage, github_url
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
        ) ON CONFLICT (full_name) DO UPDATE SET
          stars             = EXCLUDED.stars,
          forks             = EXCLUDED.forks,
          watchers          = EXCLUDED.watchers,
          open_issues_count = EXCLUDED.open_issues_count,
          updated_at        = NOW()`,
        [
          repo.github_id,
          repo.owner,
          repo.name,
          repo.full_name,
          repo.description,
          repo.language,
          repo.stars,
          repo.forks,
          repo.watchers,
          repo.open_issues_count,
          repo.license,
          repo.topics,
          repo.default_branch,
          repo.homepage,
          repo.github_url,
        ],
      );
      console.log(`  upserted  ${repo.full_name}`);
    }

    console.log('\nSeed complete.');
  } catch (err) {
    console.error('Seed failed:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
