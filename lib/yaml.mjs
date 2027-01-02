// A repo's own YAML (eng.config.yml, workflows, pnpm-workspace.yaml, .sops.yaml), parsed with the yaml package. eng's own
// catalogue is JSON, so eng catalogue never loads the package. eng scan loads it before it reads anything (lib/cli.mjs):
// the scan reads a file that does not parse as an empty one, and a package that is not there must stop it instead. A text
// that does not parse throws, as YAML.parse does.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const loadYaml = () => require('yaml');
export const parseYaml = text => (text ? loadYaml().parse(text, { logLevel: 'error' }) : null);
