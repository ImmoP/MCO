import { readFileSync } from 'node:fs';
const F = JSON.parse(readFileSync('final.json', 'utf8'));
console.log('priced spend total from final.json holdout:', JSON.stringify(F.holdout.test.usd));
