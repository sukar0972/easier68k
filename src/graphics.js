// EASy68K colors are $00BBGGRR, while Canvas uses RGB.
export function colorCss(value) {
  return `rgb(${value & 255},${(value >>> 8) & 255},${(value >>> 16) & 255})`;
}

export function rasterByte(mode, background, color) {
  switch (mode) {
    case 0: return 0;
    case 1: return 255;
    case 2: return background;
    case 3: return (~background) & 255;
    case 4: return color;
    case 5: return (~color) & 255;
    case 6: return ((~background) | color) & 255;
    case 7: return ((~background) & color) & 255;
    case 8: return (background | (~color)) & 255;
    case 9: return (background & (~color)) & 255;
    case 10: return background | color;
    case 11: return (~(background | color)) & 255;
    case 12: return background & color;
    case 13: return (~(background & color)) & 255;
    case 14: return background ^ color;
    case 15: return (~(background ^ color)) & 255;
    default: return color;
  }
}

export class GraphicsScreen {
  constructor(makeCanvas = () => document.createElement('canvas')) {
    this.makeCanvas = makeCanvas;
    this.canvas = makeCanvas(); this.front = makeCanvas(); this.layer = makeCanvas();
    this.reset();
  }
  reset() {
    this.mode = 4; this.buffered = false;
    this.resize(640, 480);
  }
  get context() { return this.canvas.getContext('2d', { willReadFrequently: true }); }
  resize(width, height) {
    width = Math.max(640, Math.min(4096, Math.trunc(width)));
    height = Math.max(480, Math.min(4096, Math.trunc(height)));
    for (const canvas of [this.canvas, this.front, this.layer]) { canvas.width = width; canvas.height = height; }
    this.clear();
  }
  clear() {
    const ctx = this.context;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.buffered) this.present();
  }
  present() {
    this.front.getContext('2d').drawImage(this.canvas, 0, 0);
  }
  setMode(mode) {
    if (mode === 16) { this.buffered = false; this.present(); }
    else if (mode === 17) this.buffered = true;
    else if (Number.isInteger(mode) && mode >= 0 && mode <= 15) this.mode = mode;
  }
  draw(paint, pixel = false) {
    const mode = pixel ? 4 : this.mode;
    if (mode === 2) return;
    if (mode === 4) paint(this.context);
    else {
      const { width, height } = this.canvas;
      const layer = this.layer.getContext('2d', { willReadFrequently: true });
      layer.clearRect(0, 0, width, height); paint(layer);
      const source = layer.getImageData(0, 0, width, height), target = this.context.getImageData(0, 0, width, height);
      for (let i = 0; i < source.data.length; i += 4) {
        if (!source.data[i + 3]) continue;
        for (let c = 0; c < 3; c++) target.data[i + c] = rasterByte(mode, target.data[i + c], source.data[i + c]);
        target.data[i + 3] = 255;
      }
      this.context.putImageData(target, 0, 0);
    }
    if (!this.buffered) this.present();
  }
  pixel(x, y) {
    if (x < 0 || y < 0 || x >= this.canvas.width || y >= this.canvas.height) return 0;
    const [r, g, b] = this.context.getImageData(x, y, 1, 1).data;
    return r | (g << 8) | (b << 16);
  }
  floodFill(x, y, color) {
    const { width, height } = this.canvas;
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const ctx = this.context, image = ctx.getImageData(0, 0, width, height), data = image.data;
    const start = (y * width + x) * 4, old = data.slice(start, start + 3);
    const fill = [color & 255, (color >>> 8) & 255, (color >>> 16) & 255];
    if (old.every((v, i) => v === fill[i])) return;
    const matches = index => data[index] === old[0] && data[index + 1] === old[1] && data[index + 2] === old[2];
    const queue = [y * width + x];
    const mark = index => { data[index] = fill[0]; data[index + 1] = fill[1]; data[index + 2] = fill[2]; data[index + 3] = 255; };
    mark(start);
    while (queue.length) {
      const pos = queue.pop(), px = pos % width;
      for (const next of [px > 0 ? pos - 1 : -1, px + 1 < width ? pos + 1 : -1, pos - width, pos + width]) {
        if (next < 0 || next >= width * height || !matches(next * 4)) continue;
        mark(next * 4); queue.push(next);
      }
    }
    ctx.putImageData(image, 0, 0);
    if (!this.buffered) this.present();
  }
}
