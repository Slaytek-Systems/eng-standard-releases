// A stand-in for the `e2e` package, for the Track A oracle only: it runs a test file's journey without a browser or a
// model and logs every step. Locators accept any chain (`getByRole(...).filter(...).first()`); an action, a read, a
// `waitFor` and a matcher on `expect(locator)` are logged as such. An `agent.*` call is logged and does nothing, since a
// live agent step is exactly what a keyless gate must not have. Node stdlib only.
export const log = [];
export const tests = [];

const LOCATOR = Symbol('locator');
const ACTIONS = new Set(['click', 'dblclick', 'fill', 'type', 'press', 'pressSequentially', 'check', 'uncheck', 'selectOption', 'setInputFiles', 'hover', 'tap', 'clear', 'submit']);
const READS = { textContent: '', innerText: '', innerHTML: '', inputValue: '', getAttribute: null, isVisible: false, isEnabled: false, isChecked: false, count: 0, allTextContents: [], allInnerTexts: [] };

// A plain copy of the arguments a step was called with: strings, numbers and plain objects; a RegExp as its source.
const plain = value => (value instanceof RegExp ? `/${value.source}/` : Array.isArray(value) ? value.map(plain)
  : value && typeof value === 'object' && !value[LOCATOR] ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]))
    : value?.[LOCATOR] ? { locator: value[LOCATOR] } : value);

function locator(chain) {
  return new Proxy(function locatorStub() {}, {
    get(_, prop) {
      if (prop === LOCATOR) return chain;
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      return (...args) => {
        const next = [...chain, { name: prop, args: plain(args) }];
        if (ACTIONS.has(prop)) { log.push({ type: 'action', method: prop, chain: next }); return Promise.resolve(); }
        if (prop === 'waitFor') { log.push({ type: 'confirm', how: 'waitFor', chain: next, negated: args[0]?.state === 'hidden' || args[0]?.state === 'detached' }); return Promise.resolve(); }
        if (prop in READS) { log.push({ type: 'read', method: prop, chain: next }); return Promise.resolve(READS[prop]); }
        return locator(next);
      };
    },
  });
}

// expect(locator).toX(...) is a confirming check; expect(value).toX(...) and expect.poll are not.
function matchers(subject, negated, how) {
  return new Proxy({}, {
    get(_, prop) {
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (prop === 'not') return matchers(subject, !negated, how);
      if (prop === 'resolves' || prop === 'rejects') return matchers(subject, negated, how);
      return (...args) => {
        const isLocator = Boolean(subject?.[LOCATOR]) && how === 'expect';
        log.push({ type: isLocator ? 'confirm' : 'value-check', how, matcher: prop, chain: isLocator ? subject[LOCATOR] : [], args: plain(args), negated });
        return Promise.resolve();
      };
    },
  });
}

export const expect = Object.assign((subject, _message) => matchers(subject, false, 'expect'), {
  soft: (subject, _message) => matchers(subject, false, 'expect'),
  poll: (fn, _options) => matchers(fn, false, 'poll'),
  configure: () => expect,
});

const agent = new Proxy({}, {
  get(_, prop) {
    if (typeof prop === 'symbol' || prop === 'then') return undefined;
    return (...args) => { log.push({ type: 'agent', method: prop, args: plain(args) }); return Promise.resolve(prop === 'extract' ? {} : undefined); };
  },
});

// Any other fixture (`app`, `request`, `session`, ...) accepts every call and logs it.
const fixture = name => new Proxy({}, {
  get(_, prop) {
    if (typeof prop === 'symbol' || prop === 'then') return undefined;
    return (...args) => { log.push({ type: 'fixture', fixture: name, method: prop, args: plain(args) }); return Promise.resolve(fixture(`${name}.${prop}`)); };
  },
});

export const fixtures = new Proxy({}, {
  get(_, prop) {
    if (prop === 'screen' || prop === 'page') return locator([]);
    if (prop === 'agent') return agent;
    if (prop === 'expect') return expect;
    return typeof prop === 'symbol' ? undefined : fixture(prop);
  },
});

const register = (mode, kind = 'test') => (name, ...rest) => { tests.push({ name: String(name), fn: rest.find(r => typeof r === 'function'), mode, kind }); };
export const test = Object.assign(register('run'), {
  only: register('run'),
  skip: register('skip'),
  fixme: register('skip'),
  todo: register('skip'),
  setup: register('run', 'setup'),
  describe: Object.assign((name, fn) => fn?.(), { skip: () => tests.push({ name: 'describe.skip', mode: 'skip' }), only: (name, fn) => fn?.() }),
  beforeEach: fn => tests.push({ name: 'beforeEach', fn, mode: 'hook' }),
  afterEach: () => {},
  beforeAll: () => {},
  afterAll: () => {},
  use: () => {},
});
export default { test, expect };
