const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = require('../lib/threejs/three.min.js');

function loadCam() {
  const settings = {'#g0command': 'G0', '#g1command': 'G1', '#scommand': 'S', '#scommandscale': '1000'};
  const cam = vm.createContext({
    THREE,
    workspace: new THREE.Group(),
    gridsystem: new THREE.Group(),
    toolpathsInScene: [{userData: {camOperation: 'CNC: Vector (no offset)', camToolDia: 4}}],
    j: 0,
    localStorage: {getItem: () => null},
    document: {getElementById: () => ({value: ''})},
    $: selector => ({val: () => settings[selector], is: () => false})
  });
  for (const file of ['job-stock', 'advanced-cam-gcode']) {
    vm.runInContext(fs.readFileSync(require.resolve('../js/' + file), 'utf8'), cam);
  }
  return cam;
}

const blank = {width: 60, length: 40, height: 18, x: 30, y: 20, origin: 'board'};

test('stock and spoilboard origins shift cut, approach and retract together', () => {
  const cam = loadCam();
  const path = new THREE.Group();
  const geometry = new THREE.Geometry();
  geometry.vertices.push(new THREE.Vector3(40, 30, -3), new THREE.Vector3(50, 30, -3));
  path.add(new THREE.Line(geometry));
  for (const [origin, xy, floor, surface, clearance] of [
    ['stock', 'X10.0000 Y10.0000', '-3.0000', 0, 5],
    ['board', 'X40.0000 Y30.0000', '15.0000', 18, 23],
    [null, 'X40.0000 Y30.0000', '-3.0000', 0, 5]
  ]) {
    cam.setJobStock(origin && {...blank, origin});
    const code = cam.generateGcode(0, path, 600, 300, 9000, 0, 1000, '', '', 5);
    assert.ok(code.includes(xy));
    assert.ok(code.includes('G0 Z' + surface + '\n'));
    assert.ok(code.includes('Z' + floor + '; Direct Plunge'));
    assert.ok(code.includes('Z' + clearance + '; move to z-safe height'));
    assert.ok(code.endsWith('G0 Z' + clearance + '\n'));
  }
});

test('swept cutter clips to offset stock, cuts ramps and stops at the base', () => {
  const cam = loadCam();
  cam.setJobStock(blank);
  const at = (x, y) => {
    const column = 1 + Math.round(x * cam.stockColumns / blank.width);
    const row = 1 + Math.round(y * cam.stockRows / blank.length);
    return cam.stockMesh.geometry.attributes.position.getZ(row * (cam.stockColumns + 3) + column);
  };
  cam.cutStock({x: 25, y: 30, z: 0}, {x: 45, y: 30, z: -10}, 1);
  assert.equal(at(0, 10), -3);
  assert.equal(at(10, 10), -8);
  assert.equal(at(10, 12), 0);
  cam.cutStock({x: 40, y: 30, z: 2}, {x: 40, y: 30, z: -22}, 2);
  assert.equal(at(10, 10), -18);
  cam.cutStock({x: 40, y: 30, z: 2}, {x: 50, y: 30, z: 2}, 2);
  assert.equal(at(10, 10), -18);
  cam.setJobStock(blank);
  assert.equal(at(10, 10), 0);
});
