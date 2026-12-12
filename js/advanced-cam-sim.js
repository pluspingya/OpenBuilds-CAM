var timefactor = 1,
  simstopped = true;
var simgcodeobj;

function enableSim() {
  $('#runSimBtn').prop('disabled', false)
}

function disableSim() {
  $('#runSimBtn').prop('disabled', true)
}

function toScreenPosition(obj, camera) {
  var vector = new THREE.Vector3(obj.position.x, obj.position.y + 10, obj.position.z + 30);
  var widthHalf = 0.5 * renderer.context.canvas.width;
  var heightHalf = 0.5 * renderer.context.canvas.height;
  vector.project(camera);
  vector.x = (vector.x * widthHalf) + widthHalf;
  vector.y = -(vector.y * heightHalf) + heightHalf;

  return {
    x: vector.x,
    y: vector.y
  };

};


function simstop() {
  simstopped = true;
  TweenMax.killTweensOf(cone.position);
  $('#runSimBtn').show()
  $('#stopSimBtn').hide()
  timefactor = 1;
  $('#simspeedval').text(timefactor);
  $('#gcodesent').html('0');
  // editor.gotoLine(0)
  cone.material = new THREE.MeshPhongMaterial({
    color: 0x007bff,
    specular: 0x0000ff,
    shininess: 100,
    opacity: 0.9,
    transparent: true
  })
  cone.visible = false;
  clearSceneFlag = true;
}

function simSpeed() {
  timefactor = timefactor * 10;
  if (timefactor > 1024) timefactor = 0.1;
  $('#simspeedval').text(timefactor);
}

function sim(startindex) {
  if (!object || !object.userData.lines.length) {
    console.log('No Gcode in Preview yet')
    var message = `No Gcode in Preview yet: Please setup toolpaths, and generate G-Code before running simulation`
    Metro.toast.create(message, null, 10000, 'bg-red');
    simstop()
  } else {
    lastLine = {
      x: 0,
      y: 0,
      z: 0,
      e: 0,
      f: 0,
      feedrate: null,
      extruding: false
    };
    clearSceneFlag = true;
    cone.visible = true
    var lines = object.userData.lines;
    var origin = object.position;
    var scale = object.scale.x;
    var radius = 0;
    var tip = origin.clone();
    var previousTip = tip.clone();

    function readToolComment(line) {
      var text = line.args.text || '';
      if (/^; (Operation |End CAM operations)/.test(text)) radius = 0;
      var diameter = /^; Endmill Diameter:\s*([\d.]+)/.exec(text);
      if (diameter) radius = Number(diameter[1]) / 2;
    }

    function endpoint(line) {
      return new THREE.Vector3(line.p2.x, line.p2.y, line.p2.z).multiplyScalar(scale).add(origin);
    }

    if (jobStock) setJobStock(jobStock);
    for (var i = 0; i < startindex; i++) {
      var line = lines[i];
      readToolComment(line);
      if (line.args.isFake) continue;
      tip.copy(endpoint(line));
      if (line.p2.g1) cutStock(previousTip, tip, radius);
      previousTip.copy(tip);
    }
    cone.position.copy(tip);
    cone.position.z += 20;
    cone.material = new THREE.MeshPhongMaterial({
      color: 0x28a745,
      specular: 0x0000ff,
      shininess: 100,
      opacity: 0.9,
      transparent: true
    })

    simstopped = false;
    // timefactor = 1;
    $('#simspeedval').text(timefactor);
    var simIdx = startindex;
    $('#runSimBtn').hide()
    $('#stopSimBtn').show()
    $('#editorContextMenu').hide() // sometimes we launch sim(linenum) from the context menu... close it once running
    var runSim = function() {
      // Comments identify operation boundaries and the current milling cutter.
      while (simIdx < lines.length && lines[simIdx].args.isFake) {
        readToolComment(lines[simIdx++]);
      }
      if (simIdx === lines.length) return simstop();
      $('#gcodesent').html(simIdx + 1);
      var line = lines[simIdx];
      var target = endpoint(line);
      var seconds = line.p2.feedrate == null ? 0.01 : line.p2.timeMins * 60;
      TweenMax.to(cone.position, seconds / timefactor, {
        x: target.x,
        y: target.y,
        z: target.z + 20,
        onUpdate: function() {
          if (!jobStock || !line.p2.g1 || !radius) return;
          tip.copy(cone.position);
          tip.z -= 20;
          cutStock(previousTip, tip, radius);
          previousTip.copy(tip);
        },
        onComplete: function() {
          previousTip.copy(target);
          simIdx++;
          if (simIdx < lines.length) runSim();
          else simstop();
        }
      });
    };
    runSim();
  }
}
