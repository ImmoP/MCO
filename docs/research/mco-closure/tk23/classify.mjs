// Intent/form classifier for one bash command. Kept beside the report so every number is
// reproducible from corpus2.json without re-reading journals.
const sh = (c) => c.replace(/\s+/g, ' ').trim();

export function sig(cmd) {
  let c = sh(cmd).replace(/^(?:cd [^&;]+ && )+/g, '');
  c = c.replace(/^(?:[A-Z_][A-Z0-9_]*=\S+ )+/g, '');
  c = c.replace(/^timeout \d+ /, '');
  const t = c.split(/[\s;|&]+/).filter(Boolean);
  const h = t[0] ?? '';
  const sub = t[1] ?? '';
  const is = (re) => re.test(h);
  // a heredoc body that mentions "test" is not a test run; the script decides what it does
  if (/<<\s*['"]?\w+/.test(c)) return /^(?:node|bun|python|python3|py)\b/.test(h) ? 'code:script' : 'other:' + h;
  if (/'-[cC]'/.test(c) || /node -[e]/.test(c)) return 'code:inline';
  if (is(/^(node|bun|deno|python|python3|py|ruby|go|dotnet|java)$/) && /test/.test(c)) return 'test:run';
  if (is(/^(pytest|jest|vitest|mocha|phpunit|rspec|ctest|tox|nox)$/)) return 'test:run';
  if (is(/^(npm|pnpm|yarn|bun)$/) && /^(test|t)$/.test(sub)) return 'test:run';
  if (is(/^(npm|pnpm|yarn|bun)$/) && /^(run )?(build|compile)$/.test(t.slice(1, 3).join(' '))) return 'build:run';
  if (is(/^(tsc|make|cmake|ninja|cargo|gradle|mvn|go)$/) && /(build|compile|tsc|make)/.test(c)) return 'build:run';
  if (is(/^tsc$/)) return 'build:run';
  if (is(/^(eslint|ruff|flake8|pylint|mypy|pyright|clippy)$/)) return 'lint:run';
  if (is(/^(npm|pnpm|yarn|bun)$/) && /^(run )?(lint|typecheck|check)$/.test(t.slice(1, 3).join(' '))) return 'lint:run';
  if (is(/^git$/)) return 'vcs:' + (sub || 'status');
  if (is(/^(ls|dir|tree)$/) || /^find /.test(c)) return 'fs:list';
  if (is(/^(rg|grep|ag|ack)$/)) return 'fs:search';
  if (is(/^(cat|type|head|tail|less|more)$/)) return 'fs:read';
  if (is(/^(node|npm|pnpm|yarn|bun|pip|pip3|uv|cargo|go)$/) && /^(install|add|i|sync|ci)$/.test(sub)) return 'pkg:install';
  if (is(/^(node|bun)$/) && /\.(m?js|cjs|ts)$/.test(c)) return 'code:run-file';
  if (is(/^(curl|wget|invoke-webrequest)$/)) return 'net:fetch';
  if (/^npm (view|info|ls|outdated)$/.test(c)) return 'pkg:inspect';
  return 'other:' + h;
}

export function form(cmd) {
  let c = sh(cmd).replace(/^(?:cd [^&;]+ && )+/g, '');
  c = c.replace(/^(?:[A-Z_][A-Z0-9_]*=\S+ )+/g, '');
  return c.slice(0, 120);
}
