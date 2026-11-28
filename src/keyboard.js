export class Keyboard {
  constructor() { this.reset(); }
  reset() { this.pressed = new Set(); this.queue = []; this.lastUp = 0; this.lastDown = 0; }
  down(event) {
    const code = event.keyCode || event.which || (event.key.length === 1 ? event.key.toUpperCase().charCodeAt(0) : 0);
    this.pressed.add(code); this.lastDown = code;
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key.length === 1) this.queue.push(event.key);
      else if (event.key === 'Enter') this.queue.push('\r');
      else if (event.key === 'Backspace') this.queue.push('\b');
      if (this.queue.length > 1024) this.queue.shift();
    }
  }
  up(event) { const code = event.keyCode || event.which; this.pressed.delete(code); this.lastUp = code; }
  state(request) {
    return request.type === 'LastKeys'
      ? { type: 'LastKeys', value: { up: this.lastUp, down: this.lastDown } }
      : { type: 'Keys', value: request.value.map(key => this.pressed.has(key)) };
  }
  readChar() { return this.queue.shift(); }
  readLine() {
    const end = this.queue.indexOf('\r');
    if (end < 0) return null;
    const input = this.queue.splice(0, end + 1).slice(0, -1);
    const line = [];
    for (const char of input) { if (char === '\b') line.pop(); else line.push(char); }
    return line.join('');
  }
}
