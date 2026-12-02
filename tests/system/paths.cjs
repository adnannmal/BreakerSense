const path = require('node:path');
const fs = require('node:fs');
const ROOT = path.resolve(process.env.BREAKERSENSE_REPO || path.join(__dirname, '../..'));
const RESULTS = path.join(__dirname, 'results');
const backend = relative => require(path.join(ROOT, 'Backend', relative));
const output = name => { fs.mkdirSync(RESULTS, {recursive:true}); return path.join(RESULTS, name); };
module.exports = {ROOT, RESULTS, backend, output};
