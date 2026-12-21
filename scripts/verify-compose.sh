#!/usr/bin/env bash
# Build the two release images, but replace the host socket and database with isolated fixtures.
set -euo pipefail
tmp=$(mktemp -d)
project="dashcenter-ci-$(node -p "crypto.randomUUID()")"
export TEST_PROJECT="$project"
compose=(docker compose --project-name "$project" -f "$tmp/compose.json")
docker compose -f docker-compose.yml config --format json > "$tmp/source.json"
node --input-type=module - "$tmp/source.json" > "$tmp/compose.json" <<'JS'
import fs from 'node:fs';
const { dashboard, dockerproxy } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')).services;
const services = { dashboard, dockerproxy };
const project = process.env.TEST_PROJECT;
for (const [name, service] of Object.entries(services)) {
  delete service.container_name;
  delete service.ports;
  delete service.restart;
  service.image = project + '-' + name;
  service.pull_policy = 'never';
  service.networks = ['default'];
}
services.dashboard.volumes = ['data:/data'];
services.dockerproxy.environment.SOCKET_PATH = '/fixture/docker.sock';
services.dockerproxy.volumes = ['fixture:/fixture:ro'];
services.dockerproxy.tmpfs = ['/run', '/tmp'];
services.fixture = {
  image: services.dashboard.image, pull_policy: 'never', user: '0:0', read_only: true,
  network_mode: 'none', cap_drop: ['ALL'], volumes: ['fixture:/fixture'],
  entrypoint: ['node', '-e'], command: [`
    const fs = require('node:fs');
    const socket = '/fixture/docker.sock';
    const server = require('node:http').createServer((req, res) => {
      res.end('fixture ' + req.method + ' ' + req.url);
    });
    server.listen(socket, () => fs.chmodSync(socket, 0o666));
  `],
};
console.log(JSON.stringify({ services, volumes: { data: {}, fixture: {} }, networks: { default: { internal: true } } }));
JS

cleanup() {
  "${compose[@]}" down -v --timeout 5
  docker image rm "$project-dashboard" "$project-dockerproxy" >/dev/null 2>&1 || true
  rm -f "$tmp/source.json" "$tmp/compose.json"
  rmdir "$tmp"
}
trap cleanup EXIT
"${compose[@]}" build dashboard dockerproxy
"${compose[@]}" run --rm --no-deps dockerproxy haproxy -c -f /tmp/haproxy.cfg
"${compose[@]}" up -d --no-build --pull never
probe() {
  "${compose[@]}" exec -T dashboard node --input-type=module - "$1" <<'JS'
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
const local = 'http://127.0.0.1:3000';
const login = { username: 'test-admin', password: 'isolated-local-fixture-only' };
const setup = process.argv[2] === 'setup';
for (let i = 0; i < 40; i++) {
  if (await fetch(local + '/api/healthz').then(r => r.ok).catch(() => false)) break;
  await delay(500);
}
let cookie = '';
async function request(path, data) {
  const form = data instanceof FormData;
  const headers = { origin: local };
  if (cookie) headers.cookie = cookie;
  if (data && !form) headers['content-type'] = 'application/json';
  const res = await fetch(local + path, { method: data ? 'POST' : 'GET', headers,
    body: form ? data : JSON.stringify(data), signal: AbortSignal.timeout(6000) });
  assert.ok(res.ok, path + ' returned ' + res.status);
  if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
  return res;
}
const health = await (await request('/api/healthz')).json();
assert.equal(health.ok, true);
assert.equal(health.version, process.env.DASHCENTER_VERSION);
assert.equal(health.revision, process.env.DASHCENTER_REVISION);
const html = await (await request('/')).text();
const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
assert.ok(script);
assert.match((await request(script)).headers.get('content-type'), /javascript/);
if (setup) {
  await request('/api/auth/setup', { ...login, displayName: 'Fixture', starter: 'empty' });
  await request('/api/groups', { name: 'Persistent fixture', icon: 'mdi-docker' });
  const groupId = (await (await request('/api/dashboard')).json()).groups[0].id;
  for (const [statusSource, statusConfig] of [
    ['tcp', { host: '127.0.0.1', port: 3000 }], ['ping', { host: '127.0.0.1' }]
  ]) {
    await request('/api/services', {
      id: statusSource, groupId, name: statusSource, href: 'https://example.org',
      statusCheck: true, statusSource, statusConfig
    });
  }
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const form = new FormData();
  form.set('file', new Blob([image], { type: 'image/png' }), 'fixture.png');
  const upload = await (await request('/api/icons/upload', form)).json();
  assert.equal(upload.filename, 'fixture.png');
  assert.match(upload.url, /^\/uploads\//);
  assert.deepEqual(Buffer.from(await (await request(upload.url)).arrayBuffer()), image);
  console.log('Verified static assets and multipart icon upload');
} else {
  await request('/api/auth/login', login);
}
const checks = await (await request('/api/health/refresh', {})).json();
for (const id of ['tcp', 'ping']) {
  const update = checks.updates.find(result => result.id === id);
  assert.equal(update?.status, 'healthy', id + ' fixture: ' + update?.message);
}
const anonymous = await (await fetch(local + '/api/dashboard')).json();
assert.ok(anonymous.groups[0].services.every(service => !('statusConfig' in service) && !('statusMessage' in service)));
console.log('Verified TCP, ICMP and public redaction at ' + process.argv[2]);
const saved = await (await request('/api/dashboard')).json();
assert.ok(saved.groups.some(g => g.name === 'Persistent fixture' && g.icon === 'mdi-docker'));
for (const [method, path, status] of [
  ['GET','/_ping',200], ['GET','/version',200], ['GET','/containers/json?all=1',200],
  ['GET','/v1.44/containers/json',200], ['GET','/containers/fixture/json',403],
  ['POST','/containers/json',403], ['DELETE','/containers/fixture',403]
]) {
  const r = await fetch('http://dockerproxy:2375' + path, { method, signal: AbortSignal.timeout(5000) });
  assert.equal(r.status, status, method + ' ' + path);
  if (status === 200) assert.equal(await r.text(), 'fixture GET ' + path);
}
console.log('Verified dashboard data and proxy permissions at ' + process.argv[2]);
JS
}
probe setup
"${compose[@]}" restart dashboard
probe restart
