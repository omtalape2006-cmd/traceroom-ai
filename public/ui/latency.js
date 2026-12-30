export function drawChart(canvas, series) {
  if (!series?.length || !canvas.clientWidth) {
    return;
  }
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);
  context.font = '10px monospace';
  const largest = Math.max(...series.map((point) => point.value));
  const roughStep = Math.max(1, largest / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const unit = [1, 2, 5, 10].find((step) => step * magnitude >= roughStep) * magnitude;
  const max = Math.max(unit, Math.ceil(largest / unit) * unit);
  const left = Math.max(35, context.measureText(String(max)).width + 5);
  const right = width - 12;
  const top = 12;
  const bottom = height - 28;
  const minute = (stamp) => Number(stamp.slice(0, 2)) * 60 + Number(stamp.slice(3));
  const start = minute(series[0].time);
  const duration = minute(series.at(-1).time) - start;
  const xFor = (index) => left + ((minute(series[index].time) - start) * (right - left)) / duration;
  const yFor = (value) => bottom - (value * (bottom - top)) / max;

  context.fillStyle = '#a0ada6';
  context.strokeStyle = '#2a3432';
  for (let tick = 0; tick <= max; tick += unit) {
    const y = yFor(tick);
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
    context.fillText(String(tick), 0, y + 3);
  }
  let previousLabel = -Infinity;
  series.forEach((point, index) => {
    const x = Math.min(Math.max(0, xFor(index) - 15), width - 32);
    const last = index === series.length - 1;
    if (!last && (x - previousLabel < 42 || width - 32 - x < 42)) {
      return;
    }
    context.fillText(point.time, x, height - 8);
    previousLabel = x;
  });

  const plot = () =>
    series.forEach((point, index) => {
      const method = index === 0 ? 'moveTo' : 'lineTo';
      context[method](xFor(index), yFor(point.value));
    });
  const fill = context.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, 'rgba(174,249,149,.28)');
  fill.addColorStop(1, 'rgba(174,249,149,.02)');
  context.beginPath();
  plot();
  context.lineTo(right, bottom);
  context.lineTo(left, bottom);
  context.closePath();
  context.fillStyle = fill;
  context.fill();
  context.beginPath();
  plot();
  context.lineWidth = 2;
  context.strokeStyle = '#aef995';
  context.stroke();
  context.fillStyle = '#aef995';
  series.forEach((point, index) => {
    context.beginPath();
    context.arc(xFor(index), yFor(point.value), 3, 0, Math.PI * 2);
    context.fill();
  });
}
