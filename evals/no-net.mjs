// Loaded with --import before evals/probe.mjs runs an agent's code. Node's permission model (--permission, set by
// probe() in evals/oracles.mjs) already denies writes, child processes, workers, addons and reads outside the fixture
// and evals/. It has no switch for the network, so this closes the doors code reaches it through: fetch and WebSocket,
// TCP and TLS sockets (which http, https and http2 use), UDP, and DNS. It is a stub, not kernel isolation: it stops
// a test file that calls out by accident or habit. Node stdlib only.
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';

const refuse = name => () => { throw new Error(`the eval probe has no network: ${name} refused`); };
globalThis.fetch = refuse('fetch');
globalThis.WebSocket = class { constructor() { refuse('WebSocket')(); } };
net.Socket.prototype.connect = refuse('net.Socket.connect');
net.Server.prototype.listen = refuse('net.Server.listen');
dgram.createSocket = refuse('dgram.createSocket');
for (const api of [dns, dns.promises]) for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny']) api[name] = refuse(`dns.${name}`);
