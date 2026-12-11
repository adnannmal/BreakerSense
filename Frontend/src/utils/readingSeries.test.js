import test from 'node:test';
import assert from 'node:assert/strict';
import { readingSeries } from './readingSeries.js';
test('single readings and readings separated by gaps stay visible', () => {
  assert.deepEqual(readingSeries([{value:60,samples:1}]).radii,[3]);
  const data=readingSeries([{value:0,samples:2},{value:null,samples:0},{value:60,samples:2}]);
  assert.deepEqual(data.values,[0,null,60]);assert.deepEqual(data.radii,[3,0,3]);
  assert.deepEqual(data.stats,[30,0,60]);
});
test('dense readings use a line and averages respect sample counts', () => {
  const data=readingSeries([{value:60,samples:3},{value:0,samples:1}]);
  assert.deepEqual(data.radii,[0,0]);assert.deepEqual(data.stats,[45,0,60]);assert.equal(data.count,4);
});
test('invalid values and empty buckets never become zero readings', () => {
  const data=readingSeries([{value:false,samples:1},{value:undefined,samples:1},{value:60,samples:0},{value:Infinity,samples:1}]);
  assert.deepEqual(data.values,[null,null,null,null]);assert.deepEqual(data.stats,[]);
});
