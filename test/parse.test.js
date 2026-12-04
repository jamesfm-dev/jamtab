const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ctx = { chrome: { runtime: { onMessage: { addListener() {} } } } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'), ctx);

const data = {
  a: { b: [
    { videoRenderer: { videoId: 'IptBgUaXPMw', title: { runs: [{ text: 'T1' }] }, lengthText: { simpleText: '4:24' }, ownerText: { runs: [{ text: 'C1' }] } } },
    { videoRenderer: { videoId: 'sq7zPhOF3J8', title: { runs: [{ text: 'T2' }] }, lengthText: { simpleText: '4:22' }, ownerText: { runs: [{ text: 'C2' }] } } },
    { videoRenderer: { videoId: 'LIVEvideo11', title: { runs: [{ text: 'live' }] } } },
  ] },
};
const r = ctx.parseResults('<script>var ytInitialData = ' + JSON.stringify(data) + ';</script>');
assert.strictEqual(r.length, 2);
assert.deepStrictEqual(JSON.parse(JSON.stringify(r[0])), { id: 'IptBgUaXPMw', title: 'T1', duration: '4:24', channel: 'C1' });
assert.throws(() => ctx.parseResults('<html></html>'));
console.log('ok');
