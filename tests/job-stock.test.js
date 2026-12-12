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

test('import centers a registered batch on the stock surface and preserves it on reload', async () => {
  const cam = loadCam();
  cam.setJobStock(blank);
  const drawings = [5, 15].map(x => {
    const group = new THREE.Group();
    const circle = new THREE.Line(new THREE.CircleGeometry(2, 32));
    circle.position.set(x, 8, 3);
    group.add(circle);
    return group;
  });
  assert.ok(await cam.placeDrawingsOnStock(drawings));
  const restored = drawings.map(d => new THREE.ObjectLoader().parse(d.toJSON()));
  const boxes = restored.map(d => new THREE.Box3().setFromObject(d));
  assert.deepEqual(boxes[0].getCenter(new THREE.Vector3()).toArray(), [55, 40, 0]);
  assert.deepEqual(boxes[1].getCenter(new THREE.Vector3()).toArray(), [65, 40, 0]);
  assert.deepEqual(boxes[0].getSize(new THREE.Vector3()).toArray(), [4, 4, 0]);
});

test('margins reference the stock edges and cancelling an oversize import preserves its geometry', async () => {
  const cam = loadCam();
  const drawing = new THREE.Group();
  const geo = new THREE.Geometry();
  geo.vertices.push(new THREE.Vector3(-3, 0, 5), new THREE.Vector3(7, 5, 5));
  drawing.add(new THREE.Line(geo));
  await cam.placeDrawingsOnStock([drawing]);
  assert.deepEqual(geo.vertices[0].toArray(), [-3, 0, 5]);
  cam.setJobStock({...blank, width: 4});
  cam.askDrawingMargins = async () => null;
  assert.equal(await cam.placeDrawingsOnStock([drawing]), false);
  assert.deepEqual(geo.vertices[0].toArray(), [-3, 0, 5]);
  cam.setJobStock({...blank, origin: 'stock', askMargins: true});
  cam.askDrawingMargins = async () => ({left: 2, bottom: 4});
  assert.ok(await cam.placeDrawingsOnStock([drawing]));
  assert.deepEqual(geo.vertices[0].toArray(), [32, 24, 0]);
  assert.deepEqual(geo.vertices[1].toArray(), [42, 29, 0]);
});

test('stock placement translates every corner of a closed DXF polyline exactly once', async () => {
  const cam = loadCam();
  cam.THREE = {...THREE, FontLoader: class { load() {} }};
  vm.runInContext(fs.readFileSync(require.resolve('../lib/dxf/three-dxf.js'), 'utf8'), cam);
  const drawing = new THREE.Group();
  const corners = [[2, 3], [14, 3], [14, 9], [2, 9]];
  drawing.add(cam.drawLine({shape: true, color: 1, vertices: corners.map(([x, y]) => ({x, y}))}, 0));
  cam.setJobStock(blank);
  await cam.placeDrawingsOnStock([drawing]);
  const expected = [...corners, corners[0]].map(([x, y]) => [x + 52, y + 34, 0]);
  for (const group of [drawing, new THREE.ObjectLoader().parse(drawing.toJSON())]) {
    assert.deepEqual(group.children[0].geometry.vertices.map(v => v.toArray()), expected);
  }
});

test('stock visibility follows the view toggle across rebuilds and preserves simulated cuts', () => {
  const cam = loadCam();
  let checked = true;
  cam.$ = selector => ({is: () => selector === '#view-stock' && checked});
  cam.setJobStock(blank);
  assert.equal(cam.stockMesh.visible, true);
  checked = false;
  cam.updateStockVisibility();
  assert.equal(cam.stockMesh.visible, false);
  cam.setJobStock(blank);
  assert.equal(cam.stockMesh.visible, false);
  const originalMesh = cam.stockMesh;
  const point = {x: blank.x, y: blank.y, z: -3};
  cam.cutStock(point, point, 2);
  checked = true;
  cam.updateStockVisibility();
  assert.equal(cam.stockMesh, originalMesh);
  assert.equal(cam.stockMesh.visible, true);
  assert.equal(cam.stockMesh.geometry.attributes.position.getZ(cam.stockColumns + 4), -3);
  assert.equal(cam.workOrigin().z, -blank.height);
});
