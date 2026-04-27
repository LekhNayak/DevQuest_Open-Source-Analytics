// Standard GitHub language colors — subset of the most common languages
export const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript:   '#3178c6',
  JavaScript:   '#f1e05a',
  Python:       '#3572a5',
  Java:         '#b07219',
  Go:           '#00add8',
  Rust:         '#dea584',
  'C++':        '#f34b7d',
  C:            '#555555',
  'C#':         '#178600',
  Ruby:         '#701516',
  PHP:          '#4f5d95',
  Swift:        '#f05138',
  Kotlin:       '#a97bff',
  Dart:         '#00b4ab',
  CSS:          '#563d7c',
  SCSS:         '#c6538c',
  HTML:         '#e34c26',
  Shell:        '#89e051',
  Bash:         '#89e051',
  Vue:          '#41b883',
  Svelte:       '#ff3e00',
  Elixir:       '#6e4a7e',
  Haskell:      '#5e5086',
  Scala:        '#c22d40',
  R:            '#198ce7',
  Lua:          '#000080',
  PowerShell:   '#012456',
  Dockerfile:   '#384d54',
  YAML:         '#cb171e',
  Makefile:     '#427819',
};

interface Language {
  language: string;
  percentage: number;
  color?: string;
}

interface LanguageBarProps {
  languages: Language[];
  className?: string;
}

export default function LanguageBar({ languages, className }: LanguageBarProps) {
  if (!languages.length) return null;

  const sorted = [...languages].sort((a, b) => b.percentage - a.percentage);

  return (
    <div className={className}>
      {/* Segmented bar */}
      <div className="flex h-2 rounded-full overflow-hidden gap-0.5">
        {sorted.map(({ language, percentage, color }) => (
          <div
            key={language}
            title={`${language} ${percentage.toFixed(1)}%`}
            className="h-full rounded-sm"
            style={{
              width: `${percentage}%`,
              backgroundColor: color ?? LANGUAGE_COLORS[language] ?? '#8b949e',
            }}
          />
        ))}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 mt-2">
        {sorted.map(({ language, percentage, color }) => (
          <div key={language} className="flex items-center gap-1.5 text-xs text-gh-muted">
            <span
              className="h-2.5 w-2.5 rounded-full flex-shrink-0"
              style={{ backgroundColor: color ?? LANGUAGE_COLORS[language] ?? '#8b949e' }}
            />
            <span className="text-gh-text font-medium">{language}</span>
            <span>{percentage.toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
