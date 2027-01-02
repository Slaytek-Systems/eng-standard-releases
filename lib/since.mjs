// eng scan --since <file>: what changed between a saved eng scan --context --json and this scan. Both are the same
// document, so this compares them entry by entry and keeps nothing: the caller saves the file, and eng only reads it.
import fs from 'node:fs';

const isMap = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = v => (Array.isArray(v) ? v : []);
const at = entry => `${entry.domain ? `${entry.domain}/` : ''}${entry.area}`;
const ids = values => list(values).map(value => (isMap(value) ? value.id : value)).join(', ');

// A question on one line: why it is asked, what the files show and the picks on offer. The picks' own wording belongs to
// the release, not the repo, so a reworded option is no change.
const asked = q => [`${q.kind} ${at(q)}: ${q.note}`, ...(q.detected?.options?.length ? [`detected ${ids(q.detected.options)}`] : []),
  ...(q.detected?.outside_catalogue?.length ? [`outside catalogue ${ids(q.detected.outside_catalogue)}`] : []),
  ...(q.detected?.files?.length ? [`files ${ids(q.detected.files)}`] : []),
  ...(ids(q.defaults) ? [`picks ${ids(q.defaults)}`] : []), ...(ids(q.proven) ? [`proven ${ids(q.proven)}`] : [])].join('; ');
const where = entry => list(entry.where).map(({ workflow, jobs }) => `${workflow} (${list(jobs).join(', ')})`).join(', ');

// Each part of the document as [name, its entries, what makes two entries the same one, its line]. An entry whose line is
// the same is unchanged, so a count that only the calendar moves (days) and the commit HEAD is at stay out of a line.
const FACTS = ['repo', 'git', 'stack', 'verification', 'pstack', 'delivery', 'eng', 'subfolder', 'note'];
const SECTIONS = [
  ['advisories', doc => list(doc.advisories?.affected), e => `${e.package} ${e.where} ${e.source} ${e.id}`, e => `${e.package} ${e.version} (${e.where === '.' ? '' : `${e.where}/`}${e.source}): ${e.id}, ${e.severity}, fixed in ${e.fixed}`],
  ['advisories could not tell', doc => list(doc.advisories?.could_not_tell), e => `${e.package} ${e.where}`, e => `${e.package} (${e.where === '.' ? '' : `${e.where}/`}package.json)`],
  ['questions', doc => doc.questions, q => `${q.kind} ${at(q)}`, asked],
  ...['experimental', 'superseded'].map(name => [name, doc => list(doc[name]), e => `${at(e)}/${e.choice}`, e => `${at(e)}/${e.choice}`]),
  ['outside-catalogue', doc => list(doc.outside_catalogue), at, e => `${at(e)}: using ${e.using} (${e.reason})`],
  ['recheck due', doc => list(doc.recheck_due), e => `${at(e)}/${e.choice}`, e => `${at(e)}/${e.choice} (${e.state}): reviewed ${e.reviewed_on}`],
  ['native', doc => list(doc.native), at, at],
  ['carried over', doc => list(doc.carried_over), e => e.key, e => `decisions.${e.key}${e.answer ? ` (${e.answer})` : ''}: ${list(e.into).join(', ') || 'delete it'}`],
  ['traps', doc => list(doc.traps), id => id, id => id],
  ['workflow leads', doc => list(doc.leverage?.workflow_leads), e => `${e.kind} ${where(e)}`, e => `${e.kind} ${where(e)}: ${e.seen}`],
  ['upgrade gains', doc => list(doc.leverage?.gains), e => e.package, e => `${e.package} ${list(e.installed).map(i => `${i.version} (${list(i.where).join(', ')})`).join(', ')}: since ${list(e.rows).map(row => row.since).join(', ')}`],
  ['facts', doc => list(doc.repo).filter(line => FACTS.includes(/^([a-z]+): /.exec(line)?.[1])), line => line.slice(0, line.indexOf(':')),
    line => (line.startsWith('git: ') ? line.replace(/ at [0-9a-f]{7,40}\b/g, '') : line)],
];

// The saved document, or a one-line reason it cannot be compared.
export function readSnapshot(file, name, io = fs) {
  const fail = why => { throw new Error(`--since ${name}: ${why}; save one with: eng scan --context --json > <file>`); };
  let text, doc;
  try { text = io.readFileSync(file, 'utf8'); } catch { fail('cannot read it'); }
  try { doc = JSON.parse(text); } catch { fail('not JSON'); }
  if (!isMap(doc) || doc.version !== 1 || !Array.isArray(doc.repo) || !Array.isArray(doc.questions)) fail('not a document from eng scan --context --json');
  try { lines(doc); } catch { fail('not a document from eng scan --context --json'); }
  return doc;
}

// Each section's entries by key, as the line each one prints. Entries that share a key (two projects, say) stay apart.
function lines(doc) {
  return SECTIONS.map(([section, entries, key, line]) => {
    const out = new Map();
    for (const entry of entries(doc)) {
      let id = key(entry);
      while (out.has(id)) id += '\0';
      out.set(id, line(entry));
    }
    return [section, out];
  });
}

export function sinceJson(before, now, file) {
  const then = new Map(lines(before));
  const changes = lines(now).flatMap(([section, current]) => {
    const old = then.get(section);
    return [...[...current].filter(([key]) => !old.has(key)).map(([, text]) => ({ section, change: 'added', text })),
      ...[...current].filter(([key, text]) => old.has(key) && old.get(key) !== text).map(([key, text]) => ({ section, change: 'changed', text, was: old.get(key) })),
      ...[...old].filter(([key]) => !current.has(key)).map(([, text]) => ({ section, change: 'removed', text }))];
  });
  return { version: 1, since: { file, root: before.repo[0] ?? null, eng: before.eng ?? null }, root: now.repo[0], eng: now.eng, changes };
}

const MARK = { added: '+', changed: '~', removed: '-' };
export function sinceLines(before, now, file) {
  const { since, root, eng, changes } = sinceJson(before, now, file);
  const out = [root, `since ${file}: ${changes.length} changes.`];
  if (since.root !== root) out.push(`note: the file was saved from another folder (${since.root}).`);
  if (since.eng !== eng) out.push(`note: the file is from eng ${since.eng ?? 'before 0.74.0'} and this is ${eng}, so a change may come from the release, not the repo.`);
  let section;
  for (const change of changes) {
    if (change.section !== section) out.push('', `${section = change.section}:`);
    out.push(`  ${MARK[change.change]} ${change.text}`, ...(change.was ? [`    was: ${change.was}`] : []));
  }
  out.push('', changes.length ? '+ new, ~ changed, - gone. The whole report: eng scan --context.' : 'Nothing to review again. The whole report: eng scan --context.');
  return out;
}
