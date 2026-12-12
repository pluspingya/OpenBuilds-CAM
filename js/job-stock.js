// Documents and toolpaths use spoilboard XY and stock-top Z in the viewer.
var jobStock = null;
var stockMesh;
var stockAxes;
var stockColumns, stockRows;
var defaultStock = {width: 100, length: 100, height: 18, x: 0, y: 0, origin: 'stock'};

function openStockSettings() {
  var fields = document.getElementById('stockForm').elements;
  var settings = jobStock || defaultStock;
  Object.keys(defaultStock).forEach(function(key) {
    fields.namedItem(key).value = settings[key];
  });
  fields.askMargins.checked = settings.askMargins === true;
  fields.enabled.checked = !!jobStock;
  fields.dimensions.disabled = !jobStock;
  Metro.dialog.open('#stockDialog');
}

function applyStockSettings(event) {
  event.preventDefault();
  var fields = event.target.elements;
  var next = null;
  if (fields.enabled.checked) {
    next = {origin: fields.origin.value, askMargins: fields.askMargins.checked};
    ['width', 'length', 'height', 'x', 'y'].forEach(function(key) {
      next[key] = fields.namedItem(key).valueAsNumber;
    });
  }
  storeUndo(true);
  trashGcode();
  toolpathsInScene.forEach(function(path) { delete path.userData.gcode; });
  setJobStock(next);
  Metro.dialog.close('#stockDialog');
}

function workOrigin() {
  if (!jobStock) return new THREE.Vector3();
  return jobStock.origin === 'board'
    ? new THREE.Vector3(0, 0, -jobStock.height)
    : new THREE.Vector3(jobStock.x, jobStock.y, 0);
}

function updateStockVisibility() {
  if (stockMesh) stockMesh.visible = $('#view-stock').is(':checked');
}

function setJobStock(settings) {
  if (stockMesh) {
    workspace.remove(stockMesh, stockAxes);
    [stockMesh, stockAxes].forEach(function(obj) {
      obj.geometry.dispose();
      obj.material.dispose();
    });
    stockMesh = null;
  }
  jobStock = settings && ['stock', 'board'].indexOf(settings.origin) >= 0 &&
    ['width', 'length', 'height'].every(function(key) { return Number.isFinite(settings[key]) && settings[key] > 0; }) &&
    Number.isFinite(settings.x) && Number.isFinite(settings.y) ? settings : null;
  gridsystem.position.z = jobStock ? -jobStock.height : 0;
  if (!jobStock) return;

  // Duplicate the perimeter at the base so cuts reaching an edge also trim its wall.
  var pitch = Math.max(0.25, jobStock.width / 384, jobStock.length / 384);
  stockColumns = Math.ceil(jobStock.width / pitch);
  stockRows = Math.ceil(jobStock.length / pitch);
  var geometry = new THREE.PlaneBufferGeometry(1, 1, stockColumns + 2, stockRows + 2);
  var positions = geometry.attributes.position;
  for (var row = 0; row <= stockRows + 2; row++) {
    for (var col = 0; col <= stockColumns + 2; col++) {
      var edge = !row || !col || row === stockRows + 2 || col === stockColumns + 2;
      positions.setXYZ(row * (stockColumns + 3) + col,
        Math.min(stockColumns, Math.max(0, col - 1)) * jobStock.width / stockColumns,
        Math.min(stockRows, Math.max(0, row - 1)) * jobStock.length / stockRows,
        edge ? -jobStock.height : 0);
    }
  }
  var material = new THREE.ShaderMaterial({
    uniforms: { thickness: {value: jobStock.height} },
    side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
    vertexShader: `
      varying float depth;
      void main() {
        depth = -position.z;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float thickness;
      varying float depth;
      void main() {
        float fraction = depth / thickness;
        if (fraction >= 0.99999) discard;
        vec3 top = vec3(0.83, 0.67, 0.45);
        vec3 base = vec3(0.36, 0.20, 0.10);
        gl_FragColor = vec4(mix(top, base, sqrt(clamp(fraction, 0.0, 1.0))), 1.0);
      }`
  });
  stockMesh = new THREE.Mesh(geometry, material);
  stockMesh.position.set(jobStock.x, jobStock.y, 0);
  stockAxes = new THREE.AxesHelper(Math.min(jobStock.width, jobStock.length) / 8);
  stockAxes.position.copy(workOrigin());
  updateStockVisibility();
  workspace.add(stockMesh, stockAxes);
}

// Lower height samples under the swept flat-ended cutter, including ramps and plunges.
function cutStock(from, to, radius) {
  if (!stockMesh || !(radius > 0) || Math.min(from.z, to.z) >= 0) return;
  var stepX = jobStock.width / stockColumns, stepY = jobStock.length / stockRows;
  var x0 = from.x - jobStock.x, y0 = from.y - jobStock.y;
  var x1 = to.x - jobStock.x, y1 = to.y - jobStock.y;
  var dx = x1 - x0, dy = y1 - y0, dz = to.z - from.z;
  var squaredLength = dx * dx + dy * dy;
  var firstRow = Math.max(0, Math.ceil((Math.min(y0, y1) - radius) / stepY));
  var lastRow = Math.min(stockRows, Math.floor((Math.max(y0, y1) + radius) / stepY));
  var positions = stockMesh.geometry.attributes.position;
  for (var row = firstRow; row <= lastRow; row++) {
    var py = row * stepY - y0;
    // Only visit the part of the segment close enough to reach this row.
    var t0 = dy ? (py - radius) / dy : 0, t1 = dy ? (py + radius) / dy : 1;
    var xa = x0 + dx * Math.max(0, Math.min(t0, t1));
    var xb = x0 + dx * Math.min(1, Math.max(t0, t1));
    var firstCol = Math.max(0, Math.ceil((Math.min(xa, xb) - radius) / stepX));
    var lastCol = Math.min(stockColumns, Math.floor((Math.max(xa, xb) + radius) / stepX));
    for (var col = firstCol; col <= lastCol; col++) {
      var px = col * stepX - x0;
      var center = squaredLength ? (px * dx + py * dy) / squaredLength : 0;
      var t = Math.max(0, Math.min(1, center));
      var distance2 = Math.pow(px - t * dx, 2) + Math.pow(py - t * dy, 2);
      if (distance2 > radius * radius) continue;
      if (squaredLength) {
        var cross = px * dy - py * dx;
        var reach = Math.sqrt(Math.max(0, radius * radius - cross * cross / squaredLength) / squaredLength);
        t = Math.max(0, Math.min(1, center + (dz < 0 ? reach : -reach)));
      } else {
        t = dz < 0 ? 1 : 0;
      }
      var index = (row + 1) * (stockColumns + 3) + col + 1;
      positions.setZ(index, Math.max(-jobStock.height, Math.min(positions.getZ(index), from.z + t * dz)));
    }
  }
  positions.needsUpdate = true;
}

// Place a selection of drawing files as one layout so registered layers stay aligned.
async function placeDrawingsOnStock(drawings) {
  if (!jobStock) return true;
  var bounds = new THREE.Box3();
  drawings.forEach(function(drawing) { bounds.expandByObject(drawing); });
  if (bounds.isEmpty()) return true;

  var size = bounds.getSize(new THREE.Vector3());
  var spareX = jobStock.width - size.x;
  var spareY = jobStock.length - size.y;
  var margins = {left: spareX / 2, bottom: spareY / 2};
  if (jobStock.askMargins || spareX < 0 || spareY < 0) {
    margins = await askDrawingMargins(size, spareX, spareY);
    if (!margins) return false;
  }

  var move = new THREE.Matrix4().makeTranslation(
    jobStock.x + margins.left - bounds.min.x,
    jobStock.y + margins.bottom - bounds.min.y,
    -bounds.min.z
  );
  // CAM clones individual entities and serializes their vertices for its workers.
  // Bake their world transforms now, including source offsets such as DXF circle centres.
  drawings.forEach(function(drawing) {
    drawing.traverse(function(entity) {
      if (entity.geometry) {
        if (entity.geometry.parameters && entity.geometry.isGeometry) {
          entity.geometry = new THREE.Geometry().copy(entity.geometry);
        }
        entity.geometry.applyMatrix(new THREE.Matrix4().multiplyMatrices(move, entity.matrixWorld));
      }
      entity.position.set(0, 0, 0);
      entity.rotation.set(0, 0, 0);
      entity.scale.set(1, 1, 1);
    });
    drawing.updateMatrixWorld(true);
  });
  return true;
}

function askDrawingMargins(size, spareX, spareY) {
  var dialog = document.getElementById('drawingPlacement');
  var fields = dialog.querySelector('form').elements;
  function setMargin(input, available) {
    input.min = Math.min(0, available);
    input.max = Math.max(0, available);
    input.value = available / 2;
  }
  setMargin(fields.left, spareX);
  setMargin(fields.bottom, spareY);
  document.getElementById('drawingPlacementSize').textContent =
    'Drawing ' + size.x.toFixed(2) + ' × ' + size.y.toFixed(2) + ' mm on ' +
    jobStock.width + ' × ' + jobStock.length + ' mm stock.';
  document.getElementById('drawingPlacementHint').textContent = spareX < 0 || spareY < 0
    ? 'The drawing exceeds the stock at its original size. Negative margins indicate overhang.'
    : 'The suggested margins center the drawing.';
  dialog.returnValue = 'cancel';
  return new Promise(function(resolve) {
    dialog.addEventListener('close', function() {
      resolve(dialog.returnValue === 'place'
        ? {left: fields.left.valueAsNumber, bottom: fields.bottom.valueAsNumber}
        : null);
    }, {once: true});
    dialog.showModal();
  });
}
