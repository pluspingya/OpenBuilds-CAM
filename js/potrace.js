// Trace bitmap contours using Potrace before applying the SVG import transform.
async function traceFromImg(file) {
  var url = URL.createObjectURL(file);
  var img = new Image();
  try {
    await new Promise(function(resolve, reject) {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    var svg = potrace.fromImage(img).toSVG(1);
    await lwsvgparser.loadFromString(svg);
    var tags = await lwsvgparser.parse();
    lwsvgparser.editor = {name: "PoTrace.js", version: "1.00"};
    return createSVGDrawing(file.name, tags, false);
  } finally {
    URL.revokeObjectURL(url);
  }
}
