// An older release's standard/ folder, whose files were YAML up to 0.68, rewritten in place as the JSON lib/catalogue.mjs
// reads, so a test can compare this release with a tag. Call it only on a test's own copy.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export function toJson(standard) {
  for (const file of fs.readdirSync(standard, { recursive: true }).filter(name => name.endsWith('.yml'))) {
    const from = path.join(standard, file);
    fs.writeFileSync(from.replace(/\.yml$/, '.json'), JSON.stringify(YAML.parse(fs.readFileSync(from, 'utf8'))));
    fs.rmSync(from);
  }
}
