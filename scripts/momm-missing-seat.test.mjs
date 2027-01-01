// Run with node scripts/momm-missing-seat.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const base = new URL('../docs/momm/', import.meta.url);
const dir = new URL('films/the-missing-seat/', base);
const read = (name, root = dir) => fs.readFileSync(new URL(name, root), 'utf8');
const page = read('index.html');
for (const file of ['index.html', 'media.html']) {
  const html = read(file, base);
  assert(html.includes('href="home.css"'));
  assert(html.includes('href="films/the-missing-seat/"'));
}
assert(read('home.css', base).includes('.missing-seat'));
for (const row of read('checksums.sha256').trim().split(/\r?\n/)) {
  const [expected, file] = row.split('  ');
  const raw = fs.readFileSync(new URL(file, dir));
  const bytes = /\.(md|srt)$/.test(file) ? raw.toString().replaceAll('\r\n', '\n') : raw;
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file);
}
const fields = new Map([...page.matchAll(/ id="([^"]+)"/g)].map(([, id]) => [id, {}]));
const box = () => ({top: 0, bottom: 50, height: 50});
const buttons = Array.from(page.matchAll(/<button data-i=/g), () => ({
  setAttribute() {}, removeAttribute() {}, getBoundingClientRect: box
}));
const video = {currentTime: 0, play: async () => {}, pause() {}, addEventListener() {}};
const nav = {getBoundingClientRect: box};
const context = vm.createContext({document: {
  querySelector: s => ({video, nav})[s],
  querySelectorAll: s => s === 'nav button' ? buttons : [],
  getElementById: id => fields.get(id)
}});
vm.runInContext(page.split('<script>')[1].split('</script>')[0], context, {timeout: 2000});
const {times, data, records} = vm.runInContext('({times,data,records})', context);
assert.equal(times.length, buttons.length);
assert.equal(data.length, buttons.length);
assert.equal(records.length, [...page.matchAll(/<option value="\d+"/g)].length);
buttons[1].onclick();
assert.equal(video.currentTime, times[1] + .01);
const select = fields.get('versions');
for (const [i, r] of records.entries()) {
  assert(r.at < r.until && (!i || records[i-1].until <= r.at));
  select.value = String(i);
  select.onchange();
  assert(video.currentTime >= r.at && video.currentTime < r.until);
  assert.equal(fields.get('delta').textContent, r.summary);
  assert.equal(fields.get('source').href, r.url);
}
console.log('Film files, chapter navigation and revision selector passed.');
