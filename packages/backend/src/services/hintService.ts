import type OpenAI from 'openai';
import { getRedis } from '../lib/redis';
import { groqChat } from '../lib/groq';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface HintIssueData {
  title:                string;
  source:               'github' | 'sonarqube';
  body:                 string | null;
  sonarqube_type?:      string | null;
  sonarqube_file?:      string | null;
  sonarqube_component?: string | null;
}

// ─── Prompt builders ─────────────────────────────────────────────────────────

function issueContext(issue: HintIssueData): string {
  return [
    `Type: ${issue.sonarqube_type ?? 'GitHub Issue'}`,
    `Title: ${issue.title}`,
    `File: ${issue.sonarqube_file ?? 'N/A'}`,
    `Details: ${issue.body ?? issue.sonarqube_component ?? 'No details provided'}`,
  ].join('\n');
}

const MENTOR_BASE =
  'You are a helpful coding mentor for college students learning open source contribution. ' +
  'Explain code issues in plain, friendly English.';

function buildMessages(
  issue: HintIssueData,
  level: 1 | 2 | 3,
): OpenAI.Chat.ChatCompletionMessageParam[] {
  const ctx = issueContext(issue);

  if (level === 1) {
    return [
      {
        role:    'system',
        content: `${MENTOR_BASE} Be concise (max 3 sentences). No code snippets.`,
      },
      {
        role:    'user',
        content:
          `Explain this issue to a student:\n${ctx}\n` +
          'Explain what it is and why it matters. Do not tell them how to fix it.',
      },
    ];
  }

  if (level === 2) {
    return [
      {
        role:    'system',
        content:
          `${MENTOR_BASE} Max 4 sentences. You may mention file names ` +
          'and function names but NO code fixes.',
      },
      {
        role:    'user',
        content:
          `A student wants to fix this issue:\n${ctx}\n` +
          'Tell them which file to look at, what part of the code, ' +
          'and what concept is involved. Do not give the solution.',
      },
    ];
  }

  // level === 3
  return [
    {
      role:    'system',
      content:
        `${MENTOR_BASE} You may now include a small pseudocode or code direction. ` +
        'Max 6 sentences.',
    },
    {
      role:    'user',
      content:
        `The student has looked at the code and needs a fix direction:\n${ctx}\n` +
        'Give them a concrete direction on how to fix it. ' +
        'You can include a short code snippet if it helps.',
    },
  ];
}

// ─── Model ────────────────────────────────────────────────────────────────────

/** Any Groq chat model id; GROQ_MODEL overrides the default. */
const HINT_MODEL = process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant';

/**
 * Length settings for the model. Reasoning models (gpt-oss) think before answering and the thinking
 * counts toward the token limit: at 300 tokens their hints were cut off mid-sentence. For them, keep
 * the thinking short, leave it out of the reply, and allow room for it.
 */
function modelOptions(model: string): Record<string, unknown> {
  if (/gpt-oss/i.test(model)) {
    return { max_completion_tokens: 1024, reasoning_effort: 'low', include_reasoning: false };
  }
  return { max_tokens: 300 };
}

// ─── Public API ───────────────────────────────────────────────────────────────

const HINT_TTL = 7 * 24 * 60 * 60; // 7 days

export async function generateHint(
  issue:     HintIssueData,
  issueId:   string,
  hintLevel: 1 | 2 | 3,
): Promise<{ text: string; cached: boolean }> {
  const cacheKey = `hint:${issueId}:${hintLevel}`;

  // Check Redis cache first
  try {
    const redis = await getRedis();
    const hit   = await redis.get(cacheKey);
    if (hit) return { text: hit, cached: true };
  } catch {
    // Redis unavailable — fall through to Groq
  }

  // Uses GROQ_API_KEY, then GROQ_API_KEY_2, … when a key runs out (lib/groq.ts).
  const response = await groqChat({
    model:    HINT_MODEL,
    messages: buildMessages(issue, hintLevel),
    ...modelOptions(HINT_MODEL),
  } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming); // include_reasoning is a Groq extension

  const text = response.choices[0]?.message?.content ?? '';

  // Store in Redis — best-effort, never block the response
  try {
    const redis = await getRedis();
    await redis.setEx(cacheKey, HINT_TTL, text);
  } catch {
    // ignore
  }

  return { text, cached: false };
}
