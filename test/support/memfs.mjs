// An in-memory file system with the slice of node:fs that eng scan reads through (lstatSync, statSync, readFileSync,
// readdirSync, readlinkSync, realpathSync), and an audit wrapper that logs every path read and throws on anything else.
// Paths are absolute POSIX paths. A spec maps each path to file text (string or Buffer), { link: target } or { dir: true };
// every parent folder is implied.
import path from 'node:path';

const fail = (code, op, p) => Object.assign(new Error(`${code}: ${op} '${p}'`), { code, syscall: op, path: p });

export function memfs(spec = {}) {
  const nodes = new Map([['/', { type: 'dir' }]]);
  const put = (p, node) => {
    const abs = path.posix.resolve('/', p);
    for (let dir = path.posix.dirname(abs); !nodes.has(dir); dir = path.posix.dirname(dir)) nodes.set(dir, { type: 'dir' });
    nodes.set(abs, node);
  };
  for (const [p, value] of Object.entries(spec)) {
    if (typeof value === 'string' || Buffer.isBuffer(value)) put(p, { type: 'file', data: Buffer.from(value) });
    else if (value?.link !== undefined) put(p, { type: 'link', target: value.link });
    else if (value?.dir) put(p, { type: 'dir' });
    else throw new Error(`memfs: bad entry for ${p}`);
  }
  // The node a path names, links in parent folders followed, the last one followed only when follow is set.
  const resolve = (p, follow, op, hops = 0) => {
    const parts = path.posix.resolve('/', String(p)).split('/').filter(Boolean);
    let at = '/';
    for (let i = 0; i < parts.length; i++) {
      const dir = nodes.get(at);
      if (!dir) throw fail('ENOENT', op, p);
      if (dir.type !== 'dir') throw fail('ENOTDIR', op, p);
      const next = path.posix.join(at, parts[i]);
      const node = nodes.get(next);
      if (!node) throw fail('ENOENT', op, p);
      if (node.type === 'link' && (i < parts.length - 1 || follow)) {
        if (hops >= 40) throw fail('ELOOP', op, p);
        const target = path.posix.resolve(at, node.target);
        const rest = parts.slice(i + 1);
        return resolve(path.posix.join(target, ...rest), follow, op, hops + 1);
      }
      at = next;
    }
    return { at, node: nodes.get(at) };
  };
  const stat = node => ({
    isFile: () => node.type === 'file', isDirectory: () => node.type === 'dir', isSymbolicLink: () => node.type === 'link',
    size: node.data?.length ?? 0,
  });
  const children = at => [...nodes.keys()].filter(key => key !== at && path.posix.dirname(key) === at).sort();
  return {
    nodes,
    lstatSync: p => stat(resolve(p, false, 'lstat').node),
    statSync: p => stat(resolve(p, true, 'stat').node),
    readFileSync: (p, encoding) => {
      const { node } = resolve(p, true, 'open');
      if (node.type === 'dir') throw fail('EISDIR', 'read', p);
      return encoding ? node.data.toString(encoding) : Buffer.from(node.data);
    },
    readdirSync: (p, options) => {
      const { at, node } = resolve(p, true, 'scandir');
      if (node.type !== 'dir') throw fail('ENOTDIR', 'scandir', p);
      return children(at).map(key => {
        const name = path.posix.basename(key);
        if (!options?.withFileTypes) return name;
        const child = nodes.get(key);
        return { name, isFile: () => child.type === 'file', isDirectory: () => child.type === 'dir', isSymbolicLink: () => child.type === 'link' };
      });
    },
    readlinkSync: p => {
      const { node } = resolve(p, false, 'readlink');
      if (node.type !== 'link') throw fail('EINVAL', 'readlink', p);
      return node.target;
    },
    realpathSync: p => resolve(p, true, 'realpath').at,
  };
}

// The reads eng scan may make, and nothing else: every call is logged as [method, path]; a method outside the read set
// (a write, a delete, an open for writing, a watch) throws, so a test fails the moment scan reaches for one.
export const READ_METHODS = new Set(['lstatSync', 'statSync', 'readFileSync', 'readdirSync', 'readlinkSync', 'realpathSync']);
export function audited(io) {
  const log = [];
  const proxy = new Proxy(io, {
    get(target, key) {
      if (typeof key !== 'string') return target[key];
      if (READ_METHODS.has(key)) {
        return (p, ...rest) => {
          log.push([key, String(p)]);
          return target[key](p, ...rest);
        };
      }
      if (typeof target[key] === 'function' || /Sync$|^(?:write|append|rm|unlink|mkdir|rename|copy|cp|create|open|chmod|chown|symlink|link|truncate|utimes|watch)/.test(key))
        throw new Error(`eng scan reached for fs.${key}: only reads are allowed`);
      return target[key];
    },
    set(_, key) { throw new Error(`eng scan tried to set fs.${String(key)}`); },
  });
  return { io: proxy, log };
}
