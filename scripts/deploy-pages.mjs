// Publishes dist/ to the gh-pages branch (GitHub Pages, "deploy from branch").
// Usage: npm run deploy   (needs push access to `origin`)
import { execSync } from 'node:child_process';
import fs from 'node:fs';
const run = (c, o = {}) => execSync(c, { stdio: 'inherit', ...o });
const remote = process.env.DEPLOY_REMOTE || 'origin';
fs.writeFileSync('dist/.nojekyll', '');
run('git init -q -b gh-pages', { cwd: 'dist' });
run('git add -A', { cwd: 'dist' });
run('git -c user.name=axis-deploy -c user.email=deploy@users.noreply.github.com commit -qm "Deploy"', { cwd: 'dist' });
const url = execSync(`git remote get-url ${remote}`).toString().trim();
run(`git push -f ${url.replace(/'/g, '')} gh-pages:gh-pages`, { cwd: 'dist' });
fs.rmSync('dist/.git', { recursive: true, force: true });
