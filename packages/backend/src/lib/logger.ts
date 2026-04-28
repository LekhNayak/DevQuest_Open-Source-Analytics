const C = {
  reset:  '\x1b[0m',
  dim:    '\x1b[2m',
  red:    '\x1b[31m',
  green:  '\x1b[32m',
  yellow: '\x1b[33m',
  blue:   '\x1b[34m',
  magenta:'\x1b[35m',
  cyan:   '\x1b[36m',
  white:  '\x1b[37m',
  bgRed:  '\x1b[41m',
} as const;

function tag(color: string, label: string): string {
  return `${color}[${label}]${C.reset}`;
}

function ts(): string {
  return `${C.dim}${new Date().toTimeString().slice(0, 8)}${C.reset}`;
}

export const log = {
  server: (msg: string) =>
    console.log(`${ts()} ${tag(C.green,   'SERVER'  )} ${msg}`),

  db: (msg: string) =>
    console.log(`${ts()} ${tag(C.cyan,    'DB'      )} ${msg}`),

  redis: (msg: string) =>
    console.log(`${ts()} ${tag(C.magenta, 'REDIS'   )} ${msg}`),

  github: (msg: string) =>
    console.log(`${ts()} ${tag(C.blue,    'GITHUB'  )} ${msg}`),

  queue: (msg: string) =>
    console.log(`${ts()} ${tag(C.yellow,  'QUEUE'   )} ${msg}`),

  hint: (msg: string) =>
    console.log(`${ts()} ${tag(C.cyan,    'HINT'    )} ${msg}`),

  warn: (label: string, msg: string) =>
    console.warn(`${ts()} ${tag(C.yellow, label     )} ${C.yellow}${msg}${C.reset}`),

  error: (label: string, msg: string) =>
    console.error(`${ts()} ${tag(C.red,   label     )} ${C.red}${msg}${C.reset}`),

  http: (method: string, url: string, status: number, ms: string) => {
    const color = status >= 500 ? C.red : status >= 400 ? C.yellow : C.green;
    console.log(`${ts()} ${tag(C.blue, 'HTTP')} ${method} ${url} ${color}${status}${C.reset} ${C.dim}${ms}ms${C.reset}`);
  },
};
