for (const button of document.querySelectorAll('[data-info]')) {
  const dialog = document.getElementById(button.dataset.info);
  const close = document.createElement('button');
  close.textContent = 'Close';
  close.onclick = () => dialog.close();
  dialog.append(close);
  button.onclick = () => dialog.showModal();
}

// A fixed trace for the sample, independent of the full IDE.
const trace = [
  [0, 0, 'Step to load 5 into D0.'],
  [5, 0, 'D0 now holds 5. Next, load 3 into D1.'],
  [5, 3, 'Both values loaded. Next, add D1 to D0.'],
  [8, 3, 'D0 now holds the sum, 8.'],
  [8, 3, 'Program halted. Reset to try again.'],
];
const step = document.querySelector('#step');
const lines = document.querySelectorAll('.demo li');
let position = 0;
function show(index) {
  position = index;
  const frame = trace[index];
  document.querySelectorAll('.registers output').forEach((output, i) => {
    output.value = frame[i].toString(16).padStart(8, '0');
    output.classList.toggle('changed', index > 0 && frame[i] !== trace[index - 1][i]);
  });
  step.disabled = index === trace.length - 1;
  lines.forEach((line, i) => line.classList.toggle('next', !step.disabled && i === index + 2));
  document.querySelector('.status').textContent = frame[2];
}
step.onclick = () => show(position + 1);
document.querySelector('#reset').onclick = () => show(0);
show(0);
