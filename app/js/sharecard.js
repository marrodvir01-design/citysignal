// Draws a 1200x630 image with each city's color, the date and the time,
// ready to post on Facebook or use in a news story.
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from './i18n.js';

const COLORS = { red: '#d93025', yellow: '#f2b705', green: '#1e8e3e' };

export function drawShareCard({ instanceName, cities, summaries, serviceLabel, stamp, url }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 1200, 630);

  ctx.fillStyle = '#111111';
  ctx.font = 'bold 56px system-ui, sans-serif';
  ctx.fillText(instanceName, 60, 100);
  ctx.font = '32px system-ui, sans-serif';
  ctx.fillStyle = '#444444';
  ctx.fillText(`${serviceLabel} · ${stamp}`, 60, 150);

  const width = (1200 - 60 * 2 - 40 * (cities.length - 1)) / cities.length;
  cities.forEach((city, i) => {
    const summary = summaries[city.id];
    const x = 60 + i * (width + 40);
    ctx.fillStyle = COLORS[summary.color];
    roundRect(ctx, x, 200, width, 300, 28);
    ctx.fill();
    ctx.fillStyle = summary.color === 'yellow' ? '#111111' : '#ffffff';
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.fillText(t(`cities.${city.id}`), x + 36, 280);
    ctx.font = 'bold 84px system-ui, sans-serif';
    ctx.fillText(t(`colors.${summary.color}`).toUpperCase(), x + 36, 390);
    ctx.font = '30px system-ui, sans-serif';
    ctx.fillText(t('share.activeReports', { n: summary.active }), x + 36, 455);
  });

  ctx.fillStyle = '#444444';
  ctx.font = '28px system-ui, sans-serif';
  ctx.fillText(url, 60, 570);
  return canvas;
}

export async function shareCanvas(canvas, filename, text) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return;
    } catch {
      /* cancelled: fall back to download */
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

